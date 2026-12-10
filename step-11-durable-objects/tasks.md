# Step 11 tasks: Per-user state with Durable Objects

- [x] Copy Step 10 source and configuration; create independent Step 11 D1, KV, and both Neon branches.
- [x] Create and bind dedicated Step 11 D1, KV, and both Hyperdrive configurations on the second Cloudflare account.
- [x] Bind a SQLite-backed `UserState` Durable Object keyed by the verified company and user.
- [x] Add draft tools, 24-hour expiry, and retry-safe submission through the existing Neon order logic.
- [x] Rate-limit every write tool to 20 calls per user in a rolling minute.
- [x] Test user and company isolation, parallel writes, expiry, and submission recovery.
- [x] Build, typecheck, run all 29 tests and the retrieval evaluation, and run a Wrangler deployment dry run.
- [x] Deploy to the second Cloudflare account and verify the live endpoint with both demo companies.
- [x] Add the reflection to `NOTES.md`.
- [x] Capture draft edits in Claude and ChatGPT, a successful submission in ChatGPT, and a rate-limit error in Claude.
- [ ] Capture a successful submission in Claude.
- [ ] Capture a rate-limit error in ChatGPT.
