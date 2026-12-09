const test = require('node:test');
const assert = require('node:assert/strict');
const {
  findClinicAnswer,
  isAffirmative,
  parseAppointmentDate,
  parseAppointmentTime,
  processAnaWorkflow,
  saoPauloDate,
} = require('../src/ana-workflow');

const fixedNow = new Date('2026-12-01T15:00:00.000Z');

test('appointment dates are resolved from the Sao Paulo calendar date', () => {
  assert.equal(saoPauloDate(fixedNow), '2026-12-01');
  assert.equal(parseAppointmentDate('amanhã', fixedNow), '2026-12-02');
  assert.equal(parseAppointmentDate('sexta-feira', fixedNow), '2026-12-04');
  assert.equal(parseAppointmentDate('05/12/2026', fixedNow), '2026-12-05');
  assert.equal(parseAppointmentDate('2026-12-05', fixedNow), '2026-12-05');
});

test('invalid appointment dates and unsupported relative dates are not guessed', () => {
  assert.equal(parseAppointmentDate('31/02/2026', fixedNow), null);
  assert.equal(parseAppointmentDate('semana que vem', fixedNow), null);
});

test('appointment times accept explicit hour notation only', () => {
  assert.equal(parseAppointmentTime('às 14h30'), '14:30');
  assert.equal(parseAppointmentTime('9:00'), '09:00');
  assert.equal(parseAppointmentTime('de manhã'), null);
});

test('confirmation requires an explicit affirmative answer', () => {
  assert.equal(isAffirmative('sim'), true);
  assert.equal(isAffirmative('pode confirmar'), true);
  assert.equal(isAffirmative('talvez'), false);
});

test('clinic knowledge answers require a sufficiently relevant match', () => {
  const knowledge = [
    { question: 'Qual é o endereço da clínica?', answer: 'Rua Exemplo, 123.' },
    { question: 'Qual é a política de cancelamento?', answer: 'Avise com 24 horas.' },
  ];
  assert.equal(findClinicAnswer('Qual o endereço da clínica?', knowledge), 'Rua Exemplo, 123.');
  assert.equal(findClinicAnswer('Vocês atendem convênio?', knowledge), null);
});

test('booking flow queries real availability and only inserts after an explicit yes', async () => {
  const conversation = { id: 'conversation-id', metadata: {} };
  const writes = [];
  const db = {
    async query(sql, params = []) {
      if (sql.includes("jsonb_build_object('ana_state'")) {
        conversation.metadata.ana_state = JSON.parse(params[2]);
      } else if (sql.includes("jsonb_build_object('ana_memory'")) {
        conversation.metadata.ana_memory = JSON.parse(params[2]);
      } else if (sql.includes('SELECT duration_minutes FROM procedures')) {
        return { rows: [{ duration_minutes: 30 }] };
      } else if (sql.includes('SELECT starts_at, ends_at FROM appointments')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
    pool: {
      async connect() {
        return {
          async query(sql, params = []) {
            writes.push(sql);
            if (sql.includes('SELECT 1 FROM appointments')) return { rows: [] };
            if (sql.includes('INSERT INTO appointments')) {
              return { rows: [{ id: 'appointment-id', starts_at: params[6], status: 'pending' }] };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
    },
  };
  const context = {
    db,
    clinicId: 'clinic-id',
    conversation,
    contact: { id: 'contact-id', name: 'Maria', patient_id: null },
    services: [{ id: 'service-id', name: 'Avaliação odontológica' }],
    professionals: [{ id: 'professional-id', name: 'Dra. Ana' }],
    now: fixedNow,
  };

  const askDate = await processAnaWorkflow({ ...context, message: 'Agendar avaliação odontológica' });
  assert.match(askDate.reply, /qual dia prefere agendar/i);
  assert.equal(conversation.metadata.ana_state.step, 'date');

  const offer = await processAnaWorkflow({ ...context, message: 'amanhã' });
  assert.match(offer.reply, /9:00|09:00/);
  assert.equal(conversation.metadata.ana_state.step, 'slot');

  const confirm = await processAnaWorkflow({ ...context, message: '1' });
  assert.match(confirm.reply, /Responda sim ou não/);
  assert.equal(conversation.metadata.ana_state.step, 'confirm');

  const created = await processAnaWorkflow({ ...context, message: 'sim' });
  assert.match(created.reply, /Agendamento registrado/);
  assert.match(created.reply, /pendente de confirmação da clínica/);
  assert.ok(writes.some(sql => sql.includes('INSERT INTO appointments')));
  assert.equal(conversation.metadata.ana_state, null);
  assert.equal(conversation.metadata.ana_memory.interesse_servico, 'Avaliação odontológica');
});

test('cancellation updates only the selected appointment after a second confirmation', async () => {
  const appointment = {
    id: 'appointment-id',
    patient_id: null,
    patient_name: 'Maria',
    procedure_id: 'service-id',
    procedure_name: 'Avaliação',
    professional_id: 'professional-id',
    professional_name: 'Dra. Ana',
    starts_at: '2026-12-10T12:00:00.000Z',
    ends_at: '2026-12-10T12:30:00.000Z',
  };
  const conversation = { id: 'conversation-id', metadata: {} };
  let appointmentCancelled = false;
  const db = {
    async query(sql, params = []) {
      if (sql.includes('SELECT a.id, a.patient_id')) return { rows: [appointment] };
      if (sql.includes("jsonb_build_object('ana_state'")) {
        conversation.metadata.ana_state = params[2] ? JSON.parse(params[2]) : null;
      }
      if (sql.includes("UPDATE appointments SET status = 'cancelled'")) {
        assert.deepEqual(params.slice(0, 3), ['appointment-id', 'clinic-id', 'conversation-id']);
        appointmentCancelled = true;
        return { rows: [{ id: 'appointment-id' }] };
      }
      return { rows: [] };
    },
    pool: { async connect() { throw new Error('No transaction expected for cancellation'); } },
  };
  const context = {
    db,
    clinicId: 'clinic-id',
    conversation,
    contact: { id: 'contact-id', name: 'Maria', patient_id: null },
    services: [],
    professionals: [],
    now: fixedNow,
  };

  const request = await processAnaWorkflow({ ...context, message: 'Quero cancelar' });
  assert.match(request.reply, /Deseja cancelar/);
  assert.equal(appointmentCancelled, false);

  const confirmation = await processAnaWorkflow({ ...context, message: 'sim' });
  assert.match(confirmation.reply, /Cancelamento confirmado/);
  assert.equal(appointmentCancelled, true);
});
