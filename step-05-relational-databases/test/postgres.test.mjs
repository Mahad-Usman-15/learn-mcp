import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { demonstrateAnomalies, grantRead, migrate, seedCompany } from "../scripts/db-admin.mjs";
import { businessQueries, compareCityRevenue } from "../src/sales-queries.ts";

let db;
const demoOrg = "stockroom-demo";
const january = ["2026-01-01", "2026-02-01", 50];
const query = async (sql, orgId = demoOrg) => (await db.query(sql, [orgId, ...january])).rows;

before(async () => {
  db = new PGlite();
  assert.equal(await migrate(db), 4);
});
after(async () => db?.close());

test("migrates a clean database, reconciles all four designs, and skips applied migrations", async () => {
  assert.equal(await migrate(db), 0);
  const measure = (table) => `
    SELECT count(*)::int AS lines, sum(quantity)::int AS units, sum(quantity * unit_price)::text AS revenue
    FROM ${table} WHERE org_id = $1
  `;
  for (const table of ["staging.expanded_flat_sales", "staging.sales_1nf", "staging.order_items_2nf", "sales.order_items"]) {
    assert.deepEqual((await db.query(measure(table), [demoOrg])).rows,
      [{ lines: 48, units: 120, revenue: "1212.00" }]);
  }
  const { rows } = await db.query("SELECT count(*)::int AS rows FROM staging.flat_sales WHERE org_id = $1", [demoOrg]);
  assert.equal(rows[0].rows, 45);
});

test("rolls back a failed migration and refuses changed migration history", async () => {
  const scratch = new PGlite();
  const path = await mkdtemp(join(tmpdir(), "stockroom-migrations-"));
  try {
    const directory = pathToFileURL(`${path}/`);
    const file = new URL("0001_example.sql", directory);
    await writeFile(file, "CREATE TABLE example (id int); SELECT * FROM nonexistent;");
    await assert.rejects(migrate(scratch, directory));
    assert.deepEqual((await scratch.query("SELECT to_regclass('example') AS table")).rows, [{ table: null }]);
    await writeFile(file, "CREATE TABLE example (id int);");
    assert.equal(await migrate(scratch, directory), 1);
    await writeFile(file, "CREATE TABLE example (id text);");
    await assert.rejects(migrate(scratch, directory), /Applied migration changed/);
  } finally {
    await scratch.close();
    await rm(path, { recursive: true });
  }
});

test("answers all ten questions with known January results and exact decimal text", async () => {
  const expected = {
    monthly_revenue: [{ month: "2026-01", revenue: "101.00" }],
    top_products: [
      { product: "Kraft Wrap", revenue: "56.00", units: "5" },
      { product: "Packing Tape", revenue: "25.00", units: "1" },
      { product: "Parts Bin", revenue: "20.00", units: "4" },
    ],
    top_customers: [{ customer: "Alder Market", revenue: "65.00" }, { customer: "Beacon Home", revenue: "36.00" }],
    revenue_by_category: [{ category: "Shipping Supplies", revenue: "81.00" }, { category: "Storage", revenue: "20.00" }],
    revenue_by_city: [{ city: "Portland", revenue: "65.00" }, { city: "Tacoma", revenue: "36.00" }],
    order_count: [{ orders: "3" }],
    average_order_value: [{ average_order_value: "33.67" }],
    units_sold_by_product: [
      { product: "Kraft Wrap", units: "5" }, { product: "Parts Bin", units: "4" }, { product: "Packing Tape", units: "1" },
    ],
    repeat_customers: [{ customer: "Alder Market", orders: "2" }],
    largest_orders: [
      { order_id: "202601-01", ordered_on: "2026-01-01", revenue: "45.00" },
      { order_id: "202601-02", ordered_on: "2026-01-10", revenue: "36.00" },
      { order_id: "202601-03", ordered_on: "2026-01-20", revenue: "20.00" },
    ],
  };
  for (const [name, sql] of Object.entries(businessQueries)) {
    assert.deepEqual(await query(sql), expected[name], name);
    const empty = await query(sql, "empty-company");
    assert.deepEqual(empty, name === "order_count" ? [{ orders: "0" }] : [], name);
  }
  assert.deepEqual((await db.query(businessQueries.top_products, [demoOrg, "2026-01-10", "2026-01-20", 1])).rows,
    [{ product: "Kraft Wrap", revenue: "36.00", units: "3" }]);
});

