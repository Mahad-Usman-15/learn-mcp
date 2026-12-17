Live MCP URL: https://learn-mcp-step-01.mahadusman2008.workers.dev/mcp

## Run locally

From this folder, install dependencies with `npm install`, then start the Worker with `npm run dev -- --ip 127.0.0.1`. Its local MCP endpoint is `http://127.0.0.1:8787/mcp`.

## Test

Run `npm test` to send 20 concurrent `greet` calls in the Workers runtime and verify that each response contains its own name. Run `npm run typecheck` to regenerate Worker types and check the TypeScript.

## Deploy

Run `npx wrangler login` and complete Cloudflare sign-in in the browser, then run `npm run deploy`. Wrangler deploys the Worker named `learn-mcp-step-01`; the live MCP endpoint is the URL at the top of this file.

## Reflection

- **What I learned:** A remote MCP tool can take a typed input and return a simple result through a Worker’s `/mcp` endpoint.
- **What was hard and how I got past it:** Checking one greeting would not tell me whether requests stayed independent. Testing 20 concurrent calls with different names gave me a way to check that.
- **What I’ll learn next:** I want to learn how tool names, descriptions, and input schemas help a model pick the right tool.
