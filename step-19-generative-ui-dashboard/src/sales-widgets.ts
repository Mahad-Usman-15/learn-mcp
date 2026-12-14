import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { widgetHtml } from "../dist/widgets";
import { readOnly, result } from "./sales-tools";

export const ordersWidgetUri = "ui://stockroom/orders-table.html";
export const salesWidgetUri = "ui://stockroom/sales-chart.html";
export const kpiWidgetUri = "ui://stockroom/sales-kpis.html";
const orderFormUri = "ui://stockroom/order-form.html";

export function registerSalesWidgets(server: McpServer) {
  for (const [name, uri, text] of [
    ["Orders table", ordersWidgetUri, widgetHtml.orders],
    ["Sales chart", salesWidgetUri, widgetHtml.sales],
    ["Sales KPI cards", kpiWidgetUri, widgetHtml.kpis],
    ["Order entry form", orderFormUri, widgetHtml.form],
  ] as const) {
    registerAppResource(server, name, uri, {}, async () => ({
      contents: [{
        uri, mimeType: RESOURCE_MIME_TYPE, text,
        _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
      }],
    }));
  }

  registerAppTool(server, "open_order_form", {
    description: "Open a blank interactive order-entry form for the user to fill in and submit. This tool does not create an order.",
    inputSchema: z.strictObject({}),
    outputSchema: z.object({ message: z.string() }),
    annotations: readOnly,
    _meta: { ui: { resourceUri: orderFormUri } },
  }, async () => {
    const message = "Fill in the order form and press Create order. If no form is visible, provide a customer ID, order date, and the product IDs and quantities, then ask to create the order.";
    return result(message, { message });
  });
}
