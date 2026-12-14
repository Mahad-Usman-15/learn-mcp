import type { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { TenantDatabase } from "./database";
import { getCaller } from "./membership";
import { fitsMonths, reportHandle, reportId, reportRange, reportStatus, type ReportRange } from "./report-schemas";
import { findReport, reportColumns, workflowId, type ReportRow } from "./report-store";
import { approvalEvent } from "./report-workflow";
import { error, readOnly, result } from "./sales-tools";
import type { TenantContext } from "./tenant";
import type { WriteGuard } from "./write-limit";
import { taskStatusUri } from "./task-widget";
import { adminAccess, writeAccess } from "./scopes";
import { fallbackConfirmation, type ConfirmAction } from "./tool-confirmation";
import { traceOperation } from "./telemetry";
import { authorizeLargeReport } from "./billing-store";

const write = { ...readOnly, readOnlyHint: false, idempotentHint: true };
const notFound = () => error("No report was found for you in the connected company.", "not_found");
export const reportMessages = {
  queued: "The report is queued.",
  awaiting_confirmation: "Waiting for the person who started the report to confirm the larger date range.",
  reading_sales: "Reading sales and calculating totals.",
  awaiting_approval: "The draft is ready. A company admin must approve it.",
  published: "The report was approved and published.",
  refused: "The report was refused.",
  failed: "The report could not finish. Start a new report to retry.",
  cancelled: "The report was cancelled.",
};

export function reportResult(value: z.infer<typeof reportStatus>) {
  const { report } = value;
  if (!report) return result(value.message, value);

  const sections = [
    ["Monthly revenue", report.by_month],
    ["Top products by revenue (product ID)", report.top_products],
    ["Top customers by revenue (customer ID)", report.top_customers],
  ] as const;
  const text = [
    value.message,
    `Sales from ${value.from} to ${value.to} (exclusive): ${report.currency} ${report.revenue} across ${report.lines} order lines.`,
    ...sections.map(([heading, rows]) => {
      const lines = rows.map(({ key, revenue }) => `- ${JSON.stringify(key)}: ${report.currency} ${revenue}`);
      return [heading + ":", ...(lines.length ? lines : ["- No sales in this date range."])].join("\n");
    }),
  ].join("\n\n");
  return result(text, value);
}

export async function startReport(
  caller: TenantContext, inCompany: TenantDatabase, workflow: Workflow, range: ReportRange, runId: string,
  isTask = false, alreadyConfirmed = false,
) {
  const report = await inCompany(async (db, orgId) => {
    await db.query(`
      INSERT INTO step20_operations.reports (org_id, report_id, user_id, request_id, from_date, to_date, is_task)
      VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING
    `, [orgId, runId, caller.userId, crypto.randomUUID(), range.from, range.to, isTask]);
    const { rows } = await db.query<ReportRow>(`
      SELECT ${reportColumns} FROM step20_operations.reports WHERE org_id = $1 AND report_id = $2 AND user_id = $3
    `, [orgId, runId, caller.userId]);
    return rows[0];
  });
  if (!report || report.from !== range.from || report.to !== range.to || report.is_task !== isTask) return null;
  if (report.status === "queued") {
    try {
      await traceOperation("stockroom.workflow.create", async () => workflow.create({
        id: await workflowId(caller.orgId, runId),
        params: {
          orgId: caller.orgId, userId: caller.userId, requestId: report.request_id, reportId: runId,
          needsConfirmation: isTask && !alreadyConfirmed && !fitsMonths(range, 12),
        },
      }));
    } catch (cause) {
      if (!(cause instanceof Error) || !cause.message.includes("(instance.already_exists)")) throw cause;
    }
  }
  return report;
}

export async function readReportStatus(
  inCompany: TenantDatabase, caller: TenantContext, workflow: Workflow, runId: string, taskOnly = false,
) {
  const report = await findReport(inCompany, runId, caller.userId, taskOnly);
  if (!report) return null;
  let { status, message } = report;
  if (status === "reading_sales" || status === "queued" || status === "awaiting_approval" || status === "awaiting_confirmation") {
    try {
      const instance = await workflow.get(await workflowId(caller.orgId, runId));
      const runtime = await instance.status();
      if (runtime.status === "errored") {
        status = "failed";
        message = null;
      } else if (runtime.status === "terminated") {
        status = "cancelled";
        message = null;
      }
    } catch (cause) {
      // The start call returns the ID if dispatch was ambiguous. A queued row
      // remains retryable even if Cloudflare never created its instance.
      if (status !== "queued") throw cause;
    }
  }
  return {
    row: report,
    value: reportStatus.parse({
      run_id: runId, from: report.from, to: report.to, status, message: message ?? reportMessages[status],
      report: status === "published" ? report.summary : undefined,
    }),
  };
}

export function registerReportTools(
  server: McpServer, caller: TenantContext, inCompany: TenantDatabase, env: Env, checkWrite: WriteGuard, confirm: ConfirmAction,
) {
  server.registerTool("start_sales_report", {
    scopeChallenge: writeAccess,
    description: "Start a sales report for up to 12 months. Ranges over six months require budget confirmation. Check the returned run ID with get_report_status. " +
      "Retry with the same dates and run ID if dispatch was unconfirmed.",
    inputSchema: reportRange.extend({ run_id: reportId.optional(), ...fallbackConfirmation }),
    outputSchema: reportHandle,
    annotations: { ...write, idempotentHint: false },
  }, async (input, ctx) => {
    const run_id = input.run_id ?? crypto.randomUUID();
    const range = { from: input.from, to: input.to };
    if (!fitsMonths(range, 12)) return error("Use an increasing date range of at most 12 months.", "invalid_dates");
    const limited = await checkWrite();
    if (limited) return limited;
    try {
      if (env.BILLING_METERING === "true" && !fitsMonths(range, 6)) {
        const approval = await authorizeLargeReport(ctx, confirm, "start_sales_report", inCompany, caller.orgId, input, run_id);
        if (approval) return approval;
      }
      const started = await startReport(caller, inCompany, env.SALES_REPORT, range, run_id);
      if (!started) return error("This run ID is unavailable for that report.", "report_conflict");
      return result(`Report run ${run_id}. Check it with get_report_status.`, { run_id });
    } catch {
      return { ...error(`Could not confirm dispatch. Retry using run ID ${run_id} and the same dates.`,
        "dispatch_unconfirmed"), structuredContent: { code: "dispatch_unconfirmed", run_id } };
    }
  });

  server.registerTool("get_report_status", {
    description: "Check a sales report you started in this company and open its live progress widget when supported. Includes a summary once published.",
    inputSchema: reportHandle,
    outputSchema: reportStatus,
    annotations: readOnly,
    _meta: { ui: { resourceUri: taskStatusUri } },
  }, async ({ run_id }) => {
    try {
      const report = await readReportStatus(inCompany, caller, env.SALES_REPORT, run_id);
      return report ? reportResult(report.value) : notFound();
    } catch {
      return error("Report status is temporarily unavailable. Try again shortly.", "report_unavailable");
    }
  });

  server.registerTool("approve_report", {
    scopeChallenge: adminAccess,
    description: "Approve publication of a waiting sales report by run ID, only when explicitly requested. Company admins only.",
    inputSchema: reportHandle.extend(fallbackConfirmation),
    outputSchema: reportHandle,
    annotations: write,
  }, async (input, ctx) => {
    const limited = await checkWrite();
    if (limited) return limited;
    if (caller.role !== "admin") return error("Only company admins can approve reports.", "forbidden");
    const { run_id } = input;
    try {
      const report = await findReport(inCompany, run_id, null);
      if (!report) return notFound();
      if (report.status === "published") return result("This report is already published.", { run_id });
      if (report.status !== "awaiting_approval") return error("The report is not waiting for approval.", "report_not_waiting");
      const approval = await confirm(ctx, "approve_report", `Publish report ${run_id} for ${report.from} through ${report.to} (exclusive).`,
        run_id, input);
      if (approval) return approval;
      const instance = await env.SALES_REPORT.get(await workflowId(caller.orgId, run_id));
      if ((await getCaller(env.AUTH_DB, caller.userId, caller.orgId))?.role !== "admin") {
        return error("Only company admins can approve reports.", "forbidden");
      }
      await instance.sendEvent({ type: approvalEvent, payload: { userId: caller.userId } });
      return result("Approval sent. Use get_report_status to check publication.", { run_id });
    } catch {
      return error("Could not confirm approval. Check the report status before retrying.", "approval_unconfirmed");
    }
  });
}
