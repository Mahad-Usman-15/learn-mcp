import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { demonstrateAnomalies, migrate, seedCompany } from "../scripts/db-admin.mjs";
import { tenantTransaction } from "../scripts/load-embeddings.mjs";
import { fixtureEmbed, validateEmbeddings } from "../src/embeddings.ts";
import { embedRules, replacePolicy, searchPolicies } from "../src/retrieval.ts";
import { businessQueries, compareCityRevenue, findCustomer, findProducts, insertOrder, insertOrderItems, listOrders, salesKpiTotals } from "../src/sales-queries.ts";
import { applyImportRows, findImport, importCounts, saveImport } from "../src/import-queries.ts";
import { summarizeSales } from "../src/report-sales.ts";
import { findReport, setReportState } from "../src/report-store.ts";
import { pendingEvents, publishEvent, readEvents, recordOrderEvents } from "../src/event-store.ts";
import { applyBillingEvent, planCancelledSince } from "../src/billing-queries.ts";

let db;
const demoOrg = "stockroom-demo";
const january = ["2026-01-01", "2026-02-01", 50];
const query = async (sql, orgId = demoOrg) => (await db.query(sql, [orgId, ...january])).rows;

before(async () => {
  db = new PGlite({ extensions: { vector } });
  assert.equal(await migrate(db), 19);
  for (const org of [demoOrg, "personal-test"]) {
    await db.query("INSERT INTO sales.company_settings VALUES ($1, 'USD', '01-01', 0.00)", [org]);
  }
});
after(async () => db?.close());

test("binds billing to the recorded company, deduplicates events, and ignores a late activation after cancellation", async () => {
  const owner = "billing-owner";
  const outsider = "billing-outsider";
  const started = new Date();
  const company = (id) => (run) => tenantTransaction(db, id)(async (sql) => {
    await sql.query("SET LOCAL ROLE stockroom_sales_connector");
    return run(sql, id);
  });
  const checkout = { kind: "checkout", ref: "cs_test_owner", subscription: "sub_owner" };
  const activation = { id: "evt_paid", created: 100 };
  await company(owner)((sql, id) => sql.query(`
    INSERT INTO step20_operations.checkout_sessions (session_id, org_id, plan_id, checkout_url, expires_at)
    VALUES ($1, $2, 'growth', 'https://checkout.stripe.com/example', now() + interval '1 hour')
  `, [checkout.ref, id]));
  const result = await company(outsider)(async (sql) => ({
    direct: (await sql.query("SELECT org_id FROM step20_operations.checkout_sessions")).rows,
    route: (await sql.query("SELECT step20_operations.checkout_company($1) AS org_id", [checkout.ref])).rows,
  }));
  assert.deepEqual(result, { direct: [], route: [{ org_id: owner }] });
  const plan = (id) => company(id)(async (sql) =>
    (await sql.query("SELECT plan_id, event_created::int FROM step20_operations.company_plans")).rows);
  await applyBillingEvent(company(outsider), activation, checkout);
  assert.deepEqual(await plan(outsider), []);
  await applyBillingEvent(company(owner), activation, checkout);
  await applyBillingEvent(company(owner), { ...activation, created: 900 }, checkout);
  assert.deepEqual(await plan(owner), [{ plan_id: "growth", event_created: 100 }]);
  await applyBillingEvent(company(owner), { id: "evt_cancel", created: 102 }, {
    kind: "cancel", ref: "sub_owner", subscription: "sub_owner",
  });
  await applyBillingEvent(company(owner), { id: "evt_late", created: 101 }, checkout);
  assert.deepEqual(await plan(owner), [{ plan_id: "starter", event_created: 102 }]);
  assert.equal(await company(owner)((sql, id) => planCancelledSince(sql, id, started)), true);
  assert.equal(await company(owner)((sql, id) => planCancelledSince(sql, id, new Date(Date.now() + 3600000))), false);
  assert.equal(await company(outsider)((sql, id) => planCancelledSince(sql, id, started)), false);
});

