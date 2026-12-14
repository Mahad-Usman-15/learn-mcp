import { env, exports } from "cloudflare:workers";
import { expect } from "vitest";
import { z } from "zod";

export const origin = "http://localhost:8787";
export const resource = `${origin}/mcp`;
const authPath = "/api/auth";

export function request(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set("Host", new URL(origin).host);
  if (!headers.has("CF-Connecting-IP")) headers.set("CF-Connecting-IP", "192.0.2.10");
  return exports.default.fetch(new Request(new URL(path, origin), { ...init, headers }));
}

function post(path: string, body: Record<string, unknown>, ip: string) {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, "CF-Connecting-IP": ip },
    body: JSON.stringify(body),
  });
}

const redirectResponse = z.object({ url: z.string() });
const redirectUri = "https://example.org/callback";
const tokenResponse = z.object({ access_token: z.string(), refresh_token: z.string() });
let nextTestAddress = 20;

export async function authorize(email = `${crypto.randomUUID()}@example.org`, company?: string, scopes = "mcp:tools mcp:write mcp:admin offline_access") {
  const ip = `192.0.2.${nextTestAddress++}`;
  const registration = await post(`${authPath}/oauth2/register`, {
    client_name: "Stockroom tests",
    redirect_uris: [redirectUri],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
  }, ip);
  const { client_id } = z.object({ client_id: z.string() }).parse(await registration.json());
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const query = new URLSearchParams({
    client_id, redirect_uri: redirectUri, resource, response_type: "code", scope: scopes,
    code_challenge: challenge, code_challenge_method: "S256", state: "test-state",
  });
  const begun = await request(`${authPath}/oauth2/authorize?${query}`, { redirect: "manual" });
  expect(begun.status).toBe(302);
  const signIn = new URL(begun.headers.get("Location")!, origin);
  expect(signIn.pathname).toBe("/connect/sign-in");
  expect((await request(signIn.href)).status).toBe(200);

  const signedIn = await post(`${authPath}/${company ? "sign-in" : "sign-up"}/email`, {
    name: "Test user",
    email,
    password: "a-local-test-password",
    oauth_query: signIn.search.slice(1),
  }, ip);
  const signInBody = await signedIn.json();
  expect(signedIn.status, JSON.stringify(signInBody)).toBe(200);
  const cookie = signedIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const companyUrl = new URL(redirectResponse.parse(signInBody).url, origin);
  expect(companyUrl.pathname).toBe("/connect/company");
  const selection = await request(companyUrl.href, { headers: { Cookie: cookie } });
  expect(selection.status, await selection.clone().text()).toBe(200);
  const user = await env.AUTH_DB.prepare("SELECT id FROM user WHERE email = ?").bind(email).first<{ id: string }>();
  if (!user) throw new Error("Test user was not created");
  const orgId = company ?? `personal-${user.id}`;
  const approve = (companyId: string) => request(companyUrl.href, {
    method: "POST",
    headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ company: companyId }),
  });
  expect((await approve(crypto.randomUUID())).status).toBe(403);
  const approval = await approve(orgId);
  expect(approval.status, await approval.clone().text()).toBe(200);
  const callback = new URL(redirectResponse.parse(await approval.json()).url);
  expect(callback.origin + callback.pathname).toBe(redirectUri);
  expect(callback.searchParams.get("state")).toBe("test-state");
  expect(callback.searchParams.get("iss")).toBe(`${origin}${authPath}`);
  const code = callback.searchParams.get("code");
  expect(code).toBeTruthy();

  async function token(body: Record<string, string>) {
    return request(`${authPath}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id, resource, ...body }),
    });
  }
  const exchange = await token({ grant_type: "authorization_code", code: code!, code_verifier: verifier, redirect_uri: redirectUri });
  const exchangeBody = await exchange.json();
  expect(exchange.status, JSON.stringify(exchangeBody)).toBe(200);
  const tokens = tokenResponse.parse(exchangeBody);
  return {
    ...tokens, email, orgId, userId: user.id, cookie,
    refresh: () => token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }),
  };
}

export async function rpc(
  token: string | null, method: string, params: Record<string, unknown> = {}, capabilities: Record<string, unknown> = {},
) {
  const version = "2026-07-28";
  const headers = new Headers({
    "Content-Type": "application/json", Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": version, "MCP-Method": method,
  });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const name = params.name ?? params.uri ?? params.taskId;
  if (typeof name === "string") headers.set("MCP-Name", name);
  const response = await request("/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientInfo": { name: "step-16-tests", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": capabilities,
        },
      },
    }),
  });
  return response;
}

export async function rpcResult(
  token: string, method: string, params: Record<string, unknown> = {}, capabilities: Record<string, unknown> = {},
) {
  const response = await rpc(token, method, params, capabilities);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  if (response.headers.get("content-type")?.includes("application/json")) return JSON.parse(text) as unknown;
  const data = text.split("\n").find((line) => line.startsWith("data: "));
  if (!data) throw new Error(`Expected an MCP response: ${text}`);
  return JSON.parse(data.slice("data: ".length)) as unknown;
}

const requiredConfirmation = z.object({
  result: z.object({ structuredContent: z.object({
    code: z.literal("confirmation_required"), confirmation_token: z.string(),
  }) }),
});

export async function callConfirmed(token: string, name: string, args: Record<string, unknown>, phrase: string) {
  const first = await rpcResult(token, "tools/call", { name, arguments: args });
  const parsed = requiredConfirmation.safeParse(first);
  if (!parsed.success) return first;
  return rpcResult(token, "tools/call", {
    name, arguments: { ...args, confirmation_token: parsed.data.result.structuredContent.confirmation_token, confirmation_text: phrase },
  });
}
