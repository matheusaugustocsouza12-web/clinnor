const test = require('node:test');
const assert = require('node:assert/strict');
const {
  FEATURE_MINIMUM_PLAN,
  PLAN_CATALOG,
  createPlanFeatureGate,
  getPlan,
  listPlans,
} = require('../src/plans');

test('exposes the three named plans with increasing feature access', () => {
  assert.deepEqual(listPlans().map(plan => plan.name), ['Básico', 'Intermediário', 'Master']);
  assert.deepEqual(listPlans().map(plan => plan.price), [197, 297, 397]);
  assert.equal(FEATURE_MINIMUM_PLAN.odontology, 'intermediate');
  for (const [feature, enabled] of Object.entries(PLAN_CATALOG.basic.features)) {
    if (enabled) {
      assert.equal(PLAN_CATALOG.intermediate.features[feature], true);
      assert.equal(PLAN_CATALOG.master.features[feature], true);
    }
  }
  for (const [feature, enabled] of Object.entries(PLAN_CATALOG.intermediate.features)) {
    if (enabled) assert.equal(PLAN_CATALOG.master.features[feature], true);
  }
});

test('keeps the correct features in each plan, including Odontologia in Intermediário and Master', () => {
  assert.equal(PLAN_CATALOG.basic.features.whatsapp, false);
  assert.equal(PLAN_CATALOG.intermediate.features.whatsapp, true);
  assert.equal(PLAN_CATALOG.basic.features.marketing, false);
  assert.equal(PLAN_CATALOG.intermediate.features.marketing, true);
  assert.equal(PLAN_CATALOG.intermediate.features.odontology, true);
  assert.equal(PLAN_CATALOG.master.features.odontology, true);
  assert.equal(PLAN_CATALOG.master.unlimited, true);
});

test('rejects unknown plan identifiers instead of falling back silently', () => {
  assert.throws(() => getPlan('enterprise'), /Plano de clínica desconhecido/);
});

test('blocks a feature missing from the clinic plan with an upgrade response', async () => {
  const gate = createPlanFeatureGate({
    db: { query: async () => ({ rows: [{ subscription_plan: 'basic' }] }) },
    requireAuth: () => { throw new Error('Already authenticated request should not re-authenticate'); },
  })('whatsapp');
  const req = { user: { clinic_id: 'clinic-1' } };
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let nextCalled = false;

  await gate(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'PLAN_FEATURE_REQUIRED');
  assert.equal(res.body.required_plan, 'intermediate');
});

test('allows an enabled feature for an active Master clinic', async () => {
  const gate = createPlanFeatureGate({
    db: { query: async () => ({ rows: [{ subscription_plan: 'master' }] }) },
    requireAuth: () => { throw new Error('Already authenticated request should not re-authenticate'); },
  })('odontology');
  const req = { user: { clinic_id: 'clinic-1' } };
  const res = {};
  let nextCalled = false;

  await gate(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.clinicPlan.slug, 'master');
});
