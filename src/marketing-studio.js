const SPECIALTIES = ['HOF', 'Odontologia'];
const FORMATS = ['Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel'];
const { validateTemplate } = require('./marketing-templates');
const STICKER_CATEGORIES = [
  'Frases', 'Enquetes/perguntas', 'Contagem regressiva',
  'Setas e destaques', 'Selos', 'Datas',
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateDesign(input) {
  if (!isObject(input)) throw new Error('O design deve ser um objeto.');
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 180) {
    throw new Error('Informe um título de até 180 caracteres.');
  }
  if (!SPECIALTIES.includes(input.specialty)) throw new Error('Especialidade inválida.');
  if (typeof input.procedure !== 'string' || input.procedure.length > 100) {
    throw new Error('Procedimento inválido.');
  }
  if (!FORMATS.includes(input.format)) throw new Error('Formato inválido.');
  if (!Array.isArray(input.pages) || input.pages.length < 1 || input.pages.length > 30) {
    throw new Error('O design precisa ter de 1 a 30 páginas.');
  }
  if (Buffer.byteLength(JSON.stringify(input.pages), 'utf8') > 1600000) {
    throw new Error('O design excede o limite de conteúdo.');
  }
  for (const page of input.pages) {
    if (!isObject(page) || !Array.isArray(page.elements) || page.elements.length > 100) {
      throw new Error('Cada página pode conter até 100 elementos.');
    }
    for (const element of page.elements) {
      if (!isObject(element) || typeof element.type !== 'string' ||
          !['text', 'image', 'shape', 'line', 'sticker'].includes(element.type)) {
        throw new Error('Elemento de design inválido.');
      }
    }
  }
  return input;
}

async function getScopedDesign(db, id, clinicId) {
  const result = await db.query(
    `SELECT id, clinic_id, title, specialty, procedure, format, pages, model_id,
            source_version, status, created_at, updated_at
     FROM sm_designs WHERE id = $1 AND clinic_id = $2`,
    [id, clinicId]
  );
  return result.rows[0] || null;
}

function validateBrandKit(body) {
  if (!isObject(body)) throw new Error('Marca inválida.');
  const colors = body.colors;
  const fonts = body.fonts;
  if (!Array.isArray(colors) || colors.length < 1 || colors.length > 8 ||
      colors.some(color => typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))) {
    throw new Error('Informe de 1 a 8 cores hexadecimais.');
  }
  if (!Array.isArray(fonts) || fonts.length < 1 || fonts.length > 2 ||
      fonts.some(font => typeof font !== 'string' || font.length > 40)) {
    throw new Error('Informe até 2 fontes locais.');
  }
  if (body.logo_data !== undefined &&
      (typeof body.logo_data !== 'string' || body.logo_data.length > 1500000 ||
       (body.logo_data && !/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(body.logo_data)))) {
    throw new Error('Logo inválido ou acima do limite de tamanho.');
  }
  return { colors, fonts, logo_data: body.logo_data || '' };
}

function validateUpload(body) {
  if (!isObject(body) || typeof body.filename !== 'string' ||
      body.filename.length < 1 || body.filename.length > 180) {
    throw new Error('Nome do arquivo inválido.');
  }
  const types = {
    'image/png': /^data:image\/png;base64,/i,
    'image/jpeg': /^data:image\/jpeg;base64,/i,
    'image/webp': /^data:image\/webp;base64,/i,
  };
  if (!types[body.mime_type]?.test(body.data_url || '') ||
      body.data_url.length > 1500000) {
    throw new Error('Envie uma imagem PNG, JPEG ou WebP de até 1 MB.');
  }
  const bytes = Buffer.from(body.data_url.split(',')[1], 'base64');
  const validSignature = body.mime_type === 'image/png'
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : body.mime_type === 'image/jpeg'
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!validSignature) throw new Error('O conteúdo do arquivo não corresponde ao formato informado.');
  const cleaned = stripExif(body.mime_type, bytes).toString('base64');
  return { ...body, data_url: `data:${body.mime_type};base64,${cleaned}` };
}