test("aggregates exact sales KPIs and refuses another company's totals even if the query requests its ID", async () => {
  const dates = ["2026-01-01", "2026-02-01"];
  const forOrg = (orgId, requestedOrg) => tenantTransaction(db, orgId)(async (sql) => {
    await sql.query("SET LOCAL ROLE stockroom_sales_connector");
    return (await sql.query(salesKpiTotals, [requestedOrg, ...dates])).rows[0];
  });
  assert.deepEqual(await forOrg(demoOrg, demoOrg), { orders: "3", units: "10", revenue: "101.00", average_order_value: "33.67" });
  assert.deepEqual(await forOrg("personal-test", demoOrg), { orders: "0", units: "0", revenue: "0.00", average_order_value: "0.00" });
});

test("commits order events atomically, publishes once, and refuses revoked authority", async () => {
  const orgId = "stockroom-event-test";
  await seedCompany(db, orgId);
  const caller = { orgId, userId: "event-actor", role: "admin" };
  const inCompany = (run) => tenantTransaction(db, orgId)(async (sql) => {
    await sql.query("SET LOCAL ROLE stockroom_sales_connector");
    return run(sql, orgId);
  });
  const date = "2030-01-01";
  const save = (orderId, rollback = false) => inCompany(async (sql) => {
    await sql.query(insertOrder, [orgId, orderId, "alder", date]);
    await sql.query(insertOrderItems, [orgId, orderId, ["wrap"], [2], ["10.00"]]);
    await recordOrderEvents(sql, caller, orderId, date);
    if (rollback) throw new Error("roll back");
  });
  await inCompany((sql) => sql.query("INSERT INTO sales.company_settings VALUES ($1, 'USD', '01-01', 15.00)", [orgId]));
  await inCompany((sql) => sql.query(`
    INSERT INTO sales.event_outbox (org_id, user_id, actor_role, request_id, name, data)
    VALUES ($1, $2, $3, $4, 'order.created', '{}')
  `, [orgId, caller.userId, caller.role, randomUUID()]));
  await assert.rejects(save(randomUUID(), true), /roll back/);
  assert.deepEqual(await pendingEvents(inCompany), []);

  const id = randomUUID();
  await save(id);
  const pending = await pendingEvents(inCompany);
  assert.equal(pending.length, 2);
  assert.deepEqual(await readEvents(inCompany, 10), []);
  for (const message of pending) {
    assert.equal(await publishEvent(inCompany, message, async () => caller), "published");
    assert.equal(await publishEvent(inCompany, message, async () => caller), "ignored");
  }
  const events = (await readEvents(inCompany, 10)).map(({ event }) => event);
  assert.equal(events.find(({ name }) => name === "order.created").data.order_id, id);
  assert.deepEqual(events.find(({ name }) => name === "sales.threshold_reached").data, {
    month: "2030-01", total_usd: "20.00", threshold_usd: "15.00",
  });
  await tenantTransaction(db, "personal-test")(async (sql) => {
    await sql.query("SET LOCAL ROLE stockroom_sales_connector");
    assert.deepEqual((await sql.query("SELECT * FROM step20_operations.event_outbox")).rows, []);
  });
  for (const current of [null, { ...caller, role: "member" }]) {
    await save(randomUUID());
    const [message] = await pendingEvents(inCompany);
    assert.equal(await publishEvent(inCompany, message, async () => current), "refused");
  }
  assert.equal((await readEvents(inCompany, 10)).length, 2);
  await inCompany(async (sql) => {
    assert.deepEqual((await sql.query("SELECT position, refused FROM sales.event_outbox")).rows, [
      { position: null, refused: false },
    ]);
  });
});

