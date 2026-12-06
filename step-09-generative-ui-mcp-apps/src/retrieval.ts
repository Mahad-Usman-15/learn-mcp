import { z } from "zod";
import type { TenantDatabase } from "./database.ts";
import type { Embed } from "./embeddings.ts";

export const policyThreshold = 0.49;
export const querySchema = z.strictObject({ query: z.string().trim().min(3).max(500) });
export const documentSchema = z.strictObject({
  document_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  title: z.string().trim().min(1).max(120),
  rules: z.string().trim().min(1).max(6000).describe("One consecutively numbered rule per line, starting at 1. Maximum 20 rules, 400 characters each."),
});
export const passageSchema = z.object({
  document_id: z.string(), document: z.string(), line: z.int().positive(),
  content: z.string(), similarity: z.number(),
});
export const productSchema = z.object({
  product_id: z.string(), name: z.string(), description: z.string(), similarity: z.number(),
});

export const policyQuery = `
  SELECT p.document_id, d.title AS document, p.line, p.content,
    1 - (p.embedding <=> $2::vector) AS similarity
  FROM sales.policy_passages p JOIN sales.policy_documents d USING (org_id, document_id)
  WHERE p.org_id = $1 AND (p.embedding <=> $2::vector) <= 1 - $3::double precision
  ORDER BY p.embedding <=> $2::vector, p.document_id, p.line LIMIT 3`;

export async function searchPolicies(inCompany: TenantDatabase, embedding: number[], threshold = policyThreshold) {
  const { rows } = await inCompany(async (db, orgId) => {
    // With an approximate index, keep scanning when the tenant filter discards candidates.
    await db.query("SET LOCAL hnsw.iterative_scan = strict_order");
    return db.query(policyQuery, [orgId, JSON.stringify(embedding), threshold]);
  });
  return z.array(passageSchema).parse(rows);
}

export async function searchProducts(inCompany: TenantDatabase, embedding: number[]) {
  const { rows } = await inCompany((db, orgId) => db.query(`
    SELECT product_id, name, description, 1 - (description_embedding <=> $2::vector) AS similarity
    FROM sales.products
    WHERE org_id = $1 AND description IS NOT NULL AND description_embedding IS NOT NULL
    ORDER BY description_embedding <=> $2::vector, product_id LIMIT 3`, [orgId, JSON.stringify(embedding)]));
  return z.array(productSchema).parse(rows);
}

export async function embedRules(rules: string, embed: Embed) {
  const lines = rules.split(/\r?\n/);
  if (lines.length > 20) throw new RangeError("Use at most 20 numbered rules.");
  const contents = lines.map((line, index) => {
    const match = /^(\d+)\.\s+(.+)$/.exec(line.trim());
    if (!match || Number(match[1]) !== index + 1 || match[2].length > 400) {
      throw new RangeError("Number the rules consecutively from 1, one per line, with at most 400 characters each.");
    }
    return match[2];
  });
  const vectors = await embed(contents);
  return contents.map((content, index) => ({ line: index + 1, content, embedding: JSON.stringify(vectors[index]) }));
}

export async function replacePolicy(
  inCompany: TenantDatabase,
  document: z.infer<typeof documentSchema>,
  passages: Awaited<ReturnType<typeof embedRules>>,
) {
  await inCompany(async (db, orgId) => {
    // Upsert locks the document row so concurrent replacements do not interleave.
    await db.query(`
      INSERT INTO sales.policy_documents (org_id, document_id, title) VALUES ($1, $2, $3)
      ON CONFLICT (org_id, document_id) DO UPDATE SET title = EXCLUDED.title`,
    [orgId, document.document_id, document.title]);
    await db.query("DELETE FROM sales.policy_passages WHERE org_id = $1 AND document_id = $2", [orgId, document.document_id]);
    await db.query(`
      INSERT INTO sales.policy_passages (org_id, document_id, line, content, embedding)
      SELECT $1, $2, line, content, embedding::vector
      FROM jsonb_to_recordset($3::jsonb) AS p(line int, content text, embedding text)`,
    [orgId, document.document_id, JSON.stringify(passages)]);
  });
}
