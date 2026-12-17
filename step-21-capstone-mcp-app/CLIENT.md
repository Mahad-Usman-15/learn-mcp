# Stockroom Inventory pilot proposal

**Discovery assumptions:** Staff review low stock weekly, prepare supplier orders, and hand them to a manager for approval. The manager records full deliveries. The frequency of partial deliveries and willingness to pay still need validation.

**Scope:** Show inventory levels and low stock, find a supplier, save and resume a draft, approve a purchase order, record a full receipt, and show inventory KPIs inside Claude and ChatGPT. Supplier sending, partial deliveries, CSV import, and ERP sync are outside this pilot.

**Proposed price:** USD 49/month per company for the pilot, excluding the client’s chat subscription. Budget USD 5/month for Workers Paid if the free-tier CPU or resource allowance proves insufficient, and reserve USD 10/month for Neon usage growth. Demo usage can fit free allowances. The remaining price pays for onboarding, maintenance and support. Recheck actual usage after the first month.

### Staging acceptance checks

The checks below were run against the staging MCP endpoint with the demo companies. They establish technical behavior; the web-client evaluation is in [NOTES.md](NOTES.md).

| Proposed acceptance test | Observed result |
| --- | --- |
| “Show what I need to reorder and how many units are left.” | **Pass.** BIN had 2 units on hand against a reorder point of 4. WRAP had 7 against 8. |
| “I can leave a draft, come back, and keep my latest edits.” | **Pass.** After signing in again, staff reopened the saved draft with the same revision and four WRAP. |
| “Staff can send a draft for review, but only a manager can approve it.” | **Pass.** Staff submitted after confirmation and were refused approval. The order stayed pending until the manager confirmed, then changed to approved. |
| “Recording the same delivery twice must not increase stock twice.” | **Pass with a response timeout.** The first receipt response timed out, but a fresh read showed the order was received and WRAP stock was 11. Retrying left stock at 11. The earlier staging release independently observed a full four-unit increase and no increase on retry. |
| “I cannot open another company’s purchase order, even with its ID.” | **Pass.** The retailer received `not_found` for the distributor’s order and saw no line items. |

**Pilot assessment:** The low-stock view and approval handoff are the strongest parts of the pilot. If split shipments are frequent, prioritize partial-receipt support. The USD 49/month price remains a proposal; no buyer has accepted or rejected it.

**Client feedback:** Pending. Review the workflow, pricing, and five acceptance criteria with a distributor or a classmate playing the client. Record their wording, test results, and feedback after the demo.
