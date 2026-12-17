import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

async function responseError(response, action) {
  const ray = response.headers.get("cf-ray");
  const reference = ray ? ` (Cloudflare Ray ${ray})` : "";
  let hint = "";
  if (response.status === 503) {
    const body = await response.text().catch(() => "");
    hint = /worker exceeded resource limits/i.test(body)
      ? " Cloudflare reports that the Worker exceeded its resource limits."
      : " The OAuth endpoint is temporarily unavailable.";
  }
  if (response.status === 429) {
    const retryAfter = response.headers.get("retry-after") ?? response.headers.get("x-retry-after");
    hint = /^\d+$/.test(retryAfter ?? "")
      ? ` OAuth is rate limited. Retry in ${retryAfter} seconds.`
      : " OAuth is rate limited. Wait a minute before retrying.";
  }
  return new Error(`${action}: HTTP ${response.status}${reference}.${hint}`);
}

export async function loginDemo(url, { email, password, company }, clientName, scope = "mcp:tools") {
  const { origin } = url;
  const auth = "/api/auth";
  const redirect_uri = "https://example.org/callback";
  function request(path, init) {
    const endpoint = new URL(path, origin);
    assert.equal(endpoint.origin, origin);
    return fetch(endpoint, { ...init, redirect: "manual", signal: AbortSignal.timeout(20000) });
  }
  async function json(response, action) {
    if (!response.ok) throw await responseError(response, action);
    return response.json();
  }
  const sendJson = (path, data) => request(path, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const sendForm = (path, data, headers = {}) => request(path, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(data),
  });
  const { client_id } = await json(await sendJson(`${auth}/oauth2/register`, {
    client_name: clientName, redirect_uris: [redirect_uri],
    token_endpoint_auth_method: "none", grant_types: ["authorization_code"],
  }), "Register demo client");
  const code_verifier = randomBytes(48).toString("base64url");
  const query = new URLSearchParams({
    client_id, redirect_uri, resource: url.href, response_type: "code", scope,
    code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  const authorizePath = `${auth}/oauth2/authorize?${query}`;
  const authorizeInit = { headers: { Accept: "text/html" } };
  let authorize = await request(authorizePath, authorizeInit);
  // Retry only the initial GET. Registration and token exchange are POSTs.
  for (const wait of [1000, 2000]) {
    if (authorize.status !== 503) break;
    await authorize.body?.cancel();
    await delay(wait);
    authorize = await request(authorizePath, authorizeInit);
  }
  const signIn = new URL(authorize.headers.get("Location") ?? (await json(authorize, "Authorize")).url, origin);
  assert.equal(signIn.origin, origin);
  const session = await sendJson(`${auth}/sign-in/email`, { email, password, oauth_query: signIn.search.slice(1) });
  const { url: companyUrl } = await json(session, "Sign in");
  const Cookie = session.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const { url: callback } = await json(await sendForm(companyUrl, { company }, { Cookie }), "Select company");
  const redirect = new URL(callback);
  assert.ok(redirect.origin + redirect.pathname === redirect_uri, "Unexpected OAuth callback URL.");
  const code = redirect.searchParams.get("code");
  assert.ok(code, "The demo sign-in did not return an authorization code.");
  const { access_token } = await json(await sendForm(`${auth}/oauth2/token`, {
    grant_type: "authorization_code", client_id, redirect_uri, resource: url.href, code, code_verifier,
  }), "Exchange code");
  assert.equal(typeof access_token, "string");
  return access_token;
}
