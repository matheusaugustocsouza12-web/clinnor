require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const db = require('./db');
const { sign, authenticate, requireAuth, requireRole } = require('./auth');
const {
  downloadWhatsAppMedia,
  sendMetaMessage,
  sendWhatsAppMedia,
  uploadWhatsAppMedia,
  verifyWebhook,
  verifySignature,
} = require('./meta');
const {
  extractName,
  generateAiReply,
  generateSpeech,
  transcribeAudio,
} = require('./secretaria-agent');
const {
  findClinicAnswer,
  processAnaWorkflow,
  storeMemory,
  transferToHuman,
} = require('./secretaria-workflow');
const { registerClinicDataRoutes } = require('./clinic-data');
const { registerOdontologyRoutes } = require('./odontology');
const { registerPatientHistoryRoutes } = require('./patient-history');
const { localDateString, registerDashboardRoutes } = require('./dashboard');
const { RegistrationError, registerClinic } = require('./clinic-registration');
const {
  createPlanFeatureGate,
  getClinicPlan,
  getPlan,
  listPlans,
} = require('./plans');
const {
  publishDueLots,
  registerMarketingStudioRoutes,
  scheduleCatalogJob,
} = require('./marketing-studio');
const {
  getMetaIntegrationByClinic,
  getMetaIntegrationForWebhook,
  registerMetaIntegrationRoutes,
} = require('./clinic-integrations');
const {
  FORMATS: marketingFormats,
  SPECIALTIES: marketingSpecialties,
  THEMES: marketingThemes,
  getLibraryTemplate,
  getScopedUserTemplate,
  saveUserTemplate,
  substituteVariables,
  toClinicProfile,
  validateTemplate,
} = require('./marketing-templates');
const MarketingTemplateLibrary = require('./marketing-library');
const { registerMarketingAIRoutes } = require('./marketing-ai');

const app = express();
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS || 'http://localhost:4173,http://127.0.0.1:4173')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
);
app.use(cors({
  credentials: true,
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
}));
function validDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validMoney(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 &&
    value <= 9999999999.99 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
}