test("shows the three spreadsheet anomalies and attributes January revenue to the canonical city", async () => {
  assert.deepEqual(await demonstrateAnomalies(db), {
    recordedCities: ["Portland", "Seattle"], insertRejected: true, remainingAfterDelete: 0,
  });
  assert.deepEqual(await query(compareCityRevenue), [{
    flat_total: "101.00", normalized_total: "101.00", city_count: "3", conflict_count: "1",
    cities: [
      { city: "Portland", flat_revenue: "20.00", normalized_revenue: "65.00" },
      { city: "Seattle", flat_revenue: "45.00", normalized_revenue: "0" },
      { city: "Tacoma", flat_revenue: "36.00", normalized_revenue: "36.00" },
    ],
    conflicts: [{ customer: "Alder Market", customer_id: "alder", recorded_cities: ["Portland", "Seattle"], canonical_city: "Portland" }],
  }]);
});

test("seeds once and isolates overlapping company keys, joins, amounts and spreadsheet comparisons", async () => {
  const org = "personal-test";
  assert.equal(await seedCompany(db, org), true);
  assert.equal(await seedCompany(db, org), false);
  await assert.rejects(db.query(`
    INSERT INTO sales.orders VALUES ('another-company', '01', 'alder', '2026-01-01')
  `), { code: "23503" });
  await db.exec(`
    UPDATE sales.customers SET name = 'Other company', city = 'Boise'
      WHERE org_id = 'personal-test' AND customer_id = 'alder';
    UPDATE sales.products SET catalog_price = 999 WHERE org_id = 'personal-test';
    UPDATE sales.order_items SET unit_price = 1 WHERE org_id = 'personal-test' AND order_id = '202601-01' AND line_no = 1;
    UPDATE staging.flat_sales SET sale_prices = '1|25', customer_city = 'Boise'
      WHERE org_id = 'personal-test' AND order_id = '202601-01';
  `);
  assert.deepEqual(await query(businessQueries.monthly_revenue, org), [{ month: "2026-01", revenue: "83.00" }]);
  assert.deepEqual(await query(businessQueries.monthly_revenue), [{ month: "2026-01", revenue: "101.00" }]);
  const [other] = await query(compareCityRevenue, org);
  assert.equal(other.flat_total, "83.00");
  assert.equal(other.normalized_total, "83.00");
  assert.deepEqual(other.conflicts, [
    { customer: "Other company", customer_id: "alder", recorded_cities: ["Boise", "Portland"], canonical_city: "Boise" },
  ]);
  const [original] = await query(compareCityRevenue);
  assert.equal(original.flat_total, "101.00");
  assert.equal(original.conflicts[0].customer, "Alder Market");
});

test("the Worker role can read requested sales data but cannot write or read the migration and seed state", async () => {
  await db.exec("CREATE ROLE stockroom_sales_reader LOGIN");
  await grantRead(db);
  await db.exec("SET ROLE stockroom_sales_reader");
  try {
    assert.deepEqual(await query(businessQueries.monthly_revenue), [{ month: "2026-01", revenue: "101.00" }]);
    assert.equal((await query(compareCityRevenue))[0].flat_total, "101.00");
    await assert.rejects(db.exec("UPDATE sales.orders SET ordered_on = current_date"), { code: "42501" });
    await assert.rejects(db.exec("SELECT * FROM sales_admin.schema_migrations"), { code: "42501" });
    await assert.rejects(db.exec("SELECT * FROM staging.sales_1nf"), { code: "42501" });
  } finally {
    await db.exec("RESET ROLE");
  }
});
