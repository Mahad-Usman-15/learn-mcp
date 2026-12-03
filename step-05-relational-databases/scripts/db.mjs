import { execFileSync } from "node:child_process";
import { Client } from "@neondatabase/serverless";
import { demonstrateAnomalies, grantRead, isSeedTarget, migrate, seedCompany } from "./db-admin.mjs";

async function main() {
  const [action, orgId, d1Mode, ...extra] = process.argv.slice(2);
  const connectionString = process.env.NEON_ADMIN_URL;
  if (!connectionString) throw new Error("Set NEON_ADMIN_URL to the direct admin connection for the intended branch.");
  if (action === "seed") {
    if (!isSeedTarget(orgId) || !["--local", "--remote"].includes(d1Mode) || extra.length) {
      throw new Error("Usage: npm run db:seed -- <company-id> --local|--remote");
    }
    // The ID is restricted to ASCII letters, digits, underscores and hyphens before interpolation.
    const result = JSON.parse(execFileSync("npx", [
      "--no-install", "wrangler", "d1", "execute", "AUTH_DB", d1Mode, "--json",
      "--command", `SELECT id FROM organization WHERE id = '${orgId}'`,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    if (!result[0]?.results?.some(({ id }) => id === orgId)) {
      throw new Error("That company does not exist in the selected Step 05 D1 database.");
    }
  } else if (!["migrate", "grant-read", "anomalies"].includes(action) || orgId !== undefined) {
    throw new Error("Choose db:migrate, db:grant-read, db:anomalies, or db:seed.");
  }

  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    const db = { query: (sql, args) => client.query(sql, args), exec: (sql) => client.query(sql) };
    if (action === "migrate") console.log(`Applied ${await migrate(db)} migration(s).`);
    if (action === "grant-read") {
      await grantRead(db);
      console.log("Granted sales read access to stockroom_sales_reader.");
    }
    if (action === "seed") {
      console.log(await seedCompany(db, orgId) ? "Seeded the selected test company." : "Company is already seeded.");
    }
    if (action === "anomalies") console.log(await demonstrateAnomalies(db));
  } finally {
    await client.end();
  }
}

try {
  await main();
} catch (error) {
  // Do not print driver errors or command output that could contain connection or auth details.
  const message = /^(Set NEON_ADMIN_URL|Usage:|That company|Choose db:|Applied migration|Migration |Create stockroom_sales_reader|The target|Demo data)/.test(error?.message)
    ? error.message : "Database operation failed. Check the target branch, role privileges, and migration state.";
  console.error(message);
  process.exitCode = 1;
}
