import { createHash } from "node:crypto";
import { acceptedContent, createRequestStateCodec, inputRequired, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getCaller, type Caller } from "./membership";
import { error } from "./sales-tools";

const ttlSeconds = 300;
const form = z.object({ confirmation_text: z.string().min(1).max(128) });
const formCapability = z.object({
  "io.modelcontextprotocol/clientCapabilities": z.object({ elicitation: z.object({ form: z.object({}) }) }),
});
const tokenSchema = z.object({
  nonce: z.uuid(), action: z.string(), digest: z.string().regex(/^[a-f0-9]{64}$/), expires: z.int(),
});

export const fallbackConfirmation = {
  confirmation_token: z.string().max(2048).optional(),
  confirmation_text: form.shape.confirmation_text.optional(),
};

export function confirmationCodec(key: string, caller: Caller) {
  return createRequestStateCodec({
    key, ttlSeconds,
    bind: (ctx) => JSON.stringify([caller.orgId, caller.userId, ctx.mcpReq.method]),
  });
}

function argumentDigest(args: unknown) {
  return createHash("sha256").update(JSON.stringify(args, (_, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
  })).digest("hex");
}

export function confirmationGuard(env: Env, caller: Caller) {
  const codec = confirmationCodec(env.CONFIRMATION_SECRET, caller);
  return async (
    ctx: ServerContext, action: string, summary: string, phrase: string,
    args: Record<string, unknown> & z.infer<z.ZodObject<typeof fallbackConfirmation>>,
  ) => {
    const { confirmation_token, confirmation_text, ...actionArgs } = args;
    const digest = argumentDigest(actionArgs);
    const inputResponses = ctx.mcpReq.inputResponses;
    const state = ctx.mcpReq.requestState();
    const supported = formCapability.safeParse(ctx.mcpReq.envelope).success;
    const refused = () => error("Confirmation is missing, invalid or expired. Start again to review the action.", "confirmation_invalid");
    if (inputResponses === undefined && state === undefined && confirmation_token === undefined && confirmation_text === undefined) {
      const payload = { nonce: crypto.randomUUID(), action, digest, expires: Math.floor(Date.now() / 1000) + ttlSeconds };
      const sealed = await codec.mint(payload, ctx);
      const message = `${summary} To confirm, type ${phrase}. This confirmation expires in five minutes.`;
      if (supported) {
        return inputRequired({
          requestState: sealed,
          inputRequests: { confirm: inputRequired.elicit({ message, requestedSchema: form }) },
        });
      }
      return {
        ...error(`${message} Ask the user for that text, then call again with the same arguments and the confirmation token.`, "confirmation_required"),
        structuredContent: { code: "confirmation_required", confirmation_token: sealed },
      };
    }

    try {
      const native = state !== undefined || inputResponses !== undefined;
      if ((native && (confirmation_token !== undefined || confirmation_text !== undefined)) ||
        (!native && !confirmation_token)) return refused();
      const token = tokenSchema.safeParse(native ? state : await codec.verify(confirmation_token!, ctx));
      const answer = native ? acceptedContent(inputResponses, "confirm", form)?.confirmation_text : confirmation_text;
      const now = Math.floor(Date.now() / 1000);
      if (!token.success || token.data.action !== action || token.data.digest !== digest ||
        token.data.expires <= now || answer !== phrase) return refused();
      const fresh = await getCaller(env.AUTH_DB, caller.userId, caller.orgId);
      if (fresh?.role !== caller.role) return error("Company authority changed; reconnect before retrying.", "forbidden");
      const [, consumed] = await env.AUTH_DB.batch([
        env.AUTH_DB.prepare("DELETE FROM tool_confirmations WHERE expires_at <= ?").bind(now),
        env.AUTH_DB.prepare("INSERT OR IGNORE INTO tool_confirmations VALUES (?, ?)").bind(token.data.nonce, token.data.expires),
      ]);
      if (consumed.meta.changes !== 1) return error("This confirmation has already been used.", "confirmation_replayed");
      return null;
    } catch {
      return refused();
    }
  };
}

export type ConfirmAction = ReturnType<typeof confirmationGuard>;
