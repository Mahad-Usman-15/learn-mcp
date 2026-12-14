# Stockroom test billing

| Plan | Example monthly price (USD) | Units per UTC month |
| --- | ---: | ---: |
| Starter | 0.00 | 100 |
| Growth | 19.00 | 500 |
| Pro | 49.00 | 2,000 |

The plan catalog and subscription state live in Neon. A company-named Durable Object serializes usage updates, so two users in the same company draw from one limit. Regular tool calls count as one unit each. Reports longer than six months require confirmation for 20 additional units. If a webhook cancels a paid plan, queued report and import handlers refuse older work the next time they check the company. Plan inspection and Checkout remain available at the quota limit.

## Connect Stripe in test mode

1. In a Stripe sandbox, create monthly recurring Growth and Pro prices to match the table. Supply their price IDs at build time as `STOCKROOM_STRIPE_GROWTH_PRICE` and `STOCKROOM_STRIPE_PRO_PRICE`.
2. Add the endpoint `/billing/webhook` to the test-mode Stripe dashboard. Select `checkout.session.completed`, `customer.subscription.deleted`, and `customer.subscription.updated`. Use a separate sandbox or endpoint for this project: unrecognized subscription references are retried to handle out-of-order delivery.
3. Set the test API secret in the Worker as `BILLING_STRIPE_KEY` and the endpoint signing secret as `BILLING_STRIPE_WEBHOOK`. Supply secret values through the Cloudflare secret prompt, never as command-line arguments or Git files. The two `cf workers secrets update` commands are:

   ```bash
   npx cf workers secrets update BILLING_STRIPE_KEY --worker learn-mcp-step-20
   npx cf workers secrets update BILLING_STRIPE_WEBHOOK --worker learn-mcp-step-20
   ```

4. Build and deploy production mode with the two price ID variables. Once sandbox secrets have been set on the Worker, deploy without passing a local secrets file containing placeholders. Use a custom connector for the billing walkthrough; directory mode deliberately removes Upgrade and Plan.

## Evidence walkthrough

To prepare usage-limit evidence, run `npm run demo:fill-usage -- distributor` from the Step 20 folder to preview the count, or use `retailer` for the other demo company. Add `--apply` to spend the remaining units with read-only schema calls and verify `plan_limit`. The script uses Step 20's ignored demo credentials and does not change orders, plans, or subscriptions. Afterwards, run `get_my_plan` and `describe_schema` in Claude and ChatGPT as the same company to capture the refusal.

Sign in as a demo company admin and call `get_my_plan`. Ask to upgrade Starter to Growth. Open the Stripe-hosted test page through the URL prompt or plain link and complete a test purchase. After the webhook, call `get_my_plan` again and confirm Growth and its higher allowance. Reconnect as a member and verify that initiating Checkout is refused. Use the demo tenant only. Test separately that a cancellation returns the plan to Starter and stops an already-queued report or import on its next authorization check.

The flow supports starting a paid plan from Starter. An already-paid company is sent to its Stripe account owner for subscription management rather than starting a second subscription. Checkout success redirects do not change plans. Only a verified test webhook mapped to a pre-recorded Checkout session or subscription may change the plan; the server ignores event metadata for routing.
