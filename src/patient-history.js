const crypto = require('crypto');

const ROLES = ['admin', 'professional'];
const CATEGORIES = new Set([
  'appointment', 'clinical', 'exam', 'message', 'billing', 'document', 'other',
]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function containsNullByte(value) {
  if (typeof value === 'string') return value.includes('\0');
  if (Array.isArray(value)) return value.some(containsNullByte);
  if (isObject(value)) return Object.values(value).some(containsNullByte);
  return false;
}

function parseOccurredAt(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 40 ||
      !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) {
    return undefined;
  }
  const datePart = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (datePart) {
    const [, year, month, day] = datePart;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (date.toISOString().slice(0, 10) !== `${year}-${month}-${day}`) return undefined;
  }
  if (Number.isNaN(Date.parse(value))) {
    return undefined;
  }
  return new Date(value).toISOString();
}

function validateImport(body) {
  if (!isObject(body) ||
      typeof body.source_system !== 'string' ||
      !body.source_system.trim() || body.source_system.trim().length > 100 ||
      containsNullByte(body.source_system) ||
      typeof body.source_file !== 'string' ||
      !body.source_file.trim() || body.source_file.trim().length > 180 ||
      !Array.isArray(body.records) || body.records.length < 1 || body.records.length > 100) {
    throw new Error('Informe sistema, arquivo e de 1 a 100 registros.');
  }

  const records = body.records.map((record, index) => {
    if (!isObject(record) || !isUuid(record.patient_id) ||
        !CATEGORIES.has(record.category) ||
        typeof record.title !== 'string' || !record.title.trim() ||
        record.title.trim().length > 200 ||
        containsNullByte(record.title) ||
        (record.summary != null &&
          (typeof record.summary !== 'string' || record.summary.length > 2000 ||
            containsNullByte(record.summary))) ||
        !isObject(record.data) ||
        containsNullByte(record.data) ||
        Buffer.byteLength(JSON.stringify(record.data), 'utf8') > 12000 ||
        (record.source_record_id != null &&
          (typeof record.source_record_id !== 'string' ||
            !record.source_record_id.trim() || record.source_record_id.length > 180 ||
            containsNullByte(record.source_record_id)))) {
      throw new Error(`Registro ${index + 1} inválido ou acima do limite permitido.`);
    }

    const occurredAt = parseOccurredAt(record.occurred_at);
    if (occurredAt === undefined) throw new Error(`Data inválida no registro ${index + 1}.`);
    const sourceKey = record.source_record_id?.trim() ||
      crypto.createHash('sha256')
        .update(JSON.stringify({
          patient_id: record.patient_id,
          category: record.category,
          occurred_at: occurredAt,
          title: record.title.trim(),
          data: record.data,
        }))
        .digest('hex');
    return {
      patientId: record.patient_id,
      category: record.category,
      sourceKey,
      occurredAt,
      title: record.title.trim(),
      summary: record.summary?.trim() || '',
      data: record.data,
      sourceRow: record.source_row == null ? index + 2 : record.source_row,
    };
  });

  if (records.some(record => !Number.isSafeInteger(record.sourceRow) ||
      record.sourceRow < 1 || record.sourceRow > 10000000)) {
    throw new Error('Número de linha inválido.');
  }
  return {
    sourceSystem: body.source_system.trim(),
    sourceFile: body.source_file.trim().replace(/[\\/\u0000-\u001f\u007f]/g, '_'),
    records,
  };
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function registerPatientHistoryRoutes(app, { db, requireAuth, requireRole }) {
  const clinical = [requireAuth, requireRole(...ROLES)];
  const admin = [requireAuth, requireRole('admin')];

  app.get('/api/patients/:id/history', ...clinical, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Paciente inválido.' });
    const clinicId = req.user.clinic_id;
    const patient = await db.query(
      'SELECT id FROM patients WHERE id = $1 AND clinic_id = $2',
      [req.params.id, clinicId]
    );
    if (!patient.rows[0]) return res.status(404).json({ error: 'Paciente não encontrado.' });

    const [imported, appointments, messages, charges, odontograms] = await Promise.all([
      db.query(
        `SELECT id, category, source_system, occurred_at, title, summary, data,
                source_file, created_at, 'imported' AS origin
         FROM patient_history_records
         WHERE clinic_id = $1 AND patient_id = $2
         ORDER BY occurred_at DESC NULLS LAST, created_at DESC LIMIT 500`,
        [clinicId, req.params.id]
      ),
      db.query(
        `SELECT a.id, 'appointment' AS category, 'Clinnor' AS source_system,
                a.starts_at AS occurred_at, COALESCE(pr.name, 'Atendimento') AS title,
                concat_ws(' · ', a.status, a.patient_name) AS summary,
                jsonb_build_object('status', a.status, 'starts_at', a.starts_at) AS data,
                NULL::text AS source_file, a.created_at, 'native' AS origin
         FROM appointments a
         LEFT JOIN procedures pr ON pr.id = a.procedure_id AND pr.clinic_id = a.clinic_id
         WHERE a.clinic_id = $1 AND a.patient_id = $2
         ORDER BY a.starts_at DESC LIMIT 200`,
        [clinicId, req.params.id]
      ),
      db.query(
        `SELECT m.id, 'message' AS category, c.channel AS source_system,
                m.created_at AS occurred_at, 'Mensagem' AS title,
                left(m.body, 500) AS summary,
                jsonb_build_object('direction', m.direction, 'sender', m.sender,
                                   'message_type', m.message_type) AS data,
                NULL::text AS source_file, m.created_at, 'native' AS origin
         FROM contacts c
         JOIN conversations v ON v.contact_id = c.id AND v.clinic_id = c.clinic_id
         JOIN messages m ON m.conversation_id = v.id AND m.clinic_id = v.clinic_id
         WHERE c.clinic_id = $1 AND c.patient_id = $2
         ORDER BY m.created_at DESC LIMIT 200`,
        [clinicId, req.params.id]
      ),
      db.query(
        `SELECT c.id, 'billing' AS category, 'Clinnor' AS source_system,
                c.created_at AS occurred_at, 'Cobrança ' || c.number AS title,
                concat_ws(' · ', c.status, 'R$ ' || c.amount::text) AS summary,
                jsonb_build_object('status', c.status, 'amount', c.amount,
                                   'due_at', c.due_at, 'method', c.method) AS data,
                NULL::text AS source_file, c.created_at, 'native' AS origin
         FROM charges c
         WHERE c.clinic_id = $1 AND c.patient_id = $2
         ORDER BY c.created_at DESC LIMIT 200`,
        [clinicId, req.params.id]
      ),
      db.query(
        `SELECT v.id, 'clinical' AS category, 'Clinnor' AS source_system,
                v.created_at AS occurred_at, 'Odontograma · versão ' || v.version AS title,
                'Registro odontológico importado ou atualizado' AS summary,
                v.snapshot AS data, NULL::text AS source_file, v.created_at,
                'native' AS origin
         FROM odonto_odontograma_versions v
         WHERE v.clinic_id = $1 AND v.patient_id = $2
         ORDER BY v.created_at DESC LIMIT 200`,
        [clinicId, req.params.id]
      ),
    ]);

    const timeline = [
      ...imported.rows, ...appointments.rows, ...messages.rows,
      ...charges.rows, ...odontograms.rows,
    ].sort((a, b) => new Date(b.occurred_at || b.created_at) -
      new Date(a.occurred_at || a.created_at));
    const visible = timeline.slice(0, 500);
    await db.query(
      `INSERT INTO clinic_audit_log (clinic_id, user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'view_patient_history', 'patient', $3, $4::jsonb)`,
      [clinicId, req.user.sub, req.params.id, JSON.stringify({ event_count: visible.length })]
    );
    return res.json(visible);
  }));

  app.post('/api/patient-history/import', ...admin, asyncRoute(async (req, res) => {
    let payload;
    try {
      payload = validateImport(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const patientIds = [...new Set(payload.records.map(record => record.patientId))];
    const validPatients = await db.query(
      `SELECT id FROM patients WHERE clinic_id = $1 AND id = ANY($2::uuid[])`,
      [req.user.clinic_id, patientIds]
    );
    if (validPatients.rows.length !== patientIds.length) {
      return res.status(400).json({
        error: 'Um ou mais registros apontam para pacientes inexistentes nesta clínica.',
      });
    }

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const batch = await client.query(
        `INSERT INTO patient_history_import_batches
           (clinic_id, source_system, source_file, imported_by, total_records)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [
          req.user.clinic_id, payload.sourceSystem, payload.sourceFile,
          req.user.sub, payload.records.length,
        ]
      );
      let importedCount = 0;
      for (const record of payload.records) {
        const inserted = await client.query(
          `INSERT INTO patient_history_records
             (clinic_id, patient_id, import_batch_id, source_system, category, source_key,
              occurred_at, title, summary, source_file, source_row, data, imported_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
           ON CONFLICT ON CONSTRAINT patient_history_records_source_key DO NOTHING
           RETURNING id`,
          [
            req.user.clinic_id, record.patientId, batch.rows[0].id,
            payload.sourceSystem, record.category, record.sourceKey,
            record.occurredAt, record.title, record.summary,
            payload.sourceFile, record.sourceRow, JSON.stringify(record.data), req.user.sub,
          ]
        );
        if (inserted.rows[0]) importedCount += 1;
      }
      const duplicateCount = payload.records.length - importedCount;
      await client.query(
        `UPDATE patient_history_import_batches
         SET imported_records = $1, duplicate_records = $2
         WHERE id = $3 AND clinic_id = $4`,
        [importedCount, duplicateCount, batch.rows[0].id, req.user.clinic_id]
      );
      await client.query(
        `INSERT INTO clinic_audit_log (clinic_id, user_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, 'import_patient_history', 'patient_history_import', $3, $4::jsonb)`,
        [
          req.user.clinic_id, req.user.sub, batch.rows[0].id,
          JSON.stringify({
            source_system: payload.sourceSystem,
            total_records: payload.records.length,
            imported_records: importedCount,
            duplicate_records: duplicateCount,
          }),
        ]
      );
      await client.query('COMMIT');
      return res.status(201).json({
        batch_id: batch.rows[0].id,
        total_records: payload.records.length,
        imported_records: importedCount,
        duplicate_records: duplicateCount,
      });
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }));
}

module.exports = {
  CATEGORIES,
  registerPatientHistoryRoutes,
  validateImport,
};
