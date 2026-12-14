CREATE TABLE sales.company_playbooks (
  org_id text PRIMARY KEY,
  monthly_revenue_target_usd text NOT NULL
    CHECK (monthly_revenue_target_usd ~ '^(0|[1-9][0-9]{0,9})([.][0-9]{1,2})?$'),
  product_terms jsonb NOT NULL
    CHECK (jsonb_typeof(product_terms) = 'array' AND jsonb_array_length(product_terms) <= 10),
  sign_off_steps jsonb NOT NULL
    CHECK (jsonb_typeof(sign_off_steps) = 'array' AND jsonb_array_length(sign_off_steps) <= 10)
);

ALTER TABLE sales.company_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_playbooks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON sales.company_playbooks
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

REVOKE ALL ON sales.company_playbooks FROM PUBLIC;
REVOKE TRUNCATE ON sales.company_playbooks FROM CURRENT_USER;
GRANT SELECT, INSERT, UPDATE ON sales.company_playbooks TO stockroom_sales_connector;
