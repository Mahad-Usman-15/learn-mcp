import { z } from "zod";

export const empty = z.strictObject({});
export const code = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/);
export const orderRef = z.strictObject({ order_id: z.uuid() });
export const draftInput = z.strictObject({
  expected_revision: z.uuid().nullable(),
  supplier_id: code,
  items: z.array(z.strictObject({ sku: code, quantity: z.int().min(1).max(10000) })).min(1).max(20)
    .refine((items) => new Set(items.map((item) => item.sku)).size === items.length, "Use one line per SKU."),
});
export const draft = draftInput.omit({ expected_revision: true }).extend({ revision: z.uuid() });
export const draftView = z.object({ draft: draft.nullable() });
export const stock = z.object({ items: z.array(z.object({
  sku: code, name: z.string(), on_hand: z.int(), reorder_point: z.int(),
})), next_cursor: code.nullable() });
export const suppliers = z.object({ items: z.array(z.object({
  supplier_id: code, name: z.string(), notes: z.string(), unit_cost_cents: z.int().nullable(),
})), next_cursor: code.nullable() });
export const status = z.enum(["pending", "approved", "received"]);
export const order = orderRef.extend({
  supplier_id: code, supplier_name: z.string(), status,
  currency: z.string(), items: z.array(z.object({ sku: code, quantity: z.int(), unit_cost_cents: z.int() })),
});
export const orderList = z.object({ orders: z.array(orderRef.extend({
  supplier_id: code, status, created_at: z.iso.datetime(),
})), next_cursor: z.uuid().nullable() });
export const kpis = z.object({ products: z.int(), low_stock: z.int(), pending_orders: z.int(), approved_orders: z.int() });
export const rules = z.object({ review_day: z.string(), minimum_order_units: z.int() });
