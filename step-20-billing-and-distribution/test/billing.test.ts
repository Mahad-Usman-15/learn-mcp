import { exports, env } from "cloudflare:workers";
import { createHmac } from "node:crypto";
import { expect, it } from "vitest";
import { billingAction, signableEvent } from "../src/stripe";
import { tenantKey } from "../src/tenant";
import { authorize, rpcResult } from "./client";

it("meters simultaneous calls per company and charges a report retry only once", async () => {
  const first = exports.CompanyUsage.getByName(tenantKey({ orgId: crypto.randomUUID() }));
  const second = exports.CompanyUsage.getByName(tenantKey({ orgId: crypto.randomUUID() }));
  const calls = await Promise.all(Array.from({ length: 20 }, () => first.meter(8, 1)));
  expect(calls.filter(({ allowed }) => allowed)).toHaveLength(8);
  expect((await first.meter(8)).used).toBe(8);
  expect((await second.meter(8)).used).toBe(0);
  expect(await first.meter(30, 20, "run")).toMatchObject({ allowed: true, used: 28 });
  expect(await first.meter(30, 20, "run")).toMatchObject({ allowed: true, used: 28 });
  const recovery = await Promise.all(Array.from({ length: 5 }, () => first.claimEventRecovery()));
  expect(recovery.filter(Boolean)).toHaveLength(1);
  expect(await second.claimEventRecovery()).toBe(true);
});

it("denies a member even if their token has the admin scope", async () => {
  const owner = await authorize();
  const other = await authorize();
  await env.AUTH_DB.prepare(
    "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'member', ?)",
  ).bind(crypto.randomUUID(), owner.orgId, other.userId, new Date().toISOString()).run();
  const member = await authorize(other.email, owner.orgId);
  expect(await rpcResult(member.access_token, "tools/call", {
    name: "upgrade_company_plan", arguments: { plan_id: "growth" },
  })).toMatchObject({ result: { isError: true, structuredContent: { code: "forbidden" } } });
});

it("requires a fresh signature and test-mode event, and ignores caller-controlled company metadata", () => {
  const secret = "whsec_test_fixture";
  const timestamp = 1800000000;
  const body = JSON.stringify({
    id: "evt_test", created: timestamp, livemode: false, type: "checkout.session.completed",
    data: { object: {
      id: "cs_test_a", mode: "subscription", payment_status: "paid", subscription: "sub_test",
      metadata: { company: "other-company" },
    } },
  });
  const digest = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const header = `t=${timestamp},v1=${digest}`;
  const event = signableEvent(body, header, secret, timestamp * 1000);
  expect(event && billingAction(event)).toEqual({ kind: "checkout", ref: "cs_test_a", subscription: "sub_test" });
  expect(signableEvent(body, header, secret, (timestamp + 301) * 1000)).toBeNull();
  expect(signableEvent(body.replace("other-company", "new-company"), header, secret, timestamp * 1000)).toBeNull();
});
