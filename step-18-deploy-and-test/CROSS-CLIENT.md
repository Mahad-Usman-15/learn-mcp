# Stockroom cross-client test plan

Run the read checks in Claude web, Claude Desktop, and ChatGPT using the production `/mcp` URL from `NOTES.md`. Use the demo Distributor and Retailer; reconnect to switch company. Exercise mutations in staging on disposable fixtures. Save evidence from each client and record any unsupported extension and its fallback.

| Check | Claude web | Claude Desktop | ChatGPT |
| --- | --- | --- | --- |
| Connect and sign in. `list_my_companies`, `get_company_settings`, `list_company_members` (admin); reconnect without admin and verify member listing is refused. | ☐ | ☐ | ☐ |
| `describe_schema`, `answer_business_question`, `compare_designs`: explain relationships, reproduce a known sales total and flag the city discrepancy. | ☐ | ☐ | ☐ |
| `list_orders`: render the orders table, filter by product, page through a saved cursor. `get_order`: find an own-company order; the other company's ID returns `not_found`. | ☐ | ☐ | ☐ |
| `get_sales_summary`: render a chart grouped by month, then switch grouping; compare widget and text totals. | ☐ | ☐ | ☐ |
| `find_products`, `search_sales_policy`: cite a product ID and policy passage; try an unsupported question and check abstention. `add_policy_document`, `update_company_playbook`: verify admin access, confirmation, and refreshed retrieval for the owning demo company. | ☐ | ☐ | ☐ |
| List and read shared and company skills, check private caching, and confirm the other company cannot read a private file. | ☐ | ☐ | ☐ |
| `open_order_form`: render a blank form; cancel without writing, then use the widget action or `create_order` to submit one synthetic staging order. Look it up and check only one was created. | ☐ | ☐ | ☐ |
| `add_to_draft`, `view_draft`, `clear_draft`, `submit_draft`: add and view a line, decline clear, submit a disposable draft with approval, and verify another user cannot see it. | ☐ | ☐ | ☐ |
| `bulk_import_orders`, `get_import_status`: use a tiny staging CSV with a rejected row; verify confirmation, successful and failed counts, and a different tenant's refusal. | ☐ | ☐ | ☐ |
| `generate_sales_report` if Tasks are offered; otherwise `start_sales_report`. Use `get_report_status` to show the status widget and `approve_report` for the staged approval; match published totals. If unsupported, record the fallback or retry with a shorter range. | ☐ | ☐ | ☐ |
| `list_recent_events`: show a staged order and threshold event from this company; confirm the other company's event is absent. If polling is advertised, resume once from the returned cursor. | ☐ | ☐ | ☐ |
| `update_company_settings`, `invite_member`, `remove_member`: use staging admin credentials; decline confirmation once, then use a disposable invite. Verify settings update and access removal are company-scoped. | ☐ | ☐ | ☐ |

For widgets, confirm the action targets the connected company and the text fallback still works if the host displays no widget. Mark the test with the connector URL, client version, date, and evidence file. Never capture credentials or confirmation state in screenshots.
