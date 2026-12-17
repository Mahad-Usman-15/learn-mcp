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

export async function listCompanies(db: D1Database, userId: string, limit = -1) {
  const { results } = await db.prepare(
    `SELECT organization.id, organization.name FROM organization
     JOIN member ON member.organizationId = organization.id
     WHERE member.userId = ? ORDER BY organization.name, organization.id LIMIT ?`,
  ).bind(userId, limit).all<{ id: string; name: string }>();
  return results;
}

export async function inviteMember(db: D1Database, caller: Caller, email: string) {
  const now = new Date();
  const expires = new Date(now.getTime() + 48 * 60 * 60 * 1000);
  // Authorize in the same statement as the write and reuse an unexpired pending link.
  return db.prepare(
    `INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, createdAt, inviterId)
     SELECT ?1, ?2, ?3, 'member', 'pending', ?4, ?5, ?6
     WHERE EXISTS (
       SELECT 1 FROM member WHERE organizationId = ?2 AND userId = ?6
       AND (instr(',' || role || ',', ',owner,') > 0 OR instr(',' || role || ',', ',admin,') > 0)
     ) AND NOT EXISTS (
       SELECT 1 FROM member JOIN user ON user.id = member.userId
       WHERE member.organizationId = ?2 AND lower(user.email) = ?3
     )
     ON CONFLICT (organizationId, email) WHERE status = 'pending' DO UPDATE SET
       id = CASE WHEN invitation.expiresAt <= ?5 THEN excluded.id ELSE invitation.id END,
       expiresAt = CASE WHEN invitation.expiresAt <= ?5 THEN excluded.expiresAt ELSE invitation.expiresAt END
     RETURNING id, expiresAt`,
  ).bind(crypto.randomUUID(), caller.orgId, email, expires.toISOString(), now.toISOString(), caller.userId)
    .first<{ id: string; expiresAt: string }>();
}

export async function removeMember(db: D1Database, caller: Caller, email: string) {
  // Owners are protected; admins may remove ordinary members and owners may also remove admins.
  return db.prepare(
    `DELETE FROM member AS target
     WHERE target.organizationId = ?1 AND target.userId <> ?2
       AND target.userId IN (SELECT id FROM user WHERE lower(email) = ?3)
       AND instr(',' || target.role || ',', ',owner,') = 0
       AND EXISTS (
         SELECT 1 FROM member AS actor WHERE actor.organizationId = ?1 AND actor.userId = ?2
         AND (instr(',' || actor.role || ',', ',owner,') > 0
           OR (instr(',' || actor.role || ',', ',admin,') > 0
             AND instr(',' || target.role || ',', ',admin,') = 0))
       )
     RETURNING id`,
  ).bind(caller.orgId, caller.userId, email).first<{ id: string }>();
}
