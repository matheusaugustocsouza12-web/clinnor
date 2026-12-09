BEGIN;

ALTER TABLE clinic_settings
  ADD COLUMN IF NOT EXISTS ana_knowledge JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS ana_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('image', 'audio')),
  filename TEXT NOT NULL CHECK (length(filename) BETWEEN 1 AND 180),
  mime_type TEXT NOT NULL CHECK (mime_type IN (
    'image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/ogg', 'audio/mp4'
  )),
  caption TEXT NOT NULL DEFAULT '',
  data BYTEA NOT NULL,
  patient_authorized BOOLEAN NOT NULL DEFAULT false,
  before_after BOOLEAN NOT NULL DEFAULT false CHECK (before_after = false),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ana_media_user_clinic_fkey
    FOREIGN KEY (clinic_id, uploaded_by) REFERENCES users(clinic_id, id) ON DELETE CASCADE,
  CONSTRAINT ana_media_type_mime_check CHECK (
    (media_type = 'image' AND mime_type LIKE 'image/%') OR
    (media_type = 'audio' AND mime_type LIKE 'audio/%')
  )
);

CREATE INDEX IF NOT EXISTS ana_media_clinic_active_type_idx
  ON ana_media (clinic_id, media_type, active, patient_authorized, created_at DESC);

COMMIT;
