export interface Caller {
  userId: string;
  orgId: string;
  role: "member" | "admin";
}

export const companyClaim = "stockroom_org";

export function companyRole(role: string): Caller["role"] {
  // Better Auth's organization creator has the built-in owner role.
  return role.split(",").some((value) => value === "owner" || value === "admin") ? "admin" : "member";
}

export async function getCaller(db: D1Database, userId: string, orgId: string): Promise<Caller | null> {
  const member = await db.prepare(
    "SELECT role FROM member WHERE userId = ? AND organizationId = ?",
  ).bind(userId, orgId).first<{ role: string }>();
  if (!member) return null;

  return { userId, orgId, role: companyRole(member.role) };
}

export async function provisionPersonalCompany(db: D1Database, userId: string) {
  const orgId = `personal-${userId}`;
  const createdAt = new Date().toISOString();
  // Batch is atomic. Deterministic IDs let concurrent first connections retry safely.
  await db.batch([
    db.prepare(
      `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    ).bind(orgId, "Personal company", orgId, createdAt),
    db.prepare(
      `INSERT INTO member (id, organizationId, userId, role, createdAt)
       SELECT ?, ?, ?, 'owner', ? WHERE changes() = 1`,
    ).bind(orgId, orgId, userId, createdAt),
  ]);
}

export async function listCompanies(db: D1Database, userId: string) {
  const { results } = await db.prepare(
    `SELECT organization.id, organization.name FROM organization
     JOIN member ON member.organizationId = organization.id
     WHERE member.userId = ? ORDER BY organization.name, organization.id`,
  ).bind(userId).all<{ id: string; name: string }>();
  return results;
}
