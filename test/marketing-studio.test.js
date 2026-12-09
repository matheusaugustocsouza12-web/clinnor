const test = require('node:test');
const assert = require('node:assert/strict');
const { createCatalogSeed } = require('../src/marketing-catalog-seed');
const {
  lintCatalogTemplate,
  getScopedDesign,
  nextSaoPauloSix,
  stripExif,
  validateBrandKit,
  validateCatalogPublication,
  validateDesign,
  validateUpload,
} = require('../src/marketing-studio');
const library = require('../src/marketing-library');
const { saveUserTemplate } = require('../src/marketing-templates');

test('seed do estúdio inclui famílias, variações, lotes e adesivos originais', () => {
  const seed = createCatalogSeed('2026-11-30');
  assert.equal(seed.lots.length, 15);
  assert.ok(seed.lots.every(lot => lot.model_keys.length === 4));
  assert.ok(seed.lots.every((lot, index) =>
    lot.release_date === library.getAllTemplates('2026-11-30')[0].data_liberacao ||
    Date.parse(`${lot.release_date}T00:00:00Z`) === Date.parse('2026-11-30T00:00:00Z') + index * 2 * 86400000
  ));
  for (const specialty of library.AREAS) {
    const models = seed.models.filter(model => model.specialty === specialty);
    const stickers = seed.stickers.filter(sticker => sticker.specialty === specialty);
    assert.equal(models.length, 40);
    assert.ok(models.every(model => model.variations.length >= 4 && model.variations.length <= 6));
    assert.equal(stickers.length, 150);
    assert.ok(stickers.every(sticker => sticker.svg.startsWith('<svg ') && !sticker.svg.includes('<script')));
  }
});

test('designs e brand kits validam formato, limites e isolamento de conteúdo', () => {
  const valid = {
    title: 'Post educativo',
    specialty: 'HOF',
    procedure: 'Geral',
    format: 'Feed 1:1',
    pages: [{ elements: [{ type: 'text', text: 'Informação responsável' }] }],
  };
  assert.doesNotThrow(() => validateDesign(valid));
  assert.throws(() => validateDesign({ ...valid, pages: [] }), /1 a 30 páginas/);
  assert.throws(() => validateDesign({
    ...valid, pages: [{ elements: [{ type: 'script', text: 'x' }] }],
  }), /Elemento de design inválido/);
  assert.deepEqual(validateBrandKit({
    colors: ['#2563EB', '#172554'],
    fonts: ['Manrope', 'Arial'],
  }).colors, ['#2563EB', '#172554']);
  assert.throws(() => validateBrandKit({
    colors: ['blue'], fonts: ['Manrope'],
  }), /cores hexadecimais/);
});

test('designs só são resolvidos para a clínica autenticada', async () => {
  const rows = [{
    id: 'design-a', clinic_id: 'clinic-a', title: 'Rascunho',
  }];
  const db = {
    async query(_sql, params) {
      return { rows: rows.filter(row => row.id === params[0] && row.clinic_id === params[1]) };
    },
  };
  assert.equal(await getScopedDesign(db, 'design-a', 'clinic-b'), null);
  assert.equal((await getScopedDesign(db, 'design-a', 'clinic-a')).title, 'Rascunho');
});

test('salvar uma edição cria cópia e nunca altera o template global', async () => {
  const statements = [];
  const db = {
    async query(sql) {
      statements.push(sql);
      return { rows: [{ id: 'clinic-copy' }], rowCount: 1 };
    },
  };
  const sourceTemplate = library.getAllTemplates('2026-11-30')[0];
  await saveUserTemplate(db, {
    clinicId: 'clinic-a',
    userId: 'user-a',
    sourceTemplate,
    title: 'Minha arte',
    content: sourceTemplate.conteudo,
    duplicate: true,
  });
  assert.ok(statements.some(sql => sql.includes('INSERT INTO marketing_templates_usuario')));
  assert.ok(statements.every(sql => !/UPDATE\s+marketing_templates\b/i.test(sql)));
});

test('lint bloqueia baixa legibilidade e passa modelos com contraste e zonas seguras', () => {
  const template = library.getAllTemplates('2026-11-30')[0];
  const layout = [{ margin: 80, maxFonts: 2, safeTop: 260, safeBottom: 320 }];
  assert.equal(lintCatalogTemplate(template, layout).passed, true);
  const lowContrast = structuredClone(template);
  lowContrast.conteudo.cor_texto = lowContrast.conteudo.cor_fundo;
  assert.equal(lintCatalogTemplate(lowContrast, layout).passed, false);
  const imageTemplate = structuredClone(template);
  imageTemplate.conteudo.imagem_fundo = `data:image/png;base64,${'a'.repeat(32)}`;
  assert.equal(validateCatalogPublication(imageTemplate, layout, []).passed, false);
});

test('job agenda a publicação diária às 06h no fuso de São Paulo', () => {
  const beforeSix = new Date('2026-11-30T08:30:00Z');
  assert.equal(nextSaoPauloSix(beforeSix), Date.parse('2026-11-30T09:00:00Z'));
  const afterSix = new Date('2026-11-30T10:00:00Z');
  assert.equal(nextSaoPauloSix(afterSix), Date.parse('2026-12-01T09:00:00Z'));
});

test('remove metadados EXIF de JPEG, PNG e WebP enviados', () => {
  const jpeg = Buffer.from([
    0xff, 0xd8,
    0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0xff, 0xe0, 0x00, 0x04, 0x01, 0x02,
    0xff, 0xda, 0x00, 0x02, 0x01, 0x02, 0xff, 0xd9,
  ]);
  assert.equal(stripExif('image/jpeg', jpeg).includes(Buffer.from('Exif')), false);

  const pngChunk = (name, data) => {
    const type = Buffer.from(name);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    return Buffer.concat([size, type, data, Buffer.alloc(4)]);
  };
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('eXIf', Buffer.from('metadata')),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  assert.equal(stripExif('image/png', png).includes(Buffer.from('eXIf')), false);

  const webpChunk = (name, data) => {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(data.length);
    return Buffer.concat([Buffer.from(name), size, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const webpBody = Buffer.concat([Buffer.from('WEBP'), webpChunk('EXIF', Buffer.from('metadata'))]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF');
  riff.writeUInt32LE(webpBody.length, 4);
  const webp = Buffer.concat([riff, webpBody]);
  assert.equal(stripExif('image/webp', webp).includes(Buffer.from('EXIF')), false);
});

test('validador de mídia armazena JPEG sem EXIF e recusa conteúdo falso', () => {
  const image = Buffer.from([
    0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0xff, 0xda, 0x00, 0x02, 0x01, 0x02, 0xff, 0xd9,
  ]);
  const upload = validateUpload({
    filename: 'foto.jpg',
    mime_type: 'image/jpeg',
    data_url: `data:image/jpeg;base64,${image.toString('base64')}`,
  });
  assert.equal(Buffer.from(upload.data_url.split(',')[1], 'base64').includes(Buffer.from('Exif')), false);
  assert.throws(() => validateUpload({
    filename: 'foto.jpg',
    mime_type: 'image/jpeg',
    data_url: 'data:image/jpeg;base64,aGVsbG8=',
  }), /conteúdo do arquivo/);
});
