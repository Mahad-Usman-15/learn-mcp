import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const cases = JSON.parse(await readFile(new URL("../evals/mcp-cases.json", import.meta.url)));
const existing = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 14, 16, 18, 19, 22, 24, 25, 29]);
const kpi = "ui://stockroom/sales-kpis.html";
const dashboard = [
  ...cases.filter(({ id }) => existing.has(id)),
  ...[
    ["Give me headline sales KPIs for January 2026.", "2026-01-01", "2026-02-01"],
    ["Show the revenue, orders, units and average order value for Q1 2026.", "2026-01-01", "2026-04-01"],
    ["Use KPI cards to show my company's sales for February 2027.", "2027-02-01", "2027-03-01"],
  ].map(([prompt, from, to], index) => ({
    id: 31 + index, prompt, tool: "get_sales_kpis", args: { from, to }, widget: kpi,
  })),
];
assert.equal(dashboard.length, 20);
assert.ok(dashboard.every(({ tool, widget }) => tool && (widget === null || widget.startsWith("ui://"))));
if (process.argv.includes("--validate")) console.log("20 dashboard prompts and expected tools and widgets validated.");
else for (const { id, prompt, tool, args, widget } of dashboard) {
  console.log(`${id}. ${prompt}\n   ${tool} ${JSON.stringify(args)} — ${widget ?? "text"}`);
}
