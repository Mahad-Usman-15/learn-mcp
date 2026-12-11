import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	accountId: "897050ed61c344c546025c546c274735",
	worker: {
		name: "learn-mcp-step-16",
		compatibilityDate: "2026-12-10",
		entrypoint,
		observability: { enabled: true },
		triggers: [
			triggers.queue({
				deadLetterQueue: "learn-mcp-step-16-order-imports-dlq",
				maxBatchSize: 1,
				maxBatchTimeout: 2,
				maxRetries: 3,
				name: "learn-mcp-step-16-order-imports",
				retryDelay: 20,
			}),
			triggers.queue({
				maxBatchSize: 1,
				maxBatchTimeout: 2,
				maxRetries: 20,
				name: "learn-mcp-step-16-order-imports-dlq",
				retryDelay: 60,
			}),
			triggers.scheduled({ schedule: "* * * * *" }),
			triggers.queue({
				name: "learn-mcp-step-16-events",
				deadLetterQueue: "learn-mcp-step-16-events-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 2,
				maxRetries: 3,
				retryDelay: 10,
			}),
			triggers.queue({ name: "learn-mcp-step-16-events-dlq", maxBatchSize: 10 }),
		],
		env: {
			AUTH_ORIGIN: bindings.text("https://learn-mcp-step-16.mahadusmn07.workers.dev"),
			STOCKROOM_EMBEDDER: bindings.text("workers-ai"),
			BETTER_AUTH_SECRET: bindings.secret(),
			CONFIRMATION_SECRET: bindings.secret(),
			AUTH_DB: bindings.d1({
				name: "learn-mcp-step-16-auth",
				id: "1ab24754-1686-4144-98fc-761cd93b2ca6",
			}),
			HYPERDRIVE: bindings.hyperdrive({
				// Reuse the Step 15 connections; this Worker owns its operational schema.
				id: "65638cf6ffda43f1a54d2d8794a2beb9",
			}),
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: "21992dc86d704c9f9171b6030bff1503",
			}),
			COMPANY_SETTINGS: bindings.kv({
				id: "fff35a8c51fd483cb6c21a36b03538de",
			}),
			ORDER_IMPORTS: bindings.queue({
				name: "learn-mcp-step-16-order-imports",
			}),
			EVENTS: bindings.queue({ name: "learn-mcp-step-16-events" }),
			SALES_REPORT: bindings.workflow({
				name: "learn-mcp-step-16-sales-report",
				worker: "learn-mcp-step-16",
				exportName: "GenerateSalesReport",
			}),
			AI: bindings.ai({}),
		},
		exports: {
			UserState: exports.durableObject({
				storage: "sqlite",
			}),
			GenerateSalesReport: exports.workflow({
				name: "learn-mcp-step-16-sales-report",
			}),
		},
	},
});
