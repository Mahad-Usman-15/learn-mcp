import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { businessQueries, compareCityRevenue } from "./sales-queries";
import type { TenantDatabase } from "./database";

export const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const question = z.enum(Object.keys(businessQueries) as (keyof typeof businessQueries)[]);
export const dateRange = z.strictObject({
  from: z.iso.date().refine((date) => !date.startsWith("0000")).describe("First sales date to include, YYYY-MM-DD."),
  to: z.iso.date().refine((date) => !date.startsWith("0000")).describe("Exclusive end date, YYYY-MM-DD."),
  limit: z.int().min(1).max(50).default(12).describe("Maximum rows to show. Defaults to 12."),
});
const tables = [
  {
    name: "customers", columns: ["org_id", "customer_id", "name", "email", "city"],
    primaryKey: ["org_id", "customer_id"], unique: [["org_id", "email"]],
  },
  {
    name: "categories", columns: ["org_id", "category_id", "name"],
    primaryKey: ["org_id", "category_id"], unique: [["org_id", "name"]],
  },
  {
    name: "products", columns: ["org_id", "product_id", "category_id", "name", "catalog_price"],
    primaryKey: ["org_id", "product_id"], foreignKeys: { categories: ["org_id", "category_id"] },
  },
  {
    name: "orders", columns: ["org_id", "order_id", "customer_id", "ordered_on"],
    primaryKey: ["org_id", "order_id"], foreignKeys: { customers: ["org_id", "customer_id"] },
  },
  {
    name: "order_items", columns: ["org_id", "order_id", "line_no", "product_id", "quantity", "unit_price"],
    primaryKey: ["org_id", "order_id", "line_no"],
    foreignKeys: { orders: ["org_id", "order_id"], products: ["org_id", "product_id"] },
  },
];

export function result(text: string, structuredContent: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text }], structuredContent };
}

export function error(text: string, code: string) {
  return { ...result(text, { code }), isError: true };
}

const comparison = z.object({
  flat_total: z.string(), normalized_total: z.string(),
  city_count: z.string(), conflict_count: z.string(),
  cities: z.array(z.object({ city: z.string(), flat_revenue: z.string(), normalized_revenue: z.string() })),
  conflicts: z.array(z.object({
    customer: z.string(), customer_id: z.string(), recorded_cities: z.array(z.string()), canonical_city: z.string(),
  })),
});

export function registerSalesTools(server: McpServer, inCompany: TenantDatabase) {
  server.registerTool("describe_schema", {
    description: "Explain Stockroom's five normalized sales tables, columns, primary keys, and relationships.",
    inputSchema: z.strictObject({}),
    outputSchema: z.object({
      schema: z.literal("sales"), currency: z.literal("USD"), historicalPrice: z.string(),
      tables: z.array(z.object({
        name: z.string(), columns: z.array(z.string()), primaryKey: z.array(z.string()),
        unique: z.array(z.array(z.string())).optional(),
        foreignKeys: z.record(z.string(), z.array(z.string())).optional(),
      })),
    }),
    annotations: readOnly,
  }, async () => result(
    "Sales links customers to orders, orders to order items, and order items to products and categories. " +
    "Keys include the company. Order items store the unit price charged at sale.",
    { schema: "sales", tables, currency: "USD", historicalPrice: "order_items.unit_price" },
  ));

  server.registerTool("answer_business_question", {
    description: "Answer a supported sales question for the connected company and an explicit date range. " +
      "Top products and customers rank by revenue; units sold ranks by quantity. City uses the customer's current recorded city.",
    inputSchema: dateRange.extend({ question: question.describe("The predefined metric to calculate.") }),
    outputSchema: z.object({
      question, from: z.string(), to: z.string(), currency: z.literal("USD"),
      rows: z.array(z.record(z.string(), z.string())), truncated: z.boolean(),
    }),
    annotations: readOnly,
  }, async ({ question, from, to, limit }) => {
    if (from >= to) return error("Use a from date before the exclusive to date.", "invalid_dates");
    try {
      const { rows } = await inCompany((db, orgId) => db.query(businessQueries[question], [orgId, from, to, limit + 1]));
      const truncated = rows.length > limit;
      const answer = rows.slice(0, limit);
      const summary = !answer.length
        ? "No results for this question in the selected date range."
        : `${question.replaceAll("_", " ")} (${from} to before ${to}; ${answer.length} result rows): ` +
          answer.slice(0, 3).map((row) => Object.entries(row).map(([key, value]) => `${key}: ${value}`).join(" · ")).join("; ") +
          (answer.length > 3 ? "; see the structured result for the rest" : "") +
          (truncated ? ". More rows matched; increase the limit or narrow the dates." : ".");
      return result(summary, { question, from, to, currency: "USD", rows: answer, truncated });
    } catch {
      return error("Sales data is temporarily unavailable. Retry the question shortly.", "sales_unavailable");
    }
  });

  server.registerTool("compare_designs", {
    description: "Compare historical spreadsheet orders with the same orders in the normalized sales schema, grouped by city. " +
      "Use this to explain why duplicate customer records can disagree about a customer's city.",
    inputSchema: dateRange,
    outputSchema: comparison.extend({
      from: z.string(), to: z.string(), currency: z.literal("USD"), truncated: z.boolean(),
    }),
    annotations: readOnly,
  }, async ({ from, to, limit }) => {
    if (from >= to) return error("Use a from date before the exclusive to date.", "invalid_dates");
    try {
      const { rows: [row] } = await inCompany((db, orgId) => db.query(compareCityRevenue, [orgId, from, to, limit]));
      const data = comparison.parse(row);
      const example = data.conflicts[0];
      const summary = data.city_count === "0"
        ? "There were no recorded sales to compare in this date range."
        : `Spreadsheet revenue was ${data.flat_total} USD; normalized revenue was ${data.normalized_total} USD. ` +
          (example
            ? `The spreadsheet lists ${example.customer} in ${example.recorded_cities.join(" and ")}. ` +
              `The normalized design stores one city for that customer (${example.canonical_city}).`
            : "No conflicting customer cities were found in this date range.");
      return result(summary, {
        from, to, currency: "USD", ...data,
        truncated: Number(data.city_count) > limit || Number(data.conflict_count) > limit,
      });
    } catch {
      return error("Sales data is temporarily unavailable. Retry the comparison shortly.", "sales_unavailable");
    }
  });
}
