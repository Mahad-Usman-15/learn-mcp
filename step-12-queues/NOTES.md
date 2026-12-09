Live `/mcp` URL: https://learn-mcp-step-12.mahadusmn07.workers.dev/mcp

## How the import works

Company admins can queue up to 500 data rows or 32 KiB of CSV. The tool creates a Neon import record and sends up to 50 rows per queue message. The consumer checks the import owner and the current membership before applying each batch. Neon saves orders, line items, and their outcomes in one transaction; a retried delivery skips row numbers already recorded. The dead-letter consumer marks unresolved rows as failed when delivery retries run out. `get_import_status` only shows imports started by the signed-in user in the connected company.

If dispatch cannot be confirmed, reuse the original CSV and the returned import ID. Even if the first send succeeded, reusing the ID won't create duplicate orders.

## Verification

Typecheck, 19 Workers tests, 15 Postgres tests, and the retrieval evaluation passed. The Workers tests exercised duplicate deliveries, exhausted retries, and membership removal and demotion during an import. Live checks processed 51 rows across two messages for Distributor (2 saved, 49 failed) and a separate import for Retailer. Each tenant was denied the other tenant's import status, and a saved order was verified with `get_order`.

## Client test

Use the Step 12 connector with either seeded demo company. Keep credentials in the ignored `.dev.vars.smoke` file: `SHARED_EMAIL` and `SHARED_PASSWORD` for **Stockroom Demo Distributor**, or `ENTERPRISE_EMAIL` and `ENTERPRISE_PASSWORD` for **Stockroom Demo Retailer**.

1. Ask: “Use `bulk_import_orders` on the Step 12 Stockroom connector to queue this CSV exactly as provided, including its intentionally invalid rows. Give me the import ID.”

   ```csv
   customer_id,ordered_on,product_id,quantity
   alder,2026-12-08,wrap,2
   alder,2026-12-08,tape,1
   alder,2026-12-08,unknown-product,3
   alder,2026-12-08,wrap,0
   ```

2. Ask: “Use `get_import_status` for that exact ID. Report saved rows, failed rows, and the reason for each failure. If it is still pending, tell me so.” Check again after a few seconds if necessary. Expect 2 saved and 2 failed, with failures on data rows 3 and 4.
3. Save `claude.png` and `chatgpt.png` with the import ID and final status. In Cloudflare, open **Workers & Pages → Queues** and inspect `learn-mcp-step-12-order-imports` and `learn-mcp-step-12-order-imports-dlq`.

## Later: file uploads

With client support for MCP File Uploads, Stockroom could issue a short-lived upload URL to an R2 object under `org:<orgId>:`. An import tool would accept the verified upload reference, read and validate it under the same company scope, and enqueue batches. The CSV bytes would bypass the model’s context.

## Reflection

- What I learned: I learned how a queue lets an MCP tool return quickly while a Worker processes independent CSV rows in small, retryable batches.
- What was hard and how I got past it: The hardest part was making retries safe while also stopping an import after a user's company role changes. I used the import ID and row number for idempotency, then rechecked membership immediately before each database write.
- What I will learn next on my own: I will learn how to use Workflows for imports that need ordered stages, waits, and progress that lasts longer than a queue consumer.
