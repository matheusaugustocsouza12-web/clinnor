BEGIN;

CREATE TABLE IF NOT EXISTS odonto_exames (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id UUID,
  uploaded_by UUID NOT NULL,
  file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 180),
  mime_type TEXT NOT NULL CHECK (mime_type IN (
    'image/jpeg', 'image/png', 'application/pdf', 'application/dicom'
  )),
  file_size BIGINT NOT NULL CHECK (file_size BETWEEN 1 AND 20971520),
  sha256 CHAR(64) NOT NULL,
  file_data BYTEA NOT NULL,
  exam_type TEXT NOT NULL CHECK (exam_type IN (
    'periapical', 'bitewing', 'panoramica', 'telerradiografia',
    'tomografia', 'foto_intraoral', 'foto_extraoral', 'laudo_pdf', 'outro'
  )),
  specialty TEXT NOT NULL CHECK (specialty IN (
    'geral', 'endodontia', 'implante', 'ortodontia'
  )),
  exam_date DATE NOT NULL,
  teeth JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(teeth) = 'array'),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),
  status TEXT NOT NULL CHECK (status IN ('vinculado', 'triagem', 'descartado')),
  discard_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT odonto_exames_clinic_id_key UNIQUE (clinic_id, id),
  CONSTRAINT odonto_exames_user_clinic_fkey
    FOREIGN KEY (clinic_id, uploaded_by)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT odonto_exames_patient_clinic_fkey
    FOREIGN KEY (clinic_id, patient_id)
    REFERENCES patients (clinic_id, id) ON DELETE RESTRICT,
  UNIQUE (clinic_id, sha256),
  CHECK (
    (status = 'descartado' AND length(btrim(discard_reason)) BETWEEN 1 AND 500)
    OR (status <> 'descartado' AND discard_reason IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS odonto_exames_auditoria (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL,
  user_id UUID NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'upload', 'view', 'download', 'link_patient', 'discard'
  )),
  details JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(details) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT odonto_exames_audit_exam_clinic_fkey
    FOREIGN KEY (clinic_id, exam_id)
    REFERENCES odonto_exames (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT odonto_exames_audit_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS odonto_exames_inbox_idx
  ON odonto_exames (clinic_id, status, exam_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS odonto_exames_patient_idx
  ON odonto_exames (clinic_id, patient_id, exam_date DESC)
  WHERE patient_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS odonto_exames_audit_history_idx
  ON odonto_exames_auditoria (clinic_id, exam_id, created_at DESC);

COMMIT;
