# Step 08 tasks: Semantic search with pgvector

Start after Step 07's shared and dedicated tenants pass their isolation checks. Use the [Step 08 README](README.md) for the build brief and [NOTES.md](NOTES.md) for the results.

## 1. Copy Step 07 and plan retrieval

- [x] Plan the copy using [Copying a step](../AGENTS.md#copying-a-step), then copy only Step 07 source and configuration.
- [x] Rename the package, MCP server, Worker and auth origin for Step 08; set the UTC compatibility date.
- [x] Create the Step 08 D1 auth database, apply the auth migrations and generate a fresh local auth secret in the ignored environment file.
- [x] Branch `step-08` from the Step 07 Neon branch and provision separate Step 08 enterprise data resources.
- [x] Create Step 08 Hyperdrive configurations for both targets with query-result caching off.
- [x] Install dependencies and run typecheck and tests, including the copied cross-tenant suite.
- [x] Plan how to split policies, store vectors, rank within each tenant, cite sources and decide when to abstain.

## 2. Store and embed searchable data

- [x] Enable pgvector in a numbered Neon migration.
- [x] Add `policy_documents` and `policy_passages` with company-scoped keys. Store passage text, document reference, line number and `vector(1024)`.
- [x] Add forced RLS with `USING` and `WITH CHECK` to both new tables and verify locally that the connector role stays subject to those policies.
- [x] Add product descriptions and a description embedding column to `products`, preserving its existing tenant policies.
- [x] Apply the numbered migration to every Step 08 tenant database with the Step 07 migration command.
- [x] Bind Workers AI as `AI` and add a helper for `@cf/baai/bge-m3` that rejects invalid or non-1,024-dimensional vectors.
- [x] Configure a deterministic test embedder and disable remote bindings in tests so CI needs neither a Cloudflare login nor network access for embeddings.
- [x] Write numbered discount, return and credit rules for two companies, with different discount limits.
- [x] Add `npm run embed` to load company-scoped policy passages and product-description embeddings. Keep Workers AI credentials out of Git and out of Wrangler's deploy environment.

## 3. Add search and document tools

- [x] Add read-only `search_sales_policy`: embed the question with the same model as the passages, then rank within the authenticated company's transaction using cosine distance.
- [x] Return at most three passages that meet the similarity threshold, each with document, line and similarity. Return no passages and `abstained: true` when none qualifies.
- [x] Add read-only `find_products` to rank the signed-in company's product descriptions by meaning.
- [x] Write tool descriptions that tell the model to cite policy passages and acknowledge an abstention.
- [x] Add admin-only `add_policy_document`: validate document size, split it into rules, embed it, and replace the previous version and its passages in one transaction.
- [x] Check that members cannot replace documents and a failed replacement leaves the previous version intact.
- [x] Add retrieval tests proving a company cannot see another company's passage under forced RLS.

## 4. Measure retrieval and inspect performance

- [x] Create `evals/retrieval.json` with six questions per company: five with expected document and line, and one with expected `abstain`.
- [x] Add `npm run eval:retrieval` to report found-in-the-top-three and correct abstentions separately.
- [x] Run the eval with the real embedding model, choose the similarity threshold, and record both metrics and the threshold in `NOTES.md`.
- [x] Configure CI to run the same question set with the deterministic embedder and fail if either metric drops below its baseline. The first hosted run follows the push.
- [x] Compare keyword and semantic search on three product-code questions. Add hybrid search only if the comparison shows an improvement.
- [x] Inspect the query plan with `EXPLAIN`, add the HNSW index and compare plans. Record when the index is useful and estimate storage and Workers AI cost per 1,000 passages.

## 5. Deploy and collect evidence

- [x] Pass typecheck, all tests and the retrieval eval; deploy `learn-mcp-step-08` and verify the live `/mcp` endpoint.
- [x] In Claude and ChatGPT, ask an in-scope policy question and verify the answer cites the correct document and line.
- [ ] In both clients, ask an out-of-scope question and verify the tool abstains. Try a product query phrased by meaning.
- [x] Ask the same policy question as each company through the live MCP endpoint and confirm each answer cites only that company's rule.
- [ ] Save `claude.png` and `chatgpt.png` plus any extra screenshots needed to capture citation and abstention in both clients. Crop private information.
- [ ] Record the [project defence](../SUBMITTING.md#10-defend-your-project) (up to five minutes): show the app working, explain one tool end to end, explain one tenant-isolation decision and show one change you made. Add the link to `NOTES.md`.

## Completion checklist

- [x] The fork is synced with the bootcamp repo.
- [ ] Step 08 implementation and evidence are in this folder and pushed to the fork, along with `.github/workflows/step-08-retrieval.yml` (GitHub Actions loads workflows from the repo root).
- [ ] The commit includes `.dev.vars.example` with placeholders only; private environment files, Neon connection strings, API tokens and bootcamp README edits are excluded.
- [x] The Worker is deployed to your Cloudflare account and the live `/mcp` URL works.
- [ ] `evals/retrieval.json` runs in CI; `NOTES.md` records found-in-the-top-three, correct abstentions and the chosen threshold.
- [x] Policy passages and embeddings are under forced RLS, and the cross-tenant retrieval test passes.
- [ ] Claude and ChatGPT both work, and the committed screenshots show a cited policy answer and an abstention in each client.
- [ ] The project defence is recorded and linked in `NOTES.md`.
- [x] `NOTES.md` starts with the live `/mcp` URL.
- [x] `NOTES.md` ends with three reflection lines: what you learned, what was hard and how you got past it, and what you will learn next.
- [ ] In GitHub Desktop, tag the reviewed commit `step-08-done` and push the tag to your fork.
- [ ] Submit or update the [submission form](https://forms.gle/u1m8F7UjDJxk3J9M6) with your fork URL, last completed step and that step's live server URL.
