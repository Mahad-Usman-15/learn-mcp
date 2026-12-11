CREATE TABLE sales.imports (
  org_id text NOT NULL,
  import_id uuid NOT NULL,
  user_id text NOT NULL,
  request_id uuid NOT NULL,
  csv_hash text NOT NULL,
  row_count integer NOT NULL CHECK (row_count BETWEEN 1 AND 500),
  refusal_reason text,
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE sales.import_rows (
  org_id text NOT NULL,
  import_id uuid NOT NULL,
  row_number integer NOT NULL CHECK (row_number BETWEEN 1 AND 500),
  failure_reason text,
  PRIMARY KEY (org_id, import_id, row_number),
  FOREIGN KEY (org_id, import_id) REFERENCES sales.imports (org_id, import_id)
);

ALTER TABLE sales.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.imports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON sales.imports
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

ALTER TABLE sales.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON sales.import_rows
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

REVOKE ALL ON sales.imports, sales.import_rows FROM PUBLIC;
REVOKE TRUNCATE ON sales.imports, sales.import_rows FROM CURRENT_USER;
GRANT SELECT, INSERT ON sales.imports, sales.import_rows TO stockroom_sales_connector;
GRANT UPDATE (refusal_reason) ON sales.imports TO stockroom_sales_connector;
