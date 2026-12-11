import type { App } from "@modelcontextprotocol/ext-apps";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { reportStatus } from "../src/report-schemas";

type Status = z.infer<typeof reportStatus>;
const finished = new Set<Status["status"]>(["published", "failed", "refused", "cancelled"]);

export function TaskStatus({ app, initial }: { app: App; initial: Status }) {
  const [status, setStatus] = useState(initial);
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const { run_id, from, to, report } = status;
  const complete = finished.has(status.status);

  useEffect(() => {
    if (complete || paused) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const reply = await app.callServerTool({ name: "get_report_status", arguments: { run_id } });
        const next = reportStatus.safeParse(reply.structuredContent);
        if (reply.isError || !next.success || next.data.run_id !== run_id) throw new Error("Status unavailable.");
        if (active) {
          setStatus(next.data);
          setAttempt(value => value + 1);
        }
      } catch {
        if (active) setPaused(true);
      }
    }, attempt < 10 ? 2500 : 10_000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [app, attempt, complete, paused, run_id]);

  return <section>
    <h2>Sales report</h2>
    <p>{from} to {to} (exclusive)</p>
    <p role="status">{status.message}</p>
    {paused && <p role="alert">
      Could not refresh report status. <button type="button" onClick={() => setPaused(false)}>Retry</button>
    </p>}
    {report && <>
      <p><strong>{report.currency} {report.revenue}</strong> across {report.lines} order lines.</p>
      {([
        ["Monthly revenue", report.by_month],
        ["Top products", report.top_products],
        ["Top customers", report.top_customers],
      ] as const).map(([label, rows]) => <details key={label}>
        <summary>{label}</summary>
        {rows.length ? <table aria-label={label}>
          <thead><tr><th scope="col">{label === "Monthly revenue" ? "Month" : "ID"}</th><th scope="col">USD</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.key}>
            <th scope="row">{row.key}</th><td>{row.revenue}</td>
          </tr>)}</tbody>
        </table> : <p>No sales in this date range.</p>}
      </details>)}
    </>}
  </section>;
}
