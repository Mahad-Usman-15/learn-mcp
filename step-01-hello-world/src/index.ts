import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "1.0.0",
  });

  server.registerTool(
    "greet",
    {
      description: "Return a friendly greeting for the supplied name.",
      inputSchema: {
        name: z.string().min(1).max(100),
      },
    },
    async ({ name }) => ({
      content: [{ type: "text", text: `Hello, ${name}!` }],
      structuredContent: { greeting: `Hello, ${name}!` },
    }),
  );

  server.registerTool(
    "get_time",
    {
      description:
        "Return the current time in an IANA timezone, such as America/New_York. Defaults to UTC.",
      inputSchema: {
        timezone: z.string().min(1).max(100).optional(),
      },
    },
    async ({ timezone = "UTC" }) => {
      try {
        const now = new Date();
        const time = new Intl.DateTimeFormat("en-US", {
          dateStyle: "full",
          timeStyle: "long",
          timeZone: timezone,
        }).format(now);

        return {
          content: [{ type: "text", text: `Current time in ${timezone}: ${time}` }],
          structuredContent: { timezone, time, timestamp: now.toISOString() },
        };
      } catch {
        return {
          content: [
            {
              type: "text",
              text: `Invalid IANA timezone: ${timezone}. Try a value such as UTC or America/New_York.`,
            },
          ],
          isError: true,
        };
      }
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
