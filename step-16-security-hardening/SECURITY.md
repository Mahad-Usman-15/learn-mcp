# Stockroom Sales threat model

## Assets and trust boundaries

Protect company sales, uploaded files, report results, private drafts, event history, membership, OAuth credentials, and the ability to make business changes. Claude, ChatGPT, widgets, and other MCP clients send requests across the network boundary. A verified token identifies the caller; it does not make that caller's tool arguments or returned business text trustworthy. D1 provides identity and current membership, Neon enforces row-level policies, and Cloudflare background handlers carry the originating identity across asynchronous boundaries.

## Ranked risks

| Priority | Risk | Control to verify |
| --- | --- | --- |
| 1 | A client reuses a token from another service or loses its company role. | Verify token issuer, audience and expiry; check scopes for the selected operation and current D1 membership. |
| 2 | Someone reads another company's report, event or sales data, or another user's draft. | Resolve tenant from verified claims, constrain resource ownership, and enforce row-level security and tenant-scoped object names. |
| 3 | Text from a record steers a client into a consequential tool call. | Identify business text as untrusted, render it as text, and require the user to confirm an exact action with a sealed, expiring, single-use state. |
| 4 | A concurrent retry repeats an action, or a background job acts after a removal or demotion. | Store consumed confirmation IDs atomically and re-check authority at the point of the background action. |
| 5 | Large or malformed inputs consume resources or enter a write path. | Bound request size and work per user; validate inputs and preserve existing operation-level limits. |
| 6 | Logs or failure responses expose a password, token, connection string, customer record or confirmation value. | Keep secrets in Worker bindings, log only the tool and outcome with actor and timestamp, and keep infrastructure errors private. |

## Controls and verification

| Boundary | Enforcement | Verification |
| --- | --- | --- |
| OAuth | Better Auth verifies the JWT signature, exact issuer and audience, and expiry. `mcp:tools` grants basic access, `mcp:write` permits write operations, and `mcp:admin` gates company administration. Admin tools also check the caller's current company role. The MCP tool handlers receive no bearer token. | `test/security.test.ts`, `test/auth.test.ts` |
| Confirmation | The SDK signs the state using a dedicated key. The binding covers the principal and method; the signed payload covers the exact tool, a digest of its arguments, a random nonce and a five-minute expiry. D1 atomically consumes the nonce before invoking the write. | `test/security.test.ts`, `test/user-state.test.ts` |
| Tenant and deferred authority | Neon forced RLS, tenant-scoped Durable Objects, and owner checks remain active. Imports, report publication, and event delivery re-check authority at the point of action. | `test/postgres.test.mjs`, `test/imports.test.ts`, `test/reports.test.ts`, `test/report-tasks.test.ts`, `test/tenancy/` |
| Business text and request limits | The server tells clients to treat record fields as untrusted; React renders displayed values as text. A tool receiving such text gains no privilege to write. MCP bodies are capped at 96 KiB, with MCP input element limits, tool-specific Zod schemas and user-scoped limits of 120 requests and 20 writes per minute. | `test/security.test.ts`, `test/auth.test.ts`, `test/user-state.test.ts`, `test/widgets.test.ts` |
| Audit | Worker logs include the company, user, known tool name, time, and coarse outcome. Tokens, request and response bodies, confirmation values, and arbitrary tool names are excluded. | `test/security.test.ts` |

The fallback uses a confirmation phrase and sealed state on a second tool call. It verifies that the caller confirmed the same action once. The server cannot independently establish whether a person or a client entered the phrase. Use a trusted client that presents native elicitation when that assurance matters.

Step 15 and Step 16 share the sales database connections. Step 16 protects requests that enter its Worker; users who also have access to Step 15 still use Step 15's rules there. Step 16 keeps reports, imports, and events under forced tenant policies in `step16_operations`, so Step 15's jobs cannot claim or change Step 16's pending work. `test/postgres.test.mjs` verifies both separation between steps and tenant isolation.

## Secret rotation

- `CONFIRMATION_SECRET`: replace it with a new independent random value in the Step 16 Worker secret and local `.dev.vars`. In-flight confirmations expire immediately; users can request new ones.
- `BETTER_AUTH_SECRET`: replace it in the Worker secret and local `.dev.vars`. Plan for users to reconnect, and rotate OAuth signing keys separately if those keys are suspected to be exposed. Deploy and verify discovery and a new sign-in.
- Neon connector password: rotate it on the affected branch, update the shared Hyperdrive's origin credentials, and verify each affected Worker using a read-only query. For an owner credential, update only the ignored migration environment file; the Worker does not use it.
- Rotate any Workers AI or admin CLI credentials through their providers, update the ignored local credential source, and revoke the retired credential after verifying its replacement.
