import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { authorize, rpcResult } from "./client";

let owner: Awaited<ReturnType<typeof authorize>>;
beforeAll(async () => {
  owner = await authorize();
});

const toolResponse = z.object({
  result: z.object({
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    structuredContent: z.unknown().optional(),
    isError: z.boolean().optional(),
  }),
});

async function callTool(name: string, args: Record<string, unknown>) {
  return toolResponse.parse(await rpcResult(owner.access_token, "tools/call", { name, arguments: args })).result;
}

it("creates, lists, reads and deletes a note in KV across MCP requests", async () => {
  const title = "Stockroom handover";
  const body = `Check the delivery count tomorrow. ${"Follow up with the warehouse. ".repeat(6)}`;
  const created = await callTool("create_note", { title, body });
  const { id } = z.object({ id: z.uuid() }).parse(created.structuredContent);
  expect(created.content[0]?.text).toContain(`Created note “${title}” (ID: ${id})`);
  const key = `org:${owner.orgId}:user:${owner.userId}:note:${id}`;
  expect(await env.NOTES.get(key)).toBe(body);

  const listed = await callTool("list_notes", {});
  expect(listed.structuredContent).toEqual({
    notes: [{ id, title }],
    nextCursor: null,
  });
  expect(listed.content[0]?.text).toContain(`- ${title} (ID: ${id})`);

  const fetched = await callTool("get_note", { id });
  expect(fetched.structuredContent).toEqual({ id, title, body });
  expect(fetched.content[0]?.text).toBe(`Note “${title}” (ID: ${id})\n\n${body}`);

  const deleted = await callTool("delete_note", { id });
  expect(deleted.structuredContent).toEqual({ id });
  expect(deleted.content[0]?.text).toContain(`Note ${id} was deleted`);
  expect(await env.NOTES.get(key)).toBeNull();
});

it.each(["get_note", "delete_note"])("%s explains how to recover when a note is missing", async (name) => {
  const id = crypto.randomUUID();
  const result = await callTool(name, { id });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain(`Note ${id} was not found. Use list_notes`);
});

it.each([
  { name: "get_note", args: { id: "not-a-uuid" }, hint: "Provide a valid note ID" },
  { name: "delete_note", args: {}, hint: "Provide a valid note ID" },
  { name: "create_note", args: { title: "   ", body: "Text" }, hint: "Provide a title that is not just whitespace" },
  { name: "create_note", args: { title: "Title" }, hint: "Provide a body as text" },
  { name: "list_notes", args: { limit: 51 }, hint: "Use a limit from 1 to 50" },
  { name: "list_notes", args: { cursor: "" }, hint: "Omit an empty cursor" },
])("$name returns a tool error with a next step for invalid input", async ({ name, args, hint }) => {
  const result = await callTool(name, args);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain(hint);
});
