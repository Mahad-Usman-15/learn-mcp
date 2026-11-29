Live MCP URL: https://learn-mcp-step-02.mahadusman2008.workers.dev/mcp

# Step 02: Designing MCP tools

An MCP tool is an action a server exposes to a model. A model can use a tool to read data or do something on the user's behalf. This server has four tools for listing, reading, creating, and deleting notes stored in Cloudflare Workers KV.

Give each tool one clear job. Use a name that says what it does, a description that explains when to call it, and an input schema that checks what the model sends. Return structured data the model can reuse, plus a short text response. If something goes wrong, say how to recover. Use annotations to tell the client whether the tool reads or changes data.

**Example: `get_note`.** Use it to read a saved note when you know its ID. It requires a UUID and returns the ID, title, and full body as structured data, plus a short text preview. If the note is missing, it suggests using `list_notes` to find a valid ID. The `readOnlyHint` tells the client that the tool doesn't change any data.
