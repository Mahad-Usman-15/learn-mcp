Live `/mcp` URL: https://learn-mcp-step-20.mahadusmn07.workers.dev/mcp

Step 20 reuses both Step 15 Hyperdrive configurations. It keeps job and billing state in `step20_operations`, with separate auth, KV, Durable Objects, queues and Workflow. The plan catalog and tenant-scoped billing tables were applied to both Neon origins.

The second Cloudflare account has reached its five free cron triggers. New orders still enqueue events, and Step 20 retries pending events on the next authenticated tool activity at most once a minute per company. A company with no requests may wait longer for an event whose fast-path queue send failed. Earlier Workers keep their existing schedules.

Starter, Growth and Pro have different monthly allowances. A company-named Durable Object meters calls, and a long report asks for confirmation before consuming extra units. Report and import handlers check for a cancellation before continuing queued work.

Typecheck and the architecture check passed. All 35 Workers tests passed, including concurrent metering, role refusal and cancellation during delivery. All 19 Postgres tests passed, including company-bound webhook updates, repeat delivery and late activation after cancellation. The retrieval evaluation and 20 dashboard cases also validated.

The live Worker returned a Starter plan, its plan widget and isolated sales KPIs for both demo companies. Each company's usage increased by one after a regular read-only tool call. Step 19 stayed live.

Stripe sandbox Checkout was enabled in Worker version `5e5856ad-8ffe-42e5-85f8-f4936a9f9815`. The live webhook rejected an unsigned request. A hosted Growth test purchase changed the Distributor from Starter (100 units) to Growth (500 units) while Retailer stayed on Starter. Cancelling that test subscription through Stripe returned Distributor to Starter.

### Client evidence

- Claude displayed Starter usage, opened a native Checkout URL prompt (`claude-3.png`), and displayed Growth at 8 of 500 units after payment (`claude-4.png`). The Checkout URL and personal email were redacted from the copied screenshots.
- ChatGPT displayed Starter at 7 of 100 units and then 8 of 100 after a schema lookup. It could not open Checkout and reported “This app does not provide a browser setup URL right now.” A later read-only `get_my_plan` call showed Growth at 8 of 500 units (`chatgpt-4.png`), without starting another Checkout session.
- Claude shows Starter at 100 of 100 units and a subsequent `describe_schema` refusal in `claude-7.png`. `get_my_plan` still works at the limit. The equivalent ChatGPT screenshot is pending.
- A fresh scripted sign-in for each demo company returned HTTP 503 during OAuth. Cloudflare reported that the Worker exceeded its resource limits. The anonymous `/mcp` request returned 401 as expected, and the webhook still refused an unsigned request.

See [BILLING.md](BILLING.md) for sandbox setup and [DISTRIBUTION.md](DISTRIBUTION.md) for the review materials.

## Reflection

- **What I learned:** The signed Stripe webhook changes the company plan, and `get_my_plan` still works when the company has used all its units.
- **What was hard and how I got past it:** The quota test script hit an OAuth error before it could make any metered calls. I used the existing Claude connection to reach 100 units and confirmed the next schema call was refused.
- **What I’ll learn next:** I’ll verify the refusal in ChatGPT and investigate which part of the OAuth flow is exceeding the Worker’s resource limit.
