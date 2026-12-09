const test = require('node:test');
const assert = require('node:assert/strict');
const {
  registerOdontologyRoutes,
  validateExamUpload,
  validateOdontogram,
  validatePatient,
} = require('../src/odontology');

const clinicA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const clinicB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const userA = '11111111-1111-4111-8111-111111111111';
const patientA = '33333333-3333-4333-8333-333333333333';
const examA = '44444444-4444-4444-8444-444444444444';

function createApp(db) {
  const routes = new Map();
  const app = {
    get(path, ...handlers) { routes.set(`GET ${path}`, handlers); },
    post(path, ...handlers) { routes.set(`POST ${path}`, handlers); },
    put(path, ...handlers) { routes.set(`PUT ${path}`, handlers); },
    patch(path, ...handlers) { routes.set(`PATCH ${path}`, handlers); },
  };
  const requireAuth = (req, _res, next) => next();
  const requireRole = (...roles) => (req, res, next) => (
    roles.includes(req.user.role)
      ? next()
      : res.status(403).json({ error: 'Permissão insuficiente.' })
  );
  registerOdontologyRoutes(app, { db, requireAuth, requireRole });
  return routes;
}

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    set(headers) { this.headers = headers; return this; },
    send(body) { this.body = body; return this; },
    end() { return this; },
  };
}

async function invoke(routes, key, {
  params = {}, query = {}, body = {}, clinicId = clinicA, role = 'admin',
} = {}) {
  const handlers = routes.get(key);
  assert.ok(handlers, `route not registered: ${key}`);
  const req = {
    params, query, body,
    user: { sub: userA, clinic_id: clinicId, role },
  };
  const res = response();
  let handlerError;
  for (const middleware of handlers.slice(0, -1)) {
    middleware(req, res, error => { handlerError = error; });
    if (res.statusCode === 403) return { req, res };
  }
  await handlers.at(-1)(req, res, error => { handlerError = error; });
  if (handlerError) throw handlerError;
  return { req, res };
}

test('valida campos do paciente e normaliza CPF sem criar tabela paralela', () => {
  assert.deepEqual(validatePatient({
    name: ' Ana ', cpf: '123.456.789-00', phone: ' 11999 ',
  }), {
    name: 'Ana', cpf: '12345678900', phone: '11999', email: null,
  });
  assert.throws(() => validatePatient({ name: 'Ana', cpf: '123' }), /11 dígitos/);
});

test('odontograma aceita FDI permanente e decíduo e recusa dente inválido', () => {
  const valid = {
    tipo_denticao: 'mista',
    dados_atual: {
      11: { vestibular: { condicao: 'carie' } },
      55: { oclusal_incisal: { condicao: 'selante' } },
    },
    dados_planejados: {},
  };
  assert.equal(validateOdontogram(valid), valid);
  assert.throws(() => validateOdontogram({
    ...valid, dados_atual: { 19: { vestibular: { condicao: 'carie' } } },
  }), /Número de dente/);
  assert.throws(() => validateOdontogram({
    ...valid,
    tipo_denticao: 'permanente',
    dados_atual: { 55: { vestibular: { condicao: 'carie' } } },
  }), /Número de dente/);
});

test('upload valida assinatura real, metadados, FDI e normaliza nome do arquivo', () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]);
  const result = validateExamUpload({
    body: png,
    headers: {
      'content-type': 'image/png',
      'x-file-name': 'imagem%20%C3%A1.png',
      'x-exam-date': '2026-03-15',
      'x-exam-type': 'periapical',
      'x-specialty': 'endodontia',
      'x-teeth': '["11","55"]',
      'x-patient-id': patientA,
    },
  });
  assert.equal(result.fileName, 'imagem á.png');
  assert.equal(result.patientId, patientA);
  assert.deepEqual(result.teeth, ['11', '55']);
  assert.equal(result.sha256.length, 64);
});

test('upload rejeita MIME falso, FDI inválido, nome vazio e data impossível', () => {
  const request = {
    body: Buffer.from('%PDF-1.7'),
    headers: {
      'content-type': 'image/png',
      'x-file-name': 'arquivo.png',
      'x-exam-date': '2026-02-30',
      'x-exam-type': 'periapical',
      'x-specialty': 'geral',
      'x-teeth': '["19"]',
    },
  };
  assert.throws(() => validateExamUpload(request), /conteúdo do arquivo/);
  request.body = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.throws(() => validateExamUpload(request), /data, tipo/);
  request.headers['x-exam-date'] = '2026-03-15';
  assert.throws(() => validateExamUpload(request), /lista de dentes/);
  request.headers['x-teeth'] = '[]';
  request.headers['x-file-name'] = '%';
  assert.throws(() => validateExamUpload(request), /Nome do arquivo/);
});

