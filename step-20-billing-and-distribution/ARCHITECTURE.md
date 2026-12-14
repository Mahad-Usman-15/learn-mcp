# Stockroom server boundaries

- `src/database.ts` owns the Postgres driver, tenant transaction, and `app.tenant_id`. Callers receive a scoped query function; they never take a tenant from tool input.
- `src/tenant.ts` builds tenant-prefixed keys and names. `routes.ts` and `index.ts` resolve Durable Objects from the verified tenant, and `company-settings.ts` uses the tenant helper for cached settings.
- `routes.ts`, `index.ts`, and `tool-confirmation.ts` can read Worker auth and confirmation secrets. Feature modules receive a scoped operation or signer; telemetry records neither arguments nor secrets.
- Widgets communicate with tools via MCP Apps. They can share the pure order and report schemas, but cannot import Worker handlers or the database driver.
- Billing uses a Durable Object named with the verified company key. The public Stripe webhook verifies a sandbox signature, uses narrow database functions to resolve the company, then applies changes inside that company's transaction. No tool accepts a company ID or a payment credential.

CI runs `npm run check:architecture`. This is a source-pattern guard; the authenticated integration tests and forced Postgres row policies enforce runtime data isolation.
