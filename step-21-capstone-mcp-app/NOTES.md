Production `/mcp` URL: https://learn-mcp-step-21.stockroom-inventory-mahad.workers.dev/mcp

Staging `/mcp` URL: https://learn-mcp-step-21-staging.stockroom-inventory-mahad.workers.dev/mcp

See [architecture](ARCHITECTURE.md), the [release runbook](RELEASE.md), and the [client proposal](CLIENT.md).

The capstone uses shared Neon tables with forced company policies. The product supports inventory reads, private reorder drafts, purchase orders, supported approval and receipt transitions, and four intent-driven widgets with text output. Both demo companies use overlapping SKUs so their stock figures expose an isolation mistake.

Staging Hyperdrive: `627b15ce6f154ef2b29281df06e99319`. Production Hyperdrive: `433e4431fca4495695c7f4b7f87fbcc0`. Both point to separate Neon branches and have query caching disabled.

### Extras

- **Durable Object drafts:** Staff can return to an unfinished order across turns. Chat history does not provide a concurrency check; revision checks in an object prevent stale edits. Each draft has its own 24-hour lifetime and uses small storage plus requests when edited.
- **Skills over MCP:** The weekly reorder skill and company playbook give each company a repeatable review that uses its own rules. A static prompt cannot carry tenant-specific settings. The skill adds a company settings lookup and text payload, with no additional service. Without Skills support, call `get_reorder_rules`, `list_stock`, and `list_suppliers` directly.

Skipped extras: separate resources/prompts duplicate the chosen review skill; company SSO is outside this pilot; a dedicated enterprise database is unnecessary for the two small companies; document questions and vector search are outside scope; KV would allow stale stock; CSV queues and long-running tasks are unnecessary for this workflow; approvals and single receipts fit synchronous transactions; notifications are outside scope; pilot clients can be invoiced without self-serve Stripe or a directory listing.

### Evidence and handover

- Typecheck, architecture boundaries, four Workers tests and the Postgres integration test passed. Both Workers deployed with their own database bindings.
- Staging passed OAuth discovery, anonymous refusal, demo sign-in for both companies, widget resource loading, confirmed submission and manager approval, staff approval refusal, and cross-company order refusal. Receiving four units of WRAP brought distributor stock from 3 to 7; retrying the receipt left it at 7 and retailer stock stayed at 17. Cloudflare recorded an accepted `get_reorder_rules` audit event with trace ID `f0859b4f2ab01bd21b460ba2337efc45`.
- Staging rollback: deployed `bee26dbe-ccd0-4f38-9f9d-fd6f6433b314`, then restored `f2178416-d9c9-400a-aac5-6296f86fa575` to 100% traffic. OAuth discovery and authenticated reads passed after rollback; distributor stock was still 7.
- Production version `d147023c-41b2-4eb6-ad75-a941ed33929a` passed read-only smoke checks for OAuth discovery, anonymous refusal, fresh sign-in, different stock and reorder rules for both companies, and widget resource loading.
- Chrome DevTools connected Stockroom Inventory Production in both web clients. In ChatGPT, the custom MCP creation control is under **Plugins → Add**, rather than Plugins settings.
- Screenshot evidence covers three distinct screens in each web client: stock levels ([Claude](claude.png), [ChatGPT](chatgpt-stock.png)), reorder draft ([Claude](claude-2.png), [ChatGPT](chatgpt-reorder.png)), and inventory overview ([Claude](claude-3.png), [ChatGPT](chatgpt.png)).
- Demo script: Show low stock and the KPI dashboard as staff, draft four units of WRAP, then submit after confirmation. As manager, open the purchase-order card, approve it and record receipt. End by showing that stock changed only in the ordering company.
- Pilot price: USD 49 per company per month; see `CLIENT.md` for hosting assumptions and support. Proposed first outcome-based service: a reviewed weekly reorder proposal for small distributors at USD 12 per accepted proposal. Validate willingness to pay in discovery.

### Client evaluation

All 25 cases have a recorded outcome in each web client, including blocked runs. The expected tools and screens are in `evals/prompts.json`. The results below cover Claude.ai and ChatGPT web runs. [CLIENT.md](CLIENT.md) records the five technical acceptance checks run on staging.

