import type { TenantDatabase, TenantQuery } from "./database";

export type BillingAction = { kind: "checkout" | "cancel"; ref: string; subscription: string };

export async function planCancelledSince(db: TenantQuery, orgId: string, started: Date) {
  const { rowCount } = await db.query(`
    SELECT org_id FROM step20_operations.company_plans
    WHERE org_id = $1 AND plan_id = 'starter' AND changed_at >= $2 FOR SHARE
  `, [orgId, started]);
  return rowCount === 1;
}

export function applyBillingEvent(inCompany: TenantDatabase, event: { id: string; created: number }, action: BillingAction) {
  return inCompany(async (db, orgId) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 20))", [orgId]);
    const { rowCount } = await db.query(`
      INSERT INTO step20_operations.billing_events (org_id, event_id)
      VALUES ($1, $2) ON CONFLICT DO NOTHING
    `, [orgId, event.id]);
    if (!rowCount) return;
    if (action.kind === "cancel") {
      await db.query(`
        UPDATE step20_operations.company_plans SET plan_id = 'starter', event_created = $3, changed_at = now()
        WHERE org_id = $1 AND subscription_id = $2 AND event_created <= $3 AND plan_id <> 'starter'
      `, [orgId, action.subscription, event.created]);
    } else {
      await db.query(`
        INSERT INTO step20_operations.company_plans (org_id, plan_id, subscription_id, event_created)
        SELECT org_id, plan_id, $3, $4 FROM step20_operations.checkout_sessions WHERE org_id = $1 AND session_id = $2
        ON CONFLICT (org_id) DO UPDATE SET plan_id = excluded.plan_id, subscription_id = excluded.subscription_id,
          event_created = excluded.event_created, changed_at = now()
        WHERE company_plans.event_created < excluded.event_created AND company_plans.plan_id = 'starter'
          AND company_plans.subscription_id <> excluded.subscription_id
      `, [orgId, action.ref, action.subscription, event.created]);
    }
  });
}
