import { z } from "zod";
import type { Caller } from "./membership";

const maximumBodyBytes = 96 * 1024;
const toolCall = z.object({
  method: z.literal("tools/call"), id: z.union([z.string(), z.number()]).optional(),
  params: z.object({ name: z.string() }),
});
const taskMutation = z.object({ method: z.enum(["tasks/update", "tasks/cancel"]) });
const toolNames = new Set([
  "add_policy_document", "add_to_draft", "answer_business_question", "approve_report", "bulk_import_orders",
  "clear_draft", "compare_designs", "create_order", "describe_schema", "find_products", "generate_sales_report",
  "get_company_settings", "get_import_status", "get_my_plan", "get_order", "get_report_status", "get_sales_kpis", "get_sales_summary", "invite_member",
  "list_company_members", "list_my_companies", "list_orders", "list_recent_events", "open_order_form",
  "remove_member", "search_sales_policy", "start_sales_report", "submit_draft", "update_company_playbook",
  "update_company_settings", "upgrade_company_plan", "view_draft",
]);

export async function limitMcpBody(request: Request) {
  if (!request.body) return { request };
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maximumBodyBytes);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > bytes.length) {
        void reader.cancel().catch(() => undefined);
        return { response: Response.json({ error: "MCP request exceeds 96 KiB." }, { status: 413 }) };
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const body = bytes.subarray(0, length);
  const bounded = new Request(request, { body });
  try {
    const message: unknown = JSON.parse(new TextDecoder().decode(body));
    const tool = toolCall.safeParse(message);
    const name = tool.success ? tool.data.params.name : undefined;
    return {
      request: bounded, name: name && toolNames.has(name) ? name : undefined,
      id: tool.success ? tool.data.id : undefined, taskMutation: taskMutation.safeParse(message).success,
    };
  } catch {
    // Leave protocol-level malformed JSON handling to the MCP SDK.
    return { request: bounded };
  }
}

export async function auditTool(response: Response, caller: Caller, name: string, traceId: string, durationMs: number) {
  const shape = z.object({
    error: z.object({ code: z.number().optional() }).optional(),
    result: z.object({
      isError: z.boolean().optional(),
      resultType: z.string().optional(),
      structuredContent: z.object({ code: z.string().optional() }).optional(),
    }).optional(),
  });
  let outcome = response.ok ? "unknown" : `http_${response.status}`;
  let errorType = response.ok ? undefined : outcome;
  try {
    if (response.ok) {
      const body = await response.text();
      const data = response.headers.get("content-type")?.includes("text/event-stream")
        ? body.split("\n").find((line) => line.startsWith("data: "))?.slice(6)
        : body;
      const parsed = data ? shape.safeParse(JSON.parse(data)) : null;
      if (parsed?.success) {
        const { result, error } = parsed.data;
        if (result?.resultType === "input_required" || result?.structuredContent?.code === "confirmation_required") {
          outcome = "confirmation_requested";
        } else if (error || result?.isError) {
          outcome = "refused_or_failed";
          errorType = error?.code === undefined ? "tool_error" : `rpc_${error.code}`;
        }
        else if (result) outcome = "accepted";
      }
    }
  } catch {
    // Audit does not reveal a downstream error, interrupt delivery, or log the body.
  }
  console.info("stockroom.tool", {
    orgId: caller.orgId, userId: caller.userId, name, outcome, errorType, traceId,
    durationMs: Math.max(0, Math.round(durationMs)), time: new Date().toISOString(),
  });
}
