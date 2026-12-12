import type { TenantQuery } from "./database";
import { z } from "zod";
import type { TenantDatabase } from "./database";
import type { Caller } from "./membership";

export const eventNames = z.enum(["order.created", "sales.threshold_reached"]);
const amount = z.string().regex(/^\d+\.\d{2}$/);
export const orderEvent = z.strictObject({ order_id: z.uuid(), total_usd: amount, customer_name: z.string().max(120) });
export const thresholdEvent = z.strictObject({ month: z.string().regex(/^\d{4}-\d{2}$/), total_usd: amount, threshold_usd: amount });
const eventBase = z.object({ eventId: z.uuid(), timestamp: z.iso.datetime() });
export const occurrence = z.discriminatedUnion("name", [
  eventBase.extend({ name: z.literal("order.created"), data: orderEvent }),
  eventBase.extend({ name: z.literal("sales.threshold_reached"), data: thresholdEvent }),
]);
type EventName = z.infer<typeof eventNames>;
type Db = TenantQuery;

export const eventMessage = z.strictObject({
  orgId: z.string().min(1).max(128), userId: z.string().min(1).max(128), requestId: z.uuid(), eventId: z.uuid(),
});
export type EventMessage = z.infer<typeof eventMessage>;

export async function recordOrderEvents(db: Db, caller: Caller, orderId: string, date: string) {
  const actor = [caller.orgId, caller.userId, caller.role, orderId];
  const order = await db.query<{ event_id: string }>(`
    INSERT INTO step17_operations.event_outbox (org_id, user_id, actor_role, request_id, name, data)
    SELECT $1, $2, $3, $4::text::uuid, 'order.created',
      jsonb_build_object('order_id', $4::text, 'total_usd', sum(i.quantity * i.unit_price)::text,
        'customer_name', left(c.name, 120))
    FROM sales.orders o JOIN sales.order_items i USING (org_id, order_id)
    JOIN sales.customers c USING (org_id, customer_id)
    WHERE o.org_id = $1 AND o.order_id = $4 GROUP BY c.name
    RETURNING event_id
  `, actor);
  const threshold = await db.query<{ event_id: string }>(`
    WITH totals AS (
      SELECT coalesce(sum(i.quantity * i.unit_price), 0) AS total,
        coalesce(sum(i.quantity * i.unit_price) FILTER (WHERE i.order_id = $4), 0) AS increase
      FROM sales.orders o JOIN sales.order_items i USING (org_id, order_id)
      WHERE o.org_id = $1 AND o.ordered_on >= date_trunc('month', $5::date)
        AND o.ordered_on < date_trunc('month', $5::date) + interval '1 month'
    )
    INSERT INTO step17_operations.event_outbox (org_id, user_id, actor_role, request_id, name, data)
    SELECT $1, $2, $3, $4::text::uuid, 'sales.threshold_reached',
      jsonb_build_object('month', to_char($5::date, 'YYYY-MM'), 'total_usd', total::text,
        'threshold_usd', settings.sales_threshold::text)
    FROM totals CROSS JOIN sales.company_settings settings
    WHERE settings.org_id = $1 AND settings.sales_threshold > 0
      AND total - increase < settings.sales_threshold AND total >= settings.sales_threshold
    ON CONFLICT DO NOTHING
    RETURNING event_id
  `, [...actor, date]);
  return [...order.rows, ...threshold.rows].map(({ event_id }) => ({
    orgId: caller.orgId, userId: caller.userId, requestId: orderId, eventId: event_id,
  }));
}

export function pendingEvents(inCompany: TenantDatabase) {
  return inCompany(async (db, orgId) => {
    const { rows } = await db.query(`
      SELECT org_id AS "orgId", user_id AS "userId", request_id AS "requestId", event_id AS "eventId"
      FROM step17_operations.event_outbox WHERE org_id = $1 AND position IS NULL AND NOT refused
      ORDER BY created_at, event_id LIMIT 100
    `, [orgId]);
    return z.array(eventMessage).parse(rows);
  });
}

export function publishEvent(inCompany: TenantDatabase, message: EventMessage, authority: () => Promise<Caller | null>) {
  return inCompany(async (db, orgId) => {
    if (orgId !== message.orgId) return "ignored";
    // Position allocation follows commit order. A cursor can never skip a late commit.
    await db.query("SELECT pg_advisory_xact_lock(1615, hashtext($1))", [orgId]);
    const { rows: [event] } = await db.query<{ actor_role: Caller["role"] }>(`
      SELECT actor_role FROM step17_operations.event_outbox
      WHERE org_id = $1 AND event_id = $2 AND user_id = $3 AND request_id = $4
        AND position IS NULL AND NOT refused
    `, [orgId, message.eventId, message.userId, message.requestId]);
    if (!event) return "ignored";
    const caller = await authority();
    if (!caller || caller.orgId !== orgId || caller.userId !== message.userId || caller.role !== event.actor_role) {
      await db.query("UPDATE step17_operations.event_outbox SET refused = true WHERE org_id = $1 AND event_id = $2", [orgId, message.eventId]);
      return "refused";
    }
    await db.query(`
      UPDATE step17_operations.event_outbox SET position = (
        SELECT coalesce(max(position), 0) + 1 FROM step17_operations.event_outbox WHERE org_id = $1
      ) WHERE org_id = $1 AND event_id = $2
    `, [orgId, message.eventId]);
    return "published";
  });
}

export function eventHead(inCompany: TenantDatabase) {
  return inCompany(async (db, orgId) => {
    const { rows } = await db.query<{ head: string }>(
      "SELECT coalesce(max(position), 0)::text AS head FROM step17_operations.event_outbox WHERE org_id = $1", [orgId],
    );
    return rows[0].head;
  });
}

export function readEvents(inCompany: TenantDatabase, limit: number, name?: EventName, after?: string, maxAgeMs?: number) {
  return inCompany(async (db, orgId) => {
    const { rows } = await db.query<{
      event_id: string; name: EventName; data: unknown; created_at: Date; position: string;
    }>(`
      SELECT event_id, name, data, created_at, position::text FROM step17_operations.event_outbox
      WHERE org_id = $1 AND position IS NOT NULL AND ($2::text IS NULL OR name = $2)
        AND ($3::bigint IS NULL OR position > $3)
        AND ($5::bigint IS NULL OR created_at >= now() - $5::bigint * interval '1 millisecond')
      ORDER BY step17_operations.event_outbox.position ${after === undefined ? "DESC" : "ASC"} LIMIT $4
    `, [orgId, name, after, limit, maxAgeMs]);
    return rows.map(({ event_id, created_at, name, data, position }) => ({
      event: occurrence.parse({ eventId: event_id, timestamp: created_at.toISOString(), name, data }), position,
    }));
  });
}
