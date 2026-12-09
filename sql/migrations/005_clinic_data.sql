BEGIN;

CREATE TABLE IF NOT EXISTS patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  phone TEXT,
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT patients_clinic_id_id_key UNIQUE (clinic_id, id)
);

CREATE TABLE IF NOT EXISTS inventory_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  unit TEXT NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 40),
  quantity NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  minimum_quantity NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (minimum_quantity >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_products_clinic_id_id_key UNIQUE (clinic_id, id)
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  user_id UUID NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('in', 'out')),
  quantity NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_movements_product_clinic_fkey
    FOREIGN KEY (clinic_id, product_id)
    REFERENCES inventory_products (clinic_id, id) ON DELETE RESTRICT,
  CONSTRAINT inventory_movements_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  description TEXT NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 240),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  category TEXT,
  occurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT expenses_user_clinic_fkey
    FOREIGN KEY (clinic_id, user_id)
    REFERENCES users (clinic_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS patients_clinic_created_idx
  ON patients (clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS inventory_products_clinic_active_idx
  ON inventory_products (clinic_id, active, name);
CREATE INDEX IF NOT EXISTS inventory_movements_clinic_created_idx
  ON inventory_movements (clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS inventory_movements_product_created_idx
  ON inventory_movements (clinic_id, product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS expenses_clinic_occurred_idx
  ON expenses (clinic_id, occurred_on DESC, created_at DESC);

COMMIT;
