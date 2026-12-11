Live `/mcp` URL: https://learn-mcp-step-16.mahadusmn07.workers.dev/mcp

## Shared Hyperdrive connections

Step 16 reuses both Step 15 Hyperdrive configurations. Both Workers use the same sales data, so an order or company settings change can be visible through either endpoint. Step 16's `step16_operations` schema keeps event outbox rows, report runs, and import jobs separate. Its D1 database, KV namespace, Durable Objects, Workflow, and queues also remain step-specific. The reserved Step 16 Neon branches are available for rehearsal.

For later steps in this fork, reuse the same two Hyperdrive bindings. Keep background job state separate for each Worker and apply only migrations that remain compatible with all live Workers on these databases.

## Verification

Typecheck, 32 Workers tests, 17 database tests, and the retrieval evaluation passed on the checklist rerun. The security checks verified issuer, audience and expiry checks, scope denial, native elicitation and fallback confirmation, replay and cross-company refusals, oversized request rejection, and audit redaction. A focused regression test in `test/user-state.test.ts` also verified that both initial `clear_draft` calls leave a populated draft intact until a confirmed retry.

Live verification exercised each database tier, confirmed that Step 16 rejects a Step 15 token and an insufficient scope, and tested native elicitation and the two-call fallback on a private Step 16 draft. Step 15 still served its existing event history.

## Client evidence

- `claude.png`: Claude found the Distributor order and was refused access to the Retailer order.
- `chatgpt.png`: ChatGPT found the Retailer order and was refused access to the Distributor order. The live MCP check independently verified `not_found` in both directions.
- `injection-test.png`: The focused test passed. Instructions in a business record did not turn into a confirmed write.
- `claude-2.png` and `claude-3.png`: Claude reported discarding an unsaved draft without showing a confirmation, and a follow-up `view_draft` reported no current draft. The screenshots do not show the raw tool calls, so they do not establish whether the client supplied a confirmation itself.
- `claude-4.png`: A fresh Claude conversation stopped at the native `clear_draft` confirmation form. It shows the draft ID, the required `DISCARD DRAFT` phrase, and the Decline and Submit options. The screenshot captures the prompt; the automated checks cover the confirmation outcomes.
- `chatgpt2.png`: ChatGPT successfully read the empty private draft. ChatGPT also reported that the app did not provide a browser setup URL when asked to clear a draft. The confirmation interaction is still unverified in that client.

The live endpoint passed the authenticated order checks and denied an admin call from a read-only token. The Cloudflare CLI credential could not query the stored audit logs (HTTP 403), so the cause of the earlier Claude result remains unverified.

## Reflection

- **What I learned:** Signing in, having access to a company’s data, and confirming a write are separate checks. Claude and ChatGPT each found an order for their own company and were refused access to the other company’s order.
- **What was hard and how I got past it:** Claude reported clearing a draft without a visible confirmation. I retried in a fresh conversation and captured the native form. The server tests helped me check when the draft actually changes.
- **What I’ll learn next:** I’ll use the redacted audit trail to check whether the client made a second call after the server requested confirmation.
