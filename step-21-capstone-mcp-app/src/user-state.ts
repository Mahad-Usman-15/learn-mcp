import { DurableObject } from "cloudflare:workers";
import type { z } from "zod";
import type { draft, draftInput } from "./schemas";

type Draft = z.infer<typeof draft>;

export class UserState extends DurableObject<Env> {
  async viewDraft(): Promise<Draft | null> {
    return await this.ctx.storage.get<Draft>("draft") ?? null;
  }

  saveDraft({ expected_revision, ...values }: z.infer<typeof draftInput>) {
    return this.ctx.storage.transaction(async (tx) => {
      const previous = await tx.get<Draft>("draft");
      if ((previous?.revision ?? null) !== expected_revision) return null;
      const next = { ...values, revision: crypto.randomUUID() };
      await tx.put("draft", next);
      await tx.setAlarm(Date.now() + 86400000);
      return next;
    });
  }

  takeRequest() {
    return this.ctx.storage.transaction(async (tx) => {
      const now = Date.now();
      const calls = (await tx.get<number[]>("requests") ?? []).filter((time) => time > now - 60000);
      if (calls.length >= 120) return calls[0] + 60000 - now;
      await tx.put("requests", [...calls, now]);
      return 0;
    });
  }

  async alarm() {
    await this.ctx.storage.transaction(async (tx) => {
      const scheduled = await tx.getAlarm();
      if (scheduled === null || scheduled <= Date.now()) await tx.delete("draft");
    });
  }
}
