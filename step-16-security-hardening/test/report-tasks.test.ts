import { env } from "cloudflare:workers";
import { Client } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { forTenant } from "../src/database";
import { advanceConfirmation, ownerRemoved } from "../src/report-confirmation";
import { cancelReportTask } from "../src/report-tasks";
import { workflowId, type ReportRow } from "../src/report-store";
import { authorize, rpc, rpcResult } from "./client";

const capability = { extensions: { "io.modelcontextprotocol/tasks": {} } };
const dates = { from: "2026-01-01", to: "2027-07-01" };

afterEach(() => vi.restoreAllMocks());

async function fixture() {
  const { orgId, userId, access_token } = await authorize();
  const taskId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const caller = { orgId, userId, role: "admin", tier: "shared", binding: "HYPERDRIVE" } as const;
  const row: ReportRow = {
    ...dates, user_id: userId, request_id: requestId, status: "awaiting_confirmation", summary: null, message: null,
    created_at: new Date(), updated_at: new Date(), is_task: true, confirmation_response: null,
  };
  vi.spyOn(Client.prototype, "connect").mockResolvedValue();
  vi.spyOn(Client.prototype, "end").mockResolvedValue();
  const query = vi.spyOn(Client.prototype, "query").mockImplementation((async (sql: string, args: unknown[]) => {
    if (sql.includes("SELECT") && sql.includes("FROM step16_operations.reports")) {
      return { rows: args[0] === orgId && args[1] === taskId && args[2] === userId ? [row] : [] };
    }
    if (sql.includes("UPDATE step16_operations.reports SET status") && args[2] === row.status) {
      row.status = args[3] as ReportRow["status"];
      row.message = args[4] as string;
      return { rowCount: 1 };
    }
    return { rows: [] };
  }) as Client["query"]);
  return {
    row, query, taskId, requestId, caller, token: access_token, inCompany: forTenant(caller, env),
  };
}

it("advertises Tasks and checks company ownership before getting or cancelling an ID", async () => {
  const owned = await fixture();
  const outsider = await authorize();
  expect(await rpcResult(owned.token, "server/discover")).toMatchObject({
    result: { capabilities: { extensions: { "io.modelcontextprotocol/tasks": {} } } },
  });
  for (const method of ["tasks/get", "tasks/cancel"]) {
    expect(await rpcResult(outsider.access_token, method, { taskId: owned.taskId }, capability))
      .toMatchObject({ error: { code: -32602, message: expect.stringContaining("No task was found") } });
  }
  const noCapability = await rpc(owned.token, "tasks/get", { taskId: owned.taskId });
  expect(noCapability.status).toBe(400);
  expect(await noCapability.json()).toMatchObject({ error: { code: -32021 } });
  expect(owned.row.status).toBe("awaiting_confirmation");
});

it("persists an owner cancellation before terminating its Workflow", async () => {
  const owned = await fixture();
  const terminate = vi.fn(async () => {
    expect(owned.row.status).toBe("cancelled");
  });
  const get = vi.fn(async () => ({ terminate, status: async () => ({ status: "terminated" as const }) }));
  expect(await cancelReportTask(owned.inCompany, owned.caller, env.AUTH_DB, { get }, owned.taskId)).toBe("cancelled");
  expect(get).toHaveBeenCalledWith(await workflowId(owned.caller.orgId, owned.taskId));
  expect(terminate).toHaveBeenCalledOnce();
});

it("cancels input-required work if the starter was removed before the confirmed answer can be used", async () => {
  const { caller, inCompany, requestId, row, taskId } = await fixture();
  const envelope = { ...caller, requestId, reportId: taskId };
  expect(await advanceConfirmation(inCompany, env.AUTH_DB, envelope, false)).toEqual({ kind: "waiting" });
  row.confirmation_response = true;
  await env.AUTH_DB.prepare("DELETE FROM member WHERE organizationId = ? AND userId = ?")
    .bind(caller.orgId, caller.userId).run();
  expect(await advanceConfirmation(inCompany, env.AUTH_DB, envelope, false)).toEqual({ kind: "stopped" });
  expect(row).toMatchObject({ status: "cancelled", message: ownerRemoved });
});
