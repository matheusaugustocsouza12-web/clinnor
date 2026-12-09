const test = require('node:test');
const assert = require('node:assert/strict');
const { validateImport } = require('../src/patient-history');

const clinicA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const clinicB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const patientA = '33333333-3333-4333-8333-333333333333';
const patientB = '44444444-4444-4444-8444-444444444444';

function importBody(records = [{
  patient_id: patientA,
  category: 'clinical',
  title: 'Consulta de avaliação',
  occurred_at: '2026-01-02T15:00:00-03:00',
  data: { procedimento: 'Avaliação', anotacao: 'Histórico de origem' },
}]) {
  return {
    source_system: 'Clínica Expert',
    source_file: 'historico.csv',
    records,
  };
}

test('importação valida dados, gera chave estável quando não há ID de origem', () => {
  const first = validateImport(importBody());
  const second = validateImport(importBody());
  assert.equal(first.sourceSystem, 'Clínica Expert');
  assert.equal(first.records[0].patientId, patientA);
  assert.equal(first.records[0].sourceRow, 2);
  assert.equal(first.records[0].occurredAt, '2026-01-02T18:00:00.000Z');
  assert.equal(first.records[0].sourceKey, second.records[0].sourceKey);
});

test('importação aceita id do sistema como chave idempotente e limpa nome do arquivo', () => {
  const result = validateImport(importBody([{
    patient_id: patientA,
    category: 'exam',
    source_record_id: ' exame-123 ',
    source_row: 9,
    title: 'Radiografia',
    data: { formato: 'DICOM' },
  }]));
  assert.equal(result.sourceFile, 'historico.csv');
  assert.equal(result.records[0].sourceKey, 'exame-123');
  assert.equal(result.records[0].sourceRow, 9);
  const safeFile = validateImport({
    ...importBody(),
    source_file: '../historico.csv',
  });
  assert.equal(safeFile.sourceFile, '.._historico.csv');
});

test('importação rejeita formatos inválidos, mais de 100 linhas e payload excessivo', () => {
  assert.throws(() => validateImport(importBody([{
    patient_id: patientA,
    category: 'not-a-category',
    title: 'Registro',
    data: {},
  }])), /inválido/);
  assert.throws(() => validateImport(importBody(Array.from({ length: 101 }, () => ({
    patient_id: patientA, category: 'other', title: 'Registro', data: {},
  })))), /1 a 100/);
  assert.throws(() => validateImport(importBody([{
    patient_id: patientA,
    category: 'clinical',
    title: 'Registro',
    data: { notes: 'x'.repeat(12001) },
  }])), /acima do limite/);
  assert.throws(() => validateImport(importBody([{
    patient_id: patientA,
    category: 'clinical',
    title: 'Registro',
    occurred_at: '31/02/2026',
    data: {},
  }])), /Data inválida/);
  assert.throws(() => validateImport(importBody([{
    patient_id: patientA,
    category: 'clinical',
    title: 'Registro',
    occurred_at: '2026-02-31T12:00:00-03:00',
    data: {},
  }])), /Data inválida/);
  assert.throws(() => validateImport(importBody([{
    patient_id: patientA,
    category: 'clinical',
    title: 'Registro',
    data: { details: 'bad\u0000value' },
  }])), /inválido/);
});

test('importação valida todas as associações no escopo da clínica antes de gravar', async () => {
  const routes = new Map();
  const app = {
    get(path, ...handlers) { routes.set(`GET ${path}`, handlers); },
    post(path, ...handlers) { routes.set(`POST ${path}`, handlers); },
  };
  const requireAuth = (req, _res, next) => next();
  const requireRole = (...roles) => (req, res, next) => (
    roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Sem acesso.' })
  );
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [{ id: patientA }] };
    },
  };
  require('../src/patient-history').registerPatientHistoryRoutes(app, {
    db, requireAuth, requireRole,
  });
  const handlers = routes.get('POST /api/patient-history/import');
  const req = {
    user: { sub: '11111111-1111-4111-8111-111111111111', clinic_id: clinicB, role: 'admin' },
    body: importBody([{
      patient_id: patientA,
      category: 'clinical',
      title: 'Registro',
      data: { origem: 'Clínica Expert' },
    }, {
      patient_id: patientB,
      category: 'clinical',
      title: 'Outro registro',
      data: { origem: 'Clínica Expert' },
    }]),
  };
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let routeError;
  for (const middleware of handlers.slice(0, -1)) middleware(req, res, error => { routeError = error; });
  await handlers.at(-1)(req, res, error => { routeError = error; });
  if (routeError) throw routeError;
  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, [clinicB, [patientA, patientB]]);
  assert.match(calls[0].sql, /clinic_id = \$1/);
});

test('importação grava somente na clínica autenticada e audita o lote', async () => {
  const routes = new Map();
  const app = {
    get(path, ...handlers) { routes.set(`GET ${path}`, handlers); },
    post(path, ...handlers) { routes.set(`POST ${path}`, handlers); },
  };
  const requireAuth = (req, _res, next) => next();
  const requireRole = (...roles) => (req, res, next) => (
    roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Sem acesso.' })
  );
  const statements = [];
  const client = {
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('INSERT INTO patient_history_import_batches')) {
        return { rows: [{ id: '55555555-5555-4555-8555-555555555555' }] };
      }
      if (sql.includes('INSERT INTO patient_history_records')) {
        return { rows: [{ id: '66666666-6666-4666-8666-666666666666' }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  const db = {
    async query(sql, params) {
      assert.match(sql, /clinic_id = \$1/);
      assert.deepEqual(params, [clinicB, [patientA]]);
      return { rows: [{ id: patientA }] };
    },
    pool: { async connect() { return client; } },
  };
  require('../src/patient-history').registerPatientHistoryRoutes(app, {
    db, requireAuth, requireRole,
  });
  const handlers = routes.get('POST /api/patient-history/import');
  const req = {
    user: { sub: '11111111-1111-4111-8111-111111111111', clinic_id: clinicB, role: 'admin' },
    body: importBody(),
  };
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let routeError;
  for (const middleware of handlers.slice(0, -1)) middleware(req, res, error => { routeError = error; });
  await handlers.at(-1)(req, res, error => { routeError = error; });
  if (routeError) throw routeError;
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body, {
    batch_id: '55555555-5555-4555-8555-555555555555',
    total_records: 1,
    imported_records: 1,
    duplicate_records: 0,
  });
  assert.ok(statements.some(item =>
    item.sql.includes('INSERT INTO clinic_audit_log') &&
    item.params[0] === clinicB
  ));
  assert.equal(statements.at(-1).sql, 'COMMIT');
});

test('recepção não pode importar histórico e não consulta pacientes', async () => {
  const routes = new Map();
  const app = {
    get(path, ...handlers) { routes.set(`GET ${path}`, handlers); },
    post(path, ...handlers) { routes.set(`POST ${path}`, handlers); },
  };
  const requireAuth = (req, _res, next) => next();
  const requireRole = (...roles) => (req, res, next) => (
    roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Sem acesso.' })
  );
  let queries = 0;
  const db = { async query() { queries += 1; return { rows: [] }; } };
  require('../src/patient-history').registerPatientHistoryRoutes(app, {
    db, requireAuth, requireRole,
  });
  const handlers = routes.get('POST /api/patient-history/import');
  const req = {
    user: { sub: '11111111-1111-4111-8111-111111111111', clinic_id: clinicA, role: 'reception' },
    body: importBody(),
  };
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  handlers[0](req, res, () => {});
  handlers[1](req, res, () => {});
  assert.equal(res.statusCode, 403);
  assert.equal(queries, 0);
});
