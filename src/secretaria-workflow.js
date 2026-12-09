const WEEKDAYS = new Map([
  ['domingo', 0],
  ['segunda', 1],
  ['segunda-feira', 1],
  ['terca', 2],
  ['terca-feira', 2],
  ['quarta', 3],
  ['quarta-feira', 3],
  ['quinta', 4],
  ['quinta-feira', 4],
  ['sexta', 5],
  ['sexta-feira', 5],
  ['sabado', 6],
  ['sabado-feira', 6],
]);

function normalizeText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function saoPauloDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = type => parts.find(item => item.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function shiftDate(date, days) {
  const current = new Date(`${date}T12:00:00.000Z`);
  current.setUTCDate(current.getUTCDate() + days);
  return current.toISOString().slice(0, 10);
}

function parseAppointmentDate(message, now = new Date()) {
  const text = normalizeText(message);
  const today = saoPauloDate(now);
  if (/\bhoje\b/.test(text)) return today;
  if (/\bamanha\b/.test(text)) return shiftDate(today, 1);

  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const result = iso[0];
    return new Date(`${result}T00:00:00.000Z`).toISOString().slice(0, 10) === result
      ? result
      : null;
  }

  const numeric = text.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b/);
  if (numeric) {
    const [, dayText, monthText, yearText] = numeric;
    const day = Number(dayText);
    const month = Number(monthText);
    let year = yearText ? Number(yearText) : Number(today.slice(0, 4));
    let date = new Date(Date.UTC(year, month - 1, day, 12));
    if (!yearText && date.toISOString().slice(0, 10) < today) {
      year += 1;
      date = new Date(Date.UTC(year, month - 1, day, 12));
    }
    const result = date.toISOString().slice(0, 10);
    return date.getUTCDate() === day && date.getUTCMonth() === month - 1 ? result : null;
  }

  const weekday = [...WEEKDAYS].find(([name]) => new RegExp(`\\b${name}\\b`).test(text));
  if (weekday) {
    const todayDate = new Date(`${today}T12:00:00.000Z`);
    const difference = (weekday[1] - todayDate.getUTCDay() + 7) % 7 || 7;
    return shiftDate(today, difference);
  }

  return null;
}

function parseAppointmentTime(message) {
  const text = normalizeText(message);
  const match = text.match(/\b(?:as?\s*)?(\d{1,2})(?:[:h](\d{2}))?\s*(?:h(?:oras?)?)?\b/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  if (hour < 0 || hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function formatBrazilDateTime(value) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(new Date(value));
}

function formatDate(date) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'UTC',
    dateStyle: 'full',
  }).format(new Date(`${date}T12:00:00.000Z`));
}

function formatSlotList(slots) {
  return slots.map((slot, index) =>
    `${index + 1}) ${formatBrazilDateTime(slot.starts_at)} — ${slot.professional_name}`
  ).join('\n');
}

function isAffirmative(message) {
  return /^(sim|confirmo|pode|pode sim|isso|correto|confirmar|ok|okay|certo|pode confirmar)[.! ]*$/
    .test(normalizeText(message));
}

function isNegative(message) {
  return /^(nao|cancela|deixa|negativo|nao quero|nao pode)[.! ]*$/
    .test(normalizeText(message));
}

function matchByName(message, rows) {
  const text = normalizeText(message);
  return rows.find(row => {
    const name = normalizeText(row.name);
    return text === name || (name.length >= 4 && text.includes(name));
  }) || null;
}

async function saveState(db, clinicId, conversationId, state) {
  await db.query(
    `UPDATE conversations
     SET metadata = CASE WHEN $3::jsonb IS NULL
       THEN COALESCE(metadata, '{}'::jsonb) - 'ana_state'
       ELSE COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('ana_state', $3::jsonb)
     END
     WHERE id = $1 AND clinic_id = $2`,
    [conversationId, clinicId, state ? JSON.stringify(state) : null]
  );
}

