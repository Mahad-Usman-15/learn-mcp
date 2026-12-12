import { z } from "zod";
import { salesDate } from "./order-schemas";

export const reportId = z.uuid();
export const reportRange = z.strictObject({
  from: salesDate.describe("First sales date to include."),
  to: salesDate.describe("Exclusive end date."),
});
export const reportHandle = z.strictObject({ run_id: reportId });
export const reportState = z.enum([
  "queued", "awaiting_confirmation", "reading_sales", "awaiting_approval", "published", "refused", "failed", "cancelled",
]);
const total = z.object({ key: z.string(), revenue: z.string() });
export const reportSummary = z.object({
  currency: z.literal("USD"),
  revenue: z.string(),
  lines: z.int().nonnegative(),
  by_month: z.array(total),
  top_products: z.array(total).max(10),
  top_customers: z.array(total).max(10),
});
export const reportStatus = reportHandle.extend({
  ...reportRange.shape,
  status: reportState,
  message: z.string(),
  report: reportSummary.optional(),
});
export type ReportState = z.infer<typeof reportState>;
export type ReportRange = z.infer<typeof reportRange>;
export type ReportSummary = z.infer<typeof reportSummary>;

// Compare calendar months, including a leap-day start or month-end cutoff.
export function fitsMonths({ from, to }: ReportRange, months: number) {
  const anniversary = new Date(`${from}T00:00:00Z`);
  const day = anniversary.getUTCDate();
  anniversary.setUTCDate(1);
  anniversary.setUTCMonth(anniversary.getUTCMonth() + months + 1, 0);
  anniversary.setUTCDate(Math.min(day, anniversary.getUTCDate()));
  return to > from && new Date(`${to}T00:00:00Z`) <= anniversary;
}
