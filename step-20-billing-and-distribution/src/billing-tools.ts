import { inputRequired, type McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { widgetHtml } from "../dist/widgets";
import { getCaller } from "./membership";
import type { TenantDatabase } from "./database";
import { paidPlan, planUsage } from "./billing-schema";
import { checkUsage, getPlan } from "./billing-store";
import { adminAccess } from "./scopes";
import { error, readOnly, result } from "./sales-tools";
import { createCheckout, stripeConfig } from "./stripe";
import type { TenantContext } from "./tenant";
import type { confirmationCodec } from "./tool-confirmation";

const uri = "ui://stockroom/billing.html";
const urlCapability = z.object({
  "io.modelcontextprotocol/clientCapabilities": z.object({ elicitation: z.object({ url: z.object({}) }) }),
});

export function registerBillingTools(
  server: McpServer, caller: TenantContext, env: Env, inCompany: TenantDatabase,
  stateCodec: ReturnType<typeof confirmationCodec>,
) {
  if (env.BILLING_DIRECTORY_MODE === "true") return;
  registerAppResource(server, "Company plan and usage", uri, {}, async () => ({
    contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: widgetHtml.billing }],
  }));
  registerAppTool(server, "get_my_plan", {
    description: "Show the connected company's current plan and monthly usage. Available even after the monthly limit is reached.",
    inputSchema: z.strictObject({}), outputSchema: planUsage, annotations: readOnly,
    _meta: { ui: { resourceUri: uri } },
  }, async () => {
    try {
      const { allowed: _allowed, ...usage } = await checkUsage(inCompany, caller.orgId);
      return result(`${usage.plan_id}: ${usage.used} of ${usage.monthly_limit} units used in ${usage.month} UTC.`, {
        ...usage, upgrade_available: usage.plan_id === "starter" && caller.role === "admin" && stripeConfig(env) !== null,
      });
    } catch {
      return error("The company plan is temporarily unavailable.", "billing_unavailable");
    }
  });
  server.registerTool("upgrade_company_plan", {
    description: "Start test-mode Stripe Checkout for a company admin who asks to upgrade Starter to Growth or Pro. No card details are handled in chat.",
    inputSchema: z.strictObject({ plan_id: paidPlan }),
    outputSchema: z.object({ checkout_url: z.url().optional(), plan_id: z.string() }),
    annotations: { ...readOnly, readOnlyHint: false, openWorldHint: true },
    scopeChallenge: adminAccess,
  }, async ({ plan_id }, ctx) => {
    if (caller.role !== "admin") return error("Only a company admin can start Checkout.", "forbidden");
    const config = stripeConfig(env);
    if (!config) return error("Stripe test-mode Checkout is not configured.", "billing_unavailable");
    try {
      if (ctx.mcpReq.requestState() !== undefined || ctx.mcpReq.inputResponses !== undefined) {
        const plan = await getPlan(inCompany);
        return result(`Current plan: ${plan.plan_id}. Stripe's verified webhook updates the plan after payment.`, { plan_id: plan.plan_id });
      }
      const created = await createCheckout(inCompany, config, plan_id, env.AUTH_ORIGIN,
        async () => (await getCaller(env.AUTH_DB, caller.userId, caller.orgId))?.role === "admin");
      if ("code" in created) {
        const message = created.code === "subscription_active" ? "Manage the existing subscription in Stripe before starting another."
          : created.code === "checkout_pending" ? "A Checkout session for another plan is still open." : "Company admin access is required.";
        return error(message, created.code);
      }
      if (urlCapability.safeParse(ctx.mcpReq.envelope).success) {
        const requestState = await stateCodec.mint({ plan_id }, ctx);
        return inputRequired({
          requestState,
          inputRequests: { checkout: inputRequired.elicitUrl({ message: "Open Stripe test Checkout. Payment is confirmed there.", url: created.url }) },
        });
      }
      return result(`Open Stripe test Checkout to confirm payment: ${created.url}`, { plan_id, checkout_url: created.url });
    } catch {
      return error("Test Checkout is temporarily unavailable.", "billing_unavailable");
    }
  });
}
