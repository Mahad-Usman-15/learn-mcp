import { z } from "zod";
import type { Caller } from "./membership";

const maximumBodyBytes = 96 * 1024;
const toolCall = z.object({
  method: z.literal("tools/call"),
  params: z.object({ name: z.string() }),
});
const toolNames = new Set([
  "list_stock", "list_suppliers", "open_reorder_form", "save_reorder_draft",
  "submit_purchase_order", "list_purchase_orders", "get_purchase_order",
  "approve_purchase_order", "receive_purchase_order", "get_inventory_kpis", "get_reorder_rules",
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
