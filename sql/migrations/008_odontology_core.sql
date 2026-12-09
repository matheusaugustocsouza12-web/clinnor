BEGIN;

ALTER TABLE patients ADD COLUMN IF NOT EXISTS cpf TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS patients_clinic_cpf_unique_idx
  ON patients (clinic_id, regexp_replace(cpf, '[^0-9]', '', 'g'))
  WHERE cpf IS NOT NULL AND regexp_replace(cpf, '[^0-9]', '', 'g') <> '';

CREATE TABLE IF NOT EXISTS odonto_odontogramas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL,
  tipo_denticao TEXT NOT NULL DEFAULT 'permanente'
    CHECK (tipo_denticao IN ('permanente', 'decidua', 'mista')),
  dados_atual JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(dados_atual) = 'object'),
  dados_planejados JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(dados_planejados) = 'object'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, id),
  UNIQUE (clinic_id, patient_id),
  CONSTRAINT odonto_odontogramas_patient_clinic_fkey
    FOREIGN KEY (clinic_id, patient_id)
    REFERENCES patients (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT odonto_odontogramas_user_clinic_fkey
    FOREIGN KEY (clinic_id, updated_by)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS odonto_odontograma_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  odontograma_id UUID NOT NULL,
  patient_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT odonto_odontograma_versions_record_clinic_fkey
    FOREIGN KEY (clinic_id, odontograma_id)
    REFERENCES odonto_odontogramas (clinic_id, id) ON DELETE CASCADE,
  CONSTRAINT odonto_odontograma_versions_patient_clinic_fkey
    FOREIGN KEY (clinic_id, patient_id)
    REFERENCES patients (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT odonto_odontograma_versions_user_clinic_fkey
    FOREIGN KEY (clinic_id, created_by)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT,
  UNIQUE (clinic_id, odontograma_id, version)
);

CREATE INDEX IF NOT EXISTS odonto_odontogramas_patient_updated_idx
  ON odonto_odontogramas (clinic_id, patient_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS odonto_odontograma_versions_history_idx
  ON odonto_odontograma_versions (clinic_id, patient_id, version DESC);

CREATE TABLE IF NOT EXISTS auditoria_odonto (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  entidade TEXT NOT NULL,
  entidade_id TEXT NOT NULL,
  acao TEXT NOT NULL,
  detalhes JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(detalhes) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT auditoria_odonto_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS auditoria_odonto_patient_history_idx
  ON auditoria_odonto (clinic_id, entidade, entidade_id, created_at DESC);

COMMIT;
