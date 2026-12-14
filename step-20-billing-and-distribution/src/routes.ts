import { requireMcpAuth } from "@better-auth/mcp";
import type { StatelessMcpHandler } from "agents/mcp/server";
import { exports, tracing } from "cloudflare:workers";
import { authPath, companyPage, createAuth, scope } from "./auth";
import { handleConnect, handleInvitation } from "./connect";
import { resolveTenant, tenantObjectName, type TenantContext } from "./tenant";
import { auditTool, limitMcpBody } from "./request-security";
import { writeScope } from "./scopes";
import { checkUsage } from "./billing-store";
import { forTenant } from "./database";
import { handleStripeWebhook } from "./stripe";
import { error } from "./sales-tools";
import { recoverEvents } from "./event-delivery";
import { traceOperation } from "./telemetry";

const inspectorOrigins = new Set(["http://localhost:6274", "http://127.0.0.1:6274"]);

export async function handleRequest(request: Request, env: Env, handler: StatelessMcpHandler, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const origin = env.AUTH_ORIGIN;
  const secret = env.BETTER_AUTH_SECRET;
  const localWorker = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (!origin || URL.parse(origin)?.origin !== origin || !secret || secret.length < 32) {
    return new Response("Stockroom Sales authorization is not configured.", { status: 503 });
  }
  if (url.origin !== origin) return new Response("Use the configured Stockroom Sales URL.", { status: 421 });
  if (url.protocol !== "https:" && !localWorker) return new Response("HTTPS is required.", { status: 403 });
  if (url.pathname === "/billing/webhook") return handleStripeWebhook(request, env);
  if (url.pathname === "/billing/return" && request.method === "GET") {
    return new Response("Return to Stockroom and check your plan. The verified Stripe webhook applies any completed change.");
  }

  const resource = `${origin}/mcp`;
  const flow = createAuth(env.AUTH_DB, origin, secret);
  const { auth } = flow;

  if (url.pathname === "/mcp") {
    if (!env.CONFIRMATION_SECRET || env.CONFIRMATION_SECRET.length < 32) {
      return new Response("MCP confirmations are not configured.", { status: 503 });
    }
    const browserOrigin = request.headers.get("Origin");
    if (browserOrigin && browserOrigin !== origin) {
      if (!localWorker || !inspectorOrigins.has(browserOrigin)) {
        return new Response("Origin not allowed.", { status: 403 });
      }
      const cors = {
        "Access-Control-Allow-Origin": browserOrigin,
        "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version, MCP-Method, MCP-Name, MCP-Session-Id",
        "Access-Control-Expose-Headers": "WWW-Authenticate, MCP-Protocol-Version",
        Vary: "Origin",
      };
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      const response = await handleMcp();
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    }
    return handleMcp();
  }

  if (url.pathname === "/connect/invitation") return handleInvitation(request, origin, auth);
  if (url.pathname === companyPage || url.pathname === "/connect/sign-in") {
    return handleConnect(request, origin, env.AUTH_DB, flow);
  }
  if (url.pathname.startsWith(`${authPath}/`) || url.pathname.startsWith("/.well-known/")) {
    return auth.handler(request);
  }
  return new Response("Not found", { status: 404 });

  function handleMcp() {
    return requireMcpAuth(auth, async (verifiedRequest, claims) => {
      if (typeof claims.exp !== "number" || claims.exp <= Date.now() / 1000) {
        return Response.json({ error: "An unexpired access token is required." }, { status: 401 });
      }
      let tenant: TenantContext | null;
      try {
        tenant = await resolveTenant(env.AUTH_DB, claims);
      } catch {
        return Response.json({ error: "Company access is temporarily unavailable." }, { status: 503 });
      }
      if (!tenant) return Response.json({ error: "Company membership is required." }, { status: 403 });
      const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
      let retryAfterMs: number;
      try {
        ({ retryAfterMs } = await exports.UserState.getByName(tenantObjectName(tenant)).takeRequest());
      } catch {
        return Response.json({ error: "Request limit is temporarily unavailable." }, { status: 503 });
      }
      if (retryAfterMs > 0) {
        return Response.json({ error: "MCP request limit reached." }, {
          status: 429, headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) },
        });
      }
      const bounded = await limitMcpBody(verifiedRequest);
      if (bounded.response) return bounded.response;
      if (bounded.taskMutation && !scopes.includes(writeScope)) {
        return Response.json({ error: "The task action requires the write scope." }, {
          status: 403, headers: { "WWW-Authenticate": `Bearer error="insufficient_scope", scope="${scope} ${writeScope}"` },
        });
      }
      const dispatchTool = () => handler.fetch(bounded.request, {
        authInfo: {
          // Authentication is complete; do not give tool callbacks the bearer token.
          token: "",
          clientId: String(claims.azp),
          scopes,
          resource: new URL(resource),
          expiresAt: claims.exp,
          extra: { tenant },
        },
      });
      const name = bounded.name;
      if (name && env.STOCKROOM_EVENT_RECOVERY === "true") {
        ctx.waitUntil(traceOperation("stockroom.queue.recover", () => recoverEvents(tenant, env)));
      }
      const dispatch = async () => {
        if (name && name !== "get_my_plan" && name !== "upgrade_company_plan" && env.BILLING_METERING === "true") {
          const refuse = (message: string, code: string) => Response.json({
            jsonrpc: "2.0", id: bounded.id ?? null, result: error(message, code),
          });
          try {
            const usage = await checkUsage(forTenant(tenant, env), tenant.orgId, 1);
            if (!usage.allowed) return refuse(
              env.BILLING_DIRECTORY_MODE === "true" ? "The monthly limit has been reached. Try again after the UTC month resets."
                : "The company's monthly limit has been reached. Use get_my_plan for usage or ask your admin about a plan change.",
              "plan_limit",
            );
          } catch {
            return refuse("Cannot verify the company's usage. Try again shortly.", "billing_unavailable");
          }
        }
        return dispatchTool();
      };
      const response = name ? await tracing.startActiveSpan(`stockroom.tool.${name}`, async (span) => {
        const started = performance.now();
        const { traceId } = span.spanContext();
        try {
          const reply = await dispatch();
          ctx.waitUntil(auditTool(reply.clone(), tenant, name, traceId, performance.now() - started));
          return reply;
        } catch (error) {
          span.setStatus({ code: "error" });
          ctx.waitUntil(auditTool(new Response(null, { status: 500 }), tenant, name, traceId, performance.now() - started));
          throw error;
        } finally {
          span.end();
        }
      }) : await dispatch();
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      return new Response(response.body, { status: response.status, headers });
    }, { resource, issuer: `${origin}${authPath}`, requiredScopes: [scope] })(request);
  }
}
