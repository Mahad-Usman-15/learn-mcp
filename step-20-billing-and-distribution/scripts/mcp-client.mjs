export const protocol = "2026-07-28";

export async function mcpResponse(url, token, method, params = {}) {
  const name = params.name ?? params.uri ?? params.taskId;
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`, "MCP-Protocol-Version": protocol, "MCP-Method": method,
      ...(typeof name === "string" ? { "MCP-Name": name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": protocol,
          "io.modelcontextprotocol/clientInfo": { name: "stockroom-eval", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
}

export async function mcp(url, token, method, params) {
  const response = await mcpResponse(url, token, method, params);
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  const body = await response.text();
  const encoded = response.headers.get("Content-Type")?.includes("text/event-stream")
    ? body.split("\n").find((line) => line.startsWith("data: "))?.slice(6) : body;
  const { error, result } = JSON.parse(encoded);
  if (error || !result) throw new Error(`${method}: MCP error ${error?.code ?? "missing result"}`);
  return result;
}
