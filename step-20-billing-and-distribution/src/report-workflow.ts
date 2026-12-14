import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { forTenant, type TenantDatabase } from "./database";
import { getCaller } from "./membership";
import { advanceConfirmation, confirmEvent, ownerRemoved } from "./report-confirmation";
import { summarizeSales } from "./report-sales";
import type { ReportState, ReportSummary } from "./report-schemas";
import { reportColumns, setReportState, type ReportRow } from "./report-store";
import { backgroundTenantRoute, type TenantEnvelope } from "./tenant";
import { cancelledPlan } from "./billing-store";
import { planCancelledSince } from "./billing-queries";

export const approvalEvent = "report-approved";
export const starterRemoved = "The person who started the report is no longer a company member.";
const retries = { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "3 minutes" } as const;
type Approval = { userId: string };

export type ReportEnvelope = TenantEnvelope & { reportId: string; needsConfirmation?: boolean };

export function reportTransitions(inCompany: TenantDatabase, auth: D1Database, payload: ReportEnvelope, checkBilling = false) {
  return (
    expected: ReportState, next: ReportState, options: { message?: string; summary?: ReportSummary; approver?: string } = {},
  ) => inCompany(async (db, orgId) => {
    if (orgId !== payload.orgId) return null;
    const { rows: [report] } = await db.query<ReportRow>(`
      SELECT ${reportColumns} FROM step20_operations.reports
      WHERE org_id = $1 AND report_id = $2 AND user_id = $3 AND request_id = $4 FOR UPDATE
    `, [orgId, payload.reportId, payload.userId, payload.requestId]);
    if (!report) return null;
    // A previous attempt can commit before the Workflow checkpoint is saved.
    const range = { from: report.from, to: report.to };
    if (report.status === next) return range;
    if (report.status !== expected) return null;
    const starter = await getCaller(auth, payload.userId, orgId);
    const approver = options.approver ? await getCaller(auth, options.approver, orgId) : undefined;
    const refusal = !starter ? starterRemoved : options.approver && approver?.role !== "admin"
      ? "The person who approved the report no longer has company admin permission."
      : checkBilling && await planCancelledSince(db, orgId, report.created_at) ? cancelledPlan : null;
    if (refusal) {
      const awaitingInput = next === "awaiting_confirmation";
      await setReportState(db, orgId, payload.reportId, expected, awaitingInput ? "cancelled" : "refused",
        awaitingInput ? ownerRemoved : refusal);
      return null;
    }
    await setReportState(db, orgId, payload.reportId, expected, next, options.message, options.summary);
    return range;
  });
}

export class GenerateSalesReport extends WorkflowEntrypoint<Env, ReportEnvelope> {
  async run({ payload }: WorkflowEvent<ReportEnvelope>, step: WorkflowStep) {
    const route = await step.do("Resolve company database", retries, () =>
      backgroundTenantRoute(this.env.AUTH_DB, payload.orgId),
    );
    if (!route) return;
    const inCompany = forTenant({ orgId: payload.orgId, ...route }, this.env);
    const transition = reportTransitions(inCompany, this.env.AUTH_DB, payload, this.env.BILLING_METERING === "true");

    let range = await step.do("Check membership and open report", retries, () =>
      transition("queued", payload.needsConfirmation ? "awaiting_confirmation" : "reading_sales"),
    );
    if (!range) return;
    if (payload.needsConfirmation) {
      range = null;
      // A removed user cannot reach /mcp with their old token. Recheck on
      // each timed wakeup, even when no client response can be delivered.
      for (let minute = 1; minute <= 15; minute++) {
        try {
          await step.waitForEvent(`Wait for range confirmation ${minute}`, { type: confirmEvent, timeout: "1 minute" });
        } catch {
          // A timeout also checks for a saved decision whose event failed to send.
        }
        const decision = await step.do(`Check range confirmation ${minute}`, retries, () =>
          advanceConfirmation(inCompany, this.env.AUTH_DB, payload, minute === 15),
        );
        if (decision.kind === "stopped") return;
        if (decision.kind === "accepted") {
          range = decision.range;
          break;
        }
      }
      if (!range) return;
    }
    const confirmedRange = range;
    await step.sleep("Yield before reading sales", "1 second");
    const summary = await step.do("Read sales pages and compute totals", retries, async () => {
      if (!await getCaller(this.env.AUTH_DB, payload.userId, payload.orgId)) return { kind: "removed" } as const;
      const summary = await summarizeSales(inCompany, confirmedRange);
      return { kind: "read", summary } as const;
    });
    if (summary.kind === "removed") {
      await step.do("Record removed report owner", retries, () => transition("reading_sales", "refused", {
        message: starterRemoved,
      }));
      return;
    }
    if (!summary.summary) {
      await step.do("Record unavailable report", retries, () => transition("reading_sales", "failed", {
        message: "The report exceeds 50,000 order lines. Start a report with a shorter date range.",
      }));
      return;
    }
    const saved = await step.do("Save draft for approval", retries, () =>
      transition("reading_sales", "awaiting_approval", { summary: summary.summary ?? undefined }),
    );
    if (!saved) return;

    let approval: Approval;
    try {
      approval = (await step.waitForEvent<Approval>("Wait for company admin approval", {
        type: approvalEvent, timeout: "24 hours",
      })).payload;
    } catch {
      await step.do("Record approval timeout", retries, () => transition("awaiting_approval", "failed", {
        message: "No approval arrived within 24 hours. Start a new report if it is still needed.",
      }));
      return;
    }
    await step.do("Recheck authority and publish", retries, () =>
      transition("awaiting_approval", "published", { approver: approval.userId }),
    );
  }
}
