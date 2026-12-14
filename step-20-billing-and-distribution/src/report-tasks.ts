import {
  MissingRequiredClientCapabilityError, ProtocolError, ProtocolErrorCode, type McpServer, type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantDatabase } from "./database";
import { getCaller } from "./membership";
import { confirmEvent, ownerRemoved } from "./report-confirmation";
import { fitsMonths, reportId, reportRange, reportStatus } from "./report-schemas";
import { reportColumns, setReportState, workflowId, type ReportRow } from "./report-store";
import { readReportStatus, reportResult, startReport } from "./report-tools";
import { error, readOnly, result } from "./sales-tools";
import type { TenantContext } from "./tenant";
import type { WriteGuard } from "./write-limit";
import { writeAccess } from "./scopes";
import { authorizeLargeReport } from "./billing-store";
import { fallbackConfirmation, type ConfirmAction } from "./tool-confirmation";

const tasksExtension = "io.modelcontextprotocol/tasks";
const confirmationKey = "confirm_report_range";
const taskRef = z.object({ taskId: reportId });
const taskBase = taskRef.extend({
  statusMessage: z.string(),
  createdAt: z.iso.datetime(),
  lastUpdatedAt: z.iso.datetime(),
  ttlMs: z.null(),
  pollIntervalMs: z.literal(2500),
});
const taskHandle = taskBase.extend({ resultType: z.literal("task"), status: z.literal("working") });
const taskState = z.discriminatedUnion("status", [
  taskBase.extend({ status: z.literal("working") }),
  taskBase.extend({ status: z.literal("cancelled") }),
  taskBase.extend({ status: z.literal("failed"), error: z.object({ code: z.int(), message: z.string() }) }),
  taskBase.extend({
    status: z.literal("completed"),
    result: z.object({
      content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
      structuredContent: reportStatus,
      isError: z.literal(true).optional(),
    }),
  }),
  taskBase.extend({
    status: z.literal("input_required"),
    inputRequests: z.record(z.string(), z.object({
      method: z.literal("elicitation/create"),
      params: z.object({ mode: z.literal("form"), message: z.string(), requestedSchema: z.record(z.string(), z.unknown()) }),
    })),
  }),
]);
const confirmation = z.object({ confirm: z.boolean().describe("Confirm the larger report") });
const responseSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), content: confirmation }),
  z.object({ action: z.enum(["decline", "cancel"]) }),
]);
const acknowledgement = z.object({});
const taskCapability = z.object({
  "io.modelcontextprotocol/clientCapabilities": z.object({
    extensions: z.object({ [tasksExtension]: z.object({}) }),
  }),
});

function metadata(taskId: string, report: ReportRow, statusMessage: string) {
  return {
    taskId, statusMessage, createdAt: report.created_at.toISOString(), lastUpdatedAt: report.updated_at.toISOString(),
    ttlMs: null, pollIntervalMs: 2500,
  };
}

function supportsTasks({ mcpReq }: ServerContext) {
  return taskCapability.safeParse(mcpReq.envelope).success;
}

function requireTasks(ctx: ServerContext) {
  if (!supportsTasks(ctx)) {
    throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { extensions: { [tasksExtension]: {} } } });
  }
}

function unavailableTask(): never {
  throw new ProtocolError(ProtocolErrorCode.InvalidParams, "No task was found for you in the connected company.");
}

const terminal = new Set(["published", "refused", "failed"]);

type WorkflowControl = { get(id: string): Promise<Pick<WorkflowInstance, "terminate" | "status">> };

export function cancelReportTask(
  inCompany: TenantDatabase, caller: TenantContext, auth: D1Database, workflow: WorkflowControl, taskId: string,
) {
  return inCompany(async (db, orgId) => {
    const { rows: [report] } = await db.query<ReportRow>(`
      SELECT ${reportColumns} FROM step20_operations.reports WHERE org_id = $1 AND report_id = $2 AND user_id = $3 AND is_task FOR UPDATE
    `, [orgId, taskId, caller.userId]);
    if (!report || !await getCaller(auth, caller.userId, orgId)) return "missing" as const;
    if (terminal.has(report.status)) return "terminal" as const;
    if (report.status !== "cancelled") {
      await setReportState(db, orgId, taskId, report.status, "cancelled", "The report starter cancelled the task.");
    }
    return "cancelled" as const;
  }).then(async (outcome) => {
    if (outcome === "cancelled") {
      const instance = await workflow.get(await workflowId(caller.orgId, taskId));
      try {
        await instance.terminate();
      } catch (cause) {
        const { status } = await instance.status();
        if (!["terminated", "complete", "errored"].includes(status)) throw cause;
      }
    }
    return outcome;
  });
}

function saveConfirmation(inCompany: TenantDatabase, auth: D1Database, caller: TenantContext, taskId: string, accept: boolean) {
  return inCompany(async (db, orgId) => {
    const { rows: [report] } = await db.query<ReportRow>(`
      SELECT ${reportColumns} FROM step20_operations.reports WHERE org_id = $1 AND report_id = $2 AND user_id = $3 AND is_task FOR UPDATE
    `, [orgId, taskId, caller.userId]);
    if (!report) return "missing" as const;
    if (report.status !== "awaiting_confirmation") return "ignored" as const;
    if (!await getCaller(auth, caller.userId, orgId)) {
      await setReportState(db, orgId, taskId, "awaiting_confirmation", "cancelled", ownerRemoved);
    } else if (report.confirmation_response === null) {
      // The first answer wins even if two clients retry concurrently.
      await db.query(`UPDATE step20_operations.reports SET confirmation_response = $3, updated_at = now()
        WHERE org_id = $1 AND report_id = $2`, [orgId, taskId, accept]);
    }
    return "wake" as const;
  });
}

