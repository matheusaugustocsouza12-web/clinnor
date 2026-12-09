BEGIN;

ALTER TABLE clinic_settings
  ADD COLUMN IF NOT EXISTS ana_clinic_instructions TEXT NOT NULL DEFAULT '';

COMMIT;