async function transferToHuman(db, clinicId, conversationId, contactId, reason) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO human_transfers
         (clinic_id, conversation_id, requested_by_contact_id, reason, option_selected)
       VALUES ($1, $2, $3, $4, 'Equipe')`,
      [clinicId, conversationId, contactId, reason.slice(0, 240)]
    );
    await client.query(
      `UPDATE conversations SET status = 'waiting_human'
       WHERE id = $1 AND clinic_id = $2`,
      [conversationId, clinicId]
    );
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function transferAfterChangedAppointment(db, clinicId, conversationId, contactId) {
  await saveState(db, clinicId, conversationId, null);
  await transferToHuman(
    db,
    clinicId,
    conversationId,
    contactId,
    'Agendamento foi alterado antes da confirmação do paciente'
  );
  return { reply: 'Não consegui confirmar a alteração porque o agendamento mudou. Encaminhei o pedido para a equipe.' };
}

async function storeMemory(db, clinicId, conversationId, memory) {
  const safe = Object.fromEntries(
    Object.entries(memory).filter(([, value]) =>
      typeof value === 'string' && value.trim() && value.length <= 160
    )
  );
  if (!Object.keys(safe).length) return;
  await db.query(
    `UPDATE conversations
     SET metadata = COALESCE(metadata, '{}'::jsonb) ||
       jsonb_build_object('ana_memory',
         COALESCE(metadata->'ana_memory', '{}'::jsonb) || $3::jsonb)
     WHERE id = $1 AND clinic_id = $2`,
    [conversationId, clinicId, JSON.stringify(safe)]
  );
}

async function listUpcomingAppointments(db, clinicId, conversationId, patientId) {
  const result = await db.query(
    `SELECT a.id, a.patient_id, a.patient_name, a.procedure_id, pr.name AS procedure_name,
            a.professional_id, p.name AS professional_name, a.starts_at, a.ends_at
     FROM appointments a
     LEFT JOIN procedures pr ON pr.id = a.procedure_id AND pr.clinic_id = a.clinic_id
     LEFT JOIN professionals p ON p.id = a.professional_id AND p.clinic_id = a.clinic_id
     WHERE a.clinic_id = $1
       AND (a.conversation_id = $2 OR ($3::uuid IS NOT NULL AND a.patient_id = $3))
       AND a.status IN ('pending', 'confirmed')
       AND a.starts_at > now()
     ORDER BY a.starts_at
     LIMIT 10`,
    [clinicId, conversationId, patientId || null]
  );
  return result.rows;
}

function appointmentLabel(appointment, index) {
  return `${index + 1}) ${appointment.procedure_name || 'Consulta'} com ${appointment.professional_name || 'profissional'}, ${formatBrazilDateTime(appointment.starts_at)}`;
}

async function findAvailableSlots(db, clinicId, procedureId, professionals, date, now, excludedAppointmentId) {
  const slots = [];
  for (const professional of professionals) {
    const procedure = await db.query(
      `SELECT duration_minutes FROM procedures
       WHERE id = $1 AND clinic_id = $2 AND active = true`,
      [procedureId, clinicId]
    );
    if (!procedure.rows[0]) return [];
    const duration = Number(procedure.rows[0].duration_minutes);
    const dayStart = new Date(`${date}T00:00:00-03:00`);
    const dayEnd = new Date(`${shiftDate(date, 1)}T00:00:00-03:00`);
    const busy = await db.query(
      `SELECT starts_at, ends_at FROM appointments
       WHERE clinic_id = $1 AND professional_id = $2 AND status <> 'cancelled'
         AND starts_at < $4 AND ends_at > $3
         AND ($5::uuid IS NULL OR id <> $5)`,
      [clinicId, professional.id, dayStart.toISOString(), dayEnd.toISOString(), excludedAppointmentId || null]
    );
    const occupied = busy.rows.map(row => ({
      start: new Date(row.starts_at).getTime(),
      end: new Date(row.ends_at).getTime(),
    }));
    for (let hour = 9; hour < 18; hour += 1) {
      const start = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00-03:00`);
      const end = new Date(start.getTime() + duration * 60000);
      if (start <= now || start < dayStart || end > dayEnd) continue;
      if (occupied.some(item => item.start < end.getTime() && item.end > start.getTime())) continue;
      slots.push({
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        professional_id: professional.id,
        professional_name: professional.name,
      });
    }
  }
  return slots.sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, 3);
}

