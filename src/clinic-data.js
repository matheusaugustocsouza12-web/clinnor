const { randomUUID } = require('node:crypto');

const CLINIC_ROLES = ['admin', 'professional', 'reception'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function validText(value, maxLength, { required = false } = {}) {
  return typeof value === 'string' &&
    value.length <= maxLength &&
    (!required || value.trim().length > 0);
}

function validQuantity(value, decimalPlaces = 3, allowZero = false) {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= (allowZero ? 0 : Number.MIN_VALUE) &&
    value <= (10 ** (12 - decimalPlaces)) - (10 ** -decimalPlaces) &&
    Number(value.toFixed(decimalPlaces)) === value;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function badRequest(res, message) {
  return res.status(400).json({ error: message });
}

function notFound(res, message) {
  return res.status(404).json({ error: message });
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function registerClinicDataRoutes(app, { db, requireAuth, requireRole }) {
  const auth = [requireAuth, requireRole(...CLINIC_ROLES)];

  app.get('/api/clinic/quotes', ...auth, asyncRoute(async (req, res) => {
    const result = await db.query(
      `SELECT id, clinic_id, user_id, number, patient_name, patient_cpf,
              patient_phone, patient_email, procedure, quantity, amount,
              valid_until, notes, status, created_at, updated_at
       FROM clinic_quotes
       WHERE clinic_id = $1
       ORDER BY created_at DESC, id`,
      [req.user.clinic_id]
    );
    return res.json(result.rows);
  }));
  app.post('/api/clinic/patients', ...auth, asyncRoute(async (req, res) => {
    const body = req.body;

    const areas = body?.areas === undefined ? ['hof'] : body.areas;

    if (!isObject(body) ||
        !validText(body.name, 160, { required: true }) ||
        (body.phone != null && !validText(body.phone, 40)) ||
        (body.email != null && (!validText(body.email, 254) ||
          (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)))) ||
        !Array.isArray(areas) ||
        areas.length < 1 ||
        areas.length > 2 ||
        new Set(areas).size !== areas.length ||
        !areas.every(area => ['hof', 'odontologia'].includes(area))) {
      return badRequest(res, 'Dados do paciente inválidos.');
    }

    const result = await db.query(
      `INSERT INTO patients (clinic_id, name, phone, email, areas)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, clinic_id, name, phone, email, cpf, areas, created_at`,
      [
        req.user.clinic_id,
        body.name.trim(),
        body.phone?.trim() || null,
        body.email?.trim() || null,
        areas,
      ]
    );

    return res.status(201).json(result.rows[0]);
  }));
  app.post('/api/clinic/quotes', ...auth, asyncRoute(async (req, res) => {
    const body = req.body;
    if (!isObject(body) ||
        !validText(body.patient_name, 160, { required: true }) ||
        (body.patient_cpf != null && !validText(body.patient_cpf, 20)) ||
        (body.patient_phone != null && !validText(body.patient_phone, 40)) ||
        (body.patient_email != null && (!validText(body.patient_email, 254) ||
          (body.patient_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.patient_email)))) ||
        !validText(body.procedure, 160, { required: true }) ||
        !validQuantity(body.quantity) ||
        !validQuantity(body.amount, 2) ||
        !validDate(body.valid_until) ||
        (body.notes != null && !validText(body.notes, 2000))) {
      return badRequest(res, 'Dados do orçamento inválidos.');
    }

    const id = randomUUID();
    const number = `ORC-${new Date().getFullYear()}-${id.slice(0, 8).toUpperCase()}`;
    const result = await db.query(
      `INSERT INTO clinic_quotes
         (id, clinic_id, user_id, number, patient_name, patient_cpf, patient_phone,
          patient_email, procedure, quantity, amount, valid_until, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, clinic_id, user_id, number, patient_name, patient_cpf,
                 patient_phone, patient_email, procedure, quantity, amount,
                 valid_until, notes, status, created_at, updated_at`,
      [
        id,
        req.user.clinic_id,
        req.user.id || req.user.sub,
        number,
        body.patient_name.trim(),
        body.patient_cpf?.trim() || null,
        body.patient_phone?.trim() || null,
        body.patient_email?.trim() || null,
        body.procedure.trim(),
        body.quantity,
        body.amount,
        body.valid_until,
        body.notes?.trim() || '',
      ]
    );
    return res.status(201).json(result.rows[0]);
  }));

  app.patch('/api/clinic/quotes/:id/status', ...auth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Orçamento inválido.');
    const status = req.body?.status;
    if (!['approved', 'cancelled'].includes(status)) {
      return badRequest(res, 'Status do orçamento inválido.');
    }
    const result = await db.query(
      `UPDATE clinic_quotes
       SET status = $1, updated_at = now()
       WHERE id = $2 AND clinic_id = $3 AND status = 'draft'
       RETURNING id, clinic_id, user_id, number, patient_name, patient_cpf,
                 patient_phone, patient_email, procedure, quantity, amount,
                 valid_until, notes, status, created_at, updated_at`,
      [status, req.params.id, req.user.clinic_id]
    );
    if (!result.rows[0]) {
      const existing = await db.query(
        'SELECT id FROM clinic_quotes WHERE id = $1 AND clinic_id = $2',
        [req.params.id, req.user.clinic_id]
      );
      if (!existing.rows[0]) return notFound(res, 'Orçamento não encontrado.');
      return res.status(409).json({ error: 'Este orçamento não está mais em rascunho.' });
    }
    return res.json(result.rows[0]);
  }));


   app.get('/api/clinic/patients', ...auth, asyncRoute(async (req, res) => {
    const result = await db.query(
      `SELECT id, clinic_id, name, phone, email, cpf, areas, created_at
       FROM patients
       WHERE clinic_id = $1
         AND areas @> ARRAY['hof']::text[]
       ORDER BY created_at DESC, id`,
      [req.user.clinic_id]
    );
    return res.json(result.rows);
  }));
    app.delete('/api/clinic/patients/:id', ...auth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) {
      return badRequest(res, 'ID do paciente inválido.');
    }

    try {
      const result = await db.query(
        `DELETE FROM patients
         WHERE id = $1 AND clinic_id = $2
         RETURNING id`,
        [req.params.id, req.user.clinic_id]
      );

      if (!result.rows.length) {
        return notFound(res, 'Paciente não encontrado.');
      }

      return res.json({ success: true });
    } catch (error) {
      if (
        error.code === '23503' &&
        error.constraint === 'odonto_odontogramas_patient_clinic_fkey'
      ) {
        return res.status(409).json({
          error: 'Não é possível excluir: o prontuário odontológico preserva o registro.'
        });
      }

      throw error;
    }
  }));
  app.get('/api/clinic/patients/:id', ...auth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) {
      return badRequest(res, 'ID do paciente inválido.');
    }

    const result = await db.query(
      `SELECT id, clinic_id, name, phone, email, cpf, areas, created_at
       FROM patients
       WHERE id = $1 AND clinic_id = $2`,
      [req.params.id, req.user.clinic_id]
    );

    if (!result.rows.length) {
      return notFound(res, 'Paciente não encontrado.');
    }

    return res.json(result.rows[0]);
  }));
  app.get('/api/clinic/inventory/products', ...auth, asyncRoute(async (req, res) => {
    const includeInactive = req.query?.include_inactive === 'true';
    const result = await db.query(
      `SELECT id, clinic_id, name, unit, quantity, minimum_quantity, active, created_at, updated_at
       FROM inventory_products
       WHERE clinic_id = $1 AND ($2::boolean OR active = true)
       ORDER BY name, id`,
      [req.user.clinic_id, includeInactive]
    );
    return res.json(result.rows);
  }));

  app.get('/api/clinic/inventory/products/:id', ...auth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Produto inválido.');
    const result = await db.query(
      `SELECT id, clinic_id, name, unit, quantity, minimum_quantity, active, created_at, updated_at
       FROM inventory_products WHERE id = $1 AND clinic_id = $2`,
      [req.params.id, req.user.clinic_id]
    );
    if (!result.rows[0]) return notFound(res, 'Produto não encontrado.');
    return res.json(result.rows[0]);
  }));

  app.post('/api/clinic/inventory/products', ...auth, asyncRoute(async (req, res) => {
    const body = req.body;
    if (!isObject(body) ||
        !validText(body.name, 160, { required: true }) ||
        !validText(body.unit, 40, { required: true }) ||
        (body.minimum_quantity !== undefined && !validQuantity(body.minimum_quantity, 3, true))) {
      return badRequest(res, 'Dados do produto inválidos.');
    }
    const result = await db.query(
      `INSERT INTO inventory_products (clinic_id, name, unit, minimum_quantity)
       VALUES ($1, $2, $3, $4)
       RETURNING id, clinic_id, name, unit, quantity, minimum_quantity, active, created_at, updated_at`,
      [
        req.user.clinic_id,
        body.name.trim(),
        body.unit.trim(),
        body.minimum_quantity ?? 0,
      ]
    );
    return res.status(201).json(result.rows[0]);
  }));

  const updateProduct = asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Produto inválido.');
    const body = req.body;
    if (!isObject(body)) return badRequest(res, 'Dados do produto inválidos.');

    const fields = [];
    const values = [];
    if (Object.hasOwn(body, 'name')) {
      if (!validText(body.name, 160, { required: true })) return badRequest(res, 'Nome do produto inválido.');
      values.push(body.name.trim());
      fields.push(`name = $${values.length}`);
    }
    if (Object.hasOwn(body, 'unit')) {
      if (!validText(body.unit, 40, { required: true })) return badRequest(res, 'Unidade inválida.');
      values.push(body.unit.trim());
      fields.push(`unit = $${values.length}`);
    }
    if (Object.hasOwn(body, 'minimum_quantity')) {
      if (!validQuantity(body.minimum_quantity, 3, true)) return badRequest(res, 'Estoque mínimo inválido.');
      values.push(body.minimum_quantity);
      fields.push(`minimum_quantity = $${values.length}`);
    }
    if (Object.hasOwn(body, 'active')) {
      if (typeof body.active !== 'boolean') return badRequest(res, 'Status do produto inválido.');
      values.push(body.active);
      fields.push(`active = $${values.length}`);
    }
    if (!fields.length) return badRequest(res, 'Informe ao menos um campo válido.');

    fields.push('updated_at = now()');
    values.push(req.params.id, req.user.clinic_id);
    const result = await db.query(
      `UPDATE inventory_products SET ${fields.join(', ')}
       WHERE id = $${values.length - 1} AND clinic_id = $${values.length}
       RETURNING id, clinic_id, name, unit, quantity, minimum_quantity, active, created_at, updated_at`,
      values
    );
    if (!result.rows[0]) return notFound(res, 'Produto não encontrado.');
    return res.json(result.rows[0]);
  });
  app.put('/api/clinic/inventory/products/:id', ...auth, updateProduct);
  app.patch('/api/clinic/inventory/products/:id', ...auth, updateProduct);

  app.delete('/api/clinic/inventory/products/:id', ...auth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Produto inválido.');
    const result = await db.query(
      `UPDATE inventory_products SET active = false, updated_at = now()
       WHERE id = $1 AND clinic_id = $2
       RETURNING id`,
      [req.params.id, req.user.clinic_id]
    );
    if (!result.rows[0]) return notFound(res, 'Produto não encontrado.');
    return res.status(204).end();
  }));

  app.get('/api/clinic/inventory/movements', ...auth, asyncRoute(async (req, res) => {
    const values = [req.user.clinic_id];
    let productFilter = '';
    if (req.query?.product_id !== undefined) {
      if (!isUuid(req.query.product_id)) return badRequest(res, 'Produto inválido.');
      values.push(req.query.product_id);
      productFilter = 'AND m.product_id = $2';
    }
    const result = await db.query(
      `SELECT m.id, m.clinic_id, m.product_id, m.user_id, m.type, m.quantity,
              m.note, m.created_at, p.name AS product_name, p.unit AS product_unit,
              u.name AS user_name
       FROM inventory_movements m
       JOIN inventory_products p ON p.id = m.product_id AND p.clinic_id = m.clinic_id
       JOIN users u ON u.id = m.user_id AND u.clinic_id = m.clinic_id
       WHERE m.clinic_id = $1 ${productFilter}
       ORDER BY m.created_at DESC, m.id`,
      values
    );
    return res.json(result.rows);
  }));

  app.post('/api/clinic/inventory/movements', ...auth, asyncRoute(async (req, res) => {
    const body = req.body;
    if (!isObject(body) ||
        !isUuid(body.product_id) ||
        !['in', 'out'].includes(body.type) ||
        !validQuantity(body.quantity) ||
        (body.note != null && !validText(body.note, 500))) {
      return badRequest(res, 'Dados da movimentação inválidos.');
    }

    const pool = db.pool || db;
    const client = await pool.connect();
    let transactionOpen = false;
    try {
      await client.query('BEGIN');
      transactionOpen = true;
      const productResult = await client.query(
        `SELECT id, quantity
         FROM inventory_products
         WHERE id = $1 AND clinic_id = $2 AND active = true
         FOR UPDATE`,
        [body.product_id, req.user.clinic_id]
      );
      if (!productResult.rows[0]) {
        await client.query('ROLLBACK');
        transactionOpen = false;
        return notFound(res, 'Produto não encontrado.');
      }

      const delta = body.type === 'in' ? body.quantity : -body.quantity;
      const updatedProduct = await client.query(
        `UPDATE inventory_products
         SET quantity = quantity + $1, updated_at = now()
         WHERE id = $2 AND clinic_id = $3 AND quantity + $1 >= 0
         RETURNING id`,
        [delta, body.product_id, req.user.clinic_id]
      );
      if (!updatedProduct.rows[0]) {
        await client.query('ROLLBACK');
        transactionOpen = false;
        return res.status(409).json({ error: 'Estoque insuficiente.' });
      }

      const movement = await client.query(
        `INSERT INTO inventory_movements
           (clinic_id, product_id, user_id, type, quantity, note)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, clinic_id, product_id, user_id, type, quantity, note, created_at`,
        [
          req.user.clinic_id,
          body.product_id,
          req.user.id || req.user.sub,
          body.type,
          body.quantity,
          body.note?.trim() || null,
        ]
      );
      await client.query('COMMIT');
      transactionOpen = false;
      return res.status(201).json(movement.rows[0]);
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Keep the original database error for the normal error handler.
        }
      }
      throw error;
    } finally {
      client.release();
    }
  }));

  app.get('/api/clinic/inventory/summary', ...auth, asyncRoute(async (req, res) => {
    const result = await db.query(
      `SELECT COUNT(*)::integer AS product_count,
              COUNT(*) FILTER (WHERE quantity <= minimum_quantity)::integer AS low_stock_count,
              COALESCE(SUM(quantity), 0) AS total_quantity
       FROM inventory_products
       WHERE clinic_id = $1 AND active = true`,
      [req.user.clinic_id]
    );
    return res.json(result.rows[0]);
  }));

  app.get('/api/clinic/expenses', ...auth, asyncRoute(async (req, res) => {
    const result = await db.query(
      `SELECT id, clinic_id, user_id, description, amount, category, occurred_on, created_at
       FROM expenses
       WHERE clinic_id = $1
       ORDER BY occurred_on DESC, created_at DESC, id`,
      [req.user.clinic_id]
    );
    return res.json(result.rows);
  }));

  app.get('/api/clinic/expenses/:id', ...auth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Despesa inválida.');
    const result = await db.query(
      `SELECT id, clinic_id, user_id, description, amount, category, occurred_on, created_at
       FROM expenses WHERE id = $1 AND clinic_id = $2`,
      [req.params.id, req.user.clinic_id]
    );
    if (!result.rows[0]) return notFound(res, 'Despesa não encontrada.');
    return res.json(result.rows[0]);
  }));

  app.post('/api/clinic/expenses', ...auth, asyncRoute(async (req, res) => {
    const body = req.body;
    if (!isObject(body) ||
        !validText(body.description, 240, { required: true }) ||
        !validQuantity(body.amount, 2) ||
        (body.category != null && !validText(body.category, 80)) ||
        (body.occurred_on !== undefined && !validDate(body.occurred_on))) {
      return badRequest(res, 'Dados da despesa inválidos.');
    }
    const result = await db.query(
      `INSERT INTO expenses (clinic_id, user_id, description, amount, category, occurred_on)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE))
       RETURNING id, clinic_id, user_id, description, amount, category, occurred_on, created_at`,
      [
        req.user.clinic_id,
        req.user.id || req.user.sub,
        body.description.trim(),
        body.amount,
        body.category?.trim() || null,
        body.occurred_on || null,
      ]
    );
    return res.status(201).json(result.rows[0]);
  }));

  const updateExpense = asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Despesa inválida.');
    const body = req.body;
    if (!isObject(body)) return badRequest(res, 'Dados da despesa inválidos.');

    const fields = [];
    const values = [];
    if (Object.hasOwn(body, 'description')) {
      if (!validText(body.description, 240, { required: true })) return badRequest(res, 'Descrição inválida.');
      values.push(body.description.trim());
      fields.push(`description = $${values.length}`);
    }
    if (Object.hasOwn(body, 'amount')) {
      if (!validQuantity(body.amount, 2)) return badRequest(res, 'Valor da despesa inválido.');
      values.push(body.amount);
      fields.push(`amount = $${values.length}`);
    }
    if (Object.hasOwn(body, 'category')) {
      if (body.category != null && !validText(body.category, 80)) return badRequest(res, 'Categoria inválida.');
      values.push(body.category?.trim() || null);
      fields.push(`category = $${values.length}`);
    }
    if (Object.hasOwn(body, 'occurred_on')) {
      if (!validDate(body.occurred_on)) return badRequest(res, 'Data da despesa inválida.');
      values.push(body.occurred_on);
      fields.push(`occurred_on = $${values.length}`);
    }
    if (!fields.length) return badRequest(res, 'Informe ao menos um campo válido.');

    values.push(req.params.id, req.user.clinic_id);
    const result = await db.query(
      `UPDATE expenses SET ${fields.join(', ')}
       WHERE id = $${values.length - 1} AND clinic_id = $${values.length}
       RETURNING id, clinic_id, user_id, description, amount, category, occurred_on, created_at`,
      values
    );
    if (!result.rows[0]) return notFound(res, 'Despesa não encontrada.');
    return res.json(result.rows[0]);
  });
  app.put('/api/clinic/expenses/:id', ...auth, updateExpense);
  app.patch('/api/clinic/expenses/:id', ...auth, updateExpense);

  app.delete('/api/clinic/expenses/:id', ...auth, asyncRoute(async (req, res) => {
    if (!isUuid(req.params.id)) return badRequest(res, 'Despesa inválida.');
    const result = await db.query(
      'DELETE FROM expenses WHERE id = $1 AND clinic_id = $2 RETURNING id',
      [req.params.id, req.user.clinic_id]
    );
    if (!result.rows[0]) return notFound(res, 'Despesa não encontrada.');
    return res.status(204).end();
  }));
}

module.exports = { registerClinicDataRoutes };
