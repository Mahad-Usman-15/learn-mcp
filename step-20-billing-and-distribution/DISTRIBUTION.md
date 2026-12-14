# Stockroom Sales distribution checklist

Use the deployed `/mcp` URL as a custom connector for the bootcamp. Public review requires client evidence and approved legal materials before submission.

- [x] OAuth with company selection and separate read, write, and admin scopes.
- [x] Standard MCP Apps resources with text equivalents for the dashboard and plan.
- [x] Test-mode-only Stripe code; the connector never takes card data. Company plan changes come from signed webhooks.
- [x] Listing mode: build with `STOCKROOM_BILLING_DIRECTORY=true` for a ChatGPT listing. It hides the plan widget and Checkout tool and omits upgrade prompts from quota errors. Usage limits still apply.
- [ ] Verify review sign-in with two disposable demo companies and a member account. Supply review credentials only through each directory's private submission form.
- [ ] Capture at least three screenshots: chart and KPI cards, the orders table, and a cross-company refusal. Use listing mode when capturing images for the ChatGPT directory.
- [ ] Publish reviewed privacy and terms pages and provide a support contact.
- [ ] Verify each directory's current requirements: [Claude submission](https://claude.com/docs/connectors/building/submission), [Claude review criteria](https://claude.com/docs/connectors/building/review-criteria), [ChatGPT plugin submission](https://developers.openai.com/plugins/deploy/submission).

## Privacy policy draft

Stockroom uses account identifiers and company membership to authorize work. It stores demo business records, private drafts and usage counters to provide the requested features. It logs tool name, actor IDs, coarse outcome and duration for support and auditing. It does not log tool arguments, bearer tokens or card data. Stripe processes test payments on its own page. The operator must publish the responsible party, support contact, retention periods and process for exercising privacy rights before a public listing.

## Terms draft

This is a Stockroom bootcamp demo. Use synthetic data you have permission to share. Pricing is for Stripe test mode; it does not authorize real payments. Users must review proposed order changes and verify exported or displayed results before relying on them. The operator must approve the public terms, including cancellation and support arrangements, before submission.
