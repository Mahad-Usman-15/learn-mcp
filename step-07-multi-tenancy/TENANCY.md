# Stockroom tenancy decision

Stockroom needs one sales MCP deployment for small distributors and a large retailer that requires a separate database.

| Model | Isolation | Cost and noisy neighbours | Migrations and backups | Compliance fit |
| --- | --- | --- | --- | --- |
| Shared tables with forced row-level security (RLS) | Rows are scoped by company inside each transaction. All tenants share the same database. | Lowest operational cost; heavy tenants can still contend for compute. | Migrate once. Restoring only one tenant requires extracting and reconciling its rows. | A good default where logical isolation meets the contract. |
| Schema per company | Separate namespaces; roles and privileges must still enforce access. | Shared compute keeps costs down but leaves contention. Many schemas add overhead. | Run migrations for each schema. One schema can be exported, but recovery still shares a database. | Useful when namespaces matter but separate infrastructure is unnecessary. |
| Database or project per company | A separate database and credentials give a stronger boundary. A separate project can also isolate compute and recovery settings. | More resources and operations per tenant. Separate compute can limit noisy neighbours. | Run the same migrations for every target. A separate project makes per-tenant recovery easier. | Use when a contract requires a dedicated database; confirm whether it also requires dedicated compute, region or backup policies. |

**Decision:** Distributors share tables under forced RLS. The enterprise retailer gets a dedicated Neon database behind a separate Hyperdrive binding. Both tiers run the same migrations and tenant-local transactions. Hyperdrive query-result caching stays off on both routes. The database tier is assigned by the operator; it is never chosen by the model or by a company tool.

## Tenant boundary

| Surface | Where company scope comes from |
| --- | --- |
| OAuth company picker | The signed-in user chooses from their current memberships. The approved company is fixed for the resulting token. |
| MCP and database tools | The verified token identifies the user and company; D1 supplies current membership, role and routing metadata. Reads and writes use one tenant transaction with forced RLS. |
| Company roster and membership tools | D1 queries use the verified company and current caller role. A membership in one company grants no authority in another. |
| Resources and prompts | The copied sales server registers neither. Future handlers must use the same verified context; a URI or argument cannot choose the company. |
| Settings cache and future Durable Objects | Names are derived from tenant context, so two companies cannot share an entry. |
| Logs and future background work | The copied server has no business-data logging. Future tenant log fields and background envelopes derive from the verified context, with authority rechecked when background work acts. |

## Settings and invitations

Neon is authoritative for settings. KV caches each company's settings for 60 seconds; updates invalidate that company's key after Postgres commits. KV is eventually consistent, so another location can briefly see the previous settings. The currency setting is a preference; historical sales still use USD.

Invitation links expire after 48 hours and are shared manually by the admin. Stockroom sends no email, and the bootcamp email/password setup does not send verification emails either. Acceptance therefore requires a signed-in account whose email is already verified and matches the invitation. For bootcamp testing, an operator can mark a controlled test account verified after confirming ownership. The automated tests set that state for their local fixtures only. Administrators may remove ordinary members; owners may also remove admins. The tool cannot remove an owner or the caller.

## Verification

- **Local:** Typecheck and all 19 tests passed. Eight Worker tests cover shared and dedicated routing, cross-company order lookup refusals, settings cache isolation and invalidation, admin permissions, verified invitation acceptance and revocation on the next request. Eleven PostgreSQL tests cover forced RLS, including company settings and reads without an application tenant filter.
- **Hosted infrastructure:** Four auth migrations applied to the Step 07 D1 locally and remotely. The same six business migrations are present on the shared `step-07` branch and the dedicated `learn-mcp-step-07-enterprise` project; both were no-ops on replay. Each Hyperdrive configuration points to its own endpoint, uses a connector login without `BYPASSRLS`, and disables query-result caching. Both databases reported 10 tables with forced RLS.
- **Deployment:** The Step 07 Worker is live. OAuth resource metadata returned HTTP 200. The Step 06 OAuth metadata and its original Neon connector login still respond.
- **Hosted RLS:** On each Step 07 database the connector login saw no orders before setting tenant context, saw only the selected company's orders in a query with no `WHERE`, and saw no orders again after commit.
- **Live MCP:** The distributor and retailer each retrieved their own proof order and got `not_found` for the other's. An admin updated the distributor's settings without affecting the retailer; a member's update was refused. The invitation page refused the unverified recipient and accepted the verified account. The same user connected to both companies, then lost access to the distributor on the next call after removal while retaining their retailer access.

## Operating limits

- An invitation expires after 48 hours and grants the `member` role. The server sends no email; the admin shares the link privately. The recipient must sign in with a matching verified email. Stockroom's test sign-up does not deliver verification emails either; use verified test identities or verify operator-controlled fixtures explicitly. Never mark other users' emails verified.
- New organizations default to the shared tier. The operator assigns the one dedicated Hyperdrive binding to one organization in D1. This is a provisioning decision, not a tool action.
- Workers KV is an eventually consistent settings cache with a 60-second TTL. Updates commit to Neon and invalidate that company's key. An older cached response can briefly persist in another region. Settings are preferences, not permission checks, and changing the currency does not convert recorded USD sales.
- Per-company OIDC single sign-on is optional and is not configured in this build.
