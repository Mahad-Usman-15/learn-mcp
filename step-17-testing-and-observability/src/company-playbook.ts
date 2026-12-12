import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantDatabase } from "./database";
import { error, result } from "./sales-tools";
import type { TenantContext } from "./tenant";
import type { WriteGuard } from "./write-limit";
import { adminAccess } from "./scopes";
import { fallbackConfirmation, type ConfirmAction } from "./tool-confirmation";

const businessText = z.string().trim().min(1).max(240).regex(/^[^\u0000-\u001f\u007f]+$/);
const playbook = z.strictObject({
  monthly_revenue_target_usd: z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/)
    .describe("Monthly revenue target as a plain USD amount, without a currency symbol or commas."),
  product_terms: z.array(z.strictObject({
    product_id: z.string().trim().min(1).max(128).regex(/^[^\u0000-\u001f\u007f]+$/),
    term: businessText,
  })).max(10),
  sign_off_steps: z.array(businessText).max(10),
});

export async function readCompanyPlaybook(inCompany: TenantDatabase) {
  const { rows } = await inCompany((db, orgId) => db.query(`
    SELECT monthly_revenue_target_usd, product_terms, sign_off_steps
    FROM sales.company_playbooks WHERE org_id = $1`, [orgId]));
  return rows.length ? playbook.parse(rows[0]) : null;
}

export function registerPlaybookTool(
  server: McpServer, caller: TenantContext, inCompany: TenantDatabase, checkWrite: WriteGuard, confirm: ConfirmAction,
) {
  server.registerTool("update_company_playbook", {
    scopeChallenge: adminAccess,
    description: "Replace the connected company's monthly USD target, product terms, and sign-off descriptions. " +
      "Company admins only. Ask for confirmation before replacing existing values. Store business facts only.",
    inputSchema: playbook.extend(fallbackConfirmation),
    outputSchema: z.object({ saved: z.literal(true) }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async (input, ctx) => {
    const limited = await checkWrite();
    if (limited) return limited;
    if (caller.role !== "admin") {
      return error("Forbidden (403): this action requires a company admin.", "forbidden");
    }
    const { monthly_revenue_target_usd, product_terms, sign_off_steps } = input;
    const approval = await confirm(ctx, "update_company_playbook",
      `Replace the company playbook with a USD ${monthly_revenue_target_usd} target, ${product_terms.length} terms and ${sign_off_steps.length} sign-off steps.`,
      "REPLACE PLAYBOOK", input);
    if (approval) return approval;
    try {
      await inCompany((db, orgId) => db.query(`
        INSERT INTO sales.company_playbooks (org_id, monthly_revenue_target_usd, product_terms, sign_off_steps)
        VALUES ($1, $2, $3::jsonb, $4::jsonb)
        ON CONFLICT (org_id) DO UPDATE SET
          monthly_revenue_target_usd = EXCLUDED.monthly_revenue_target_usd,
          product_terms = EXCLUDED.product_terms,
          sign_off_steps = EXCLUDED.sign_off_steps
      `, [orgId, monthly_revenue_target_usd, JSON.stringify(product_terms), JSON.stringify(sign_off_steps)]));
      return result("Company playbook saved. Its skill manifest now reflects the saved values.", { saved: true });
    } catch {
      return error("Could not save the company playbook. Try again shortly.", "playbook_unavailable");
    }
  });
}
