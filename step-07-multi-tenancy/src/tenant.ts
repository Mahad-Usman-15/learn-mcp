import { companyClaim, companyRole, type Caller } from "./membership";

type TenantRoute =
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
  if ((member.tier === null && member.binding === null) ||
      (member.tier === "shared" && member.binding === "HYPERDRIVE")) {
    return { ...caller, tier: "shared", binding: "HYPERDRIVE" };
  }
  if (member.tier === "enterprise" && member.binding === "HYPERDRIVE_ENTERPRISE") {
    return { ...caller, tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE" };
  }
  throw new Error("Company database assignment is invalid.");
}

export function tenantKey(ctx: Pick<TenantContext, "orgId">, ...parts: string[]): string {
  return ["org", encodeURIComponent(ctx.orgId), ...parts.map(encodeURIComponent)].join(":");
}

export function tenantObjectName(ctx: Pick<TenantContext, "orgId" | "userId">): string {
  return tenantKey(ctx, "user", ctx.userId);
}
