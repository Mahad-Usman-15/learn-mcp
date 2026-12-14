CREATE TABLE tenants (
  org_id TEXT PRIMARY KEY NOT NULL REFERENCES organization (id) ON DELETE CASCADE,
  tier TEXT NOT NULL,
  database_binding TEXT NOT NULL,
  CHECK (
    (tier = 'shared' AND database_binding = 'HYPERDRIVE')
    OR (tier = 'enterprise' AND database_binding = 'HYPERDRIVE_ENTERPRISE')
  )
);

CREATE UNIQUE INDEX tenants_dedicated_binding
  ON tenants (database_binding) WHERE tier = 'enterprise';
