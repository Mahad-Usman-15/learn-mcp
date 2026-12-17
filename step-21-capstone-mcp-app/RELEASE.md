# Step 21 release runbook

The `stockroom-step-21` Cloudflare profile is bound to this folder. Verify it before provisioning. Use the separate `staging` and `production` Neon branches, D1 databases, and Hyperdrive IDs; never point either deployment at a sales branch.

1. Run `npm run check:architecture`, `npm run typecheck`, `npm test`, and `npm run evals -- --validate` with Node 24.
2. Apply D1 migrations locally first, then to each environment's dedicated database. Run the inventory migration on each Neon branch and grant the dedicated connector role the privileges in `db/grants.sql`. Use `npm run db:migrate -- --seed-demo` and `node scripts/demo-accounts.mjs staging` or `production` for disposable demo data only. Apply the resulting ignored SQL to the matching D1 database. Keep the generated credentials private.
3. Create the two Hyperdrive configs following [the password handoff](../docs/cloudflare-cli-with-your-agent.md#hyperdrive-the-command-you-run). Set `STOCKROOM_STAGING_HYPERDRIVE_ID` and `STOCKROOM_PRODUCTION_HYPERDRIVE_ID` to the returned IDs.
4. Build with `npm run build:staging`, then deploy with `npm run deploy:staging`. Set distinct random `BETTER_AUTH_SECRET` and `CONFIRMATION_SECRET` values through `cf workers secrets update` on the staging Worker. Verify metadata, anonymous denial, fresh sign-in, both demo companies' stock levels, staff refusal, confirmed approval and receipt, and inspect an audit trace.
5. Record the working staging version ID. Deploy a second staging version and use Cloudflare's deployment rollback to return to that recorded version. Recheck `/mcp` and one authenticated read. Roll back Worker code only; keep database migrations backward-compatible.
6. Repeat with `npm run build:production` and `npm run deploy:production`. Production OAuth secrets must be independently generated. Verify the same live checks; then record screenshots and the manual eval in both clients.

Planned endpoints:

- Production: `https://learn-mcp-step-21.stockroom-inventory-mahad.workers.dev/mcp`
- Staging: `https://learn-mcp-step-21-staging.stockroom-inventory-mahad.workers.dev/mcp`
