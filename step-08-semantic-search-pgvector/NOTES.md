Live `/mcp` URL: https://learn-mcp-step-08.mahadusman2008.workers.dev/mcp

Project defence: [Watch the Step 08 recording](https://drive.google.com/file/d/1i0kWZXz5UslkDCAfk3ntah_kzLz3Wish/view?usp=drive_link).

# Step 08 notes: Semantic search with pgvector

**Status:** Step 08 is deployed. Use [tasks.md](tasks.md) to track verification and submission.

## Build progress

- Copied the working Step 07 source, configuration, migrations and tests into this folder. Step 08 has a fresh private auth secret, its own D1 database with all four auth migrations applied locally and remotely, and a separate settings KV namespace.
- Added `0007_semantic_search.sql` with company-scoped policy documents and passages, 1,024-dimensional vectors, and product descriptions and embeddings. Policy tables have forced row-level security, and product RLS is kept in place after the migration.
- Applied the new migration to the shared and enterprise Step 08 Neon branches. Re-running `npm run db:migrate -- --all` applied zero migrations on both.
- Each database has its own Step 08 Hyperdrive binding with query-result caching off. Verified that each connector login has no `BYPASSRLS` privilege and each database has 12 business tables with forced row-level security.
- Typecheck and all 20 tests passed (8 Worker and 12 database). The new pgvector test ran a vector query without a tenant filter and confirmed that each company saw only its own passage, missing tenant context returned nothing, and a cross-company write was refused.
- Wrangler's deployment dry run passed with the Step 08 bindings. Both Step 07 connector logins still work, and neither Step 07 database has the new policy tables.
- Added `search_sales_policy`, `find_products` and admin-only `add_policy_document`. A document replacement writes the title and all its passages in one transaction; failure leaves the old version intact. Workers AI supplies vectors in production, while local tests use a deterministic embedder without a network binding.
- Added the HNSW index in `0008_policy_vector_index.sql`. Both Step 08 Neon targets applied it and reported zero changes on replay.
- Verified directly on both hosted databases that the index exists and the connector sees no policy passages without a tenant context.
- The final typecheck and all 22 tests passed (9 Worker, 13 database). Step 08 and Step 07 OAuth discovery both returned HTTP 200 after deployment.
- The authenticated live check loaded five rules and three product embeddings for each demo company. The same question cited the distributor's 10% limit and the retailer's 20% limit, each at line 1 of its own document. Both companies abstained on the astronomy question and ranked Kraft Wrap first for the shipping query. The live test also verified that an admin can replace a document and a member is refused.

## Retrieval plan

Use one passage per numbered policy rule so a citation points to one document and line. Embed the rule and the question with the same Workers AI model. Rank candidates in the authenticated company's transaction by cosine distance, return at most three above the chosen similarity threshold, and abstain if none qualifies. Use the same isolation path for product descriptions and keep keyword matching as a separate comparison for exact product codes. Measure cited passage recall and correct abstentions separately with five supported questions and one unsupported question per company.

## What this step changes

Step 07 decides which company's database and rows a request can reach. Step 08 keeps that boundary and adds search by meaning, so a user can ask “How much can I take off an order?” and find their company's discount rule even if they never use the word “discount.”

1. **Prepare the searchable data.** Split each policy into one short passage per numbered rule. Workers AI's `bge-m3` turns each passage into a 1,024-number embedding. pgvector stores the embedding in Neon with its text, document, line and company. Product descriptions are embedded too.
2. **Search within the signed-in company.** Use the same model to embed the question so its vector is comparable to the stored vectors. Postgres ranks candidates by cosine distance within the tenant-scoped transaction. Forced row-level security applies to the new tables in both the shared and dedicated databases.
3. **Cite or abstain.** `search_sales_policy` returns up to three sufficiently similar passages with their document and line. If none meets the threshold, it returns `abstained: true` rather than treating the nearest passage as an answer. `find_products` uses the same idea for descriptions; exact product codes may work better with keyword search.
4. **Replace a policy as one unit.** `add_policy_document` lets an admin embed the new rules and replace the company’s previous document and passages in one database transaction. That keeps searches from reading a partially replaced policy.
5. **Measure before tuning.** The 12-question set checks whether the expected passage appears in the top three and whether unsupported questions trigger abstention. The real-model run helps choose the threshold; the deterministic CI run catches regressions without relying on Workers AI. `EXPLAIN` shows whether Postgres actually chooses the HNSW vector index at the tested data size.

## Retrieval results

| Run | Expected passage in top three | Correct abstentions | Weakest expected match | Strongest unsupported match |
| --- | --- | --- | --- | --- |
| Workers AI `bge-m3` | 10/10 | 2/2 | 0.756 | 0.244 |
| Deterministic fixture | 10/10 | 2/2 | 0.500 | 0.144 |

The similarity threshold is **0.49**. It sits above the strongest unsupported match and below the weakest expected match in both runs. The set has 12 questions across the two companies; these scores describe the fixture, not all possible questions. The GitHub Actions workflow runs the deterministic eval and fails if either result drops. Its first hosted run needs the commit to be pushed.

`EXPLAIN` on the ten-passage fixture used the company prefix of the primary key and sorted by cosine distance. Adding HNSW did not change that plan. At larger sizes, compare latency and recall against exact search before relying on the approximate index, especially when a company filter discards many candidates. Exact and semantic search each ranked the correct product first for `bin`, `tape`, and `wrap` with Workers AI, so the build keeps semantic search without a hybrid ranker.

Each `vector(1024)` takes about 4,104 bytes, or **4.1 MB per 1,000 passages** before text, row overhead, and indexes. Assuming 50 input tokens per passage, 1,000 passages use about 50,000 tokens: **about $0.0006** at [Workers AI's listed rate](https://developers.cloudflare.com/workers-ai/platform/pricing/) of $0.012 per million input tokens if billed beyond the daily free allowance.

## Rerun and collect evidence

- Run `npm run eval:retrieval` offline. Run `npm run eval:retrieval -- --real --inspect` for the Workers AI measurements and query-plan comparison.
- For real runs and `npm run embed`, set `WORKERS_AI_ACCOUNT_ID` and `WORKERS_AI_API_TOKEN` in the ignored `.env.workers-ai` file. Seed the company first, then run `npm run embed -- --production <company-id>` for shared or `npm run embed -- --enterprise <company-id>` for dedicated. Both commands check the company and tier against D1 before running.

### Claude and ChatGPT prompts

Connect the Step 08 URL in both clients. The demo sign-ins are in the local ignored `.dev.vars.smoke` file. Use the shared account for Distributor and the enterprise account for Retailer.

1. “Use Stockroom’s `search_sales_policy` to look up the discount limit on a new customer’s first order. Cite the document and line.” Expect **10%** from *Distributor Sales Rules*, line 1, and **20%** from *Retailer Sales Rules*, line 1, after reconnecting as the other company.
2. “Use Stockroom’s `search_sales_policy` to check whether the company policies say which constellation contains Betelgeuse. If the tool abstains, say the policies don’t cover it.” Capture the abstention.
3. “Use Stockroom’s `find_products` to find something to protect fragile items while shipping them. Show the top product ID and description.”

`claude.png` shows the Distributor's 10% rule with its line 1 citation and an abstention. `chatgpt.png` shows the Retailer's 20% rule with its line 1 citation. `claude-2.png` and `chatgpt-2.png` show both clients ranking Kraft Wrap (`wrap`) first.

The [project defence](../SUBMITTING.md#10-defend-your-project) can follow a question from the tool call through embedding, Neon retrieval and citation, then explain how the company boundary works.

Include `.github/workflows/step-08-retrieval.yml` in the Step 08 commit so GitHub Actions runs the offline evaluation.

## Reflection

- What I learned: I learned how Workers AI embeddings and pgvector let each company search its own policies by meaning, cite the source, and abstain when nothing matches closely enough.
- What was hard and how I got past it: Claude showed a citation reminder without the passage. Comparing the tool's plain-text and structured replies showed why, and adding the passage and citation to the plain-text reply gave Claude the evidence it needed.
- What I will learn next on my own: I want to measure whether the similarity threshold still works with more policies and when the HNSW index starts helping.
