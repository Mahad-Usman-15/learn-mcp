import { env } from "cloudflare:workers";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { policyQuery } from "../../src/retrieval";
import { authorize, callConfirmed, rpcResult } from "../client";

it("uses the authenticated tenant for cited results, handles abstention, and rejects member writes", async () => {
  const owner = await authorize();
  const external = await authorize();
  await env.AUTH_DB.prepare(
    "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'member', ?)",
  ).bind(crypto.randomUUID(), owner.orgId, external.userId, new Date().toISOString()).run();
  const member = await authorize(external.email, owner.orgId);
  const call = (token: string, name: string, args: object) => rpcResult(token, "tools/call", { name, arguments: args });
  const scope = new WeakMap<Client, unknown>();
  vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
  const query = vi.spyOn(Client.prototype, "query").mockImplementation((async function (
    this: Client, sql: string, values?: unknown[],
  ) {
    if (sql.startsWith("SELECT set_config")) scope.set(this, values?.[0]);
    if (sql === policyQuery) {
      expect(values?.[0]).toBe(scope.get(this));
      expect(JSON.parse(String(values?.[1]))).toHaveLength(1024);
      return { rows: values?.[0] === owner.orgId
        ? [{ document_id: "sales-rules", document: "Owner policy", line: 1, content: "Discount is 10 percent.", similarity: 0.9 }]
        : [] };
    }
    if (sql.includes("FROM sales.products") && values?.[0] === owner.orgId) {
      return { rows: [{ product_id: "wrap", name: "Kraft Wrap", description: "Protects fragile items.", similarity: 0.9 }] };
    }
    return { rows: [] };
  }) as Client["query"]);
  try {
    const input = { query: "New customer discount" };
    expect(await call(owner.access_token, "search_sales_policy", input)).toMatchObject({
      result: {
        content: [{ type: "text", text: expect.stringContaining("Owner policy, line 1: Discount is 10 percent.") }],
        structuredContent: { abstained: false, passages: [{ document: "Owner policy", line: 1 }] },
      },
    });
    expect(await call(external.access_token, "search_sales_policy", input)).toMatchObject({
      result: {
        content: [{ type: "text", text: "The connected company's policies don't cover this question." }],
        structuredContent: { abstained: true, passages: [] },
      },
    });
    expect(await call(owner.access_token, "find_products", { query: "Protect fragile items" })).toMatchObject({
      result: {
        content: [{ type: "text", text: expect.stringContaining("Kraft Wrap (wrap): Protects fragile items.") }],
        structuredContent: { products: [{ product_id: "wrap" }] },
      },
    });
    const document = { document_id: "sales-rules", title: "New rules", rules: "1. Discount is 10 percent." };
    query.mockClear();
    expect(await call(member.access_token, "add_policy_document", document)).toMatchObject({
      result: { isError: true, structuredContent: { status: 403 } },
    });
    expect(query).not.toHaveBeenCalled();
    const save = (args: Record<string, unknown>) => callConfirmed(owner.access_token, "add_policy_document", args, "SAVE POLICY");
    expect(await save({ ...document, rules: "2. Misnumbered." })).toMatchObject({
      result: { isError: true, structuredContent: { code: "invalid_rules" } },
    });
    expect(await save(document)).toMatchObject({
      result: { structuredContent: { document_id: "sales-rules", passage_count: 1 } },
    });
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  } finally {
    vi.restoreAllMocks();
  }
});
