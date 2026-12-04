import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { Client } from "pg";
import { demonstrateAnomalies, isSeedTarget, migrate, seedCompany } from "./db-admin.mjs";

async function main() {
  const [action, target, orgId, ...extra] = process.argv.slice(2);
  if (!["--dev", "--production"].includes(target) || extra.length) {
    throw new Error("Usage: select --dev or --production after the npm script's -- separator.");
  }
  const production = target === "--production";
  const file = production ? ".env.neon-step-06" : ".env.neon-dev";
  const config = parseEnv(await readFile(new URL(`../${file}`, import.meta.url), "utf8").catch(() => ""));
  const connectionString = config.NEON_ADMIN_URL;
  const endpoint = connectionString && new URL(connectionString).hostname;
  if (!endpoint || endpoint !== config.NEON_EXPECTED_HOST || endpoint.split(".")[0].endsWith("-pooler")) {
    throw new Error(`Set NEON_ADMIN_URL and NEON_EXPECTED_HOST in ${file} for the selected direct endpoint.`);
  }
  if (action === "seed") {
    if (!isSeedTarget(orgId)) {
      throw new Error("Usage: npm run db:seed -- --dev|--production <company-id>");
    }
    // The ID is restricted to ASCII letters, digits, underscores and hyphens before interpolation.
    const result = JSON.parse(execFileSync("npx", [
      "--no-install", "wrangler", "d1", "execute", "AUTH_DB", production ? "--remote" : "--local", "--json",
      "--command", `SELECT id FROM organization WHERE id = '${orgId}'`,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    if (!result[0]?.results?.some(({ id }) => id === orgId)) {
      throw new Error("That company does not exist in the selected Step 06 D1 database.");
    }
  } else if (!["migrate", "anomalies"].includes(action) || orgId !== undefined) {
    throw new Error("Choose db:migrate, db:anomalies, or db:seed.");
  }

  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    const db = { query: (sql, args) => client.query(sql, args), exec: (sql) => client.query(sql) };
    if (action === "migrate") console.log(`Applied ${await migrate(db)} migration(s).`);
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
  const message = /^(Set NEON_ADMIN_URL|Usage:|That company|Choose db:|Applied migration|Migration |The target|Demo data)/.test(error?.message)
    ? error.message : "Database operation failed. Check the target branch, role privileges, and migration state.";
  console.error(message);
  process.exitCode = 1;
}
