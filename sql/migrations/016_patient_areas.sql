BEGIN;

ALTER TABLE patients
  ADD COLUMN IF NOT EXISTS areas TEXT[] NOT NULL
  DEFAULT ARRAY['hof']::text[];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'patients_areas_check'
      AND conrelid = 'patients'::regclass
  ) THEN
    ALTER TABLE patients
      ADD CONSTRAINT patients_areas_check
      CHECK (
        areas <@ ARRAY['hof', 'odontologia']::text[]
        AND cardinality(areas) BETWEEN 1 AND 2
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS patients_clinic_areas_idx
  ON patients USING GIN (areas);

COMMIT;
