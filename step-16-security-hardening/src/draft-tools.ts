import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createdOrder } from "./order-schemas";
import { error, readOnly, result } from "./sales-tools";
import type { TenantContext } from "./tenant";
import { addDraftInput, draftId, draftSchema, type UserState } from "./user-state";
import type { WriteGuard } from "./write-limit";
import { writeAccess } from "./scopes";
import { fallbackConfirmation, type ConfirmAction } from "./tool-confirmation";

const write = { ...readOnly, readOnlyHint: false };
const draftResult = z.object({ draft: draftSchema.nullable() });
const messages = {
  draft_pending: "This draft has a submission in progress or unconfirmed. Retry submit_draft with the same draft ID.",
  different_order: "Use the current draft's customer and date, or clear it before starting another order.",
  draft_too_large: "A draft can contain at most 25 products and 100,000 units per product.",
  draft_not_found: "That draft is no longer current. Use view_draft to check your draft.",
  not_found: "Customer or product not found. Check the IDs before starting a corrected draft.",
  order_unconfirmed: "Could not confirm the order. Retry submit_draft with the same draft ID.",
};

export function registerDraftTools(
  server: McpServer, state: DurableObjectStub<UserState>, caller: TenantContext, checkWrite: WriteGuard, confirm: ConfirmAction,
) {
  server.registerTool("add_to_draft", {
    scopeChallenge: writeAccess,
    description: "Add one product to your private order draft. Repeated products increase their quantity. " +
      "Use the same customer ID and order date for every line. This does not create an order.",
    inputSchema: addDraftInput,
    outputSchema: draftResult,
    annotations: { ...write, idempotentHint: false },
  }, async (input) => {
    const limited = await checkWrite();
    if (limited) return limited;
    try {
      const added = await state.addToDraft(input);
      if (added.code) return error(messages[added.code], added.code);
      return result(`Draft ${added.draft.draft_id} now has ${added.draft.items.length} product(s).`, { draft: added.draft });
    } catch {
      return error("Could not confirm the draft edit. Use view_draft before retrying.", "user_state_unavailable");
    }
  });

  server.registerTool("view_draft", {
    description: "Show your private order draft and its ID. This does not create an order.",
    inputSchema: z.strictObject({}),
    outputSchema: draftResult,
    annotations: readOnly,
  }, async () => {
    try {
      const draft = await state.viewDraft();
      const lines = draft?.items.map(({ product_id, quantity }) => `${product_id} × ${quantity}`).join(", ");
      return result(draft
        ? `Draft ${draft.draft_id} for ${draft.customer_id} on ${draft.ordered_on}: ${lines}.`
        : "You have no current draft.", { draft });
    } catch {
      return error("Could not read your draft. Try again shortly.", "user_state_unavailable");
    }
  });

  server.registerTool("clear_draft", {
    scopeChallenge: writeAccess,
    description: "Discard your current unsaved draft when explicitly requested. Does not delete a saved order.",
    inputSchema: z.strictObject(fallbackConfirmation),
    outputSchema: z.object({ cleared: z.boolean() }),
    annotations: { ...write, destructiveHint: true, idempotentHint: true },
  }, async (input, ctx) => {
    const limited = await checkWrite();
    if (limited) return limited;
    try {
      const draft = await state.viewDraft();
      if (!draft) return result("You have no current draft.", { cleared: false });
      const approval = await confirm(ctx, "clear_draft", `Discard unsaved draft ${draft.draft_id}.`,
        "DISCARD DRAFT", { ...input, draft });
      if (approval) return approval;
      const outcome = await state.clearDraft(JSON.stringify(draft));
      if (outcome.code) return error(messages[outcome.code], outcome.code);
      return result(outcome.cleared ? "Draft discarded." : "You have no current draft.", { cleared: outcome.cleared });
    } catch {
      return error("Could not confirm that the draft was cleared. Use view_draft to check.", "user_state_unavailable");
    }
  });

  server.registerTool("submit_draft", {
    scopeChallenge: writeAccess,
    description: "Save your reviewed draft as a real order only when explicitly requested. " +
      "Pass the draft ID returned by view_draft. Retrying the same ID cannot create a duplicate order.",
    inputSchema: z.strictObject({ draft_id: draftId, ...fallbackConfirmation }),
    outputSchema: createdOrder,
    annotations: { ...write, idempotentHint: true },
  }, async (input, ctx) => {
    const limited = await checkWrite();
    if (limited) return limited;
    const { draft_id } = input;
    try {
      const draft = await state.viewDraft();
      if (draft?.draft_id !== draft_id) {
        const saved = await state.submissionReceipt(draft_id);
        return saved ? result(`Order ${draft_id} was already saved.`, createdOrder.parse(saved))
          : error(messages.draft_not_found, "draft_not_found");
      }
      const approval = await confirm(ctx, "submit_draft",
        `Save draft ${draft_id} for customer ${draft.customer_id} on ${draft.ordered_on} with ${draft.items.length} line(s).`,
        draft_id, { ...input, draft });
      if (approval) return approval;
      const outcome = await state.submit(draft_id, caller, JSON.stringify(draft));
      if ("code" in outcome) return error(messages[outcome.code], outcome.code);
      return result(`Saved order ${outcome.saved.order_id} with ${outcome.saved.line_count} line(s).`, outcome.saved);
    } catch {
      return error(`Could not confirm order ${draft_id}. Retry submit_draft with the same draft ID.`, "order_unconfirmed");
    }
  });
}