function validUuid(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function persistAnaReply(db, clinicId, conversationId, inboundMessageId, reply, options = {}) {
  const pending = {
    reply,
    send_audio: options.sendAudio === true,
    media_ids: (options.media || []).map(media => media.id),
    sent: options.sent || {},
  };
  await db.query(
    `UPDATE messages
     SET metadata = COALESCE(metadata, '{}'::jsonb) ||
       jsonb_build_object('ana_pending_reply', $1::jsonb)
     WHERE id = $2 AND clinic_id = $3`,
    [JSON.stringify(pending), inboundMessageId, clinicId]
  );
  return {
    clinicId,
    conversationId,
    inboundMessageId,
    reply,
    sendAudio: pending.send_audio,
    media: options.media || [],
    sent: pending.sent,
  };
}

async function markAnaReplyStep(db, clinicId, inboundMessageId, step) {
  await db.query(
    `UPDATE messages
     SET metadata = jsonb_set(
       COALESCE(metadata, '{}'::jsonb),
       '{ana_pending_reply,sent}',
       COALESCE(metadata->'ana_pending_reply'->'sent', '{}'::jsonb) || $1::jsonb,
       true
     )
     WHERE id = $2 AND clinic_id = $3`,
    [JSON.stringify(step), inboundMessageId, clinicId]
  );
}

app.use(express.json({
  limit: '2mb',
  verify: (req, _res, buffer) => { req.rawBody = buffer.toString('utf8'); },
}));

async function anaReply(clinicId, channel, externalId, text, providerMessageId, options = {}) {
  if (!providerMessageId) return { duplicate: true };
  const settings = await db.query(
    'SELECT * FROM clinic_settings WHERE clinic_id = $1',
    [clinicId]
  );
  const config = settings.rows[0];
  if (!config) throw new Error('Configurações da clínica não encontradas para a integração.');

  const client = await db.pool.connect();
  let conversationRow;
  let contactRow;
  let previousInboundCount;
  let inboundMessageId;
  try {
    await client.query('BEGIN');
    const contact = await client.query(
      `INSERT INTO contacts (clinic_id, channel, external_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (clinic_id, channel, external_id)
       DO UPDATE SET external_id = EXCLUDED.external_id
       RETURNING *`,
      [clinicId, channel, externalId]
    );
    contactRow = contact.rows[0];
    let conversation = await client.query(
      `SELECT * FROM conversations
       WHERE clinic_id = $1 AND contact_id = $2 AND status <> 'closed'
       ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [clinicId, contactRow.id]
    );
    if (!conversation.rows[0]) {
      conversation = await client.query(
        `INSERT INTO conversations (clinic_id, contact_id)
         VALUES ($1, $2) RETURNING *`,
        [clinicId, contactRow.id]
      );
    }
    conversationRow = conversation.rows[0];
    const count = await client.query(
      `SELECT COUNT(*)::int AS count FROM messages
       WHERE clinic_id = $1 AND conversation_id = $2 AND direction = 'inbound'`,
      [clinicId, conversationRow.id]
    );
    previousInboundCount = count.rows[0].count;
    const inserted = await client.query(
      `INSERT INTO messages
         (clinic_id, conversation_id, direction, sender, body, provider_message_id)
       VALUES ($1, $2, 'inbound', 'customer', $3, $4)
       ON CONFLICT (clinic_id, provider_message_id) DO NOTHING
       RETURNING id`,
      [clinicId, conversationRow.id, text, providerMessageId]
    );
    if (!inserted.rows[0]) {
      await client.query('ROLLBACK');
      const existing = await client.query(
        `SELECT id, conversation_id, metadata FROM messages
         WHERE clinic_id = $1 AND provider_message_id = $2`,
        [clinicId, providerMessageId]
      );
      const pending = existing.rows[0]?.metadata?.ana_pending_reply;
      if (pending) {
        const media = Array.isArray(pending.media_ids) && pending.media_ids.length
          ? await db.query(
            `SELECT id, filename, mime_type, caption, data, 'image' AS media_type
             FROM ana_media
             WHERE clinic_id = $1 AND id = ANY($2::uuid[])
               AND media_type = 'image' AND active = true AND patient_authorized = true
               AND before_after = false
             ORDER BY array_position($2::uuid[], id) LIMIT 2`,
            [clinicId, pending.media_ids]
          )
          : { rows: [] };
        return {
          clinicId,
          conversationId: existing.rows[0].conversation_id,
          inboundMessageId: existing.rows[0].id,
          reply: pending.reply,
          sendAudio: pending.send_audio === true,
          media: media.rows,
          sent: pending.sent || {},
        };
      }
      return { duplicate: true };
    }
    inboundMessageId = inserted.rows[0].id;
    await client.query(
      `UPDATE conversations SET last_message_at = now()
       WHERE id = $1 AND clinic_id = $2`,
      [conversationRow.id, clinicId]
    );
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }

  let normalized = text.trim().toLowerCase();
  const memoryPreference = {};
  if (options.receivedAudio || /prefiro\s+(áudio|audio)/i.test(text)) {
    memoryPreference.communication_preference = 'audio';
  } else if (/prefiro\s+texto/i.test(text)) {
    memoryPreference.communication_preference = 'text';
  }
  if (Object.keys(memoryPreference).length) {
    await storeMemory(db, clinicId, conversationRow.id, memoryPreference);
  }
  let reply;
  let outboundMedia = [];
  const identityQuestion = /(você é|voce e|é humana|e humana|é uma pessoa|e uma pessoa|é ia|e ia)/.test(normalized);
  const requestedAction = /cancel|desmarc/.test(normalized)
    ? 'cancel'
    : /reagend|remarc|trocar.*consulta/.test(normalized)
      ? 'reschedule'
      : /agend|marcar.*consulta|marcar.*horario/.test(normalized)
      ? 'booking'
      : null;
  const routeWithoutName = identityQuestion ||
    /reembolso|queixa|reclamação|reclamacao|dor|complica|reação|reacao|inchaço|inchaco|febre|clínico|clinico|tirar dúvida|tirar duvida|duvida|outros|falar com|atendente|humano|pessoa da equipe/.test(normalized) ||
    options.receivedImage || options.transcriptionError;
  if (!contactRow.name && !routeWithoutName) {
    if (previousInboundCount === 0) {
      reply = `Olá! Sou a assistente virtual da secretaria da ${config.business_name}. Como posso te chamar?`;
      if (requestedAction) {
        await db.query(
          `UPDATE conversations SET metadata = COALESCE(metadata, '{}'::jsonb) ||
             jsonb_build_object('ana_state', $3::jsonb)
           WHERE id = $1 AND clinic_id = $2`,
          [conversationRow.id, clinicId, JSON.stringify({ type: 'pending_request', action: requestedAction })]
        );
      }
      await db.query(
        `UPDATE conversations
         SET metadata = COALESCE(metadata, '{}'::jsonb) || '{"awaiting_name":true}'::jsonb
         WHERE id = $1 AND clinic_id = $2`,
        [conversationRow.id, clinicId]
      );
      return persistAnaReply(
        db, clinicId, conversationRow.id, inboundMessageId, reply,
        { sendAudio: channel === 'whatsapp' && options.receivedAudio && !options.transcriptionError }
      );
    }
    if (requestedAction) {
      await db.query(
        `UPDATE conversations SET metadata = COALESCE(metadata, '{}'::jsonb) ||
           jsonb_build_object('ana_state', $3::jsonb)
         WHERE id = $1 AND clinic_id = $2`,
        [conversationRow.id, clinicId, JSON.stringify({ type: 'pending_request', action: requestedAction })]
      );
      return persistAnaReply(
        db, clinicId, conversationRow.id, inboundMessageId,
        'Antes de seguir, como posso te chamar?'
      );
    }
    const name = extractName(text);
    if (!name) {
      return persistAnaReply(
        db, clinicId, conversationRow.id, inboundMessageId,
        'Desculpe, não consegui identificar seu nome. Como posso te chamar?'
      );
    }
    await db.query(
      'UPDATE contacts SET name = $1 WHERE id = $2 AND clinic_id = $3',
      [name, contactRow.id, clinicId]
    );
    contactRow.name = name;
    const pending = conversationRow.metadata?.ana_state;
    if (pending?.type === 'pending_request') {
      const action = pending.action;
      const state = action === 'booking'
        ? { type: 'booking', step: 'service' }
        : null;
      await db.query(
        `UPDATE conversations SET metadata = CASE
           WHEN $3::jsonb IS NULL THEN COALESCE(metadata, '{}'::jsonb) - 'ana_state'
           ELSE COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('ana_state', $3::jsonb)
         END
         WHERE id = $1 AND clinic_id = $2`,
        [conversationRow.id, clinicId, state ? JSON.stringify(state) : null]
      );
      text = action === 'cancel'
        ? 'cancelar agendamento'
        : action === 'reschedule'
          ? 'remarcar agendamento'
          : 'agendar';
      normalized = text.trim().toLowerCase();
      conversationRow.metadata = { ...conversationRow.metadata, ...(state ? { ana_state: state } : {}) };
    } else {
      return persistAnaReply(
        db, clinicId, conversationRow.id, inboundMessageId,
        `Prazer, ${name}. O que gostaria de saber ou fazer?`
      );
    }
  }
  if (conversationRow.status === 'waiting_human') {
    return { clinicId, conversationId: conversationRow.id };
  }
  if (/reembolso|queixa|reclamação|reclamacao|dor|complica|reação|reacao|inchaço|inchaco|febre|clínico|clinico/.test(normalized)) {
    await db.query(
      `INSERT INTO human_transfers
         (clinic_id, conversation_id, requested_by_contact_id, reason, option_selected)
       VALUES ($1, $2, $3, 'Assunto clínico ou de atendimento humano', 'Equipe')`,
      [clinicId, conversationRow.id, contactRow.id]
    );
    await db.query(
      "UPDATE conversations SET status = 'waiting_human' WHERE id = $1 AND clinic_id = $2",
      [conversationRow.id, clinicId]
    );
    const urgentReply = /dor intensa|dor forte|reação|reacao|inchaço|inchaco|febre|complica/.test(normalized)
        ? 'Ligue agora para a clínica. Se for grave ou houver risco imediato, procure um serviço de urgência. Vou encaminhar sua mensagem para a equipe.'
        : config.transfer_message || 'Vou transferir você para uma pessoa da equipe agora.';
    return persistAnaReply(db, clinicId, conversationRow.id, inboundMessageId, urgentReply);
  }
  if (/(tirar dúvida|tirar duvida|duvida|outros|falar com|atendente|humano|pessoa da equipe)/.test(normalized)) {
    await db.query(
      `INSERT INTO human_transfers
         (clinic_id, conversation_id, requested_by_contact_id, reason, option_selected)
       VALUES ($1, $2, $3, 'Solicitação explícita do cliente', $4)`,
      [
        clinicId, conversationRow.id, contactRow.id,
        normalized.includes('outros') ? 'Outros' : 'Tirar dúvida',
      ]
    );
    await db.query(
      "UPDATE conversations SET status = 'waiting_human' WHERE id = $1 AND clinic_id = $2",
      [conversationRow.id, clinicId]
    );
    reply = config.transfer_message;
  } else {
    const [history, services, professionals] = await Promise.all([
      db.query(
        `SELECT direction, sender, body FROM messages
         WHERE clinic_id = $1 AND conversation_id = $2
         ORDER BY created_at DESC LIMIT 9`,
        [clinicId, conversationRow.id]
      ),
      db.query(
        `SELECT id, name, duration_minutes FROM procedures
         WHERE clinic_id = $1 AND active = true
         ORDER BY name`,
        [clinicId]
      ),
      db.query(
        `SELECT id, name FROM professionals
         WHERE clinic_id = $1 AND active = true
         ORDER BY name`,
        [clinicId]
      ),
    ]);
    if (options.transcriptionError) {
      reply = 'Não consegui transcrever o áudio agora. Pode me enviar a mensagem por texto?';
    } else if (options.receivedImage) {
      reply = 'Recebi a imagem, mas não consigo avaliar imagens clínicas por mensagem. Se for uma reação ou complicação, ligue agora para a clínica; em situação grave, procure um serviço de urgência.';
    } else if (/antes e depois|antes\/depois/.test(normalized)) {
      reply = 'A Secretaria não compartilha comparações de antes e depois. Posso verificar se há imagens autorizadas sem comparação para enviar?';
    } else if (/(foto|fotos|imagem|imagens|ver resultados|mostrar resultados|casos autorizados)/.test(normalized)) {
      const media = channel === 'whatsapp' ? await db.query(
        `SELECT id, filename, mime_type, caption, data
         FROM ana_media
         WHERE clinic_id = $1 AND media_type = 'image' AND active = true
           AND patient_authorized = true AND before_after = false
         ORDER BY created_at DESC
         LIMIT 2`,
        [clinicId]
      ) : { rows: [] };
      outboundMedia = media.rows.map(item => ({ ...item, media_type: 'image' }));
      reply = outboundMedia.length
        ? 'Posso compartilhar imagens autorizadas pela clínica. Cada resultado é individual e depende da avaliação profissional; estas imagens não garantem resultados iguais.'
        : 'No momento não há imagens autorizadas disponíveis para compartilhar. A equipe poderá mostrar referências durante uma avaliação.';
    } else {
      const workflow = await processAnaWorkflow({
        db,
        clinicId,
        conversation: conversationRow,
        contact: contactRow,
        message: text,
        services: services.rows,
        professionals: professionals.rows,
      });
      if (workflow) {
        reply = workflow.reply;
      } else {
        reply = findClinicAnswer(text, config.ana_knowledge || []);
        if (!reply && /(valor|preço|preco|quanto custa|pix|boleto|cartao|cartão|link de pagamento)/.test(normalized)) {
          await transferToHuman(db, clinicId, conversationRow.id, contactRow.id, 'Pergunta sobre valor ou pagamento sem resposta cadastrada');
          reply = 'Não tenho essa informação confirmada no sistema. Encaminhei sua pergunta para a equipe.';
        }
        if (!reply && /(procedimento|tratamento|serviço|servico)/.test(normalized)) {
          reply = services.rows.length
            ? `Os serviços ativos cadastrados são: ${services.rows.map(item => item.name).slice(0, 10).join(', ')}. Para informações específicas sobre cada serviço, vou confirmar com a equipe.`
            : 'Ainda não há serviços cadastrados no sistema. Vou confirmar essa informação com a equipe.';
        }
        if (!reply && /[?]|qual|como funciona|aceita|horario de funcionamento|endereco|estacionamento|preparo|cuidados/.test(normalized)) {
          await transferToHuman(db, clinicId, conversationRow.id, contactRow.id, 'Informação solicitada não encontrada na base da clínica');
          reply = 'Não encontrei essa informação cadastrada. Encaminhei sua dúvida para a equipe confirmar.';
        }
        if (!reply) {
          reply = await generateAiReply({
            message: text,
            patientName: contactRow.name,
            clinicName: config.business_name,
            history: history.rows.reverse().slice(0, -1),
            settings: config,
            clinicInfo: config,
            services: services.rows,
            professionals: professionals.rows,
            memory: conversationRow.metadata?.ana_memory || {},
          });
        }
      }
    }
  }
  const shouldSendAudio = channel === 'whatsapp' && (options.receivedAudio ||
    /(manda|envia|prefiro|quero).{0,20}(audio|áudio)/.test(normalized)) &&
    !options.transcriptionError &&
    reply.split(/\s+/).length <= 60 &&
    !/\b\d{1,2}[:h]\d{2}\b|\b\d{1,2}\/\d{1,2}\b|R\$|telefone|endereço/i.test(reply);
  return persistAnaReply(
    db,
    clinicId,
    conversationRow.id,
    inboundMessageId,
    reply,
    { media: outboundMedia, sendAudio: shouldSendAudio }
  );
}

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

app.get('/api/plans', (_req, res) => res.json(listPlans()));

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const { clinic, user: createdUser } = await registerClinic(db, req.body);
    const user = {
      ...createdUser,
      clinic_name: clinic.name,
      subscription_plan: clinic.subscription_plan,
    };
    return res.status(201).json({ token: sign(user), user });
  } catch (error) {
    if (error instanceof RegistrationError) {
      return res.status(error.status).json({ error: error.message });
    }
    if (error.code === '23505' && error.constraint?.includes('email')) {
      return res.status(409).json({ error: 'Este e-mail já possui uma conta. Entre ou use outro e-mail.' });
    }
    return next(error);
  }
});

app.get('/api/plan', requireAuth, async (req, res, next) => {
  try {
    const plan = await getClinicPlan(db, req.user.clinic_id);
    return res.json(plan);
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/admin/clinics/:id/plan', requireAuth, requireRole('platform_admin'), async (req, res, next) => {
  let client;
  try {
    const planId = req.body?.plan;
    if (!validUuid(req.params.id) || !['basic', 'intermediate', 'master'].includes(planId)) {
      return res.status(400).json({ error: 'Clínica ou plano inválido.' });
    }
    client = await db.pool.connect();
    await client.query('BEGIN');
    const clinic = await client.query(
      'SELECT id, name, subscription_plan FROM clinics WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );
    if (!clinic.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Clínica não encontrada.' });
    }
    const result = await client.query(
      `UPDATE clinics SET subscription_plan = $1, updated_at = now()
       WHERE id = $2 RETURNING id, name, subscription_plan`,
      [planId, req.params.id]
    );
    await client.query(
      `INSERT INTO clinic_plan_changes (clinic_id, changed_by, previous_plan, new_plan)
       VALUES ($1, $2, $3, $4)`,
      [req.params.id, req.user.sub, clinic.rows[0].subscription_plan, planId]
    );
    await client.query('COMMIT');
    return res.json({
      clinic: result.rows[0],
      plan: getPlan(result.rows[0].subscription_plan),
    });
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Falha ao reverter a alteração de plano:', rollbackError.message);
      }
    }
    return next(error);
  } finally {
    client?.release();
  }
});

const requirePlanFeature = createPlanFeatureGate({ db, requireAuth });
app.use('/api/conversations', requirePlanFeature('whatsapp'));
app.use('/api/ana/media', requirePlanFeature('whatsapp'));
app.use('/api/integrations/meta', requirePlanFeature('whatsapp'));
app.use('/api/marketing', requirePlanFeature('marketing'));
app.use('/api/patient-history/import', requirePlanFeature('history_import'));
app.use('/api/patients', (req, res, next) => {
  if (!/^\/[^/]+\/history\/?$/.test(req.path)) return next();
  return requirePlanFeature('history_import')(req, res, next);
});
app.use('/api/odontologia', requirePlanFeature('odontology'));

registerClinicDataRoutes(app, { db, requireAuth, requireRole });
registerOdontologyRoutes(app, { db, requireAuth, requireRole });
registerPatientHistoryRoutes(app, { db, requireAuth, requireRole });
registerDashboardRoutes(app, { db, requireAuth });
registerMetaIntegrationRoutes(app, { db, requireAuth, requireRole });
registerMarketingStudioRoutes(app, db, { requireAuth, requireRole });
registerMarketingAIRoutes(app, db, { requireAuth });

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const user = await authenticate(email, password);
    if (!user) return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    return res.json({
      token: sign(user),
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        clinic_id: user.clinic_id,
        clinic_name: user.clinic_name,
        subscription_plan: user.subscription_plan,
      },
    });
  } catch (error) { next(error); }
});


app.post('/api/users', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const bcrypt = require('bcryptjs');
    const { name, email, password, role } = req.body;

    if (!['admin', 'professional', 'reception'].includes(role)) {
      return res.status(400).json({ error: 'Perfil inválido.' });
    }

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof email !== 'string' ||
      !email.trim() ||
      typeof password !== 'string' ||
      password.length < 8
    ) {
      return res.status(400).json({ error: 'Dados inválidos. A senha deve ter pelo menos 8 caracteres.' });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await db.query(
      `INSERT INTO users (name, email, password_hash, role, clinic_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, name, email, role, active, clinic_id`,
      [
        name.trim(),
        email.trim().toLowerCase(),
        passwordHash,
        role,
        req.user.clinic_id
      ]
    );

    if (!result.rows[0]) {
      return res.status(409).json({
        error: 'Este e-mail já está cadastrado no sistema.'
      });
    }

    res.status(201).json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});



app.get('/api/me', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT u.id, u.name, u.email, u.role, u.clinic_id,
              c.name AS clinic_name, c.subscription_plan
       FROM users u
       JOIN clinics c ON c.id = u.clinic_id
       WHERE u.id = $1 AND u.clinic_id = $2`,
      [req.user.sub, req.user.clinic_id]
    );

    if (!result.rows[0]) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

app.get('/api/settings', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT business_name, ana_initial_message, ana_options, transfer_message,
              ana_clinic_instructions, ana_knowledge
       FROM clinic_settings WHERE clinic_id = $1`,
      [req.user.clinic_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Configurações da clínica não encontradas.' });
    return res.json(result.rows[0]);
  } catch (error) {
    return next(error);
  }
});



app.put('/api/settings', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const {
      business_name,
      ana_initial_message,
      ana_options,
      transfer_message,
      ana_clinic_instructions,
      ana_knowledge,
    } = req.body;
    if (
      (business_name !== undefined &&
        (typeof business_name !== 'string' || !business_name.trim() || business_name.trim().length > 160)) ||
      (ana_initial_message !== undefined &&
        (typeof ana_initial_message !== 'string' || ana_initial_message.length > 2000)) ||
      (transfer_message !== undefined &&
        (typeof transfer_message !== 'string' || transfer_message.length > 2000)) ||
      (ana_clinic_instructions !== undefined &&
        (typeof ana_clinic_instructions !== 'string' || ana_clinic_instructions.length > 2000)) ||
      (ana_knowledge !== undefined &&
        (!Array.isArray(ana_knowledge) || ana_knowledge.length > 50 ||
          ana_knowledge.some(item => !item || typeof item !== 'object' ||
            typeof item.question !== 'string' || !item.question.trim() || item.question.length > 200 ||
            typeof item.answer !== 'string' || !item.answer.trim() || item.answer.length > 1200 ||
            (item.keywords !== undefined &&
              (typeof item.keywords !== 'string' || item.keywords.length > 300))))) ||
      (ana_options !== undefined &&
        (!Array.isArray(ana_options) || ana_options.length > 20 ||
          ana_options.some(option => typeof option !== 'string' || !option.trim() || option.length > 120)))
    ) {
      return res.status(400).json({ error: 'Dados das configurações inválidos.' });
    }

    const result = await db.query(
      `UPDATE clinic_settings
       SET business_name = COALESCE($1, business_name),
           ana_initial_message = COALESCE($2, ana_initial_message),
           ana_options = COALESCE($3, ana_options),
           transfer_message = COALESCE($4, transfer_message),
           ana_clinic_instructions = COALESCE($5, ana_clinic_instructions),
           ana_knowledge = COALESCE($6::jsonb, ana_knowledge),
           updated_at = now()
       WHERE clinic_id = $7
       RETURNING *`,
      [
        business_name,
        ana_initial_message,
        ana_options ? JSON.stringify(ana_options) : null,
        transfer_message,
        ana_clinic_instructions,
        ana_knowledge ? JSON.stringify(ana_knowledge) : null,
        req.user.clinic_id
      ]
    );

    if (!result.rows[0]) {
      return res.status(404).json({ error: 'Configurações da clínica não encontradas.' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

app.get('/api/ana/media', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT id, media_type, filename, mime_type, caption, patient_authorized, active, created_at
       FROM ana_media WHERE clinic_id = $1
       ORDER BY created_at DESC LIMIT 100`,
      [req.user.clinic_id]
    );
    return res.json(result.rows);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/ana/media', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const {
      media_type: mediaType,
      filename,
      mime_type: mimeType,
      caption,
      data_base64: dataBase64,
      share_authorized: shareAuthorized,
      before_after: beforeAfter,
    } = req.body;
    if (!['image', 'audio'].includes(mediaType) ||
        typeof filename !== 'string' || !filename.trim() || filename.length > 180 ||
        typeof caption !== 'string' || caption.length > 500 ||
        typeof dataBase64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64) ||
        !['image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/ogg', 'audio/mp4'].includes(mimeType) ||
        shareAuthorized !== true ||
        (mediaType === 'image' && beforeAfter !== false)) {
      return res.status(400).json({ error: 'Dados de mídia inválidos.' });
    }
    const buffer = Buffer.from(dataBase64, 'base64');
    if (!buffer.length || buffer.length > 1200000 || buffer.toString('base64') !== dataBase64) {
      return res.status(400).json({ error: 'O arquivo deve ter até 1,2 MB e estar em base64 válido.' });
    }
    const signatureValid = mimeType === 'image/jpeg'
      ? buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      : mimeType === 'image/png'
        ? buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : mimeType === 'image/webp'
          ? buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
          : mimeType === 'audio/ogg'
            ? buffer.toString('ascii', 0, 4) === 'OggS'
            : mimeType === 'audio/mp4'
              ? buffer.toString('ascii', 4, 8) === 'ftyp'
              : buffer.toString('ascii', 0, 3) === 'ID3' ||
                (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
    if (!signatureValid) return res.status(400).json({ error: 'O conteúdo do arquivo não corresponde ao formato informado.' });
    const result = await db.query(
      `INSERT INTO ana_media
         (clinic_id, uploaded_by, media_type, filename, mime_type, caption, data, patient_authorized, before_after)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, media_type, filename, mime_type, caption, patient_authorized, active, created_at`,
      [
        req.user.clinic_id, req.user.sub, mediaType, filename.trim(),
        mimeType, caption.trim(), buffer, shareAuthorized, beforeAfter === true,
      ]
    );
    return res.status(201).json(result.rows[0]);
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/ana/media/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    if (!validUuid(req.params.id)) return res.status(400).json({ error: 'Mídia inválida.' });
    const result = await db.query(
      'DELETE FROM ana_media WHERE id = $1 AND clinic_id = $2 RETURNING id',
      [req.params.id, req.user.clinic_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Mídia não encontrada.' });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

app.get('/api/conversations', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT c.*, co.name contact_name, co.channel, co.external_id
       FROM conversations c
       JOIN contacts co ON co.id = c.contact_id
       WHERE c.clinic_id = $1
       ORDER BY c.last_message_at DESC
       LIMIT 100`,
      [req.user.clinic_id]
    );

    res.json(result.rows);
  } catch (error) {
    next(error);
  }
});



app.get('/api/conversations/:id/messages', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT m.*
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.conversation_id = $1
         AND c.clinic_id = $2
       ORDER BY m.created_at`,
      [req.params.id, req.user.clinic_id]
    );

    res.json(result.rows);
  } catch (error) {
    next(error);
  }
});



app.post('/api/conversations/:id/assign', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `UPDATE conversations
       SET human_owner_id = $1,
           status = 'waiting_human'
       WHERE id = $2
         AND clinic_id = $3
       RETURNING id`,
      [req.user.sub, req.params.id, req.user.clinic_id]
    );

    if (!result.rows[0]) {
      return res.status(404).json({ error: 'Conversa não encontrada.' });
    }

    res.status(204).end();
  } catch (error) {
    next(error);
  }
});



