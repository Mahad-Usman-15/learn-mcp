import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { loginDemo } from "./demo-oauth.mjs";
import { mcp, mcpResponse, protocol } from "./mcp-client.mjs";

const url = new URL(process.env.STOCKROOM_RELEASE_URL);
assert.ok(url.protocol === "https:" && url.pathname === "/mcp" && !url.search && !url.hash && !url.username && !url.password);
const origin = url.origin;
const auth = "/api/auth";
const metadataUrl = `${origin}/.well-known/oauth-protected-resource/mcp`;
let metadata;
for (let attempt = 0; attempt < 5; attempt++) {
  metadata = await fetch(metadataUrl, { redirect: "error", signal: AbortSignal.timeout(10000) });
  if (![404, 502, 503].includes(metadata.status) || attempt === 4) break;
  await metadata.body?.cancel();
  await delay(2000);
}
assert.ok(metadata.ok, `OAuth metadata: HTTP ${metadata.status}`);
const resource = await metadata.json();
assert.equal(resource.resource, url.href);
assert.deepEqual(resource.authorization_servers, [`${origin}${auth}`]);
const anonymous = await fetch(url, {
  method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
  headers: { "Content-Type": "application/json", "MCP-Protocol-Version": protocol, "MCP-Method": "tools/list" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
assert.equal(anonymous.status, 401);
console.log("Protected resource metadata and anonymous denial passed.");
if (process.argv.includes("--metadata-only")) process.exit(0);

const fixtures = JSON.parse(process.env.STOCKROOM_RELEASE_FIXTURES);
assert.ok(Array.isArray(fixtures) && fixtures.length === 2);
for (const fixture of fixtures) {
  for (const key of ["email", "password", "company", "order"]) assert.equal(typeof fixture[key], "string");
}
for (const key of ["email", "company", "order"]) {
  assert.ok(fixtures[0][key] !== fixtures[1][key], `Demo fixtures must have distinct ${key} values.`);
}

const tokens = await Promise.all(fixtures.map((fixture) => loginDemo(url, fixture, "Stockroom release check")));
for (const [index, token] of tokens.entries()) {
  const order = (order_id) => mcp(url, token, "tools/call", { name: "get_order", arguments: { order_id } });
  const own = await order(fixtures[index].order);
  assert.ok(!own.isError && own.structuredContent?.order_id === fixtures[index].order, "Own demo order unavailable.");
  const other = await order(fixtures[1 - index].order);
  assert.ok(other.isError && other.structuredContent?.code === "not_found", "Cross-company order was not refused.");
  const admin = await mcpResponse(url, token, "tools/call", { name: "list_company_members", arguments: {} });
  assert.equal(admin.status, 403, "Read-only release token unexpectedly has admin scope.");
}
console.log("Both tenants read their own order; cross-company reads and admin scope were refused.");
if (process.argv.includes("--with-evals")) {
  const child = spawnSync(process.execPath, ["scripts/mcp-evals.mjs"], {
    stdio: "inherit", env: { ...process.env, MCP_EVAL_URL: url.href, MCP_EVAL_TOKEN: tokens[0] },
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}
