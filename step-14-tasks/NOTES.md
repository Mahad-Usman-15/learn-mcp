Live `/mcp` URL: https://learn-mcp-step-14.mahadusmn07.workers.dev/mcp

## How it works

When a client declares `io.modelcontextprotocol/tasks`, `generate_sales_report` returns a task handle that maps to one Cloudflare Workflow run. Poll `tasks/get` to see progress and retrieve the result. Reports spanning more than 12 calendar months, up to 24, need confirmation through `tasks/update`. The first answer is saved in Neon before the Workflow is woken, and membership is rechecked before the answer is used. `tasks/cancel` saves the cancellation and terminates the Workflow. The report still needs a company admin's `approve_report` call before publication.

Clients without Tasks can use `start_sales_report` and `get_report_status` for up to 12 months. Hosts with MCP Apps can display the TaskStatus widget from `get_report_status`. Both database branches, the Hyperdrive configurations, and the Worker resources are separate from Step 13.

## Verification

Typecheck, 26 Workers tests, 16 database tests, and the retrieval evaluation passed. Live MCP checks verified the plain-tool fallback, Tasks capability negotiation, confirmation of an 18-month report, publication and result retrieval, task cancellation, cross-company denials, and the widget resource. The Workers tests checked that cancellation requests terminate the Workflow and that a task whose starter is removed while it waits for confirmation does not continue.

## Claude and ChatGPT

The [MCP client matrix](https://modelcontextprotocol.io/extensions/client-matrix) leaves the Tasks column blank for Claude web and ChatGPT. The server returns a native task only when the connected client advertises the extension.

1. Connect the URL and select **Stockroom Demo Distributor**. The local, ignored `.dev.vars.report-smoke` file has the demo sign-in details.
2. In a Tasks-capable client, ask to generate a report from `2026-01-01` through `2027-07-01` (exclusive) and confirm the larger range when prompted. Ask to show the status widget for that report ID. Once it is awaiting approval, explicitly ask to approve it. Check the finished report. Start another long report and cancel it while it awaits confirmation.
3. In a client without Tasks, ask to start a report from `2026-01-01` through `2027-01-01` (exclusive), check the status, approve it, and check again for the report. Capture the widget or text result the host displays.

`claude.png` and `claude-2.png` show the report being started and published in Claude, with the TaskStatus widget. `chatgpt.png`, `chatgpt-2.png`, and `chatgpt-3.png` show the status widget, approval, and published result in ChatGPT. Both captures use the plain-tool fallback and show USD 101.00 for January 2026. Native Tasks was checked separately with an MCP client that explicitly advertised the extension.

## Reflection

- What I learned: I learned how to put a standard MCP task handle over a Workflow and leave the same report accessible through plain tools.
- What was hard and how I got past it: A confirmation could arrive just as a user lost access or a request was retried. I saved the first answer, checked membership again before using it, and tested that removed users' tasks stop.
- What I will learn next on my own: I will learn when to add events so a client can see meaningful updates without having to poll for them.