app.post('/api/conversations/:id/messages', requireAuth, async (req, res, next) => {
  try {
    const { body } = req.body;

    if (typeof body !== 'string' || !body.trim()) {
      return res.status(400).json({ error: 'Mensagem inválida.' });
    }

    const contact = await db.query(
      `SELECT co.channel, co.external_id
       FROM conversations c
       JOIN contacts co ON co.id = c.contact_id
       WHERE c.id = $1
         AND c.clinic_id = $2`,
      [req.params.id, req.user.clinic_id]
    );

    if (!contact.rows[0]) {
      return res.status(404).json({ error: 'Conversa não encontrada.' });
    }

    const row = contact.rows[0];

    const integration = await getMetaIntegrationByClinic(db, req.user.clinic_id, row.channel);
    if (!integration) {
      return res.status(409).json({ error: `A integração de ${row.channel} desta clínica não está configurada.` });
    }
    const sent = await sendMetaMessage(row.channel, row.external_id, body.trim(), integration);

    await db.query(
      `INSERT INTO messages
       (clinic_id, conversation_id, direction, sender, body, provider_message_id)
       VALUES ($1, $2, 'outbound', 'human', $3, $4)`,
      [req.user.clinic_id, req.params.id, body.trim(), sent.messages?.[0]?.id || null]
    );

    res.status(201).json({ sent: true });
  } catch (error) {
    next(error);
  }
});



