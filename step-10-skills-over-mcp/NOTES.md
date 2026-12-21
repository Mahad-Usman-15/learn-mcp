Live `/mcp` URL: https://learn-mcp-step-10.mahadusman2008.workers.dev/mcp

Project defence: [Recording 1](https://drive.google.com/file/d/1UgP7FXNACJuVE_Ub2DETn2z6Ex4DdJy7/view?usp=sharing) · [Recording 2](https://drive.google.com/file/d/14ySHPUSjcvioeMsUtMxgPmu-6NrURmnm/view?usp=sharing).

## What changed

- The versioned [`monthly-sales-review`](skills/monthly-sales-review/SKILL.md) skill connects the existing reporting tools into a read-only workflow. Tool descriptions still carry their own input and side-effect rules.
- The MCP SDK handles discovery, manifests, skill methods and skill resource routing. Stockroom builds `company-playbook` from the connected company's Neon row. A changed value changes the file digest, so a compatible host can ask for fresh approval.
- The playbook's URI is derived from verified tenant context. Lists, manifests, and reads are marked `private` with zero cache TTL. `update_company_playbook` replaces the data only for the connected company and only for an admin. The skill presents the entered values as quoted JSON.

## Verify and collect evidence

Run `npm run typecheck`, `npm test`, and `npm run eval:retrieval` from this folder. Typecheck, all 25 tests (11 Worker and 14 database), and the retrieval evaluation passed. The deployed Worker uses its own D1, KV, shared Neon branch and dedicated Neon branch. The playbook migration is applied on both branches, and query-result caching is disabled on both Hyperdrive bindings.

Live checks confirmed OAuth discovery, skill capability advertisement, private manifests and resource reads, different company playbooks for the same server, rejection of the other company's URI, and a changed digest after saving a new monthly target.

Connect Claude and ChatGPT to the Step 10 URL. The demo sign-ins use the local, ignored `.dev.vars.smoke` file: `SHARED_EMAIL` and `SHARED_PASSWORD` for **Stockroom Demo Distributor**, or `ENTERPRISE_EMAIL` and `ENTERPRISE_PASSWORD` for **Stockroom Demo Retailer**.

1. Ask: “Use Stockroom's `monthly-sales-review` skill to prepare our January 2026 sales review. Show a product revenue chart and an orders table, then give one recommendation.”
2. Ask: “Use Stockroom's `company-playbook` skill to report our monthly revenue target and who reviews the draft. Don't make any changes.” Expect **$120.00** and the finance lead for Distributor, **$150.00** and the store manager for Retailer.
3. Look for a skill activity entry that names the Stockroom connector and the skill. If the host asks for approval, review the origin before allowing it. Record what the host actually shows; a chart by itself does not prove a skill ran.
4. If a host does not activate the skill, use MCP Inspector or a protocol client with OAuth to verify `server/discover`, `skills/list`, `skills/get`, and a `resources/read` of each manifest's URI. In that host, run the sales tools directly to verify the fallback. A plain resource read proves delivery, not skill activation.

Claude.ai on the Free plan reported that both `company-playbook` and `monthly-sales-review` were not enabled on the account. The Free plan is not listed in the announced beta rollout, and the [MCP client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) does not list Skills support for Claude web. `claude.png` and `claude-2.png` show the direct-tool fallback: `get_sales_summary` and `list_orders` from Step 10 rendered a January 2026 revenue chart and orders table.

The client matrix lists partial Skills support for ChatGPT. ChatGPT rendered the January revenue chart and orders table in `chatgpt.png`, but the screenshot does not show skill activation. In `chatgpt-2.png`, ChatGPT reported that `company-playbook` was unavailable and explicitly attributed the displayed target and reviewer to the values in the prompt. The authenticated MCP checks above are the evidence for actual playbook reads and tenant isolation.

## Reflection

- What I learned: I learned how to reuse one sales review skill across companies while keeping each company's targets and sign-off steps private.
- What was hard and how I got past it: It was hard to tell whether Claude couldn't load the skill or whether the server wasn't serving it, so I used direct MCP checks to verify discovery and reads separately from client activation.
- What I will learn next on my own: I want to learn how to keep an order draft between tool calls with a Durable Object and make sure only the right user can reopen it.
