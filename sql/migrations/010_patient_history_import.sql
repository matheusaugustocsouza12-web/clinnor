BEGIN;

CREATE TABLE IF NOT EXISTS patient_history_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  source_system TEXT NOT NULL CHECK (length(btrim(source_system)) BETWEEN 1 AND 100),
  source_file TEXT NOT NULL CHECK (length(btrim(source_file)) BETWEEN 1 AND 180),
  imported_by UUID NOT NULL,
  total_records INTEGER NOT NULL CHECK (total_records BETWEEN 1 AND 100),
  imported_records INTEGER NOT NULL DEFAULT 0 CHECK (imported_records >= 0),
  duplicate_records INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_records >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT patient_history_batches_clinic_id_key UNIQUE (clinic_id, id),
  CONSTRAINT patient_history_batches_user_clinic_fkey
    FOREIGN KEY (clinic_id, imported_by)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS patient_history_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL,
  import_batch_id UUID NOT NULL,
  source_system TEXT NOT NULL CHECK (length(btrim(source_system)) BETWEEN 1 AND 100),
  category TEXT NOT NULL CHECK (category IN (
    'appointment', 'clinical', 'exam', 'message', 'billing', 'document', 'other'
  )),
  source_key TEXT NOT NULL CHECK (length(source_key) BETWEEN 1 AND 200),
  occurred_at TIMESTAMPTZ,
  title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 2000),
  source_file TEXT NOT NULL CHECK (length(btrim(source_file)) BETWEEN 1 AND 180),
  source_row INTEGER NOT NULL CHECK (source_row > 0),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  imported_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT patient_history_records_patient_clinic_fkey
    FOREIGN KEY (clinic_id, patient_id)
    REFERENCES patients (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT patient_history_records_batch_clinic_fkey
    FOREIGN KEY (clinic_id, import_batch_id)
    REFERENCES patient_history_import_batches (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT patient_history_records_user_clinic_fkey
    FOREIGN KEY (clinic_id, imported_by)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT patient_history_records_source_key
    UNIQUE (clinic_id, source_system, category, source_key)
);

CREATE INDEX IF NOT EXISTS patient_history_records_timeline_idx
  ON patient_history_records (clinic_id, patient_id, occurred_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS patient_history_records_batch_idx
  ON patient_history_records (clinic_id, import_batch_id);

COMMIT;
