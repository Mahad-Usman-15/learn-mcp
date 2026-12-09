import { z } from "zod";
import type { TenantDatabase } from "./database";
import { tenantKey, type TenantContext } from "./tenant";

export const settingsSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/).describe("Three-letter currency preference; does not convert recorded sales."),
  fiscal_year_start: z.string().refine((value) => z.iso.date().safeParse(`2025-${value}`).success)
    .describe("Recurring fiscal year start, MM-DD."),
  sales_threshold: z.string().regex(/^(0|[1-9]\d{0,9})\.\d{2}$/).describe("Nonnegative decimal amount with two places."),
});

const defaults = { currency: "USD", fiscal_year_start: "01-01", sales_threshold: "0.00" };
type Settings = z.infer<typeof settingsSchema>;

export async function getSettings(ctx: TenantContext, cache: KVNamespace, inCompany: TenantDatabase) {
  const key = tenantKey(ctx, "settings");
  const cached = settingsSchema.safeParse(await cache.get(key, "json").catch(() => null));
  if (cached.success) return cached.data;
  const settings = await inCompany(async (db, orgId) => {
    const { rows } = await db.query(
      `SELECT currency, fiscal_year_start, sales_threshold::text
       FROM sales.company_settings WHERE org_id = $1`, [orgId],
    );
    return rows.length ? settingsSchema.parse(rows[0]) : defaults;
  });
  // KV is a short-lived read cache; a cache failure must not hide the database result.
  await cache.put(key, JSON.stringify(settings), { expirationTtl: 60 }).catch(() => undefined);
  return settings;
}

export async function updateSettings(ctx: TenantContext, cache: KVNamespace, inCompany: TenantDatabase, settings: Settings) {
  await inCompany(async (db, orgId) => {
    await db.query(
      `INSERT INTO sales.company_settings (org_id, currency, fiscal_year_start, sales_threshold)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency,
         fiscal_year_start = EXCLUDED.fiscal_year_start, sales_threshold = EXCLUDED.sales_threshold`,
      [orgId, settings.currency, settings.fiscal_year_start, settings.sales_threshold],
    );
  });
  return cache.delete(tenantKey(ctx, "settings")).then(() => true, () => false);
}
