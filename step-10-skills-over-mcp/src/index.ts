// Initialize Zod before loading the MCP and Better Auth schemas in the Wrangler bundle.
import { z } from "zod";
import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { companyRole } from "./membership";
import type { TenantContext } from "./tenant";
import { handleRequest } from "./routes";
import { registerSalesTools } from "./sales-tools";
import { registerOrderTools } from "./order-tools";
import { forTenant } from "./database";
import { registerCompanyTools } from "./company-tools";
import { registerRetrievalTools } from "./retrieval-tools";
import { registerSalesWidgets } from "./sales-widgets";
import { registerPlaybookTool } from "./company-playbook";
import { registerSkills } from "./skills";

// Keep the Zod import live in the bundle rather than relying on an unused import.
const emptyInput = z.strictObject({});

function createServer({ authInfo }: McpRequestContext): McpServer {
  const caller = authInfo?.extra?.tenant as TenantContext | undefined;
  if (!caller) throw new Error("The MCP request has no verified company membership.");
  const server = new McpServer({ name: "learn-mcp-step-10", version: "1.0.0" });
  const inCompany = forTenant(caller, env);
  registerSalesTools(server, inCompany);
  registerOrderTools(server, inCompany);
  registerCompanyTools(server, caller, env, inCompany);
  registerRetrievalTools(server, caller, env, inCompany);
  registerSalesWidgets(server);
  registerPlaybookTool(server, caller, inCompany);
  registerSkills(server, caller, inCompany);

  server.registerTool("list_company_members", {
    description: "List names and roles in the connected company. Requires a company admin.",
    inputSchema: emptyInput,
    outputSchema: z.object({
      members: z.array(z.object({ name: z.string(), role: z.enum(["admin", "member"]) })),
      truncated: z.boolean(),
    }),
    annotations: { title: "List company members", readOnlyHint: true, openWorldHint: false },
  }, async () => {
    if (caller.role !== "admin") {
      return {
        content: [{ type: "text", text: "Forbidden (403): only company admins can list company members." }],
        structuredContent: { code: "forbidden", status: 403 },
        isError: true,
      };
    }
    const { results } = await env.AUTH_DB.prepare(
      `SELECT user.name, member.role FROM member JOIN user ON user.id = member.userId
       WHERE member.organizationId = ? ORDER BY user.name, member.id LIMIT 51`,
    ).bind(caller.orgId).all<{ name: string; role: string }>();
    const members = results.slice(0, 50).map(({ name, role }) => ({ name, role: companyRole(role) }));
    const truncated = results.length > members.length;
    return {
      content: [{ type: "text", text: `Returned ${members.length} company members${truncated ? " (first 50 only)" : ""}.` }],
      structuredContent: { members, truncated },
    };
  });

  return server;
}

// The handler is reusable; createServer gives each request a fresh MCP server.
const handler = createMcpHandler(createServer, { route: "/mcp", corsOptions: false });

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env, handler);
  },
} satisfies ExportedHandler<Env>;
