import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { mcp } from "./mcp-client.mjs";

const cases = JSON.parse(await readFile(new URL("../evals/mcp-cases.json", import.meta.url)));
const liveCases = cases.filter((item) => item.live);
const liveTools = new Set(["describe_schema", "list_orders", "answer_business_question", "get_company_settings"]);
assert.equal(cases.length, 30);
assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length);
assert.ok(cases.every(({ prompt, tool, args, widget }) =>
  prompt && /^[a-z_]+$/.test(tool) && args && (widget === null || widget.startsWith("ui://"))));
assert.ok(liveCases.length && liveCases.every(({ tool }) => liveTools.has(tool)));
if (process.argv.includes("--validate")) {
  console.log(`${cases.length} choice cases and ${liveCases.length} read-only connector cases validated.`);
  process.exit(0);
}

const local = await readFile(new URL("../.dev.vars", import.meta.url), "utf8").catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return "";
});
const env = { ...parseEnv(local), ...process.env };
const { ANTHROPIC_API_KEY: key, MCP_EVAL_URL: rawUrl, MCP_EVAL_TOKEN: token } = env;
if (!key || !rawUrl || !token) throw new Error("Set ANTHROPIC_API_KEY, MCP_EVAL_URL, and MCP_EVAL_TOKEN.");
const url = new URL(rawUrl);
assert.ok(url.protocol === "https:" && url.pathname === "/mcp" && !url.username && !url.password && !url.search && !url.hash);
const model = env.ANTHROPIC_MODEL || "claude-haiku-4-5-20251001";
const { tools, nextCursor } = await mcp(url, token, "tools/list");
assert.ok(!nextCursor, "Eval requires the complete tools/list in one page.");
const byName = new Map(tools.map((tool) => [tool.name, tool]));
for (const item of cases) {
  const tool = byName.get(item.tool);
  assert.ok(tool, `Case ${item.id}: missing tool ${item.tool}`);
  assert.equal(tool._meta?.ui?.resourceUri ?? null, item.widget, `Case ${item.id}: widget metadata`);
}
for (const name of liveTools) assert.equal(byName.get(name)?.annotations?.readOnlyHint, true);
const definitions = tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema }));

async function message(prompt, config, live = false) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21",
      ...(live ? { "anthropic-beta": "mcp-client-2025-11-20" } : {}),
    },
    body: JSON.stringify({ model, max_tokens: 1024, messages: [{ role: "user", content: prompt }], ...config }),
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) throw new Error(`Claude API HTTP ${response.status}`);
  return (await response.json()).content;
}

function matches(input, expected) {
  return Object.entries(expected).every(([key, value]) =>
    typeof value === "object" && value !== null && "contains" in value
      ? typeof input?.[key] === "string" && input[key].toLowerCase().includes(value.contains)
      : input?.[key] === value);
}

const results = [];
for (const item of cases) {
  const blocks = await message(item.prompt, { tools: definitions, tool_choice: { type: "any", disable_parallel_tool_use: true } });
  const calls = blocks.filter(({ type }) => type === "tool_use");
  results.push({
    id: item.id, phase: "choice", expected: item.tool, actual: calls.map(({ name }) => name),
    pass: calls.length === 1 && calls[0].name === item.tool && matches(calls[0].input, item.args),
  });
}
for (const item of liveCases) {
  const blocks = await message(item.prompt, {
    mcp_servers: [{ type: "url", name: "stockroom", url: url.href, authorization_token: token }],
    tools: [{
      type: "mcp_toolset", mcp_server_name: "stockroom", default_config: { enabled: false },
      configs: Object.fromEntries([...liveTools].map((name) => [name, { enabled: true }])),
    }],
  }, true);
  const calls = blocks.filter(({ type }) => type === "mcp_tool_use");
  const replies = blocks.filter(({ type }) => type === "mcp_tool_result");
  const pass = calls.some((call) => call.name === item.tool && matches(call.input, item.args) &&
    replies.some((reply) => reply.tool_use_id === call.id && reply.is_error === false))
    && calls.every(({ name }) => liveTools.has(name)) && replies.every(({ is_error }) => is_error === false);
  results.push({ id: item.id, phase: "connector", expected: item.tool, actual: calls.map(({ name }) => name), pass });
}
const choicePassed = results.filter(({ phase, pass }) => phase === "choice" && pass).length;
const livePassed = results.filter(({ phase, pass }) => phase === "connector" && pass).length;
const minimum = Number(env.MCP_EVAL_MIN_PASS_RATE || "0.90");
assert.ok(Number.isFinite(minimum) && minimum > 0 && minimum <= 1);
const lines = results.map(({ id, phase, expected, actual, pass }) =>
  `| ${id} | ${phase} | ${expected} | ${actual.join(", ") || "—"} | ${pass ? "Pass" : "Fail"} |`);
await writeFile(new URL("../evals/automated-results.md", import.meta.url), [
  "# Automated MCP eval results", "", `${new Date().toISOString()} · ${model}`,
  "", `Choice: ${choicePassed}/${cases.length}; live read-only: ${livePassed}/${liveCases.length}.`,
  "", "| Case | Phase | Expected tool | Observed tool | Result |", "| --- | --- | --- | --- | --- |", ...lines, "",
].join("\n"));
console.log(`Choice: ${choicePassed}/${cases.length}; live read-only: ${livePassed}/${liveCases.length}.`);
if (choicePassed / cases.length < minimum || livePassed !== liveCases.length) process.exitCode = 1;
