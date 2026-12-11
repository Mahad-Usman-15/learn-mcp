import type { TenantDatabase } from "./database";
import { getCaller } from "./membership";
import { reportColumns, setReportState, type ReportRow } from "./report-store";
import type { ReportEnvelope } from "./report-workflow";

export const confirmEvent = "large-report-decision";
export const ownerRemoved = "The report was cancelled because its starter is no longer a company member.";

export function advanceConfirmation(inCompany: TenantDatabase, auth: D1Database, envelope: ReportEnvelope, expired: boolean) {
  return inCompany(async (db, orgId) => {
    if (orgId !== envelope.orgId) return { kind: "stopped" } as const;
    const { rows: [report] } = await db.query<ReportRow>(`
      SELECT ${reportColumns} FROM step16_operations.reports
      WHERE org_id = $1 AND report_id = $2 AND user_id = $3 AND request_id = $4 AND is_task FOR UPDATE
    `, [orgId, envelope.reportId, envelope.userId, envelope.requestId]);
    if (report?.status === "reading_sales") {
      return { kind: "accepted", range: { from: report.from, to: report.to } } as const;
    }
    if (report?.status !== "awaiting_confirmation") return { kind: "stopped" } as const;

    const member = await getCaller(auth, envelope.userId, orgId);
    if (member && report.confirmation_response === true) {
      await setReportState(db, orgId, envelope.reportId, "awaiting_confirmation", "reading_sales");
      return { kind: "accepted", range: { from: report.from, to: report.to } } as const;
    }
    if (member && report.confirmation_response === null && !expired) return { kind: "waiting" } as const;

    const message = !member ? ownerRemoved : report.confirmation_response === false
      ? "The starter declined the larger report." : "No confirmation arrived within 15 minutes.";
    await setReportState(db, orgId, envelope.reportId, "awaiting_confirmation", "cancelled", message);
    return { kind: "stopped" } as const;
  });
}
