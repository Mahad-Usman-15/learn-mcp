import { requireScopes } from "@modelcontextprotocol/server";

export const scope = "mcp:tools";
export const writeScope = "mcp:write";
export const adminScope = "mcp:admin";
export const writeAccess = requireScopes(scope, writeScope);
export const adminAccess = requireScopes(scope, adminScope);