test("summarizes exact sales totals and hides saved reports from other users and companies", async () => {
  const id = randomUUID();
  const range = { from: "2026-01-01", to: "2026-02-01" };
  const asConnector = (orgId) => (run) => tenantTransaction(db, orgId)(async (sql) => {
    await sql.query("SET LOCAL ROLE stockroom_sales_connector");
    return run(sql, orgId);
  });
  const inCompany = asConnector(demoOrg);
  const summary = await summarizeSales(inCompany, range);
  assert.equal(summary.revenue, "101.00");
  assert.deepEqual(summary.by_month, [{ key: "2026-01", revenue: "101.00" }]);
  assert.deepEqual(summary.top_customers[0], { key: "alder", revenue: "65.00" });
  await inCompany(async (sql, orgId) => {
    await sql.query(`INSERT INTO sales.reports (org_id, report_id, user_id, request_id, from_date, to_date)
      VALUES ($1, $2, $3, $4, $5, $6)`, [orgId, id, "owner", randomUUID(), range.from, range.to]);
  });
  assert.equal(await findReport(inCompany, id, "owner"), undefined);
  await inCompany(async (sql, orgId) => {
    await sql.query(`INSERT INTO step20_operations.reports (org_id, report_id, user_id, request_id, from_date, to_date)
      VALUES ($1, $2, $3, $4, $5, $6)`, [orgId, id, "owner", randomUUID(), range.from, range.to]);
    assert.equal(await setReportState(sql, orgId, id, "queued", "reading_sales"), true);
    assert.equal(await setReportState(sql, orgId, id, "queued", "reading_sales"), false);
    assert.equal(await setReportState(sql, orgId, id, "reading_sales", "awaiting_approval", null, summary), true);
    assert.deepEqual((await sql.query("SELECT status FROM sales.reports WHERE org_id = $1 AND report_id = $2", [orgId, id])).rows,
      [{ status: "queued" }]);
  });
  assert.equal((await findReport(inCompany, id, "owner")).status, "awaiting_approval");
  assert.equal(await findReport(inCompany, id, "other-user"), undefined);
  assert.equal(await findReport(asConnector("other-company"), id, null), undefined);
});

test("imports atomically record successes, validation failures and dead letters under row-level security", async () => {
  const id = randomUUID();
  const user = "import-owner";
  const request = randomUUID();
  const org = "import-demo";
  await seedCompany(db, org);
  await tenantTransaction(db, org)(async (sql) => {
    await sql.query("SET LOCAL ROLE stockroom_sales_connector");
    await sql.query(`INSERT INTO sales.imports (org_id, import_id, user_id, request_id, csv_hash, row_count)
      VALUES ($1, $2, $3, $4, 'earlier-import', 1)`, [org, id, user, randomUUID()]);
    assert.deepEqual((await sql.query(findImport, [org, id, user])).rows, []);
    await sql.query(saveImport, [org, id, user, request, "test-hash", 3]);
    const locked = await sql.query(`${findImport} FOR UPDATE`, [org, id, user]);
    assert.equal(locked.rows[0].request_id, request);
    await sql.query(applyImportRows, [org, id, JSON.stringify([
      { row_number: 1, customer_id: "alder", ordered_on: "2026-12-07", product_id: "wrap", quantity: 2 },
      { row_number: 2, customer_id: "alder", ordered_on: "2026-12-07", product_id: "missing", quantity: 1 },
      { row_number: 3, failure_reason: "Retries exhausted." },
    ])]);
    const items = await sql.query("SELECT quantity FROM sales.order_items WHERE org_id = $1 AND order_id = $2",
      [org, `import-step20-${id}-1`]);
    assert.deepEqual(items.rows, [{ quantity: 2 }]);
    assert.deepEqual((await sql.query(importCounts, [org, id])).rows, [{ rows_done: 1, rows_failed: 2 }]);
    assert.equal((await sql.query(`${findImport} FOR SHARE`, [org, id, "other-user"])).rows.length, 0);
  });
  await tenantTransaction(db, "another-company")(async (sql) => {
    await sql.query("SET LOCAL ROLE stockroom_sales_connector");
    assert.deepEqual((await sql.query(findImport, [org, id, user])).rows, []);
    assert.deepEqual((await sql.query(importCounts, [org, id])).rows, [{ rows_done: 0, rows_failed: 0 }]);
  });
});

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

