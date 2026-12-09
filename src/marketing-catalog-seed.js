const library = require('./marketing-library');
const { lintCatalogTemplate } = require('./marketing-studio');

const PALETTES = [
  { background: '#F0F7FF', text: '#172554', accent: '#2563EB' },
  { background: '#F3F8F5', text: '#18352D', accent: '#43846C' },
  { background: '#FBF5F1', text: '#402D28', accent: '#BB765F' },
  { background: '#F5F2FB', text: '#30254D', accent: '#8064B5' },
  { background: '#F8F8F2', text: '#303427', accent: '#879455' },
  { background: '#F2F7F9', text: '#19333D', accent: '#43899B' },
];
const FORMATS = ['Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel'];
const STICKER_CATEGORIES = [
  'Frases', 'Enquetes/perguntas', 'Contagem regressiva',
  'Setas e destaques', 'Selos', 'Datas',
];
const STICKER_PHRASES = [
  'Sua dúvida importa', 'Converse com a equipe', 'Cuidado individual',
  'Informação com responsabilidade', 'Salve para consultar', 'Pergunte ao profissional',
  'Cada história é única', 'Saúde em primeiro lugar', 'Vamos conversar?',
  'Conte com orientação profissional', 'Dica de cuidado', 'Agenda aberta',
  'Um passo de cada vez', 'Seu bem-estar importa', 'Saiba mais',
  'Compartilhe informação', 'Perguntas frequentes', 'Lembrete de cuidado',
  'Novidade por aqui', 'Acompanhe nossos conteúdos', 'Rotina de cuidado',
  'Fale com a nossa equipe', 'Informação confiável', 'Destaque da semana',
  'Cuide-se com orientação',
];
const STICKER_PROCEDURES = {
  HOF: ['Botox', 'Preenchimento', 'Bioestimulador', 'Fios', 'Skinbooster', 'Pós-procedimento'],
  Odontologia: ['Clareamento', 'Implante', 'Ortodontia', 'Lentes', 'Prevenção', 'Pós-procedimento'],
};

