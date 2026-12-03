import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

const migrations = new URL("../db/migrations/", import.meta.url);
const demoOrg = "stockroom-demo";
// Parent tables must be copied before the tables that reference them.
const seedTables = {
  "sales.customers": "customer_id, name, email, city",
  "sales.categories": "category_id, name",
  "sales.products": "product_id, category_id, name, catalog_price",
  "sales.orders": "order_id, customer_id, ordered_on",
  "sales.order_items": "order_id, line_no, product_id, quantity, unit_price",
  "staging.flat_sales": `order_id, line_start, ordered_on, customer_id, customer_name, customer_email,
    customer_city, product_ids, product_names, category_ids, category_names, catalog_prices, quantities, sale_prices`,
};

async function inTransaction(db, work) {
  await db.exec("BEGIN");
  try {
    const result = await work();
    await db.exec("COMMIT");
    return result;
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

export async function migrate(db, directory = migrations) {
  const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  if (!files.length || files.some((name, i) =>
    !/^\d{4}_[a-z0-9_]+\.sql$/.test(name) || Number(name.slice(0, 4)) !== i + 1,
  )) {
    throw new Error("Migration files must be numbered consecutively from 0001.");
  }

  let appliedCount = 0;
  for (const name of files) {
    const sql = await readFile(new URL(name, directory), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const applied = await inTransaction(db, async () => {
      // Serialize readers of the ledger as well as writers, including the first run.
      await db.query("SELECT pg_advisory_xact_lock(5005)");
      await db.exec(`
        CREATE SCHEMA IF NOT EXISTS sales_admin;
        CREATE TABLE IF NOT EXISTS sales_admin.schema_migrations (
          filename text PRIMARY KEY,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        );
      `);
      const { rows } = await db.query(
        "SELECT checksum FROM sales_admin.schema_migrations WHERE filename = $1", [name],
      );
      if (rows.length) {
        if (rows[0].checksum !== checksum) throw new Error(`Applied migration changed: ${name}`);
        return false;
      }
      const { rows: newer } = await db.query(
        "SELECT filename FROM sales_admin.schema_migrations WHERE filename >= $1 LIMIT 1", [name.slice(0, 4)],
      );
      if (newer.length) throw new Error(`Migration is out of order or was renamed: ${name}`);
      try {
        await db.exec(sql);
      } catch (error) {
        const state = /^[A-Z0-9]{5}$/.test(error?.code) ? ` (SQLSTATE ${error.code})` : "";
        throw new Error(`Migration ${name} failed${state}. Its changes were rolled back.`, { cause: error });
      }
      await db.query("INSERT INTO sales_admin.schema_migrations (filename, checksum) VALUES ($1, $2)", [name, checksum]);
      return true;
    });
    if (applied) appliedCount++;
  }
  return appliedCount;
}

export async function grantRead(db) {
  await inTransaction(db, async () => {
    const { rows } = await db.query(`
      SELECT rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid) AS restricted
      FROM pg_roles WHERE rolname = 'stockroom_sales_reader'
    `);
    if (!rows[0]?.restricted) throw new Error("Create stockroom_sales_reader as a plain LOGIN role with no memberships.");
    await db.exec(`
      GRANT USAGE ON SCHEMA sales, staging TO stockroom_sales_reader;
      GRANT SELECT ON sales.customers, sales.categories, sales.products, sales.orders,
        sales.order_items, staging.flat_sales, staging.expanded_flat_sales TO stockroom_sales_reader;
    `);
  });
}

export function isSeedTarget(orgId) {
  return typeof orgId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(orgId) && orgId !== demoOrg;
}

export async function seedCompany(db, orgId) {
  if (!isSeedTarget(orgId)) throw new Error("Specify a valid company ID other than the demo company.");
  return inTransaction(db, async () => {
    await db.query("SELECT pg_advisory_xact_lock(5005)");
    await db.exec(`
      CREATE TABLE IF NOT EXISTS sales_admin.demo_seeds (
        org_id text PRIMARY KEY,
        seeded_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const { rows } = await db.query("SELECT 1 FROM sales_admin.demo_seeds WHERE org_id = $1", [orgId]);
    if (rows.length) return false;
    for (const table of Object.keys(seedTables)) {
      const { rows: existing } = await db.query(`SELECT 1 FROM ${table} WHERE org_id = $1 LIMIT 1`, [orgId]);
      if (existing.length) throw new Error("The target already has sales data. Choose an empty test company.");
    }
    const { rows: template } = await db.query("SELECT 1 FROM staging.flat_sales WHERE org_id = $1 LIMIT 1", [demoOrg]);
    if (!template.length) throw new Error("Demo data is missing. Check the database and migrations.");
    for (const [table, columns] of Object.entries(seedTables)) {
      await db.query(`INSERT INTO ${table} (org_id, ${columns})
        SELECT $1, ${columns} FROM ${table} WHERE org_id = $2`, [orgId, demoOrg]);
    }
    await db.query("INSERT INTO sales_admin.demo_seeds (org_id) VALUES ($1)", [orgId]);
    return true;
  });
}

export async function demonstrateAnomalies(db) {
  const update = await db.query(`
    SELECT array_agg(DISTINCT customer_city ORDER BY customer_city) AS recorded_cities
    FROM staging.flat_sales WHERE org_id = $1 AND customer_id = 'alder'
  `, [demoOrg]);
  let insertRejected = false;
  let remainingAfterDelete;
  await db.exec("BEGIN");
  try {
    await db.exec("SAVEPOINT insert_example");
    try {
      await db.query(`
        INSERT INTO staging.flat_sales (org_id, customer_id, customer_name)
        VALUES ($1, 'new-shop', 'New Shop')
      `, [demoOrg]);
    } catch (error) {
      if (error.code !== "23502") throw error;
      insertRejected = true;
      await db.exec("ROLLBACK TO SAVEPOINT insert_example");
    }
    await db.query(`
      DELETE FROM staging.flat_sales WHERE org_id = $1 AND customer_id = 'beacon'
    `, [demoOrg]);
    const { rows } = await db.query(`
      SELECT count(*)::integer AS count FROM staging.flat_sales WHERE org_id = $1 AND customer_id = 'beacon'
    `, [demoOrg]);
    remainingAfterDelete = rows[0].count;
  } finally {
    await db.exec("ROLLBACK");
  }
  return { recordedCities: update.rows[0].recorded_cities, insertRejected, remainingAfterDelete };
}
