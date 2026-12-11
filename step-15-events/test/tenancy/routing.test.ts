import { env } from "cloudflare:workers";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { findCustomer, findProducts, insertOrder, insertOrderItems, listOrders } from "../../src/sales-queries";
import { tenantKey, tenantObjectName } from "../../src/tenant";
import { authorize, rpcResult } from "../client";

it("keeps company keys and per-user object names distinct", () => {
  expect(tenantKey({ orgId: "retailer" }, "settings")).toBe("org:retailer:settings");
  expect(tenantKey({ orgId: "retailer" }, "settings"))
    .not.toBe(tenantKey({ orgId: "distributor" }, "settings"));
  expect(tenantObjectName({ orgId: "retailer", userId: "person" })).toBe("org:retailer:user:person");
  expect(tenantObjectName({ orgId: "a:user:b", userId: "c" }))
    .not.toBe(tenantObjectName({ orgId: "a", userId: "b:user:c" }));
});

it("routes authenticated sales requests to the assigned binding and sets the company in the transaction", async () => {
  const shared = await authorize();
  const enterprise = await authorize();
  await env.AUTH_DB.prepare(
    "INSERT INTO tenants (org_id, tier, database_binding) VALUES (?, 'enterprise', 'HYPERDRIVE_ENTERPRISE')",
  ).bind(enterprise.orgId).run();

  const tenantScope = new WeakMap<Client, unknown>();
  const routed: Array<{ database: string | undefined; company: unknown }> = [];
  const inserts: Array<{ sql: unknown; company: unknown }> = [];
  vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "query").mockImplementation(async function (
    this: Client, statement: unknown, values?: unknown[],
  ) {
    if (statement === "SELECT set_config('app.tenant_id', $1, true)") tenantScope.set(this, values?.[0]);
    if (statement === listOrders) {
      expect(values?.[0]).toBe(tenantScope.get(this));
      routed.push({ database: this.database, company: values?.[0] });
      return { rows: [{
        order_id: this.database === "shared_sales" ? "shared-order" : "enterprise-order",
        ordered_on: "2026-01-10", customer_id: "alder", customer: "Alder",
      }] };
    }
    if (String(statement).includes("WHERE orders.org_id = $1 AND orders.order_id = $2")) {
      expect(values?.[0]).toBe(tenantScope.get(this));
      const orderId = this.database === "shared_sales" ? "shared-order" : "enterprise-order";
      return { rows: values?.[1] === orderId
        ? [{ order_id: orderId, ordered_on: "2026-01-10", customer_id: "alder", customer: "Alder" }]
        : [] };
    }
    if (statement === findCustomer || statement === findProducts ||
        statement === insertOrder || statement === insertOrderItems) {
      expect(values?.[0]).toBe(tenantScope.get(this));
      if (statement === findCustomer) {
        const customer = this.database === "shared_sales" ? "shared-customer" : "enterprise-customer";
        return { rows: values?.[1] === customer ? [{ customer_id: customer }] : [] };
      }
      if (statement === findProducts) return { rows: [{ product_id: "wrap", catalog_price: "12.00" }] };
      inserts.push({ sql: statement, company: values?.[0] });
    }
    return { rows: [] };
  } as Client["query"]);

  try {
    for (const [company, own, foreign] of [
      [shared, "shared-order", "enterprise-order"],
      [enterprise, "enterprise-order", "shared-order"],
    ] as const) {
      const result = await rpcResult(company.access_token, "tools/call", { name: "list_orders" });
      expect(result).toMatchObject({ result: { structuredContent: { orders: [{ order_id: own }], next_cursor: null } } });
      expect(await rpcResult(company.access_token, "tools/call", {
        name: "get_order", arguments: { order_id: own },
      })).toMatchObject({ result: { structuredContent: { order_id: own } } });
      expect(await rpcResult(company.access_token, "tools/call", {
        name: "get_order", arguments: { order_id: foreign },
      })).toMatchObject({ result: { isError: true, structuredContent: { code: "not_found" } } });
    }
    expect(routed).toEqual([
      { database: "shared_sales", company: shared.orgId },
      { database: "enterprise_sales", company: enterprise.orgId },
    ]);
    const args = {
      customer_id: "enterprise-customer", ordered_on: "2026-01-10",
      items: [{ product_id: "wrap", quantity: 1 }],
    };
    const submit = (token: string) => rpcResult(token, "tools/call", { name: "create_order", arguments: args });
    expect(await submit(shared.access_token)).toMatchObject({
      result: { isError: true, structuredContent: { code: "not_found" } },
    });
    expect(inserts).toEqual([]);
    expect(await submit(enterprise.access_token)).toMatchObject({
      result: { structuredContent: { customer_id: args.customer_id, line_count: 1 } },
    });
    expect(inserts).toEqual([
      { sql: insertOrder, company: enterprise.orgId },
      { sql: insertOrderItems, company: enterprise.orgId },
    ]);
  } finally {
    vi.restoreAllMocks();
  }
});
