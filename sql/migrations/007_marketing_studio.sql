BEGIN;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin', 'professional', 'reception', 'platform_admin'));

CREATE TABLE IF NOT EXISTS cat_lotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_key TEXT NOT NULL UNIQUE,
  release_date DATE NOT NULL,
  publish_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('draft', 'scheduled', 'published', 'failed', 'archived')),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cat_familias (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_key TEXT NOT NULL UNIQUE,
  titulo TEXT NOT NULL,
  especialidade TEXT NOT NULL CHECK (especialidade IN ('HOF', 'Odontologia')),
  procedimento TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cat_modelos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_key TEXT NOT NULL UNIQUE,
  family_id UUID NOT NULL REFERENCES cat_familias(id) ON DELETE CASCADE,
  template_id UUID NOT NULL UNIQUE REFERENCES marketing_templates(id) ON DELETE RESTRICT,
  lot_id UUID REFERENCES cat_lotes(id) ON DELETE SET NULL,
  especialidade TEXT NOT NULL CHECK (especialidade IN ('HOF', 'Odontologia')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'scheduled', 'published', 'archived')),
  reviewed BOOLEAN NOT NULL DEFAULT false,
  release_date DATE NOT NULL,
  expiration_date DATE,
  formato TEXT NOT NULL CHECK (formato IN (
    'Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel'
  )),
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  origin TEXT NOT NULL DEFAULT 'manual'
    CHECK (origin IN ('manual', 'combinatorial', 'seed')),
  validation JSONB NOT NULL DEFAULT '{}'::jsonb,
  image_license JSONB NOT NULL DEFAULT '[]'::jsonb,
  usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
  download_count INTEGER NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expiration_date IS NULL OR expiration_date >= release_date)
);

CREATE TABLE IF NOT EXISTS cat_variacoes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_key TEXT NOT NULL UNIQUE,
  model_id UUID NOT NULL REFERENCES cat_modelos(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  formato TEXT NOT NULL CHECK (formato IN (
    'Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel'
  )),
  paleta JSONB NOT NULL,
  layout JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'approved'
    CHECK (status IN ('draft', 'approved', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cat_adesivos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_key TEXT NOT NULL UNIQUE,
  especialidade TEXT NOT NULL CHECK (especialidade IN ('HOF', 'Odontologia')),
  procedimento TEXT NOT NULL DEFAULT 'Geral',
  categoria TEXT NOT NULL CHECK (categoria IN (
    'Frases', 'Enquetes/perguntas', 'Contagem regressiva',
    'Setas e destaques', 'Selos', 'Datas'
  )),
  texto TEXT NOT NULL,
  svg TEXT NOT NULL,
  release_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'published'
    CHECK (status IN ('draft', 'approved', 'published', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cat_auditoria (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cat_job_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
  published_lots INTEGER NOT NULL DEFAULT 0 CHECK (published_lots >= 0),
  published_models INTEGER NOT NULL DEFAULT 0 CHECK (published_models >= 0),
  error TEXT
);

CREATE TABLE IF NOT EXISTS sm_designs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 180),
  specialty TEXT NOT NULL CHECK (specialty IN ('HOF', 'Odontologia')),
  procedure TEXT NOT NULL DEFAULT 'Geral',
  format TEXT NOT NULL CHECK (format IN (
    'Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel'
  )),
  pages JSONB NOT NULL CHECK (jsonb_typeof(pages) = 'array'),
  model_id UUID REFERENCES cat_modelos(id) ON DELETE SET NULL,
  source_version INTEGER,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'ready', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, id),
  CONSTRAINT sm_designs_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id) REFERENCES users(clinic_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sm_design_versoes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  design_id UUID NOT NULL,
  user_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sm_design_versions_design_clinic_fkey
    FOREIGN KEY (clinic_id, design_id) REFERENCES sm_designs(clinic_id, id) ON DELETE CASCADE,
  CONSTRAINT sm_design_versions_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id) REFERENCES users(clinic_id, id) ON DELETE CASCADE,
  UNIQUE (clinic_id, design_id, version)
);

CREATE TABLE IF NOT EXISTS sm_brandkit (
  clinic_id UUID PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
  colors JSONB NOT NULL DEFAULT '["#2563EB", "#172554", "#FFFFFF"]'::jsonb,
  fonts JSONB NOT NULL DEFAULT '["Manrope", "Arial"]'::jsonb,
  logo_data TEXT NOT NULL DEFAULT '',
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sm_brandkit_user_clinic_fkey
    FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS sm_favoritos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  model_id UUID REFERENCES cat_modelos(id) ON DELETE CASCADE,
  sticker_id UUID REFERENCES cat_adesivos(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((model_id IS NOT NULL) <> (sticker_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS sm_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  filename TEXT NOT NULL CHECK (length(filename) <= 180),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  data_url TEXT NOT NULL CHECK (length(data_url) <= 5000000),
  width INTEGER,
  height INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sm_uploads_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id) REFERENCES users(clinic_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sm_exportacoes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  design_id UUID,
  export_type TEXT NOT NULL CHECK (export_type IN ('png', 'jpg', 'pdf', 'zip', 'sticker')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sm_exports_design_clinic_fkey
    FOREIGN KEY (design_id) REFERENCES sm_designs(id) ON DELETE SET NULL,
  CONSTRAINT sm_exports_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id) REFERENCES users(clinic_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS cat_modelos_release_idx
  ON cat_modelos (status, release_date, especialidade) INCLUDE (family_id);
CREATE INDEX IF NOT EXISTS cat_variacoes_model_idx
  ON cat_variacoes (model_id, status, formato);
CREATE INDEX IF NOT EXISTS cat_adesivos_release_idx
  ON cat_adesivos (status, release_date, especialidade, categoria);
CREATE UNIQUE INDEX IF NOT EXISTS sm_favoritos_model_unique
  ON sm_favoritos (clinic_id, model_id) WHERE model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS sm_favoritos_sticker_unique
  ON sm_favoritos (clinic_id, sticker_id) WHERE sticker_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS sm_designs_clinic_updated_idx
  ON sm_designs (clinic_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS sm_uploads_clinic_created_idx
  ON sm_uploads (clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sm_exports_clinic_created_idx
  ON sm_exportacoes (clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cat_auditoria_created_idx
  ON cat_auditoria (created_at DESC);
CREATE INDEX IF NOT EXISTS cat_job_logs_run_idx
  ON cat_job_logs (run_at DESC);

COMMIT;
