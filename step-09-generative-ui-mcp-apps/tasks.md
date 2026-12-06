# Step 09 tasks: Generative UI with MCP Apps

- [x] Copy Step 08 source and safe configuration; keep its Worker and backing resources separate.
- [x] Bundle React widgets as self-contained `ui://` resources using the standard MCP Apps bridge.
- [x] Link the orders table to `list_orders` and the sales chart to `get_sales_summary`; retain readable text results.
- [x] Add a read-only `open_order_form` tool. Submit the form through the host to `create_order` only after the user presses Create order.
- [ ] Check host theming, empty and error states, and duplicate-submit prevention in the clients.
- [x] Verify widget metadata, resource loading, and tenant isolation through the authenticated MCP endpoint in tests.
- [x] Run the widget build, typecheck, tests, and inherited retrieval evaluation.
- [x] Create a dedicated Step 09 D1 database and settings KV namespace.
- [x] Provision separate Neon targets and Hyperdrive bindings.
- [x] Deploy the dedicated Step 09 Worker and verify the live endpoint, widget resources, and order isolation in both tiers.
- [x] Verify widget rendering in Claude and ChatGPT and save `claude.png` and `chatgpt.png`.
- [x] Submit the order form in ChatGPT and verify the saved order with `get_order`.
- [ ] Exercise order submission in Claude and compare it with ChatGPT.
- [x] Record the live URL and MCP checks in `NOTES.md`.
- [x] Record client evidence and the reflection in `NOTES.md`.
- [ ] Review, commit and tag `step-09-done` in GitHub Desktop, then push to the fork and update the submission.
