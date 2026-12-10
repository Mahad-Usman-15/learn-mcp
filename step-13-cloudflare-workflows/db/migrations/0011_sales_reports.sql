CREATE TABLE sales.reports (
  org_id text NOT NULL,
  report_id uuid NOT NULL,
  user_id text NOT NULL,
  request_id uuid NOT NULL,
  from_date date NOT NULL,
  to_date date NOT NULL CHECK (to_date > from_date),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'reading_sales', 'awaiting_approval', 'published', 'refused', 'failed', 'cancelled'
  )),
  summary jsonb,
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, report_id)
);

ALTER TABLE sales.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON sales.reports
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

REVOKE ALL ON sales.reports FROM PUBLIC;
REVOKE TRUNCATE ON sales.reports FROM CURRENT_USER;
GRANT SELECT, INSERT ON sales.reports TO stockroom_sales_connector;
GRANT UPDATE (status, summary, message, updated_at) ON sales.reports TO stockroom_sales_connector;
