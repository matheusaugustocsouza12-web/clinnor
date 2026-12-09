BEGIN;

ALTER TABLE clinic_settings
  ADD COLUMN IF NOT EXISTS professional_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS professional_registration TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS specialty TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS whatsapp TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS instagram TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS logo_url TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS marketing_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  especialidade TEXT NOT NULL CHECK (especialidade IN ('HOF', 'Odontologia')),
  formato TEXT NOT NULL CHECK (formato IN (
    'Post feed', 'Carrossel', 'Story', 'Reels/roteiro', 'Legenda',
    'Mensagem de WhatsApp', 'E-mail'
  )),
  tema TEXT NOT NULL CHECK (tema IN (
    'Educativo', 'Autoridade', 'Prova social', 'Promoção de data comemorativa',
    'Bastidores', 'Pós-procedimento', 'Reativação de pacientes'
  )),
  titulo TEXT NOT NULL,
  conteudo JSONB NOT NULL,
  variaveis JSONB NOT NULL DEFAULT '[]'::jsonb,
  origem TEXT NOT NULL CHECK (origem IN ('seed', 'ia')),
  gerado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  ativo BOOLEAN NOT NULL DEFAULT true,
  uso_count INTEGER NOT NULL DEFAULT 0 CHECK (uso_count >= 0),
  CONSTRAINT marketing_templates_content_object CHECK (jsonb_typeof(conteudo) = 'object')
);

CREATE INDEX IF NOT EXISTS marketing_templates_library_idx
  ON marketing_templates (ativo, gerado_em DESC);
CREATE INDEX IF NOT EXISTS marketing_templates_filters_idx
  ON marketing_templates (especialidade, formato, tema, gerado_em DESC)
  WHERE ativo;

CREATE TABLE IF NOT EXISTS marketing_templates_usuario (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  template_id_origem UUID REFERENCES marketing_templates(id) ON DELETE SET NULL,
  titulo TEXT NOT NULL,
  conteudo_editado JSONB NOT NULL,
  favorito BOOLEAN NOT NULL DEFAULT false,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT marketing_user_templates_content_object
    CHECK (jsonb_typeof(conteudo_editado) = 'object'),
  CONSTRAINT marketing_user_templates_clinic_user_fkey
    FOREIGN KEY (clinic_id, user_id) REFERENCES users(clinic_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS marketing_user_templates_clinic_idx
  ON marketing_templates_usuario (clinic_id, atualizado_em DESC);
CREATE INDEX IF NOT EXISTS marketing_user_templates_favorites_idx
  ON marketing_templates_usuario (clinic_id, favorito)
  WHERE favorito;

CREATE TABLE IF NOT EXISTS marketing_templates_jobs_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  executado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  run_date DATE NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
  especialidade TEXT NOT NULL CHECK (especialidade IN ('HOF', 'Odontologia')),
  qtd_gerada INTEGER NOT NULL DEFAULT 0 CHECK (qtd_gerada >= 0),
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
  erro TEXT,
  source TEXT NOT NULL DEFAULT 'scheduler' CHECK (source IN ('scheduler', 'manual')),
  triggered_by UUID REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT marketing_templates_job_daily_unique UNIQUE (run_date, especialidade, source)
);

CREATE INDEX IF NOT EXISTS marketing_templates_jobs_recent_idx
  ON marketing_templates_jobs_log (executado_em DESC);

COMMIT;
