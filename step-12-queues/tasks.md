# Step 12 tasks: Background order imports

- [x] Copy Step 11 and provision separate Step 12 Cloudflare and Neon resources, including an import queue and dead-letter queue.
- [x] Validate bounded CSV input, store each import in Neon, enqueue batches of 50 rows, and return an import ID.
- [x] Consume messages idempotently, recheck the user's current authority immediately before each atomic batch write, and record bad rows and exhausted retries.
- [x] Add a private import status tool with progress counts and a short failure preview.
- [x] Test authority changes, tenant and user isolation, duplicate delivery, invalid CSV, and dead-letter handling.
- [x] Build, typecheck, run 34 tests and the retrieval evaluation, deploy, and verify the live MCP endpoint on the second account.
- [ ] Collect Claude and ChatGPT evidence and complete the reflection.