async function asConnector(orgId, run) {
  await db.exec("SET ROLE stockroom_sales_connector; BEGIN");
  try {
    if (orgId !== null) await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    return await run();
  } finally {
    await db.exec("ROLLBACK; RESET ROLE");
  }
}

test("connector transactions read requested data but cannot alter or inspect admin state", async () => {
  await asConnector(demoOrg, async () => {
    assert.deepEqual(await query(businessQueries.monthly_revenue), [{ month: "2026-01", revenue: "101.00" }]);
    assert.equal((await query(compareCityRevenue))[0].flat_total, "101.00");
  });
  for (const sql of [
    "ALTER TABLE sales.orders ADD COLUMN invalid text", "UPDATE sales.orders SET ordered_on = current_date",
    "SELECT * FROM sales_admin.schema_migrations", "SELECT * FROM staging.sales_1nf",
    "TRUNCATE sales.orders, sales.order_items",
  ]) await asConnector(demoOrg, () => assert.rejects(db.exec(sql), { code: "42501" }));
  const { rows: [role] } = await db.query(`
    SELECT rolbypassrls, rolsuper,
      EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid) AS has_memberships
    FROM pg_roles WHERE rolname = 'stockroom_sales_connector'
  `);
  assert.deepEqual(role, { rolbypassrls: false, rolsuper: false, has_memberships: false });
});

const visibleTables = [
  "sales.customers", "sales.categories", "sales.products", "sales.orders", "sales.order_items", "sales.company_settings",
  "staging.flat_sales", "staging.expanded_flat_sales",
];
const privateTables = ["staging.sales_1nf", "staging.orders_2nf", "staging.order_items_2nf"];

test("data matrix covers business tables, historical views, and forced policies", async () => {
  for (const org of [demoOrg, "personal-test", null]) {
    await asConnector(org, async () => {
      for (const table of visibleTables) {
        const { rows } = await db.query(`SELECT DISTINCT org_id FROM ${table}`);
        assert.deepEqual(rows, org ? [{ org_id: org }] : [], table);
      }
      if (org) {
        for (const sql of Object.values(businessQueries)) {
          assert.deepEqual(await query(sql, org === demoOrg ? "personal-test" : demoOrg),
            sql === businessQueries.order_count ? [{ orders: "0" }] : []);
        }
        assert.equal((await query(compareCityRevenue, org === demoOrg ? "personal-test" : demoOrg))[0].flat_total, "0");
      }
    });
  }
  for (const table of privateTables) {
    await asConnector(demoOrg, () => assert.rejects(db.query(`SELECT * FROM ${table}`), { code: "42501" }));
  }
  await asConnector(demoOrg, async () => {
    const { rowCount } = await db.query("UPDATE sales.company_settings SET currency = 'EUR' WHERE org_id = 'personal-test'");
    assert.equal(rowCount, 0);
  });
  for (const table of [...visibleTables.filter((name) => !name.endsWith("expanded_flat_sales")), ...privateTables]) {
    const { rows: [entry] } = await db.query(`
      SELECT relrowsecurity, relforcerowsecurity,
        has_table_privilege('stockroom_sales_connector', oid, 'TRUNCATE') AS connector_truncate
      FROM pg_class WHERE oid = $1::regclass
    `, [table]);
    assert.equal(entry.relrowsecurity, true, table);
    assert.equal(entry.relforcerowsecurity, true, table);
    assert.equal(entry.connector_truncate, false, table);
    // Read the owner's ACL directly: the test bootstrap role itself is a superuser.
    const { rows } = await db.query(`
      SELECT 1 FROM pg_class AS c CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
      WHERE c.oid = $1::regclass AND acl.grantee = c.relowner AND acl.privilege_type = 'TRUNCATE'
    `, [table]);
    assert.equal(rows.length, 0, table);
  }
  const { rows } = await db.query(`
    SELECT relname FROM pg_class
    WHERE relnamespace IN ('sales'::regnamespace, 'staging'::regnamespace, 'sales_admin'::regnamespace)
      AND relkind IN ('v', 'm') AND has_table_privilege('stockroom_sales_connector', oid, 'SELECT')
      AND NOT (relkind = 'v' AND coalesce(reloptions, '{}') @> ARRAY['security_invoker=true'])
  `);
  assert.deepEqual(rows, []);
  assert.deepEqual((await db.query(`
    SELECT proname FROM pg_proc
    WHERE pronamespace IN ('sales'::regnamespace, 'staging'::regnamespace, 'sales_admin'::regnamespace)
      AND prosecdef AND has_function_privilege('stockroom_sales_connector', oid, 'EXECUTE')
  `)).rows, []);
});

