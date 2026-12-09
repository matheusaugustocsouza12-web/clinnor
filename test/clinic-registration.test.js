const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RegistrationError,
  registerClinic,
  validateRegistration,
} = require('../src/clinic-registration');

function validInput(overrides = {}) {
  return {
    clinic_name: 'Clínica Exemplo',
    name: 'Ana Responsável',
    email: '  ANA@EXEMPLO.COM ',
    password: 'senha-segura-123',
    ...overrides,
  };
}

test('normalizes clinic account data and enforces a strong-enough password length', () => {
  assert.deepEqual(validateRegistration(validInput()), {
    clinicName: 'Clínica Exemplo',
    name: 'Ana Responsável',
    email: 'ana@exemplo.com',
    password: 'senha-segura-123',
  });
  assert.throws(
    () => validateRegistration(validInput({ password: 'curta' })),
    RegistrationError
  );
  assert.throws(
    () => validateRegistration(validInput({ email: 'email inválido' })),
    RegistrationError
  );
});

test('creates a clinic, its first admin, and settings atomically on the Basic plan', async () => {
  const statements = [];
  let released = false;
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('INSERT INTO clinics')) {
        return { rows: [{ id: 'clinic-uuid', name: params[0], subscription_plan: 'basic' }] };
      }
      if (sql.includes('INSERT INTO users')) {
        return { rows: [{
          id: 'admin-uuid',
          name: params[0],
          email: params[1],
          role: 'admin',
          clinic_id: params[3],
        }] };
      }
      return { rows: [] };
    },
    release() { released = true; },
  };
  const db = { pool: { connect: async () => client } };

  const result = await registerClinic(db, validInput());

  assert.equal(result.clinic.id, 'clinic-uuid');
  assert.equal(result.clinic.subscription_plan, 'basic');
  assert.equal(result.user.clinic_id, result.clinic.id);
  assert.equal(result.user.email, 'ana@exemplo.com');
  assert.deepEqual(statements.map(item => item.sql), [
    'BEGIN',
    statements[1].sql,
    statements[2].sql,
    statements[3].sql,
    'COMMIT',
  ]);
  assert.match(statements[2].params[2], /^\$2[aby]\$/);
  assert.equal(statements[1].params[1].startsWith('clinica-exemplo-'), true);
  assert.equal(released, true);
});

test('rolls back and releases the connection when account creation fails', async () => {
  const statements = [];
  let released = false;
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('INSERT INTO users')) {
        const error = new Error('duplicate email');
        error.code = '23505';
        error.constraint = 'users_email_key';
        throw error;
      }
      if (sql.includes('INSERT INTO clinics')) {
        return { rows: [{ id: 'clinic-uuid', name: 'Clínica Exemplo', subscription_plan: 'basic' }] };
      }
      return { rows: [] };
    },
    release() { released = true; },
  };
  const db = { pool: { connect: async () => client } };

  await assert.rejects(registerClinic(db, validInput()), { code: '23505' });
  assert.equal(statements.includes('ROLLBACK'), true);
  assert.equal(statements.includes('COMMIT'), false);
  assert.equal(released, true);
});
