import { forTenant, type TenantDatabase } from "./database";
import { importMessage, validateImportRow, type ImportMessage } from "./import-csv";
import { applyImportRows, findImport } from "./import-queries";
import { getCaller } from "./membership";
import { backgroundTenantRoute } from "./tenant";

const exhausted = "Batch could not be processed after the configured retries.";

export async function processImportMessage(
  inCompany: TenantDatabase, getAuthority: () => Promise<string | null>, message: ImportMessage, deadLetter: boolean,
) {
  const { importId, userId, requestId, firstRow, rows } = message;
  await inCompany(async (db, orgId) => {
    if (orgId !== message.orgId) return;
    const { rows: jobs } = await db.query<{
      request_id: string; refusal_reason: string | null; row_count: number;
    }>(`${findImport} FOR UPDATE`, [orgId, importId, userId]);
    const job = jobs[0];
    const lastRow = firstRow + rows.length - 1;
    if (!job || job.request_id !== requestId || job.refusal_reason || lastRow > job.row_count) return;
    const { rows: completed } = await db.query<{ row_number: number }>(`
      SELECT row_number FROM step18_operations.import_rows
      WHERE org_id = $1 AND import_id = $2 AND row_number BETWEEN $3 AND $4
    `, [orgId, importId, firstRow, lastRow]);
    const alreadyRecorded = new Set(completed.map(({ row_number }) => row_number));
    const pending = rows.flatMap((fields, index) => {
      const row_number = firstRow + index;
      if (alreadyRecorded.has(row_number)) return [];
      return [deadLetter ? { row_number, failure_reason: exhausted } : validateImportRow(fields, row_number)];
    });
    if (!pending.length) return;

    // One atomic statement writes a batch. Recheck after acquiring the lock and
    // immediately before that write, rather than trusting the role at enqueue.
    const refusal = await getAuthority();
    if (refusal) {
      await db.query("UPDATE step18_operations.imports SET refusal_reason = $3 WHERE org_id = $1 AND import_id = $2",
        [orgId, importId, refusal]);
      return;
    }
    await db.query(applyImportRows, [orgId, importId, JSON.stringify(pending)]);
  });
}

export async function consumeImports(batch: MessageBatch<unknown>, env: Env) {
  const mainQueue = `${env.WORKER_NAME}-order-imports`;
  if (batch.queue !== mainQueue && batch.queue !== `${mainQueue}-dlq`) throw new Error("Unrecognized import queue");
  for (const item of batch.messages) {
    const parsed = importMessage.safeParse(item.body);
    if (!parsed.success) {
      console.warn("Discarded a malformed order import message.");
      item.ack();
      continue;
    }
    const message = parsed.data;
    try {
      const initial = await getCaller(env.AUTH_DB, message.userId, message.orgId);
      const route = await backgroundTenantRoute(env.AUTH_DB, message.orgId);
      if (route) {
        const getAuthority = async () => {
          const current = initial?.role === "admin"
            ? await getCaller(env.AUTH_DB, message.userId, message.orgId)
            : initial;
          if (!current) return "The person who started the import is no longer a company member.";
          return current.role === "admin" ? null : "The person who started the import no longer has import permission.";
        };
        await processImportMessage(forTenant({ orgId: message.orgId, ...route }, env), getAuthority,
          message, batch.queue === `${mainQueue}-dlq`);
      }
      item.ack();
    } catch {
      console.warn("Order import delivery will retry.", { requestId: message.requestId, attempts: item.attempts });
      item.retry();
    }
  }
}
