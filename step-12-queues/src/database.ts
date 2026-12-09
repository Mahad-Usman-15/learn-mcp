import { Client } from "pg";
import type { TenantContext } from "./tenant";

export type TenantDatabase = <T>(run: (db: Pick<Client, "query">, orgId: string) => Promise<T>) => Promise<T>;

export function forTenant(
  ctx: Pick<TenantContext, "orgId" | "binding">,
  bindings: Pick<Env, "HYPERDRIVE" | "HYPERDRIVE_ENTERPRISE">,
): TenantDatabase {
  return async (run) => {
    if (!ctx.orgId) throw new Error("Verified company required.");
    const connectionString = bindings[ctx.binding]?.connectionString;
    if (!connectionString) throw new Error("Company database is not configured.");
    const db = new Client({ connectionString, connectionTimeoutMillis: 5_000 });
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
