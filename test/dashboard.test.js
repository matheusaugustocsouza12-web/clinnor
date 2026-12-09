const test = require('node:test');
const assert = require('node:assert/strict');
const { localDateString, registerDashboardRoutes, validDateOnly } = require('../src/dashboard');

const clinicA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const clinicB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function createRoute(db) {
  let handler;
  const app = {
    get(path, ...handlers) {
      assert.equal(path, '/api/dashboard');
      handler = handlers.at(-1);
    },
  };
  registerDashboardRoutes(app, { db, requireAuth: (_req, _res, next) => next() });
  return handler;
}

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('date validation accepts real calendar dates only', () => {
  assert.equal(validDateOnly('2024-02-29'), true);
  assert.equal(validDateOnly('2025-02-29'), false);
  assert.equal(validDateOnly('2025-13-01'), false);
  assert.equal(validDateOnly('2025-2-01'), false);
});

test('dashboard date follows the São Paulo calendar day', () => {
  assert.equal(localDateString(new Date('2025-01-01T02:00:00.000Z')), '2024-12-31');
});

test('dashboard rejects invalid date before querying the database', async () => {
  let queryCount = 0;
  const handler = createRoute({ async query() { queryCount += 1; } });
  const res = response();
  await handler({ query: { date: '2025-02-30' }, user: { clinic_id: clinicA } }, res, assert.fail);
  assert.equal(res.statusCode, 400);
  assert.equal(queryCount, 0);
});

test('dashboard metrics use the authenticated clinic and confirmed payment records', async () => {
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM appointments')) {
        return { rows: [{ total: 3, completed: 1, cancelled: 1, scheduled: 1 }] };
      }
      if (sql.includes('FROM charge_payments p')) {
        return { rows: [{ received_month: '1200.00', received_year: '1200.00' }] };
      }
      if (sql.includes('FROM expenses')) return { rows: [{ total: '200.00' }] };
      if (sql.includes('FROM patients')) return { rows: [{ total: 8, created_month: 2 }] };
      if (sql.includes('FROM inventory_products')) return { rows: [{ products: 5, low_stock: 1 }] };
      if (sql.includes('FROM charges c')) return { rows: [{ pending: '300.00', overdue: '100.00' }] };
      throw new Error('Unexpected dashboard query');
    },
  };
  const handler = createRoute(db);
  const res = response();
  await handler({ query: { date: '2025-06-15' }, user: { clinic_id: clinicA } }, res, assert.fail);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.finance.received_month, 1200);
  assert.equal(res.body.finance.expenses_month, 200);
  assert.equal(res.body.finance.net_month, 1000);
  assert.equal(res.body.finance.pending, 300);
  assert.equal(res.body.appointments.today.total, 3);
  assert.ok(calls.every(call => call.params[0] === clinicA));
  assert.ok(calls.every(call => !call.params.includes(clinicB)));
  assert.match(calls.find(call => call.sql.includes('FROM charge_payments p')).sql, /p\.status = 'confirmed'/);
});
