import { exports } from "cloudflare:workers";
import { forTenant } from "./database";
import { eventMessage, pendingEvents, publishEvent } from "./event-store";
import { getCaller } from "./membership";
import { backgroundTenantRoute, tenantKey, type TenantContext } from "./tenant";

export async function recoverEvents(caller: TenantContext, env: Env) {
  try {
    // An authenticated request can requeue its own company's pending events.
    // Publication still rechecks the originating user in the consumer.
    if (!await exports.CompanyUsage.getByName(tenantKey(caller)).claimEventRecovery()) return;
    const pending = await pendingEvents(forTenant(caller, env));
    if (pending.length) await env.EVENTS.sendBatch(pending.map((body) => ({ body })));
  } catch {
    console.warn("Event outbox recovery failed; a later company request can retry.", { orgId: caller.orgId });
  }
}

export async function consumeEvents(batch: MessageBatch<unknown>, env: Env) {
  for (const message of batch.messages) {
    const parsed = eventMessage.safeParse(message.body);
    if (!parsed.success) {
      message.ack();
      continue;
    }
    if (batch.queue === `${env.WORKER_NAME}-events-dlq`) {
      // The outbox persists until publication; the next active request can retry.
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
