CREATE TABLE step20_operations.billing_plans (
  plan_id text PRIMARY KEY CHECK (plan_id IN ('starter', 'growth', 'pro')),
  monthly_limit integer NOT NULL CHECK (monthly_limit > 0),
  monthly_price_cents integer NOT NULL CHECK (monthly_price_cents >= 0)
);
INSERT INTO step20_operations.billing_plans VALUES ('starter', 100, 0), ('growth', 500, 1900), ('pro', 2000, 4900);
CREATE TABLE step20_operations.company_plans (
  org_id text PRIMARY KEY,
  plan_id text NOT NULL REFERENCES step20_operations.billing_plans,
  subscription_id text NOT NULL UNIQUE,
  event_created bigint NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE step20_operations.checkout_sessions (
  session_id text PRIMARY KEY,
  org_id text NOT NULL,
  plan_id text NOT NULL REFERENCES step20_operations.billing_plans,
  checkout_url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX ON step20_operations.checkout_sessions (org_id, expires_at DESC);
CREATE TABLE step20_operations.billing_events (
  org_id text NOT NULL,
  event_id text NOT NULL,
  PRIMARY KEY (org_id, event_id)
);
ALTER TABLE step20_operations.imports ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE step20_operations.company_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.company_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.checkout_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE step20_operations.billing_events FORCE ROW LEVEL SECURITY;
CREATE POLICY company_plan_tenant ON step20_operations.company_plans
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));
CREATE POLICY checkout_tenant ON step20_operations.checkout_sessions
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));
CREATE POLICY billing_event_tenant ON step20_operations.billing_events
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));
CREATE POLICY checkout_route_owner ON step20_operations.checkout_sessions FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY subscription_route_owner ON step20_operations.company_plans FOR SELECT TO CURRENT_USER USING (true);
CREATE FUNCTION step20_operations.checkout_company(ref text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS 'SELECT org_id FROM step20_operations.checkout_sessions WHERE session_id = ref';
CREATE FUNCTION step20_operations.subscription_company(ref text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS 'SELECT org_id FROM step20_operations.company_plans WHERE subscription_id = ref';
REVOKE ALL ON FUNCTION step20_operations.checkout_company(text), step20_operations.subscription_company(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION step20_operations.checkout_company(text), step20_operations.subscription_company(text) TO stockroom_sales_connector;
REVOKE ALL ON step20_operations.billing_plans, step20_operations.company_plans, step20_operations.checkout_sessions, step20_operations.billing_events FROM PUBLIC;
GRANT SELECT ON step20_operations.billing_plans TO stockroom_sales_connector;
GRANT SELECT, INSERT, UPDATE ON step20_operations.company_plans TO stockroom_sales_connector;
GRANT SELECT, INSERT ON step20_operations.checkout_sessions, step20_operations.billing_events TO stockroom_sales_connector;
