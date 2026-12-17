import type { z } from "zod";
import type { InventoryDatabase } from "./database";
import * as schema from "./schemas.ts";

export function inventory(inCompany: InventoryDatabase) {
  return {
    stock: (low: boolean, after?: string) => inCompany(async (db, org) => {
      const { rows } = await db.query(`
        SELECT p.sku, p.name, p.reorder_point, COALESCE(sum(m.quantity),0)::int AS on_hand
        FROM inventory.products p LEFT JOIN inventory.stock_movements m USING (org_id,sku)
        WHERE p.org_id=$1 AND ($2::text IS NULL OR p.sku>$2)
        GROUP BY p.org_id,p.sku,p.name,p.reorder_point
        HAVING NOT $3::boolean OR COALESCE(sum(m.quantity),0)<=p.reorder_point
        ORDER BY p.sku LIMIT 26`, [org, after ?? null, low]);
      return schema.stock.parse({ items: rows.slice(0, 25), next_cursor: rows[25] ? rows[24].sku : null });
    }),
    suppliers: (sku?: string, after?: string) => inCompany(async (db, org) => {
      const { rows } = await db.query(`
        SELECT s.supplier_id,s.name,left(s.notes,160) AS notes,p.unit_cost_cents
        FROM inventory.suppliers s LEFT JOIN inventory.supplier_products p
          ON s.org_id=p.org_id AND s.supplier_id=p.supplier_id AND p.sku=$2
        WHERE s.org_id=$1 AND ($2::text IS NULL OR p.sku IS NOT NULL) AND ($3::text IS NULL OR s.supplier_id>$3)
        ORDER BY s.supplier_id LIMIT 26`, [org, sku ?? null, after ?? null]);
      return schema.suppliers.parse({ items: rows.slice(0, 25), next_cursor: rows[25] ? rows[24].supplier_id : null });
    }),
    orders: (status?: z.infer<typeof schema.status>, after?: string) => inCompany(async (db, org) => {
      const { rows } = await db.query(`
        SELECT order_id,supplier_id,status,created_at FROM inventory.purchase_orders
        WHERE org_id=$1 AND ($2::text IS NULL OR status=$2) AND ($3::uuid IS NULL OR order_id>$3)
        ORDER BY order_id LIMIT 26`, [org, status ?? null, after ?? null]);
      return schema.orderList.parse({
        orders: rows.slice(0, 25).map((row) => ({ ...row, created_at: row.created_at.toISOString() })),
        next_cursor: rows[25] ? rows[24].order_id : null,
      });
    }),
    order: (id: string) => inCompany(async (db, org) => {
      const { rows } = await db.query(`
        SELECT o.order_id,o.supplier_id,s.name AS supplier_name,o.status,c.currency,
          (SELECT json_agg(json_build_object('sku',l.sku,'quantity',l.quantity,'unit_cost_cents',l.unit_cost_cents) ORDER BY l.sku)
           FROM inventory.purchase_order_lines l WHERE l.org_id=o.org_id AND l.order_id=o.order_id) AS items
        FROM inventory.purchase_orders o JOIN inventory.suppliers s USING(org_id,supplier_id)
        JOIN inventory.settings c USING(org_id) WHERE o.org_id=$1 AND o.order_id=$2`, [org,id]);
      return rows[0] ? schema.order.parse(rows[0]) : null;
    }),
    rules: () => inCompany(async (db, org) => {
      const { rows } = await db.query("SELECT review_day,minimum_order_units FROM inventory.settings WHERE org_id=$1", [org]);
      return rows[0] ? schema.rules.parse(rows[0]) : null;
    }),
    kpis: () => inCompany(async (db, org) => {
      const { rows } = await db.query(`
        WITH balances AS (
          SELECT p.sku,p.reorder_point,COALESCE(sum(m.quantity),0) AS on_hand
          FROM inventory.products p LEFT JOIN inventory.stock_movements m USING(org_id,sku)
          WHERE p.org_id=$1 GROUP BY p.org_id,p.sku,p.reorder_point
        ) SELECT count(*)::int AS products,
          count(*) FILTER (WHERE on_hand<=reorder_point)::int AS low_stock,
          (SELECT count(*)::int FROM inventory.purchase_orders WHERE org_id=$1 AND status='pending') AS pending_orders,
          (SELECT count(*)::int FROM inventory.purchase_orders WHERE org_id=$1 AND status='approved') AS approved_orders
        FROM balances`, [org]);
      return schema.kpis.parse(rows[0]);
    }),
    submit: (draft: z.infer<typeof schema.draft>, user: string) => inCompany(async (db, org) => {
      const { rows } = await db.query(`
        SELECT lines.sku, lines.quantity, products.unit_cost_cents
        FROM jsonb_to_recordset($3) AS lines(sku text,quantity int)
        JOIN inventory.supplier_products products ON products.org_id=$1 AND products.supplier_id=$2 AND products.sku=lines.sku
        JOIN inventory.settings settings ON settings.org_id=products.org_id
        WHERE (SELECT sum(quantity) FROM jsonb_to_recordset($3) AS requested(quantity int)) >= settings.minimum_order_units`,
      [org,draft.supplier_id,JSON.stringify(draft.items)]);
      if (rows.length !== draft.items.length) return false;
      const inserted = await db.query(`
        INSERT INTO inventory.purchase_orders(org_id,order_id,supplier_id,created_by) VALUES($1,$2,$3,$4)
        ON CONFLICT (org_id,order_id) DO NOTHING RETURNING order_id`, [org,draft.revision,draft.supplier_id,user]);
      if (!inserted.rowCount) return true; // Same immutable draft revision was already submitted.
      await db.query(`
        INSERT INTO inventory.purchase_order_lines(org_id,order_id,sku,quantity,unit_cost_cents)
        SELECT $1,$2,sku,quantity,unit_cost_cents FROM jsonb_to_recordset($3) AS line(sku text,quantity int,unit_cost_cents int)`,
      [org,draft.revision,JSON.stringify(rows)]);
      return true;
    }),
    approve: (id: string, user: string) => inCompany(async (db, org) => {
      const changed = await db.query(`UPDATE inventory.purchase_orders SET status='approved',approved_by=$3
        WHERE org_id=$1 AND order_id=$2 AND status='pending'`, [org,id,user]);
      return changed.rowCount === 1;
    }),
    receive: (id: string, user: string) => inCompany(async (db, org) => {
      const changed = await db.query(`UPDATE inventory.purchase_orders SET status='received',received_by=$3
        WHERE org_id=$1 AND order_id=$2 AND status='approved'`, [org,id,user]);
      if (!changed.rowCount) return false;
      await db.query(`
        INSERT INTO inventory.stock_movements(org_id,movement_id,sku,quantity,order_id)
        SELECT org_id,order_id::text || ':' || sku,sku,quantity,order_id
        FROM inventory.purchase_order_lines WHERE org_id=$1 AND order_id=$2`, [org,id]);
      return true;
    }),
  };
}
