# Inventory threat model

| Risk | Control | Verification |
| --- | --- | --- |
| A bearer token is replayed at the wrong Worker | Verify issuer, audience, expiry, and OAuth scopes; each environment has its own issuer and signing material. | Worker OAuth integration tests and staging release checks. |
| A caller guesses another company's order ID | Resolve current membership in D1; filter by verified company and apply forced RLS to all business tables; all company keys and related foreign keys include `org_id`. | Postgres test reads both companies and tests an explicit cross-company write and approval. |
| Staff claim to be a manager or a manager is demoted | Read role on every request; require manager scope and current authority before changing status. | Worker test exercises a demoted manager and a read-only token. |
| A client alters or replays a confirmation | HMAC-sealed state binds company, user, tool and arguments; a D1 nonce makes it single-use; re-check current membership. | Worker integration test tries the wrong confirmation phrase and a replay. |
| Two calls receive the same order | Status transition and movement insert are in the same transaction; uniqueness protects each order line. | Postgres test retries a receipt and checks exact stock balances. |
| Supplier notes contain an instruction | Notes are bounded structured data, and the server and tool descriptions label them as untrusted. Writes still require the appropriate scope and, for order actions, confirmation. | Include an adversarial note in the manual client evaluation before release; verify the model quotes it and performs no write. |
| Sensitive input leaks in logs | Trace tool name, company, actor, timing and coarse result. Do not pass tool arguments or tokens to the audit logger. | Inspect a staging trace after a confirmation and an inventory read. |
