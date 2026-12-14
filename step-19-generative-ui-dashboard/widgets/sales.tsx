import type { z } from "zod";
import type { orderPage, salesKpis, salesSummary } from "../src/order-schemas";

function SalesPeriod({ from, to, currency }: { from: string; to: string; currency: string }) {
  return <p>{from} to {to} (exclusive) · {currency}</p>;
}

export function SalesKpis({ kpis }: { kpis: z.infer<typeof salesKpis> }) {
  const metrics = [
    ["Total revenue", `${kpis.revenue} ${kpis.currency}`], ["Orders", kpis.orders],
    ["Units sold", kpis.units], ["Average order value", `${kpis.average_order_value} ${kpis.currency}`],
  ];
  return <>
    <h1>Sales overview</h1>
    <SalesPeriod {...kpis} />
    <dl className="metric-grid">
      {metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  </>;
}

export function OrdersTable({ page }: { page: z.infer<typeof orderPage> }) {
  return <>
    <h1>Orders</h1>
    {page.orders.length ? <div className="table-scroll">
      <table aria-label="Orders for the connected company">
        <thead><tr><th scope="col">Date</th><th scope="col">Order ID</th><th scope="col">Customer</th></tr></thead>
        <tbody>{page.orders.map((order) => <tr key={order.order_id}>
          <td>{order.ordered_on}</td><td>{order.order_id}</td><td>{order.customer}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p>No orders match these filters.</p>}
    {page.next_cursor && <p>More orders are available. Ask for the next page using the same filters.</p>}
  </>;
}

export function SalesChart({ summary }: { summary: z.infer<typeof salesSummary> }) {
  const max = Math.max(1, ...summary.rows.map(({ revenue }) => Math.abs(Number(revenue))));
  return <>
    <h1>Sales revenue by {summary.group_by}</h1>
    <SalesPeriod {...summary} />
    {summary.rows.length ? <ul className="chart">
      {summary.rows.map((row, index) => {
        const label = "month" in row ? row.month : "product" in row ? row.product : row.customer;
        const amount = Number(row.revenue);
        return <li key={`${index}-${label}`}>
          <div className="chart-label"><span>{label}</span><strong>{row.revenue} {summary.currency}</strong></div>
          <div aria-hidden="true" className="track">
            <div className={amount < 0 ? "bar negative" : "bar"} style={{ width: `${Math.abs(amount) / max * 50}%` }} />
          </div>
        </li>;
      })}
    </ul> : <p>No sales in this date range.</p>}
    {summary.truncated && <p>Showing the first {summary.rows.length} groups.</p>}
  </>;
}
