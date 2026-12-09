BEGIN;

ALTER TABLE marketing_templates
  DROP CONSTRAINT IF EXISTS marketing_templates_formato_check,
  DROP CONSTRAINT IF EXISTS marketing_templates_tema_check,
  ADD COLUMN IF NOT EXISTS catalog_id TEXT,
  ADD COLUMN IF NOT EXISTS layout JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS data_liberacao DATE NOT NULL
    DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date;

UPDATE marketing_templates
SET formato = CASE
      WHEN formato IN ('Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel') THEN formato
      WHEN formato = 'Story' THEN 'Story 9:16'
      WHEN formato = 'Carrossel' THEN 'Carrossel'
      ELSE 'Feed 1:1'
    END,
    tema = CASE
      WHEN tema IN (
        'Educativo', 'Autoridade', 'Dicas', 'Pós-procedimento',
        'Datas comemorativas', 'Depoimento', 'Bastidores', 'Reativação de pacientes'
      ) THEN tema
      WHEN tema = 'Pós-procedimento' THEN tema
      WHEN tema = 'Reativação de pacientes' THEN tema
      WHEN tema = 'Bastidores' THEN tema
      WHEN tema = 'Promoção de data comemorativa' THEN 'Datas comemorativas'
      WHEN tema = 'Prova social' THEN 'Depoimento'
      ELSE 'Educativo'
    END,
    ativo = CASE WHEN catalog_id IS NULL THEN false ELSE ativo END;

ALTER TABLE marketing_templates
  ADD CONSTRAINT marketing_templates_formato_check
    CHECK (formato IN ('Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel')),
  ADD CONSTRAINT marketing_templates_tema_check
    CHECK (tema IN (
      'Educativo', 'Autoridade', 'Dicas', 'Pós-procedimento',
      'Datas comemorativas', 'Depoimento', 'Bastidores', 'Reativação de pacientes'
    ));

UPDATE marketing_templates
SET conteudo = conteudo || jsonb_build_object(
  'subtitulo', COALESCE(conteudo->>'subtitulo', ''),
  'cor_acento', COALESCE(conteudo->>'cor_acento', '#2563EB'),
  'fonte', COALESCE(conteudo->>'fonte', 'Manrope'),
  'tamanho_fonte', COALESCE(conteudo->>'tamanho_fonte', '36'),
  'imagem_fundo', COALESCE(conteudo->>'imagem_fundo', '')
);

CREATE UNIQUE INDEX IF NOT EXISTS marketing_templates_catalog_id_unique
  ON marketing_templates (catalog_id);

COMMIT;
