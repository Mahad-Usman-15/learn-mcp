import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const cases = JSON.parse(await readFile(new URL("../evals/prompts.json", import.meta.url), "utf8"));
const tools = await readFile(new URL("../src/tools.ts", import.meta.url), "utf8");
const routes = await readFile(new URL("../src/request-security.ts", import.meta.url), "utf8");
const screens = new Set(["stock", "reorder", "purchase", "kpis", null]);
assert.equal(cases.length, 25);
assert.equal(new Set(cases.map(([, prompt]) => prompt)).size, cases.length);
for (const [role, prompt, tool, screen] of cases) {
  assert.ok(["staff", "manager"].includes(role) && prompt.length > 10);
  assert.ok(tools.includes(`"${tool}"`) && routes.includes(`"${tool}"`), `Unknown expected tool: ${tool}`);
  assert.ok(screens.has(screen), `Unknown expected screen: ${screen}`);
}
if (process.argv.includes("--validate")) console.log("Validated all 25 role, prompt, tool and screen references.");
else for (const [index, [role, prompt, tool, screen]] of cases.entries()) {
  console.log(`${index + 1}. ${role}: ${prompt}\n   Expected: ${tool}${screen ? ` → ${screen}` : ""}`);
}
