import { env } from "cloudflare:workers";
import { neonConfig } from "@neondatabase/serverless";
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

it("keeps admin access scoped to the connected company and applies membership changes to existing tokens", async () => {
  const admin = await authorize();
  const outsider = await authorize();
  await env.AUTH_DB.prepare(
    "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'member', ?)",
  ).bind(crypto.randomUUID(), admin.orgId, outsider.userId, new Date().toISOString()).run();
  const member = await authorize(outsider.email, admin.orgId);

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

it("routes every sales read through the company in the verified token", async () => {
  const admin = await authorize();
  const other = await authorize();
  const input = { from: "2026-01-01", to: "2026-02-01" };
  const requests: string[][] = [];
  const previousFetch = neonConfig.fetchFunction;
  neonConfig.fetchFunction = async (_url: string, init?: RequestInit) => {
    const { query, params } = z.object({ query: z.string(), params: z.array(z.string()) })
      .parse(JSON.parse(String(init?.body)));
    requests.push(params);
    const amount = params[0] === admin.orgId ? "101.00" : "31.00";
    if (query.includes("expanded_flat_sales")) {
      return Response.json({
        fields: [
          ...["flat_total", "normalized_total", "city_count", "conflict_count"].map((name) => ({ name, dataTypeID: 25 })),
          ...["cities", "conflicts"].map((name) => ({ name, dataTypeID: 114 })),
        ],
        rows: [[amount, amount, "1", "0", "[]", "[]"]],
      });
    }
    return Response.json({
      fields: [{ name: "month", dataTypeID: 25 }, { name: "revenue", dataTypeID: 25 }],
      rows: [["2026-01", amount]],
    });
  };

  try {
    const listing = z.object({ result: z.object({ tools: z.array(z.object({
      name: z.string(), annotations: z.object({ readOnlyHint: z.literal(true) }),
    })) }) }).parse(await rpcResult(admin.access_token, "tools/list"));
    expect(listing.result.tools.map(({ name }) => name).sort()).toEqual([
      "answer_business_question", "compare_designs", "describe_schema", "list_company_members",
    ]);
    expect(await rpcResult(admin.access_token, "tools/call", { name: "describe_schema" })).toMatchObject({
      result: { structuredContent: { schema: "sales", tables: expect.arrayContaining([
        expect.objectContaining({ name: "order_items", primaryKey: ["org_id", "order_id", "line_no"] }),
      ]) } },
    });
    for (const [user, amount] of [[admin, "101.00"], [other, "31.00"]] as const) {
      expect(await rpcResult(user.access_token, "tools/call", {
        name: "answer_business_question", arguments: { ...input, question: "monthly_revenue" },
      })).toMatchObject({ result: { structuredContent: { rows: [{ month: "2026-01", revenue: amount }] } } });
      expect(await rpcResult(user.access_token, "tools/call", {
        name: "compare_designs", arguments: input,
      })).toMatchObject({ result: { structuredContent: { flat_total: amount, normalized_total: amount } } });
    }
    expect(await rpcResult(other.access_token, "tools/call", {
      name: "compare_designs", arguments: { ...input, orgId: admin.orgId },
    })).toMatchObject({ result: { isError: true } });
    expect(await rpcResult(admin.access_token, "tools/call", {
      name: "answer_business_question", arguments: { ...input, question: "arbitrary_sql" },
    })).toMatchObject({ result: { isError: true } });
    expect(await rpcResult(admin.access_token, "tools/call", {
      name: "compare_designs", arguments: { from: input.to, to: input.from },
    })).toMatchObject({ result: { isError: true, structuredContent: { code: "invalid_dates" } } });
    expect(requests).toEqual([
      [admin.orgId, input.from, input.to, "13"],
      [admin.orgId, input.from, input.to, "12"],
      [other.orgId, input.from, input.to, "13"],
      [other.orgId, input.from, input.to, "12"],
    ]);
  } finally {
    neonConfig.fetchFunction = previousFetch;
  }
});
