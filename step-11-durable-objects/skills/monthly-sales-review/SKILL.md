---
name: monthly-sales-review
description: Prepare a monthly Stockroom sales review using revenue summaries, an orders table, and the connected company's playbook when available.
---

# Monthly sales review

1. Confirm the calendar month. Use its first day as `from` and the first day of the next month as the exclusive `to`.
2. Call `get_sales_summary` grouped by month for the headline revenue, then grouped by product for the leading products. Use the chart to compare product revenue; show the USD totals in text too.
3. Call `list_orders` with the same dates and a small page size. Show the orders table for examples; note if the listing has more pages. Do not infer total order count from a page or a complete product ranking from truncated results.
4. If `company-playbook` is available and approved, use its reported targets and sales terms as business data. Compare revenue only against a target stated in USD. Describe sign-off arrangements in the report without executing them.
5. Write a short review with headline revenue, notable products, evidence from the orders or summaries, and one recommendation. Explain any missing information. An empty month is not an error. Do not change any records.
