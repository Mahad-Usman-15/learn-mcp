import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantDatabase } from "./database";
import { businessQueries, findCustomer, findProducts, insertOrder, insertOrderItems, listOrders } from "./sales-queries";
import { dateRange, error, readOnly, result } from "./sales-tools";

const id = z.string().trim().min(1).max(128);
const date = dateRange.shape.from;
const filters = z.strictObject({
  from: date.optional(),
  to: date.optional(),
  customer_id: id.optional(),
  product_id: id.optional(),
});
const order = z.object({
  order_id: id, ordered_on: date, customer_id: id, customer: z.string(),
});
const position = order.pick({ ordered_on: true, order_id: true });
const cursorState = z.strictObject({ filters, position });
const encode = (state: z.infer<typeof cursorState>) =>
  Buffer.from(JSON.stringify(state), "utf8").toString("base64url");

function readCursor(cursor: string, current: z.infer<typeof filters>) {
  const state = cursorState.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
  if (encode(state) !== cursor || JSON.stringify(state.filters) !== JSON.stringify(current)) {
    throw new Error("Invalid cursor.");
  }
  return state.position;
}

const grouping = z.enum(["month", "product", "customer"]);
const summaries = {
  month: businessQueries.monthly_revenue,
  product: businessQueries.top_products,
  customer: businessQueries.top_customers,
};
const summaryRow = z.union([
  z.object({ month: z.string(), revenue: z.string() }),
  z.object({ product: z.string(), revenue: z.string(), units: z.string() }),
  z.object({ customer: z.string(), revenue: z.string() }),
]);
const newOrder = z.strictObject({
  customer_id: id,
  ordered_on: date,
  items: z.array(z.strictObject({ product_id: id, quantity: z.int().min(1).max(100_000) })).min(1).max(25),
});

export function registerOrderTools(server: McpServer, inCompany: TenantDatabase) {
  server.registerTool("get_order", {
    description: "Find one order by its order ID in the connected company.",
    inputSchema: z.strictObject({ order_id: id }),
    outputSchema: order,
    annotations: readOnly,
  }, async ({ order_id }) => {
    try {
      const { rows } = await inCompany((db, orgId) => db.query(
        `SELECT orders.order_id, orders.ordered_on::text, orders.customer_id, customers.name AS customer
         FROM sales.orders JOIN sales.customers USING (org_id, customer_id)
         WHERE orders.org_id = $1 AND orders.order_id = $2`, [orgId, order_id],
      ));
      if (!rows.length) return error("That order was not found in the connected company.", "not_found");
      return result("Order found in the connected company.", order.parse(rows[0]));
    } catch {
      return error("Could not look up the order. Try again shortly.", "sales_unavailable");
    }
  });

  server.registerTool("list_orders", {
    description: "List recent orders for the connected company. Filter by dates, customer ID or product ID. " +
      "Pass next_cursor with the same filters to continue. The end date is exclusive.",
    inputSchema: filters.extend({ limit: dateRange.shape.limit, cursor: z.string().max(4096).optional() }),
    outputSchema: z.object({ orders: z.array(order), next_cursor: z.string().nullable() }),
    annotations: readOnly,
  }, async ({ from, to, customer_id, product_id, limit, cursor }) => {
    if (from && to && from >= to) return error("Use a from date before the exclusive to date.", "invalid_dates");
    const current = { from, to, customer_id, product_id };
    let after;
    try {
      after = cursor === undefined ? undefined : readCursor(cursor, current);
    } catch {
      return error("Start at the first page or reuse the returned cursor with the same filters.", "invalid_cursor");
    }
    try {
      const { rows } = await inCompany((db, orgId) => db.query(listOrders, [
        orgId, from, to, customer_id, product_id, after?.ordered_on, after?.order_id, limit + 1,
      ]));
      const orders = z.array(order).parse(rows.slice(0, limit));
      const next_cursor = rows.length > limit
        ? encode({ filters: current, position: position.parse(orders.at(-1)) })
        : null;
      const sample = orders.slice(0, 3).map(({ order_id, ordered_on, customer }) =>
        `${order_id} (${ordered_on}, ${customer})`).join("; ");
      return result(
        `Returned ${orders.length} order(s).${sample ? ` ${sample}.` : ""}${next_cursor ? " Another page is available." : ""}`,
        { orders, next_cursor },
      );
    } catch {
      return error("Orders are temporarily unavailable. Try listing them again shortly.", "sales_unavailable");
    }
  });

  server.registerTool("get_sales_summary", {
    description: "Summarize sales revenue by month, product or customer for the connected company. End date is exclusive.",
    inputSchema: dateRange.extend({ group_by: grouping }),
    outputSchema: z.object({
      group_by: grouping, from: date, to: date, currency: z.literal("USD"),
      rows: z.array(summaryRow), truncated: z.boolean(),
    }),
    annotations: readOnly,
  }, async ({ group_by, from, to, limit }) => {
    if (from >= to) return error("Use a from date before the exclusive to date.", "invalid_dates");
    try {
      const { rows } = await inCompany((db, orgId) => db.query(summaries[group_by], [orgId, from, to, limit + 1]));
      const page = z.array(summaryRow).parse(rows.slice(0, limit));
      const sample = page.slice(0, 3).map((row) => {
        const label = "month" in row ? row.month : "product" in row ? row.product : row.customer;
        return `${label}: ${row.revenue} USD`;
      }).join("; ");
      return result(sample || "No sales in this date range.", {
        group_by, from, to, currency: "USD", rows: page, truncated: rows.length > limit,
      });
    } catch {
      return error("Sales data is temporarily unavailable. Retry the summary shortly.", "sales_unavailable");
    }
  });

  server.registerTool("create_order", {
    description: "Record a new order for the connected company. Use known customer and product IDs. " +
      "Each call creates a new order at current catalog prices.",
    inputSchema: newOrder,
    outputSchema: z.object({
      order_id: id, customer_id: id, ordered_on: date, line_count: z.int().positive(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ customer_id, ordered_on, items }) => {
    const order_id = crypto.randomUUID();
    const productIds = items.map(({ product_id }) => product_id);
    try {
      const created = await inCompany(async (db, orgId) => {
        const customer = await db.query(findCustomer, [orgId, customer_id]);
        if (!customer.rows.length) return false;
        const products = await db.query<{ product_id: string; catalog_price: string }>(findProducts, [orgId, productIds]);
        const prices = new Map(products.rows.map(({ product_id, catalog_price }) => [product_id, catalog_price]));
        if (productIds.some((productId) => !prices.has(productId))) return false;
        await db.query(insertOrder, [orgId, order_id, customer_id, ordered_on]);
        await db.query(insertOrderItems, [
          orgId, order_id, productIds, items.map(({ quantity }) => quantity), productIds.map((productId) => prices.get(productId)),
        ]);
        return true;
      });
      if (!created) return error("Customer or product not found. Check the IDs and try again.", "not_found");
      return result(`Created order ${order_id} with ${items.length} line(s).`, {
        order_id, customer_id, ordered_on, line_count: items.length,
      });
    } catch {
      return error(`Could not confirm creation of order ${order_id}. Check recent orders before trying again.`, "order_unconfirmed");
    }
  });
}
