import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { embeddingModel, validateEmbeddings } from "../src/embeddings.ts";

export async function getWorkersEmbedder() {
  const file = new URL("../.env.workers-ai", import.meta.url);
  const config = parseEnv(await readFile(file, "utf8").catch(() => ""));
  const token = process.env.WORKERS_AI_API_TOKEN ?? config.WORKERS_AI_API_TOKEN;
  const account = process.env.WORKERS_AI_ACCOUNT_ID ?? config.WORKERS_AI_ACCOUNT_ID;
  if (!token || !account || !/^[a-f0-9]{32}$/.test(account)) {
    throw new Error("Set WORKERS_AI_API_TOKEN and WORKERS_AI_ACCOUNT_ID in the ignored .env.workers-ai file.");
  }
  return async (texts) => {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${embeddingModel}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texts }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) throw new Error(`Workers AI returned HTTP ${response.status}.`);
    return validateEmbeddings((await response.json()).result, texts.length);
  };
}
