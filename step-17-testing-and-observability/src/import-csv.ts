import { parse } from "csv-parse/sync";
import { z } from "zod";
import { newOrder } from "./order-schemas";

export const maxCsvBytes = 32 * 1024;
export const maxImportRows = 500;
export const rowsPerMessage = 50;
const header = ["customer_id", "ordered_on", "product_id", "quantity"];
export const importId = z.uuid();
export const importMessage = z.strictObject({
  orgId: z.string().min(1).max(256),
  userId: z.string().min(1).max(256),
  requestId: z.uuid(),
  importId,
  firstRow: z.int().min(1).max(maxImportRows),
  rows: z.array(z.array(z.string().max(maxCsvBytes))).min(1).max(rowsPerMessage),
});
export type ImportMessage = z.infer<typeof importMessage>;

export function parseImportCsv(csv: string): string[][] {
  if (new TextEncoder().encode(csv).length > maxCsvBytes) throw new Error("CSV must be at most 32 KiB.");
  let records: string[][];
  try {
    records = parse(csv, { bom: true, relax_column_count: true, skip_empty_lines: true, trim: true });
  } catch {
    throw new Error("CSV syntax is invalid. Check quoted fields and try again.");
  }
  const [columns, ...rows] = records;
  if (columns?.join(",") !== header.join(",") || columns.length !== header.length) {
    throw new Error(`Use this header: ${header.join(",")}.`);
  }
  if (!rows.length || rows.length > maxImportRows) throw new Error("Send between 1 and 500 data rows.");
  return rows;
}

export function validateImportRow(fields: string[], row_number: number) {
  if (fields.length !== header.length) return { row_number, failure_reason: "Expected four columns." };
  const [customer_id, ordered_on, product_id, units] = fields.map((field) => field.trim());
  const quantity = /^[0-9]+$/.test(units) ? Number(units) : NaN;
  const value = newOrder.safeParse({ customer_id, ordered_on, items: [{ product_id, quantity }] });
  if (!value.success || customer_id.includes("\0") || product_id.includes("\0")) {
    return { row_number, failure_reason: "Invalid customer ID, order date, product ID or quantity (use 1–100,000)." };
  }
  return { row_number, customer_id, ordered_on, product_id, quantity };
}
