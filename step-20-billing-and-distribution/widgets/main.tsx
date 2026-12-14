import { App, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { createRoot } from "react-dom/client";
import { orderPage, salesKpis, salesSummary } from "../src/order-schemas";
import { reportStatus } from "../src/report-schemas";
import { planUsage } from "../src/billing-schema";
import { OrderForm, toolText } from "./order-form";
import { OrdersTable, SalesChart, SalesKpis } from "./sales";
import { TaskStatus } from "./task-status";

const container = document.getElementById("root")!;
const root = createRoot(container);
const widget = container.dataset.widget;
const app = new App({ name: `Stockroom ${widget}`, version: "1.0.0" }, {}, { autoResize: true });

function applyHostContext(context?: McpUiHostContext) {
  if (context?.theme) document.documentElement.dataset.theme = context.theme;
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context?.safeAreaInsets) {
    const { top, right, bottom, left } = context.safeAreaInsets;
    container.style.padding = `${12 + top}px ${12 + right}px ${12 + bottom}px ${12 + left}px`;
  }
}

root.render(<p role="status">Connecting to Stockroom…</p>);
app.onhostcontextchanged = applyHostContext;
app.ontoolcancelled = () => {
  if (widget !== "form") root.render(<p role="status">The request was cancelled.</p>);
};
app.ontoolresult = (result) => {
  if (widget === "form") return;
  if (result.isError) {
    root.render(<p role="alert">{toolText(result) || "Stockroom could not load the result."}</p>);
    return;
  }
  if (widget === "orders") {
    const page = orderPage.safeParse(result.structuredContent);
    if (page.success) {
      root.render(<OrdersTable page={page.data} />);
      return;
    }
  }
  if (widget === "sales") {
    const summary = salesSummary.safeParse(result.structuredContent);
    if (summary.success) {
      root.render(<SalesChart summary={summary.data} />);
      return;
    }
  }
  if (widget === "kpis") {
    const kpis = salesKpis.safeParse(result.structuredContent);
    if (kpis.success) {
      root.render(<SalesKpis kpis={kpis.data} />);
      return;
    }
  }
  if (widget === "billing") {
    const plan = planUsage.safeParse(result.structuredContent);
    if (plan.success) {
      const { plan_id, monthly_limit, used, month, upgrade_available } = plan.data;
      root.render(<>
        <h1>Company plan: {plan_id}</h1>
        <p>{used} of {monthly_limit} units used · {month} UTC</p>
        {upgrade_available && <p>Ask to upgrade to Growth or Pro to open Stripe test Checkout.</p>}
      </>);
      return;
    }
  }
  if (widget === "task") {
    const status = reportStatus.safeParse(result.structuredContent);
    if (status.success) {
      root.render(<TaskStatus key={status.data.run_id} app={app} initial={status.data} />);
      return;
    }
  }
  root.render(<p role="status">{toolText(result) || "No result was provided."}</p>);
};

void app.connect().then(() => {
  applyHostContext(app.getHostContext());
  if (widget === "form") root.render(<OrderForm app={app} />);
}).catch(() => {
  root.render(<p role="alert">Could not connect the widget. Use the tool's text response instead.</p>);
});
