const crypto = require('crypto');

function verifySignature(req, res, next) {
  if (!process.env.META_APP_SECRET) {
    return res.status(503).json({ error: 'Validação do webhook Meta não configurada.' });
  }
  const signature = req.headers['x-hub-signature-256'];
  const expected = `sha256=${crypto
    .createHmac('sha256', process.env.META_APP_SECRET)
    .update(req.rawBody || '')
    .digest('hex')}`;
  if (!signature || signature.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    return res.status(401).json({ error: 'Assinatura Meta inválida.' });
  }
  return next();
}

function verifyWebhook(req, res) {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === process.env.META_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
}

async function sendMetaMessage(channel, recipientId, body, integration) {
  const accessToken = integration?.access_token;
  if (!accessToken) throw new Error('Integração Meta da clínica não configurada.');

  let url;
  let payload;
  if (channel === 'whatsapp') {
    if (!integration.phone_number_id) {
      throw new Error('Número de WhatsApp da clínica não configurado.');
    }
    url = `https://graph.facebook.com/v21.0/${encodeURIComponent(integration.phone_number_id)}/messages`;
    payload = { messaging_product: 'whatsapp', to: recipientId, type: 'text', text: { body } };
  } else {
    if (!integration.external_account_id) {
      throw new Error('Conta Instagram da clínica não configurada.');
    }
    url = `https://graph.facebook.com/v21.0/${encodeURIComponent(integration.external_account_id)}/messages`;
    payload = { recipient: { id: recipientId }, message: { text: body } };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Meta API retornou HTTP ${response.status}.`);
  }
  return response.json();
}

function graphUrl(path) {
  return `https://graph.facebook.com/v21.0/${path}`;
}

async function uploadWhatsAppMedia(integration, { buffer, mimeType, filename }) {
  const { access_token: accessToken, phone_number_id: phoneNumberId } = integration || {};
  if (!accessToken || !phoneNumberId) throw new Error('Integração de WhatsApp não configurada.');
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 16 * 1024 * 1024) {
    throw new Error('Arquivo de mídia vazio ou maior que 16 MB.');
  }
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('file', new Blob([buffer], { type: mimeType }), filename);
  const response = await fetch(graphUrl(`${encodeURIComponent(phoneNumberId)}/media`), {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!response.ok) throw new Error(`Meta não aceitou a mídia (HTTP ${response.status}).`);
  const data = await response.json();
  if (!data.id) throw new Error('A Meta não retornou o identificador da mídia.');
  return data.id;
}

async function sendWhatsAppMedia(integration, recipientId, mediaId, mediaType, caption = '') {
  const { access_token: accessToken, phone_number_id: phoneNumberId } = integration || {};
  if (!accessToken || !phoneNumberId) throw new Error('Integração de WhatsApp não configurada.');
  if (!['image', 'audio'].includes(mediaType) || typeof mediaId !== 'string' || !mediaId) {
    throw new Error('Tipo ou identificador da mídia inválido.');
  }
  const media = { id: mediaId };
  if (mediaType === 'image' && caption) media.caption = caption.slice(0, 1024);
  const response = await fetch(graphUrl(`${encodeURIComponent(phoneNumberId)}/messages`), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: recipientId,
      type: mediaType,
      [mediaType]: media,
    }),
  });
  if (!response.ok) throw new Error(`Meta não enviou a mídia (HTTP ${response.status}).`);
  return response.json();
}

async function downloadWhatsAppMedia(integration, mediaId, maxBytes = 16 * 1024 * 1024) {
  const accessToken = integration?.access_token;
  if (!accessToken || !mediaId) throw new Error('Mídia ou integração de WhatsApp inválida.');
  const metadataResponse = await fetch(graphUrl(encodeURIComponent(mediaId)), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!metadataResponse.ok) throw new Error(`Não foi possível consultar a mídia (HTTP ${metadataResponse.status}).`);
  const metadata = await metadataResponse.json();
  const mediaUrl = new URL(metadata.url);
  if (mediaUrl.protocol !== 'https:' ||
      !/(^|\.)((fbcdn\.net)|(fbsbx\.com)|(facebook\.com))$/i.test(mediaUrl.hostname)) {
    throw new Error('A Meta retornou uma origem de mídia não permitida.');
  }
  const response = await fetch(mediaUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new Error(`Não foi possível baixar a mídia (HTTP ${response.status}).`);
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > maxBytes) throw new Error('A mídia recebida excede o limite permitido.');
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('A mídia recebida excede o limite permitido.');
    }
    chunks.push(chunk);
  }
  return {
    buffer: Buffer.concat(chunks),
    mimeType: metadata.mime_type || response.headers.get('content-type') || 'application/octet-stream',
    filename: metadata.filename || `whatsapp-${mediaId}`,
  };
}

module.exports = {
  downloadWhatsAppMedia,
  sendMetaMessage,
  sendWhatsAppMedia,
  uploadWhatsAppMedia,
  verifySignature,
  verifyWebhook,
};
