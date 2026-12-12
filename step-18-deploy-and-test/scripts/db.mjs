import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { Client } from "pg";
import { demonstrateAnomalies, isSeedTarget, migrate, seedCompany } from "./db-admin.mjs";

async function main() {
  const [action, target, orgId, ...extra] = process.argv.slice(2);
  if (!["--dev", "--production", "--enterprise", "--all"].includes(target) || extra.length) {
    throw new Error("Usage: select --dev, --production, --enterprise, or --all after the npm script's -- separator.");
  }
  if (target === "--all" && action !== "migrate") throw new Error("Usage: --all is only valid for migrations.");
  if (action === "seed" || action === "embed") {
    if (!isSeedTarget(orgId)) {
      throw new Error(`Usage: npm run ${action === "seed" ? "db:seed" : "embed"} -- --dev|--production|--enterprise <company-id>`);
    }
    const authDb = process.env.STOCKROOM_AUTH_DB_ID;
    if (!authDb) throw new Error("Set STOCKROOM_AUTH_DB_ID to the selected environment's D1 database ID.");
    const result = JSON.parse(execFileSync("cf", [
      "d1", "query", authDb, ...(target === "--dev" ? ["--local"] : []), "-q",
      "--sql", `SELECT id, coalesce(tier, 'shared') AS tier FROM organization
        LEFT JOIN tenants ON tenants.org_id = organization.id WHERE id = ?`, "--params", orgId,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    const expectedTier = target === "--enterprise" ? "enterprise" : "shared";
    if (!result[0]?.results?.some(({ id, tier }) => id === orgId && tier === expectedTier)) {
      throw new Error("That company does not exist in the selected D1 database and tier.");
    }
  } else if (!["migrate", "anomalies"].includes(action) || orgId !== undefined) {
    throw new Error("Choose db:migrate, db:anomalies, db:seed or embed.");
  }
  const files = {
    "--dev": ".env.neon-dev",
    "--production": ".env.neon-step-15",
    "--enterprise": ".env.neon-step-15-enterprise",
  };
  const selected = target === "--all" ? ["--production", "--enterprise"] : [target];
  const destinations = await Promise.all(selected.map(async (alias) => {
    const file = files[alias];
    const config = parseEnv(await readFile(new URL(`../${file}`, import.meta.url), "utf8").catch(() => ""));
    const connectionString = config.NEON_ADMIN_URL;
    const endpoint = connectionString && new URL(connectionString).hostname;
    if (!endpoint || endpoint !== config.NEON_EXPECTED_HOST || endpoint.split(".")[0].endsWith("-pooler")) {
      throw new Error(`Set NEON_ADMIN_URL and NEON_EXPECTED_HOST in ${file} for the selected direct endpoint.`);
    }
    return { alias, endpoint, connectionString };
  }));
  if (destinations.length === 2 && destinations[0].endpoint === destinations[1].endpoint) {
    throw new Error("The target endpoints must differ for the shared and dedicated databases.");
  }

  for (const { alias, connectionString } of destinations) {
    const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
    try {
      await client.connect();
      const db = { query: (sql, args) => client.query(sql, args), exec: (sql) => client.query(sql) };
      if (action === "migrate") console.log(`${alias}: applied ${await migrate(db)} migration(s).`);
      if (action === "seed") {
        console.log(await seedCompany(db, orgId) ? "Seeded the selected test company." : "Company is already seeded.");
      }
      if (action === "embed") {
        const { getWorkersEmbedder } = await import("./embedding-api.mjs");
        const { loadEmbeddings, tenantTransaction } = await import("./load-embeddings.mjs");
        const tier = alias === "--enterprise" ? "enterprise" : "shared";
        const counts = await loadEmbeddings(tenantTransaction(client, orgId), tier, await getWorkersEmbedder());
        console.log(`Loaded ${counts.passages} policy passages and embedded ${counts.products} products for the selected ${tier} company.`);
      }
      if (action === "anomalies") console.log(await demonstrateAnomalies(db));
    } finally {
      await client.end();
    }
  }
}

try {
  await main();
} catch (error) {
  // Do not print driver errors or command output that could contain connection or auth details.
  const message = /^(Set NEON_ADMIN_URL|Set STOCKROOM_AUTH_DB_ID|Set WORKERS_AI_API_TOKEN|Workers AI returned HTTP|Expected \d+ nonzero embeddings|Usage:|That company|Choose db:|Applied migration|Migration |The target|Demo data)/.test(error?.message)
    ? error.message : "Database operation failed. Check the target branch, role privileges, and migration state.";
  console.error(message);
  process.exitCode = 1;
}
