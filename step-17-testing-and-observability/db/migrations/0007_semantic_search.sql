CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

CREATE TABLE sales.policy_documents (
  org_id text NOT NULL,
  document_id text NOT NULL,
  title text NOT NULL,
  PRIMARY KEY (org_id, document_id)
);

CREATE TABLE sales.policy_passages (
  org_id text NOT NULL,
  document_id text NOT NULL,
  line integer NOT NULL CHECK (line > 0),
  content text NOT NULL,
  embedding public.vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id)
    REFERENCES sales.policy_documents (org_id, document_id) ON DELETE CASCADE
);

DO $$
DECLARE
  business_table regclass;
BEGIN
  FOREACH business_table IN ARRAY ARRAY[
    'sales.policy_documents', 'sales.policy_passages'
  ]::regclass[]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', business_table);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', business_table);
    EXECUTE format(
      'CREATE POLICY tenant_rows ON %s
       USING (org_id = nullif(current_setting(''app.tenant_id'', true), ''''))
       WITH CHECK (org_id = nullif(current_setting(''app.tenant_id'', true), ''''))',
      business_table
    );
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', business_table);
    EXECUTE format('REVOKE TRUNCATE ON %s FROM %I', business_table, current_user);
  END LOOP;
END;
$$;

GRANT SELECT, INSERT, UPDATE ON sales.policy_documents TO stockroom_sales_connector;
GRANT SELECT, INSERT, DELETE ON sales.policy_passages TO stockroom_sales_connector;

ALTER TABLE sales.products
  ADD COLUMN description text,
  ADD COLUMN description_embedding public.vector(1024);

-- The migration runner wraps this in a transaction. The ALTER lock prevents concurrent
-- access during the owner-only backfill, and FORCE is restored before commit.
ALTER TABLE sales.products NO FORCE ROW LEVEL SECURITY;
UPDATE sales.products AS product SET description = fixture.description
FROM (VALUES
  ('wrap', 'Kraft Wrap', 'Protect fragile goods in transit with recyclable kraft paper wrapping.'),
  ('tape', 'Packing Tape', 'Secure shipping cartons with adhesive packing tape.'),
  ('bin', 'Parts Bin', 'Organize small parts and stockroom supplies in a reusable storage bin.')
) AS fixture (product_id, name, description)
WHERE product.product_id = fixture.product_id AND product.name = fixture.name;
ALTER TABLE sales.products FORCE ROW LEVEL SECURITY;