function stripExif(mimeType, bytes) {
  if (mimeType === 'image/jpeg') {
    const chunks = [bytes.subarray(0, 2)];
    let offset = 2;
    while (offset < bytes.length) {
      const markerStart = offset;
      if (bytes[offset] !== 0xff) throw new Error('Imagem JPEG inválida.');
      while (bytes[offset] === 0xff) offset += 1;
      const marker = bytes[offset++];
      if (marker === 0xda) {
        chunks.push(bytes.subarray(markerStart));
        offset = bytes.length;
        break;
      }
      if ([0xd8, 0xd9, 0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7].includes(marker)) {
        chunks.push(bytes.subarray(markerStart, offset));
        continue;
      }
      if (offset + 2 > bytes.length) throw new Error('Imagem JPEG inválida.');
      const length = bytes.readUInt16BE(offset);
      const end = offset + length;
      if (length < 2 || end > bytes.length) throw new Error('Imagem JPEG inválida.');
      const payload = bytes.subarray(offset + 2, end);
      const hasExif = marker === 0xe1 && payload.subarray(0, 6).toString('ascii') === 'Exif\u0000\u0000';
      if (!hasExif) chunks.push(bytes.subarray(markerStart, end));
      offset = end;
    }
    return Buffer.concat(chunks);
  }
  if (mimeType === 'image/png') {
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const chunks = [bytes.subarray(0, 8)];
    let offset = 8;
    if (!bytes.subarray(0, 8).equals(signature)) throw new Error('Imagem PNG inválida.');
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const end = offset + length + 12;
      if (end > bytes.length) throw new Error('Imagem PNG inválida.');
      const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
      if (type !== 'eXIf') chunks.push(bytes.subarray(offset, end));
      offset = end;
      if (type === 'IEND') return Buffer.concat(chunks);
    }
    throw new Error('Imagem PNG inválida.');
  }
  if (mimeType === 'image/webp') {
    if (bytes.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        bytes.subarray(8, 12).toString('ascii') !== 'WEBP') {
      throw new Error('Imagem WebP inválida.');
    }
    const chunks = [bytes.subarray(0, 12)];
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const size = bytes.readUInt32LE(offset + 4);
      const end = offset + 8 + size + (size % 2);
      if (end > bytes.length) throw new Error('Imagem WebP inválida.');
      const name = bytes.subarray(offset, offset + 4).toString('ascii');
      if (name === 'VP8X' && size >= 10) {
        const chunk = Buffer.from(bytes.subarray(offset, end));
        chunk[8] &= ~0x08;
        chunks.push(chunk);
      } else if (name !== 'EXIF') {
        chunks.push(bytes.subarray(offset, end));
      }
      offset = end;
    }
    if (offset !== bytes.length) throw new Error('Imagem WebP inválida.');
    const result = Buffer.concat(chunks);
    result.writeUInt32LE(result.length - 8, 4);
    return result;
  }
  throw new Error('Formato de imagem não suportado.');
}

