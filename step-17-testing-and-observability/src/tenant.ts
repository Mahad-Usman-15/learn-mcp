import { companyClaim, companyRole, type Caller } from "./membership";

export type TenantRoute =
  | { tier: "shared"; binding: "HYPERDRIVE" }
  | { tier: "enterprise"; binding: "HYPERDRIVE_ENTERPRISE" };

export type TenantContext = Caller & TenantRoute;

export interface TenantEnvelope {
  orgId: string;
  userId: string;
  requestId: string;
}

export async function resolveTenant(
  db: D1Database,
  claims: { sub?: unknown; [companyClaim]?: unknown },
): Promise<TenantContext | null> {
  const userId = claims.sub;
  const orgId = claims[companyClaim];
  if (typeof userId !== "string" || !userId || typeof orgId !== "string" || !orgId) return null;

  const member = await db.prepare(
    `SELECT member.role, tenants.tier, tenants.database_binding AS binding
     FROM member LEFT JOIN tenants ON tenants.org_id = member.organizationId
     WHERE member.userId = ? AND member.organizationId = ?`,
  ).bind(userId, orgId).first<{ role: string; tier: string | null; binding: string | null }>();
  if (!member) return null;

  const caller = { orgId, userId, role: companyRole(member.role) };
  // New personal companies start unassigned and use the shared database.
  return { ...caller, ...tenantRoute(member.tier, member.binding) };
}

function tenantRoute(tier: string | null, binding: string | null): TenantRoute {
  if ((tier === null && binding === null) || (tier === "shared" && binding === "HYPERDRIVE")) {
    return { tier: "shared", binding: "HYPERDRIVE" };
  }
  if (tier === "enterprise" && binding === "HYPERDRIVE_ENTERPRISE") {
    return { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE" };
  }
  throw new Error("Company database assignment is invalid.");
}

// A background handler can look up the company route to record a refusal even
// after its original user has lost access. This lookup grants no user authority.
export async function backgroundTenantRoute(db: D1Database, orgId: string): Promise<TenantRoute | null> {
  const company = await db.prepare(`
    SELECT tenants.tier, tenants.database_binding AS binding
    FROM organization LEFT JOIN tenants ON organization.id = tenants.org_id WHERE organization.id = ?
  `).bind(orgId).first<{ tier: string | null; binding: string | null }>();
  return company ? tenantRoute(company.tier, company.binding) : null;
}

export function tenantKey(ctx: Pick<TenantContext, "orgId">, ...parts: string[]): string {
  return ["org", encodeURIComponent(ctx.orgId), ...parts.map(encodeURIComponent)].join(":");
}

export function tenantObjectName(ctx: Pick<TenantContext, "orgId" | "userId">): string {
  return tenantKey(ctx, "user", ctx.userId);
}
