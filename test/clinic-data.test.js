const test = require('node:test');
const assert = require('node:assert/strict');
const { registerClinicDataRoutes } = require('../src/clinic-data');

const clinicA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const clinicB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const userA = '11111111-1111-4111-8111-111111111111';
const productA = '22222222-2222-4222-8222-222222222222';
const patientA = '33333333-3333-4333-8333-333333333333';
const quoteA = '44444444-4444-4444-8444-444444444444';

function createApp(db) {
  const routes = new Map();
  const app = {
    get(path, ...handlers) { routes.set(`GET ${path}`, handlers); },
    post(path, ...handlers) { routes.set(`POST ${path}`, handlers); },
    put(path, ...handlers) { routes.set(`PUT ${path}`, handlers); },
    patch(path, ...handlers) { routes.set(`PATCH ${path}`, handlers); },
    delete(path, ...handlers) { routes.set(`DELETE ${path}`, handlers); },
  };
  const requireAuth = (req, _res, next) => next();
  const requireRole = (...roles) => (req, _res, next) => {
    assert.deepEqual(roles, ['admin', 'professional', 'reception']);
    next();
  };
  registerClinicDataRoutes(app, { db, requireAuth, requireRole });
  return routes;
}

function response() {
  return {
    statusCode: 200,
    body: undefined,
    ended: false,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { this.ended = true; return this; },
  };
}

async function invoke(routes, key, { params = {}, query = {}, body = {}, user = {} } = {}) {
  const handlers = routes.get(key);
  assert.ok(handlers, `route not registered: ${key}`);
  const req = {
    params,
    query,
    body,
    user: { id: userA, sub: userA, clinic_id: clinicA, role: 'admin', ...user },
  };
  const res = response();
  let handlerError;
  for (const middleware of handlers.slice(0, -1)) {
    middleware(req, res, error => { handlerError = error; });
  }
  await handlers.at(-1)(req, res, error => { handlerError = error; });
  if (handlerError) throw handlerError;
  return { req, res };
}

test('patient list and lookup are scoped to the authenticated clinic', async () => {
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM patients')) return { rows: [] };
      throw new Error('unexpected query');
    },
  };
  const routes = createApp(db);

  const list = await invoke(routes, 'GET /api/clinic/patients');
  assert.deepEqual(list.res.body, []);
  assert.deepEqual(calls[0].params, [clinicA]);
  assert.match(calls[0].sql, /WHERE clinic_id = \$1/);

  const lookup = await invoke(routes, 'GET /api/clinic/patients/:id', {
    params: { id: patientA },
    user: { clinic_id: clinicA },
  });
  assert.equal(lookup.res.statusCode, 404);
  assert.deepEqual(calls[1].params, [patientA, clinicA]);
  assert.match(calls[1].sql, /id = \$1 AND clinic_id = \$2/);
  assert.notEqual(clinicA, clinicB);
});

test('quote list is scoped to the authenticated clinic', async () => {
  let call;
  const routes = createApp({
    async query(sql, params) {
      call = { sql, params };
      return { rows: [] };
    },
  });
  const { res } = await invoke(routes, 'GET /api/clinic/quotes', {
    user: { clinic_id: clinicB },
  });
  assert.deepEqual(res.body, []);
  assert.deepEqual(call.params, [clinicB]);
  assert.match(call.sql, /WHERE clinic_id = \$1/);
});

test('quote creation validates data and uses the authenticated clinic/user', async () => {
  let call;
  const routes = createApp({
    async query(sql, params) {
      call = { sql, params };
      return { rows: [{ id: params[0], clinic_id: params[1], user_id: params[2], number: params[3] }] };
    },
  });
  const { res } = await invoke(routes, 'POST /api/clinic/quotes', {
    user: { clinic_id: clinicA },
    body: {
      patient_name: 'Paciente',
      patient_email: 'paciente@example.com',
      procedure: 'Consulta',
      quantity: 1,
      amount: 150,
      valid_until: '2026-12-31',
      clinic_id: clinicB,
      user_id: userA,
    },
  });
  assert.equal(res.statusCode, 201);
  assert.equal(call.params[1], clinicA);
  assert.equal(call.params[2], userA);
  assert.match(call.params[3], /^ORC-\d{4}-[A-F0-9]{8}$/);
  assert.match(call.sql, /INSERT INTO clinic_quotes/);

  const invalid = await invoke(routes, 'POST /api/clinic/quotes', {
    body: { patient_name: 'Paciente', procedure: 'Consulta', quantity: 1, amount: -1, valid_until: 'invalid' },
  });
  assert.equal(invalid.res.statusCode, 400);
});

test('quote status updates cannot access another clinic quote', async () => {
  const calls = [];
  const routes = createApp({
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [] };
    },
  });
  const { res } = await invoke(routes, 'PATCH /api/clinic/quotes/:id/status', {
    params: { id: quoteA },
    user: { clinic_id: clinicB },
    body: { status: 'approved' },
  });
  assert.equal(res.statusCode, 404);
  assert.deepEqual(calls.map(call => call.params), [['approved', quoteA, clinicB], [quoteA, clinicB]]);
  assert.match(calls[0].sql, /id = \$2 AND clinic_id = \$3 AND status = 'draft'/);
});

