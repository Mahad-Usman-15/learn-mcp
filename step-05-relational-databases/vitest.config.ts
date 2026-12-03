import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 60_000,
    setupFiles: ["./test/setup.ts"],
    include: ["test/*.test.ts"],
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          AUTH_ORIGIN: "http://localhost:8787",
          BETTER_AUTH_SECRET: "local-vitest-only-not-a-deployed-secret-43",
          NEON_DATABASE_URL: "postgresql://fixture:fixture@test.example.org/sales",
          AUTH_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    }),
  ],
});
