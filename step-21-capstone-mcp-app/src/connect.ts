import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { z } from "zod";
import { authPath, companyPage, type createAuth } from "./auth";
import { connectStyles } from "./connect-style";
import { getCaller, listCompanies, provisionPersonalCompany } from "./membership";

const redirectResult = z.object({ redirect: z.literal(true), url: z.string() });

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function page(title: string, step: string, body: string, nonce: string): Response {
  return new Response(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Stockroom Inventory</title>
  <style nonce="${nonce}">${connectStyles}</style>
</head>
<body>
  <main>
    <header class="brand"><span class="brand-mark" aria-hidden="true">S</span> Stockroom Inventory</header>
    <section class="card" aria-labelledby="page-title">
      <p class="eyebrow">${step}</p>
      <h1 id="page-title" tabindex="-1">${title}</h1>
      ${body}
    </section>
  </main>
</body>
</html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`,
    },
  });
}

export async function handleInvitation(
  request: Request, origin: string, auth: ReturnType<typeof createAuth>["auth"],
): Promise<Response> {
  const url = new URL(request.url);
  const id = z.uuid().safeParse(url.searchParams.get("id"));
  if (!id.success) return new Response("Invalid invitation link.", { status: 400 });
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
  }
  const session = await auth.api.getSession({ headers: request.headers });
  if (request.method === "GET") {
    return page("Company invitation", "Stockroom account", session
      ? `<p>Signed in as ${escapeHtml(session.user.email)}. Only the invited, verified account can join.</p>
         <form method="post"><button type="submit">Accept invitation</button></form>`
      : `<p>Sign in with the account that received this invitation. If you need a test account, create it when connecting Stockroom in your MCP client first.</p>
         <form method="post">
           <label class="field">Email <input name="email" type="email" autocomplete="username" required></label>
           <label class="field">Password <input name="password" type="password" autocomplete="current-password" required></label>
           <button type="submit">Sign in</button>
         </form>`, crypto.randomUUID());
  }
  if (request.headers.get("Origin") !== origin ||
      request.headers.get("Content-Type") !== "application/x-www-form-urlencoded") {
    return new Response("Invalid invitation request.", { status: 403 });
  }

  const headers = new Headers({ Origin: origin, "Content-Type": "application/json" });
  for (const name of ["Cookie", "CF-Connecting-IP"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const post = (path: string, body: Record<string, unknown>) => auth.handler(
    new Request(`${origin}${authPath}${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
  );
  if (!session) {
    const form = await request.formData();
    const signedIn = await post("/sign-in/email", { email: form.get("email"), password: form.get("password") });
    if (!signedIn.ok) return new Response("Sign-in failed. Go back and try again.", { status: 401 });
    const response = new Response(null, { status: 303, headers: { Location: url.pathname + url.search, "Cache-Control": "no-store" } });
    for (const cookie of signedIn.headers.getSetCookie()) response.headers.append("Set-Cookie", cookie);
    return response;
  }
  if (!session.user.emailVerified) {
    return new Response("Verify the invited email before accepting.", { status: 403 });
  }
  const accepted = await post("/organization/accept-invitation", { invitationId: id.data });
  if (!accepted.ok) {
    return new Response("Invitation could not be accepted. Check the link and signed-in account.", { status: accepted.status });
  }
  return page("Invitation accepted", "Company membership", "<p>Reconnect Stockroom Inventory in your MCP client to choose the new company.</p>", crypto.randomUUID());
}

export async function handleConnect(
  request: Request,
  origin: string,
  db: D1Database,
  flow: ReturnType<typeof createAuth>,
): Promise<Response> {
  const url = new URL(request.url);
  const auth = flow.auth;
  const { secret } = await auth.$context;
  const query = url.searchParams;
  const signed = new Set(["sig", "ba_param", ...query.getAll("ba_param")]);
  const oauthQuery = new URLSearchParams([...query].filter(([key]) => signed.has(key))).toString();
  if (!(await verifyOAuthQueryParams(oauthQuery, secret))) {
    return new Response("This connection request expired or is invalid. Restart from your MCP client.", { status: 400 });
  }

  if (url.pathname === "/connect/sign-in" && request.method === "GET") {
    const nonce = crypto.randomUUID();
    return page("Sign in to Stockroom Inventory", "1 of 2 · Stockroom account", `
<p class="muted">Use your Stockroom bootcamp test account to connect your inventory data.</p>
<noscript><p>Enable JavaScript, then reopen this connection from your MCP client.</p></noscript>
<form id="sign-in" method="post" hidden>
  <label class="field" id="display-name" hidden>Display name
    <input name="name" autocomplete="name" maxlength="80" disabled>
  </label>
  <label class="field">Email
    <input name="email" type="email" autocomplete="username" required>
  </label>
  <label class="field">Password
    <input name="password" type="password" autocomplete="current-password" required>
    <span class="hint" id="password-hint" hidden>Use at least 12 characters.</span>
  </label>
  <button type="submit" id="submit">Sign in</button>
  <button type="button" class="secondary" id="switch-mode">Create test account</button>
  <p class="status" role="status" id="status"></p>
</form>
<script nonce="${nonce}">
const form = document.getElementById("sign-in");
const status = document.getElementById("status");
const title = document.getElementById("page-title");
const nameField = document.getElementById("display-name");
const nameInput = form.elements.namedItem("name");
const passwordInput = form.elements.namedItem("password");
const passwordHint = document.getElementById("password-hint");
const submit = document.getElementById("submit");
const switchMode = document.getElementById("switch-mode");
let creating = false;
form.hidden = false;

switchMode.addEventListener("click", () => {
  creating = !creating;
  nameField.hidden = !creating;
  nameInput.disabled = !creating;
  nameInput.required = creating;
  nameInput.setCustomValidity("");
  passwordInput.value = "";
  passwordInput.autocomplete = creating ? "new-password" : "current-password";
  passwordHint.hidden = !creating;
  if (creating) {
    passwordInput.minLength = 12;
    passwordInput.setAttribute("aria-describedby", "password-hint");
  } else {
    passwordInput.removeAttribute("minlength");
    passwordInput.removeAttribute("aria-describedby");
  }
  title.textContent = creating ? "Create a test account" : "Sign in to Stockroom Inventory";
  submit.textContent = creating ? "Create test account" : "Sign in";
  switchMode.textContent = creating ? "Back to sign in" : "Create test account";
  status.textContent = "";
  status.removeAttribute("data-error");
  title.focus();
});
nameInput.addEventListener("input", () => nameInput.setCustomValidity(""));

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const action = creating ? "sign-up" : "sign-in";
  const { email, password, name } = Object.fromEntries(new FormData(form));
  if (creating && !name.trim()) {
    nameInput.setCustomValidity("Enter a display name.");
    nameInput.reportValidity();
    return;
  }
  submit.disabled = true;
  switchMode.disabled = true;
  status.removeAttribute("data-error");
  status.textContent = creating ? "Creating your account…" : "Signing in…";
  try {
    const response = await fetch("${authPath}/" + action + "/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, name: name?.trim(), oauth_query: location.search.slice(1) }),
    });
    if (!response.ok) throw new Error(creating
      ? "Could not create the account. Check your details, or sign in if you already have an account."
      : "Could not sign in. Check your email and password and try again.");
    const result = await response.json();
    if (!result.redirect || !result.url) throw new Error("Signed in. Restart the connection from your MCP client.");
    location.assign(result.url);
  } catch (error) {
    status.setAttribute("data-error", "");
    status.textContent = error.message;
    submit.disabled = false;
    switchMode.disabled = false;
  }
});
</script>`, nonce);
  }

  if (url.pathname !== companyPage || !["GET", "POST"].includes(request.method)) {
    return new Response("Method not allowed", { status: 405 });
  }
  if (request.method === "POST" && (
    request.headers.get("Origin") !== origin ||
    request.headers.get("Content-Type") !== "application/x-www-form-urlencoded"
  )) {
    return new Response("Invalid company selection request.", { status: 403 });
  }
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Sign in again from your MCP client.", { status: 401 });

  if (request.method === "GET") {
    const nonce = crypto.randomUUID();
    await provisionPersonalCompany(db, session.user.id);
    const companies = await listCompanies(db, session.user.id);
    const verifiedQuery = new URLSearchParams(oauthQuery);
    const callback = verifiedQuery.get("redirect_uri") ?? "";
    const clientId = verifiedQuery.get("client_id") ?? "";
    const scopes = verifiedQuery.get("scope") ?? "MCP tools";
    return page("Connect a company", "2 of 2 · Approve access", `
<p class="muted">Choose which company to connect. The connector can read sales data and create orders. Admins can also manage settings and membership.</p>
<dl class="access">
  <div><dt>Signed in as</dt><dd>${escapeHtml(session.user.email)}</dd></div>
  <div><dt>Returns to</dt><dd>${escapeHtml(callback)}</dd></div>
  <div><dt>Client ID</dt><dd><code>${escapeHtml(clientId)}</code></dd></div>
  <div><dt>Requested access</dt><dd>${escapeHtml(scopes)}</dd></div>
</dl>
<noscript><p>Enable JavaScript, then reopen this connection from your MCP client.</p></noscript>
<form id="choose-company" method="post" hidden>
  <label class="field">Company <select name="company" required>
    ${companies.map(({ id, name }) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join("")}
  </select></label>
  <button type="submit">Approve and connect</button>
  <p class="status" role="status" id="status"></p>
</form>
<p class="muted footer">Close this page to cancel.</p>
<script nonce="${nonce}">
const form = document.getElementById("choose-company");
const status = document.getElementById("status");
const button = form.querySelector("button");
form.hidden = false;
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  status.removeAttribute("data-error");
  status.textContent = "Connecting your company…";
  try {
    const response = await fetch(location.href, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(new FormData(form)),
    });
    if (!response.ok) throw new Error(await response.text());
    location.assign((await response.json()).url);
  } catch (error) {
    status.setAttribute("data-error", "");
    status.textContent = error.message;
    button.disabled = false;
  }
});
</script>`, nonce);
  }

  const company = (await request.formData()).get("company");
  if (typeof company !== "string" || !(await getCaller(db, session.user.id, company))) {
    return new Response("You are not a member of that company.", { status: 403 });
  }
  flow.selectCompany(company);

  const headers = new Headers({
    "Content-Type": "application/json",
    Origin: origin,
    Cookie: request.headers.get("Cookie") ?? "",
  });
  const clientIp = request.headers.get("CF-Connecting-IP");
  if (clientIp) headers.set("CF-Connecting-IP", clientIp);
  const post = (path: string, body: Record<string, unknown>) =>
    auth.handler(new Request(`${origin}${authPath}${path}`, {
      method: "POST", headers, body: JSON.stringify(body),
    }));

  const continued = await post("/oauth2/continue", { postLogin: true, oauth_query: oauthQuery });
  if (!continued.ok) return new Response("Could not continue. Restart from your MCP client.", { status: 400 });
  const next = new URL(redirectResult.parse(await continued.json()).url, origin);
  if (next.origin !== origin || next.pathname !== companyPage) {
    return Response.json({ url: next.href }, { headers: { "Cache-Control": "no-store" } });
  }

  // Better Auth signs a fresh query after the company step so consent can resume it.
  const consent = await post("/oauth2/consent", { accept: true, oauth_query: next.search.slice(1) });
  if (!consent.ok) return new Response("Could not authorize this connection. Start again from your MCP client.", { status: 400 });
  return Response.json(
    { url: new URL(redirectResult.parse(await consent.json()).url, origin).href },
    { headers: { "Cache-Control": "no-store" } },
  );
}