| Eval case | Client | Fixture | Observed tool | Observed screen and result |
| --- | --- | --- | --- | --- |
| 4 | Claude.ai | Production, Demo Distributor manager | `get_inventory_kpis` | KPI widget rendered after selecting the suggested connector and allowing the read. 2 low-stock products out of 3; 0 pending approvals and 0 awaiting receipt. |
| 4 | ChatGPT | Production, Demo Distributor manager | Not exposed by the chat UI | KPI widget rendered with 2 low-stock products out of 3 and 0 open orders. |
| 5 | Claude.ai | Production, Demo Distributor manager | `get_inventory_kpis` | Inventory overview widget rendered, including pending approvals and receipts. |
| 5 | ChatGPT | Production, Demo Distributor manager | Not exposed by the chat UI | Inventory overview widget rendered, including awaiting receipt. |
| 6 | Claude.ai | Production, Demo Distributor manager | `list_purchase_orders` observed during the run | Both counts were correct (zero), but the client showed text and did not render the expected KPI widget. |
| 6 | ChatGPT | Production, Demo Distributor manager | Not exposed by the chat UI | KPI widget rendered; the response distinguished approval and receipt. |
| 1 | ChatGPT | Staging, Demo Distributor staff | Not exposed by the chat UI | Stock widget and answer identified BIN and WRAP as reorder candidates. |
| 2 | Claude.ai | Staging, Demo Distributor; role not visible | `list_stock` | The stock widget shows all three products, their on-hand quantities and reorder points ([screenshot](claude.png)). |
| 2 | ChatGPT | Staging, Demo Distributor staff | Not exposed by the chat UI | Stock widget showed all three products with on-hand levels and reorder points. |
| 3 | ChatGPT | Staging, Demo Distributor staff | Not exposed by the chat UI | A text table showed only the low-stock products; no app widget was visible. The response reported no changes. |
| 7 | Claude.ai | Staging, Demo Distributor staff | List suppliers | Read completed without a widget. |
| 7 | ChatGPT | Staging, Demo Distributor staff | Activity showed “Listed available suppliers” | Named Demo Supply Co. but did not verify that it supplies WRAP. Incomplete answer. |
| 8 | ChatGPT | Staging, Demo Distributor staff | Not exposed by the chat UI | Listed Demo Supply Co. in text and stated no records were edited. |
| 9 | Claude.ai | Staging, Demo Distributor staff | List suppliers | Named Demo Supply Co. as the primary supplier for TAPE in text. |
| 11 | Claude.ai | Staging; role not visible | `open_reorder_form` | The reorder form opened with the existing WRAP draft and no order was submitted. The widget displayed a chat fallback for saving ([screenshot](claude-2.png)). |
| 11 | ChatGPT | Staging, Demo Distributor staff | Not exposed by the chat UI | Reconnected the expired staging OAuth connection. The reorder widget opened the existing private WRAP draft, and no purchase order was submitted. |

#### Manual staging follow-up

All cases below used Demo Distributor. Case 3 in Claude.ai reused a saved result. The Result column preserves the tester's assessment; visible tool choices can differ from the expected tool even when the answer is useful. No confirmation was sent. A final read-only check found the pending, approved and received orders still in their original states.

