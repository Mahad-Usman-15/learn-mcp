Live `/mcp` URL: https://learn-mcp-step-13.mahadusmn07.workers.dev/mcp

## How it works

`start_sales_report` saves an owner-scoped run in Neon and starts a Workflow. The Workflow reads a snapshot of sales in pages, computes exact USD totals, and saves monthly totals and the top ten products and customers. A company admin can approve the run with `approve_report`. The Workflow rechecks the approver and the starter immediately before publishing, and `get_report_status` only returns the published summary to the starter.

The shared Step 12 project hit its Neon branch limit. Step 13 uses a separate shared project with the Distributor demo data copied from Step 12 and a dedicated Retailer branch cloned from Step 12. Both use new Hyperdrive configurations on the second Cloudflare account.

## Verification

Typecheck, 23 Workers tests, 16 database tests, and the retrieval evaluation passed. The live Distributor workflow accepted a repeated start with the same run ID, waited for approval, and published the expected January revenue of `$101.00`. The Retailer session could neither read nor approve the Distributor run. Tests also covered an approver demoted before publication and a starter removed before publication.

## Claude and ChatGPT

Connect the URL with a bootcamp test account. The local, ignored `.dev.vars.report-smoke` file has sign-in details for the seeded demo companies. Choose **Stockroom Demo Distributor** and start a sales report from `2026-01-01` through `2027-01-01` (exclusive). Save the run ID, then ask for its status. When the draft is awaiting approval, explicitly ask to approve that run as a company admin. Check status again and ask for the published summary. In the Cloudflare dashboard, open **Workers & Pages → Workflows → learn-mcp-step-13-sales-report** to see completed steps, wait events, and retry attempts.

`claude.png` and `claude-2.png` show Claude starting the run, checking that it is ready for approval, and displaying the published summary after approval. `chatgpt.png`, `chatgpt-2.png`, and `chatgpt-3.png` show the same flow in ChatGPT. Both clients reported USD 101.00 in January revenue for the Distributor demo.

## Reflection

- What I learned: I learned how a Workflow saves the result of each completed stage and resumes later when a manager approves a report.
- What was hard and how I got past it: The shared Neon project ran out of branches. I moved the demo snapshot into a new shared project and checked that the earlier deployments kept their own database bindings.
- What I will learn next on my own: I will learn how MCP Tasks presents a Workflow's progress and results to clients that support the extension.
