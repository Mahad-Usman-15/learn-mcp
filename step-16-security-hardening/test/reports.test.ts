import { env } from "cloudflare:workers";
import { Client } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { forTenant } from "../src/database";
import { fitsMonths, type ReportState } from "../src/report-schemas";
import { workflowId } from "../src/report-store";
import { reportTransitions } from "../src/report-workflow";
import { authorize } from "./client";

afterEach(() => vi.restoreAllMocks());

it("enforces calendar report limits and namespaces reused run IDs by company", async () => {
  expect(fitsMonths({ from: "2024-02-29", to: "2025-02-28" }, 12)).toBe(true);
  expect(fitsMonths({ from: "2024-02-29", to: "2025-03-01" }, 12)).toBe(false);
  const id = crypto.randomUUID();
  expect(await workflowId("another-company", id)).not.toBe(await workflowId("company", id));
});

it.each(["published", "demoted", "removed"])("rechecks approval and saves one outcome after retry (%s)", async (outcome) => {
  const starter = await authorize();
  const approver = await authorize();
  await env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), starter.orgId, approver.userId, outcome === "demoted" ? "member" : "admin", new Date().toISOString()).run();
  if (outcome === "removed") {
    await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ? AND organizationId = ?")
      .bind(starter.userId, starter.orgId).run();
  }
  const writes: unknown[] = [];
  let state: ReportState = "awaiting_approval";
  vi.spyOn(Client.prototype, "connect").mockResolvedValue();
  vi.spyOn(Client.prototype, "end").mockResolvedValue();
  vi.spyOn(Client.prototype, "query").mockImplementation((async (sql: string, args: unknown[]) => {
    if (sql.includes("FOR UPDATE")) return { rows: [{ status: state, from: "2026-01-01", to: "2027-01-01" }] };
    if (sql.includes("UPDATE step16_operations.reports")) {
      state = args[3] as ReportState;
      writes.push(args.slice(3, 5));
      return { rowCount: 1 };
    }
    return { rows: [] };
  }) as Client["query"]);
  const transition = reportTransitions(forTenant({ orgId: starter.orgId, binding: "HYPERDRIVE" }, env), env.AUTH_DB, {
    orgId: starter.orgId, userId: starter.userId, reportId: crypto.randomUUID(), requestId: crypto.randomUUID(),
  });
  for (let retry = 0; retry < 2; retry++) {
    await transition("awaiting_approval", "published", { approver: approver.userId });
  }
  expect(writes).toEqual([outcome === "published" ? ["published", null] : ["refused", expect.stringContaining(
    outcome === "demoted" ? "no longer has company admin permission" : "no longer a company member",
  )]]);
});
