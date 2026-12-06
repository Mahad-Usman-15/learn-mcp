import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { z } from "zod";
import { fixtureEmbed } from "../src/embeddings.ts";
import { policyQuery, policyThreshold, searchPolicies, searchProducts } from "../src/retrieval.ts";
import { migrate, seedCompany } from "./db-admin.mjs";
import { getWorkersEmbedder } from "./embedding-api.mjs";
import { loadEmbeddings, policies, tenantTransaction } from "./load-embeddings.mjs";

const questions = z.array(z.object({
  company: z.enum(["shared", "enterprise"]),
  query: z.string(),
  expected: z.union([z.literal("abstain"), z.object({ document_id: z.string(), line: z.int().positive() })]),
})).length(12).parse(JSON.parse(await readFile(new URL("../evals/retrieval.json", import.meta.url), "utf8")));

const real = process.argv.includes("--real");
const inspect = process.argv.includes("--inspect");
const db = new PGlite({ extensions: { vector } });
try {
  const embed = real ? await getWorkersEmbedder() : fixtureEmbed;
  await migrate(db);
  for (const company of ["shared", "enterprise"]) {
    // Both are seeded into one test database: the isolation check is stricter than two empty silos.
    await seedCompany(db, company);
    await loadEmbeddings(tenantTransaction(db, company), company, embed);
  }
  await db.exec("SET ROLE stockroom_sales_connector");
  const queryVectors = await embed(questions.map(({ query }) => query));
  let hits = 0;
  let abstentions = 0;
  const acceptedScores = [];
  const unsupportedScores = [];
  for (const [index, question] of questions.entries()) {
    const inCompany = tenantTransaction(db, question.company);
    const neighbors = await searchPolicies(inCompany, queryVectors[index], -1);
    if (neighbors.some((passage) => passage.document !== policies[question.company].title)) {
      throw new Error("A passage crossed the tenant boundary.");
    }
    const returned = await searchPolicies(inCompany, queryVectors[index]);
    const expected = question.expected;
    if (expected === "abstain") {
      if (!returned.length) abstentions++;
      unsupportedScores.push(neighbors[0]?.similarity ?? -1);
    } else {
      const target = neighbors.find(({ document_id, line }) => document_id === expected.document_id && line === expected.line);
      if (returned.some(({ document_id, line }) => document_id === expected.document_id && line === expected.line)) hits++;
      acceptedScores.push(target?.similarity ?? -1);
    }
  }
  console.log(`${real ? "Workers AI bge-m3" : "Deterministic fixture"}: found in top three ${hits}/10; correct abstentions ${abstentions}/2; threshold ${policyThreshold}.`);
  console.log(`Weakest expected passage: ${Math.min(...acceptedScores).toFixed(3)}; strongest unsupported match: ${Math.max(...unsupportedScores).toFixed(3)}.`);
  if (hits !== 10 || abstentions !== 2) process.exitCode = 1;

  if (inspect) {
    const inCompany = tenantTransaction(db, "shared");
    const codes = ["bin", "tape", "wrap"];
    const vectors = await embed(codes);
    let exactFirst = 0;
    let semanticFirst = 0;
    for (const [index, code] of codes.entries()) {
      const exact = await inCompany((client, orgId) => client.query(
        "SELECT product_id FROM sales.products WHERE org_id = $1 AND product_id = $2", [orgId, code],
      ));
      const semantic = await searchProducts(inCompany, vectors[index]);
      if (exact.rows[0]?.product_id === code) exactFirst++;
      if (semantic[0]?.product_id === code) semanticFirst++;
    }
    console.log(`Product-code first match: exact ${exactFirst}/3; semantic ${semanticFirst}/3.`);
    const parameters = ["shared", JSON.stringify(queryVectors[0]), policyThreshold];
    const explain = async () => inCompany(async (client) =>
      (await client.query(`EXPLAIN ${policyQuery}`, parameters)).rows
        .map((row) => row["QUERY PLAN"].replace(/'\[[^\]]+\]'::vector/g, "$query::vector")).join("\n"));
    const withIndex = await explain();
    await db.exec("RESET ROLE; DROP INDEX sales.policy_passages_embedding_hnsw; SET ROLE stockroom_sales_connector");
    const withoutIndex = await explain();
    console.log(`Policy query with the HNSW index:\n${withIndex}\nPolicy query without the HNSW index:\n${withoutIndex}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Retrieval evaluation failed.");
  process.exitCode = 1;
} finally {
  await db.close();
}
