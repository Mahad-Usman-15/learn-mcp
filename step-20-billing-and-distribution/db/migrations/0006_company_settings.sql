CREATE TABLE sales.company_settings (
  org_id text PRIMARY KEY,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  fiscal_year_start text NOT NULL CHECK (fiscal_year_start ~ '^[0-9]{2}-[0-9]{2}$'),
  sales_threshold numeric(12, 2) NOT NULL CHECK (sales_threshold >= 0)
);

ALTER TABLE sales.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON sales.company_settings
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

REVOKE ALL ON sales.company_settings FROM PUBLIC;
DO $$
BEGIN
  EXECUTE format('REVOKE TRUNCATE ON TABLE sales.company_settings FROM %I', current_user);
END;
$$;
GRANT SELECT, INSERT, UPDATE ON sales.company_settings TO stockroom_sales_connector;
