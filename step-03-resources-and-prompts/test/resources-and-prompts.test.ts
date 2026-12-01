import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";
import { z } from "zod";

async function rpc(method: string, params: Record<string, unknown> = {}) {
  const protocolVersion = "2026-07-28";
  const headers = new Headers({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": protocolVersion,
    "mcp-method": method,
  });
  const name = params.name ?? params.uri;
  if (typeof name === "string") {
    headers.set("mcp-name", name);
  }
  const response = await exports.default.fetch(new Request("http://example.com/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
          "io.modelcontextprotocol/clientInfo": { name: "step-03-tests", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  }));
  const text = await response.text();
  if (response.headers.get("content-type")?.includes("application/json")) {
    return JSON.parse(text) as unknown;
  }
  const data = text.split("\n").find((line) => line.startsWith("data: "));
  if (!data) {
    throw new Error(`Expected an MCP response: ${response.status} ${text}`);
  }
  return JSON.parse(data.slice("data: ".length)) as unknown;
}

it("advertises a template and lists all notes across KV pages using titles", async () => {
  const notes = Array.from({ length: 21 }, (_, i) => ({
    id: crypto.randomUUID(),
    title: `Stockroom note ${i}`,
  }));
  await Promise.all(notes.map(({ id, title }) => env.NOTES.put(`note:${id}`, "Body", { metadata: { title } })));

  expect(await rpc("resources/templates/list")).toMatchObject({
    result: { resourceTemplates: [{ uriTemplate: "note://{id}", mimeType: "text/plain" }] },
  });
  const page = z.object({
    result: z.object({ resources: z.array(z.unknown()), nextCursor: z.string().optional() }),
  });
  const first = page.parse(await rpc("resources/list")).result;
  expect(first.resources).toHaveLength(20);
  expect(first.nextCursor).toBeTruthy();
  const last = page.parse(await rpc("resources/list", { cursor: first.nextCursor })).result;
  expect(last.nextCursor).toBeUndefined();
  expect(last.resources).toHaveLength(1);
  expect([...first.resources, ...last.resources]).toEqual(expect.arrayContaining(
    notes.map(({ id, title }) => ({ uri: `note://${id}`, name: id, title, mimeType: "text/plain" })),
  ));
});

it("reads the full note body and returns invalid params for invalid or missing notes", async () => {
  const id = crypto.randomUUID();
  const uri = `note://${id}`;
  const body = `Delivery #shipping\n${"Check the manifest. ".repeat(30)}`;
  await env.NOTES.put(`note:${id}`, body, { metadata: { title: "Delivery" } });
  expect(await rpc("resources/read", { uri })).toMatchObject({
    result: { contents: [{ uri, mimeType: "text/plain", text: body }] },
  });
  for (const invalidUri of ["note://not-a-uuid", `${uri}?extra=1`, `note://${crypto.randomUUID()}`]) {
    expect(await rpc("resources/read", { uri: invalidUri })).toMatchObject({ error: { code: -32602 } });
  }
});

it("lists and renders the prompt with or without a validated tag", async () => {
  const name = "summarize_notes";
  expect(await rpc("prompts/list")).toMatchObject({
    result: { prompts: [{ name, arguments: [{ name: "tag", required: false }] }] },
  });
  for (const args of [{}, { tag: "#shipping" }]) {
    const result = await rpc("prompts/get", { name, arguments: args });
    expect(result).toMatchObject({
      result: {
        messages: [{
          role: "user",
          content: {
            type: "text",
            text: expect.stringContaining("tag" in args ? "exact hashtag #shipping" : "Summarize the saved notes."),
          },
        }],
      },
    });
  }
  expect(await rpc("prompts/get", { name, arguments: { tag: "shipping other" } }))
    .toMatchObject({ error: { code: -32602 } });
});
