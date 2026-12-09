BEGIN;

ALTER TABLE clinics
  ADD COLUMN IF NOT EXISTS subscription_plan TEXT NOT NULL DEFAULT 'master';

UPDATE clinics
SET subscription_plan = 'master'
WHERE subscription_plan IS NULL;

ALTER TABLE clinics
  ALTER COLUMN subscription_plan SET DEFAULT 'master',
  ALTER COLUMN subscription_plan SET NOT NULL;

ALTER TABLE clinics
  DROP CONSTRAINT IF EXISTS clinics_subscription_plan_check;

ALTER TABLE clinics
  ADD CONSTRAINT clinics_subscription_plan_check
  CHECK (subscription_plan IN ('basic', 'intermediate', 'master'));

CREATE TABLE IF NOT EXISTS clinic_plan_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  previous_plan TEXT NOT NULL CHECK (previous_plan IN ('basic', 'intermediate', 'master')),
  new_plan TEXT NOT NULL CHECK (new_plan IN ('basic', 'intermediate', 'master')),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS clinic_plan_changes_clinic_changed_idx
  ON clinic_plan_changes (clinic_id, changed_at DESC);

COMMIT;
