# Stockroom release checklist

## Set up environments

| Mode | Data and resources |
| --- | --- |
| `development` | Local auth, KV, Durable Objects, queues, and Workflow. Use local-only Hyperdrive connection overrides to a disposable Postgres database. `npm run dev` selects this mode. |
| `staging` | `learn-mcp-step-18-staging` and its own D1, KV, queue pair plus dead-letter queues, Workflow, Durable Objects, and two Hyperdrive configurations. Both Hyperdrive origins must be staging-only Neon databases with synthetic fixtures. |
| `production` | `learn-mcp-step-18` and its own D1, KV, queues, Workflow and Durable Objects. Production uses Step 15’s Hyperdrive IDs and stores jobs in `step18_operations`. The `workers.dev` origin is used until a custom domain is available. |

1. Create the staging resources with the names in `cloudflare.config.ts` and apply the D1 and Postgres migrations in staging. Seed two separate demo companies with different known order IDs. Use isolated Neon databases; do not clone client records into staging. Apply only compatible, additive migrations on the shared production databases.
2. Set each Worker's independent `BETTER_AUTH_SECRET` and `CONFIRMATION_SECRET` through Cloudflare. Set the repository variable `STOCKROOM_PRODUCTION_DOMAIN` only for a hostname on a Cloudflare zone you control; the config uses it for the custom domain and OAuth origin. Reconnect OAuth clients after an origin change.
3. In GitHub, create `stockroom-staging` and `stockroom-production` environments. Restrict production to `main`, enable required reviewers, and prohibit self-approval. Use separate scoped Cloudflare API tokens as environment secrets. Add the four staging IDs from the config as staging environment variables. Scope deployment credentials to the account used for this bootcamp.
4. Set the `STOCKROOM_RELEASE_URL` variable in each environment. Add `STOCKROOM_RELEASE_FIXTURES` as an environment secret: a JSON array of two demo objects, each with `email`, `password`, `company` (OAuth company ID), and `order` (one existing order UUID for that company). Staging also needs the `ANTHROPIC_API_KEY` secret. Set `MCP_EVAL_MIN_PASS_RATE` to the previously accepted choice pass rate; the initial gate is 90%, and all live connector cases must pass.
5. Set the repository variable `STOCKROOM_RELEASE_CONFIGURED=true` only after the staging resources and required production reviewer are configured. CI is otherwise test-only.

## Cut a release

- [ ] Summarize changes, including any migration, auth, or binding changes; assign a version or Git SHA in the release notes.
- [ ] Record the current production Worker version and deployment settings. Confirm migrations work with the current and proposed versions, including reports already in progress.
- [ ] Check the main-branch CI run. It builds staging once and deploys its build output, verifies both tenants and the read-only scope, and runs the eval gate. Only then does it build the production artifact from the same Git SHA.
- [ ] Review results and exercise [the cross-client plan](CROSS-CLIENT.md) before approving the protected production job. The job deploys the prebuilt production artifact.
- [ ] Run the authenticated checks again after release. Watch tool outcomes, duration, auth denials, queue retries and dead letters, and report completion against the previous version.
- [ ] For a compatible follow-up where a staged rollout is needed, upload a version without assigning traffic, then deploy both versions with Cloudflare’s percentage strategy. Start with a small share, verify the checks and telemetry, then increase to 100%. Coordinate changes to state or triggers separately.

## Rehearse rollback in staging

1. Record the staging version ID. Deploy a second compatible version without changing bindings, secrets, or data.
2. Use `cf workers deployments create` with `--strategy percentage` on `learn-mcp-step-18-staging`, supplying the prior `version_id` at 100%. Leave deployment safety checks on.
3. Run `node scripts/release-check.mjs` against staging with its demo credentials. Verify the previous version is active and confirm that both tenants see only their own order. Check report status and queue retry counts.
4. In a real incident, use the same operation on the production Worker with its previously recorded ID. Rollback changes the Worker version; it does not undo migrated data or resource changes. Verify the original bindings, routes, and triggers and use a forward fix if the old version is incompatible.
