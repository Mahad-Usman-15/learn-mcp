import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { env, waitUntil } from "cloudflare:workers";
import { z } from "zod";
import type { TenantDatabase } from "./database";
import { recordOrderEvents } from "./event-store";
import type { Caller } from "./membership";
import { createdOrder, grouping, newOrder, order, orderId as id, orderPage, salesKpis, salesSummary, summaryRow } from "./order-schemas";
import { businessQueries, findCustomer, findProducts, insertOrder, insertOrderItems, listOrders, salesKpiTotals } from "./sales-queries";
import { dateRange, error, readOnly, result } from "./sales-tools";
import { kpiWidgetUri, ordersWidgetUri, salesWidgetUri } from "./sales-widgets";
import type { WriteGuard } from "./write-limit";
import { writeAccess } from "./scopes";
import { fallbackConfirmation, type ConfirmAction } from "./tool-confirmation";

const date = dateRange.shape.from;
const filters = z.strictObject({
  from: date.optional(),
  to: date.optional(),
  customer_id: id.optional(),
  product_id: id.optional(),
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

const summaries = {
  month: businessQueries.monthly_revenue,
  product: businessQueries.top_products,
  customer: businessQueries.top_customers,
};

export async function createOrder(
  inCompany: TenantDatabase, input: z.infer<typeof newOrder>, order_id: string, caller: Caller, retryable = false,
) {
  const { customer_id, ordered_on, items } = input;
  const productIds = items.map(({ product_id }) => product_id);
  const saved = await inCompany(async (db, orgId) => {
    // A retry may follow a committed write whose response was lost.
    if (retryable) {
      const existing = await db.query(
        "SELECT order_id FROM sales.orders WHERE org_id = $1 AND order_id = $2", [orgId, order_id],
      );
      if (existing.rows.length) return [];
    }
    const customer = await db.query(findCustomer, [orgId, customer_id]);
    if (!customer.rows.length) return null;
    const products = await db.query<{ product_id: string; catalog_price: string }>(findProducts, [orgId, productIds]);
    const prices = new Map(products.rows.map(({ product_id, catalog_price }) => [product_id, catalog_price]));
    if (productIds.some((productId) => !prices.has(productId))) return null;
    // Serialize threshold decisions for orders that contribute to the same month.
    await db.query("SELECT pg_advisory_xact_lock(16, hashtext($1 || ':' || left($2, 7)))", [orgId, ordered_on]);
    const insert = retryable ? `${insertOrder} ON CONFLICT (org_id, order_id) DO NOTHING RETURNING order_id` : insertOrder;
    const inserted = await db.query(insert, [orgId, order_id, customer_id, ordered_on]);
    if (retryable && !inserted.rows.length) return [];
    await db.query(insertOrderItems, [
      orgId, order_id, productIds, items.map(({ quantity }) => quantity), productIds.map((productId) => prices.get(productId)),
    ]);
    return recordOrderEvents(db, caller, order_id, ordered_on);
  });
  if (saved?.length) {
    // This is a fast path. A later authenticated request can requeue the outbox.
    waitUntil(env.EVENTS.sendBatch(saved.map((body) => ({ body }))).catch(() => {
      console.warn("Order event enqueue failed; the outbox will retry when the company reconnects.", { orgId: caller.orgId, requestId: order_id });
    }));
  }
  return saved ? { order_id, customer_id, ordered_on, line_count: items.length } : null;
}

export function registerOrderTools(server: McpServer, inCompany: TenantDatabase, caller: Caller, checkWrite: WriteGuard, confirm: ConfirmAction) {
  registerAppTool(server, "get_sales_kpis", {
    description: "Show headline sales KPI cards for a date range: total USD revenue, order count, units sold and average order value. Use the chart tool for breakdowns or trends.",
    inputSchema: dateRange.omit({ limit: true }),
    outputSchema: salesKpis,
    annotations: readOnly,
    _meta: { ui: { resourceUri: kpiWidgetUri } },
  }, async ({ from, to }) => {
    if (from >= to) return error("Use a from date before the exclusive to date.", "invalid_dates");
    try {
      const { rows } = await inCompany((db, orgId) => db.query(salesKpiTotals, [orgId, from, to]));
      const kpis = salesKpis.parse({ ...rows[0], from, to, currency: "USD" });
      return result(
        `${from} to ${to} (exclusive): ${kpis.revenue} USD revenue, ${kpis.orders} orders, ` +
        `${kpis.units} units sold, ${kpis.average_order_value} USD average order value.`,
        kpis,
      );
    } catch {
      return error("Sales KPIs are temporarily unavailable.", "sales_unavailable");
    }
  });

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

  registerAppTool(server, "list_orders", {
    description: "Show an orders table for the connected company. Filter by dates, customer ID or product ID. " +
      "Pass next_cursor with the same filters to continue. The end date is exclusive.",
    inputSchema: filters.extend({ limit: dateRange.shape.limit, cursor: z.string().max(4096).optional() }),
    outputSchema: orderPage,
    annotations: readOnly,
    _meta: { ui: { resourceUri: ordersWidgetUri } },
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
      const sample = orders.slice(0, 3).map(({ order_id, ordered_on }) =>
        `${order_id} (${ordered_on})`).join("; ");
      return result(
        `Returned ${orders.length} order(s).${sample ? ` ${sample}.` : ""}${next_cursor ? " Another page is available." : ""}`,
        { orders, next_cursor },
      );
    } catch {
      return error("Orders are temporarily unavailable. Try listing them again shortly.", "sales_unavailable");
    }
  });

  registerAppTool(server, "get_sales_summary", {
    description: "Show a sales revenue chart by month, product or customer for the connected company. End date is exclusive.",
    inputSchema: dateRange.extend({ group_by: grouping }),
    outputSchema: salesSummary,
    annotations: readOnly,
    _meta: { ui: { resourceUri: salesWidgetUri } },
  }, async ({ group_by, from, to, limit }) => {
    if (from >= to) return error("Use a from date before the exclusive to date.", "invalid_dates");
    try {
      const { rows } = await inCompany((db, orgId) => db.query(summaries[group_by], [orgId, from, to, limit + 1]));
      const page = z.array(summaryRow).parse(rows.slice(0, limit));
      const sample = page.slice(0, 3).map((row) => {
        const name = "month" in row ? row.month : "product" in row ? row.product : row.customer;
        return `${name}: ${row.revenue} USD`;
      }).join("; ");
      return result(sample || "No sales in this date range.", {
        group_by, from, to, currency: "USD", rows: page, truncated: rows.length > limit,
      });
    } catch {
      return error("Sales data is temporarily unavailable. Retry the summary shortly.", "sales_unavailable");
    }
  });

  server.registerTool("create_order", {
    scopeChallenge: writeAccess,
    description: "Record a new order for the connected company only when explicitly requested. Use open_order_form if the user wants a form. Use known customer and product IDs. " +
      "Each call creates a new order at current catalog prices.",
    inputSchema: newOrder.extend(fallbackConfirmation),
    outputSchema: createdOrder,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input, ctx) => {
    const limited = await checkWrite();
    if (limited) return limited;
    const { confirmation_token: _token, confirmation_text: _text, ...orderInput } = input;
    const { customer_id, ordered_on, items } = orderInput;
    const approval = await confirm(ctx, "create_order",
      `Record an order for customer ${customer_id} on ${ordered_on}: ${items.map(({ product_id, quantity }) => `${product_id} × ${quantity}`).join(", ")}.`,
      "CREATE ORDER", input);
    if (approval) return approval;
    const order_id = crypto.randomUUID();
    try {
      const created = await createOrder(inCompany, orderInput, order_id, caller);
      if (!created) return error("Customer or product not found. Check the IDs and try again.", "not_found");
      return result(`Created order ${order_id} with ${created.line_count} line(s).`, created);
    } catch {
      return error(`Could not confirm creation of order ${order_id}. Check recent orders before trying again.`, "order_unconfirmed");
    }
  });
}
