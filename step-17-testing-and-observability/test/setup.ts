import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll } from "vitest";

declare global {
  namespace Cloudflare {
    interface Env {
      AUTH_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
    }
  }
}

beforeAll(async () => {
  await applyD1Migrations(env.AUTH_DB, env.AUTH_MIGRATIONS);
});
