CREATE TABLE sales.event_outbox (
  org_id text NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('member', 'admin')),
  request_id uuid NOT NULL,
  name text NOT NULL CHECK (name IN ('order.created', 'sales.threshold_reached')),
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  position bigint,
  refused boolean NOT NULL DEFAULT false,
  PRIMARY KEY (org_id, event_id),
  UNIQUE (org_id, position)
);

CREATE UNIQUE INDEX one_threshold_per_month ON sales.event_outbox (org_id, (data->>'month'))
  WHERE name = 'sales.threshold_reached';
CREATE INDEX pending_events ON sales.event_outbox (org_id, created_at, event_id)
  WHERE position IS NULL AND NOT refused;

ALTER TABLE sales.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.event_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON sales.event_outbox
  USING (org_id = nullif(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''));

REVOKE ALL ON sales.event_outbox FROM PUBLIC;
GRANT SELECT, INSERT ON sales.event_outbox TO stockroom_sales_connector;
GRANT UPDATE (position, refused) ON sales.event_outbox TO stockroom_sales_connector;
