import { exports } from "cloudflare:workers";
import type { ServerContext } from "@modelcontextprotocol/server";
import { planDetails } from "./billing-schema";
import type { TenantDatabase } from "./database";
import { tenantKey } from "./tenant";
import { error } from "./sales-tools";
import type { ConfirmAction } from "./tool-confirmation";

export const largeReportUnits = 20;
export const cancelledPlan = "The company plan was cancelled after this job started.";

export function getPlan(inCompany: TenantDatabase) {
  return inCompany(async (db, orgId) => {
    const { rows: [row] } = await db.query(`
      SELECT plan_id, monthly_limit, monthly_price_cents FROM step20_operations.billing_plans
      WHERE plan_id = coalesce((SELECT plan_id FROM step20_operations.company_plans WHERE org_id = $1), 'starter')
    `, [orgId]);
    return planDetails.parse(row);
  });
}

export async function checkUsage(inCompany: TenantDatabase, orgId: string, units = 0, reportId?: string) {
  const plan = await getPlan(inCompany);
  const usage = await exports.CompanyUsage.getByName(tenantKey({ orgId })).meter(plan.monthly_limit, units, reportId);
  return { ...plan, ...usage };
}

export async function authorizeLargeReport(
  ctx: ServerContext, confirm: ConfirmAction, action: string, inCompany: TenantDatabase, orgId: string,
  args: { from: string; to: string; run_id?: string; confirmation_token?: string; confirmation_text?: string },
  runId: string,
) {
  const approval = await confirm(ctx, action,
    `Generate the report from ${args.from} through ${args.to} (exclusive)? It uses ${largeReportUnits} additional monthly units.`,
    "USE REPORT UNITS", args,
  );
  if (approval) return approval;
  const usage = await checkUsage(inCompany, orgId, largeReportUnits, runId);
  return usage.allowed ? null : error(`This report needs ${largeReportUnits} more monthly units. Try a shorter range.`, "plan_limit");
}