test("a non-superuser table owner is also restricted and context clears on commit and rollback", async () => {
  await db.exec(`
    CREATE ROLE fixture_owner;
    CREATE SCHEMA owner_fixture AUTHORIZATION fixture_owner;
    CREATE TABLE owner_fixture.orders (LIKE sales.orders INCLUDING ALL);
    ALTER TABLE owner_fixture.orders OWNER TO fixture_owner;
    INSERT INTO owner_fixture.orders VALUES ('outside', 'other', 'alder', '2026-01-01');
    CREATE POLICY tenant_rows ON owner_fixture.orders FOR ALL
      USING (org_id = current_setting('app.tenant_id', true))
      WITH CHECK (org_id = current_setting('app.tenant_id', true));
    ALTER TABLE owner_fixture.orders ENABLE ROW LEVEL SECURITY;
    ALTER TABLE owner_fixture.orders FORCE ROW LEVEL SECURITY;
    REVOKE TRUNCATE ON owner_fixture.orders FROM fixture_owner;
    SET ROLE fixture_owner;
  `);
  try {
    for (const end of ["COMMIT", "ROLLBACK"]) {
      await db.exec("BEGIN");
      await db.query("SELECT set_config('app.tenant_id', $1, true)", ["outside"]);
      assert.equal((await db.query("SELECT * FROM owner_fixture.orders")).rows.length, 1);
      await db.exec(end);
      assert.deepEqual((await db.query("SELECT * FROM owner_fixture.orders")).rows, []);
    }
    await assert.rejects(db.exec("TRUNCATE owner_fixture.orders"), { code: "42501" });
  } finally {
    await db.exec("RESET ROLE");
  }
});

test("pgvector policies isolate unfiltered passage searches and cross-company writes", async () => {
  const embedding = JSON.stringify([1, ...Array(1023).fill(0)]);
  for (const org of [demoOrg, "personal-test"]) {
    await db.query("INSERT INTO sales.policy_documents VALUES ($1, 'discounts', 'Discounts')", [org]);
    await db.query("INSERT INTO sales.policy_passages VALUES ($1, 'discounts', 1, $1, $2::vector)", [org, embedding]);
  }

  for (const org of [demoOrg, "personal-test", null]) {
    await asConnector(org, async () => {
      const { rows } = await db.query(
        "SELECT content, line, embedding <=> $1::vector AS distance FROM sales.policy_passages ORDER BY distance",
        [embedding],
      );
      assert.deepEqual(rows, org ? [{ content: org, line: 1, distance: 0 }] : []);
    });
  }

  await asConnector(demoOrg, () => assert.rejects(
    db.query("INSERT INTO sales.policy_passages VALUES ('personal-test', 'discounts', 2, 'other', $1::vector)", [embedding]),
    { code: "42501" },
  ));
  const { rows } = await db.query(`
    SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
    WHERE oid IN ('sales.policy_documents'::regclass, 'sales.policy_passages'::regclass, 'sales.products'::regclass)
    ORDER BY relname
  `);
  assert.deepEqual(rows, ["policy_documents", "policy_passages", "products"].map((relname) => ({
    relname, relrowsecurity: true, relforcerowsecurity: true,
  })));
  const { rows: products } = await db.query(
    "SELECT description FROM sales.products WHERE org_id = $1 AND product_id = 'wrap'", [demoOrg],
  );
  assert.match(products[0].description, /kraft paper/i);
});

