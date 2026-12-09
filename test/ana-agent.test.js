const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildSystemPrompt,
  currentBrazilTime,
  extractName,
  localFallback,
} = require('../src/ana-agent');

test('system prompt includes current clinic data, services, professionals and conversation context', () => {
  const prompt = buildSystemPrompt({
    clinicName: 'Clínica Exemplo',
    clinicInfo: {
      professional_name: 'Dra. Ana',
      professional_registration: 'CRO 123',
      city: 'Campinas',
      whatsapp: '5511999999999',
    },
    services: [{ name: 'Avaliação odontológica', duration_minutes: 30 }],
    professionals: [{ name: 'Dra. Ana' }],
    patientName: 'Maria',
    history: [{ direction: 'inbound', body: 'Quero saber sobre avaliação.' }],
    settings: { ana_clinic_instructions: 'Responder com gentileza.' },
    now: new Date('2025-11-06T15:00:00.000Z'),
  });

  assert.match(prompt, /Clínica Exemplo/);
  assert.match(prompt, /Dra\. Ana/);
  assert.match(prompt, /CRO 123/);
  assert.match(prompt, /Campinas/);
  assert.match(prompt, /Avaliação odontológica/);
  assert.match(prompt, /Maria/);
  assert.match(prompt, /Responder com gentileza/);
  assert.match(prompt, /fluxo próprio que consulta e grava a agenda real/);
  assert.match(prompt, /simule essas ações/);
  assert.match(prompt, /6 de novembro de 2025/);
});

test('Brazil time formatter uses the Sao Paulo timezone', () => {
  assert.equal(
    currentBrazilTime(new Date('2025-11-06T15:00:00.000Z')),
    'quinta-feira, 6 de novembro de 2025 às 12:00'
  );
});

test('fallback truthfully identifies the virtual assistant', () => {
  assert.match(localFallback('Você é uma pessoa?', 'Maria', 'Clínica Exemplo'), /assistente virtual/);
});

test('name capture does not mistake a service request for a patient name', () => {
  assert.equal(extractName('Quero saber sobre avaliação odontológica'), '');
  assert.equal(extractName('Meu nome é Maria Silva'), 'Maria Silva');
});

test('fallback does not claim that booking or cancellation was completed', () => {
  assert.match(localFallback('Quero agendar', 'Maria', 'Clínica Exemplo'), /equipe verificar/);
  assert.match(localFallback('Quero cancelar', 'Maria', 'Clínica Exemplo'), /equipe confirmar/);
});

test('fallback escalates possible complications with urgent-care guidance', () => {
  assert.match(localFallback('Estou com febre depois do procedimento', 'Maria', 'Clínica Exemplo'), /serviço de urgência/);
});
