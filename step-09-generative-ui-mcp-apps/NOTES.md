Live `/mcp` URL: https://learn-mcp-step-09.mahadusman2008.workers.dev/mcp

## What changed

- `list_orders` opens a React orders table; `get_sales_summary` opens a grouped revenue chart. Both tools still return a text summary and structured results.
- `open_order_form` opens an empty order form without writing anything. Pressing **Create order** calls the existing `create_order` tool through the MCP Apps host. The form validates the input, prevents duplicate clicks and asks the user to check recent orders if the write cannot be confirmed.
- The HTML resources contain only the bundled widget code. Company data arrives in tool results, and the existing authentication and tenant transaction checks apply to every callback.

## Run and verify locally

Run `npm ci`, `npm run typecheck`, `npm test`, and `npm run eval:retrieval` from this directory. `npm run build:widgets` builds the self-contained resources into ignored `dist/`; it also runs before development, tests, typechecking, and deployment.

For a local Worker, generate a fresh `.dev.vars` from `.dev.vars.example` and apply the D1 migrations with `npx wrangler d1 migrations apply AUTH_DB --local`. Configure local Hyperdrive connection overrides to Step 09 test databases before trying sales queries.

The widget build, typecheck, Wrangler deployment dry run, and all 23 tests passed. The MCP tests check widget links and authenticated resource reads, and verify that `create_order` rejects a customer in the other company's database. The retrieval evaluation preserved the Step 08 baseline: 10/10 expected citations in the top three and 2/2 correct abstentions at `0.49`.

## Deployment and evidence

The Worker is deployed with its own D1, settings KV, and separate Hyperdrive bindings with query-result caching disabled. All four auth migrations applied locally and remotely. Each Step 09 Neon branch has the same eight verified business migrations as its Step 08 parent, with a fresh connector password. Both connector roles returned zero visible orders without tenant context. Both Step 08 connectors still authenticate.

The live MCP checks passed for the shared and dedicated demo companies: OAuth, all three widget resources, orders, sales summaries, and tenant-specific policy retrieval. A live `create_order` call recorded an order that the Distributor could retrieve and the Retailer could not.

In Claude and ChatGPT, connect to the deployed Step 09 `/mcp` URL and use the Step 09 demo credentials in the local ignored `.dev.vars.smoke` file. Use `SHARED_EMAIL` and `SHARED_PASSWORD` for **Stockroom Demo Distributor**, or `ENTERPRISE_EMAIL` and `ENTERPRISE_PASSWORD` for **Stockroom Demo Retailer**. Try these prompts:

1. “Show me the Stockroom orders table for January 2026.” Verify the order IDs, dates and customers belong to the connected company.
2. “Chart Stockroom sales revenue by product for January 2026.” Verify the chart and its USD labels.
3. “Open the Stockroom order form without creating an order yet.” Use your test company's IDs in the form (for the demo fixture, customer `alder` and product `wrap`), enter a date and quantity, and submit once. Verify the returned ID with `get_order`.
4. Reconnect as the other company. Confirm that the original order is absent and cannot be fetched by ID. Try a date range with no sales and an invalid customer or product ID in the form to check the empty and error states. Check light and dark mode.

- `claude.png` shows Claude rendering the January 2026 product revenue chart with USD labels.
- `chatgpt.png` shows ChatGPT rendering the order form. `chatgpt-2.png` shows the form confirming the order and `get_order` returning the same order for customer `alder` on December 7, 2026. A read-only check of that order ID using both hosted connector roles found it only in the Distributor's tenant context.

## Reflection

- What I learned: I learned how an MCP tool can return useful data and let Claude or ChatGPT render it as a React widget in the conversation.
- What was hard and how I got past it: The order form callback was the hardest part to understand. I followed the flow from opening the form to submitting it, then used `get_order` to verify that the returned ID belonged to a saved order.
- What I will learn next on my own: I want to learn how to combine these widgets into a sales dashboard that adapts to what the user asks for.
