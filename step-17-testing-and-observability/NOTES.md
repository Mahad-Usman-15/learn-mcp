Live `/mcp` URL: https://learn-mcp-step-17.mahadusmn07.workers.dev/mcp

## Verification

Step 17 reuses the two Step 15 Hyperdrive configurations. Its four operational tables use forced row-level security in `step17_operations`; its auth database, cache, Durable Objects, queues, and Workflow are separate.

Typecheck, 31 Workers tests, 17 Postgres tests, and retrieval evals passed locally. Retrieval found 10/10 supported answers in the top three and correctly abstained on both unsupported questions. GitHub Actions is configured to rerun these checks on push.

Live checks found each demo company's order through its own database tier, refused the other company's order in both directions, and rejected a Step 15 token. Step 15 still served its event history.

Workers Logs and traces are enabled. The CLI credential returned HTTP 403 for stored telemetry queries. The screenshot set does not include a dashboard trace or a passing GitHub Actions run.

On the first manual settings check (eval case 19), Claude showed only “Settings for the connected company.” After the tool started including the values in the text response, `claude-4.png` and `chatgpt-5.png` show all three values. The redeployed Worker also returned all three in an authenticated Distributor call.

The architecture check passed, then failed as intended when a temporary direct driver import was added to the order tool. The import was removed:

```text
database boundary: src/order-tools.ts:183:import { Client } from "pg";
```

## Evals

`npm run evals -- --validate` checks the 30 choice cases and four live read-only cases without calling Claude. All 30 expected tools and widget URIs also matched the deployed `tools/list`. For a model run, point `MCP_EVAL_URL` and `MCP_EVAL_TOKEN` to a demo connector, set `ANTHROPIC_API_KEY` locally, and run `npm run evals`. Results record tool names and pass/fail without keeping business data. No Claude API key was configured in this environment. The [manual results sheet](evals/manual-results.md) is ready for the first and final passes in Claude and ChatGPT.

The screenshots show both clients finding their own order and refusing the other company's order. They also show the January 2026 orders table and the revenue chart by product. The results sheet records the cases evidenced by the screenshots; the full pass is still pending.

## Reflection

- **What I learned:** A connector can return valid structured data while the chat client displays only its text response. Both responses need to carry the values a user asked for.
- **What was hard and how I got past it:** The first settings check showed a generic sentence. I added the values to the text response, then checked that both clients showed the currency, fiscal-year start and threshold after redeployment.
- **What I’ll learn next:** I’ll match a tool call to its Cloudflare trace and finish the eval pass, checking which tool the client called even when its final answer looks right.
