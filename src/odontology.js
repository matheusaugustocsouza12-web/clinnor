const crypto = require('crypto');

const CLINIC_ROLES = ['admin', 'professional', 'reception'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FACES = ['vestibular', 'lingual_palatina', 'mesial', 'distal', 'oclusal_incisal'];
const EXAM_TYPES = [
  'periapical', 'bitewing', 'panoramica', 'telerradiografia',
  'tomografia', 'foto_intraoral', 'foto_extraoral', 'laudo_pdf', 'outro',
];
const EXAM_SPECIALTIES = ['geral', 'endodontia', 'implante', 'ortodontia'];
const EXAM_MIMES = new Set([
  'image/jpeg', 'image/png', 'application/pdf', 'application/dicom',
]);
const MAX_EXAM_BYTES = 20 * 1024 * 1024;
const CONDITIONS = [
  'higido', 'carie', 'restauracao', 'endodontia', 'coroa', 'implante',
  'ausente', 'extracao_indicada', 'fratura', 'selante',
  'lesao_periapical', 'mobilidade', 'recessao',
];
const PERMANENT_TEETH = new Set([
  ...Array.from({ length: 8 }, (_value, index) => `1${index + 1}`),
  ...Array.from({ length: 8 }, (_value, index) => `2${index + 1}`),
  ...Array.from({ length: 8 }, (_value, index) => `3${index + 1}`),
  ...Array.from({ length: 8 }, (_value, index) => `4${index + 1}`),
]);
const DECIDUOUS_TEETH = new Set([
  ...Array.from({ length: 5 }, (_value, index) => `5${index + 1}`),
  ...Array.from({ length: 5 }, (_value, index) => `6${index + 1}`),
  ...Array.from({ length: 5 }, (_value, index) => `7${index + 1}`),
  ...Array.from({ length: 5 }, (_value, index) => `8${index + 1}`),
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function normalizeCpf(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const digits = value.replace(/\D/g, '');
  return digits.length === 11 ? digits : undefined;
}

function validatePatient(body) {
  if (!isObject(body) || typeof body.name !== 'string' ||
      !body.name.trim() || body.name.trim().length > 160 ||
      (body.phone != null && (typeof body.phone !== 'string' || body.phone.length > 40)) ||
      (body.email != null && (typeof body.email !== 'string' || body.email.length > 254 ||
        (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email))))) {
    throw new Error('Dados do paciente inválidos.');
  }
  const cpf = normalizeCpf(body.cpf);
  if (cpf === undefined) throw new Error('O CPF deve conter 11 dígitos.');
  return {
    name: body.name.trim(),
    phone: body.phone?.trim() || null,
    email: body.email?.trim() || null,
    cpf,
  };
}

function validateOdontogram(body) {
  if (!isObject(body) ||
      !['permanente', 'decidua', 'mista'].includes(body.tipo_denticao) ||
      !isObject(body.dados_atual) || !isObject(body.dados_planejados)) {
    throw new Error('Odontograma inválido.');
  }
  if (Buffer.byteLength(JSON.stringify(body), 'utf8') > 300000) {
    throw new Error('O odontograma excede o limite de conteúdo.');
  }
  const allowedTeeth = body.tipo_denticao === 'permanente'
    ? PERMANENT_TEETH
    : body.tipo_denticao === 'decidua'
      ? DECIDUOUS_TEETH
      : new Set([...PERMANENT_TEETH, ...DECIDUOUS_TEETH]);
  for (const dataset of [body.dados_atual, body.dados_planejados]) {
    for (const [tooth, faces] of Object.entries(dataset)) {
      if (!allowedTeeth.has(tooth) || !isObject(faces)) {
        throw new Error('Número de dente ou faces inválidos para a dentição selecionada.');
      }
      for (const [face, details] of Object.entries(faces)) {
        if (!FACES.includes(face) || !isObject(details) ||
            !CONDITIONS.includes(details.condicao) ||
            (details.material != null &&
              (typeof details.material !== 'string' || details.material.length > 100)) ||
            (details.observacao != null &&
              (typeof details.observacao !== 'string' || details.observacao.length > 500))) {
          throw new Error('Condição, material ou observação inválida no odontograma.');
        }
      }
    }
  }
  return body;
}

function validateExamUpload(req) {
  const file = req.body;
  const headers = req.headers || {};
  const mimeType = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!Buffer.isBuffer(file) || file.length === 0 || file.length > MAX_EXAM_BYTES ||
      !EXAM_MIMES.has(mimeType)) {
    throw new Error('Arquivo inválido. Envie JPEG, PNG, PDF ou DICOM de até 20 MB.');
  }
  const isJpeg = mimeType === 'image/jpeg' &&
    file.length >= 3 && file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff;
  const isPng = mimeType === 'image/png' &&
    file.length >= 8 && file.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isPdf = mimeType === 'application/pdf' &&
    file.subarray(0, 5).toString('ascii') === '%PDF-';
  const isDicom = mimeType === 'application/dicom' &&
    file.length >= 132 && file.subarray(128, 132).toString('ascii') === 'DICM';
  if (!isJpeg && !isPng && !isPdf && !isDicom) {
    throw new Error('O conteúdo do arquivo não corresponde ao formato informado.');
  }
  let fileName;
  try {
    fileName = decodeURIComponent(String(headers['x-file-name'] || ''));
  } catch {
    throw new Error('Nome do arquivo inválido.');
  }
  fileName = fileName.replace(/[\\/\u0000-\u001f\u007f]/g, '_').trim();
  if (!fileName || fileName.length > 180) throw new Error('Nome do arquivo inválido.');

  const examDate = headers['x-exam-date'];
  const examType = headers['x-exam-type'];
  const specialty = headers['x-specialty'];
  if (!validDate(examDate) || !EXAM_TYPES.includes(examType) ||
      !EXAM_SPECIALTIES.includes(specialty)) {
    throw new Error('Informe uma data, tipo de exame e especialidade válidos.');
  }
  let teeth;
  try {
    teeth = JSON.parse(String(headers['x-teeth'] || '[]'));
  } catch {
    throw new Error('A lista de dentes informada é inválida.');
  }
  if (!Array.isArray(teeth) || teeth.length > 32 ||
      teeth.some(tooth => typeof tooth !== 'string' ||
        ![...PERMANENT_TEETH, ...DECIDUOUS_TEETH].includes(tooth)) ||
      new Set(teeth).size !== teeth.length) {
    throw new Error('A lista de dentes informada é inválida.');
  }
  const patientId = headers['x-patient-id'] || null;
  if (patientId !== null && !isUuid(patientId)) throw new Error('Paciente inválido.');
  return {
    file,
    fileName,
    mimeType,
    examDate,
    examType,
    specialty,
    teeth,
    patientId,
    sha256: crypto.createHash('sha256').update(file).digest('hex'),
  };
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function badRequest(res, message) {
  return res.status(400).json({ error: message });
}

async function writeAudit(db, clinicId, userId, entity, entityId, action, details = {}) {
  await db.query(
    `INSERT INTO auditoria_odonto
       (clinic_id, user_id, entidade, entidade_id, acao, detalhes)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [clinicId, userId, entity, String(entityId), action, JSON.stringify(details)]
  );
}

function registerOdontologyRoutes(app, { db, requireAuth, requireRole }) {
  const panelAuth = [requireAuth, requireRole(...CLINIC_ROLES)];
  const clinicalAuth = [requireAuth, requireRole('admin', 'professional')];
  const uploadBody = require('express').raw({
    type: 'application/octet-stream',
    limit: MAX_EXAM_BYTES,
  });
  const uploadExam = asyncRoute(async (req, res) => {
    const patientId = req.params.id || req.headers['x-patient-id'] || null;
    if (patientId !== null && !isUuid(patientId)) return badRequest(res, 'Paciente inválido.');
    let upload;
    try {
      upload = validateExamUpload({
        ...req,
        headers: { ...req.headers, 'x-patient-id': patientId },
      });
    } catch (error) {
      return badRequest(res, error.message);
    }

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      if (patientId) {
        const patient = await client.query(
          'SELECT id FROM patients WHERE id = $1 AND clinic_id = $2 FOR SHARE',
          [patientId, req.user.clinic_id]
        );
        if (!patient.rows[0]) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Paciente não encontrado.' });
        }
      }
      const status = patientId ? 'vinculado' : 'triagem';
      const inserted = await client.query(
        `INSERT INTO odonto_exames
           (clinic_id, patient_id, uploaded_by, file_name, mime_type, file_size,
            sha256, file_data, exam_type, specialty, exam_date, teeth, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12::jsonb, $13)
         RETURNING id, patient_id, file_name, mime_type, file_size, exam_type,
                   specialty, exam_date, teeth, status, created_at`,
        [
          req.user.clinic_id, patientId, req.user.sub, upload.fileName,
          upload.mimeType, upload.file.length, upload.sha256, upload.file,
          upload.examType, upload.specialty, upload.examDate, JSON.stringify(upload.teeth),
          status,
        ]
      );
      await client.query(
        `INSERT INTO odonto_exames_auditoria (clinic_id, exam_id, user_id, action)
         VALUES ($1, $2, $3, 'upload')`,
        [req.user.clinic_id, inserted.rows[0].id, req.user.sub]
      );
      await client.query('COMMIT');
      return res.status(201).json(inserted.rows[0]);
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      if (error.code === '23505' && error.constraint === 'odonto_exames_clinic_id_sha256_key') {
        return res.status(409).json({ error: 'Este arquivo já foi enviado para a clínica.' });
      }
      throw error;
    } finally {
      client.release();
    }
  });

  app.get('/api/odontologia/dashboard', ...panelAuth, asyncRoute(async (req, res) => {
    const dateParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const localDate = Object.fromEntries(dateParts.map(part => [part.type, part.value]));
    const date = req.query.date || `${localDate.year}-${localDate.month}-${localDate.day}`;
    if (!validDate(date)) return badRequest(res, 'Data do painel inválida.');
    const [appointments, patients] = await Promise.all([
      db.query(
        `SELECT a.id, a.patient_id, a.patient_name, a.starts_at, a.status,
                pr.name AS procedure_name
         FROM appointments a
         LEFT JOIN procedures pr ON pr.id = a.procedure_id AND pr.clinic_id = a.clinic_id
         WHERE a.clinic_id = $1
           AND a.starts_at >= ($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
           AND a.starts_at < (($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
           AND a.status <> 'cancelled'
         ORDER BY a.starts_at, a.id`,
        [req.user.clinic_id, date]
      ),
      db.query('SELECT count(*)::int AS total FROM patients WHERE clinic_id = $1', [
        req.user.clinic_id,
      ]),
    ]);
    const examStats = await db.query(
      `SELECT count(*) FILTER (WHERE exam_date = $1::date)::int AS received_today,
              count(*) FILTER (WHERE status = 'triagem')::int AS triage
       FROM odonto_exames WHERE clinic_id = $2 AND status <> 'descartado'`,
      [date, req.user.clinic_id]
    );
    return res.json({
      date,
      appointments_today: appointments.rows,
      patients_total: patients.rows[0]?.total || 0,
      exams_received_today: examStats.rows[0]?.received_today || 0,
      exams_triage: examStats.rows[0]?.triage || 0,
    });
  }));

   app.get('/api/odontologia/pacientes', ...panelAuth, asyncRoute(async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    if (query.length > 100) {
      return badRequest(res, 'A busca deve ter até 100 caracteres.');
    }

    const digits = query.replace(/\D/g, '');

    const result = await db.query(
      `SELECT id, name, phone, email, cpf, created_at
       FROM patients
       WHERE clinic_id = $1
         AND areas @> ARRAY['odontologia']::text[]
         AND (
           $2 = ''
           OR name ILIKE $3
           OR COALESCE(phone, '') ILIKE $3
           OR (
             $5 <> ''
             AND (
               regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g') ILIKE $4
               OR regexp_replace(COALESCE(cpf, ''), '[^0-9]', '', 'g') ILIKE $4
             )
           )
         )
       ORDER BY name, id
       LIMIT 50`,
      [req.user.clinic_id, query, `%${query}%`, `%${digits}%`, digits]
    );

    await writeAudit(
      db, req.user.clinic_id, req.user.sub, 'patient_search', 'search', 'read',
      { result_count: result.rows.length }
    );

    return res.json(result.rows);
  }));

  app.get('/api/odontologia/pacientes/:id/odontograma', ...clinicalAuth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) {
      return badRequest(res, 'Paciente inválido.');
    }

    const patientResult = await db.query(
      `SELECT id, name, phone, email, cpf, created_at
       FROM patients
       WHERE id = $1 AND clinic_id = $2
         AND areas @> ARRAY['odontologia']::text[]`,
      [req.params.id, req.user.clinic_id]
    );

    const patient = patientResult.rows[0];

    if (!patient) {
      return res.status(404).json({ error: 'Paciente não encontrado.' });
    }

    const odontogramResult = await db.query(
      `SELECT id, tipo_denticao, dados_atual, dados_planejados,
              version, updated_at
       FROM odonto_odontogramas
       WHERE patient_id = $1 AND clinic_id = $2`,
      [req.params.id, req.user.clinic_id]
    );

    const odontogram = odontogramResult.rows[0] || {
      tipo_denticao: 'permanente',
      dados_atual: {},
      dados_planejados: {},
      version: 0,
      updated_at: null,
    };

    await writeAudit(
      db, req.user.clinic_id, req.user.sub,
      'odontogram', req.params.id, 'view'
    );

    return res.json({ patient, odontogram });
  }));

  app.post('/api/odontologia/pacientes', ...panelAuth, asyncRoute(async (req, res) => {
    let patient;

    try {
      patient = validatePatient(req.body);
    } catch (error) {
      return badRequest(res, error.message);
    }

    const result = await db.query(
      `INSERT INTO patients (clinic_id, name, phone, email, cpf, areas)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (
         clinic_id,
         (regexp_replace(cpf, '[^0-9]', '', 'g'))
       )
       WHERE cpf IS NOT NULL
         AND regexp_replace(cpf, '[^0-9]', '', 'g') <> ''
       DO UPDATE SET
         areas = ARRAY(
           SELECT DISTINCT area
           FROM unnest(patients.areas || ARRAY['odontologia']::text[]) AS area
           ORDER BY area
         )
       RETURNING id, clinic_id, name, phone, email, cpf, areas, created_at`,
      [
        req.user.clinic_id,
        patient.name,
        patient.phone,
        patient.email,
        patient.cpf,
        ['odontologia'],
      ]
    );

    return res.status(201).json(result.rows[0]);
  }));

  app.put('/api/odontologia/pacientes/:id/odontograma', ...clinicalAuth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) {
      return badRequest(res, 'Paciente inválido.');
    }

    let odontogram;

    try {
      odontogram = validateOdontogram(req.body);
    } catch (error) {
      return badRequest(res, error.message);
    }

    const client = await db.pool.connect();

    try {
      await client.query('BEGIN');

      const patient = await client.query(
        `SELECT id FROM patients
         WHERE id = $1 AND clinic_id = $2
           AND areas @> ARRAY['odontologia']::text[]
         FOR UPDATE`,
        [req.params.id, req.user.clinic_id]
      );

      if (!patient.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Paciente não encontrado.' });
      }

      const current = await client.query(
        `SELECT id, version, tipo_denticao, dados_atual, dados_planejados
         FROM odonto_odontogramas
         WHERE patient_id = $1 AND clinic_id = $2
         FOR UPDATE`,
        [req.params.id, req.user.clinic_id]
      );

      const snapshot = {
        tipo_denticao: odontogram.tipo_denticao,
        dados_atual: odontogram.dados_atual,
        dados_planejados: odontogram.dados_planejados,
      };

      let saved;

      if (current.rows[0]) {
        const nextVersion = current.rows[0].version + 1;

        const update = await client.query(
          `UPDATE odonto_odontogramas
           SET tipo_denticao = $1,
               dados_atual = $2::jsonb,
               dados_planejados = $3::jsonb,
               version = $4,
               updated_by = $5,
               updated_at = now()
           WHERE id = $6 AND clinic_id = $7
           RETURNING id, tipo_denticao, dados_atual, dados_planejados,
                     version, updated_at`,
          [
            snapshot.tipo_denticao,
            JSON.stringify(snapshot.dados_atual),
            JSON.stringify(snapshot.dados_planejados),
            nextVersion,
            req.user.sub,
            current.rows[0].id,
            req.user.clinic_id,
          ]
        );

        saved = update.rows[0];

        await client.query(
          `INSERT INTO odonto_odontograma_versions
             (clinic_id, odontograma_id, patient_id, version, snapshot, created_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
          [
            req.user.clinic_id,
            current.rows[0].id,
            req.params.id,
            nextVersion,
            JSON.stringify(snapshot),
            req.user.sub,
          ]
        );
      } else {
        const insert = await client.query(
          `INSERT INTO odonto_odontogramas
             (clinic_id, patient_id, tipo_denticao, dados_atual,
              dados_planejados, updated_by)
           VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
           RETURNING id, tipo_denticao, dados_atual, dados_planejados,
                     version, updated_at`,
          [
            req.user.clinic_id,
            req.params.id,
            snapshot.tipo_denticao,
            JSON.stringify(snapshot.dados_atual),
            JSON.stringify(snapshot.dados_planejados),
            req.user.sub,
          ]
        );

        saved = insert.rows[0];

        await client.query(
          `INSERT INTO odonto_odontograma_versions
             (clinic_id, odontograma_id, patient_id, version, snapshot, created_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
          [
            req.user.clinic_id,
            saved.id,
            req.params.id,
            saved.version,
            JSON.stringify(snapshot),
            req.user.sub,
          ]
        );
      }

      await client.query(
        `INSERT INTO auditoria_odonto
           (clinic_id, user_id, entidade, entidade_id, acao, detalhes)
         VALUES ($1, $2, 'odontogram', $3, 'update', $4::jsonb)`,
        [
          req.user.clinic_id,
          req.user.sub,
          req.params.id,
          JSON.stringify({ version: saved.version }),
        ]
      );

      await client.query('COMMIT');

      return res.json(saved);
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {}

      throw error;
    } finally {
      client.release();
    }
  }));

  app.get('/api/odontologia/pacientes/:id/odontograma/historico', ...clinicalAuth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Paciente inválido.');
    const result = await db.query(
      `SELECT v.version, v.snapshot, v.created_at, u.name AS professional_name
       FROM odonto_odontograma_versions v
       JOIN patients p ON p.id = v.patient_id AND p.clinic_id = v.clinic_id
       LEFT JOIN users u ON u.id = v.created_by AND u.clinic_id = v.clinic_id
       WHERE v.patient_id = $1 AND v.clinic_id = $2
       ORDER BY v.version DESC LIMIT 100`,
      [req.params.id, req.user.clinic_id]
    );
    await writeAudit(
      db, req.user.clinic_id, req.user.sub, 'odontogram', req.params.id, 'view_history'
    );
    return res.json(result.rows);
  }));

  app.post('/api/odontologia/pacientes/:id/odontograma/imprimir', ...clinicalAuth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Paciente inválido.');
    const patient = await db.query(
      'SELECT id FROM patients WHERE id = $1 AND clinic_id = $2',
      [req.params.id, req.user.clinic_id]
    );
    if (!patient.rows[0]) return res.status(404).json({ error: 'Paciente não encontrado.' });
    await writeAudit(
      db, req.user.clinic_id, req.user.sub, 'odontogram', req.params.id, 'print'
    );
    return res.status(204).end();
  }));

  app.get('/api/odontologia/pacientes/:id/exames', ...clinicalAuth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Paciente inválido.');
    const result = await db.query(
      `SELECT e.id, e.file_name, e.mime_type, e.file_size, e.exam_type, e.specialty,
              e.exam_date, e.teeth, e.status, e.created_at, u.name AS uploaded_by_name
       FROM odonto_exames e
       JOIN patients p ON p.id = e.patient_id AND p.clinic_id = e.clinic_id
       LEFT JOIN users u ON u.id = e.uploaded_by AND u.clinic_id = e.clinic_id
       WHERE e.patient_id = $1 AND e.clinic_id = $2 AND e.status = 'vinculado'
       ORDER BY e.exam_date DESC, e.created_at DESC LIMIT 200`,
      [req.params.id, req.user.clinic_id]
    );
    if (!result.rows.length) {
      const patient = await db.query(
        'SELECT id FROM patients WHERE id = $1 AND clinic_id = $2',
        [req.params.id, req.user.clinic_id]
      );
      if (!patient.rows[0]) return res.status(404).json({ error: 'Paciente não encontrado.' });
    }
    if (result.rows.length) {
      await db.query(
        `INSERT INTO odonto_exames_auditoria (clinic_id, exam_id, user_id, action)
         SELECT $1, id, $2, 'view'
         FROM odonto_exames
         WHERE clinic_id = $1 AND patient_id = $3 AND status = 'vinculado'`,
        [req.user.clinic_id, req.user.sub, req.params.id]
      );
    }
    return res.json(result.rows);
  }));

  app.get('/api/odontologia/exames', ...clinicalAuth, asyncRoute(async (req, res) => {
    const status = req.query.status === 'vinculado' ? 'vinculado' : 'triagem';
    const result = await db.query(
      `SELECT e.id, e.patient_id, p.name AS patient_name, e.file_name, e.mime_type,
              e.file_size, e.exam_type, e.specialty, e.exam_date, e.teeth, e.status,
              e.created_at, u.name AS uploaded_by_name
       FROM odonto_exames e
       LEFT JOIN patients p ON p.id = e.patient_id AND p.clinic_id = e.clinic_id
       LEFT JOIN users u ON u.id = e.uploaded_by AND u.clinic_id = e.clinic_id
       WHERE e.clinic_id = $1 AND e.status = $2
       ORDER BY e.exam_date DESC, e.created_at DESC LIMIT 200`,
      [req.user.clinic_id, status]
    );
    if (result.rows.length) {
      await db.query(
        `INSERT INTO odonto_exames_auditoria (clinic_id, exam_id, user_id, action)
         SELECT $1, id, $2, 'view'
         FROM odonto_exames WHERE clinic_id = $1 AND status = $3`,
        [req.user.clinic_id, req.user.sub, status]
      );
    }
    return res.json(result.rows);
  }));

  app.post('/api/odontologia/exames', ...clinicalAuth, uploadBody, uploadExam);
  app.post('/api/odontologia/pacientes/:id/exames', ...clinicalAuth, uploadBody, uploadExam);

  app.get('/api/odontologia/exames/:id/arquivo', ...clinicalAuth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Exame inválido.');
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT id, file_name, mime_type, file_data
         FROM odonto_exames
         WHERE id = $1 AND clinic_id = $2 AND status <> 'descartado'
         FOR SHARE`,
        [req.params.id, req.user.clinic_id]
      );
      if (!result.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Exame não encontrado.' });
      }
      const exam = result.rows[0];
      await client.query(
        `INSERT INTO odonto_exames_auditoria (clinic_id, exam_id, user_id, action)
         VALUES ($1, $2, $3, $4)`,
        [
          req.user.clinic_id, req.params.id, req.user.sub,
          exam.mime_type.startsWith('image/') ? 'view' : 'download',
        ]
      );
      await client.query('COMMIT');
      const inline = exam.mime_type.startsWith('image/');
      res.set({
        'Content-Type': exam.mime_type,
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(exam.file_name)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.send(exam.file_data);
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }));

  app.patch('/api/odontologia/exames/:id/vinculo', ...clinicalAuth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id) || !isObject(req.body) || !isUuid(req.body.patient_id)) {
      return badRequest(res, 'Exame ou paciente inválido.');
    }
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const patient = await client.query(
        'SELECT id FROM patients WHERE id = $1 AND clinic_id = $2 FOR SHARE',
        [req.body.patient_id, req.user.clinic_id]
      );
      if (!patient.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Paciente não encontrado.' });
      }
      const updated = await client.query(
        `UPDATE odonto_exames
         SET patient_id = $1, status = 'vinculado', updated_at = now()
         WHERE id = $2 AND clinic_id = $3 AND status = 'triagem'
         RETURNING id, patient_id, file_name, exam_date, status`,
        [req.body.patient_id, req.params.id, req.user.clinic_id]
      );
      if (!updated.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Exame em triagem não encontrado.' });
      }
      await client.query(
        `INSERT INTO odonto_exames_auditoria
           (clinic_id, exam_id, user_id, action, details)
         VALUES ($1, $2, $3, 'link_patient', $4::jsonb)`,
        [
          req.user.clinic_id, req.params.id, req.user.sub,
          JSON.stringify({ patient_id: req.body.patient_id }),
        ]
      );
      await client.query('COMMIT');
      return res.json(updated.rows[0]);
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }));

  app.post('/api/odontologia/exames/:id/descartar', ...clinicalAuth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Somente administradores podem descartar exames.' });
    }
    if (!isUuid(req.params.id) || !isObject(req.body) ||
        typeof req.body.reason !== 'string' ||
        !req.body.reason.trim() || req.body.reason.trim().length > 500) {
      return badRequest(res, 'Informe o motivo do descarte.');
    }
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE odonto_exames
         SET status = 'descartado', discard_reason = $1, updated_at = now()
         WHERE id = $2 AND clinic_id = $3 AND status = 'triagem'
         RETURNING id, status`,
        [req.body.reason.trim(), req.params.id, req.user.clinic_id]
      );
      if (!updated.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Exame em triagem não encontrado.' });
      }
      await client.query(
        `INSERT INTO odonto_exames_auditoria
           (clinic_id, exam_id, user_id, action, details)
         VALUES ($1, $2, $3, 'discard', $4::jsonb)`,
        [
          req.user.clinic_id, req.params.id, req.user.sub,
          JSON.stringify({ reason: req.body.reason.trim() }),
        ]
      );
      await client.query('COMMIT');
      return res.json(updated.rows[0]);
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }));
}

module.exports = {
  CONDITIONS,
  DECIDUOUS_TEETH,
  EXAM_MIMES,
  EXAM_SPECIALTIES,
  EXAM_TYPES,
  FACES,
  MAX_EXAM_BYTES,
  PERMANENT_TEETH,
  normalizeCpf,
  registerOdontologyRoutes,
  validateExamUpload,
  validateOdontogram,
  validatePatient,
};
