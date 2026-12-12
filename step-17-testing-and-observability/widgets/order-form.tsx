import type { App } from "@modelcontextprotocol/ext-apps";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { createdOrder, newOrder } from "../src/order-schemas";

const orderError = z.object({ code: z.string() });

export function toolText(result: Awaited<ReturnType<App["callServerTool"]>>) {
  return result.content?.find((item) => item.type === "text")?.text;
}

export function OrderForm({ app }: { app: App }) {
  const [lines, setLines] = useState([0]);
  const [status, setStatus] = useState({ kind: "idle", message: "" });
  const nextLine = useRef(1);
  const submitLocked = useRef(false);
  const disabled = ["pending", "created", "unconfirmed"].includes(status.kind);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitLocked.current) return;
    const fields = new FormData(event.currentTarget);
    const input = newOrder.safeParse({
      customer_id: fields.get("customer_id"),
      ordered_on: fields.get("ordered_on"),
      items: lines.map((line) => ({
        product_id: fields.get(`product-${line}`),
        quantity: Number(fields.get(`quantity-${line}`)),
      })),
    });
    if (!input.success) {
      setStatus({ kind: "error", message: "Check the date, IDs and quantities before submitting." });
      return;
    }

    submitLocked.current = true;
    setStatus({ kind: "pending", message: "Saving order…" });
    const unconfirmed = "Could not confirm whether the order was created. Check recent orders before trying again.";
    try {
      const response = await app.callServerTool({ name: "create_order", arguments: input.data });
      if (response.isError) {
        const code = orderError.safeParse(response.structuredContent).data?.code;
        if (code === "not_found") {
          submitLocked.current = false;
          setStatus({ kind: "error", message: toolText(response) || "Customer or product not found." });
        } else {
          setStatus({ kind: "unconfirmed", message: toolText(response) || unconfirmed });
        }
        return;
      }
      const order = createdOrder.safeParse(response.structuredContent);
      const confirmation = order.success ? `Order ${order.data.order_id} created.` : toolText(response);
      setStatus(confirmation
        ? { kind: "created", message: confirmation }
        : { kind: "unconfirmed", message: unconfirmed });
    } catch {
      setStatus({ kind: "unconfirmed", message: unconfirmed });
    }
  }

  return <>
    <h1>New order</h1>
    <p>Enter IDs from the connected company's customer records and catalog. The server uses current catalog prices.</p>
    <form onSubmit={submit}>
      <fieldset disabled={disabled}>
        <label>Customer ID<input name="customer_id" required maxLength={128} /></label>
        <label>Order date<input name="ordered_on" type="date" required /></label>
        {lines.map((line, index) => <fieldset key={line} className="line">
          <legend>Item {index + 1}</legend>
          <label>Product ID<input name={`product-${line}`} required maxLength={128} /></label>
          <label>Quantity<input name={`quantity-${line}`} type="number" min={1} max={100000} step={1} defaultValue={1} required /></label>
          {lines.length > 1 && <button type="button" onClick={() => setLines(lines.filter((id) => id !== line))}>Remove item {index + 1}</button>}
        </fieldset>)}
        <button type="button" disabled={lines.length >= 25} onClick={() => {
          const id = nextLine.current++;
          setLines((current) => [...current, id]);
        }}>Add item</button>
        <button type="submit">Create order</button>
      </fieldset>
    </form>
    <p role={["error", "unconfirmed"].includes(status.kind) ? "alert" : "status"}>{status.message}</p>
  </>;
}
