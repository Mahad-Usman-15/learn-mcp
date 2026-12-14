import { expect, it } from "vitest";
import { z } from "zod";
import { authorize, rpc, rpcResult } from "./client";

it("links authenticated tools to static, self-contained MCP Apps resources", async () => {
  const widgets = [
    { name: "list_orders", uri: "ui://stockroom/orders-table.html", key: "orders" },
    { name: "get_sales_summary", uri: "ui://stockroom/sales-chart.html", key: "sales" },
    { name: "get_sales_kpis", uri: "ui://stockroom/sales-kpis.html", key: "kpis" },
    { name: "get_my_plan", uri: "ui://stockroom/billing.html", key: "billing" },
    { name: "open_order_form", uri: "ui://stockroom/order-form.html", key: "form" },
    { name: "get_report_status", uri: "ui://stockroom/task-status.html", key: "task" },
  ];
  const { access_token: token } = await authorize();
  const listing = await rpcResult(token, "tools/list");
  for (const { name, uri, key } of widgets) {
    expect(listing).toMatchObject({
      result: { tools: expect.arrayContaining([expect.objectContaining({
        name, _meta: expect.objectContaining({ ui: { resourceUri: uri } }),
      })]) },
    });
    const resource = z.object({ result: z.object({ contents: z.array(z.object({
      uri: z.string(), mimeType: z.string(), text: z.string(),
    })) }) }).parse(await rpcResult(token, "resources/read", { uri }));
    expect(resource.result.contents).toHaveLength(1);
    const [html] = resource.result.contents;
    expect(html).toMatchObject({ uri, mimeType: "text/html;profile=mcp-app" });
    expect(html.text).toContain(`data-widget="${key}"`);
    expect(html.text).not.toMatch(/<script[^>]+src=|<link[^>]+rel=["']stylesheet/i);
  }
  expect((await rpc(null, "resources/read", { uri: widgets[0].uri })).status).toBe(401);
  expect(await rpcResult(token, "tools/call", { name: "open_order_form" })).toMatchObject({
    result: {
      content: [{ type: "text", text: expect.stringContaining("If no form is visible") }],
      structuredContent: { message: expect.any(String) },
    },
  });
});
