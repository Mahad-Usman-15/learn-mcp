import { env } from "cloudflare:workers";
import { createHash } from "node:crypto";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { authorize, callConfirmed, rpc, rpcResult } from "../client";

const privateCache = { cacheScope: "private", ttlMs: 0 };
const manifest = z.object({
  uri: z.string(),
  frontmatter: z.object({ name: z.string() }),
  resources: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() })),
});
const listResult = z.object({ result: z.object({ skills: z.array(manifest) }) });
const readResult = z.object({ result: z.object({ contents: z.array(z.object({ text: z.string() })) }) });

it("serves private manifests and files, validates digests, and restricts playbook writes to admins", async () => {
  const distributor = await authorize();
  const retailer = await authorize();
  const member = await authorize();
  await env.AUTH_DB.batch([
    env.AUTH_DB.prepare("INSERT INTO tenants VALUES (?, 'enterprise', 'HYPERDRIVE_ENTERPRISE')").bind(retailer.orgId),
    env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'member', ?)")
      .bind(crypto.randomUUID(), distributor.orgId, member.userId, new Date().toISOString()),
  ]);
  const signedMember = await authorize(member.email, distributor.orgId);

  const scope = new WeakMap<Client, string>();
  const settings = new Map<string, Record<string, unknown>>();
  vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
  vi.spyOn(Client.prototype, "query").mockImplementation(async function (
    this: Client, statement: unknown, values?: string[],
  ) {
    if (String(statement).startsWith("SELECT set_config") && values) scope.set(this, values[0]);
    if (!String(statement).includes("sales.company_playbooks")) return { rows: [] };
    const [org, target, terms, signOff] = values ?? [];
    expect(org).toBe(scope.get(this));
    expect(this.database).toBe(org === retailer.orgId ? "enterprise_sales" : "shared_sales");
    if (String(statement).includes("INSERT INTO")) {
      settings.set(org, { monthly_revenue_target_usd: target, product_terms: JSON.parse(terms), sign_off_steps: JSON.parse(signOff) });
    }
    return { rows: settings.has(org) ? [settings.get(org)] : [] };
  } as Client["query"]);

  const request = (account: typeof distributor, method: string, params?: Record<string, unknown>) =>
    rpcResult(account.access_token, method, params);
  const list = async (account: typeof distributor) => {
    const response = await request(account, "skills/list");
    expect(response).toMatchObject({ result: privateCache });
    return listResult.parse(response).result.skills;
  };
  const update = (account: typeof distributor, target: string) =>
    callConfirmed(account.access_token, "update_company_playbook", {
      monthly_revenue_target_usd: target,
      product_terms: [{ product_id: "wrap", term: 'Example with ``` and "quotes"' }],
      sign_off_steps: ["Finance reviews the draft"],
    }, "REPLACE PLAYBOOK");
  try {
    expect((await rpc(null, "skills/list")).status).toBe(401);
    expect(await request(distributor, "server/discover")).toMatchObject({
      result: { capabilities: { resources: expect.any(Object), extensions: { "io.modelcontextprotocol/skills": {} } } },
    });
    const [shared, before] = await list(distributor);
    expect(shared.frontmatter.name).toBe("monthly-sales-review");
    expect(before.frontmatter.name).toBe("company-playbook");
    expect(await update(signedMember, "9000")).toMatchObject({ result: { isError: true, structuredContent: { code: "forbidden" } } });
    expect(settings.size).toBe(0);
    expect(await update(distributor, "1000.00")).toMatchObject({ result: { structuredContent: { saved: true } } });
    expect(await update(retailer, "2000.00")).toMatchObject({ result: { structuredContent: { saved: true } } });
    const [sameShared, after] = await list(distributor);
    const [retailerShared, retailerSkill] = await list(retailer);
    expect(sameShared).toEqual(shared);
    expect(retailerShared).toEqual(shared);
    expect(after.uri).toBe(before.uri);
    expect(after.resources[0].digest).not.toBe(before.resources[0].digest);
    expect(retailerSkill.uri).not.toBe(after.uri);
    expect(await request(retailer, "skills/get", { uri: after.uri })).toMatchObject({ error: { code: -32602 } });
    expect(await request(retailer, "resources/read", { uri: after.uri })).toMatchObject({ error: { code: -32602 } });
    expect(await request(distributor, "skills/get", { uri: after.uri })).toMatchObject({
      result: { ...privateCache, skill: after },
    });
    const read = await request(signedMember, "resources/read", { uri: after.uri });
    expect(read).toMatchObject({ result: privateCache });
    const [{ text }] = readResult.parse(read).result.contents;
    expect(text).toContain('    {');
    expect(text).toContain('"monthly_revenue_target_usd": "1000.00"');
    expect(text).not.toContain("2000.00");
    expect(after.resources[0]).toMatchObject({
      uri: after.uri, size: Buffer.byteLength(text), digest: `sha256:${createHash("sha256").update(text).digest("hex")}`,
    });
  } finally {
    vi.restoreAllMocks();
  }
});
