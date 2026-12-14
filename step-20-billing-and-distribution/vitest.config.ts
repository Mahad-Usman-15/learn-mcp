import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests spy on the driver; do not use a developer's live branch in this Worker.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE =
  "postgresql://fixture:fixture@127.0.0.1:5432/shared_sales";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE =
  "postgresql://fixture:fixture@127.0.0.1:5432/enterprise_sales";

export default defineConfig({
  test: {
    testTimeout: 60_000,
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.ts"],
  },
  plugins: [
    cloudflareTest({
      config: true,
      remoteBindings: false,
      miniflare: {
        bindings: {
          AUTH_ORIGIN: "http://localhost:8787",
          WORKER_NAME: "learn-mcp-step-20-test",
          BILLING_METERING: "false",
          STOCKROOM_EMBEDDER: "fixture",
          BETTER_AUTH_SECRET: "local-vitest-only-not-a-deployed-secret-43",
          CONFIRMATION_SECRET: "local-vitest-confirmation-key-not-for-production",
          AUTH_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    }),
  ],
});
