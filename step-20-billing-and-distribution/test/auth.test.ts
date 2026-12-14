import { env } from "cloudflare:workers";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { authorize, callConfirmed, origin, request, resource, rpc, rpcResult } from "./client";
import { findCustomer, findProducts, insertOrder, insertOrderItems, listOrders } from "../src/sales-queries";

it("challenges anonymous and invalid tokens and serves both discovery documents", async () => {
  for (const token of [null, "invalid-token"]) {
    const response = await rpc(token, "tools/list");
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain(
      `resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
    );
  }
  const metadata = await request("/.well-known/oauth-protected-resource/mcp");
  expect(await metadata.json()).toMatchObject({
    resource, authorization_servers: [`${origin}/api/auth`], scopes_supported: ["mcp:tools", "mcp:write", "mcp:admin"],
  });
  const server = await request("/.well-known/oauth-authorization-server/api/auth");
  expect(await server.json()).toMatchObject({
    issuer: `${origin}/api/auth`,
    client_id_metadata_document_supported: true,
    registration_endpoint: `${origin}/api/auth/oauth2/register`,
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: expect.arrayContaining(["none"]),
  });
  expect((await request("/mcp", { headers: { Origin: "https://other.example.org" } })).status).toBe(403);
});

it("pages and records orders through authenticated MCP and rejects company and price overrides", async () => {
  const caller = await authorize();
  const other = await authorize();
  const seen: { sql: string; values: unknown[] }[] = [];
  const companies = new WeakMap<Client, string>();
  let rejectOrderLine = false;
  vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "query").mockImplementation(async function (this: Client, statement: unknown, values?: unknown) {
    const sql = z.string().parse(statement);
    const args = values === undefined ? [] : z.array(z.unknown()).parse(values);
    seen.push({ sql, values: args });
    if (sql.includes("set_config")) {
      companies.set(this, z.string().parse(args[0]));
      return { rows: [] };
    }
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
    expect(companies.get(this)).toBe(args[0]);
    if (sql === listOrders) {
      const rows = args[0] === caller.orgId
        ? ["next", "older"].map((order_id) => ({ order_id, ordered_on: "2026-01-10", customer_id: "alder", customer: "Alder" }))
        : [];
      return { rows: args[6] ? rows.slice(1) : rows };
    }
    if (sql === findCustomer) return { rows: args[0] === caller.orgId && args[1] === "alder" ? [{ customer_id: "alder" }] : [] };
    if (sql === findProducts) return { rows: [{ product_id: "wrap", catalog_price: "12.00" }] };
    if (sql === insertOrderItems && rejectOrderLine) throw new Error("Fixture rejected the line.");
    return { rows: [] };
  } as Client["query"]);

  try {
    const call = (token: string, name: string, args: object) =>
      rpcResult(token, "tools/call", { name, arguments: args });
    const [first, foreign] = await Promise.all([
      call(caller.access_token, "list_orders", { customer_id: "alder", limit: 1 }),
      call(other.access_token, "list_orders", { customer_id: "alder", limit: 1 }),
    ]);
    expect(foreign).toMatchObject({ result: { structuredContent: { orders: [], next_cursor: null } } });
    const firstPage = z.object({ result: z.object({ structuredContent: z.object({
      orders: z.array(z.object({ order_id: z.string() })),
      next_cursor: z.string(),
    }) }) }).parse(first).result.structuredContent;
    expect(firstPage.orders).toEqual([{ order_id: "next" }]);
    expect(await call(caller.access_token, "list_orders", {
      customer_id: "alder", limit: 1, cursor: firstPage.next_cursor,
    })).toMatchObject({ result: { structuredContent: { orders: [{ order_id: "older" }], next_cursor: null } } });
    expect(await call(caller.access_token, "list_orders", {
      customer_id: "changed", cursor: firstPage.next_cursor,
    })).toMatchObject({ result: { isError: true, structuredContent: { code: "invalid_cursor" } } });

    const input = { customer_id: "alder", ordered_on: "2026-01-10", items: [{ product_id: "wrap", quantity: 2 }] };
    const create = (token: string, args: Record<string, unknown>) => callConfirmed(token, "create_order", args, "CREATE ORDER");
    const missing = await create(caller.access_token, { ...input, customer_id: "missing" });
    const inaccessible = await create(other.access_token, input);
    expect(missing).toMatchObject({ result: { isError: true, structuredContent: { code: "not_found" } } });
    const failure = z.object({
      result: z.object({
        isError: z.literal(true), structuredContent: z.object({ code: z.literal("not_found") }),
        content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
      }),
    });
    expect(failure.parse(inaccessible)).toEqual(failure.parse(missing));
    for (const invalid of [
      { ...input, org_id: other.orgId },
      { ...input, items: [{ ...input.items[0], unit_price: "0.01" }] },
      { ...input, items: [{ ...input.items[0], quantity: 0 }] },
    ]) expect(await call(caller.access_token, "create_order", invalid)).toMatchObject({ result: { isError: true } });

    expect(await create(caller.access_token, input)).toMatchObject({
      result: { structuredContent: { customer_id: "alder", ordered_on: "2026-01-10", line_count: 1 } },
    });
    expect(seen.filter(({ sql }) => sql === insertOrder)).toHaveLength(1);
    expect(seen.filter(({ sql }) => sql === insertOrderItems)).toEqual([{
      sql: insertOrderItems, values: [caller.orgId, expect.any(String), ["wrap"], [2], ["12.00"]],
    }]);
    expect(seen.at(-1)?.sql).toBe("COMMIT");

    rejectOrderLine = true;
    expect(await create(caller.access_token, input)).toMatchObject({
      result: { isError: true, structuredContent: { code: "order_unconfirmed" } },
    });
    expect(seen.slice(-3).map(({ sql }) => sql)).toEqual([insertOrder, insertOrderItems, "ROLLBACK"]);
  } finally {
    vi.restoreAllMocks();
  }
});

it("keeps admin access scoped to the connected company and applies membership changes to existing tokens", async () => {
  const admin = await authorize();
  const outsider = await authorize();
  await env.AUTH_DB.prepare(
    "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'member', ?)",
  ).bind(crypto.randomUUID(), admin.orgId, outsider.userId, new Date().toISOString()).run();
  const member = await authorize(outsider.email, admin.orgId);

  const roster = { name: "list_company_members" };
  const forbidden = { result: { isError: true, structuredContent: { status: 403 } } };
  expect(await rpcResult(admin.access_token, "tools/call", roster)).toMatchObject({
    result: { structuredContent: {
      members: expect.arrayContaining([{ name: "Test user", role: "admin" }, { name: "Test user", role: "member" }]),
      truncated: false,
    } },
  });
  expect(await rpcResult(member.access_token, "tools/call", roster)).toMatchObject(forbidden);
  expect(await rpcResult(outsider.access_token, "tools/call", roster)).toMatchObject({
    result: { structuredContent: { members: [{ role: "admin" }] } },
  });

  const refresh = await member.refresh();
  const refreshed = z.object({ access_token: z.string(), refresh_token: z.string() }).parse(await refresh.json());
  expect(refreshed.refresh_token).not.toBe(member.refresh_token);
  expect(await rpcResult(refreshed.access_token, "tools/call", roster)).toMatchObject(forbidden);

  await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE organizationId = ? AND userId = ?")
    .bind(admin.orgId, admin.userId).run();
  expect(await rpcResult(admin.access_token, "tools/call", roster)).toMatchObject(forbidden);
  await env.AUTH_DB.prepare("DELETE FROM member WHERE organizationId = ? AND userId = ?")
    .bind(admin.orgId, member.userId).run();
  expect((await rpc(refreshed.access_token, "tools/list")).status).toBe(403);
  expect((await rpc(outsider.access_token, "tools/list")).status).toBe(200);
});

it("routes every sales read through the company in the verified token", async () => {
  const admin = await authorize();
  const other = await authorize();
  const input = { from: "2026-01-01", to: "2026-02-01" };
  const requests: unknown[][] = [];
  const contexts = new WeakMap<Client, string>();
  vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "query").mockImplementation(async function (this: Client, sql: unknown, values?: unknown) {
    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
    const params = z.array(z.unknown()).parse(values);
    if (String(sql).includes("set_config")) {
      contexts.set(this, z.string().parse(params[0]));
      return { rows: [] };
    }
    expect(contexts.get(this)).toBe(params[0]);
    requests.push(params);
    const amount = params[0] === admin.orgId ? "101.00" : "31.00";
    return { rows: String(sql).includes("expanded_flat_sales")
      ? [{ flat_total: amount, normalized_total: amount, city_count: "1", conflict_count: "0", cities: [], conflicts: [] }]
      : [{ month: "2026-01", revenue: amount }] };
  } as Client["query"]);

  try {
    const listing = z.object({ result: z.object({ tools: z.array(z.object({
      name: z.string(), annotations: z.object({ readOnlyHint: z.boolean() }),
    })) }) }).parse(await rpcResult(admin.access_token, "tools/list"));
    expect(listing.result.tools.map(({ name }) => name).sort()).toEqual([
      "add_policy_document", "add_to_draft", "answer_business_question", "approve_report", "bulk_import_orders", "clear_draft", "compare_designs", "create_order", "describe_schema",
      "find_products", "generate_sales_report", "get_company_settings", "get_import_status", "get_my_plan", "get_order", "get_report_status", "get_sales_kpis", "get_sales_summary", "invite_member", "list_company_members",
      "list_my_companies", "list_orders", "list_recent_events", "open_order_form", "remove_member", "search_sales_policy",
      "start_sales_report", "submit_draft", "update_company_playbook", "update_company_settings", "upgrade_company_plan", "view_draft",
    ]);
    expect(listing.result.tools.filter(({ annotations }) => !annotations.readOnlyHint).map(({ name }) => name).sort())
      .toEqual([
        "add_policy_document", "add_to_draft", "approve_report", "bulk_import_orders", "clear_draft", "create_order", "generate_sales_report", "invite_member", "remove_member",
        "start_sales_report", "submit_draft", "update_company_playbook", "update_company_settings", "upgrade_company_plan",
      ]);
    expect(await rpcResult(admin.access_token, "tools/call", { name: "describe_schema" })).toMatchObject({
      result: { structuredContent: { schema: "sales", tables: expect.arrayContaining([
        expect.objectContaining({ name: "order_items", primaryKey: ["org_id", "order_id", "line_no"] }),
      ]) } },
    });
    for (const [user, amount] of [[admin, "101.00"], [other, "31.00"]] as const) {
      expect(await rpcResult(user.access_token, "tools/call", {
        name: "answer_business_question", arguments: { ...input, question: "monthly_revenue" },
      })).toMatchObject({ result: { structuredContent: { rows: [{ month: "2026-01", revenue: amount }] } } });
      expect(await rpcResult(user.access_token, "tools/call", {
        name: "compare_designs", arguments: input,
      })).toMatchObject({ result: { structuredContent: { flat_total: amount, normalized_total: amount } } });
    }
    expect(await rpcResult(other.access_token, "tools/call", {
      name: "compare_designs", arguments: { ...input, orgId: admin.orgId },
    })).toMatchObject({ result: { isError: true } });
    expect(await rpcResult(admin.access_token, "tools/call", {
      name: "answer_business_question", arguments: { ...input, question: "arbitrary_sql" },
    })).toMatchObject({ result: { isError: true } });
    expect(await rpcResult(admin.access_token, "tools/call", {
      name: "compare_designs", arguments: { from: input.to, to: input.from },
    })).toMatchObject({ result: { isError: true, structuredContent: { code: "invalid_dates" } } });
    expect(requests).toEqual([
      [admin.orgId, input.from, input.to, 13],
      [admin.orgId, input.from, input.to, 12],
      [other.orgId, input.from, input.to, 13],
      [other.orgId, input.from, input.to, 12],
    ]);
  } finally {
    vi.restoreAllMocks();
  }
});
