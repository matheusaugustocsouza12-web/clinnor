const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getScopedUserTemplate,
  substituteVariables,
  validateTemplate,
} = require('../src/marketing-templates');
const library = require('../src/marketing-library');

test('entrega pelo menos 60 templates únicos para cada área', () => {
  const templates = library.getAllTemplates('2026-11-30');
  assert.equal(templates.length, 138);
  for (const area of library.AREAS) {
    const areaTemplates = templates.filter(template => template.area === area);
    assert.equal(areaTemplates.length, 69);
    assert.equal(new Set(areaTemplates.map(template => template.catalog_id)).size, 69);
    areaTemplates.forEach(validateTemplate);
  }
});

test('valida imagens enviadas sem rejeitar data URLs dentro do limite', () => {
  const template = library.getAllTemplates('2026-11-30')[0];
  template.conteudo.imagem_fundo = `data:image/webp;base64,${'a'.repeat(1024)}`;
  assert.doesNotThrow(() => validateTemplate(template));

  template.conteudo.logo_url = `data:image/webp;base64,${'a'.repeat(800000)}`;
  assert.throws(() => validateTemplate(template), /Campo de conteúdo inválido: logo_url/);

  template.conteudo.logo_url = 'https://example.com/logo.webp';
  assert.throws(() => validateTemplate(template), /Imagem inválida em logo_url/);
});

test('calendário começa hoje, libera itens diariamente por 90 dias e recicla', () => {
  const calendar = library.getReleaseCalendar('2026-11-30');
  assert.ok(library.getAvailableTemplates('2026-11-29').length === 0);
  const firstDay = library.getAvailableTemplates('2026-11-30');
  assert.deepEqual(new Set(firstDay.map(template => template.area)), new Set(['HOF', 'Odontologia']));
  assert.ok(firstDay.every(template => template.novo_hoje));

  const offsets = new Set(calendar.map(template => {
    const released = Date.parse(`${template.data_liberacao}T00:00:00Z`);
    const start = Date.parse(`${library.START_DATE}T00:00:00Z`);
    return Math.floor((released - start) / 86400000);
  }));
  for (let day = 0; day < library.CYCLE_DAYS; day += 1) {
    assert.ok(offsets.has(day), `sem templates no dia ${day} do calendário`);
  }

  const nextCycleDay = library.getAvailableTemplates('2027-02-28');
  assert.ok(nextCycleDay.some(template => template.novo_hoje));
});

test('substitui dados da clínica e conserva variáveis desconhecidas', () => {
  assert.equal(
    substituteVariables('{{nome_clinica}} · {{nome_profissional}} · {{registro_profissional}} · {{cidade}} · {{whatsapp}} · {{instagram}} · {{incognita}}', {
      nome_clinica: 'Clínica Clinnor',
      nome_profissional: 'Dra. Ana',
      registro_profissional: 'CRO-123',
      cidade: 'São Paulo',
      whatsapp: '11999990000',
      instagram: '@clinnor',
    }),
    'Clínica Clinnor · Dra. Ana · CRO-123 · São Paulo · 11999990000 · @clinnor · {{incognita}}'
  );
});

test('cópias salvas só podem ser encontradas com a clínica correta', async () => {
  const copies = [{ id: 'template-id', clinic_id: 'clinic-a', titulo: 'Meu template' }];
  const db = {
    async query(_sql, params) {
      return { rows: copies.filter(copy => copy.id === params[0] && copy.clinic_id === params[1]) };
    },
  };
  assert.equal(await getScopedUserTemplate(db, 'template-id', 'clinic-b'), null);
  assert.equal((await getScopedUserTemplate(db, 'template-id', 'clinic-a')).titulo, 'Meu template');
});
