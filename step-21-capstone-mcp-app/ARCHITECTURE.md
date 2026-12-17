# Stockroom Inventory architecture

```mermaid
flowchart LR
  Clients[Claude and ChatGPT] --> Worker[Inventory Worker /mcp]
  Worker --> Auth[D1: Better Auth and memberships]
  Worker --> Drafts[Durable Object: one per company and user]
  Worker --> Drive[Hyperdrive: query caching disabled]
  Drive --> Data[Neon: inventory tables with forced RLS]
```

- `/mcp` accepts tokens issued for that environment’s resource URL. The verified company claim and current D1 membership determine authority. Better Auth members map to staff; owners and admins map to managers.
- `src/database.ts` alone opens the Postgres transaction and sets `app.tenant_id`. `src/inventory.ts` holds business SQL. Scoped role grants and composite company keys restrict the inventory data surface.
- Drafts are private, expire after a day, and use a revision check to reject stale writes. The revision also identifies the resulting purchase order, so retrying the same approved draft cannot create a second order.
- A purchase order starts pending, a manager can approve it, and full receipt atomically adds one stock movement per line. Confirmation is bound to the action, company, user and arguments; its nonce is consumed in D1.
- Each environment uses its own Worker, D1 database, Durable Object namespace, secret values, and Neon branch through its own Hyperdrive configuration.
