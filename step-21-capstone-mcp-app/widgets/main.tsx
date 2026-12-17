import { App, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import { useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import * as schema from "../src/schemas";

const container = document.getElementById("root")!;
const root = createRoot(container);
const widget = container.dataset.widget;
const app = new App({ name: `Stockroom Inventory: ${widget}`, version: "1.0.0" }, {}, { autoResize: true });

function ReorderForm({ initial }: { initial: z.infer<typeof schema.draft> | null }) {
  const [draft, setDraft] = useState(initial);
  const [supplier, setSupplier] = useState(initial?.supplier_id ?? "");
  const [items, setItems] = useState(initial?.items.map((item) => `${item.sku},${item.quantity}`).join("\n") ?? "");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = schema.draftInput.safeParse({
      expected_revision: draft?.revision ?? null, supplier_id: supplier,
      items: items.trim().split("\n").map((line) => {
        const [sku, quantity] = line.split(",");
        return { sku, quantity: Number(quantity) };
      }),
    });
    if (!input.success) {
      setMessage("Enter a supplier ID and one line per SKU in the format SKU,quantity.");
      return;
    }
    setSaving(true);
    try {
      const answer = await app.callServerTool({ name: "save_reorder_draft", arguments: input.data });
      const saved = schema.draftView.safeParse(answer.structuredContent);
      if (!answer.isError && saved.success) {
        setDraft(saved.data.draft);
        setMessage("Draft saved. Ask in chat to submit it for manager approval.");
      } else {
        setMessage("Draft could not be saved. Reopen the form or ask in chat to review the latest draft.");
      }
    } catch {
      setMessage("This client could not save the draft. Ask in chat to save it instead.");
    } finally { setSaving(false); }
  }
  return <><h1>Reorder draft</h1><form onSubmit={save}>
    <label>Supplier ID <input required value={supplier} onChange={(event) => setSupplier(event.target.value)} /></label>
    <label>Items (one SKU,quantity per line)
      <textarea required value={items} onChange={(event) => setItems(event.target.value)} rows={4} />
    </label>
    <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save draft"}</button>
    <p role="status">{message || "Saving a draft does not place a purchase order."}</p>
  </form></>;
}

app.onhostcontextchanged = (context) => {
  if (context.theme) document.documentElement.dataset.theme = context.theme;
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
};
app.ontoolresult = (response) => {
  if (!response.isError) {
    const data = response.structuredContent;
    if (widget === "reorder") {
      const parsed = schema.draftView.safeParse(data);
      if (parsed.success) return root.render(<ReorderForm key={parsed.data.draft?.revision} initial={parsed.data.draft} />);
    }
    if (widget === "stock") {
      const parsed = schema.stock.safeParse(data);
      if (parsed.success) return root.render(<><h1>Stock levels</h1>{parsed.data.items.length ? <table>
        <thead><tr><th>SKU</th><th>Product</th><th>On hand</th><th>Reorder point</th></tr></thead>
        <tbody>{parsed.data.items.map((item) => <tr key={item.sku}>
          <td>{item.sku}</td><td>{item.name}</td><td>{item.on_hand}</td><td>{item.reorder_point}</td>
        </tr>)}</tbody></table> : <p>No matching products.</p>}
        {parsed.data.next_cursor && <p>Ask in chat for more products.</p>}</>);
    }
    if (widget === "purchase") {
      const parsed = schema.order.safeParse(data);
      if (parsed.success) {
        const order = parsed.data;
        return root.render(<><h1>Purchase order</h1><p>{order.order_id}</p>
          <p>{order.supplier_name} · <strong>{order.status}</strong></p>
          <table><thead><tr><th>SKU</th><th>Quantity</th><th>Unit cost</th></tr></thead>
            <tbody>{order.items.map((item) => <tr key={item.sku}><td>{item.sku}</td><td>{item.quantity}</td>
              <td>{(item.unit_cost_cents / 100).toFixed(2)} {order.currency}</td></tr>)}</tbody></table></>);
      }
    }
    if (widget === "kpis") {
      const parsed = schema.kpis.safeParse(data);
      if (parsed.success) return root.render(<><h1>Inventory overview</h1><dl className="metric-grid">
        <div><dt>Products</dt><dd>{parsed.data.products}</dd></div>
        <div><dt>Low stock</dt><dd>{parsed.data.low_stock}</dd></div>
        <div><dt>Pending approval</dt><dd>{parsed.data.pending_orders}</dd></div>
        <div><dt>Awaiting receipt</dt><dd>{parsed.data.approved_orders}</dd></div>
      </dl></>);
    }
  }
  const text = response.content?.find((item) => item.type === "text");
  root.render(<p role="status">{text?.type === "text" ? text.text : "No inventory result was provided."}</p>);
};

root.render(<p role="status">Loading Stockroom Inventory…</p>);
void app.connect().catch(() => root.render(<p role="alert">Could not connect. Use the tool’s text result.</p>));
