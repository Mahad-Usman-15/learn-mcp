Live `/mcp` URL: https://learn-mcp-step-18.mahadusmn07.workers.dev/mcp

## Environment decisions

Production runs on the second Cloudflare account and reuses both Step 15 Hyperdrive configurations. Step 18 has separate auth, KV, Durable Objects, queues, Workflow, and four forced-RLS operational tables in `step18_operations`. Earlier Workers remain deployed. Changes to shared sales data remain visible to other Workers that use the same connections and company.

The account has ten Hyperdrive configurations and no custom domain zone. Staging requires two connections with separate Neon origins, so the staging deployment and live rollback rehearsal are pending. The production Worker uses `workers.dev`.

A local staging build with synthetic IDs produced a distinct Worker, D1, KV, queues, Workflow, and two separate Hyperdrive bindings. Attempting the staging build with a production Hyperdrive ID failed before deployment.

## Release evidence

Production was deployed from the prebuilt artifact as Worker version `5bc80ce7-de50-4912-ae46-2a605a7a46c0`. Typecheck, 31 Workers tests, 17 Postgres tests, the architecture check, and the retrieval evaluation passed. GitHub Actions deployment has not run.

Live OAuth discovery and anonymous denial passed. Both demo companies read their own orders and received `not_found` for the other company's order. A read-only token could not call the admin tool, and the Worker rejected a Step 15 token. Step 15 still returned events; Step 16 and Step 17 still served OAuth discovery. The rollback command passed CLI dry-run validation; production traffic was not changed.

- [Release setup, gates, and rollback](RELEASE.md)
- [Cross-client plan](CROSS-CLIENT.md)
- [GitHub tests and release workflow](../.github/workflows/step-18-release.yml)

## Client evidence

- `claude.png` and `chatgpt.png`: the Distributor and Retailer each found their own order, while the other company's order returned not found.
- `claude-2.png` and `chatgpt-2.png`: the production orders table rendered with one order for each company's selected month.
- `claude-3.png` and `chatgpt-3.png`: the production charts showed USD 12.00 in Kraft Wrap revenue for the Distributor in February 2027 and the Retailer in June 2027.
- `claude-4.png` and `chatgpt-4.png`: both clients opened the blank order form without submitting it.

The screenshots cover the production read-only smoke pass, not the full cross-client plan. The isolated staging checks and milestone defence link are pending.

## Reflection

- **What I learned:** A production smoke test needs to hit the deployed production URL. Earlier screenshots helped me choose checks, but they could not verify this deployment.
- **What was hard and how I got past it:** The Cloudflare account had no spare Hyperdrive slots for isolated staging. I verified that staging rejects the production bindings, then checked tenant isolation and widgets directly against the production Worker without writing data.
- **What I’ll learn next:** I’ll rehearse a rollback in isolated staging and check OAuth, tenant isolation and report status before and after switching versions.