test('busca odontológica inclui clínica autenticada e filtra nome, telefone e CPF', async () => {
  const calls = [];
  const routes = createApp({
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [] };
    },
  });
  const { res } = await invoke(routes, 'GET /api/odontologia/pacientes', {
    query: { q: '11.999' },
    clinicId: clinicB,
  });
  assert.equal(res.statusCode, 200);
    assert.deepEqual(calls[0].params, [clinicB, '11.999', '%11.999%', '%11999%', '11999']);
  assert.match(calls[0].sql, /WHERE clinic_id = \$1/);
  assert.match(calls[0].sql, /areas @> ARRAY\['odontologia'\]::text\[\]/);
  assert.match(calls[0].sql, /regexp_replace\(COALESCE\(cpf/);
  assert.match(calls[0].sql, /regexp_replace\(COALESCE\(phone/);
});

test('prontuário odontológico não permite acesso cruzado entre clínicas', async () => {
  const calls = [];
  const routes = createApp({
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM patients')) return { rows: [] };
      return { rows: [] };
    },
  });
  const { res } = await invoke(
    routes,
    'GET /api/odontologia/pacientes/:id/odontograma',
    { params: { id: patientA }, clinicId: clinicB }
  );
  assert.equal(res.statusCode, 404);
  assert.deepEqual(calls[0].params, [patientA, clinicB]);
});

test('recepção pode buscar cadastro, mas não abre prontuário clínico', async () => {
  let queries = 0;
  const routes = createApp({
    async query() {
      queries += 1;
      return { rows: [] };
    },
  });
  const { res } = await invoke(
    routes,
    'GET /api/odontologia/pacientes/:id/odontograma',
    { params: { id: patientA }, role: 'reception' }
  );
  assert.equal(res.statusCode, 403);
  assert.equal(queries, 0);
});

test('exames de paciente não vazam entre clínicas', async () => {
  const calls = [];
  const routes = createApp({
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [] };
    },
  });
  const { res } = await invoke(
    routes,
    'GET /api/odontologia/pacientes/:id/exames',
    { params: { id: patientA }, clinicId: clinicB }
  );
  assert.equal(res.statusCode, 404);
  assert.deepEqual(calls.map(call => call.params), [
    [patientA, clinicB],
    [patientA, clinicB],
  ]);
  assert.ok(calls.every(call => /clinic_id/.test(call.sql)));
});

test('arquivo de exame de outra clínica permanece indisponível', async () => {
  const statements = [];
  const client = {
    async query(sql, params) {
      statements.push({ sql, params });
      return { rows: [] };
    },
    release() {},
  };
  const routes = createApp({
    pool: { async connect() { return client; } },
  });
  const { res } = await invoke(
    routes,
    'GET /api/odontologia/exames/:id/arquivo',
    { params: { id: examA }, clinicId: clinicB }
  );
  assert.equal(res.statusCode, 404);
  assert.deepEqual(statements[1].params, [examA, clinicB]);
  assert.equal(statements.at(-1).sql, 'ROLLBACK');
});

test('impressão do odontograma valida paciente e registra auditoria', async () => {
  const calls = [];
  const routes = createApp({
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [{ id: patientA }] };
    },
  });
  const { res } = await invoke(
    routes,
    'POST /api/odontologia/pacientes/:id/odontograma/imprimir',
    { params: { id: patientA } }
  );
  assert.equal(res.statusCode, 204);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].params, [patientA, clinicA]);
  assert.deepEqual(calls[1].params.slice(0, 5), [
    clinicA, userA, 'odontogram', patientA, 'print',
  ]);
});

test('salvar odontograma registra versão e auditoria na mesma transação clínica', async () => {
  const statements = [];
  const saved = {
    id: 'odontogram-id',
    tipo_denticao: 'permanente',
    dados_atual: { 11: { vestibular: { condicao: 'carie', material: '', observacao: '' } } },
    dados_planejados: {},
    version: 1,
  };
  const client = {
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('SELECT id FROM patients')) return { rows: [{ id: patientA }] };
      if (sql.includes('FROM odonto_odontogramas') && sql.includes('FOR UPDATE')) return { rows: [] };
      if (sql.includes('INSERT INTO odonto_odontogramas')) return { rows: [saved] };
      return { rows: [] };
    },
    release() {},
  };
  const routes = createApp({
    pool: { async connect() { return client; } },
  });
  const { res } = await invoke(routes, 'PUT /api/odontologia/pacientes/:id/odontograma', {
    params: { id: patientA },
    body: {
      tipo_denticao: 'permanente',
      dados_atual: saved.dados_atual,
      dados_planejados: {},
    },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.version, 1);
  assert.ok(statements.some(item => item.sql.includes('INSERT INTO odonto_odontograma_versions')));
  const audit = statements.find(item => item.sql.includes('INSERT INTO auditoria_odonto'));
  assert.deepEqual(audit.params.slice(0, 3), [clinicA, userA, patientA]);
  assert.equal(statements.at(-1).sql, 'COMMIT');
});


test('cadastro odontológico cria ou reutiliza paciente no cadastro único com escopo de clínica', async () => {
  let call;

  const routes = createApp({
    async query(sql, params) {
      call = { sql, params };
      return {
        rows: [{
          id: patientA,
          name: 'Ana',
          cpf: '12345678900',
          areas: ['hof', 'odontologia'],
        }],
      };
    },
  });

  const { res } = await invoke(routes, 'POST /api/odontologia/pacientes', {
    body: { name: 'Ana', cpf: '123.456.789-00', clinic_id: clinicB },
    clinicId: clinicA,
  });

  assert.equal(res.statusCode, 201);
  assert.match(call.sql, /INSERT INTO patients/);
  assert.match(call.sql, /ON CONFLICT/i);
  assert.match(call.sql, /DO UPDATE SET\s+areas\s*=/i);
  assert.match(call.sql, /RETURNING id, clinic_id, name, phone, email, cpf, areas, created_at/i);
  assert.doesNotMatch(call.sql, /INSERT INTO odonto_/);
  assert.deepEqual(call.params, [
    clinicA,
    'Ana',
    null,
    null,
    '12345678900',
    ['odontologia'],
  ]);
});
