const test = require('node:test');
const assert = require('node:assert/strict');
const {
  downloadWhatsAppMedia,
  sendWhatsAppMedia,
  uploadWhatsAppMedia,
} = require('../src/meta');

const integration = { access_token: 'test-token', phone_number_id: 'phone-id' };

test('WhatsApp media upload uses the clinic phone-number endpoint and multipart payload', async t => {
  let captured;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({ id: 'media-id' }), { status: 200 });
  });

  const mediaId = await uploadWhatsAppMedia(integration, {
    buffer: Buffer.from([1, 2, 3]),
    mimeType: 'audio/mpeg',
    filename: 'reply.mp3',
  });

  assert.equal(mediaId, 'media-id');
  assert.equal(captured.url, 'https://graph.facebook.com/v21.0/phone-id/media');
  assert.equal(captured.options.method, 'POST');
  assert.ok(captured.options.body instanceof FormData);
  assert.equal(captured.options.body.get('messaging_product'), 'whatsapp');
});

test('WhatsApp image delivery sends only the selected media id', async t => {
  let payload;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    payload = JSON.parse(options.body);
    return new Response(JSON.stringify({ messages: [{ id: 'sent-id' }] }), { status: 200 });
  });

  const result = await sendWhatsAppMedia(integration, '5511999999999', 'approved-id', 'image', 'Imagem autorizada');

  assert.equal(result.messages[0].id, 'sent-id');
  assert.equal(payload.type, 'image');
  assert.deepEqual(payload.image, { id: 'approved-id', caption: 'Imagem autorizada' });
});

test('WhatsApp media downloader rejects untrusted URLs returned by metadata', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return new Response(JSON.stringify({ url: 'http://127.0.0.1/private' }), { status: 200 });
  });

  await assert.rejects(
    downloadWhatsAppMedia(integration, 'incoming-media-id'),
    /origem de mídia não permitida/
  );
  assert.equal(calls, 1);
});
