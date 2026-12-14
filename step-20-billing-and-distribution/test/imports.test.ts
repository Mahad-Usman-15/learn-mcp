import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { consumeImports, processImportMessage } from "../src/import-consumer";
import { forTenant } from "../src/database";
import { parseImportCsv, validateImportRow } from "../src/import-csv";
import { applyImportRows, findImport } from "../src/import-queries";
import { authorize } from "./client";

const header = "customer_id,ordered_on,product_id,quantity";
const queue = "learn-mcp-step-20-test-order-imports";
const line = ["alder", "2026-12-07", "wrap", "2"];

afterEach(() => vi.restoreAllMocks());

it("checks CSV headers and byte/row limits, and keeps malformed data records for per-row validation", () => {
  const rows = parseImportCsv(`\uFEFF${header}\r\n"alder, shop",2026-12-07,wrap,2\r\nbad,row\r\n`);
  expect(rows).toEqual([["alder, shop", "2026-12-07", "wrap", "2"], ["bad", "row"]]);
  expect(validateImportRow(rows[1], 2)).toEqual({ row_number: 2, failure_reason: "Expected four columns." });
  expect(validateImportRow([...line.slice(0, 3), "2e2"], 3)).toHaveProperty("failure_reason");
  expect(() => parseImportCsv("quantity,product_id\n1,wrap")).toThrow("header");
  expect(() => parseImportCsv(`${header}\n"unterminated`)).toThrow("syntax");
  expect(() => parseImportCsv(`${header}\n${"é".repeat(17_000)}`)).toThrow("32 KiB");
  expect(() => parseImportCsv(`${header}\n${`${line.join(",")}\n`.repeat(501)}`)).toThrow("500");
});

async function delivery(body: object, name = queue) {
  const id = crypto.randomUUID();
  const batch = createMessageBatch(name, [{ id, timestamp: Date.now(), attempts: 1, body }]);
  await consumeImports(batch, env);
  return { id, ...await getQueueResult(batch, createExecutionContext()) };
}

async function fixture() {
  const { orgId, userId } = await authorize();
  const requestId = crypto.randomUUID();
  vi.spyOn(Client.prototype, "connect").mockResolvedValue();
  vi.spyOn(Client.prototype, "end").mockResolvedValue();
  return { orgId, userId, requestId, importId: crypto.randomUUID(), firstRow: 1, rows: [line] };
}

it("acks duplicates and mismatched envelopes, retries transient errors and records dead-letter outcomes", async () => {
  const message = await fixture();
  let completed = false;
  let unavailable = false;
  const writes: unknown[] = [];
  vi.spyOn(Client.prototype, "query").mockImplementation((async (sql: unknown, args: unknown[]) => {
    if (sql === `${findImport} FOR UPDATE`) {
      return { rows: args[2] === message.userId
        ? [{ request_id: message.requestId, row_count: 2, refusal_reason: null }] : [] };
    }
    if (String(sql).includes("SELECT row_number FROM step20_operations.import_rows")) {
      return { rows: completed && args[2] === 1 ? [{ row_number: 1 }] : [] };
    }
    if (sql === applyImportRows) {
      if (unavailable) throw new Error("Temporary database failure");
      writes.push(JSON.parse(String(args[2])));
      if (writes.length === 1) completed = true;
    }
    return { rows: [] };
  }) as Client["query"]);

  for (const body of [message, message, { ...message, requestId: crypto.randomUUID() }, { ...message, userId: "wrong-user" }]) {
    const result = await delivery(body);
    expect(result.explicitAcks).toEqual([result.id]);
  }
  expect(writes).toHaveLength(1);
  unavailable = true;
  const retry = await delivery({ ...message, firstRow: 2 });
  expect(retry.retryMessages).toMatchObject([{ msgId: retry.id }]);
  unavailable = false;
  const dead = await delivery({ ...message, firstRow: 2 }, `${queue}-dlq`);
  expect(dead.explicitAcks).toEqual([dead.id]);
  expect(writes[1]).toEqual([{ row_number: 2, failure_reason: expect.stringContaining("retries") }]);
});

it.each(["demotion", "removal"])("stops a partially completed import after %s during delivery", async (change) => {
  const message = await fixture();
  const orders: unknown[] = [];
  const refusals: unknown[] = [];
  vi.spyOn(Client.prototype, "query").mockImplementation((async (sql: unknown, args: unknown[]) => {
    if (sql === `${findImport} FOR UPDATE`) {
      return { rows: [{ request_id: message.requestId, row_count: 2, refusal_reason: null }] };
    }
    if (String(sql).includes("SELECT row_number FROM step20_operations.import_rows") && args[2] === 2) {
      const revoke = change === "demotion"
        ? "UPDATE member SET role = 'member' WHERE userId = ? AND organizationId = ?"
        : "DELETE FROM member WHERE userId = ? AND organizationId = ?";
      await env.AUTH_DB.prepare(revoke).bind(message.userId, message.orgId).run();
    }
    if (sql === applyImportRows) orders.push(JSON.parse(String(args[2])));
    if (String(sql).startsWith("UPDATE step20_operations.imports")) refusals.push(args[2]);
    return { rows: [] };
  }) as Client["query"]);

  const first = await delivery(message);
  expect(first.explicitAcks).toEqual([first.id]);
  const second = await delivery({ ...message, firstRow: 2 });
  expect(second.explicitAcks).toEqual([second.id]);
  expect(orders).toHaveLength(1);
  expect(refusals).toEqual([expect.stringContaining(change === "removal" ? "no longer a company member" : "no longer has import permission")]);
});

it("records a refusal instead of writing queued orders after the company's paid plan is cancelled", async () => {
  const message = await fixture();
  const started = new Date("2026-12-07T00:00:00Z");
  const query = vi.spyOn(Client.prototype, "query").mockImplementation((async (sql: unknown, args: unknown[]) => {
    if (sql === `${findImport} FOR UPDATE`) {
      return { rows: [{ request_id: message.requestId, row_count: 1, refusal_reason: null, created_at: started }] };
    }
    if (String(sql).includes("step20_operations.company_plans")) {
      expect(args).toEqual([message.orgId, started]);
      return { rowCount: 1, rows: [{ org_id: message.orgId }] };
    }
    return { rows: [] };
  }) as Client["query"]);
  const scoped = forTenant({ orgId: message.orgId, binding: "HYPERDRIVE" }, env);
  await processImportMessage(scoped, async () => null, message, false, true);
  expect(query.mock.calls.some(([sql]) => sql === applyImportRows)).toBe(false);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE step20_operations.imports"),
    [message.orgId, message.importId, expect.stringContaining("plan was cancelled")]);
});