app.get('/api/availability', requireAuth, async (req, res, next) => {
  try {
    const { professionalId, procedureId, date } = req.query;

    if (
      !validUuid(professionalId) ||
      !validDateOnly(date) ||
      (procedureId !== undefined && !validUuid(procedureId))
    ) {
      return res.status(400).json({ error: 'Profissional ou data inválidos.' });
    }

    const professional = await db.query(
      `SELECT id
       FROM professionals
       WHERE id = $1
         AND clinic_id = $2`,
      [professionalId, req.user.clinic_id]
    );

    if (!professional.rows[0]) {
      return res.status(404).json({ error: 'Profissional não encontrado.' });
    }

    let durationMinutes = 60;
    if (procedureId) {
      const procedure = await db.query(
        'SELECT duration_minutes FROM procedures WHERE id = $1 AND clinic_id = $2 AND active = true',
        [procedureId, req.user.clinic_id]
      );
      if (!procedure.rows[0]) return res.status(404).json({ error: 'Procedimento não encontrado.' });
      durationMinutes = Number(procedure.rows[0].duration_minutes);
    }

    const available = [];

    for (let hour = 9; hour < 18; hour++) {
      const starts = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00-03:00`);
      const ends = new Date(starts.getTime() + durationMinutes * 60 * 1000);

      const busy = await db.query(
        `SELECT 1
         FROM appointments
         WHERE clinic_id = $1
           AND professional_id = $2
           AND status <> 'cancelled'
           AND starts_at < $4
           AND ends_at > $3
         LIMIT 1`,
        [
          req.user.clinic_id,
          professionalId,
          starts.toISOString(),
          ends.toISOString()
        ]
      );

      if (!busy.rows.length) {
        available.push(starts.toISOString());
      }
    }

    res.json(available);
  } catch (error) {
    next(error);
  }
});

app.get('/api/professionals', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT id, name FROM professionals
       WHERE clinic_id = $1 AND active = true
       ORDER BY name`,
      [req.user.clinic_id]
    );
    return res.json(result.rows);
  } catch (error) {
    return next(error);
  }
});

