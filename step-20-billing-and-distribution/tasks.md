# Step 20: Billing and distribution

- [x] Copy the verified Step 19 implementation and reuse both Step 15 Hyperdrive bindings with separate Worker resources and job tables.
- [x] Define three plans; enforce monthly company usage atomically and recheck access before background writes.
- [x] Add company-bound Stripe test-mode Checkout, signed webhooks, replay and stale-event handling.
- [x] Add the plan widget, upgrade confirmation and link fallback, and the directory mode that hides sales prompts.
- [x] Test tenant isolation, usage concurrency, cancellation, and webhook handling; prepare directory materials.
- [x] Deploy Step 20 and verify the live plan, usage counter and isolated dashboard for both demo companies.
- [x] Configure Stripe sandbox credentials and prices and verify a test purchase and cancellation through the live webhook.
- [x] Capture Claude's Checkout prompt and the upgraded Growth plan in both clients.
- [x] Capture the usage-limit refusal in Claude at 100/100 Starter units.
- [ ] Capture the usage-limit refusal in ChatGPT.
