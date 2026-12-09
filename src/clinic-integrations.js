const crypto = require('crypto');

const CHANNELS = new Set(['whatsapp', 'instagram']);

function encryptionKey() {
  const encoded = process.env.INTEGRATION_ENCRYPTION_KEY;
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('INTEGRATION_ENCRYPTION_KEY deve ser uma chave base64 válida de 32 bytes.');
  }
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) {
    throw new Error('INTEGRATION_ENCRYPTION_KEY deve representar exatamente 32 bytes.');
  }
  return key;
}

function encryptToken(token) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), nonce);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    nonce: nonce.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

function decryptToken(integration) {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    Buffer.from(integration.access_token_nonce, 'base64')
  );
  decipher.setAuthTag(Buffer.from(integration.access_token_tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(integration.access_token_ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function publicIntegration(integration) {
  return {
    channel: integration.channel,
    external_account_id: integration.external_account_id,
    phone_number_id: integration.phone_number_id,
    active: integration.active,
    configured: true,
    updated_at: integration.updated_at,
  };
}

async function getMetaIntegrationByClinic(db, clinicId, channel) {
  if (!CHANNELS.has(channel)) throw new Error('Canal Meta inválido.');
  const result = await db.query(
    `SELECT * FROM clinic_integrations
     WHERE clinic_id = $1 AND channel = $2 AND active = true`,
    [clinicId, channel]
  );
  if (!result.rows[0]) return null;
  return { ...result.rows[0], access_token: decryptToken(result.rows[0]) };
}

async function getMetaIntegrationForWebhook(db, channel, accountId) {
  if (!CHANNELS.has(channel) || typeof accountId !== 'string' || !accountId) return null;
  const accountColumn = channel === 'whatsapp' ? 'phone_number_id' : 'external_account_id';
  const result = await db.query(
    `SELECT * FROM clinic_integrations
     WHERE channel = $1 AND ${accountColumn} = $2 AND active = true`,
    [channel, accountId]
  );
  if (!result.rows[0]) return null;
  return { ...result.rows[0], access_token: decryptToken(result.rows[0]) };
}

function validAccountId(value) {
  return typeof value === 'string' &&
    value.length <= 120 &&
    /^[A-Za-z0-9._:-]+$/.test(value);
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function registerMetaIntegrationRoutes(app, { db, requireAuth, requireRole }) {
  app.get('/api/integrations/meta', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
    const result = await db.query(
      `SELECT channel, external_account_id, phone_number_id, active, updated_at
       FROM clinic_integrations
       WHERE clinic_id = $1
       ORDER BY channel`,
      [req.user.clinic_id]
    );
    return res.json(result.rows.map(publicIntegration));
  }));

  app.put('/api/integrations/meta/:channel', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
    const { channel } = req.params;
    const { external_account_id: accountId, phone_number_id: phoneNumberId, access_token: accessToken } = req.body;
    if (!CHANNELS.has(channel) ||
        !validAccountId(accountId) ||
        (channel === 'whatsapp' && !validAccountId(phoneNumberId)) ||
        (channel === 'instagram' && phoneNumberId !== undefined && phoneNumberId !== null) ||
        typeof accessToken !== 'string' || accessToken.length < 20 || accessToken.length > 8192) {
      return res.status(400).json({ error: 'Dados da integração Meta inválidos.' });
    }

    const sealed = encryptToken(accessToken);
    const client = await (db.pool || db).connect();
    try {
      await client.query('BEGIN');
      const saved = await client.query(
        `INSERT INTO clinic_integrations
           (clinic_id, channel, external_account_id, phone_number_id,
            access_token_ciphertext, access_token_nonce, access_token_tag, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (clinic_id, channel) DO UPDATE SET
           external_account_id = EXCLUDED.external_account_id,
           phone_number_id = EXCLUDED.phone_number_id,
           access_token_ciphertext = EXCLUDED.access_token_ciphertext,
           access_token_nonce = EXCLUDED.access_token_nonce,
           access_token_tag = EXCLUDED.access_token_tag,
           active = true,
           updated_at = now()
         RETURNING channel, external_account_id, phone_number_id, active, updated_at`,
        [
          req.user.clinic_id, channel, accountId, channel === 'whatsapp' ? phoneNumberId : null,
          sealed.ciphertext, sealed.nonce, sealed.tag, req.user.sub,
        ]
      );
      await client.query(
        `INSERT INTO clinic_audit_log (clinic_id, user_id, action, entity_type, details)
         VALUES ($1, $2, 'integration_configured', 'clinic_integration', $3::jsonb)`,
        [req.user.clinic_id, req.user.sub, JSON.stringify({ channel, external_account_id: accountId })]
      );
      await client.query('COMMIT');
      return res.json(publicIntegration(saved.rows[0]));
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') {
        return res.status(409).json({ error: 'Esta conta Meta já está associada a outra clínica.' });
      }
      throw error;
    } finally {
      client.release();
    }
  }));

  app.delete('/api/integrations/meta/:channel', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
    if (!CHANNELS.has(req.params.channel)) {
      return res.status(400).json({ error: 'Canal Meta inválido.' });
    }
    const result = await db.query(
      `UPDATE clinic_integrations SET active = false, updated_at = now()
       WHERE clinic_id = $1 AND channel = $2
       RETURNING channel`,
      [req.user.clinic_id, req.params.channel]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Integração não encontrada.' });
    await db.query(
      `INSERT INTO clinic_audit_log (clinic_id, user_id, action, entity_type, details)
       VALUES ($1, $2, 'integration_disabled', 'clinic_integration', $3::jsonb)`,
      [req.user.clinic_id, req.user.sub, JSON.stringify({ channel: req.params.channel })]
    );
    return res.status(204).end();
  }));
}

module.exports = {
  decryptToken,
  encryptToken,
  getMetaIntegrationByClinic,
  getMetaIntegrationForWebhook,
  publicIntegration,
  registerMetaIntegrationRoutes,
};
