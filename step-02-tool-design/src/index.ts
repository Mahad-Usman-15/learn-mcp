import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

const notePrefix = "note:";
const noteId = z.uuid({
  error: "Provide a valid note ID (UUID) returned by list_notes or create_note.",
}).describe("Note ID returned by list_notes or create_note.");

type NoteMetadata = { title: string };

function toolError(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

function noteNotFound(id: string) {
  return toolError(`Note ${id} was not found. Use list_notes to find a saved note ID, then try again.`);
}

function createServer(): McpServer {
  const notes = env.NOTES;
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "1.0.0",
  });

  server.registerTool(
    "list_notes",
    {
      description:
        "Browse saved notes or find a note ID by title. Returns one page of IDs and titles without note bodies.",
      inputSchema: {
        limit: z.int({ error: "Use a whole number from 1 to 50 for limit." })
          .min(1, { error: "Use a limit from 1 to 50." })
          .max(50, { error: "Use a limit from 1 to 50." }).default(20)
          .describe("Maximum notes to return in this page. Defaults to 20."),
        cursor: z.string({ error: "Omit cursor or pass the previous list_notes cursor unchanged." })
          .min(1, { error: "Omit an empty cursor to start at the first page." })
          .max(4096, { error: "Use the previous list_notes cursor unchanged, or omit it to restart." })
          .optional()
          .describe("Pagination cursor from the previous list_notes result; pass it unchanged."),
      },
      annotations: { title: "List notes", readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit, cursor }) => {
      let page;
      try {
        page = await notes.list<NoteMetadata>({ prefix: notePrefix, limit, cursor });
      } catch {
        return toolError(cursor === undefined
          ? "Could not list notes. Try list_notes again shortly."
          : "Could not load this page. Call list_notes without a cursor to restart, then use the new cursor unchanged.");
      }
      const items = page.keys.flatMap(({ name, metadata }) =>
        metadata ? [{ id: name.slice(notePrefix.length), title: metadata.title }] : [],
      );
      const nextCursor = page.list_complete ? null : page.cursor;
      const summary = items.length === 0
        ? "No notes on this page."
        : `Notes on this page (${items.length}):\n${items.map(({ id, title }) => `- ${title} (ID: ${id})`).join("\n")}`;
      const text = nextCursor === null
        ? summary
        : `${summary}\nMore notes are available. Next page cursor: ${nextCursor}`;

      return {
        content: [{ type: "text", text }],
        structuredContent: { notes: items, nextCursor },
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      description: "Read a saved note's full title and body when its ID is known.",
      inputSchema: { id: noteId },
      annotations: { title: "Get note", readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const { value: body, metadata } = await notes.getWithMetadata<NoteMetadata>(`${notePrefix}${id}`);
      if (body === null || !metadata) {
        return noteNotFound(id);
      }
      const note = { id, title: metadata.title, body };
      const preview = body.length > 160 ? `${body.slice(0, 160)}…` : body;
      return {
        content: [{ type: "text", text: `Note “${note.title}” (ID: ${id})\n\n${preview}` }],
        structuredContent: note,
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      description: "Save a new note with a title and body. Returns its generated ID for later retrieval or deletion.",
      inputSchema: {
        title: z.string({ error: "Provide a title as text (1–120 characters)." })
          .min(1, { error: "Provide a nonblank title (1–120 characters)." })
          .max(120, { error: "Shorten the title to 120 characters or fewer." })
          .regex(/\S/, "Provide a title that is not just whitespace.")
          .describe("Short note title, 1–120 characters."),
        body: z.string({ error: "Provide a body as text (1–5,000 characters)." })
          .min(1, { error: "Provide a nonblank body (1–5,000 characters)." })
          .max(5000, { error: "Shorten the body to 5,000 characters or fewer." })
          .regex(/\S/, "Provide a body that is not just whitespace.")
          .describe("Full note text, 1–5,000 characters."),
      },
      annotations: {
        title: "Create note", readOnlyHint: false, destructiveHint: false,
        idempotentHint: false, openWorldHint: false,
      },
    },
    async ({ title, body }) => {
      const id = crypto.randomUUID();
      // Storing the title as metadata lets KV list notes without fetching their bodies.
      await notes.put(`${notePrefix}${id}`, body, { metadata: { title } });
      return {
        content: [{ type: "text", text: `Created note “${title}” (ID: ${id}).` }],
        structuredContent: { id, title },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      description: "Permanently remove a saved note by ID when the user asks to delete it.",
      inputSchema: { id: noteId },
      annotations: {
        title: "Delete note", readOnlyHint: false, destructiveHint: true,
        idempotentHint: true, openWorldHint: false,
      },
    },
    async ({ id }) => {
      const key = `${notePrefix}${id}`;
      if (await notes.get(key) === null) {
        return noteNotFound(id);
      }
      await notes.delete(key);
      return {
        content: [{ type: "text", text: `Note ${id} was deleted.` }],
        structuredContent: { id },
      };
    },
  );

  return server;
}

// The handler is reusable; createServer gives each request a fresh MCP server.
const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
