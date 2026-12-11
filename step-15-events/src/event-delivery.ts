import { forTenant } from "./database";
import { eventMessage, pendingEvents, publishEvent } from "./event-store";
import { getCaller } from "./membership";
import { backgroundTenantRoute } from "./tenant";

export const eventsQueue = "learn-mcp-step-15-events";

export async function dispatchEvents(env: Env) {
  // The schedule acts as a service dispatcher. Only the consumer may publish,
  // after rechecking the user on whose behalf the event was recorded.
  const { results } = await env.AUTH_DB.prepare("SELECT id FROM organization ORDER BY id").all<{ id: string }>();
  for (const { id: orgId } of results) {
    try {
      const route = await backgroundTenantRoute(env.AUTH_DB, orgId);
      if (!route) continue;
      const pending = await pendingEvents(forTenant({ orgId, ...route }, env));
      if (pending.length) await env.EVENTS.sendBatch(pending.map((body) => ({ body })));
    } catch {
      console.warn("Event outbox dispatch will retry on the next schedule.", { orgId, actor: "event-dispatcher" });
    }
  }
}

export async function consumeEvents(batch: MessageBatch<unknown>, env: Env) {
  for (const message of batch.messages) {
    const parsed = eventMessage.safeParse(message.body);
    if (!parsed.success) {
      message.ack();
      continue;
    }
    if (batch.queue === `${eventsQueue}-dlq`) {
      // The outbox persists until publication; the dispatcher can resend after recovery.
      console.warn("Event delivery exhausted its queue retries.", { requestId: parsed.data.requestId });
      message.ack();
      continue;
    }
    const { orgId, userId } = parsed.data;
    try {
      const route = await backgroundTenantRoute(env.AUTH_DB, orgId);
      if (route) {
        const status = await publishEvent(forTenant({ orgId, ...route }, env), parsed.data,
          () => getCaller(env.AUTH_DB, userId, orgId));
        if (status === "refused") console.warn("Event publication refused: authority changed.", { orgId, userId, requestId: parsed.data.requestId });
      }
      message.ack();
    } catch {
      message.retry();
    }
  }
}
