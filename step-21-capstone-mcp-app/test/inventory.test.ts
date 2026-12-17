import { env, exports } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import worker from "../src/index";
import { resolveTenant, tenantKey } from "../src/tenant";
import { authorize, rpc, rpcResult } from "./client";

it("challenges anonymous MCP calls and publishes issuer metadata", async () => {
  const ctx = createExecutionContext();
  const origin = env.AUTH_ORIGIN;
  const metadata = await worker.fetch(new Request(`${origin}/.well-known/oauth-protected-resource/mcp`), env, ctx);
  expect(metadata.status).toBe(200);
  expect(await metadata.json()).toMatchObject({ resource: `${origin}/mcp` });
  const anonymous = await worker.fetch(new Request(`${origin}/mcp`, { method: "POST" }), env, ctx);
  expect(anonymous.status).toBe(401);
});

it("resolves current roles only from the verified company membership", async () => {
  const now = new Date().toISOString();
  await env.AUTH_DB.batch([
    env.AUTH_DB.prepare('INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,?,?,?)')
      .bind("staff-user", "Staff", "staff@example.test", 1, now, now),
    env.AUTH_DB.prepare("INSERT INTO organization (id,name,slug,createdAt) VALUES (?,?,?,?)")
      .bind("test-company", "Test company", "test-company", now),
    env.AUTH_DB.prepare("INSERT INTO member (id,organizationId,userId,role,createdAt) VALUES (?,?,?,?,?)")
      .bind("test-member", "test-company", "staff-user", "member", now),
  ]);
  const claims = { sub: "staff-user", stockroom_org: "test-company" };
  expect(await resolveTenant(env.AUTH_DB, claims)).toMatchObject({ role: "member" });
  expect(await resolveTenant(env.AUTH_DB, { ...claims, stockroom_org: "other" })).toBeNull();
  await env.AUTH_DB.prepare("UPDATE member SET role='admin' WHERE id='test-member'").run();
  expect(await resolveTenant(env.AUTH_DB, claims)).toMatchObject({ role: "admin" });
});

it("isolates drafts by company and user and rejects stale updates", async () => {
  const first = exports.UserState.getByName(tenantKey({ orgId: "a" }, "user", "staff"));
  const second = exports.UserState.getByName(tenantKey({ orgId: "b" }, "user", "staff"));
  const otherUser = exports.UserState.getByName(tenantKey({ orgId: "a" }, "user", "other"));
  const input = { supplier_id: "primary", items: [{ sku: "WRAP", quantity: 4 }], expected_revision: null };
  const [one, two] = await Promise.all([first.saveDraft(input), first.saveDraft(input)]);
  expect([one, two].filter(Boolean)).toHaveLength(1);
  expect(await second.viewDraft()).toBeNull();
  expect(await otherUser.viewDraft()).toBeNull();
  expect(await first.saveDraft({ ...input, expected_revision: (one ?? two)!.revision })).not.toBeNull();
});

it("requires write scope, rejects changed or replayed confirmation, and stops a demoted manager", async () => {
  const owner = await authorize();
  const readOnly = await authorize(owner.email, owner.orgId, "mcp:tools offline_access");
  const draft = { supplier_id: "primary", items: [{ sku: "WRAP", quantity: 4 }], expected_revision: null };
  const tool = (name: string, args: Record<string, unknown>) => ({ name, arguments: args });
  expect((await rpc(readOnly.access_token, "tools/call", tool("save_reorder_draft", draft))).status).toBe(403);
  const save = await rpcResult(owner.access_token, "tools/call", tool("save_reorder_draft", draft));
  const { revision } = z.object({ result: z.object({ structuredContent: z.object({
    draft: z.object({ revision: z.uuid() }),
  }) }) }).parse(save).result.structuredContent.draft;
  const call = (args: Record<string, unknown>) => rpcResult(owner.access_token, "tools/call",
    tool("submit_purchase_order", { revision, ...args }));
  const challenge = await call({});
  const { confirmation_token } = z.object({ result: z.object({ structuredContent: z.object({
    code: z.literal("confirmation_required"), confirmation_token: z.string(),
  }) }) }).parse(challenge).result.structuredContent;
  const attempt = { confirmation_token, confirmation_text: "SUBMIT ORDER" };
  expect(await call({ ...attempt, confirmation_text: "APPROVE ORDER" }))
    .toMatchObject({ result: { structuredContent: { code: "confirmation_invalid" } } });
  const items = [{ sku: "WRAP", quantity: 4, unit_cost_cents: 375 }];
  // The Postgres suite exercises real SQL. The Worker suite uses this stub to
  // verify when the MCP route reaches the data layer.
  vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
  const query = vi.spyOn(Client.prototype, "query").mockImplementation((async (statement: string) => {
    if (statement.includes("SELECT lines.sku")) return { rows: items };
    if (statement.includes("INSERT INTO inventory.purchase_orders")) return { rowCount: 1, rows: [{ order_id: revision }] };
    if (statement.includes("FROM inventory.purchase_orders o")) return { rows: [{
      order_id: revision, supplier_id: "primary", supplier_name: "Demo Supply", status: "pending", currency: "USD", items,
    }] };
    return { rows: [] };
  }) as Client["query"]);
  try {
    expect(await call(attempt)).toMatchObject({ result: { structuredContent: { order_id: revision, status: "pending" } } });
    query.mockClear();
    expect(await call(attempt)).toMatchObject({ result: { structuredContent: { code: "confirmation_replayed" } } });
    await env.AUTH_DB.prepare("UPDATE member SET role='member' WHERE userId=? AND organizationId=?").bind(owner.userId, owner.orgId).run();
    const refused = await rpcResult(owner.access_token, "tools/call",
      tool("approve_purchase_order", { order_id: revision }));
    expect(refused).toMatchObject({ result: { structuredContent: { code: "forbidden" } } });
    expect(query).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});
