import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { hashPassword } from "better-auth/crypto";

const environment = process.argv[2];
if (!["staging", "production"].includes(environment)) throw new Error("Specify staging or production.");
const sql = (value) => `'${value.replaceAll("'", "''")}'`;
const row = (values) => `(${values.map(sql).join(",")})`;
const now = new Date().toISOString();
const commands = [];
const credentials = [];
for (const [id, label] of [["demo-distributor", "Demo Distributor"], ["demo-retailer", "Demo Retailer"]]) {
  commands.push(`INSERT INTO organization (id,name,slug,createdAt) VALUES ${row([id,label,id,now])};`);
  for (const [role, name] of [["member", "staff"], ["owner", "manager"]]) {
    const userId = `${id}-${name}`;
    const email = `${userId}@example.org`;
    const password = randomBytes(24).toString("base64url");
    credentials.push({ company: id, role: name, email, password });
    commands.push(
      `INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt) VALUES ${row([userId,`${label} ${name}`,email,"1",now,now])};`,
      `INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES ${row([userId,userId,"credential",userId,await hashPassword(password),now,now])};`,
      `INSERT INTO member (id,organizationId,userId,role,createdAt) VALUES ${row([userId,id,userId,role,now])};`,
    );
  }
}
await writeFile(`.dev.vars.${environment}-demo.json`, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600, flag: "wx" });
const statements = commands.map((command) => `${command.slice(0, -1)} ON CONFLICT (id) DO NOTHING;`);
await writeFile(`.dev.vars.${environment}-demo.sql`, `${statements.join("\n")}\n`, { mode: 0o600, flag: "wx" });
console.log(`Wrote ignored ${environment} demo credentials and D1 seed SQL.`);