function relativeLuminance(color) {
  const channels = color.match(/^#([0-9a-f]{6})$/i);
  if (!channels) return null;
  const values = channels[1].match(/../g).map(channel => parseInt(channel, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
}

function contrastRatio(first, second) {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  if (a === null || b === null) return 0;
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function lintCatalogTemplate(template, variationLayouts = []) {
  const issues = [];
  try {
    validateTemplate(template);
  } catch (error) {
    issues.push(error.message);
  }
  const content = template.conteudo || {};
  if (Number(content.tamanho_fonte) < 28) issues.push('Texto abaixo de 28px na arte de referência.');
  if ((template.titulo || '').length > 90 ||
      (content.subtitulo || '').length > 160 ||
      (content.legenda || '').length > 700 ||
      (content.roteiro || '').length > 700 ||
      (content.cta || '').length > 140) {
    issues.push('Há texto demais para a hierarquia e leitura em tela pequena.');
  }
  if (contrastRatio(content.cor_texto, content.cor_fundo) < 4.5) {
    issues.push('Contraste insuficiente entre texto e fundo.');
  }
  for (const layout of variationLayouts) {
    if (!isObject(layout) || Number(layout.margin) < 60 || Number(layout.maxFonts) > 2) {
      issues.push('Variação sem margens seguras ou com excesso de fontes.');
      break;
    }
    if (template.formato === 'Story 9:16' &&
        (Number(layout.safeTop) < 180 || Number(layout.safeBottom) < 220)) {
      issues.push('Story não reserva zonas seguras para a interface da plataforma.');
      break;
    }
  }
  return { passed: issues.length === 0, issues, checks: ['copy', 'footer', 'contrast', 'type', 'safe-area'] };
}

function validateCatalogPublication(template, variationLayouts, licenses) {
  const validation = lintCatalogTemplate(template, variationLayouts);
  const content = template.conteudo || {};
  const imageFields = ['logo_url', 'imagem_fundo', 'imagem_fundo_url'];
  const usedImages = imageFields.filter(field => typeof content[field] === 'string' && content[field].trim());
  if (!Array.isArray(licenses) ||
      licenses.some(item => !isObject(item) || !item.source || !item.author || !item.license) ||
      licenses.length < usedImages.length) {
    validation.issues.push('Toda imagem precisa ter fonte, autoria e licença documentadas.');
    validation.passed = false;
  }
  return validation;
}

async function writeAudit(db, actorId, action, entityType, entityId, details = {}) {
  await db.query(
    `INSERT INTO cat_auditoria (actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [actorId, action, entityType, String(entityId), JSON.stringify(details)]
  );
}

async function publishDueLots(db) {
  const client = await db.pool.connect();
  let publishedLots = 0;
  let publishedModels = 0;
  try {
    await client.query('BEGIN');
    const lots = await client.query(
      `SELECT id, catalog_key FROM cat_lotes
       WHERE status = 'scheduled' AND publish_at <= now()
       ORDER BY publish_at FOR UPDATE SKIP LOCKED`
    );
    for (const lot of lots.rows) {
      const candidates = await client.query(
        `SELECT m.id AS model_id, m.image_license, m.reviewed, t.*
         FROM cat_modelos m
         JOIN marketing_templates t ON t.id = m.template_id
         WHERE m.lot_id = $1 AND m.status IN ('approved', 'scheduled')`,
        [lot.id]
      );
      for (const model of candidates.rows) {
        if (!model.reviewed) throw new Error(`O modelo ${model.titulo} ainda não foi revisado.`);
        const variations = await client.query(
          `SELECT layout FROM cat_variacoes WHERE model_id = $1 AND status <> 'archived'`,
          [model.model_id]
        );
        const validation = validateCatalogPublication(
          model, variations.rows.map(row => row.layout), model.image_license
        );
        if (!validation.passed) {
          throw new Error(`Lote ${lot.catalog_key} bloqueado pelo lint: ${validation.issues.join(' ')}`);
        }
        await client.query(
          `UPDATE cat_modelos SET validation = $1::jsonb, updated_at = now() WHERE id = $2`,
          [JSON.stringify(validation), model.model_id]
        );
      }
      const models = await client.query(
        `UPDATE cat_modelos SET status = 'published', updated_at = now()
         WHERE lot_id = $1 AND status IN ('approved', 'scheduled')
         RETURNING id`,
        [lot.id]
      );
      await client.query(
        `UPDATE cat_lotes SET status = 'published', published_at = COALESCE(published_at, now())
         WHERE id = $1`,
        [lot.id]
      );
      await client.query(
        `INSERT INTO cat_auditoria (action, entity_type, entity_id, details)
         VALUES ('publish', 'lot', $1, $2::jsonb)`,
        [lot.catalog_key, JSON.stringify({ modelCount: models.rowCount })]
      );
      publishedLots += 1;
      publishedModels += models.rowCount;
    }
    const standalone = await client.query(
      `SELECT m.id AS model_id, m.image_license, m.reviewed, t.*
       FROM cat_modelos m JOIN marketing_templates t ON t.id = m.template_id
       WHERE m.status = 'approved' AND m.lot_id IS NULL
         AND m.release_date <= (now() AT TIME ZONE 'America/Sao_Paulo')::date`
    );
    for (const model of standalone.rows) {
      if (!model.reviewed) throw new Error(`O modelo ${model.titulo} ainda não foi revisado.`);
      const variations = await client.query(
        `SELECT layout FROM cat_variacoes WHERE model_id = $1 AND status <> 'archived'`,
        [model.model_id]
      );
      const validation = validateCatalogPublication(
        model, variations.rows.map(row => row.layout), model.image_license
      );
      if (!validation.passed) throw new Error(`Modelo ${model.titulo} bloqueado pelo lint.`);
      await client.query(
        `UPDATE cat_modelos SET status = 'published', validation = $1::jsonb,
           updated_at = now() WHERE id = $2`,
        [JSON.stringify(validation), model.model_id]
      );
      publishedModels += 1;
    }
    await client.query(
      `INSERT INTO cat_job_logs (status, published_lots, published_models)
       VALUES ('success', $1, $2)`,
      [publishedLots, publishedModels]
    );
    await client.query('COMMIT');
    return { publishedLots, publishedModels };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    try {
      await db.query(
        `INSERT INTO cat_job_logs (status, error) VALUES ('failed', $1)`,
        [String(error.message).slice(0, 1000)]
      );
    } catch (logError) {
      console.error('Não foi possível registrar a falha do job de Marketing:', logError.message);
    }
    throw error;
  } finally {
    client.release();
  }
}

async function publishSpecificLot(db, lotId, actorId) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const lotResult = await client.query(
      `SELECT id, catalog_key FROM cat_lotes
       WHERE id = $1 AND status = 'scheduled' FOR UPDATE`,
      [lotId]
    );
    if (!lotResult.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    const lot = lotResult.rows[0];
    const candidates = await client.query(
      `SELECT m.id AS model_id, m.image_license, m.reviewed, t.*
       FROM cat_modelos m JOIN marketing_templates t ON t.id = m.template_id
       WHERE m.lot_id = $1 AND m.status IN ('approved', 'scheduled')`,
      [lot.id]
    );
    for (const model of candidates.rows) {
      if (!model.reviewed) throw new Error(`O modelo ${model.titulo} ainda não foi revisado.`);
      const variations = await client.query(
        `SELECT layout FROM cat_variacoes WHERE model_id = $1 AND status <> 'archived'`,
        [model.model_id]
      );
      const validation = validateCatalogPublication(
        model, variations.rows.map(row => row.layout), model.image_license
      );
      if (!validation.passed) {
        throw new Error(`Lote ${lot.catalog_key} bloqueado pelo lint: ${validation.issues.join(' ')}`);
      }
      await client.query(
        `UPDATE cat_modelos SET validation = $1::jsonb, status = 'published', updated_at = now()
         WHERE id = $2`,
        [JSON.stringify(validation), model.model_id]
      );
    }
    await client.query(
      `UPDATE cat_lotes SET status = 'published', published_at = COALESCE(published_at, now())
       WHERE id = $1`,
      [lot.id]
    );
    await client.query(
      `INSERT INTO cat_auditoria (actor_id, action, entity_type, entity_id, details)
       VALUES ($1, 'publish-lot', 'lot', $2, $3::jsonb)`,
      [actorId, lot.id, JSON.stringify({ publishedModels: candidates.rowCount })]
    );
    await client.query(
      `INSERT INTO cat_job_logs (status, published_lots, published_models)
       VALUES ('success', 1, $1)`,
      [candidates.rowCount]
    );
    await client.query('COMMIT');
    return { lot, publishedModels: candidates.rowCount };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    try {
      await db.query(
        `INSERT INTO cat_job_logs (status, error) VALUES ('failed', $1)`,
        [String(error.message).slice(0, 1000)]
      );
    } catch (logError) {
      console.error('Não foi possível registrar a falha da publicação manual:', logError.message);
    }
    throw error;
  } finally {
    client.release();
  }
}

function registerMarketingStudioRoutes(app, db, { requireAuth, requireRole }) {
  app.get('/api/marketing/studio/catalog', requireAuth, async (req, res, next) => {
    try {
      const params = [];
      const filters = [
        `m.status = 'published'`,
        `m.release_date <= (now() AT TIME ZONE 'America/Sao_Paulo')::date`,
      ];
      const addFilter = (column, value, allowed) => {
        if (!value) return;
        if (allowed && !allowed.includes(value)) throw new Error('Filtro inválido.');
        params.push(value);
        filters.push(`${column} = $${params.length}`);
      };
      addFilter('m.especialidade', req.query.area, SPECIALTIES);
      addFilter('m.formato', req.query.format, FORMATS);
      addFilter('f.procedimento', req.query.procedure);
      if (req.query.search) {
        params.push(`%${String(req.query.search).slice(0, 100)}%`);
        filters.push(`(f.titulo ILIKE $${params.length} OR t.conteudo::text ILIKE $${params.length})`);
      }
      const rows = await db.query(
        `SELECT m.id AS model_id, m.catalog_key, m.version, m.especialidade,
                f.procedimento, f.titulo AS family_title, m.formato, m.release_date,
                m.usage_count, t.especialidade AS template_specialty,
                t.tema, t.gerado_em,
                t.id AS template_id, t.titulo, t.conteudo, t.layout, t.variaveis,
                l.release_date AS lot_date,
                COALESCE(jsonb_agg(jsonb_build_object(
                  'id', v.id, 'label', v.label, 'format', v.formato,
                  'palette', v.paleta, 'layout', v.layout
                )) FILTER (WHERE v.id IS NOT NULL), '[]'::jsonb) AS variations,
                EXISTS (
                  SELECT 1 FROM sm_favoritos fav
                  WHERE fav.clinic_id = $${params.length + 1} AND fav.model_id = m.id
                ) AS favorite,
                (m.release_date = (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS novo_hoje
         FROM cat_modelos m
         JOIN cat_familias f ON f.id = m.family_id
         JOIN marketing_templates t ON t.id = m.template_id
         LEFT JOIN cat_lotes l ON l.id = m.lot_id
         LEFT JOIN cat_variacoes v ON v.model_id = m.id AND v.status = 'approved'
         WHERE ${filters.join(' AND ')}
         GROUP BY m.id, f.id, t.id, l.id
         ORDER BY m.release_date DESC, m.catalog_key`,
        [...params, req.user.clinic_id]
      );
      res.json(rows.rows.map(row => ({ ...row, especialidade: row.template_specialty })));
    } catch (error) {
      if (error.message === 'Filtro inválido.') return res.status(400).json({ error: error.message });
      next(error);
    }
  });

  app.get('/api/marketing/studio/stickers', requireAuth, async (req, res, next) => {
    try {
      const params = [req.user.clinic_id];
      const filters = [
        `s.status = 'published'`,
        `s.release_date <= (now() AT TIME ZONE 'America/Sao_Paulo')::date`,
      ];
      if (req.query.area) {
        if (!SPECIALTIES.includes(req.query.area)) return res.status(400).json({ error: 'Especialidade inválida.' });
        params.push(req.query.area);
        filters.push(`s.especialidade = $${params.length}`);
      }
      if (req.query.category) {
        if (!STICKER_CATEGORIES.includes(req.query.category)) return res.status(400).json({ error: 'Categoria inválida.' });
        params.push(req.query.category);
        filters.push(`s.categoria = $${params.length}`);
      }
      if (req.query.procedure) {
        params.push(String(req.query.procedure).slice(0, 100));
        filters.push(`s.procedimento = $${params.length}`);
      }
      const result = await db.query(
        `SELECT s.id, s.catalog_key, s.especialidade, s.procedimento, s.categoria,
                s.texto, s.svg, EXISTS (
                  SELECT 1 FROM sm_favoritos f
                  WHERE f.clinic_id = $1 AND f.sticker_id = s.id
                ) AS favorite
         FROM cat_adesivos s WHERE ${filters.join(' AND ')}
         ORDER BY s.release_date DESC, s.catalog_key`,
        params
      );
      res.json(result.rows);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/marketing/studio/models/:id/use', requireAuth, async (req, res, next) => {
    try {
      const result = await db.query(
        `UPDATE cat_modelos SET usage_count = usage_count + 1
         WHERE id = $1 AND status = 'published'
         RETURNING usage_count`,
        [req.params.id]
      );
      if (!result.rows[0]) return res.status(404).json({ error: 'Modelo publicado não encontrado.' });
      res.json(result.rows[0]);
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/marketing/studio/favorites', requireAuth, async (req, res, next) => {
    try {
      const { model_id: modelId, sticker_id: stickerId, favorite } = req.body;
      if (typeof favorite !== 'boolean' || Boolean(modelId) === Boolean(stickerId)) {
        return res.status(400).json({ error: 'Informe um item e um estado de favorito válido.' });
      }
      const table = modelId ? 'cat_modelos' : 'cat_adesivos';
      const id = modelId || stickerId;
      const column = modelId ? 'model_id' : 'sticker_id';
      const entity = await db.query(`SELECT id FROM ${table} WHERE id = $1`, [id]);
      if (!entity.rows[0]) return res.status(404).json({ error: 'Item de catálogo não encontrado.' });
      if (favorite) {
        await db.query(
          `INSERT INTO sm_favoritos (clinic_id, ${column}) VALUES ($1, $2)
           ON CONFLICT (clinic_id, ${column}) WHERE ${column} IS NOT NULL DO NOTHING`,
          [req.user.clinic_id, id]
        );
      } else {
        await db.query(
          `DELETE FROM sm_favoritos WHERE clinic_id = $1 AND ${column} = $2`,
          [req.user.clinic_id, id]
        );
      }
      res.json({ favorite });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/marketing/studio/brandkit', requireAuth, async (req, res, next) => {
    try {
      const result = await db.query(
        `SELECT colors, fonts, logo_data, updated_at
         FROM sm_brandkit WHERE clinic_id = $1`,
        [req.user.clinic_id]
      );
      res.json(result.rows[0] || {
        colors: ['#2563EB', '#172554', '#FFFFFF'],
        fonts: ['Manrope', 'Arial'],
        logo_data: '',
      });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/marketing/studio/brandkit', requireAuth, async (req, res, next) => {
    try {
      const kit = validateBrandKit(req.body);
      const result = await db.query(
        `INSERT INTO sm_brandkit (clinic_id, colors, fonts, logo_data, updated_by)
         VALUES ($1, $2::jsonb, $3::jsonb, $4, $5)
         ON CONFLICT (clinic_id) DO UPDATE SET
           colors = EXCLUDED.colors, fonts = EXCLUDED.fonts,
           logo_data = EXCLUDED.logo_data, updated_by = EXCLUDED.updated_by,
           updated_at = now()
         RETURNING colors, fonts, logo_data, updated_at`,
        [
          req.user.clinic_id, JSON.stringify(kit.colors), JSON.stringify(kit.fonts),
          kit.logo_data, req.user.sub,
        ]
      );
      res.json(result.rows[0]);
    } catch (error) {
      if (/^(Marca inválida|Informe |Logo inválido)/.test(error.message)) {
        return res.status(400).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/marketing/studio/designs', requireAuth, async (req, res, next) => {
    try {
      const result = await db.query(
        `SELECT d.*,
                (SELECT count(*)::int FROM sm_design_versoes v
                 WHERE v.clinic_id = d.clinic_id AND v.design_id = d.id) AS version_count
         FROM sm_designs d WHERE d.clinic_id = $1
         ORDER BY d.updated_at DESC LIMIT 200`,
        [req.user.clinic_id]
      );
      res.json(result.rows);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/marketing/studio/designs', requireAuth, async (req, res, next) => {
    try {
      const design = validateDesign(req.body);
      let modelId = null;
      let sourceVersion = null;
      if (req.body.model_id) {
        const source = await db.query(
          `SELECT id, version, status FROM cat_modelos
           WHERE id = $1 AND status = 'published'`,
          [req.body.model_id]
        );
        if (!source.rows[0]) return res.status(404).json({ error: 'Modelo publicado não encontrado.' });
        modelId = source.rows[0].id;
        sourceVersion = source.rows[0].version;
      }
      const result = await db.query(
        `INSERT INTO sm_designs
           (clinic_id, user_id, title, specialty, procedure, format, pages, model_id, source_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
         RETURNING *`,
        [
          req.user.clinic_id, req.user.sub, design.title.trim(), design.specialty,
          design.procedure, design.format, JSON.stringify(design.pages), modelId, sourceVersion,
        ]
      );
      res.status(201).json(result.rows[0]);
    } catch (error) {
      if (/^(O design|Informe |Especialidade |Procedimento |Formato |Cada página|Elemento )/.test(error.message)) {
        return res.status(400).json({ error: error.message });
      }
      next(error);
    }
  });

  app.patch('/api/marketing/studio/designs/:id', requireAuth, async (req, res, next) => {
    const client = await db.pool.connect();
    try {
      const design = validateDesign(req.body);
      await client.query('BEGIN');
      const current = await client.query(
        `SELECT * FROM sm_designs WHERE id = $1 AND clinic_id = $2 FOR UPDATE`,
        [req.params.id, req.user.clinic_id]
      );
      if (!current.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Design não encontrado.' });
      }
      const before = current.rows[0];
      const versionResult = await client.query(
        `SELECT COALESCE(MAX(version), 0)::int + 1 AS next
         FROM sm_design_versoes WHERE clinic_id = $1 AND design_id = $2`,
        [req.user.clinic_id, before.id]
      );
      const snapshot = {
        title: before.title, specialty: before.specialty, procedure: before.procedure,
        format: before.format, pages: before.pages,
      };
      await client.query(
        `INSERT INTO sm_design_versoes (clinic_id, design_id, user_id, version, snapshot)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          req.user.clinic_id, before.id, req.user.sub,
          versionResult.rows[0].next, JSON.stringify(snapshot),
        ]
      );
      const result = await client.query(
        `UPDATE sm_designs SET title = $1, specialty = $2, procedure = $3,
           format = $4, pages = $5::jsonb, status = 'draft', updated_at = now()
         WHERE id = $6 AND clinic_id = $7 RETURNING *`,
        [
          design.title.trim(), design.specialty, design.procedure, design.format,
          JSON.stringify(design.pages), before.id, req.user.clinic_id,
        ]
      );
      await client.query('COMMIT');
      res.json(result.rows[0]);
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      if (/^(O design|Informe |Especialidade |Procedimento |Formato |Cada página|Elemento )/.test(error.message)) {
        return res.status(400).json({ error: error.message });
      }
      next(error);
    } finally {
      client.release();
    }
  });

  app.delete('/api/marketing/studio/designs/:id', requireAuth, async (req, res, next) => {
    try {
      const result = await db.query(
        `DELETE FROM sm_designs WHERE id = $1 AND clinic_id = $2 RETURNING id`,
        [req.params.id, req.user.clinic_id]
      );
      if (!result.rows[0]) return res.status(404).json({ error: 'Design não encontrado.' });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/marketing/studio/uploads', requireAuth, async (req, res, next) => {
    try {
      const result = await db.query(
        `SELECT id, filename, mime_type, data_url, width, height, created_at
         FROM sm_uploads WHERE clinic_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [req.user.clinic_id]
      );
      res.json(result.rows);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/marketing/studio/uploads', requireAuth, async (req, res, next) => {
    try {
      const upload = validateUpload(req.body);
      const result = await db.query(
        `INSERT INTO sm_uploads (clinic_id, user_id, filename, mime_type, data_url)
         VALUES ($1, $2, $3, $4, $5) RETURNING id, filename, mime_type, created_at`,
        [
          req.user.clinic_id, req.user.sub, upload.filename, upload.mime_type,
          upload.data_url,
        ]
      );
      res.status(201).json(result.rows[0]);
    } catch (error) {
      if (/^(Nome do arquivo|Envie uma imagem|O conteúdo do arquivo|Imagem )/.test(error.message)) {
        return res.status(400).json({ error: error.message });
      }
      next(error);
    }
  });

  app.delete('/api/marketing/studio/uploads/:id', requireAuth, async (req, res, next) => {
    try {
      const result = await db.query(
        `DELETE FROM sm_uploads WHERE id = $1 AND clinic_id = $2 RETURNING id`,
        [req.params.id, req.user.clinic_id]
      );
      if (!result.rows[0]) return res.status(404).json({ error: 'Upload não encontrado.' });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/marketing/studio/exports', requireAuth, async (req, res, next) => {
    try {
      const { design_id: designId, export_type: exportType } = req.body;
      if (!['png', 'jpg', 'pdf', 'zip', 'sticker'].includes(exportType)) {
        return res.status(400).json({ error: 'Formato de exportação inválido.' });
      }
      if (designId) {
        if (!await getScopedDesign(db, designId, req.user.clinic_id)) {
          return res.status(404).json({ error: 'Design não encontrado.' });
        }
      }
      const result = await db.query(
        `INSERT INTO sm_exportacoes (clinic_id, user_id, design_id, export_type)
         VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
        [req.user.clinic_id, req.user.sub, designId || null, exportType]
      );
      res.status(201).json(result.rows[0]);
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/marketing/studio/admin/catalog', requireAuth, requireRole('platform_admin'), async (_req, res, next) => {
    try {
      const [models, lots, jobs] = await Promise.all([
        db.query(
          `SELECT m.*, f.titulo AS family_title, f.procedimento, t.titulo,
                  (SELECT count(*)::int FROM cat_variacoes v WHERE v.model_id = m.id) AS variations
           FROM cat_modelos m JOIN cat_familias f ON f.id = m.family_id
           JOIN marketing_templates t ON t.id = m.template_id
           ORDER BY m.release_date, m.catalog_key LIMIT 500`
        ),
        db.query('SELECT * FROM cat_lotes ORDER BY release_date DESC LIMIT 100'),
        db.query('SELECT * FROM cat_job_logs ORDER BY run_at DESC LIMIT 20'),
      ]);
      res.json({ models: models.rows, lots: lots.rows, jobs: jobs.rows });
    } catch (error) {
      next(error);
    }
  });

  app.patch('/api/marketing/studio/admin/models/:id', requireAuth, requireRole('platform_admin'), async (req, res, next) => {
    try {
      const { status, release_date: releaseDate, image_license: imageLicense } = req.body;
      if (!['draft', 'approved', 'scheduled', 'published', 'archived'].includes(status)) {
        return res.status(400).json({ error: 'Estado do modelo inválido.' });
      }
      if (status === 'approved' || status === 'published') {
        if (req.body.manual_reviewed !== true) {
          return res.status(400).json({ error: 'A publicação exige revisão manual do administrador.' });
        }
        const source = await db.query(
          `SELECT t.*, m.image_license AS model_image_license FROM cat_modelos m
           JOIN marketing_templates t ON t.id = m.template_id
           WHERE m.id = $1`,
          [req.params.id]
        );
        if (!source.rows[0]) return res.status(404).json({ error: 'Modelo não encontrado.' });
        const variations = await db.query(
          `SELECT layout FROM cat_variacoes WHERE model_id = $1 AND status <> 'archived'`,
          [req.params.id]
        );
        const validation = validateCatalogPublication(
          source.rows[0],
          variations.rows.map(row => row.layout),
          imageLicense ?? source.rows[0].model_image_license
        );
        if (!validation.passed) {
          return res.status(400).json({ error: 'O modelo foi reprovado pelo lint.', issues: validation.issues });
        }
        req.body.validation = validation;
      }
      if (releaseDate !== undefined &&
          (typeof releaseDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(releaseDate))) {
        return res.status(400).json({ error: 'Data de liberação inválida.' });
      }
      const result = await db.query(
        `UPDATE cat_modelos SET status = $1, reviewed = true,
           release_date = COALESCE($2::date, release_date),
           image_license = COALESCE($3::jsonb, image_license),
           validation = COALESCE($4::jsonb, validation), updated_at = now()
         WHERE id = $5 RETURNING id, status, release_date`,
        [
          status, releaseDate || null, imageLicense ? JSON.stringify(imageLicense) : null,
          req.body.validation ? JSON.stringify(req.body.validation) : null, req.params.id,
        ]
      );
      if (!result.rows[0]) return res.status(404).json({ error: 'Modelo não encontrado.' });
      await writeAudit(db, req.user.sub, 'update-model', 'model', req.params.id, { status });
      res.json(result.rows[0]);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/marketing/studio/admin/run-job', requireAuth, requireRole('platform_admin'), async (_req, res, next) => {
    try {
      res.json(await publishDueLots(db));
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/marketing/studio/admin/health', requireAuth, requireRole('platform_admin'), async (_req, res, next) => {
    try {
      const result = await db.query(
        `SELECT
          (SELECT count(*)::int FROM cat_lotes WHERE status = 'scheduled'
            AND release_date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS scheduled_lots,
          (SELECT min(release_date) FROM cat_lotes WHERE status = 'scheduled') AS next_lot,
          (SELECT count(*)::int FROM cat_modelos WHERE status = 'draft') AS drafts,
          (SELECT run_at FROM cat_job_logs ORDER BY run_at DESC LIMIT 1) AS last_job`
      );
      res.json(result.rows[0]);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/marketing/studio/admin/publish-lot/:id', requireAuth, requireRole('platform_admin'), async (req, res, next) => {
    try {
      if (req.body.manual_reviewed !== true) {
        return res.status(400).json({ error: 'Confirme a revisão manual dos modelos deste lote.' });
      }
      const result = await publishSpecificLot(db, req.params.id, req.user.sub);
      if (!result) return res.status(404).json({ error: 'Lote agendado não encontrado.' });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
}

function nextSaoPauloSix(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  let date = `${values.year}-${values.month}-${values.day}`;
  let target = Date.parse(`${date}T06:00:00-03:00`);
  if (target <= now.getTime()) {
    const tomorrow = new Date(`${date}T12:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    date = tomorrow.toISOString().slice(0, 10);
    target = Date.parse(`${date}T06:00:00-03:00`);
  }
  return target;
}

function scheduleCatalogJob(db) {
  const delay = Math.max(1000, nextSaoPauloSix() - Date.now());
  const timer = setTimeout(async () => {
    try {
      await publishDueLots(db);
    } catch (error) {
      console.error('Falha ao publicar lote de Marketing:', error.message);
    } finally {
      scheduleCatalogJob(db);
    }
  }, delay);
  timer.unref?.();
  return timer;
}

module.exports = {
  publishDueLots,
  publishSpecificLot,
  registerMarketingStudioRoutes,
  scheduleCatalogJob,
  validateBrandKit,
  validateDesign,
  lintCatalogTemplate,
  getScopedDesign,
  nextSaoPauloSix,
  validateCatalogPublication,
  SPECIALTIES,
  FORMATS,
  stripExif,
  validateUpload,
};
