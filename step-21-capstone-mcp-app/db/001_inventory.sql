CREATE SCHEMA IF NOT EXISTS inventory;

CREATE TABLE inventory.settings (
  org_id text PRIMARY KEY,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  review_day text NOT NULL CHECK (review_day IN ('Monday','Tuesday','Wednesday','Thursday','Friday')),
  minimum_order_units integer NOT NULL CHECK (minimum_order_units BETWEEN 1 AND 10000)
);

CREATE TABLE inventory.products (
  org_id text NOT NULL REFERENCES inventory.settings,
  sku text NOT NULL,
  name text NOT NULL,
  reorder_point integer NOT NULL CHECK (reorder_point >= 0),
  PRIMARY KEY (org_id, sku)
);

CREATE TABLE inventory.suppliers (
  org_id text NOT NULL REFERENCES inventory.settings,
  supplier_id text NOT NULL,
  name text NOT NULL,
  notes text NOT NULL DEFAULT '',
  PRIMARY KEY (org_id, supplier_id)
);

CREATE TABLE inventory.supplier_products (
  org_id text NOT NULL,
  supplier_id text NOT NULL,
  sku text NOT NULL,
  unit_cost_cents integer NOT NULL CHECK (unit_cost_cents >= 0),
  PRIMARY KEY (org_id, supplier_id, sku),
  FOREIGN KEY (org_id, supplier_id) REFERENCES inventory.suppliers,
  FOREIGN KEY (org_id, sku) REFERENCES inventory.products
);

CREATE TABLE inventory.purchase_orders (
  org_id text NOT NULL,
  order_id uuid NOT NULL,
  supplier_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','received')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by text,
  received_by text,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES inventory.suppliers
);

CREATE TABLE inventory.purchase_order_lines (
  org_id text NOT NULL,
  order_id uuid NOT NULL,
  sku text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  unit_cost_cents integer NOT NULL CHECK (unit_cost_cents >= 0),
  PRIMARY KEY (org_id, order_id, sku),
  FOREIGN KEY (org_id, order_id) REFERENCES inventory.purchase_orders,
  FOREIGN KEY (org_id, sku) REFERENCES inventory.products
);

CREATE TABLE inventory.stock_movements (
  org_id text NOT NULL,
  movement_id text NOT NULL,
  sku text NOT NULL,
  quantity integer NOT NULL CHECK (quantity <> 0),
  order_id uuid,
  PRIMARY KEY (org_id, movement_id),
  UNIQUE (org_id, order_id, sku),
  FOREIGN KEY (org_id, sku) REFERENCES inventory.products,
  FOREIGN KEY (org_id, order_id, sku) REFERENCES inventory.purchase_order_lines
);

CREATE INDEX stock_movements_product ON inventory.stock_movements (org_id, sku);
CREATE INDEX purchase_orders_status ON inventory.purchase_orders (org_id, status, created_at DESC, order_id);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['settings','products','suppliers','supplier_products',
    'purchase_orders','purchase_order_lines','stock_movements'] LOOP
    EXECUTE format('ALTER TABLE inventory.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE inventory.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant ON inventory.%I USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', table_name);
  END LOOP;
END $$;
