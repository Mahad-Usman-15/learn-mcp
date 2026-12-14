import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantDatabase } from "./database";
import { importId, maxCsvBytes, parseImportCsv, rowsPerMessage } from "./import-csv";
import { findImport, importCounts, saveImport } from "./import-queries";
import { error, readOnly, result } from "./sales-tools";
import type { TenantContext } from "./tenant";
import type { WriteGuard } from "./write-limit";
import { adminAccess } from "./scopes";
import { fallbackConfirmation, type ConfirmAction } from "./tool-confirmation";
import { traceOperation } from "./telemetry";

const counts = z.object({ rows_done: z.int().nonnegative(), rows_failed: z.int().nonnegative() });
const failure = z.object({ row_number: z.int().positive(), reason: z.string() });
const previewLimit = 10;

export function registerImportTools(
  server: McpServer, caller: TenantContext, inCompany: TenantDatabase, queue: Queue, checkWrite: WriteGuard, confirm: ConfirmAction,
) {
  server.registerTool("bulk_import_orders", {
    scopeChallenge: adminAccess,
    description: "Queue a CSV order import only when explicitly requested. Company admins only. " +
      "Header: customer_id,ordered_on,product_id,quantity. One order per data row, up to 500 rows and 32 KiB. " +
      "Use get_import_status after queueing. Reuse the returned import ID and identical CSV if dispatch was unconfirmed.",
    inputSchema: z.strictObject({ csv: z.string().min(1).max(maxCsvBytes), import_id: importId.optional(), ...fallbackConfirmation }),
    outputSchema: z.object({ import_id: importId, row_count: z.int().positive() }),
    annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
  }, async (input, ctx) => {
    const limited = await checkWrite();
    if (limited) return limited;
    if (caller.role !== "admin") return error("Only company admins can start an order import.", "forbidden");
    const { csv, import_id = crypto.randomUUID() } = input;
    let rows: string[][];
    try {
      rows = parseImportCsv(csv);
    } catch (cause) {
      return error(cause instanceof Error ? cause.message : "Could not parse the CSV.", "invalid_csv");
    }
    const approval = await confirm(ctx, "bulk_import_orders", `Import ${rows.length} sales orders into the connected company.`,
      "IMPORT ORDERS", input);
    if (approval) return approval;
    try {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(csv));
      const hash = Buffer.from(digest).toString("hex");
      const job = await inCompany(async (db, orgId) => {
        await db.query(saveImport, [orgId, import_id, caller.userId, crypto.randomUUID(), hash, rows.length]);
        const { rows: jobs } = await db.query<{
          request_id: string; csv_hash: string; refusal_reason: string | null;
        }>(findImport, [orgId, import_id, caller.userId]);
        return jobs[0];
      });
      if (!job || job.csv_hash !== hash) {
        return error("This import ID is unavailable for that CSV. Use the original CSV or start a new import.", "import_conflict");
      }
      if (job.refusal_reason) return error("This import was refused. Check its status before starting another import.", "import_refused");
      const messages: MessageSendRequest<unknown>[] = [];
      for (let offset = 0; offset < rows.length; offset += rowsPerMessage) {
        messages.push({
          body: {
            orgId: caller.orgId, userId: caller.userId, requestId: job.request_id, importId: import_id,
            firstRow: offset + 1, rows: rows.slice(offset, offset + rowsPerMessage),
          },
          contentType: "json" as const,
        });
      }
      await traceOperation("stockroom.queue.imports.send", () => queue.sendBatch(messages));
      return result(`Queued import ${import_id} for ${rows.length} row(s). Check it with get_import_status.`, {
        import_id, row_count: rows.length,
      });
    } catch {
      const response = error(
        `Could not confirm dispatch for import ${import_id}. Check its status or retry with this import ID and the same CSV.`,
        "dispatch_unconfirmed",
      );
      return { ...response, structuredContent: { ...response.structuredContent, import_id } };
    }
  });

  server.registerTool("get_import_status", {
    description: "Check an order import you started in this company. Returns completed and failed row counts and up to ten row errors.",
    inputSchema: z.strictObject({ import_id: importId }),
    outputSchema: counts.extend({
      import_id: importId, row_count: z.int().positive(), rows_refused: z.int().nonnegative(), finished: z.boolean(),
      status: z.enum(["pending", "complete", "refused"]), refusal_reason: z.string().nullable(),
      failures: z.array(failure).max(previewLimit), failures_truncated: z.boolean(),
    }),
    annotations: readOnly,
  }, async ({ import_id }) => {
    try {
      const summary = await inCompany(async (db, orgId) => {
        // The same lock as the consumer keeps progress and the failure preview from different snapshots.
        const { rows: jobs } = await db.query<{ row_count: number; refusal_reason: string | null }>(
          `${findImport} FOR SHARE`, [orgId, import_id, caller.userId],
        );
        const job = jobs[0];
        if (!job) return null;
        const { rows } = await db.query(importCounts, [orgId, import_id]);
        const progress = counts.parse(rows[0]);
        const { rows: failures } = await db.query(`
          SELECT row_number, failure_reason AS reason FROM step19_operations.import_rows
          WHERE org_id = $1 AND import_id = $2 AND failure_reason IS NOT NULL ORDER BY row_number LIMIT 10
        `, [orgId, import_id]);
        const remaining = job.row_count - progress.rows_done - progress.rows_failed;
        const status = job.refusal_reason ? "refused" : remaining === 0 ? "complete" : "pending";
        return {
          import_id, row_count: job.row_count, ...progress, rows_refused: job.refusal_reason ? remaining : 0,
          finished: status !== "pending", status, refusal_reason: job.refusal_reason,
          failures: z.array(failure).parse(failures), failures_truncated: progress.rows_failed > previewLimit,
        };
      });
      if (!summary) return error("No import was found for you in the connected company.", "not_found");
      const preview = summary.failures.map(({ row_number, reason }) => `Row ${row_number}: ${reason}`).join("\n");
      return result(
        `Import ${summary.status}: ${summary.rows_done} saved, ${summary.rows_failed} failed, ${summary.rows_refused} refused.` +
        (summary.refusal_reason ? ` ${summary.refusal_reason}` : "") + (preview ? `\n${preview}` : ""),
        summary,
      );
    } catch {
      return error("Import status is temporarily unavailable. Try again shortly.", "import_unavailable");
    }
  });
}
