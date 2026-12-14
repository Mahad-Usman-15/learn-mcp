# Sales dashboard intent map

| User intent | Tool | Widget or response |
| --- | --- | --- |
| How did we do this month? | `get_sales_kpis` | Headline metric cards |
| Compare monthly performance | `get_sales_summary`, group by month | Revenue chart |
| Which products drove sales? | `get_sales_summary`, group by product | Revenue chart |
| Who were our biggest customers? | `get_sales_summary`, group by customer | Revenue chart |
| Show recent orders | `list_orders` | Orders table |
| Show orders for one item | `list_orders` with product ID | Filtered orders table |
| What happened to this order? | `get_order` | Exact lookup or company-scoped refusal |
| I want to enter an order myself | `open_order_form` | Blank order form |
| Is my report finished? | `get_report_status` | Progress widget for an owned report |
| Prepare my monthly review | `monthly-sales-review` skill | KPI cards, product chart, and optional order examples |

Run the prompts listed by `npm run eval:dashboard` in fresh Claude and ChatGPT threads. Record the first and final tool/widget choice for each prompt. Keep the blank form unsubmitted. For a report-status prompt, substitute an owned report handle to check the progress widget. The model selects the presentation; the server still scopes every call to the verified company.
