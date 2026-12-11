import type { TenantDatabase } from "./database";
import type { ReportRange, ReportSummary } from "./report-schemas";

const pageSize = 500;
const maxLines = 50_000;
interface Line {
  date: string;
  order_id: string;
  line_no: number;
  product_id: string;
  customer_id: string;
  cents: string;
}

function add(totals: Map<string, bigint>, key: string, cents: bigint) {
  totals.set(key, (totals.get(key) ?? 0n) + cents);
}

function usd(cents: bigint) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

function top(totals: Map<string, bigint>) {
  return [...totals].sort(([key, cents], [other, amount]) =>
    cents === amount ? key.localeCompare(other) : cents > amount ? -1 : 1,
  ).slice(0, 10).map(([key, cents]) => ({ key, revenue: usd(cents) }));
}

export function summarizeSales(inCompany: TenantDatabase, { from, to }: ReportRange): Promise<ReportSummary | null> {
  return inCompany(async (db, orgId) => {
    // All pages in this attempt read the same snapshot. Keep a bounded report result.
    const months = new Map<string, bigint>();
    const products = new Map<string, bigint>();
    const customers = new Map<string, bigint>();
    let after: Line | undefined;
    let revenue = 0n;
    let lines = 0;
    do {
      const page: Line[] = (await db.query<Line>(`
        SELECT o.ordered_on::text AS date, i.order_id, i.line_no, i.product_id, o.customer_id,
          (i.unit_price * i.quantity * 100)::numeric(38, 0)::text AS cents
        FROM sales.orders AS o JOIN sales.order_items AS i USING (org_id, order_id)
        WHERE o.org_id = $1 AND o.ordered_on >= $2 AND o.ordered_on < $3
          AND ($4::date IS NULL OR (o.ordered_on, i.order_id, i.line_no) > ($4::date, $5, $6))
        ORDER BY o.ordered_on, i.order_id, i.line_no LIMIT $7
      `, [orgId, from, to, after?.date ?? null, after?.order_id ?? null, after?.line_no ?? null, pageSize])).rows;
      if (lines + page.length > maxLines) return null;
      for (const line of page) {
        const cents = BigInt(line.cents);
        revenue += cents;
        add(months, line.date.slice(0, 7), cents);
        add(products, line.product_id, cents);
        add(customers, line.customer_id, cents);
      }
      lines += page.length;
      after = page.length === pageSize ? page.at(-1) : undefined;
    } while (after);
    return {
      currency: "USD", revenue: usd(revenue), lines,
      by_month: [...months].map(([key, cents]) => ({ key, revenue: usd(cents) })),
      top_products: top(products), top_customers: top(customers),
    };
  }, "repeatable read");
}
