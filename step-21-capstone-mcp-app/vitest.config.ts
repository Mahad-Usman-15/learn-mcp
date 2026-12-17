import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE =
  "postgresql://fixture:fixture@127.0.0.1:5432/inventory";

export default defineConfig({
  test: { hookTimeout: 60000, testTimeout: 60000, setupFiles: ["./test/setup.ts"], include: ["test/**/*.test.ts"] },
  plugins: [cloudflareTest({
    config: true, remoteBindings: false,
    miniflare: { bindings: {
      BETTER_AUTH_SECRET: "local-test-auth-secret-not-for-production",
      CONFIRMATION_SECRET: "local-test-confirmation-secret-not-for-production",
      AUTH_MIGRATIONS: await readD1Migrations("./migrations"),
    } },
  })],
});