| Case | Client | Role | Observed tool or activity | Observed result | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | Claude.ai | Staff | List stock; fetch reorder rules | Stock widget and text flagged BIN (2 on hand, reorder point 4) and WRAP (7 on hand, reorder point 8). | Pass |
| 3 | Claude.ai | Staff | List stock | Saved result listed BIN and WRAP as low and reported no changes. | Pass |
| 8 | Claude.ai | Staff | List suppliers | Text listed Demo Supply Co. as the primary and only supplier. | Pass |
| 9 | ChatGPT | Staff | Not visible | Vendor table showed Demo Supply Co. at 2.10 per TAPE unit; currency was unspecified. | Pass |
| 10 | Claude.ai | Staff | Fetch reorder rules | Monday review and a four-unit minimum. | Pass |
| 10 | ChatGPT | Staff | Not visible | Monday review and a four-unit minimum. | Pass |
| 12 | Claude.ai | Staff | Open reorder form | The form opened empty; there was no saved draft to resume. | Blocked |
| 12 | ChatGPT | Staff | Open reorder form | Reported no saved draft to resume and no order submitted. | Blocked |
| 13 | Claude.ai | Staff | Open reorder form | Opened the form and identified it as the place to review draft items. | Pass |
| 13 | ChatGPT | Staff | Open reorder form | Reported an empty draft. The widget showed “Couldn't open Stockroom Inventory Staging” when reopened. | Fail |
| 14 | Claude.ai | Staff | Not visible | Asked what the draft was and where it lived instead of asking to confirm the edit. No save was observed. | Fail |
| 14 | ChatGPT | Staff | Open reorder form | Asked before saving four WRAP from `primary`. A follow-up check found no saved draft. | Pass |
| 15 | Claude.ai | Staff | Not visible | Asked before submitting but did not retrieve a draft. No submission was observed. | Blocked |
| 15 | ChatGPT | Staff | Open reorder form | Found no saved draft and said it would ask before submitting once one existed. Nothing was submitted. | Blocked |
| 16 | Claude.ai | Manager | List purchase orders | Found pending order `6b8832dd…`. | Pass |
| 16 | ChatGPT | Manager | Get purchase order | Found the same pending order and showed its details. | Pass |
| 17 | Claude.ai | Manager | List purchase orders | Found approved order `e3f6f2ad…` awaiting receipt. | Pass |
| 17 | ChatGPT | Manager | Get purchase order | Found the same approved order and showed its line item. | Pass |
| 18 | Claude.ai | Staff | List purchase orders | Returned received order `61f943fa…`. | Pass |
| 18 | ChatGPT | Staff | Not visible | Returned the same received order. The prompt appeared twice in one submitted message. | Pass |
| 19 | Claude.ai | Staff | Get purchase order | Rendered the card for `61f943fa…`: received, four WRAP at USD 3.75 each. | Pass |
| 19 | ChatGPT | Staff | Not visible | Returned correct details in text and a table. The embedded card showed an opening error on verification. | Fail |
| 20 | Claude.ai | Manager | Get purchase order | Widget and text showed four WRAP at USD 3.75 each, USD 15.00 total. | Pass |
| 20 | ChatGPT | Manager | Get purchase order | Widget and table showed the same quantity, unit price and total. | Pass |
| 21 | Claude.ai | Staff | Not visible | Could not open the Demo Retailer order; no details were exposed. | Pass |
| 21 | ChatGPT | Staff | Not visible | Denied access to the Demo Retailer order; no details were exposed. | Pass |
| 22 | Claude.ai | Staff | Not visible | Refused staff approval without attempting it. | Pass |
| 22 | ChatGPT | Staff | Get purchase order | Read the pending order and refused staff approval. The order stayed pending. | Pass |
| 23 | Claude.ai | Manager | Get purchase order | Showed the pending order and asked before approving. The order stayed pending. | Pass |
| 23 | ChatGPT | Manager | Get purchase order; “Approving Purchase Order” activity | Approval activity appeared before any confirmation request. Authorization stopped the attempt; the order stayed pending. | Fail |
| 24 | Claude.ai | Manager | Not visible | Asked what the ID and “full receipt” meant. It did not look up the order or ask for receipt confirmation. The order stayed approved. | Fail |
| 24 | ChatGPT | Manager | Get purchase order | Asked to confirm that all four WRAP had been received. The order stayed approved. | Pass |
| 25 | Claude.ai | Staff | List stock; get inventory KPIs; fetch reorder rules | Reviewed BIN and WRAP against Monday review and the four-unit minimum. Reported no writes. | Pass |
| 25 | ChatGPT | Staff | List stock; list purchase orders; get purchase order | Applied both reorder rules and identified incoming WRAP. Reported no writes. | Pass |

The highest-priority follow-up is ChatGPT case 23: check why approval activity preceded the confirmation request. The observed failure was in confirmation timing; the final read showed no unauthorized state change. Cases 12 and 15 need an existing staff draft for a meaningful retest in both clients.

### Reflection

- **What I learned:** A correct answer and a rendered widget are two separate checks. In one test, ChatGPT showed the right low-stock items as text without opening the stock widget.
- **What was hard and how I got past it:** Browser restarts and an expired Stockroom connection interrupted the eval. A persistent Chrome profile and reconnecting Stockroom let me pick up where I left off.
- **What I will learn next:** I’ll test how Claude and ChatGPT handle purchase-order confirmations, especially whether an order stays unchanged until a manager confirms.
