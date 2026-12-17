import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { inventory } from "../src/inventory.ts";

test("forces tenant isolation and receives a purchase order exactly once", async () => {
  const db = new PGlite();
  try {
    const sql = (name) => readFile(new URL(`../db/${name}.sql`, import.meta.url), "utf8");
    await db.exec(await sql("001_inventory"));
    await db.exec("CREATE ROLE inventory_connector NOSUPERUSER NOBYPASSRLS");
    await db.exec(await sql("grants"));
    const fixture = await sql("demo");
    const setTenant = (tx, id) => tx.query("SELECT set_config('app.tenant_id',$1,true)", [id]);
    for (const org of ["demo-distributor", "demo-retailer"]) {
      await db.transaction(async (tx) => {
        await setTenant(tx, org);
        await tx.exec(fixture);
      });
    }
    const company = (id) => (run) => db.transaction(async (tx) => {
      await tx.exec("SET LOCAL ROLE inventory_connector");
      await setTenant(tx, id);
      return run(tx, id);
    });
    const a = inventory(company("demo-distributor"));
    const b = inventory(company("demo-retailer"));
    const balance = async (store) => (await store.stock(false)).items.find((item) => item.sku === "WRAP").on_hand;
    assert.equal(await balance(a), 3);
    assert.equal(await balance(b), 17);
    const unrestricted = await company("demo-distributor")((tx) => tx.query("SELECT DISTINCT org_id FROM inventory.products"));
    assert.deepEqual(unrestricted.rows, [{ org_id: "demo-distributor" }]);
    await assert.rejects(company("demo-retailer")((tx) => tx.query(
      "INSERT INTO inventory.stock_movements(org_id,movement_id,sku,quantity) VALUES('demo-distributor','wrong','WRAP',1)",
    )), /row-level security/);

    const draft = { revision: crypto.randomUUID(), supplier_id: "primary", items: [{ sku: "WRAP", quantity: 4 }] };
    assert.equal(await a.submit({ ...draft, items: [{ sku: "WRAP", quantity: 1 }] }, "staff"), false);
    assert.equal(await a.submit(draft, "staff"), true);
    assert.equal(await a.submit(draft, "staff"), true);
    const id = draft.revision;
    assert.equal((await a.orders()).orders.length, 1);
    assert.equal(await b.order(id), null);
    assert.equal(await b.approve(id, "other-manager"), false);
    assert.equal(await a.receive(id, "manager"), false);
    assert.equal(await a.approve(id, "manager"), true);
    assert.equal(await a.receive(id, "manager"), true);
    assert.equal(await a.receive(id, "manager"), false);
    assert.equal((await a.order(id)).status, "received");
    assert.equal(await balance(a), 7);
    assert.equal(await balance(b), 17);
    assert.deepEqual(await a.rules(), { review_day: "Monday", minimum_order_units: 4 });
    assert.deepEqual(await b.rules(), { review_day: "Thursday", minimum_order_units: 4 });
  } finally {
    await db.close();
  }
});
