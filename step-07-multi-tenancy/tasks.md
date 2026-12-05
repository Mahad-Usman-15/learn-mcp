# Step 07 tasks: Multi-tenant MCP servers

Use this as a working checklist alongside the [Step 07 README](README.md). Save decisions and test results in `TENANCY.md` and a learning recap in [NOTES.md](NOTES.md).

## 1. Copy Step 06 and provision separate resources

- [x] Plan the copy using [Copying a step](../AGENTS.md#copying-a-step), then copy only Step 06 source and configuration.
- [x] Rename the package, MCP server, Worker and auth origin for Step 07; set the UTC compatibility date.
- [x] Create a Step 07 D1 auth database, apply the auth migrations and generate a fresh local auth secret in the ignored environment file.
- [x] Branch `step-07` from the Step 06 Neon branch for shared-tier data.
- [x] Create a dedicated Neon database for the enterprise test company.
- [x] Create a Step 07 Hyperdrive configuration for each database with query-result caching off.
- [x] Install dependencies and run the copied typecheck and tests to establish a baseline.

## 2. Decide and enforce the tenant boundary

- [x] Compare shared tables with row-level security (RLS), one schema per tenant and one database per tenant in `TENANCY.md`. Cover isolation, cost, migrations, noisy neighbours, backups and compliance.
- [x] Record why Stockroom uses shared tables with RLS by default and a dedicated database for enterprise.
- [x] Inventory every company-data path in tools, resources, prompts, KV and logs.
- [x] Resolve one `{ orgId, userId, role, tier }` context per request using the verified OAuth token and server-side records.
- [x] Recheck current membership and role in D1 on every request, even when the token is still valid.
- [x] Pass the resolved context to every handler. Confirm that tool schemas take neither company nor user IDs for tenancy or authorization.
- [x] Add and unit-test `tenantKey()` and `tenantObjectName()` for company-scoped names.
- [x] Define `TenantEnvelope` with `orgId`, `userId` and `requestId` for later background work.
- [x] Add the server-controlled tenant registry that maps `org_id` to its tier and database binding.
- [x] Route shared and dedicated companies to their own Hyperdrive bindings behind the same transaction helper. Keep tenant scope transaction-local and preserve forced RLS.
- [x] Add an npm migration command that applies the same numbered migrations to both databases; verify each target.

## 3. Add company settings and membership tools

- [x] Add `list_my_companies` and explain how to reconnect to choose a different company. A token stays tied to the company selected at sign-in.
- [x] Add `get_company_settings` using Neon under RLS and the company-scoped KV settings key.
- [x] Add admin-only `update_company_settings` for currency, fiscal year start and sales threshold. Invalidate that company's cached settings after a successful write.
- [x] Add admin-only `invite_member` and `remove_member`, scoped to the caller's company, through Better Auth's organization data.
- [x] Add a signed-in invitation acceptance page that requires a verified email matching the invitation. Record the no-email-delivery limitation in `TENANCY.md`.
- [x] Check tool annotations and permission errors for ordinary members.
- [ ] Optional: link a test company's OIDC provider to its Better Auth organization and document which company and role a new member receives.

## 4. Verify and collect evidence

- [x] Add `test/tenancy/` to `npm test` with one shared-tier company and one dedicated-tier company with distinguishable order fixtures.
- [x] Verify isolation through order lookups and KV keys. Confirm RLS still scopes reads when a test query omits its application-level tenant filter. This server registers no resources or prompts.
- [x] Verify that a nonmember cannot select the company, a removed member loses access on the next call, and a demoted admin cannot perform an admin action.
- [x] Confirm a request for one company reaches only its configured database, and verify that commit and rollback clear the transaction's company in the database tests.
- [x] Run typecheck and all tests, then record the isolation results in `TENANCY.md`.
- [x] Deploy `learn-mcp-step-07` and verify its live `/mcp` endpoint.
- [ ] In Claude and ChatGPT, connect as users in different companies, verify each sees only its own orders, and verify a cross-company lookup is refused.
- [x] Test a member's settings update being refused and an admin's update succeeding. Use a user with two memberships to reconnect to each company on the deployed server and confirm routing.
- [ ] Save `claude.png` and `chatgpt.png` plus any extra screenshots needed to show the two companies and the refusal in each client. Crop private information.

## Completion checklist

- [x] The fork is synced with the bootcamp repo.
- [ ] All Step 07 implementation and evidence are in this folder and pushed to the fork.
- [ ] The commit includes `.dev.vars.example` with placeholders only; private environment files, connection strings and bootcamp README edits are excluded.
- [x] The Worker is deployed to your Cloudflare account and the live `/mcp` URL works.
- [x] `TENANCY.md` includes the comparison, decision and test results.
- [x] Cross-tenant tests pass for both tiers, and no tool takes a company or user ID as input.
- [ ] Claude and ChatGPT each show company isolation and a refused cross-company request in the committed screenshots.
- [x] `NOTES.md` starts with the live `/mcp` URL.
- [ ] `NOTES.md` ends with your three reflection lines: what you learned, what was hard and how you got past it, and what you will learn next.
- [ ] In GitHub Desktop, tag the reviewed commit `step-07-done` and push the tag to your fork.
- [ ] Submit or update the [submission form](https://forms.gle/u1m8F7UjDJxk3J9M6) with your fork URL, last completed step and that step's live server URL.
