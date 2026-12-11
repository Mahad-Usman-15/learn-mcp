import { requireMcpAuth } from "@better-auth/mcp";
import type { StatelessMcpHandler } from "agents/mcp/server";
import { authPath, companyPage, createAuth, scope } from "./auth";
import { handleConnect, handleInvitation } from "./connect";
import { resolveTenant, type TenantContext } from "./tenant";

const inspectorOrigins = new Set(["http://localhost:6274", "http://127.0.0.1:6274"]);

export async function handleRequest(request: Request, env: Env, handler: StatelessMcpHandler): Promise<Response> {
  const url = new URL(request.url);
  const origin = env.AUTH_ORIGIN;
  const secret = env.BETTER_AUTH_SECRET;
  const localWorker = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (!origin || URL.parse(origin)?.origin !== origin || !secret || secret.length < 32) {
    return new Response("Stockroom Sales authorization is not configured.", { status: 503 });
  }
  if (url.origin !== origin) return new Response("Use the configured Stockroom Sales URL.", { status: 421 });
  if (url.protocol !== "https:" && !localWorker) return new Response("HTTPS is required.", { status: 403 });

  const resource = `${origin}/mcp`;
  const flow = createAuth(env.AUTH_DB, origin, secret);
  const { auth } = flow;

  if (url.pathname === "/mcp") {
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
      let tenant: TenantContext | null;
      try {
        tenant = await resolveTenant(env.AUTH_DB, claims);
      } catch {
        return Response.json({ error: "Company access is temporarily unavailable." }, { status: 503 });
      }
      if (!tenant) return Response.json({ error: "Company membership is required." }, { status: 403 });
      const response = await handler.fetch(verifiedRequest, {
        authInfo: {
          token: verifiedRequest.headers.get("Authorization")?.split(/\s+/)[1] ?? "",
          clientId: String(claims.azp),
          scopes: [scope],
          resource: new URL(resource),
          expiresAt: claims.exp,
          extra: { tenant },
        },
      });
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      return new Response(response.body, { status: response.status, headers });
    }, { resource, requiredScopes: [scope] })(request);
  }
}