app.get('/api/procedures', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT id, name, duration_minutes FROM procedures
       WHERE clinic_id = $1 AND active = true
       ORDER BY name`,
      [req.user.clinic_id]
    );
    return res.json(result.rows);
  } catch (error) {
    return next(error);
  }
});

app.get('/api/appointments', requireAuth, async (req, res, next) => {
  try {
    const date = req.query.date === undefined ? localDateString() : req.query.date;
    if (!validDateOnly(date)) return res.status(400).json({ error: 'Data do agendamento inválida.' });
    const result = await db.query(
      `SELECT a.id, a.patient_name, a.professional_id, p.name AS professional_name,
              a.procedure_id, pr.name AS procedure_name, pr.duration_minutes,
              a.starts_at, a.ends_at, a.status, a.cancelled_reason
       FROM appointments a
       LEFT JOIN professionals p ON p.id = a.professional_id AND p.clinic_id = a.clinic_id
       LEFT JOIN procedures pr ON pr.id = a.procedure_id AND pr.clinic_id = a.clinic_id
       WHERE a.clinic_id = $1
         AND a.starts_at >= ($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
         AND a.starts_at < (($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
       ORDER BY a.starts_at, a.id`,
      [req.user.clinic_id, date]
    );
    return res.json(result.rows);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/appointments', requireAuth, async (req, res, next) => {
  try {
    const {
      patient_name,
      professional_id,
      procedure_id,
      starts_at,
      conversation_id
    } = req.body;

    if (
      typeof patient_name !== 'string' ||
      !patient_name.trim() ||
      patient_name.trim().length > 160 ||
      !validUuid(professional_id) ||
      !validUuid(procedure_id) ||
      typeof starts_at !== 'string' ||
      !/(?:Z|[+-]\d{2}:\d{2})$/i.test(starts_at) ||
      (conversation_id !== undefined && conversation_id !== null && !validUuid(conversation_id))
    ) {
      return res.status(400).json({ error: 'Dados do agendamento inválidos.' });
    }

    const start = new Date(starts_at);

    if (Number.isNaN(start.getTime())) {
      return res.status(400).json({ error: 'Data do agendamento inválida.' });
    }

    const procedure = await db.query(
      `SELECT duration_minutes
       FROM procedures
       WHERE id = $1
         AND clinic_id = $2`,
      [procedure_id, req.user.clinic_id]
    );

    if (!procedure.rows[0]) {
      return res.status(400).json({ error: 'Procedimento inválido.' });
    }

    const professional = await db.query(
      `SELECT id
       FROM professionals
       WHERE id = $1
         AND clinic_id = $2`,
      [professional_id, req.user.clinic_id]
    );

    if (!professional.rows[0]) {
      return res.status(400).json({ error: 'Profissional inválido.' });
    }

    if (conversation_id) {
      const conversation = await db.query(
        `SELECT id
         FROM conversations
         WHERE id = $1
           AND clinic_id = $2`,
        [conversation_id, req.user.clinic_id]
      );

      if (!conversation.rows[0]) {
        return res.status(400).json({ error: 'Conversa inválida.' });
      }
    }

    const end = new Date(
      start.getTime() + Number(procedure.rows[0].duration_minutes) * 60 * 1000
    );

    const client = await (db.pool || db).connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${req.user.clinic_id}:${professional_id}`]
      );
      const conflict = await client.query(
        `SELECT 1 FROM appointments
         WHERE clinic_id = $1 AND professional_id = $2 AND status <> 'cancelled'
           AND starts_at < $4 AND ends_at > $3
         LIMIT 1`,
        [req.user.clinic_id, professional_id, start.toISOString(), end.toISOString()]
      );
      if (conflict.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Horário indisponível.' });
      }

      const result = await client.query(
        `INSERT INTO appointments
         (clinic_id, conversation_id, patient_name, professional_id, procedure_id, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          req.user.clinic_id,
          conversation_id || null,
          patient_name.trim(),
          professional_id,
          procedure_id,
          start.toISOString(),
          end.toISOString()
        ]
      );
      await client.query('COMMIT');
      return res.status(201).json(result.rows[0]);
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});



app.get('/api/charges', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT c.*,
              COALESCE(p.received_amount, 0)::numeric(12,2) AS received_amount,
              GREATEST(c.amount - COALESCE(p.received_amount, 0), 0)::numeric(12,2) AS balance
       FROM charges c
       LEFT JOIN LATERAL (
         SELECT SUM(amount) AS received_amount FROM charge_payments
         WHERE clinic_id = c.clinic_id AND charge_id = c.id AND status = 'confirmed'
       ) p ON true
       WHERE c.clinic_id = $1
       ORDER BY c.created_at DESC`,
      [req.user.clinic_id]
    );

    res.json(result.rows);
  } catch (error) {
    next(error);
  }
});



app.post('/api/charges', requireAuth, async (req, res, next) => {
  try {
    const {
      quote_number,
      patient_name,
      patient_id,
      amount,
      method,
      due_at,
    } = req.body;

    if (!['PIX', 'Boleto', 'Cartão', 'Dinheiro', 'Transferência', 'Outro'].includes(method)) {
      return res.status(400).json({ error: 'Forma de pagamento inválida.' });
    }

    if (
      typeof patient_name !== 'string' ||
      !patient_name.trim() ||
      patient_name.length > 160 ||
      !validMoney(amount) ||
      !validDateOnly(due_at) ||
      (patient_id !== undefined && patient_id !== null &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patient_id))
    ) {
      return res.status(400).json({ error: 'Dados da cobrança inválidos.' });
    }

    if (patient_id) {
      const patient = await db.query(
        'SELECT id, name FROM patients WHERE id = $1 AND clinic_id = $2',
        [patient_id, req.user.clinic_id]
      );
      if (!patient.rows[0]) return res.status(400).json({ error: 'Paciente inválido para esta clínica.' });
    }

    const number = `CB-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const result = await db.query(
      `INSERT INTO charges
       (clinic_id, number, quote_number, patient_name, patient_id, amount, method, due_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        req.user.clinic_id,
        number,
        typeof quote_number === 'string' ? quote_number.trim().slice(0, 120) : '',
        patient_name.trim(),
        patient_id || null,
        amount,
        method,
        due_at
      ]
    );

    res.status(201).json({
      ...result.rows[0],
      received_amount: 0,
      balance: result.rows[0].amount,
      payment_link: null,
      message: 'Cobrança registrada. Nenhum pagamento foi confirmado ou enviado automaticamente.',
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/charges/:id/payments', requireAuth, async (req, res, next) => {
  try {
    if (!validUuid(req.params.id)) return res.status(400).json({ error: 'Cobrança inválida.' });
    const result = await db.query(
      `SELECT p.id, p.charge_id, p.amount, p.method, p.reference, p.status,
              p.received_at, p.reversed_at, u.name AS received_by_name
       FROM charge_payments p
       JOIN users u ON u.id = p.received_by AND u.clinic_id = p.clinic_id
       WHERE p.clinic_id = $1 AND p.charge_id = $2
       ORDER BY p.received_at DESC, p.id`,
      [req.user.clinic_id, req.params.id]
    );
    return res.json(result.rows);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/charges/:id/payments', requireAuth, requireRole('admin'), async (req, res, next) => {
  if (!validUuid(req.params.id)) return res.status(400).json({ error: 'Cobrança inválida.' });
  const { amount, method, reference } = req.body;
  if (!validMoney(amount) ||
      !['PIX', 'Boleto', 'Cartão', 'Dinheiro', 'Transferência', 'Outro'].includes(method) ||
      (reference !== undefined && reference !== null &&
        (typeof reference !== 'string' || reference.length > 240))) {
    return res.status(400).json({ error: 'Dados do recebimento inválidos.' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const charge = await client.query(
      `SELECT id, amount, due_at, status FROM charges
       WHERE id = $1 AND clinic_id = $2 FOR UPDATE`,
      [req.params.id, req.user.clinic_id]
    );
    if (!charge.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cobrança não encontrada.' });
    }
    if (charge.rows[0].status === 'refunded') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Não é possível registrar pagamento em cobrança reembolsada.' });
    }
    const totals = await client.query(
      `SELECT COALESCE(SUM(amount), 0)::numeric(12,2) AS received
       FROM charge_payments
       WHERE clinic_id = $1 AND charge_id = $2 AND status = 'confirmed'`,
      [req.user.clinic_id, req.params.id]
    );
    const received = Number(totals.rows[0].received);
    const balance = Number(charge.rows[0].amount) - received;
    if (amount > balance + 0.0001) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'O valor excede o saldo pendente da cobrança.' });
    }
    const payment = await client.query(
      `INSERT INTO charge_payments (clinic_id, charge_id, received_by, amount, method, reference)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, charge_id, amount, method, reference, status, received_at`,
      [req.user.clinic_id, req.params.id, req.user.sub, amount, method, reference?.trim() || null]
    );
    const newReceived = received + amount;
    const nextStatus = newReceived >= Number(charge.rows[0].amount) ? 'paid' : 'partially_paid';
    await client.query(
      `UPDATE charges SET status = $1, paid_at = CASE WHEN $1 = 'paid' THEN now() ELSE NULL END
       WHERE id = $2 AND clinic_id = $3`,
      [nextStatus, req.params.id, req.user.clinic_id]
    );
    await client.query(
      `INSERT INTO clinic_audit_log (clinic_id, user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'payment_recorded', 'charge', $3, $4::jsonb)`,
      [
        req.user.clinic_id, req.user.sub, req.params.id,
        JSON.stringify({ payment_id: payment.rows[0].id, amount, method }),
      ]
    );
    await client.query('COMMIT');
    return res.status(201).json({
      ...payment.rows[0],
      received_amount: newReceived,
      balance: Math.max(0, Number(charge.rows[0].amount) - newReceived),
      message: 'Recebimento informado manualmente e registrado para auditoria.',
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    return next(error);
  } finally {
    client.release();
  }
});

app.post('/api/charges/:id/payments/:paymentId/reverse', requireAuth, requireRole('admin'), async (req, res, next) => {
  if (!validUuid(req.params.id) || !validUuid(req.params.paymentId)) {
    return res.status(400).json({ error: 'Cobrança ou pagamento inválido.' });
  }
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const payment = await client.query(
      `SELECT p.id, p.charge_id, p.amount
       FROM charge_payments p
       JOIN charges c ON c.id = p.charge_id AND c.clinic_id = p.clinic_id
       WHERE p.id = $1 AND p.charge_id = $2 AND p.clinic_id = $3
         AND p.status = 'confirmed'
       FOR UPDATE OF p, c`,
      [req.params.paymentId, req.params.id, req.user.clinic_id]
    );
    if (!payment.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Recebimento confirmado não encontrado.' });
    }
    await client.query(
      `UPDATE charge_payments SET status = 'reversed', reversed_at = now(), reversed_by = $1
       WHERE id = $2 AND clinic_id = $3`,
      [req.user.sub, req.params.paymentId, req.user.clinic_id]
    );
    const totals = await client.query(
      `SELECT c.amount, c.due_at, COALESCE(SUM(p.amount), 0)::numeric(12,2) AS received
       FROM charges c
       LEFT JOIN charge_payments p
         ON p.charge_id = c.id AND p.clinic_id = c.clinic_id AND p.status = 'confirmed'
       WHERE c.id = $1 AND c.clinic_id = $2
       GROUP BY c.id`,
      [req.params.id, req.user.clinic_id]
    );
    const row = totals.rows[0];
    const received = Number(row.received);
    const nextStatus = received >= Number(row.amount)
      ? 'paid'
      : received > 0
        ? 'partially_paid'
        : new Date(row.due_at) < new Date(new Date().toISOString().slice(0, 10))
          ? 'overdue'
          : 'pending';
    await client.query(
      `UPDATE charges
       SET status = $1, paid_at = CASE WHEN $1 = 'paid' THEN COALESCE(paid_at, now()) ELSE NULL END
       WHERE id = $2 AND clinic_id = $3`,
      [nextStatus, req.params.id, req.user.clinic_id]
    );
    await client.query(
      `INSERT INTO clinic_audit_log (clinic_id, user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'payment_reversed', 'charge', $3, $4::jsonb)`,
      [
        req.user.clinic_id, req.user.sub, req.params.id,
        JSON.stringify({ payment_id: req.params.paymentId, amount: payment.rows[0].amount }),
      ]
    );
    await client.query('COMMIT');
    return res.json({ status: nextStatus, received_amount: received });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    return next(error);
  } finally {
    client.release();
  }
});



app.patch('/api/appointments/:id', requireAuth, async (req, res, next) => {
  try {
    const { status, starts_at, cancelled_reason } = req.body;
    if (!validUuid(req.params.id)) return res.status(400).json({ error: 'Agendamento inválido.' });
    if (status !== undefined && !['pending', 'confirmed', 'cancelled', 'completed'].includes(status)) {
      return res.status(400).json({ error: 'Status do agendamento inválido.' });
    }
    if (starts_at !== undefined &&
        (typeof starts_at !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(starts_at))) {
      return res.status(400).json({ error: 'Data do agendamento inválida.' });
    }
    if (cancelled_reason !== undefined &&
        (typeof cancelled_reason !== 'string' || cancelled_reason.length > 240)) {
      return res.status(400).json({ error: 'Motivo do cancelamento inválido.' });
    }
    if (status === undefined && starts_at === undefined && cancelled_reason === undefined) {
      return res.status(400).json({ error: 'Informe uma alteração para o agendamento.' });
    }
    let result;

    if (starts_at !== undefined) {
      const start = new Date(starts_at);

      if (Number.isNaN(start.getTime())) {
        return res.status(400).json({ error: 'Data do agendamento inválida.' });
      }

      const appointment = await db.query(
        `SELECT
           a.procedure_id,
           a.professional_id,
           a.status,
           p.duration_minutes
         FROM appointments a
         JOIN procedures p
           ON p.id = a.procedure_id
          AND p.clinic_id = a.clinic_id
         WHERE a.id = $1
           AND a.clinic_id = $2`,
        [req.params.id, req.user.clinic_id]
      );

      if (!appointment.rows[0]) {
        return res.status(404).json({ error: 'Agendamento não encontrado.' });
      }
      if (!['pending', 'confirmed'].includes(appointment.rows[0].status)) {
        return res.status(409).json({ error: 'Agendamento concluído ou cancelado não pode ser remarcado.' });
      }

      const end = new Date(
        start.getTime() + Number(appointment.rows[0].duration_minutes) * 60000
      );

      const client = await (db.pool || db).connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`${req.user.clinic_id}:${appointment.rows[0].professional_id}`]
        );
        const conflict = await client.query(
          `SELECT 1 FROM appointments
           WHERE clinic_id = $1 AND professional_id = $2 AND id <> $3
             AND status <> 'cancelled' AND starts_at < $5 AND ends_at > $4
           LIMIT 1`,
          [
            req.user.clinic_id,
            appointment.rows[0].professional_id,
            req.params.id,
            start.toISOString(),
            end.toISOString()
          ]
        );
        if (conflict.rows[0]) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'Horário indisponível.' });
        }
        result = await client.query(
          `UPDATE appointments
           SET starts_at = $1, ends_at = $2, status = 'confirmed', updated_at = now()
           WHERE id = $3 AND clinic_id = $4
           RETURNING *`,
          [start.toISOString(), end.toISOString(), req.params.id, req.user.clinic_id]
        );
        await client.query('COMMIT');
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch {}
        throw error;
      } finally {
        client.release();
      }
    } else {
      const current = await db.query(
        'SELECT status FROM appointments WHERE id = $1 AND clinic_id = $2',
        [req.params.id, req.user.clinic_id]
      );
      if (!current.rows[0]) {
        return res.status(404).json({ error: 'Agendamento não encontrado.' });
      }
      const transitions = {
        pending: ['confirmed', 'cancelled'],
        confirmed: ['completed', 'cancelled'],
        completed: [],
        cancelled: [],
      };
      if (status !== undefined && !transitions[current.rows[0].status]?.includes(status)) {
        return res.status(409).json({ error: 'Transição de status não permitida.' });
      }
      result = await db.query(
        `UPDATE appointments
         SET status = COALESCE($1, status),
             cancelled_reason = COALESCE($2, cancelled_reason),
             updated_at = now()
         WHERE id = $3
           AND clinic_id = $4
         RETURNING *`,
        [
          status,
          cancelled_reason,
          req.params.id,
          req.user.clinic_id
        ]
      );
    }

    if (!result.rows[0]) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