test("forced RLS scopes playbook reads and writes to the current company", async () => {
  const write = "INSERT INTO sales.company_playbooks VALUES ($1, $2, '[]'::jsonb, '[]'::jsonb)";
  await db.exec("SET ROLE stockroom_sales_connector");
  try {
    const distributor = tenantTransaction(db, "playbook-distributor");
    const retailer = tenantTransaction(db, "playbook-retailer");
    await distributor((sql) => sql.query(write, ["playbook-distributor", "1000"]));
    await retailer((sql) => sql.query(write, ["playbook-retailer", "2000"]));
    const select = (sql) => sql.query("SELECT monthly_revenue_target_usd FROM sales.company_playbooks");
    assert.deepEqual((await distributor(select)).rows, [{ monthly_revenue_target_usd: "1000" }]);
    assert.deepEqual((await retailer(select)).rows, [{ monthly_revenue_target_usd: "2000" }]);
    assert.deepEqual((await select(db)).rows, []);
    await assert.rejects(distributor((sql) => sql.query(write, ["foreign", "3000"])), { code: "42501" });
    assert.deepEqual((await distributor((sql) => sql.query(
      "UPDATE sales.company_playbooks SET monthly_revenue_target_usd = '99' WHERE org_id = 'playbook-retailer' RETURNING org_id",
    ))).rows, []);
  } finally {
    await db.exec("RESET ROLE");
  }
});

test("policy replacement rolls back the title and passages when a vector insert fails", async () => {
  const doc = { document_id: "replacement", title: "Original", rules: "1. Prepaid orders ship on Friday.\n2. Delivery is free." };
  const passages = await embedRules(doc.rules, fixtureEmbed);
  const [query] = await fixtureEmbed(["Prepaid orders ship on Friday."]);
  await assert.rejects(embedRules("2. Misnumbered rule.", fixtureEmbed), RangeError);
  assert.throws(() => validateEmbeddings({ data: [[1, 2]] }, 1), /1024/);
  await db.exec("SET ROLE stockroom_sales_connector");
  try {
    const inCompany = tenantTransaction(db, demoOrg);
    await replacePolicy(inCompany, doc, passages);
    await assert.rejects(replacePolicy(inCompany, { ...doc, title: "Broken" }, [
      { ...passages[0], embedding: "[1,2]" },
    ]));
    assert.deepEqual((await searchPolicies(inCompany, query, -1))
      .filter(({ document_id }) => document_id === doc.document_id)
      .map(({ document, line }) => [document, line]), [["Original", 1], ["Original", 2]]);
    await replacePolicy(inCompany, { ...doc, title: "Updated" }, passages.slice(0, 1));
    assert.deepEqual((await searchPolicies(inCompany, query, -1))
      .filter(({ document_id }) => document_id === doc.document_id)
      .map(({ document, line }) => [document, line]), [["Updated", 1]]);
  } finally {
    await db.exec("RESET ROLE");
  }
});

