import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import pg from "pg";

const owner = process.env.INVENTORY_OWNER_DATABASE_URL;
if (!owner) throw new Error("Set INVENTORY_OWNER_DATABASE_URL in an ignored local environment file.");
const sql = await readFile(new URL("../db/001_inventory.sql", import.meta.url), "utf8");
const demo = process.argv.includes("--seed-demo") ? await readFile(new URL("../db/demo.sql", import.meta.url), "utf8") : null;
const hash = createHash("sha256").update(sql).digest("hex");
const client = new pg.Client({ connectionString: owner, connectionTimeoutMillis: 10000 });
try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(215922)");
  await client.query(`CREATE TABLE IF NOT EXISTS public.stockroom_inventory_migrations
    (version text PRIMARY KEY, digest text NOT NULL)`);
  const { rows } = await client.query("SELECT digest FROM public.stockroom_inventory_migrations WHERE version='001'");
  if (rows[0] && rows[0].digest !== hash) throw new Error("Applied inventory migration was edited.");
  if (!rows[0]) {
    await client.query(sql);
    await client.query("INSERT INTO public.stockroom_inventory_migrations VALUES ('001',$1)", [hash]);
  }
  if (demo) {
    for (const company of ["demo-distributor", "demo-retailer"]) {
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [company]);
      await client.query(demo);
    }
  }
  await client.query("COMMIT");
  console.log(rows[0] ? "Inventory migration already applied." : "Inventory migration applied.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