export function registerReportTasks(
  server: McpServer, caller: TenantContext, inCompany: TenantDatabase, env: Env, checkWrite: WriteGuard, confirm: ConfirmAction,
) {
  const workflow = env.SALES_REPORT;
  server.server.registerCapabilities({ extensions: { [tasksExtension]: {} } });
  server.registerTool("generate_sales_report", {
    scopeChallenge: writeAccess,
    description: "Generate a sales report as an MCP task. Poll tasks/get. " +
      "A company admin approves publication with approve_report. Ranges over six months require budget confirmation. " +
      "Clients without Tasks receive a plain run ID for ranges up to 12 months.",
    inputSchema: reportRange.extend({ run_id: reportId.optional(), ...fallbackConfirmation }),
    annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
  }, async (input, ctx) => {
    const run_id = input.run_id ?? crypto.randomUUID();
    const range = { from: input.from, to: input.to };
    const isTask = supportsTasks(ctx);
    if (!fitsMonths(range, isTask ? 24 : 12)) {
      return error(isTask ? "Use an increasing date range of at most 24 months."
        : "This client needs MCP Tasks for more than 12 months. Use a shorter date range.", "invalid_dates");
    }
    const limited = await checkWrite();
    if (limited) return limited;
    try {
      const metered = env.BILLING_METERING === "true" && !fitsMonths(range, 6);
      if (metered) {
        const approval = await authorizeLargeReport(ctx, confirm, "generate_sales_report", inCompany, caller.orgId, input, run_id);
        if (approval) return approval;
      }
      const started = await startReport(caller, inCompany, workflow, range, run_id, isTask, metered);
      if (!started) return error("This run ID is unavailable for that report.", "report_conflict");
      if (!isTask) return result(`Report run ${run_id}. Check it with get_report_status.`, { run_id });
      const handle = taskHandle.parse({
        ...metadata(run_id, started, "Sales report accepted. Use tasks/get to track progress."), resultType: "task", status: "working",
      });
      // SDK v2 expects the content field at the tools/call boundary. The
      // extension handle itself is flat and the client branches on resultType.
      return { ...handle, content: [] };
    } catch {
      return { ...error(`Could not confirm dispatch. Retry with run ID ${run_id} and the same dates.`,
        "dispatch_unconfirmed"), structuredContent: { code: "dispatch_unconfirmed", run_id } };
    }
  });

  server.server.setRequestHandler("tasks/get", { params: taskRef, result: taskState }, async ({ taskId }, ctx) => {
    requireTasks(ctx);
    const report = await readReportStatus(inCompany, caller, workflow, taskId, true);
    if (!report) unavailableTask();
    const { row, value } = report;
    const meta = metadata(taskId, row, value.status === "awaiting_approval"
      ? `${value.message} Use approve_report with this run ID after the admin explicitly approves.` : value.message);
    switch (value.status) {
      case "awaiting_confirmation":
        if (row.confirmation_response !== null) {
          return taskState.parse({ ...meta, status: "working", statusMessage: "Processing your confirmation." });
        }
        return taskState.parse({
          ...meta, status: "input_required",
          inputRequests: { [confirmationKey]: { method: "elicitation/create", params: {
            mode: "form",
            message: `Generate a larger report from ${row.from} through ${row.to} (exclusive), covering more than one year?`,
            requestedSchema: z.toJSONSchema(confirmation, { target: "draft-7" }),
          } } },
        });
      case "published":
        return taskState.parse({ ...meta, status: "completed", result: reportResult(value) });
      case "failed":
      case "refused":
        if (value.status === "failed" && row.status !== "failed") {
          return taskState.parse({
            ...meta, status: "failed", error: { code: ProtocolErrorCode.InternalError, message: value.message },
          });
        }
        // A run that reached a business limit has a tool error, not a protocol failure.
        return taskState.parse({
          ...meta, status: "completed", result: { ...result(value.message, value), isError: true },
        });
      case "cancelled":
        return taskState.parse({ ...meta, status: "cancelled" });
      default:
        return taskState.parse({ ...meta, status: "working" });
    }
  });

  server.server.setRequestHandler("tasks/update", { params: taskRef, result: acknowledgement }, async ({ taskId }, ctx) => {
    requireTasks(ctx);
    const parsed = responseSchema.safeParse(ctx.mcpReq.inputResponses?.[confirmationKey]);
    if (!parsed.success) {
      const report = await readReportStatus(inCompany, caller, workflow, taskId, true);
      if (!report) unavailableTask();
      return {};
    }
    const accept = parsed.data.action === "accept" && parsed.data.content.confirm;
    const outcome = await saveConfirmation(inCompany, env.AUTH_DB, caller, taskId, accept);
    if (outcome === "missing") unavailableTask();
    if (outcome === "wake") {
      try {
        const instance = await workflow.get(await workflowId(caller.orgId, taskId));
        await instance.sendEvent({ type: confirmEvent, payload: {} });
      } catch {
        // The decision was committed first; the next timed wakeup picks it up.
        console.warn("Report confirmation will be picked up at the next Workflow wakeup.");
      }
    }
    return {};
  });

  server.server.setRequestHandler("tasks/cancel", { params: taskRef, result: acknowledgement }, async ({ taskId }, ctx) => {
    requireTasks(ctx);
    if (await cancelReportTask(inCompany, caller, env.AUTH_DB, workflow, taskId) === "missing") unavailableTask();
    return {};
  });
}
