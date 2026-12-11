# Step 16: Security hardening

- [x] Copy Step 15 source and configuration; provision Step 16 D1, KV, and queues.
- [x] Reuse the two Step 15 Hyperdrive configurations and isolate Step 16 job state in its own row-secured schema.
- [x] Write a ranked threat model in `SECURITY.md` and tie controls to defensive tests.
- [x] Enforce issuer, audience, expiry, per-tool scopes, and current tenant roles.
- [x] Require short-lived, single-use confirmations bound to the caller and action; support elicitation and a two-call fallback.
- [x] Validate tool inputs, treat external text as untrusted, and recheck permissions before consequential background work.
- [x] Add per-user rate limits, redacted audit records, and secret rotation instructions.
- [x] Run the security and regression tests.
- [x] Deploy and verify the live `/mcp` endpoint and confirm that Step 15 still works.
- [x] Document manual checks for Claude and ChatGPT in `NOTES.md`.
- [x] Capture successful and refused order lookups in Claude and ChatGPT, and the passing injection test.
- [x] Capture a user-visible Claude confirmation in a fresh conversation and record the earlier discrepancy. Verify draft preservation and confirmed clearing with the regression test.
- [x] Add the reflection to `NOTES.md`.
