import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { forTenant, type TenantDatabase } from "./database";
import { limitMcpBody } from "./request-security";
import { backgroundTenantRoute, type TenantRoute } from "./tenant";
import type { paidPlan } from "./billing-schema";
import { applyBillingEvent, type BillingAction } from "./billing-queries";

const checkoutId = /^cs_test_[a-zA-Z0-9_]+$/;
const subscriptionId = /^sub_[a-zA-Z0-9_]+$/;
const eventBody = z.object({
  id: z.string().regex(/^evt_[a-zA-Z0-9_]+$/), type: z.string(), created: z.int().nonnegative(), livemode: z.literal(false),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});
const checkout = z.object({
  id: z.string().regex(checkoutId), url: z.url().refine((url) => new URL(url).origin === "https://checkout.stripe.com"),
  expires_at: z.int().positive(),
});
type StripeEvent = z.infer<typeof eventBody>;
type Plan = z.infer<typeof paidPlan>;
type StripeConfig = { key: string; secret: string; prices: Record<Plan, string> };
type CheckoutStart = { url: string } | { code: "forbidden" | "subscription_active" | "checkout_pending" };

export function stripeConfig(env: Env): StripeConfig | null {
  const { BILLING_STRIPE_KEY: key, BILLING_STRIPE_WEBHOOK: secret } = env;
  const { BILLING_GROWTH_PRICE: growth, BILLING_PRO_PRICE: pro } = env;
  if (!/^(sk|rk)_test_/.test(key) || !/^whsec_/.test(secret) ||
      !/^price_/.test(growth) || !/^price_/.test(pro) || growth === pro) return null;
  return { key, secret, prices: { growth, pro } };
}

export function signableEvent(payload: string, signature: string, secret: string, now = Date.now()) {
  const fields = signature.split(",").map((part) => part.split("=", 2));
  const timestamp = fields.find(([key]) => key === "t")?.[1];
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300) return null;
  const digest = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest();
  const matches = fields.some(([key, value]) => key === "v1" && /^[a-f\d]{64}$/i.test(value ?? "") &&
    timingSafeEqual(digest, Buffer.from(value, "hex")));
  if (!matches) return null;
  try {
    return eventBody.parse(JSON.parse(payload));
  } catch {
    return null;
  }
}

export function createCheckout(
  inCompany: TenantDatabase, config: StripeConfig, plan: Plan, origin: string,
  stillAdmin: () => Promise<boolean>,
): Promise<CheckoutStart> {
  return inCompany<CheckoutStart>(async (db, orgId) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 20))", [orgId]);
    const { rows: [current] } = await db.query<{ plan_id: string }>(
      "SELECT plan_id FROM step20_operations.company_plans WHERE org_id = $1", [orgId],
    );
    if (!await stillAdmin()) return { code: "forbidden" } as const;
    if (current && current.plan_id !== "starter") return { code: "subscription_active" } as const;
    const { rows: [pending] } = await db.query<{ plan_id: string; checkout_url: string }>(`
      SELECT plan_id, checkout_url FROM step20_operations.checkout_sessions
      WHERE org_id = $1 AND expires_at > now() AND NOT EXISTS (
        SELECT 1 FROM step20_operations.company_plans WHERE org_id = $1 AND changed_at > checkout_sessions.created_at
      ) ORDER BY expires_at DESC LIMIT 1
    `, [orgId]);
    if (pending) return pending.plan_id === plan ? { url: pending.checkout_url } : { code: "checkout_pending" } as const;
    const bucket = Math.floor(Date.now() / 300000);
    const key = createHmac("sha256", config.secret).update(`${orgId}:${plan}:${bucket}`).digest("hex");
    const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST", signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${config.key}`, "Idempotency-Key": key,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        mode: "subscription", "line_items[0][price]": config.prices[plan], "line_items[0][quantity]": "1",
        "payment_method_types[0]": "card",
        success_url: `${origin}/billing/return`, cancel_url: `${origin}/billing/return`,
      }),
    });
    if (!response.ok) throw new Error(`Stripe Checkout HTTP ${response.status}`);
    const session = checkout.parse(await response.json());
    await db.query(`
      INSERT INTO step20_operations.checkout_sessions (session_id, org_id, plan_id, checkout_url, expires_at)
      VALUES ($1, $2, $3, $4, to_timestamp($5)) ON CONFLICT (session_id) DO NOTHING
    `, [session.id, orgId, plan, session.url, session.expires_at]);
    return { url: session.url };
  });
}

export function billingAction(event: StripeEvent): BillingAction | null {
  const object = event.data.object;
  if (event.type === "checkout.session.completed" && object.payment_status === "paid" && object.mode === "subscription" &&
      typeof object.id === "string" && checkoutId.test(object.id) &&
      typeof object.subscription === "string" && subscriptionId.test(object.subscription)) {
    return { kind: "checkout", ref: object.id, subscription: object.subscription } as const;
  }
  if ((event.type === "customer.subscription.deleted" ||
      (event.type === "customer.subscription.updated" && ["canceled", "unpaid", "incomplete_expired"].includes(String(object.status)))) &&
      typeof object.id === "string" && subscriptionId.test(object.id)) {
    return { kind: "cancel", ref: object.id, subscription: object.id } as const;
  }
  return null;
}

export async function handleStripeWebhook(request: Request, env: Env) {
  const config = stripeConfig(env);
  if (!config) return new Response("Stripe test mode is not configured.", { status: 503 });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const bounded = await limitMcpBody(request);
  if (bounded.response) return bounded.response;
  const event = signableEvent(await bounded.request.text(), request.headers.get("Stripe-Signature") ?? "", config.secret);
  if (!event) return new Response("Invalid Stripe signature or event.", { status: 400 });
  const action = billingAction(event);
  if (!action) return new Response(null, { status: 204 });
  const lookup = action.kind === "checkout" ? "checkout_company" : "subscription_company";
  const routes = [{ tier: "shared", binding: "HYPERDRIVE" }, { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE" }] as const satisfies readonly TenantRoute[];
  try {
    for (const route of routes) {
      const orgId = await forTenant({ orgId: "stripe-webhook-routing", ...route }, env)(async (db) => {
        const { rows } = await db.query<{ org_id: string | null }>(
          `SELECT step20_operations.${lookup}($1) AS org_id`, [action.ref],
        );
        return rows[0]?.org_id;
      });
      if (!orgId) continue;
      if ((await backgroundTenantRoute(env.AUTH_DB, orgId))?.binding !== route.binding) {
        return new Response("Billing company route is unavailable.", { status: 503 });
      }
      await applyBillingEvent(forTenant({ orgId, ...route }, env), event, action);
      return new Response(null, { status: 204 });
    }
    // A cancellation can arrive before Checkout attaches its subscription.
    return new Response("Billing reference has not been recorded.", { status: 503 });
  } catch {
    return new Response("Billing update is temporarily unavailable.", { status: 503 });
  }
}
