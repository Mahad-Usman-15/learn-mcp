Live `/mcp` URL: https://learn-mcp-step-11.mahadusmn07.workers.dev/mcp

## Drafts and rate limits

The stateless MCP handler uses the verified company and user to address a `UserState` Durable Object. Draft edits extend the expiry by 24 hours. A draft's ID is reused as the Neon order ID so a retry can recover the original order if the commit response was lost. The object clears the draft only after confirming the save. Existing and new write tools share a 20-call rolling minute budget; reads do not spend it.

The widget and skill builds, typecheck, 15 Workers tests, 14 database tests, and retrieval evaluation passed. Workers tests covered concurrent write limits, user and company isolation, expiry alarms, and retrying after a lost commit response.

## Deployment

Step 11 runs on the second Cloudflare account with a fresh, migrated D1 sign-in database, KV namespace, and two Hyperdrive configurations. The configurations use the existing Step 11 Neon branches with query caching disabled.

Live checks passed for OAuth, sales reads from both demo companies, a two-item draft, cross-company refusals, concurrent retries returning the same saved order, draft clearing, and the exact write limit with a retry time.

## Client prompts

Use the Step 11 connector and either seeded demo company. Sign-in details are in the ignored `.dev.vars.smoke` file: `SHARED_EMAIL` and `SHARED_PASSWORD` for **Stockroom Demo Distributor**, or `ENTERPRISE_EMAIL` and `ENTERPRISE_PASSWORD` for **Stockroom Demo Retailer**.

1. “Use `add_to_draft` to start a draft order dated December 7, 2026, for customer `alder` with 2 units of `wrap`. Don't submit it.”
2. “Use `add_to_draft` to add 1 unit of `tape` to that draft, then use `view_draft` to show the two lines and draft ID. Don't submit it.”
3. In a new chat with the same connection: “Use `view_draft` to show my existing order draft.” Once reviewed: “Submit that draft using `submit_draft` with its draft ID, then use `get_order` to verify the saved order and `view_draft` to check that the draft cleared.”
4. With an empty draft in the demo account only: “Call `clear_draft` up to 30 times as fast as the client supports. Stop at the first `rate_limited` response and show its retry time. Do not create or submit an order.” If the host serializes or declines the calls, record that behavior and use the automated concurrency check to verify the exact limit.

The object namespace appears in Cloudflare under **Workers & Pages → Durable Objects**. Save `claude.png` and `chatgpt.png` with the client results.

## Reflection

- What I learned: I learned how a Durable Object can keep a user's draft and exact write count consistent across separate MCP calls while Neon remains the source of truth for saved orders.
- What was hard and how I got past it: Retry-safe submission was the hardest part because a connection can fail after Neon saves the order. I reused the draft ID as the order ID and tested that retrying returns the original order instead of creating a duplicate.
- What I will learn next on my own: I will learn how to combine Durable Objects with queues so a user's state can coordinate longer background jobs without blocking an MCP call.
