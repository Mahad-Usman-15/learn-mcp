Live `/mcp` URL: https://learn-mcp-step-19.mahadusmn07.workers.dev/mcp

Step 19 reuses both Step 15 Hyperdrive configurations and keeps job state in `step19_operations`. Its auth, cache, Durable Objects, queues and Workflow are separate.

The dashboard pairs headline KPI cards with an orders table, charts, a blank order form and a report status widget. The monthly review skill starts with the headline figures and calls the breakdown and orders tools when needed. KPI results include a text fallback.

Typecheck, the architecture check, 18 database tests, the retrieval evaluation and validation of all 20 dashboard cases passed. The live checks fetched the KPI widget and displayed USD 12.00 in February 2027 for Distributor and in June 2027 for Retailer. A fresh release check verified that both companies could read their own order, cross-company order lookups were refused, and read-only tokens could not use admin tools.

All 31 Workers tests passed with a 60-second setup timeout. The initial run used the default 10-second timeout, which the retrieval suite exceeded while applying D1 migrations.

Claude used the Step 19 connector to render January 2026 KPI cards (`claude.png`), a product revenue chart (`claude-2.png`), and a filtered orders table (`claude-3.png`). It also used the dashboard tools directly when the monthly review skill was unavailable. The current `chatgpt*.png` files show the same dashboard features through the Step 20 connector. They do not satisfy the Step 19 ChatGPT screenshot requirement. The full 20-case manual eval is still pending.

The dashboard works well for requests that choose between familiar views. A fixed form remains useful when someone needs to review and submit exact order lines.

## Reflection

- **What I learned:** A headline question needs KPI cards, a product comparison needs a chart, and a request for specific records needs a table. Each view also needs a readable text fallback.
- **What was hard and how I got past it:** The monthly review skill was unavailable in Claude. I checked that the review could still use the KPI, chart, and orders tools directly.
- **What I’ll learn next:** I’ll compare which tools Claude and ChatGPT pick first on the same Step 19 connector and see where a tool description could make that choice clearer.
