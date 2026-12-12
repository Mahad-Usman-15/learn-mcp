import { env } from "cloudflare:workers";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { authorize, callConfirmed, origin, request, rpc, rpcResult } from "../client";

const call = (token: string, name: string, args: object = {}) =>
  rpcResult(token, "tools/call", { name, arguments: args });
const forbidden = { result: { isError: true, structuredContent: { status: 403 } } };

it("accepts an invitation only for its verified recipient and revokes access on removal", async () => {
  const owner = await authorize();
  const invitee = await authorize();
  const email = invitee.email;
  const invitation = await call(owner.access_token, "invite_member", { email });
  const { invitation_url } = z.object({
    result: z.object({ structuredContent: z.object({ invitation_url: z.url() }) }),
  }).parse(invitation).result.structuredContent;
  expect(await call(owner.access_token, "invite_member", { email })).toMatchObject({
    result: { structuredContent: { invitation_url } },
  });

  const accept = (cookie: string) => request(invitation_url, {
    method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
  });
  expect((await accept(invitee.cookie)).status).toBe(403);
  await env.AUTH_DB.prepare(`UPDATE user SET emailVerified = 1 WHERE id IN (?, ?)`).bind(owner.userId, invitee.userId).run();
  expect((await accept(owner.cookie)).status).toBe(403);
  expect((await accept(invitee.cookie)).status).toBe(200);
  const member = await authorize(email, owner.orgId);
  expect(await call(member.access_token, "list_my_companies")).toMatchObject({
    result: { structuredContent: { companies: expect.arrayContaining([
      expect.objectContaining({ connected: true }), expect.objectContaining({ connected: false }),
    ]) } },
  });
  expect(await call(member.access_token, "invite_member", { email: "other@example.org" })).toMatchObject(forbidden);
  expect(await call(member.access_token, "remove_member", { email: owner.email })).toMatchObject(forbidden);
  expect(await callConfirmed(owner.access_token, "remove_member", { email }, "REMOVE MEMBER")).toMatchObject({
    result: { structuredContent: { removed: true } },
  });
  expect((await rpc(member.access_token, "tools/list")).status).toBe(403);
  expect((await rpc(invitee.access_token, "tools/list")).status).toBe(200);
});

it("caches settings per company, invalidates on update, and denies member updates", async () => {
  const owner = await authorize();
  const other = await authorize();
  await env.AUTH_DB.prepare(
    "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'member', ?)",
  ).bind(crypto.randomUUID(), owner.orgId, other.userId, new Date().toISOString()).run();
  const member = await authorize(other.email, owner.orgId);
  const settings = { currency: "CAD", fiscal_year_start: "04-01", sales_threshold: "250.00" };
  let reads = 0;
  let saved = false;
  vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "query").mockImplementation((async (sql: unknown, args?: unknown[]) => {
    if (String(sql).includes("INSERT INTO sales.company_settings")) {
      expect(args).toEqual([owner.orgId, "CAD", "04-01", "250.00"]);
      saved = true;
    }
    if (String(sql).includes("FROM sales.company_settings")) {
      reads++;
      return { rows: saved && args?.[0] === owner.orgId ? [settings] : [] };
    }
    return { rows: [] };
  }) as Client["query"]);
  try {
    const defaults = { result: { structuredContent: { currency: "USD" } } };
    expect(await call(owner.access_token, "get_company_settings")).toMatchObject(defaults);
    expect(await call(other.access_token, "get_company_settings")).toMatchObject(defaults);
    expect(await call(member.access_token, "get_company_settings")).toMatchObject(defaults);
    expect(reads).toBe(2);
    expect(await call(member.access_token, "update_company_settings", settings)).toMatchObject(forbidden);
    expect(await callConfirmed(owner.access_token, "update_company_settings", settings, "UPDATE SETTINGS")).toMatchObject({
      result: { structuredContent: { ...settings, cache_invalidated: true } },
    });
    expect(await call(member.access_token, "get_company_settings")).toMatchObject({
      result: {
        content: [{
          type: "text",
          text: "Currency preference: CAD. Fiscal-year start (MM-DD): 04-01. Monthly sales threshold: 250.00 USD.",
        }],
        structuredContent: settings,
      },
    });
    expect(await call(other.access_token, "get_company_settings")).toMatchObject(defaults);
    expect(reads).toBe(3);
  } finally {
    vi.restoreAllMocks();
  }
});
