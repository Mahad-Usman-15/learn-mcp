import { exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { findCustomer, findProducts, insertOrderItems } from "../src/sales-queries";
import { tenantObjectName } from "../src/tenant";
import { authorize, callConfirmed, rpcResult } from "./client";

const line = { customer_id: "alder", ordered_on: "2026-01-10", product_id: "wrap", quantity: 2 };
const userState = (orgId: string, userId: string) => exports.UserState.getByName(tenantObjectName({ orgId, userId }));
const call = (token: string, name: string, args: Record<string, unknown> = {}) =>
  rpcResult(token, "tools/call", { name, arguments: args });

it("keeps drafts separate for the same user in two companies and two users in one company", async () => {
  const org = crypto.randomUUID();
  const first = userState(org, "alex");
  const otherCompany = userState(`${org}-other`, "alex");
  const otherUser = userState(org, "sam");
  await Promise.all([first.addToDraft(line), first.addToDraft(line)]);
  expect(await first.viewDraft()).toMatchObject({ items: [{ product_id: "wrap", quantity: 4 }] });
  expect(await otherCompany.viewDraft()).toBeNull();
  expect(await otherUser.viewDraft()).toBeNull();

  await runInDurableObject(first, async (_instance, { storage }) => {
    const draft = await storage.get<object>("draft");
    await storage.put("draft", { ...draft, expires_at: new Date(0).toISOString() });
  });
  expect(await runDurableObjectAlarm(first)).toBe(true);
  await runInDurableObject(first, async (_instance, { storage }) => {
    expect(await storage.get("draft")).toBeUndefined();
  });
});

it("admits exactly 20 simultaneous writes in one rolling minute", async () => {
  const org = crypto.randomUUID();
  const state = userState(org, "alex");
  const attempts = await Promise.all(Array.from({ length: 35 }, () => state.takeWrite()));
  expect(attempts.filter(({ retryAfterMs }) => retryAfterMs === 0)).toHaveLength(20);
  expect(attempts.filter(({ retryAfterMs }) => retryAfterMs > 0 && retryAfterMs <= 60_000)).toHaveLength(15);
  expect(await userState(org, "sam").takeWrite()).toEqual({ retryAfterMs: 0 });
  await runInDurableObject(state, async (_instance, { storage }) => {
    await storage.put("writes", Array(20).fill(Date.now() - 60_001));
  });
  expect(await state.takeWrite()).toEqual({ retryAfterMs: 0 });
});

it("shares the budget between draft and existing write tools without limiting draft reads", async () => {
  const { access_token: token } = await authorize();
  const writes = await Promise.all(Array.from({ length: 20 }, () => call(token, "clear_draft")));
  for (const outcome of writes) {
    expect(outcome).toMatchObject({ result: { structuredContent: { cleared: false } } });
  }
  expect(await call(token, "create_order", {
    customer_id: line.customer_id, ordered_on: line.ordered_on, items: [{ product_id: "wrap", quantity: 2 }],
  })).toMatchObject({
    result: { isError: true, structuredContent: { code: "rate_limited", retry_after_seconds: expect.any(Number) } },
  });
  expect(await call(token, "view_draft")).toMatchObject({ result: { structuredContent: { draft: null } } });
});

it("keeps a populated draft after either initial clear request until it is explicitly confirmed", async () => {
  const { access_token: token } = await authorize();
  expect(await call(token, "add_to_draft", line)).toMatchObject({
    result: { structuredContent: { draft: { draft_id: expect.any(String) } } },
  });
  const before = await call(token, "view_draft");

  const native = await rpcResult(token, "tools/call", { name: "clear_draft", arguments: {} }, {
    elicitation: { form: {} },
  });
  expect(native).toMatchObject({
    result: { resultType: "input_required", inputRequests: { confirm: { method: "elicitation/create" } } },
  });
  expect(await call(token, "view_draft")).toEqual(before);

  expect(await call(token, "clear_draft")).toMatchObject({
    result: { isError: true, structuredContent: { code: "confirmation_required" } },
  });
  expect(await call(token, "view_draft")).toEqual(before);
  expect(await callConfirmed(token, "clear_draft", {}, "DISCARD DRAFT")).toMatchObject({
    result: { structuredContent: { cleared: true } },
  });
  expect(await call(token, "view_draft")).toMatchObject({ result: { structuredContent: { draft: null } } });
});

it("preserves a draft after an uncertain commit and safely returns the original order on retry", async () => {
  const { access_token: token, orgId } = await authorize();
  const conn = vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
  const end = vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
  let inserted = 0;
  let orderId: unknown;
  let loseFirstResponse = true;
  const query = vi.spyOn(Client.prototype, "query").mockImplementation(async (sql: unknown, args?: unknown[]) => {
    if (String(sql).includes("SELECT order_id FROM sales.orders")) {
      expect(args?.[0]).toBe(orgId);
      return { rows: orderId === args?.[1] ? [{ order_id: orderId }] : [] };
    }
    if (sql === findCustomer) return { rows: [{ customer_id: "alder" }] };
    if (sql === findProducts) return { rows: [{ product_id: "wrap", catalog_price: "12.00" }] };
    if (String(sql).includes("INSERT INTO sales.orders")) {
      orderId = args?.[1];
      return { rows: [{ order_id: orderId }] };
    }
    if (sql === insertOrderItems) inserted++;
    if (sql === "COMMIT" && loseFirstResponse) {
      loseFirstResponse = false;
      throw new Error("Connection lost after commit");
    }
    return { rows: [] };
  });
  try {
    await call(token, "add_to_draft", line);
    const view = await call(token, "view_draft");
    const draft = (view as { result: { structuredContent: { draft: { draft_id: string } } } }).result.structuredContent.draft;
    const args = { draft_id: draft.draft_id };
    const submit = () => callConfirmed(token, "submit_draft", args, draft.draft_id);
    expect(await submit()).toMatchObject({
      result: { isError: true, structuredContent: { code: "order_unconfirmed" } },
    });
    expect(await call(token, "view_draft")).toMatchObject({
      result: { structuredContent: { draft: { ...args, pending: true } } },
    });
    expect(await submit()).toMatchObject({ result: { structuredContent: { order_id: args.draft_id, line_count: 1 } } });
    expect(await submit()).toMatchObject({ result: { structuredContent: { order_id: args.draft_id, line_count: 1 } } });
    expect(inserted).toBe(1);
    expect(await call(token, "view_draft")).toMatchObject({ result: { structuredContent: { draft: null } } });
  } finally {
    query.mockRestore();
    end.mockRestore();
    conn.mockRestore();
  }
});
