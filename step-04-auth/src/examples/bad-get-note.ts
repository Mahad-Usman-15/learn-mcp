import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Deliberately poor tool design for comparison. The live server does not register it.
export function registerBadGetNote(server: McpServer, notes: KVNamespace): void {
  server.registerTool(
    "do_thing",
    {
      inputSchema: { value: z.string().optional() },
    },
    async ({ value }) => {
      const body = value === undefined ? null : await notes.get(`note:${value}`);
      return {
        content: [{ type: "text", text: body ?? "No result." }],
      };
    },
  );
}
