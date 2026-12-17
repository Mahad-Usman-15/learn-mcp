Live `/mcp` URL: https://learn-mcp-step-03.mahadusman2008.workers.dev/mcp

## Why each feature is a tool, resource or prompt

| Feature | Primitive | Why |
| --- | --- | --- |
| `create_note`, `delete_note` | Tools | The model calls an explicit operation when the user asks it to change a note. |
| `list_notes`, `get_note` | Tools | The model can discover and read notes on demand, including in clients without a resource picker. |
| `note://{id}` | Resource | The host or user can attach a specific note by URI. The resource exposes the same full body the tool reads. |
| `summarize_notes` | Prompt | The user chooses a reusable summary request. The optional `tag` narrows the task to notes whose bodies contain that hashtag, such as `#delivery`. |

The read tools and resources serve different entry points to the same dataset, so both are useful. `summarize_notes` returns instructions for a read-only task, with no KV writes. It uses the notes in scope; this step doesn't track creation dates for automatic weekly filtering.

MCP prompts are still supported by the protocol, but they are rarely used because they depend on the user finding and selecting them in a host UI that may not expose them. A Step 10 skill gives the model a reusable procedure it can discover and load when the task calls for it. That avoids relying on a client-specific prompt picker when the client supports the Skills over MCP extension.

## Resource-list changes

After `create_note` or `delete_note` finishes its KV write, the handler tells clients with an open `subscriptions/listen` stream that requested `resourcesListChanged` to refresh. The notification reaches open streams on that handler instance only. Clients can call `resources/list` directly to refresh regardless of whether they received the notification. Step 03 uses its own KV namespace, bound as `NOTES`.

## Testing in clients

Local verification: the Workers tests cover paginated resource discovery, full note reads, and prompt arguments. MCP Inspector listed and read a sample note and retrieved `summarize_notes` with `tag=delivery`. A separate Streamable HTTP check received a list-change event after both creating and deleting a note.

Live verification: MCP Inspector discovered all four tools, listed and read **Delivery handover (sample)** from Step 03's KV, and retrieved `summarize_notes` both with and without `tag=delivery`. The sample note is available for client testing.

In [claude.ai](https://claude.ai/customize/connectors) or Claude Desktop, add the URL as a custom connector named **Stockroom Notes**, with **No sign-in**. In a new chat, open **+ → Connectors → Add to Stockroom Notes** (enable the connector first if needed). Pick a note by title to attach it. From the same menu, pick **Summarize notes** and send the resulting message. Leave `tag` blank for all notes or enter `delivery` to match `#delivery` in the note body. If the Desktop menu doesn't show resources or prompts, try claude.ai and record what Desktop showed.

Observed in claude.ai: the chat showed the attached note and the `summarize_notes` template, and Claude summarized **Delivery handover (sample)** for `#delivery`.

In [ChatGPT Plugins](https://chatgpt.com/plugins), choose **+ → Add custom MCP server**, enter the URL, configure no authentication, and choose **Create as a plugin**. Install it and select **Stockroom Notes** with `@` in a new chat. OpenAI documents discovery of the server's tools but doesn't document a native picker for standalone MCP resources or prompts. If you don't see one, ask: “Use Stockroom Notes to list my notes and read their full bodies, then summarize only the ones tagged #delivery.” This exercises the tool fallback.

Observed in ChatGPT on December 1, 2026: the chat did not show a menu to attach a note as an MCP resource or select `summarize_notes`. The tool fallback worked: ChatGPT listed and retrieved **Delivery handover (sample)**, showed its full body, and summarized it for `#delivery`. MCP Inspector separately verified the deployed resource and prompt.

If a client lacks those controls, launch MCP Inspector with `npx @modelcontextprotocol/inspector@latest` and connect over **Streamable HTTP** using the same URL. Under **Resources**, list the resources, then select or read a `note://…` URI and verify its full text. Under **Prompts**, list prompts, select `summarize_notes`, and get it both with no tag and with `tag=delivery`. Inspector displays the prompt messages returned by the server; it doesn't generate the summary. Record what each client actually exposes and capture the checklist screenshots.

## Reflection

- **What I learned:** A resource supplies the saved note, while a prompt supplies reusable instructions for what to do with it.
- **What was hard and how I got past it:** ChatGPT did not show the resource or prompt picker I saw in Claude. I verified both in MCP Inspector and used the note tools to complete the same summary in ChatGPT.
- **What I’ll learn next:** I want to learn how to make sure both the tools and the note resources respect the signed-in user’s access.