test("order queries paginate ties, filter products once per order, and roll back a failed line", async () => {
  assert.equal(await seedCompany(db, "order-fixture"), true);
  const org = "order-fixture";
  await asConnector(org, async () => {
    const products = (await db.query("SELECT product_id FROM sales.products ORDER BY product_id")).rows;
    const productId = products[0].product_id;
    const [{ catalog_price: price }] = (await db.query(findProducts, [org, [productId]])).rows;
    assert.equal((await db.query(findCustomer, [org, "alder"])).rows.length, 1);
    assert.deepEqual((await db.query(findCustomer, [org, "missing"])).rows, []);
    assert.deepEqual((await db.query(findCustomer, [demoOrg, "alder"])).rows, []);
    assert.deepEqual((await db.query(findProducts, [demoOrg, [productId]])).rows, []);
    for (const orderId of ["write-a", "write-b"]) {
      await db.query(insertOrder, [org, orderId, "alder", "2026-01-25"]);
      await db.query(insertOrderItems, [org, orderId, [productId, productId], [1, 2], [price, price]]);
    }
    const args = [org, "2026-01-25", "2026-01-26", "alder", productId];
    const { rows: [first] } = await db.query(listOrders, [...args, null, null, 1]);
    assert.equal(first.order_id, "write-b");
    const { rows: next } = await db.query(listOrders, [...args, first.ordered_on, first.order_id, 2]);
    assert.deepEqual(next.map(({ order_id }) => order_id), ["write-a"]);
    assert.deepEqual((await db.query(listOrders, [demoOrg, null, null, null, null, null, null, 3])).rows, []);
    assert.deepEqual((await db.query(`
      SELECT unit_price::text FROM sales.order_items WHERE org_id = $1 AND order_id = 'write-a' ORDER BY line_no
    `, [org])).rows, [{ unit_price: price }, { unit_price: price }]);
    assert.equal((await query(compareCityRevenue, org))[0].normalized_total, "101.00");
    await db.exec("SAVEPOINT before_failed_order");
    await db.query(insertOrder, [org, "bad-line", "alder", "2026-01-25"]);
    await assert.rejects(db.query(insertOrderItems, [org, "bad-line", [productId], [0], [price]]), { code: "23514" });
    await db.exec("ROLLBACK TO SAVEPOINT before_failed_order");
    assert.deepEqual((await db.query(`SELECT order_id FROM sales.orders WHERE order_id = 'bad-line'`)).rows, []);
  });
});

test("the matrix detects a weakened write policy and missing transaction scope", async () => {
  const rejectForeignWrite = () => assert.rejects(
    db.query(insertOrder, ["personal-test", "matrix-check", "alder", "2026-01-01"]), { code: "42501" },
  );
  await asConnector(demoOrg, rejectForeignWrite);

  await db.exec("ALTER POLICY tenant_rows ON sales.orders WITH CHECK (true)");
  try {
    await asConnector(demoOrg, () => assert.rejects(rejectForeignWrite(), { code: "ERR_ASSERTION" }));
  } finally {
    await db.exec("ALTER POLICY tenant_rows ON sales.orders WITH CHECK (org_id = nullif(current_setting('app.tenant_id', true), ''))");
  }
  await asConnector(demoOrg, rejectForeignWrite);

  const requireOwnRows = async () => assert.equal((await query(businessQueries.monthly_revenue))[0]?.revenue, "101.00");
  await asConnector(demoOrg, requireOwnRows);
  await asConnector(null, () => assert.rejects(requireOwnRows(), { code: "ERR_ASSERTION" }));
});

test("actual read SQL includes a company predicate even with RLS out of the way", async () => {
  const januaryList = [demoOrg, "2026-01-01", "2026-02-01", null, null, null, null, 50];
  const reads = [
    ...Object.values(businessQueries).map((sql) => [sql, [demoOrg, ...january]]),
    [compareCityRevenue, [demoOrg, ...january]],
    [listOrders, januaryList],
    [findCustomer, [demoOrg, "alder"]],
    [findProducts, [demoOrg, (await db.query("SELECT product_id FROM sales.products LIMIT 1")).rows.map(({ product_id }) => product_id)]],
  ];
  // The embedded test supervisor bypasses RLS. Real Worker credentials never have this authority.
  for (const [sql, args] of reads) {
    const absent = ["no-matching-company", ...args.slice(1)];
    const { rows } = await db.query(sql, absent);
    const expected = sql === businessQueries.order_count ? [{ orders: "0" }]
      : sql === compareCityRevenue ? [{
        flat_total: "0", normalized_total: "0", city_count: "0", conflict_count: "0", cities: [], conflicts: [],
      }] : [];
    assert.deepEqual(rows, expected);
  }
  const unscoped = listOrders.replace("o.org_id = $1", "$1::text IS NOT NULL");
  await asConnector(demoOrg, async () => {
    assert.deepEqual((await db.query(unscoped, januaryList)).rows, (await db.query(listOrders, januaryList)).rows);
  });
  const missing = ["no-matching-company", ...januaryList.slice(1)];
  await assert.rejects(async () => assert.deepEqual((await db.query(unscoped, missing)).rows, []), { code: "ERR_ASSERTION" });
});
