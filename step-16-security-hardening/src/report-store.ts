import type { TenantDatabase } from "./database";
import type { ReportRange, ReportState, ReportSummary } from "./report-schemas";

export interface ReportRow extends ReportRange {
  user_id: string;
  request_id: string;
  status: ReportState;
  summary: ReportSummary | null;
  message: string | null;
  created_at: Date;
  updated_at: Date;
  is_task: boolean;
  confirmation_response: boolean | null;
}

export const reportColumns = `user_id, request_id, from_date::text AS "from", to_date::text AS "to",
  status, summary, message, created_at, updated_at, is_task, confirmation_response`;

export async function workflowId(orgId: string, id: string) {
  // A client-supplied retry ID cannot select another tenant's Workflow instance.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${orgId}:${id}`));
  return Buffer.from(digest).toString("hex");
}

export function findReport(inCompany: TenantDatabase, id: string, owner: string | null, taskOnly = false) {
  return inCompany(async (db, orgId) => {
    const { rows } = await db.query<ReportRow>(`
      SELECT ${reportColumns} FROM step16_operations.reports
      WHERE org_id = $1 AND report_id = $2 AND ($3::text IS NULL OR user_id = $3)
        AND (NOT $4::boolean OR is_task)
    `, [orgId, id, owner, taskOnly]);
    return rows[0];
  });
}

export type ReportDatabase = Parameters<Parameters<TenantDatabase>[0]>[0];

export async function setReportState(
  db: ReportDatabase, orgId: string, id: string, expected: ReportState, next: ReportState,
  message: string | null = null, summary: ReportSummary | null = null,
) {
  const changed = await db.query(`
    UPDATE step16_operations.reports SET status = $4, message = $5, summary = coalesce($6, summary), updated_at = now()
    WHERE org_id = $1 AND report_id = $2 AND status = $3
  `, [orgId, id, expected, next, message, summary]);
  return changed.rowCount === 1;
}
