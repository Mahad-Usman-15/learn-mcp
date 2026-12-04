import { Client } from "pg";
import type { Caller } from "./membership";

export type TenantDatabase = <T>(run: (db: Pick<Client, "query">, orgId: string) => Promise<T>) => Promise<T>;

export function forTenant(ctx: Caller, connectionString: () => string): TenantDatabase {
  return async (run) => {
    if (!ctx.orgId) throw new Error("Verified company required.");
    const db = new Client({ connectionString: connectionString(), connectionTimeoutMillis: 5_000 });
    try {
      await db.connect();
      await db.query("BEGIN");
      try {
        await db.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
        const result = await run(db, ctx.orgId);
        await db.query("COMMIT");
        return result;
      } catch (error) {
        await db.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    } finally {
      // Hyperdrive, rather than the Worker, pools the underlying connections.
      await db.end().catch(() => undefined);
    }
  };
}
