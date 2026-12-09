BEGIN;

CREATE TABLE IF NOT EXISTS clinic_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  number TEXT NOT NULL,
  patient_name TEXT NOT NULL CHECK (length(btrim(patient_name)) BETWEEN 1 AND 160),
  patient_cpf TEXT CHECK (patient_cpf IS NULL OR length(patient_cpf) <= 20),
  patient_phone TEXT CHECK (patient_phone IS NULL OR length(patient_phone) <= 40),
  patient_email TEXT CHECK (patient_email IS NULL OR length(patient_email) <= 254),
  procedure TEXT NOT NULL CHECK (length(btrim(procedure)) BETWEEN 1 AND 160),
  quantity NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  valid_until DATE NOT NULL,
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT clinic_quotes_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT clinic_quotes_clinic_id_id_key UNIQUE (clinic_id, id),
  CONSTRAINT clinic_quotes_clinic_number_key UNIQUE (clinic_id, number)
);

CREATE INDEX IF NOT EXISTS clinic_quotes_clinic_created_idx
  ON clinic_quotes (clinic_id, created_at DESC, id);

COMMIT;
