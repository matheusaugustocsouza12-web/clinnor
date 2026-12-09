const RULES = require('./marketing-rules.json');

const SPECIALTIES = ['HOF', 'Odontologia'];
const FORMATS = ['Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel'];
const THEMES = [
  'Educativo', 'Autoridade', 'Dicas', 'Pós-procedimento',
  'Datas comemorativas', 'Depoimento', 'Bastidores', 'Reativação de pacientes',
];
const CONTENT_FIELDS = [
  'subtitulo', 'legenda', 'roteiro', 'hashtags', 'cta', 'cor_fundo',
  'cor_texto', 'cor_acento', 'fonte', 'tamanho_fonte', 'logo_url',
  'imagem_fundo_url', 'imagem_fundo', 'rodape',
];
const IMAGE_CONTENT_FIELDS = new Set(['logo_url', 'imagem_fundo', 'imagem_fundo_url']);
const prohibitedPatterns = RULES.prohibitedPatterns.map(pattern => new RegExp(pattern, 'i'));

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateTemplate(template) {
  if (!isPlainObject(template)) throw new Error('Cada template deve ser um objeto JSON.');
  if (!SPECIALTIES.includes(template.especialidade)) throw new Error('Área inválida.');
  if (!FORMATS.includes(template.formato)) throw new Error('Formato inválido.');
  if (!THEMES.includes(template.tema)) throw new Error('Tema inválido.');
  if (typeof template.titulo !== 'string' || !template.titulo.trim() || template.titulo.length > 140) {
    throw new Error('Título do template inválido.');
  }
  if (!isPlainObject(template.conteudo)) throw new Error('O conteúdo do template deve ser um objeto JSON.');
  for (const field of CONTENT_FIELDS) {
    const value = template.conteudo[field];
    const maxLength = IMAGE_CONTENT_FIELDS.has(field) ? 800000 : 12000;
    if (typeof value !== 'string' || value.length > maxLength) {
      throw new Error(`Campo de conteúdo inválido: ${field}.`);
    }
    if (IMAGE_CONTENT_FIELDS.has(field) && value &&
        !/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)) {
      throw new Error(`Imagem inválida em ${field}.`);
    }
  }
  for (const field of ['cor_fundo', 'cor_texto', 'cor_acento']) {
    if (!/^#[0-9a-f]{6}$/i.test(template.conteudo[field])) {
      throw new Error(`Cor inválida em ${field}.`);
    }
  }
  const fontSize = Number(template.conteudo.tamanho_fonte);
  if (!Number.isFinite(fontSize) || fontSize < 14 || fontSize > 96) {
    throw new Error('Tamanho da fonte inválido.');
  }
  if (!Array.isArray(template.variaveis) ||
      template.variaveis.some(variable => typeof variable !== 'string' || variable.length > 80)) {
    throw new Error('Lista de variáveis inválida.');
  }
  const text = `${template.titulo}\n${CONTENT_FIELDS
    .filter(field => !IMAGE_CONTENT_FIELDS.has(field))
    .map(field => template.conteudo[field]).join('\n')}`;
  if (prohibitedPatterns.some(pattern => pattern.test(text))) {
    throw new Error('O conteúdo precisa ser revisado para manter as regras de publicidade em saúde.');
  }
  if (!template.conteudo.rodape.includes('{{registro_profissional}}')) {
    throw new Error('O rodapé deve manter espaço para o registro profissional.');
  }
  return template;
}

function substituteVariables(value, profile = {}) {
  const values = {
    nome_clinica: profile.nome_clinica || '',
    nome_profissional: profile.nome_profissional || '',
    registro_profissional: profile.registro_profissional || '',
    cidade: profile.cidade || '',
    whatsapp: profile.whatsapp || '',
    instagram: profile.instagram || '',
  };
  return String(value).replace(/\{\{([a-z_]+)\}\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match
  );
}

function toClinicProfile(row = {}) {
  return {
    nome_clinica: row.business_name || row.clinic_name || '',
    nome_profissional: row.professional_name || '',
    registro_profissional: row.professional_registration || '',
    cidade: row.city || '',
    whatsapp: row.whatsapp || '',
    instagram: row.instagram || '',
    logo_url: row.logo_url || '',
  };
}

async function getScopedUserTemplate(db, templateId, clinicId) {
  const result = await db.query(
    `SELECT * FROM marketing_templates_usuario
     WHERE id = $1 AND clinic_id = $2`,
    [templateId, clinicId]
  );
  return result.rows[0] || null;
}

async function getLibraryTemplate(db, templateId) {
  const result = await db.query(
    `SELECT * FROM marketing_templates
     WHERE id::text = $1 AND ativo = true AND catalog_id IS NOT NULL`,
    [String(templateId)]
  );
  return result.rows[0] || null;
}

async function saveUserTemplate(db, {
  clinicId, userId, sourceTemplate, content, title, duplicate = false, favorite = false,
}) {
  validateTemplate({
    ...sourceTemplate,
    formato: content.formato || sourceTemplate.formato,
    titulo: title,
    conteudo: content,
    variaveis: sourceTemplate.variaveis || [],
  });
  if (!duplicate) {
    const existing = await db.query(
      `SELECT id FROM marketing_templates_usuario
       WHERE clinic_id = $1 AND template_id_origem = $2
       ORDER BY atualizado_em DESC LIMIT 1`,
      [clinicId, sourceTemplate.id]
    );
    if (existing.rows[0]) {
      const updated = await db.query(
        `UPDATE marketing_templates_usuario
         SET titulo = $1, conteudo_editado = $2::jsonb,
             favorito = favorito OR $3, atualizado_em = now()
         WHERE id = $4 AND clinic_id = $5
         RETURNING *`,
        [title, JSON.stringify(content), favorite, existing.rows[0].id, clinicId]
      );
      return updated.rows[0];
    }
  }
  const result = await db.query(
    `INSERT INTO marketing_templates_usuario
       (clinic_id, user_id, template_id_origem, titulo, conteudo_editado, favorito)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     RETURNING *`,
    [clinicId, userId, sourceTemplate.id, title, JSON.stringify(content), favorite]
  );
  return result.rows[0];
}

async function seedMarketingTemplates(db, templates) {
  let inserted = 0;
  for (const template of templates) {
    validateTemplate(template);
    const result = await db.query(
      `INSERT INTO marketing_templates
         (catalog_id, especialidade, formato, tema, titulo, conteudo, variaveis,
          layout, data_liberacao, origem, ativo)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9, 'seed', true)
       ON CONFLICT (catalog_id) DO NOTHING`,
      [
        template.catalog_id, template.especialidade, template.formato, template.tema,
        template.titulo, JSON.stringify(template.conteudo), JSON.stringify(template.variaveis),
        JSON.stringify(template.layout), template.data_liberacao,
      ]
    );
    inserted += result.rowCount;
  }
  return inserted;
}

module.exports = {
  CONTENT_FIELDS,
  FORMATS,
  RULES,
  SPECIALTIES,
  THEMES,
  getLibraryTemplate,
  getScopedUserTemplate,
  saveUserTemplate,
  seedMarketingTemplates,
  substituteVariables,
  toClinicProfile,
  validateTemplate,
};