test('patient creation ignores a clinic_id supplied by the request body', async () => {
  let call;
  const db = {
    async query(sql, params) {
      call = { sql, params };
      return { rows: [{ id: patientA, clinic_id: clinicA, name: 'Ana' }] };
    },
  };
  const routes = createApp(db);
  const { res } = await invoke(routes, 'POST /api/clinic/patients', {
    body: { name: ' Ana ', clinic_id: clinicB },
  });

  assert.equal(res.statusCode, 201);
  assert.equal(call.params[0], clinicA);
  assert.equal(call.params[0] === clinicB, false);
assert.match(call.sql, /INSERT INTO patients \(clinic_id, name, phone, email, areas\)/);
assert.deepEqual(call.params[4], ['hof']);
});
test('patient deletion returns a clear conflict when an odontogram preserves the record', async () => {
  const routes = createApp({
    async query() {
      const error = new Error('foreign key constraint');
      error.code = '23503';
      error.constraint = 'odonto_odontogramas_patient_clinic_fkey';
      throw error;
    },
  });
  const { res } = await invoke(routes, 'DELETE /api/clinic/patients/:id', {
    params: { id: patientA },
  });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /prontuário odontológico/);
});

test('movement for a product in another clinic is rejected without recording a movement', async () => {
  const statements = [];
  const client = {
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('FROM inventory_products')) return { rows: [] };
      return { rows: [] };
    },
    release() {},
  };
  const db = { pool: { async connect() { return client; } } };
  const routes = createApp(db);
  const { res } = await invoke(routes, 'POST /api/clinic/inventory/movements', {
    body: { product_id: productA, type: 'in', quantity: 1 },
  });

  assert.equal(res.statusCode, 404);
  assert.deepEqual(statements.map(statement => statement.sql), [
    'BEGIN',
    `SELECT id, quantity
         FROM inventory_products
         WHERE id = $1 AND clinic_id = $2 AND active = true
         FOR UPDATE`,
    'ROLLBACK',
  ]);
  assert.deepEqual(statements[1].params, [productA, clinicA]);
});

test('outgoing stock cannot make inventory negative and rolls back atomically', async () => {
  const statements = [];
  const client = {
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('FROM inventory_products')) return { rows: [{ id: productA, quantity: '2' }] };
      if (sql.includes('UPDATE inventory_products')) return { rows: [] };
      return { rows: [] };
    },
    release() {},
  };
  const routes = createApp({ pool: { async connect() { return client; } } });
  const { res } = await invoke(routes, 'POST /api/clinic/inventory/movements', {
    body: { product_id: productA, type: 'out', quantity: 3 },
  });

  assert.equal(res.statusCode, 409);
  assert.match(statements[2].sql, /quantity \+ \$1 >= 0/);
  assert.deepEqual(statements[2].params, [-3, productA, clinicA]);
  assert.equal(statements.some(statement => statement.sql.includes('INSERT INTO inventory_movements')), false);
  assert.equal(statements.at(-1).sql, 'ROLLBACK');
});

test('successful stock movement uses session user and clinic and commits both writes', async () => {
  const statements = [];
  const movement = { id: 'movement-id', clinic_id: clinicA, product_id: productA, user_id: userA };
  const client = {
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('FROM inventory_products')) return { rows: [{ id: productA, quantity: '2' }] };
      if (sql.includes('UPDATE inventory_products')) return { rows: [{ id: productA }] };
      if (sql.includes('INSERT INTO inventory_movements')) return { rows: [movement] };
      return { rows: [] };
    },
    release() {},
  };
  const routes = createApp({ pool: { async connect() { return client; } } });
  const { res } = await invoke(routes, 'POST /api/clinic/inventory/movements', {
    body: {
      product_id: productA, type: 'in', quantity: 1, clinic_id: clinicB, user_id: clinicB,
    },
  });

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.clinic_id, clinicA);
  assert.equal(res.body.user_id, userA);
  assert.deepEqual(statements.at(-1), { sql: 'COMMIT', params: undefined });
  assert.deepEqual(statements.find(statement => statement.sql.includes('INSERT INTO inventory_movements')).params, [
    clinicA, productA, userA, 'in', 1, null,
  ]);
});

test('invalid stock movement is rejected before opening a transaction', async () => {
  let connected = false;
  const routes = createApp({ pool: { async connect() { connected = true; throw new Error('unexpected'); } } });
  const { res } = await invoke(routes, 'POST /api/clinic/inventory/movements', {
    body: { product_id: productA, type: 'out', quantity: -1 },
  });
  assert.equal(res.statusCode, 400);
  assert.equal(connected, false);
});

test('expense creation assigns clinic and user from the authenticated session', async () => {
  let call;
  const db = {
    async query(sql, params) {
      call = { sql, params };
      return { rows: [{ clinic_id: clinicA, user_id: userA, description: 'Supplies' }] };
    },
  };
  const routes = createApp(db);
  const { res } = await invoke(routes, 'POST /api/clinic/expenses', {
    body: {
      description: 'Supplies', amount: 25.5, clinic_id: clinicB, user_id: clinicB,
    },
  });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(call.params.slice(0, 2), [clinicA, userA]);
  assert.match(call.sql, /INSERT INTO expenses \(clinic_id, user_id,/);
});
