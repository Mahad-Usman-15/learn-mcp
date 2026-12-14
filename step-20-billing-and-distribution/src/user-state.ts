import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import { forTenant } from "./database";
import { createdOrder, newOrder } from "./order-schemas";
import { createOrder } from "./order-tools";
import type { TenantContext } from "./tenant";
import { getCaller } from "./membership";

const draftLifetime = 24 * 60 * 60 * 1000;
const writeWindow = 60_000;
const writeLimit = 20;
const draftKey = "draft";
export const draftId = z.uuid();
export const addDraftInput = newOrder.pick({ customer_id: true, ordered_on: true })
  .extend(newOrder.shape.items.element.shape);
export const draftSchema = newOrder.extend({
  draft_id: draftId,
  expires_at: z.iso.datetime(),
  pending: z.boolean(),
});
type Draft = z.infer<typeof draftSchema>;
type Saved = z.infer<typeof createdOrder>;
type Submission = { saved: Saved } | { code: "draft_not_found" | "not_found" | "draft_pending" | "order_unconfirmed" };

export class UserState extends DurableObject<Env> {
  // Concurrent retries join the same in-flight operation. The persisted draft ID
  // still makes a retry safe after an object restart or a lost database response.
  #submission?: { id: string; result: Promise<Submission> };

  takeWrite() {
    return this.#takeRateLimit("writes", writeLimit);
  }

  takeRequest() {
    return this.#takeRateLimit("requests", 120);
  }

  #takeRateLimit(key: string, limit: number) {
    return this.ctx.storage.transaction(async (tx) => {
      const now = Date.now();
      const calls = (await tx.get<number[]>(key) ?? []).filter((time) => time > now - writeWindow);
      if (calls.length >= limit) return { retryAfterMs: calls[0] + writeWindow - now };
      await tx.put(key, [...calls, now]);
      return { retryAfterMs: 0 };
    });
  }

  viewDraft() {
    return this.ctx.storage.transaction((tx) => this.#currentDraft(tx));
  }

  async submissionReceipt(id: string) {
    const saved = await this.ctx.storage.get<Saved>("last-order");
    return saved?.order_id === id ? saved : undefined;
  }

  addToDraft({ customer_id, ordered_on, product_id, quantity }: z.infer<typeof addDraftInput>) {
    return this.ctx.storage.transaction(async (tx) => {
      const previous = await this.#currentDraft(tx);
      if (previous?.pending) return { code: "draft_pending" } as const;
      if (previous && (previous.customer_id !== customer_id || previous.ordered_on !== ordered_on)) {
        return { code: "different_order" } as const;
      }
      const items = previous?.items ?? [];
      const item = items.find((line) => line.product_id === product_id);
      if (item) item.quantity += quantity;
      else items.push({ product_id, quantity });
      const expires = Date.now() + draftLifetime;
      const parsed = draftSchema.safeParse({
        draft_id: previous?.draft_id ?? crypto.randomUUID(), customer_id, ordered_on, items,
        expires_at: new Date(expires).toISOString(), pending: false,
      });
      if (!parsed.success) return { code: "draft_too_large" } as const;
      await tx.put(draftKey, parsed.data);
      await tx.setAlarm(expires);
      return { draft: parsed.data };
    });
  }

  clearDraft(expected: string) {
    return this.ctx.storage.transaction(async (tx) => {
      const draft = await this.#currentDraft(tx);
      if (draft?.pending) return { code: "draft_pending" } as const;
      if (draft && JSON.stringify(draft) !== expected) return { code: "draft_not_found" } as const;
      if (draft) {
        await tx.delete(draftKey);
        await tx.deleteAlarm();
      }
      return { cleared: !!draft };
    });
  }

  async submit(id: string, caller: TenantContext, expected: string): Promise<Submission> {
    if (this.#submission) {
      return this.#submission.id === id ? this.#submission.result : { code: "draft_pending" };
    }
    const result = this.#save(id, caller, expected).catch(() => ({ code: "order_unconfirmed" } as const));
    this.#submission = { id, result };
    try {
      return await result;
    } finally {
      this.#submission = undefined;
    }
  }

  async #save(id: string, caller: TenantContext, expected: string): Promise<Submission> {
    const state = await this.ctx.storage.transaction(async (tx) => {
      const receipt = await tx.get<Saved>("last-order");
      if (receipt?.order_id === id) return { saved: receipt };
      const draft = await this.#currentDraft(tx);
      if (!draft || draft.draft_id !== id || JSON.stringify(draft) !== expected || Date.parse(draft.expires_at) <= Date.now()) {
        return { code: "draft_not_found" } as const;
      }
      const pending = { ...draft, pending: true };
      await tx.put(draftKey, pending);
      return { draft: pending };
    });
    if (!state.draft) return state;
    const { customer_id, ordered_on, items } = state.draft;
    const input = newOrder.parse({ customer_id, ordered_on, items });
    const fresh = await getCaller(this.env.AUTH_DB, caller.userId, caller.orgId);
    const saved = fresh?.role === caller.role
      ? await createOrder(forTenant(caller, this.env), input, id, caller, true)
      : null;
    return this.ctx.storage.transaction(async (tx) => {
      const draft = await tx.get<Draft>(draftKey);
      if (saved) {
        await tx.put("last-order", saved);
        if (draft?.draft_id === id) {
          await tx.delete(draftKey);
          await tx.deleteAlarm();
        }
        return { saved };
      }
      if (draft?.draft_id === id) await tx.put(draftKey, { ...draft, pending: false });
      return { code: "not_found" };
    });
  }

  async alarm() {
    await this.ctx.storage.transaction(async (tx) => {
      const draft = await this.#currentDraft(tx);
      if (draft) {
        await tx.setAlarm(Math.max(Date.now() + 1000, Date.parse(draft.expires_at)));
      }
    });
  }

  async #currentDraft(tx: DurableObjectTransaction) {
    const draft = await tx.get<Draft>(draftKey);
    if (!draft) return null;
    if (Date.parse(draft.expires_at) > Date.now() || this.#submission?.id === draft.draft_id) return draft;
    await tx.delete(draftKey);
    return null;
  }
}
