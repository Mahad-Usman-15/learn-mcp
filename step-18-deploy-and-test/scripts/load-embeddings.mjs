import { readFile } from "node:fs/promises";
import { z } from "zod";
import { documentSchema, embedRules, replacePolicy } from "../src/retrieval.ts";

export const policies = z.object({ shared: documentSchema, enterprise: documentSchema }).parse(
  JSON.parse(await readFile(new URL("../evals/policies.json", import.meta.url), "utf8")),
);

export function tenantTransaction(client, orgId) {
  return async (work) => {
    await client.query("BEGIN");
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
      const result = await work(client, orgId);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  };
}

export async function loadEmbeddings(inCompany, tier, embed) {
  const document = policies[tier];
  const passages = await embedRules(document.rules, embed);
  // Complete model calls before opening the write transaction.
  const products = await inCompany(async (db, orgId) => (await db.query(`
    SELECT product_id, description FROM sales.products
    WHERE org_id = $1 AND description IS NOT NULL ORDER BY product_id LIMIT 501`, [orgId])).rows);
  if (products.length > 500) throw new Error("Demo data has more than 500 products; narrow the fixture before embedding.");
  const embeddings = [];
  for (let start = 0; start < products.length; start += 20) {
    embeddings.push(...await embed(products.slice(start, start + 20).map(({ description }) => description)));
  }
  await replacePolicy(inCompany, document, passages);
  if (products.length) {
    await inCompany(async (db, orgId) => db.query(`
      UPDATE sales.products AS p SET description_embedding = v.embedding::vector
      FROM jsonb_to_recordset($2::jsonb) AS v(product_id text, description text, embedding text)
      WHERE p.org_id = $1 AND p.product_id = v.product_id AND p.description = v.description`,
    [orgId, JSON.stringify(products.map((product, index) => ({
      ...product, embedding: JSON.stringify(embeddings[index]),
    })))]));
  }
  return { passages: passages.length, products: products.length };
}