function slug(value) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function addDays(date, days) {
  const result = new Date(`${date}T12:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function releasedAtSix(date) {
  return Date.parse(`${date}T06:00:00-03:00`) <= Date.now();
}

function xml(value) {
  return String(value).replace(/[<>&"']/g, character => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
  })[character]);
}

function stickerSvg(text, color, index) {
  const safeText = xml(text);
  const shape = index % 3 === 0
    ? '<rect x="10" y="12" width="300" height="96" rx="28" fill="none" stroke="currentColor" stroke-width="4"/>'
    : index % 3 === 1
      ? '<path d="M22 18h276v78H22z" fill="none" stroke="currentColor" stroke-width="4" stroke-dasharray="9 7"/>'
      : '<path d="M24 64c35-45 220-45 272 0-52 45-237 45-272 0Z" fill="none" stroke="currentColor" stroke-width="4"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120" role="img" aria-label="${safeText}" style="color:${color}">${shape}<text x="160" y="68" text-anchor="middle" dominant-baseline="middle" fill="currentColor" font-family="Arial,sans-serif" font-size="18" font-weight="600">${safeText}</text></svg>`;
}

function createCatalogSeed(today = library.localDateString()) {
  const templates = library.getAllTemplates(today);
  const models = [];
  for (const specialty of library.AREAS) {
    const areaTemplates = templates.filter(template => template.area === specialty).slice(0, 40);
    for (let index = 0; index < areaTemplates.length; index += 1) {
      const template = areaTemplates[index];
      const procedure = template.titulo.split(/[—:]/, 1)[0].trim();
      models.push({
        catalog_key: `studio-${template.catalog_id}`,
        family_key: `family-${template.catalog_id}`,
        family_title: procedure,
        specialty,
        procedure,
        template_catalog_id: template.catalog_id,
        format: template.formato,
        title: template.titulo,
        lot_index: index < 30 ? Math.floor(index / 2) : null,
        release_date: index < 30
          ? addDays(today, Math.floor(index / 2) * 2)
          : addDays(today, 30 + index - 30),
        variations: Array.from({ length: 4 }, (_unused, variationIndex) => ({
          catalog_key: `variation-${template.catalog_id}-${variationIndex + 1}`,
          label: ['Paleta azul', 'Paleta natural', 'Paleta suave', 'Paleta contraste'][variationIndex],
          format: FORMATS[(index + variationIndex) % FORMATS.length],
          palette: PALETTES[(index + variationIndex) % PALETTES.length],
          layout: {
            alignment: variationIndex % 2 ? 'left' : 'center',
            accent: variationIndex % 3,
            margin: 80,
            maxFonts: 2,
            safeTop: 260,
            safeBottom: 320,
          },
        })),
      });
      const lint = lintCatalogTemplate(
        template, models[models.length - 1].variations.map(variation => variation.layout)
      );
      if (!lint.passed) {
        throw new Error(`O template ${template.catalog_id} não passou pelo lint: ${lint.issues.join(' ')}`);
      }
      models[models.length - 1].validation = lint;
    }
  }
  const lots = Array.from({ length: 15 }, (_unused, index) => ({
    catalog_key: `seed-lot-${index + 1}`,
    release_date: addDays(today, index * 2),
    model_keys: models.filter(model => model.lot_index === index).map(model => model.catalog_key),
  }));
  const stickers = library.AREAS.flatMap(specialty =>
    Array.from({ length: 150 }, (_unused, index) => {
      const phrase = STICKER_PHRASES[index % STICKER_PHRASES.length];
      const category = STICKER_CATEGORIES[Math.floor(index / STICKER_PHRASES.length) % STICKER_CATEGORIES.length];
      const color = PALETTES[index % PALETTES.length].accent;
      return {
        catalog_key: `sticker-${slug(specialty)}-${String(index + 1).padStart(3, '0')}`,
        specialty,
        procedure: STICKER_PROCEDURES[specialty][index % STICKER_PROCEDURES[specialty].length],
        category,
        text: phrase,
        svg: stickerSvg(phrase, color, index),
        release_date: today,
      };
    })
  );
  return { lots, models, stickers };
}

async function seedMarketingCatalog(db, today = library.localDateString()) {
  const seed = createCatalogSeed(today);
  const templateKeys = [...new Set(seed.models.map(model => model.template_catalog_id))];
  const templatesResult = await db.query(
    `SELECT id, catalog_id FROM marketing_templates WHERE catalog_id = ANY($1::text[])`,
    [templateKeys]
  );
  const templateIds = new Map(templatesResult.rows.map(row => [row.catalog_id, row.id]));
  if (templateIds.size !== templateKeys.length) {
    throw new Error('O seed do catálogo encontrou templates base ausentes.');
  }

  const lotIds = new Map();
  for (const lot of seed.lots) {
    const result = await db.query(
      `INSERT INTO cat_lotes (catalog_key, release_date, publish_at)
       VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (catalog_key) DO UPDATE SET catalog_key = EXCLUDED.catalog_key
       RETURNING id`,
      [lot.catalog_key, lot.release_date, `${lot.release_date}T06:00:00-03:00`]
    );
    lotIds.set(lot.catalog_key, result.rows[0].id);
  }

  const familyIds = new Map();
  for (const model of seed.models) {
    const family = await db.query(
      `INSERT INTO cat_familias (catalog_key, titulo, especialidade, procedimento)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (catalog_key) DO NOTHING
       RETURNING id`,
      [model.family_key, model.family_title, model.specialty, model.procedure]
    );
    const familyId = family.rows[0]?.id || (await db.query(
      'SELECT id FROM cat_familias WHERE catalog_key = $1',
      [model.family_key]
    )).rows[0]?.id;
    if (!familyId) throw new Error(`Não foi possível carregar a família ${model.family_key}.`);
    familyIds.set(model.catalog_key, familyId);

    const lotId = model.lot_index === null ? null : lotIds.get(`seed-lot-${model.lot_index + 1}`);
    const status = releasedAtSix(model.release_date) ? 'published' : lotId ? 'scheduled' : 'approved';
    const inserted = await db.query(
      `INSERT INTO cat_modelos
         (catalog_key, family_id, template_id, lot_id, especialidade, status,
          reviewed, release_date, formato, tags, origin, validation)
       VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $9::jsonb, 'seed', $10::jsonb)
       ON CONFLICT (catalog_key) DO NOTHING
       RETURNING id`,
      [
        model.catalog_key, familyId, templateIds.get(model.template_catalog_id),
        lotId, model.specialty, status, model.release_date, model.format,
        JSON.stringify([model.procedure, model.specialty]),
        JSON.stringify({ ...model.validation, reviewer: 'seed-editorial' }),
      ]
    );
    const modelId = inserted.rows[0]?.id || (await db.query(
      'SELECT id FROM cat_modelos WHERE catalog_key = $1',
      [model.catalog_key]
    )).rows[0]?.id;
    if (!modelId) throw new Error(`Não foi possível carregar o modelo ${model.catalog_key}.`);
    for (const variation of model.variations) {
      await db.query(
        `INSERT INTO cat_variacoes (catalog_key, model_id, label, formato, paleta, layout)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
         ON CONFLICT (catalog_key) DO NOTHING`,
        [
          variation.catalog_key, modelId, variation.label, variation.format,
          JSON.stringify(variation.palette), JSON.stringify(variation.layout),
        ]
      );
    }
  }

  for (const lot of seed.lots) {
    await db.query(
      `UPDATE cat_lotes
       SET status = CASE WHEN status = 'published' OR publish_at <= now() THEN 'published' ELSE 'scheduled' END,
           published_at = CASE
             WHEN status = 'published' OR publish_at <= now() THEN COALESCE(published_at, now())
             ELSE published_at
           END
       WHERE catalog_key = $1 AND status IN ('scheduled', 'published')`,
      [lot.catalog_key]
    );
  }

  for (const sticker of seed.stickers) {
    await db.query(
      `INSERT INTO cat_adesivos
         (catalog_key, especialidade, procedimento, categoria, texto, svg, release_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (catalog_key) DO NOTHING`,
      [
        sticker.catalog_key, sticker.specialty, sticker.procedure, sticker.category,
        sticker.text, sticker.svg, sticker.release_date,
      ]
    );
  }
  return {
    families: familyIds.size,
    variations: seed.models.reduce((count, model) => count + model.variations.length, 0),
    lots: seed.lots.length,
    stickers: seed.stickers.length,
  };
}

module.exports = { createCatalogSeed, seedMarketingCatalog };
