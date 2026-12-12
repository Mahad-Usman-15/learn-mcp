import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { widgetHtml } from "../dist/widgets";

export const taskStatusUri = "ui://stockroom/task-status.html";

export function registerTaskWidget(server: McpServer) {
  registerAppResource(server, "Sales report progress", taskStatusUri, {}, async () => ({
    contents: [{
      uri: taskStatusUri,
      mimeType: RESOURCE_MIME_TYPE,
      text: widgetHtml.task,
      _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
    }],
  }));
}
