import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getSettings, settingsSchema, updateSettings } from "./company-settings";
import type { TenantDatabase } from "./database";
import { inviteMember, listCompanies, removeMember } from "./membership";
import { error, readOnly, result } from "./sales-tools";
import type { TenantContext } from "./tenant";
import type { WriteGuard } from "./write-limit";
import { adminAccess } from "./scopes";
import { fallbackConfirmation, type ConfirmAction } from "./tool-confirmation";

const empty = z.strictObject({});
const emailInput = z.strictObject({ email: z.email().max(254).transform((email) => email.toLowerCase()) });
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const forbidden = () => ({
  ...result("Forbidden (403): this action requires a company admin.", { code: "forbidden", status: 403 }),
  isError: true,
});

export function registerCompanyTools(
  server: McpServer, ctx: TenantContext, env: Env, inCompany: TenantDatabase, checkWrite: WriteGuard, confirm: ConfirmAction,
) {
  server.registerTool("list_my_companies", {
    description: "List your companies and identify the one connected here. Reconnect to choose a different company.",
    inputSchema: empty,
    outputSchema: z.object({
      companies: z.array(z.object({ name: z.string(), connected: z.boolean() })),
      truncated: z.boolean(),
    }),
    annotations: readOnly,
  }, async () => {
    const companies = await listCompanies(env.AUTH_DB, ctx.userId, 51);
    return result("Reconnect Stockroom Sales to choose a different company.", {
      companies: companies.slice(0, 50).map(({ id, name }) => ({ name, connected: id === ctx.orgId })),
      truncated: companies.length > 50,
    });
  });

  server.registerTool("get_company_settings", {
    description: "Read the currency preference, fiscal year start and sales threshold for the connected company.",
    inputSchema: empty,
    outputSchema: settingsSchema,
    annotations: readOnly,
  }, async () => {
    try {
      const settings = await getSettings(ctx, env.COMPANY_SETTINGS, inCompany);
      return result(
        `Currency preference: ${settings.currency}. Fiscal-year start (MM-DD): ${settings.fiscal_year_start}. ` +
        `Monthly sales threshold: ${settings.sales_threshold} USD.`,
        settings,
      );
    } catch {
      return error("Company settings are temporarily unavailable.", "settings_unavailable");
    }
  });

  server.registerTool("update_company_settings", {
    scopeChallenge: adminAccess,
    description: "Set all three settings for the connected company. Requires a company admin.",
    inputSchema: settingsSchema.extend(fallbackConfirmation),
    outputSchema: settingsSchema.extend({ cache_invalidated: z.boolean() }),
    annotations: { ...write, destructiveHint: true, idempotentHint: true },
  }, async (input, call) => {
    const limited = await checkWrite();
    if (limited) return limited;
    if (ctx.role !== "admin") return forbidden();
    const { currency, fiscal_year_start, sales_threshold } = input;
    const approval = await confirm(call, "update_company_settings",
      `Set currency to ${currency}, fiscal year start to ${fiscal_year_start}, and the sales threshold to ${sales_threshold} USD.`,
      "UPDATE SETTINGS", input);
    if (approval) return approval;
    try {
      const settings = { currency, fiscal_year_start, sales_threshold };
      const cacheInvalidated = await updateSettings(ctx, env.COMPANY_SETTINGS, inCompany, settings);
      return result(cacheInvalidated ? "Company settings saved." : "Settings saved; the cached copy will expire shortly.",
        { ...settings, cache_invalidated: cacheInvalidated });
    } catch {
      return error("Could not confirm the settings update. Read the current settings before retrying.", "settings_unconfirmed");
    }
  });

  server.registerTool("invite_member", {
    scopeChallenge: adminAccess,
    description: "Create a time-limited invitation for an email to join the connected company as a member. " +
      "Admin only. Returns a link for the admin to share privately with the invitee; no email is sent.",
    inputSchema: emailInput,
    outputSchema: z.object({ invitation_url: z.url(), expires_at: z.iso.datetime() }),
    annotations: { ...write, idempotentHint: true },
  }, async ({ email }) => {
    const limited = await checkWrite();
    if (limited) return limited;
    if (ctx.role !== "admin") return forbidden();
    const invitation = await inviteMember(env.AUTH_DB, ctx, email);
    if (!invitation) return error("No invitation created. The recipient may already be a member.", "not_invited");
    const url = new URL("/connect/invitation", env.AUTH_ORIGIN);
    url.searchParams.set("id", invitation.id);
    return result("Share the invitation link privately with the intended recipient.", {
      invitation_url: url.href, expires_at: invitation.expiresAt,
    });
  });

  server.registerTool("remove_member", {
    scopeChallenge: adminAccess,
    description: "Remove a member by email from the connected company only. Admin only. " +
      "Confirm the user's intent before calling; this revokes the member's access on their next request.",
    inputSchema: emailInput.extend(fallbackConfirmation),
    outputSchema: z.object({ removed: z.boolean() }),
    annotations: { ...write, destructiveHint: true, idempotentHint: true },
  }, async (input, call) => {
    const limited = await checkWrite();
    if (limited) return limited;
    if (ctx.role !== "admin") return forbidden();
    const { email } = input;
    const approval = await confirm(call, "remove_member", `Remove ${email} from this company and revoke access.`,
      "REMOVE MEMBER", input);
    if (approval) return approval;
    const removed = await removeMember(env.AUTH_DB, ctx, email);
    if (!removed) return error("No eligible member with that email was removed from this company.", "not_removed");
    return result("Member removed from the connected company.", { removed: true });
  });
}
