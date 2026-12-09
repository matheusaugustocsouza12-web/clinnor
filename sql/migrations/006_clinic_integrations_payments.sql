BEGIN;

CREATE TABLE IF NOT EXISTS clinic_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'instagram')),
  external_account_id TEXT NOT NULL CHECK (length(btrim(external_account_id)) BETWEEN 1 AND 120),
  phone_number_id TEXT,
  access_token_ciphertext TEXT NOT NULL,
  access_token_nonce TEXT NOT NULL,
  access_token_tag TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT clinic_integrations_clinic_channel_key UNIQUE (clinic_id, channel),
  CONSTRAINT clinic_integrations_clinic_user_fkey
    FOREIGN KEY (clinic_id, created_by)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT clinic_integrations_whatsapp_phone_check
    CHECK (channel <> 'whatsapp' OR (phone_number_id IS NOT NULL AND length(btrim(phone_number_id)) BETWEEN 1 AND 120)),
  CONSTRAINT clinic_integrations_instagram_phone_check
    CHECK (channel <> 'instagram' OR phone_number_id IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS clinic_integrations_channel_account_unique
  ON clinic_integrations (channel, external_account_id);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_integrations_whatsapp_phone_unique
  ON clinic_integrations (phone_number_id)
  WHERE channel = 'whatsapp';

ALTER TABLE charges
  ADD CONSTRAINT charges_clinic_id_id_key UNIQUE (clinic_id, id);

ALTER TABLE charges ADD COLUMN patient_id UUID;
ALTER TABLE charges
  ADD CONSTRAINT charges_patient_clinic_fkey
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, id);

ALTER TABLE charges
  DROP CONSTRAINT IF EXISTS charges_status_check,
  ADD CONSTRAINT charges_status_check
    CHECK (status IN ('pending', 'partially_paid', 'paid', 'overdue', 'refunded'));

CREATE TABLE IF NOT EXISTS charge_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  charge_id UUID NOT NULL,
  received_by UUID NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('PIX', 'Boleto', 'Cartão', 'Dinheiro', 'Transferência', 'Outro')),
  reference TEXT CHECK (reference IS NULL OR length(reference) <= 240),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'reversed')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reversed_at TIMESTAMPTZ,
  reversed_by UUID,
  CONSTRAINT charge_payments_charge_clinic_fkey
    FOREIGN KEY (clinic_id, charge_id) REFERENCES charges (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT charge_payments_user_clinic_fkey
    FOREIGN KEY (clinic_id, received_by) REFERENCES users (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT charge_payments_reversal_user_clinic_fkey
    FOREIGN KEY (clinic_id, reversed_by) REFERENCES users (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT charge_payments_reversal_state_check
    CHECK ((status = 'confirmed' AND reversed_at IS NULL AND reversed_by IS NULL)
        OR (status = 'reversed' AND reversed_at IS NOT NULL AND reversed_by IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS charge_payments_clinic_received_idx
  ON charge_payments (clinic_id, received_at DESC)
  WHERE status = 'confirmed';
CREATE INDEX IF NOT EXISTS charge_payments_charge_idx
  ON charge_payments (clinic_id, charge_id, received_at DESC);

CREATE TABLE IF NOT EXISTS clinic_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID,
  action TEXT NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 80),
  entity_type TEXT NOT NULL CHECK (length(btrim(entity_type)) BETWEEN 1 AND 80),
  entity_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT clinic_audit_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id) REFERENCES users (clinic_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS clinic_audit_log_clinic_created_idx
  ON clinic_audit_log (clinic_id, created_at DESC);

COMMIT;
