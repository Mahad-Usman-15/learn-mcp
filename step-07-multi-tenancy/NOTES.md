Live `/mcp` URL: https://learn-mcp-step-07.mahadusman2008.workers.dev/mcp

# Step 07 notes: Multi-tenant MCP servers

**Status:** Step 07 is implemented and deployed. Use [tasks.md](tasks.md) to track verification and submission.

## Build progress

- Copied the committed Step 06 server into this folder, renamed it `learn-mcp-step-07`, and passed typecheck and all 15 copied tests before changing the request path.
- Created `learn-mcp-step-07-auth` with a fresh local secret. Four D1 migrations applied locally and remotely, including the tenant registry and the pending-invitation index.
- The `/mcp` route now delegates to `src/tenant.ts` to resolve current membership, role and database assignment from verified token claims. Unassigned companies default to the shared binding. D1 allows only one company to be assigned the current enterprise binding.
- The database helper selects the binding before opening a tenant-scoped transaction. The company remains transaction-local on either route. See [TENANCY.md](TENANCY.md) for the isolation decision.
- Added company listing, settings reads and admin updates, invitations, removals, and a company-scoped `get_order` lookup. Neon stores settings under forced RLS; a dedicated Workers KV namespace caches them by company.
- Applied the same six business migrations to the shared `step-07` Neon branch and the dedicated enterprise database. A replay applied zero migrations. Both routes use Step 07 Hyperdrive configurations with query-result caching off.
- Typecheck, 8 Worker tests, 11 database tests and Wrangler's deployment dry run passed. [Claude](claude.png) found the Distributor proof order and got not found for the Retailer proof order. [ChatGPT](chatgpt.png) found the Retailer proof order and got not found for the Distributor proof order.
- The live MCP smoke test signed in as both demo companies. Each could find its own proof order and neither could find the other's. An admin settings update left the other company unchanged. The test also accepted an invitation only after email verification, reconnected one identity to both companies, refused a member's settings update, and revoked the member's existing token on the next call after removal.

## What this step changes

Step 06 already set the company inside each Postgres transaction and let row-level security (RLS) enforce which sales rows that company could see. Step 07 applies that boundary to the whole MCP server: sign-in, permissions, database routing, settings and the names used for keys and future background work.

1. **Identity and permissions.** At sign-in, the user chooses a company and the OAuth token represents that company. Each request checks the user's current membership and role in D1. A removed member's otherwise-valid token is refused on the next call; a demoted admin still has the access their new role allows. To work in a different company, the user reconnects.
2. **Database routing.** The tenant context tells one server-side router which Hyperdrive binding to use. Most companies share tables protected by RLS; an enterprise company gets a dedicated Neon database running the same migrations. Sales tools use the same data layer for either tier.
3. **Company settings and membership.** Neon is the source of truth for settings. Workers KV caches settings under a separate key for each company. Admin tools manage settings, invitations and removals. An invitation is accepted on a signed-in page by a user with a matching verified email.
4. **Isolation beyond SQL.** KV keys and future Durable Object names include the company. The tenant envelope carries the company, user and request ID for later background work, where authorization must be checked again before consequential actions. A database policy cannot protect a wrongly shared cache key or a resource handler that ignores tenant context.

## Running the database changes

From this folder, `npm run db:migrate -- --all` applies the same business migrations to the shared and enterprise databases. The script reads each admin connection from its own ignored environment file and refuses to use a pooled endpoint or the same endpoint for both routes. The Worker uses the lower-privilege Hyperdrive bindings. To load demo sales for an empty company, use `npm run db:seed -- --production <company-id>` for shared or `npm run db:seed -- --enterprise <company-id>` for dedicated; the script first checks the selected company's tier in D1.

## What to record after building

- Link the isolation decision and test results in `TENANCY.md`.
- Record how you verified which database served each test company.
- Record which Claude and ChatGPT screenshots show each company seeing only its own data and a cross-company request being refused.

## Client verification prompts

Connect the live Step 07 URL in each client. Use separate sign-ins for the distributor and retailer; the fixture account credentials are in the local ignored `.dev.vars.smoke` file. If the company picker still shows the previous account, sign out of Stockroom in your browser or use a different browser profile before reconnecting.

1. **Distributor:** “Use Stockroom's `list_my_companies` to show my connected company. Then look up order `step07-distributor-proof` with `get_order`. Finally, look up `step07-retailer-proof` with the same tool. Show the result of each lookup.”
2. **Retailer:** “Use Stockroom's `list_my_companies` to show my connected company. Then look up order `step07-retailer-proof` with `get_order`. Finally, look up `step07-distributor-proof` with the same tool. Show the result of each lookup.”

For each client, capture both sign-ins, each company's own order, and the foreign-order refusals. Save the primary screenshots as `claude.png` and `chatgpt.png` and add an extra image per client if you need it.

For a settings check as a company owner, ask: “Use `update_company_settings` to set currency to `CAD`, fiscal year start to `04-01`, and sales threshold to `250.00`. Then use `get_company_settings` to read back those values.” As an ordinary member of the same company, the update should return a 403-style error; the read should still work.

## Reflection

- What I learned: I learned about multi-tenancy.
- What was hard and how I got past it: Multi-tenant architecture was hard to understand, but practical, real-world examples helped me learn three approaches to it.
- What I will learn next on my own: I will explore multi-tenancy in more depth.
