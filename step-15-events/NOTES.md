Live `/mcp` URL: https://learn-mcp-step-15.mahadusmn07.workers.dev/mcp

Project defence: [Watch the Step 15 recording](https://drive.google.com/file/d/1WBPIL-bp1rA4JL2c7vtasrYAZiF5FoAV/view?usp=drive_link).

## Event delivery

Direct orders and submitted drafts write `order.created` in the same Neon transaction as the order. The same transaction writes `sales.threshold_reached` when the order crosses the company's positive monthly USD target. Zero disables the threshold, and the outbox allows one threshold event per company per month. The order path requests background queue delivery after commit; a minute schedule scans for unsent events. The consumer checks the original user and role before publishing and assigns a durable position once. Poll cursors belong to the signed-in user, company, and event type.

The server advertises the standard poll mode. Poll clients store their own cursors, so no long-lived subscription or per-user Durable Object is needed for delivery. The company-wide threshold is stored in the transactional outbox, where the order can update it atomically. The [MCP client matrix](https://modelcontextprotocol.io/extensions/client-matrix) lists no Events support for Claude web and webhook-only support for ChatGPT. Both can use `list_recent_events` on this server.

Step 16 reuses the two Step 15 Hyperdrive bindings for sales data. Its background jobs use separate tables, so its event dispatcher does not process this step's outbox.

## Try it in Claude or ChatGPT

1. Connect to the URL above and sign in to **Stockroom Demo Distributor** or **Stockroom Demo Retailer**.
2. In the demo company, ask to set currency to `USD`, fiscal-year start to `01-01`, and the monthly threshold to `1.00` USD using `update_company_settings`.
3. Ask to record one `wrap` for customer `alder`, using a month that has no earlier demo orders or threshold event, such as `2027-02-02`.
4. Ask `list_recent_events` for the latest entries. Expect `order.created` for that order and `sales.threshold_reached` for its month. Retry after a minute if the outbox is still publishing.
5. To connect the event to a report, explicitly ask to start a sales report for that month. Use `generate_sales_report` if the client supports Tasks, or `start_sales_report` otherwise. Ask `get_report_status` to display its status. The event itself confers no permission to start or publish the report.

## Verification

Typecheck, 26 Workers tests, 17 database tests, and the retrieval evaluation passed. Live testing with authenticated Distributor and Retailer accounts verified both event types, capability negotiation, the fallback, resumption without repeats, and a cursor refusal across companies. The scheduled dispatcher also picked up an order that had been left pending in the outbox.

## Client evidence

- `claude.png`: Claude's Distributor connection displayed `order.created` and `sales.threshold_reached` for February 2027. The order and monthly totals were both USD 12.00, against a USD 1.00 threshold.
- `chatgpt.png`: ChatGPT's Retailer connection displayed the same two event types for June 2027, also with USD 12.00 in sales against a USD 1.00 threshold. The Distributor order was absent from the Retailer's results.
- The additional screenshots show setup, order creation, and the cross-company check. Both clients used the `list_recent_events` fallback. A live MCP check independently matched the captured order IDs to their events and verified that neither company could look up the other's order or use the other's polling cursor.

## Reflection

- **What I learned:** Saving the event with the order in one transaction keeps rolled-back orders from producing alerts. The queue and scheduled retry let committed events reach clients even if the first send fails.
- **What was hard and how I got past it:** An empty event list could mean delivery was still pending or that I was signed in to another company. I created separate orders in Claude as Distributor and ChatGPT as Retailer, then matched each event to its order ID and checked that Retailer could not see the Distributor order.
- **What I’ll learn next:** I’ll test what happens when a client disconnects and resumes from a saved cursor, including how it can avoid displaying the same event twice.
