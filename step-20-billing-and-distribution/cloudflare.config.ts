import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const baseName = "learn-mcp-step-20";
const workersSubdomain = "mahadusmn07.workers.dev";
const production = {
  authDb: "600ecf52-8019-497c-b2c1-b5742042ed41",
  settings: "2e03e739e4824a30b12ec2fb7c0b280c",
  // The Step 15 production bindings remain the source of sales data.
  shared: "65638cf6ffda43f1a54d2d8794a2beb9",
  enterprise: "21992dc86d704c9f9171b6030bff1503",
};

function stageId(key: string, pattern: RegExp) {
  const value = process.env[key];
  if (!value || !pattern.test(value) || Object.values(production).includes(value)) {
    throw new Error(`${key} must identify a dedicated staging resource.`);
  }
  return value;
}

function targetFor(mode: string | undefined): typeof production & { name: string; origin: string; hostname?: string } {
  const hostname = process.env.STOCKROOM_PRODUCTION_DOMAIN;
  switch (mode) {
    case "production":
      if (hostname && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(hostname)) {
        throw new Error("STOCKROOM_PRODUCTION_DOMAIN must be a hostname.");
      }
      return { ...production, name: baseName, origin: `https://${hostname || `${baseName}.${workersSubdomain}`}`, hostname };
    case "staging": {
      const name = `${baseName}-staging`;
      const hex = /^[0-9a-f]{32}$/;
      const shared = stageId("STOCKROOM_STAGING_HYPERDRIVE_ID", hex);
      const enterprise = stageId("STOCKROOM_STAGING_ENTERPRISE_ID", hex);
      if (shared === enterprise) throw new Error("Staging needs two separate Hyperdrive configurations.");
      return {
        name, origin: `https://${name}.${workersSubdomain}`, shared, enterprise,
        authDb: stageId("STOCKROOM_STAGING_AUTH_DB_ID", /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
        settings: stageId("STOCKROOM_STAGING_KV_ID", hex),
      };
    }
    case undefined:
    case "development":
    case "test":
      return {
        name: `${baseName}-${mode === "test" ? "test" : "dev"}`, origin: "http://localhost:8787",
        authDb: "00000000-0000-4000-8000-000000000018",
        settings: "00000000000000000000000000000018",
        shared: "00000000000000000000000000000019",
        enterprise: "00000000000000000000000000000020",
      };
    default:
      throw new Error(`Unsupported Cloudflare mode: ${mode}`);
  }
}

export default defineConfig(({ mode }) => {
  const target = targetFor(mode);
  const orderImports = `${target.name}-order-imports`;
  const events = `${target.name}-events`;
  const workflow = `${target.name}-sales-report`;
  return {
    accountId: "897050ed61c344c546025c546c274735",
    worker: {
      name: target.name,
      compatibilityDate: "2026-12-12",
      entrypoint,
      ...(target.hostname ? { domains: [target.hostname] } : {}),
      observability: { enabled: true, logs: { enabled: true }, traces: { enabled: true } },
      triggers: [
        triggers.queue({ name: orderImports, deadLetterQueue: `${orderImports}-dlq`, maxBatchSize: 1, maxBatchTimeout: 2, maxRetries: 3, retryDelay: 20 }),
        triggers.queue({ name: `${orderImports}-dlq`, maxBatchSize: 1, maxBatchTimeout: 2, maxRetries: 20, retryDelay: 60 }),
        triggers.queue({ name: events, deadLetterQueue: `${events}-dlq`, maxBatchSize: 10, maxBatchTimeout: 2, maxRetries: 3, retryDelay: 10 }),
        triggers.queue({ name: `${events}-dlq`, maxBatchSize: 10 }),
      ],
      env: {
        AUTH_ORIGIN: bindings.text(target.origin),
        WORKER_NAME: bindings.text(target.name),
        STOCKROOM_EMBEDDER: bindings.text(mode === "development" || mode === "test" ? "fixture" : "workers-ai"),
        BETTER_AUTH_SECRET: bindings.secret(),
        CONFIRMATION_SECRET: bindings.secret(),
        BILLING_STRIPE_KEY: mode === "test" ? bindings.text("disabled") : bindings.secret(),
        BILLING_STRIPE_WEBHOOK: mode === "test" ? bindings.text("disabled") : bindings.secret(),
        BILLING_GROWTH_PRICE: bindings.text(process.env.STOCKROOM_STRIPE_GROWTH_PRICE || ""),
        BILLING_PRO_PRICE: bindings.text(process.env.STOCKROOM_STRIPE_PRO_PRICE || ""),
        BILLING_DIRECTORY_MODE: bindings.text(process.env.STOCKROOM_BILLING_DIRECTORY === "true" ? "true" : "false"),
        BILLING_METERING: bindings.text(mode === "test" ? "false" : "true"),
        STOCKROOM_EVENT_RECOVERY: bindings.text(mode === "test" ? "false" : "true"),
        AUTH_DB: bindings.d1({ name: `${target.name}-auth`, id: target.authDb }),
        HYPERDRIVE: bindings.hyperdrive({ id: target.shared }),
        HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: target.enterprise }),
        COMPANY_SETTINGS: bindings.kv({ id: target.settings }),
        ORDER_IMPORTS: bindings.queue({ name: orderImports }),
        EVENTS: bindings.queue({ name: events }),
        SALES_REPORT: bindings.workflow({ name: workflow, worker: target.name, exportName: "GenerateSalesReport" }),
        AI: bindings.ai({}),
      },
      exports: {
        UserState: exports.durableObject({ storage: "sqlite" }),
        CompanyUsage: exports.durableObject({ storage: "sqlite" }),
        GenerateSalesReport: exports.workflow({ name: workflow }),
      },
    },
  };
});
