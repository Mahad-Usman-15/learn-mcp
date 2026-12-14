import { DurableObject } from "cloudflare:workers";

interface Counter {
  month: string;
  used: number;
  reportCharges: string[];
}

export class CompanyUsage extends DurableObject<Env> {
  claimEventRecovery() {
    return this.ctx.storage.transaction(async (tx) => {
      const now = Date.now();
      const last = await tx.get<number>("event-recovery") ?? 0;
      if (now - last < 60000) return false;
      await tx.put("event-recovery", now);
      return true;
    });
  }

  async meter(limit: number, units = 0, reportId?: string) {
    return this.ctx.storage.transaction(async (tx) => {
      const month = new Date().toISOString().slice(0, 7);
      const stored = await tx.get<Counter>("usage");
      const counter = stored?.month === month ? stored : { month, used: 0, reportCharges: [] };
      if (reportId && counter.reportCharges.includes(reportId)) {
        return { month, allowed: true, used: counter.used };
      }
      const allowed = units === 0 || counter.used + units <= limit;
      if (allowed && units > 0) {
        counter.used += units;
        if (reportId) counter.reportCharges.push(reportId);
        await tx.put("usage", counter);
      }
      return { month, allowed, used: counter.used };
    });
  }
}
