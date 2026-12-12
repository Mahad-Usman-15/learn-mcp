import { z } from "zod";

export const embeddingModel = "@cf/baai/bge-m3";
export const dimensions = 1024;
const vector = z.array(z.number()).length(dimensions).refine((values) =>
  values.some((value) => Math.fround(value) !== 0) && values.every((value) => Number.isFinite(Math.fround(value))),
);
const batch = z.object({ data: z.array(vector) });
export type Embed = (texts: string[]) => Promise<number[][]>;

export function validateEmbeddings(response: unknown, expected: number): number[][] {
  const parsed = batch.safeParse(response);
  if (!parsed.success || parsed.data.data.length !== expected) {
    throw new Error(`Expected ${expected} nonzero embeddings of ${dimensions} finite numbers.`);
  }
  return parsed.data.data;
}

// The offline run uses hashed word overlap to exercise retrieval and abstention.
// It is intentionally not a substitute for measuring the real model.
export const fixtureEmbed: Embed = async (texts) => texts.map((text) => {
  const values = Array<number>(dimensions).fill(0);
  for (const word of new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])) {
    let hash = 2166136261;
    for (const letter of word) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
    values[(hash >>> 0) % dimensions] += 1;
  }
  if (!values.some(Boolean)) values[dimensions - 1] = 1;
  return values;
});