app.get('/api/marketing/templates', requireAuth, async (req, res, next) => {
  try {
    const area = req.query.area || req.query.especialidade;
    const { formato, tema, busca, favoritos, ordenar } = req.query;
    const clinicId = req.user?.clinic_id || null;
    const allowedTemplates = MarketingTemplateLibrary.getAvailableTemplates();
    const catalogIds = allowedTemplates.map(template => template.catalog_id);
    const calendarById = new Map(allowedTemplates.map(template => [template.catalog_id, template]));
    const conditions = ['t.ativo = true', 't.catalog_id = ANY($1::text[])'];
    const params = [catalogIds];
    const addFilter = (column, value, allowed) => {
      if (!value) return;
      if (!allowed.includes(value)) throw new Error(`Filtro inválido: ${column}.`);
      params.push(value);
      conditions.push(`${column} = $${params.length}`);
    };
    addFilter('t.especialidade', area, marketingSpecialties);
    addFilter('t.formato', formato, marketingFormats);
    addFilter('t.tema', tema, marketingThemes);
    if (busca) {
      params.push(`%${String(busca).slice(0, 100)}%`);
      conditions.push(`(t.titulo ILIKE $${params.length} OR t.conteudo::text ILIKE $${params.length})`);
    }
    if (favoritos === 'true') {
      params.push(clinicId);
      conditions.push(`EXISTS (
        SELECT 1 FROM marketing_templates_usuario f
        WHERE f.clinic_id = $${params.length}
          AND f.template_id_origem = t.id AND f.favorito = true
      )`);
    }
    const orderBy = ordenar === 'mais_usados'
      ? 't.uso_count DESC, t.data_liberacao DESC'
      : 't.data_liberacao DESC, t.catalog_id';
    const library = await db.query(
      `SELECT t.*,
         EXISTS (
           SELECT 1 FROM marketing_templates_usuario f
           WHERE f.clinic_id = $${params.length + 1}
             AND f.template_id_origem = t.id AND f.favorito = true
         ) AS favorito
       FROM marketing_templates t
       WHERE ${conditions.join(' AND ')}
       ORDER BY ${orderBy}`,
      [...params, clinicId]
    );
    const customParams = [clinicId];
    const customConditions = ['u.clinic_id = $1'];
    if (area) {
      customParams.push(area);
      customConditions.push(`t.especialidade = $${customParams.length}`);
    }
    if (formato) {
      customParams.push(formato);
      customConditions.push(`t.formato = $${customParams.length}`);
    }
    if (tema) {
      customParams.push(tema);
      customConditions.push(`t.tema = $${customParams.length}`);
    }
    if (busca) {
      customParams.push(`%${String(busca).slice(0, 100)}%`);
      customConditions.push(`(u.titulo ILIKE $${customParams.length} OR u.conteudo_editado::text ILIKE $${customParams.length})`);
    }
    if (favoritos === 'true') customConditions.push('u.favorito = true');
    const custom = await db.query(
      `SELECT u.*, t.especialidade,
              COALESCE(u.conteudo_editado->>'formato', t.formato) AS formato,
              t.tema, t.origem, t.gerado_em,
              t.catalog_id
       FROM marketing_templates_usuario u
       LEFT JOIN marketing_templates t ON t.id = u.template_id_origem
       WHERE ${customConditions.join(' AND ')}
       ORDER BY u.atualizado_em DESC
       LIMIT 100`,
      customParams
    );
    const profileResult = clinicId ? await db.query(
      `SELECT s.*, c.name AS clinic_name
       FROM clinic_settings s
       JOIN clinics c ON c.id = s.clinic_id
       WHERE s.clinic_id = $1
       ORDER BY s.id DESC LIMIT 1`,
      [clinicId]
    ) : { rows: [] };
    const profile = toClinicProfile(profileResult.rows[0]);
    const renderPreview = (title, content) => substituteVariables(
      `${title}\n${content.legenda || content.roteiro || ''}`,
      profile
    );
    const libraryRows = library.rows.map(template => {
      const calendar = calendarById.get(template.catalog_id);
      return {
        ...template,
        area: template.especialidade,
        data_liberacao: calendar?.data_liberacao || template.data_liberacao,
        novo_hoje: calendar?.novo_hoje || false,
        preview: renderPreview(template.titulo, template.conteudo),
      };
    }).filter(template => {
      if (favoritos === 'true' && !template.favorito) return false;
      return true;
    });
    res.json({
      library: libraryRows,
      custom: custom.rows.map(template => ({
        area: template.especialidade,
        ...template,
        preview: renderPreview(template.titulo, template.conteudo_editado),
      })),
    });
  } catch (error) {
    if (error.message.startsWith('Filtro inválido:')) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.get('/api/marketing/profile', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT s.*, c.name AS clinic_name
       FROM clinic_settings s
       JOIN clinics c ON c.id = s.clinic_id
       WHERE s.clinic_id = $1
       ORDER BY s.id DESC
       LIMIT 1`,
      [req.user.clinic_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Dados da clínica não encontrados.' });
    res.json(toClinicProfile(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.put('/api/marketing/profile', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const fields = {
      professional_name: 'nome_profissional',
      professional_registration: 'registro_profissional',
      specialty: 'especialidade',
      city: 'cidade',
      phone: 'telefone',
      whatsapp: 'whatsapp',
      instagram: 'instagram',
      address: 'endereco',
      logo_url: 'logo_url',
    };
    for (const [column, key] of Object.entries(fields)) {
      if (req.body[key] !== undefined &&
          (typeof req.body[key] !== 'string' || req.body[key].length > 500)) {
        return res.status(400).json({ error: `Campo inválido: ${key}.` });
      }
    }
    const businessName = req.body.nome_clinica;
    if (businessName !== undefined &&
        (typeof businessName !== 'string' || !businessName.trim() || businessName.length > 200)) {
      return res.status(400).json({ error: 'Nome da clínica inválido.' });
    }
    const result = await db.query(
      `UPDATE clinic_settings
       SET business_name = COALESCE($1, business_name),
           professional_name = COALESCE($2, professional_name),
           professional_registration = COALESCE($3, professional_registration),
           specialty = COALESCE($4, specialty),
           city = COALESCE($5, city), phone = COALESCE($6, phone),
           whatsapp = COALESCE($7, whatsapp), instagram = COALESCE($8, instagram),
           address = COALESCE($9, address), logo_url = COALESCE($10, logo_url),
           updated_at = now()
       WHERE clinic_id = $11
       RETURNING *`,
      [
        businessName?.trim() || null,
        ...Object.values(fields).map(key => req.body[key] ?? null),
        req.user.clinic_id,
      ]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Dados da clínica não encontrados.' });
    res.json(toClinicProfile(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.post('/api/marketing/templates/:id/use', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `UPDATE marketing_templates SET uso_count = uso_count + 1
       WHERE id = $1 AND ativo = true
       RETURNING uso_count`,
      [req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Template não encontrado.' });
    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

app.post('/api/marketing/templates/:id/copy', requireAuth, async (req, res, next) => {
  try {
    const source = await getLibraryTemplate(db, req.params.id);
    if (!source) return res.status(404).json({ error: 'Template não encontrado.' });
    const title = req.body.titulo === undefined ? source.titulo : req.body.titulo;
    const content = req.body.conteudo === undefined ? source.conteudo : req.body.conteudo;
    const format = content?.formato || source.formato;
    if (typeof title !== 'string' || !title.trim() || title.length > 140) {
      return res.status(400).json({ error: 'Título inválido.' });
    }
    if (!marketingFormats.includes(format)) {
      return res.status(400).json({ error: 'Formato inválido.' });
    }
    try {
      validateTemplate({ ...source, formato: format, titulo: title, conteudo: content });
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const saved = await saveUserTemplate(db, {
      clinicId: req.user.clinic_id,
      userId: req.user.sub,
      sourceTemplate: source,
      content,
      title: title.trim(),
      duplicate: req.query.duplicar === 'true',
    });
    res.status(201).json(saved);
  } catch (error) {
    next(error);
  }
});

app.post('/api/marketing/templates/:id/favorite', requireAuth, async (req, res, next) => {
  try {
    if (typeof req.body.favorito !== 'boolean') {
      return res.status(400).json({ error: 'Informe favorito como valor booleano.' });
    }
    const source = await getLibraryTemplate(db, req.params.id);
    if (!source) return res.status(404).json({ error: 'Template não encontrado.' });
    if (!req.body.favorito) {
      await db.query(
        `UPDATE marketing_templates_usuario SET favorito = false, atualizado_em = now()
         WHERE clinic_id = $1 AND template_id_origem = $2`,
        [req.user.clinic_id, source.id]
      );
      return res.json({ favorito: false });
    }
    const existing = await db.query(
      `SELECT id FROM marketing_templates_usuario
       WHERE clinic_id = $1 AND template_id_origem = $2
       ORDER BY atualizado_em DESC LIMIT 1`,
      [req.user.clinic_id, source.id]
    );
    if (existing.rows[0]) {
      await db.query(
        `UPDATE marketing_templates_usuario
         SET favorito = true, atualizado_em = now()
         WHERE id = $1 AND clinic_id = $2`,
        [existing.rows[0].id, req.user.clinic_id]
      );
      return res.json({ favorito: true, id: existing.rows[0].id });
    }
    const copy = await saveUserTemplate(db, {
      clinicId: req.user.clinic_id,
      userId: req.user.sub,
      sourceTemplate: source,
      content: source.conteudo,
      title: source.titulo,
      favorite: true,
    });
    res.json({ favorito: true, id: copy.id });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/marketing/user-templates/:id', requireAuth, async (req, res, next) => {
  try {
    const copy = await getScopedUserTemplate(db, req.params.id, req.user.clinic_id);
    if (!copy) return res.status(404).json({ error: 'Template da clínica não encontrado.' });
    const source = copy.template_id_origem
      ? await getLibraryTemplate(db, copy.template_id_origem)
      : null;
    const specialty = source?.especialidade || req.body.especialidade;
    const format = req.body.conteudo?.formato || req.body.formato || source?.formato;
    const theme = source?.tema || req.body.tema;
    const template = {
      especialidade: specialty,
      formato: format,
      tema: theme,
      titulo: req.body.titulo,
      conteudo: req.body.conteudo,
      variaveis: source?.variaveis || req.body.variaveis || [],
    };
    try {
      validateTemplate(template);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const result = await db.query(
      `UPDATE marketing_templates_usuario
       SET titulo = $1, conteudo_editado = $2::jsonb, atualizado_em = now()
       WHERE id = $3 AND clinic_id = $4
       RETURNING *`,
      [template.titulo.trim(), JSON.stringify(template.conteudo), copy.id, req.user.clinic_id]
    );
    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

app.post('/api/marketing/user-templates/:id/favorite', requireAuth, async (req, res, next) => {
  try {
    if (typeof req.body.favorito !== 'boolean') {
      return res.status(400).json({ error: 'Informe favorito como valor booleano.' });
    }
    const result = await db.query(
      `UPDATE marketing_templates_usuario SET favorito = $1, atualizado_em = now()
       WHERE id = $2 AND clinic_id = $3 RETURNING favorito`,
      [req.body.favorito, req.params.id, req.user.clinic_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Template da clínica não encontrado.' });
    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

app.post('/api/marketing/user-templates/:id/duplicate', requireAuth, async (req, res, next) => {
  try {
    const source = await getScopedUserTemplate(db, req.params.id, req.user.clinic_id);
    if (!source) return res.status(404).json({ error: 'Template da clínica não encontrado.' });
    const result = await db.query(
      `INSERT INTO marketing_templates_usuario
         (clinic_id, user_id, template_id_origem, titulo, conteudo_editado)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING *`,
      [
        req.user.clinic_id,
        req.user.sub,
        source.template_id_origem,
        `${source.titulo} (cópia)`,
        JSON.stringify(source.conteudo_editado),
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

app.post('/api/marketing/user-templates/:id/restore', requireAuth, async (req, res, next) => {
  try {
    const copy = await getScopedUserTemplate(db, req.params.id, req.user.clinic_id);
    if (!copy || !copy.template_id_origem) {
      return res.status(404).json({ error: 'Template original não encontrado.' });
    }
    const source = await getLibraryTemplate(db, copy.template_id_origem);
    if (!source) return res.status(404).json({ error: 'Template original não encontrado.' });
    const result = await db.query(
      `UPDATE marketing_templates_usuario
       SET titulo = $1, conteudo_editado = $2::jsonb, atualizado_em = now()
       WHERE id = $3 AND clinic_id = $4 RETURNING *`,
      [source.titulo, JSON.stringify(source.conteudo), copy.id, req.user.clinic_id]
    );
    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/marketing/user-templates/:id', requireAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `DELETE FROM marketing_templates_usuario
       WHERE id = $1 AND clinic_id = $2
       RETURNING id`,
      [req.params.id, req.user.clinic_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Template da clínica não encontrado.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

async function processMetaIncoming(channel, accountId, externalId, incoming, providerMessageId) {
  if (!accountId || !externalId || typeof providerMessageId !== 'string' || !providerMessageId) return;
  const integration = await getMetaIntegrationForWebhook(db, channel, String(accountId));
  if (!integration) return;
  const plan = await getClinicPlan(db, integration.clinic_id);
  if (!plan.features.whatsapp) {
    console.info(`Secretaria WhatsApp ignorada para clínica no plano ${plan.name}.`);
    return;
  }

  let text = typeof incoming === 'string' ? incoming : incoming?.text;
  const mediaType = channel === 'whatsapp' && typeof incoming === 'object'
    ? incoming?.type
    : null;
  let options = {};
  if (mediaType === 'audio' && incoming.audio?.id) {
    options.receivedAudio = true;
    try {
      const audio = await downloadWhatsAppMedia(integration, incoming.audio.id);
      text = await transcribeAudio({
        buffer: audio.buffer,
        mimeType: audio.mimeType,
        filename: audio.filename,
      });
    } catch (error) {
      console.error('Falha ao receber/transcrever áudio WhatsApp:', error.message);
      text = '[Áudio recebido; transcrição indisponível]';
      options.transcriptionError = true;
    }
  } else if (mediaType === 'image' && incoming.image?.id) {
    text = '[Imagem recebida]';
    options.receivedImage = true;
  }
  if (typeof text !== 'string' || !text.trim()) return;

  const processed = await anaReply(
    integration.clinic_id,
    channel,
    String(externalId),
    text.trim().slice(0, 12000),
    providerMessageId,
    options
  );
  if (!processed?.reply || processed.duplicate) return;

  const sentSteps = processed.sent || {};
  let deliveryIncomplete = false;
  let preparedAudio = null;
  if (processed.sendAudio && !sentSteps.audio) {
    try {
      const audio = await generateSpeech(processed.reply);
      const mediaId = await uploadWhatsAppMedia(integration, {
        buffer: audio,
        mimeType: 'audio/mpeg',
        filename: 'resposta-secretaria.mp3',
      });
      preparedAudio = { mediaId, mimeType: 'audio/mpeg' };
    } catch (error) {
      console.error('Falha ao preparar resposta em áudio WhatsApp:', error.message);
      if (!sentSteps.text) {
        processed.reply = 'Posso continuar te atendendo por texto. Como posso ajudar?';
      }
      await persistAnaReply(
        db,
        integration.clinic_id,
        processed.conversationId,
        processed.inboundMessageId,
        processed.reply,
        { media: processed.media, sendAudio: false, sent: sentSteps }
      );
    }
  }
  if (!sentSteps.text) {
    const sent = await sendMetaMessage(channel, String(externalId), processed.reply, integration);
    await markAnaReplyStep(
      db, integration.clinic_id, processed.inboundMessageId, { text: true }
    );
    await db.query(
      `INSERT INTO messages
         (clinic_id, conversation_id, direction, sender, body, provider_message_id)
       VALUES ($1, $2, 'outbound', 'ana', $3, $4)`,
      [
        integration.clinic_id,
        processed.conversationId,
        processed.reply,
        sent.messages?.[0]?.id || null,
      ]
    );
  }
  if (preparedAudio && !sentSteps.audio) {
    let audioSent;
    try {
      audioSent = await sendWhatsAppMedia(
        integration, String(externalId), preparedAudio.mediaId, 'audio'
      );
    } catch (error) {
      console.error('Falha ao enviar áudio WhatsApp:', error.message);
      deliveryIncomplete = true;
    }
    if (audioSent) {
      await markAnaReplyStep(
        db, integration.clinic_id, processed.inboundMessageId, { audio: true }
      );
      await db.query(
        `INSERT INTO messages
           (clinic_id, conversation_id, direction, sender, message_type, body, provider_message_id, metadata)
         VALUES ($1, $2, 'outbound', 'ana', 'audio', $3, $4, $5::jsonb)`,
        [
          integration.clinic_id,
          processed.conversationId,
          '[Resposta em áudio]',
          audioSent.messages?.[0]?.id || null,
          JSON.stringify({ mime_type: preparedAudio.mimeType }),
        ]
      );
    }
  }
  for (const [index, media] of (processed.media || []).entries()) {
    const stepName = `media_${index}`;
    if (sentSteps[stepName]) continue;
    let mediaSent;
    try {
      const mediaId = await uploadWhatsAppMedia(integration, {
        buffer: media.data,
        mimeType: media.mime_type,
        filename: media.filename,
      });
      mediaSent = await sendWhatsAppMedia(
        integration, String(externalId), mediaId, media.media_type, media.caption
      );
    } catch (error) {
      console.error('Falha ao enviar mídia autorizada WhatsApp:', error.message);
      deliveryIncomplete = true;
      const noticeStep = `media_notice_${index}`;
      if (sentSteps[noticeStep]) continue;
      await sendMetaMessage(
        channel,
        String(externalId),
        'Não consegui enviar a mídia agora. A equipe poderá compartilhar quando estiver disponível.',
        integration
      );
      await markAnaReplyStep(
        db, integration.clinic_id, processed.inboundMessageId, { [noticeStep]: true }
      );
      continue;
    }
    await markAnaReplyStep(
      db, integration.clinic_id, processed.inboundMessageId, { [stepName]: true }
    );
    await db.query(
      `INSERT INTO messages
         (clinic_id, conversation_id, direction, sender, message_type, body, provider_message_id, metadata)
       VALUES ($1, $2, 'outbound', 'ana', $3, $4, $5, $6::jsonb)`,
      [
        integration.clinic_id,
        processed.conversationId,
        media.media_type,
        media.caption || `[${media.media_type === 'image' ? 'Imagem' : 'Áudio'} enviado]`,
        mediaSent.messages?.[0]?.id || null,
        JSON.stringify({ filename: media.filename, mime_type: media.mime_type }),
      ]
    );
  }
  if (deliveryIncomplete) {
    throw new Error('Envio de mídia da secretaria pendente; aguarda retry do webhook.');
  }
  await db.query(
    `UPDATE messages
     SET metadata = COALESCE(metadata, '{}'::jsonb) - 'ana_pending_reply'
     WHERE id = $1 AND clinic_id = $2`,
    [processed.inboundMessageId, integration.clinic_id]
  );
}

app.get('/webhooks/meta', verifyWebhook);
app.post('/webhooks/meta', verifySignature, async (req, res, next) => {
  try {
    const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
    for (const entry of entries) {
      for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
        const value = change.value || {};
        for (const event of Array.isArray(value.messaging) ? value.messaging : []) {
          await processMetaIncoming(
            'instagram', entry.id, event.sender?.id, event.message, event.message?.mid
          );
        }
        for (const message of Array.isArray(value.messages) ? value.messages : []) {
          await processMetaIncoming(
            'whatsapp',
            value.metadata?.phone_number_id,
            message.from,
            message,
            message.id
          );
        }
      }
      for (const event of Array.isArray(entry.messaging) ? entry.messaging : []) {
        await processMetaIncoming(
          'instagram', entry.id, event.sender?.id, event.message, event.message?.mid
        );
      }
    }
    return res.sendStatus(200);
  } catch (error) {
    return next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error('Erro interno:', error);
  res.status(500).json({ error: 'Erro interno do servidor.' });
});
const path = require('path');

app.use(express.static(path.join(__dirname, '..')));
const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`Clinnor API ouvindo na porta ${port}`);
  publishDueLots(db).catch(error => {
    console.error('Falha ao verificar lotes pendentes de Marketing:', error.message);
  });
  scheduleCatalogJob(db);
});
