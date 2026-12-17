import { Client } from "pg";
import { traceOperation } from "./telemetry";

export type InventoryDatabase = ReturnType<typeof forCompany>;

export function forCompany(orgId: string, connectionString: string) {
  if (!orgId) throw new Error("Verified company required.");
  return <T>(run: (client: Pick<Client, "query">, company: string) => Promise<T>) =>
    traceOperation("inventory.database.transaction", async () => {
      const client = new Client({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 8000 });
      try {
        await client.connect();
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
        const result = await run(client, orgId);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        await client.end().catch(() => undefined);
      }
    });
}
