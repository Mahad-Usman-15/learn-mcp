import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs, parseEnv } from "node:util";
import { loginDemo } from "./demo-oauth.mjs";
import { mcp } from "./mcp-client.mjs";

const demoCompanies = {
  distributor: { label: "Stockroom Demo Distributor", prefix: "SHARED", id: "personal-CCAWed4MA2pzpeGmH9JRjfEFG1NvW6Vk" },
  retailer: { label: "Stockroom Demo Retailer", prefix: "ENTERPRISE", id: "personal-sxP8GqbatgDPYGKYE0DF9j5zWndDaY5V" },
};
const url = new URL("https://learn-mcp-step-20.mahadusmn07.workers.dev/mcp");
const callIntervalMs = 650; // Leave room below the Worker's 120 requests per minute per user.

async function main() {
  const { values, positionals } = parseArgs({
    options: { apply: { type: "boolean" }, help: { type: "boolean" } },
    allowPositionals: true,
  });
  const usage = "Usage: npm run demo:fill-usage -- <distributor|retailer> [--apply]";
  if (values.help) {
    console.log(`${usage}\nWithout --apply, shows the current plan and how many units would be used.`);
    return;
  }
  if (positionals.length !== 1 || !Object.hasOwn(demoCompanies, positionals[0])) throw new Error(usage);
  const [company] = positionals;
  const { label, prefix, id } = demoCompanies[company];
  const file = new URL("../.dev.vars.report-smoke", import.meta.url);
  const config = parseEnv(await readFile(file, "utf8").catch((error) => {
    if (error.code === "ENOENT") throw new Error("Missing Step 20's local .dev.vars.report-smoke demo credentials.");
    throw error;
  }));
  const email = config[`${prefix}_EMAIL`];
  const password = config[`${prefix}_PASSWORD`];
  if (!email || !password) throw new Error(`Missing ${prefix} credentials in .dev.vars.report-smoke.`);

  const token = await loginDemo(url, { email, password, company: id }, "Stockroom quota evidence");
  const call = (name) => mcp(url, token, "tools/call", { name, arguments: {} });
  async function plan() {
    const response = await call("get_my_plan");
    const details = response.structuredContent;
    if (response.isError || !details || !Number.isSafeInteger(details.used) || details.used < 0 ||
        !Number.isSafeInteger(details.monthly_limit) || details.monthly_limit < 1) {
      throw new Error("Could not read the demo company's usage.");
    }
    return details;
  }
  const initial = await plan();
  const remaining = Math.max(0, initial.monthly_limit - initial.used);
  console.log(`${label}: ${initial.plan_id}, ${initial.used}/${initial.monthly_limit} used in ${initial.month} UTC.`);
  if (!values.apply) {
    console.log(`Preview: would use up to ${remaining} units. Add --apply to exhaust this company's allowance.`);
    return;
  }

  let refused = false;
  for (let i = 0; i < remaining; i++) {
    await delay(callIntervalMs);
    const result = await call("describe_schema");
    if (result.isError && result.structuredContent?.code === "plan_limit") {
      refused = true;
      break;
    }
    if (result.isError || result.structuredContent?.schema !== "sales") {
      throw new Error("Unexpected schema response. Stopped; rerun the preview to check remaining usage.");
    }
    if ((i + 1) % 25 === 0) console.log(`${i + 1} metered calls succeeded.`);
  }

  const final = await plan();
  if (final.plan_id !== initial.plan_id || final.month !== initial.month || final.used < final.monthly_limit) {
    throw new Error("The plan or usage period changed, or the allowance was not filled. Rerun the preview.");
  }
  if (!refused) {
    const result = await call("describe_schema");
    refused = result.isError && result.structuredContent?.code === "plan_limit";
  }
  if (!refused) throw new Error("The server did not return plan_limit. Stopped without retrying.");
  console.log(`${label}: ${final.used}/${final.monthly_limit} used. Verified the plan_limit refusal.`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
