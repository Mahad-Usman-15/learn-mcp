# Step 15: Events

- [x] Copy Step 14 source and configuration and provision isolated Worker, D1, KV, Neon, Hyperdrive, and queue resources.
- [x] Define `order.created` and `sales.threshold_reached` with minimal payloads, stable IDs, and tenant context.
- [x] Write events transactionally and publish them through a retryable queue without blocking order creation.
- [x] Add authorized MCP Events polling and a `list_recent_events` fallback; document the delivery mode and client support.
- [x] Test rollback, duplicate delivery, threshold crossing, and tenant isolation, including revoked authority during delivery.
- [x] Run typecheck, Workers and database tests, and retrieval evaluation; deploy and verify the live `/mcp` endpoint.
- [x] Document how to trigger both events and use one to start a report or show its status widget.
- [x] Capture both event types in Claude and ChatGPT using the fallback, and verify the Retailer feed excludes the Distributor order.
- [ ] Record the milestone defence and add its link to `NOTES.md`.
- [x] Add the reflection to `NOTES.md`.
