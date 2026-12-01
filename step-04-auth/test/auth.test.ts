import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { z } from "zod";
import { authorize, origin, request, resource, rpc, rpcResult } from "./client";

it("challenges anonymous and invalid tokens and serves both discovery documents", async () => {
  for (const token of [null, "invalid-token"]) {
    const response = await rpc(token, "tools/list");
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain(
      `resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
    );
  }
  const metadata = await request("/.well-known/oauth-protected-resource/mcp");
  expect(await metadata.json()).toMatchObject({
    resource, authorization_servers: [`${origin}/api/auth`], scopes_supported: ["mcp:tools"],
  });
  const server = await request("/.well-known/oauth-authorization-server/api/auth");
  expect(await server.json()).toMatchObject({
    issuer: `${origin}/api/auth`,
    client_id_metadata_document_supported: true,
    registration_endpoint: `${origin}/api/auth/oauth2/register`,
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: expect.arrayContaining(["none"]),
  });
  expect((await request("/mcp", { headers: { Origin: "https://other.example.org" } })).status).toBe(403);
});

it("isolates tools and resources within and across companies, and applies membership changes to existing tokens", async () => {
  const admin = await authorize();
  const outsider = await authorize();
  await env.AUTH_DB.prepare(
    "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'member', ?)",
  ).bind(crypto.randomUUID(), admin.orgId, outsider.userId, new Date().toISOString()).run();
  const member = await authorize(outsider.email, admin.orgId);

  const create = await rpcResult(admin.access_token, "tools/call", {
    name: "create_note", arguments: { title: "Private", body: "Only the author can see this." },
  });
  const { result: { structuredContent: { id } } } = z.object({
    result: z.object({ structuredContent: z.object({ id: z.uuid() }) }),
  }).parse(create);

  for (const token of [member.access_token, outsider.access_token]) {
    expect(await rpcResult(token, "tools/call", { name: "list_notes" }))
      .toMatchObject({ result: { structuredContent: { notes: [] } } });
    for (const name of ["get_note", "delete_note"]) {
      expect(await rpcResult(token, "tools/call", { name, arguments: { id } }))
        .toMatchObject({ result: { isError: true } });
    }
    expect(await rpcResult(token, "resources/list")).toMatchObject({ result: { resources: [] } });
    expect(await rpcResult(token, "resources/read", { uri: `note://${id}` }))
      .toMatchObject({ error: { code: -32602 } });
  }
  expect(await rpcResult(admin.access_token, "resources/read", { uri: `note://${id}` }))
    .toMatchObject({ result: { contents: [{ text: "Only the author can see this." }] } });

  const roster = { name: "list_company_members" };
  const forbidden = { result: { isError: true, structuredContent: { status: 403 } } };
  expect(await rpcResult(admin.access_token, "tools/call", roster)).toMatchObject({
    result: { structuredContent: {
      members: expect.arrayContaining([{ name: "Test user", role: "admin" }, { name: "Test user", role: "member" }]),
      truncated: false,
    } },
  });
  expect(await rpcResult(member.access_token, "tools/call", roster)).toMatchObject(forbidden);
  expect(await rpcResult(outsider.access_token, "tools/call", roster)).toMatchObject({
    result: { structuredContent: { members: [{ role: "admin" }] } },
  });

  const refresh = await member.refresh();
  const refreshed = z.object({ access_token: z.string(), refresh_token: z.string() }).parse(await refresh.json());
  expect(refreshed.refresh_token).not.toBe(member.refresh_token);
  expect(await rpcResult(refreshed.access_token, "tools/call", roster)).toMatchObject(forbidden);

  await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE organizationId = ? AND userId = ?")
    .bind(admin.orgId, admin.userId).run();
  expect(await rpcResult(admin.access_token, "tools/call", roster)).toMatchObject(forbidden);
  await env.AUTH_DB.prepare("DELETE FROM member WHERE organizationId = ? AND userId = ?")
    .bind(admin.orgId, member.userId).run();
  expect((await rpc(refreshed.access_token, "tools/list")).status).toBe(403);
  expect((await rpc(outsider.access_token, "tools/list")).status).toBe(200);
});