async function createAppointment(db, { clinicId, conversationId, patientId, patientName, state }) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`${clinicId}:${state.selected.professional_id}`]
    );
    const conflict = await client.query(
      `SELECT 1 FROM appointments
       WHERE clinic_id = $1 AND professional_id = $2 AND status <> 'cancelled'
         AND starts_at < $4 AND ends_at > $3 LIMIT 1`,
      [clinicId, state.selected.professional_id, state.selected.starts_at, state.selected.ends_at]
    );
    if (conflict.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    const inserted = await client.query(
      `INSERT INTO appointments
         (clinic_id, conversation_id, patient_id, patient_name, professional_id, procedure_id, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, starts_at, status`,
      [
        clinicId,
        conversationId,
        patientId || null,
        patientName,
        state.selected.professional_id,
        state.service_id,
        state.selected.starts_at,
        state.selected.ends_at,
      ]
    );
    if (state.reschedule_appointment_id) {
      const cancelled = await client.query(
        `UPDATE appointments SET status = 'cancelled',
           cancelled_reason = 'Remarcado pelo paciente', updated_at = now()
        WHERE id = $1 AND clinic_id = $2
          AND (conversation_id = $3 OR ($4::uuid IS NOT NULL AND patient_id = $4))
          AND status IN ('pending', 'confirmed') AND starts_at > now()
        RETURNING id`,
        [state.reschedule_appointment_id, clinicId, conversationId, state.reschedule_patient_id || null]
      );
      if (!cancelled.rows[0]) {
        await client.query('ROLLBACK');
        return null;
      }
    }
    await client.query('COMMIT');
    return inserted.rows[0];
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function processAnaWorkflow({
  db,
  clinicId,
  conversation,
  contact,
  message,
  services,
  professionals,
  now = new Date(),
}) {
  let state = conversation.metadata?.ana_state || null;
  const text = normalizeText(message);
  const wantsReschedule = /reagend|remarc|trocar.*consulta/.test(text);
  const wantsCancel = /cancel|desmarc/.test(text);
  const wantsBooking = /agend|marcar.*consulta|marcar.*horario/.test(text);

  if (wantsCancel || wantsReschedule) {
    const appointments = await listUpcomingAppointments(
      db, clinicId, conversation.id, contact.patient_id
    );
    if (!appointments.length) {
      await saveState(db, clinicId, conversation.id, null);
      await transferToHuman(db, clinicId, conversation.id, contact.id, 'Pedido de cancelamento/remarcação sem agendamento vinculado');
      return { reply: 'Não encontrei agendamentos futuros vinculados a esta conversa. Vou encaminhar o pedido à equipe para confirmar.' };
    }
    const type = wantsReschedule ? 'reschedule' : 'cancel';
    if (appointments.length === 1) {
      state = {
        type,
        step: type === 'cancel' ? 'confirm_cancel' : 'date',
        appointment_id: appointments[0].id,
        appointment_patient_id: appointments[0].patient_id,
      };
      if (type === 'cancel') {
        state.appointment_label = appointmentLabel(appointments[0], 0);
        await saveState(db, clinicId, conversation.id, state);
        return { reply: `Encontrei: ${state.appointment_label}. Deseja cancelar este agendamento?` };
      }
      state.reschedule_appointment_id = appointments[0].id;
      state.reschedule_patient_id = appointments[0].patient_id;
      state.service_id = appointments[0].procedure_id;
      state.service_name = appointments[0].procedure_name || 'Consulta';
      state.professional_id = appointments[0].professional_id;
      state.professional_name = appointments[0].professional_name;
      state.old_appointment_label = appointmentLabel(appointments[0], 0);
    } else {
      state = { type, step: 'choose_appointment', appointments: appointments.map(row => ({
        id: row.id,
        patient_id: row.patient_id,
        procedure_id: row.procedure_id,
        procedure_name: row.procedure_name,
        professional_id: row.professional_id,
        professional_name: row.professional_name,
        label: appointmentLabel(row, appointments.indexOf(row)),
      })) };
      await saveState(db, clinicId, conversation.id, state);
      return { reply: `Qual agendamento deseja ${type === 'cancel' ? 'cancelar' : 'remarcar'}?\n${state.appointments.map(item => item.label).join('\n')}` };
    }
  } else if (wantsBooking) {
    state = { type: 'booking', step: 'service' };
  }

  if (!state) return null;

  if (state.step === 'choose_appointment') {
    const choice = Number(text.match(/^\s*(\d+)/)?.[1]);
    const selected = Number.isInteger(choice) ? state.appointments[choice - 1] : null;
    if (!selected) {
      return { reply: `Responda com o número do agendamento:\n${state.appointments.map(item => item.label).join('\n')}` };
    }
    if (state.type === 'cancel') {
      state = {
        type: 'cancel',
        step: 'confirm_cancel',
        appointment_id: selected.id,
        appointment_patient_id: selected.patient_id,
        appointment_label: selected.label,
      };
      await saveState(db, clinicId, conversation.id, state);
      return { reply: `Encontrei: ${selected.label}. Deseja cancelar este agendamento?` };
    }
    state = {
      type: 'reschedule',
      step: 'date',
      appointment_id: selected.id,
      appointment_patient_id: selected.patient_id,
      reschedule_appointment_id: selected.id,
      reschedule_patient_id: selected.patient_id,
      service_id: selected.procedure_id,
      service_name: selected.procedure_name || 'Consulta',
      professional_id: selected.professional_id,
      professional_name: selected.professional_name,
      old_appointment_label: selected.label,
    };
  }

  if (state.step === 'confirm_cancel') {
    if (isNegative(text)) {
      await saveState(db, clinicId, conversation.id, null);
      return { reply: 'Tudo bem, mantive o agendamento.' };
    }
    if (!isAffirmative(text)) {
      return { reply: `Para confirmar o cancelamento de ${state.appointment_label}, responda sim ou não.` };
    }
    const result = await db.query(
      `UPDATE appointments SET status = 'cancelled',
         cancelled_reason = 'Cancelado pelo paciente', updated_at = now()
      WHERE id = $1 AND clinic_id = $2
        AND (conversation_id = $3 OR ($4::uuid IS NOT NULL AND patient_id = $4))
        AND status IN ('pending', 'confirmed') AND starts_at > now()
      RETURNING id`,
      [state.appointment_id, clinicId, conversation.id, state.appointment_patient_id || null]
    );
    await saveState(db, clinicId, conversation.id, null);
    return result.rows[0]
      ? { reply: `Cancelamento confirmado: ${state.appointment_label}.` }
      : await transferAfterChangedAppointment(db, clinicId, conversation.id, contact.id);
  }

  if (state.step === 'service') {
    const service = matchByName(message, services);
    if (!service) {
      if (!services.length) {
        await saveState(db, clinicId, conversation.id, null);
        await transferToHuman(db, clinicId, conversation.id, contact.id, 'Agendamento solicitado sem serviços ativos cadastrados');
        return { reply: 'Ainda não há serviços ativos cadastrados para agendamento. Vou encaminhar seu pedido à equipe.' };
      }
      await saveState(db, clinicId, conversation.id, state);
      return { reply: `Qual serviço você deseja?\n${services.slice(0, 12).map(item => `• ${item.name}`).join('\n')}` };
    }
    state.service_id = service.id;
    state.service_name = service.name;
    await storeMemory(db, clinicId, conversation.id, { interesse_servico: service.name });
    state.step = 'professional';
  }

  if (state.step === 'professional') {
    const match = matchByName(message, professionals);
    if (professionals.length === 1) {
      state.professional_id = professionals[0].id;
      state.professional_name = professionals[0].name;
    } else if (match) {
      state.professional_id = match.id;
      state.professional_name = match.name;
    } else if (professionals.length > 1 && /\b(qualquer|tanto faz|primeiro disponivel|quem tiver)\b/.test(text)) {
      state.any_professional = true;
    } else if (!professionals.length) {
      await saveState(db, clinicId, conversation.id, null);
      await transferToHuman(db, clinicId, conversation.id, contact.id, 'Agendamento solicitado sem profissionais ativos cadastrados');
      return { reply: 'Ainda não há profissionais ativos cadastrados para agendamento. Vou encaminhar seu pedido à equipe.' };
    } else if (professionals.length > 1) {
      await saveState(db, clinicId, conversation.id, state);
      return { reply: `Tem preferência por um profissional?\n${professionals.slice(0, 12).map(item => `• ${item.name}`).join('\n')}\nSe preferir, diga “qualquer disponível”.` };
    }
    state.step = 'date';
  }

  if (state.step === 'date') {
    const date = parseAppointmentDate(message, now);
    if (!date) {
      await saveState(db, clinicId, conversation.id, state);
      const name = state.type === 'reschedule' ? 'para qual dia prefere remarcar' : 'para qual dia prefere agendar';
      return { reply: `O serviço é ${state.service_name}. ${state.professional_name ? `Com ${state.professional_name}, ` : ''}${name}? Informe uma data, por exemplo “amanhã” ou “12/12”.` };
    }
    if (date < saoPauloDate(now)) {
      return { reply: 'Essa data já passou. Qual data futura seria melhor?' };
    }
    state.date = date;
    const selectedProfessionals = state.professional_id
      ? professionals.filter(person => person.id === state.professional_id)
      : professionals;
    const slots = await findAvailableSlots(
      db, clinicId, state.service_id, selectedProfessionals, date, now,
      state.reschedule_appointment_id
    );
    if (!slots.length) {
      await saveState(db, clinicId, conversation.id, state);
      return { reply: `Não encontrei horários disponíveis para ${formatDate(date)}. Qual outra data prefere?` };
    }
    state.options = slots;
    state.step = 'slot';
    await saveState(db, clinicId, conversation.id, state);
    await storeMemory(db, clinicId, conversation.id, { preferencia_dia: date });
    return { reply: `Encontrei estes horários para ${state.service_name} em ${formatDate(date)}:\n${formatSlotList(slots)}\nQual opção prefere?` };
  }

  if (state.step === 'slot') {
    const optionIndex = Number(text.match(/^\s*(\d+)/)?.[1]) - 1;
    let selected = Number.isInteger(optionIndex) ? state.options[optionIndex] : null;
    if (!selected) {
      const time = parseAppointmentTime(message);
      if (time) {
        selected = state.options.find(option =>
          new Intl.DateTimeFormat('en-GB', {
            timeZone: 'America/Sao_Paulo',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          }).format(new Date(option.starts_at)) === time
        );
      }
    }
    if (!selected) {
      return { reply: `Escolha uma das opções abaixo respondendo com o número ou horário:\n${formatSlotList(state.options)}` };
    }
    state.selected = selected;
    state.step = 'confirm';
    await saveState(db, clinicId, conversation.id, state);
    const old = state.old_appointment_label ? ` O horário atual é ${state.old_appointment_label}.` : '';
    return {
      reply: `Confirma ${state.service_name} com ${selected.professional_name}, ${formatBrazilDateTime(selected.starts_at)}?${old} Responda sim ou não.`,
    };
  }

  if (state.step === 'confirm') {
    if (isNegative(text)) {
      await saveState(db, clinicId, conversation.id, null);
      return { reply: 'Tudo bem, não confirmei o horário. Se quiser, posso buscar outra data.' };
    }
    if (!isAffirmative(text)) {
      return { reply: `Para confirmar ${state.service_name} com ${state.selected.professional_name}, ${formatBrazilDateTime(state.selected.starts_at)}, responda sim ou não.` };
    }
    const created = await createAppointment(db, {
      clinicId,
      conversationId: conversation.id,
      patientId: contact.patient_id,
      patientName: contact.name || 'Paciente WhatsApp',
      state,
    });
    if (!created) {
      state.step = 'date';
      state.selected = undefined;
      state.options = undefined;
      await saveState(db, clinicId, conversation.id, state);
      return { reply: 'Esse horário acabou de ficar indisponível. Qual outra data prefere para eu consultar novamente?' };
    }
    await saveState(db, clinicId, conversation.id, null);
    await storeMemory(db, clinicId, conversation.id, {
      interesse_servico: state.service_name,
      preferencia_dia: state.date,
    });
    return {
      reply: `${state.type === 'reschedule' ? 'Remarcação concluída' : 'Agendamento registrado'}: ${state.service_name} com ${state.selected.professional_name}, ${formatBrazilDateTime(created.starts_at)}. O status está como ${created.status === 'pending' ? 'pendente de confirmação da clínica' : 'confirmado'}.`,
    };
  }

  await saveState(db, clinicId, conversation.id, null);
  return null;
}

function findClinicAnswer(message, knowledge = []) {
  const query = normalizeText(message);
  const tokens = query.split(/[^a-z0-9]+/).filter(token => token.length >= 3);
  if (!tokens.length) return null;
  const ranked = knowledge
    .filter(item => item && typeof item.question === 'string' && typeof item.answer === 'string')
    .map(item => {
      const source = normalizeText(`${item.question} ${item.keywords || ''}`);
      const matched = tokens.filter(token => source.includes(token));
      const score = matched.length / new Set(tokens).size;
      return { item, score, matched: new Set(matched).size };
    })
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  return best && best.score >= 0.5 && best.matched >= Math.min(2, new Set(tokens).size)
    ? best.item.answer.trim()
    : null;
}

module.exports = {
  findClinicAnswer,
  formatBrazilDateTime,
  isAffirmative,
  parseAppointmentDate,
  parseAppointmentTime,
  processAnaWorkflow,
  storeMemory,
  saoPauloDate,
  transferToHuman,
};
