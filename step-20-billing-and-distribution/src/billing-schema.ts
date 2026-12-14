import { z } from "zod";

export const paidPlan = z.enum(["growth", "pro"]);
export const planDetails = z.object({
  plan_id: z.enum(["starter", "growth", "pro"]),
  monthly_limit: z.int().positive(), monthly_price_cents: z.int().nonnegative(),
});
export const planUsage = planDetails.extend({
  month: z.string(), used: z.int().nonnegative(), upgrade_available: z.boolean(),
});
