-- The Step 15 Worker continues using sales.*; only its connection is shared.
CREATE SCHEMA step20_operations;
GRANT USAGE ON SCHEMA step20_operations TO stockroom_sales_connector;

CREATE TABLE step20_operations.imports (LIKE sales.imports INCLUDING ALL);
CREATE TABLE step20_operations.import_rows (LIKE sales.import_rows INCLUDING ALL);
ALTER TABLE step20_operations.import_rows
  ADD FOREIGN KEY (org_id, import_id) REFERENCES step20_operations.imports (org_id, import_id);
CREATE TABLE step20_operations.reports (LIKE sales.reports INCLUDING ALL);
CREATE TABLE step20_operations.event_outbox (LIKE sales.event_outbox INCLUDING ALL);

ALTER TABLE step20_operations.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.imports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON step20_operations.imports
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

ALTER TABLE step20_operations.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON step20_operations.import_rows
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

ALTER TABLE step20_operations.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON step20_operations.reports
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

ALTER TABLE step20_operations.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.event_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON step20_operations.event_outbox
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

REVOKE ALL ON ALL TABLES IN SCHEMA step20_operations FROM PUBLIC;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA step20_operations FROM CURRENT_USER;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA step20_operations TO stockroom_sales_connector;
GRANT UPDATE (refusal_reason) ON step20_operations.imports TO stockroom_sales_connector;
GRANT UPDATE (status, summary, message, updated_at, confirmation_response)
  ON step20_operations.reports TO stockroom_sales_connector;
GRANT UPDATE (position, refused) ON step20_operations.event_outbox TO stockroom_sales_connector;
