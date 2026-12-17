import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const name = "learn-mcp-step-21";
const stagingAuth = "8ba31bf1-ec12-40b8-bcfb-5877b3123ec7";
const productionAuth = "ec4e69fb-02a8-4526-8546-9fbefbd5a2d8";

export default defineConfig(({ mode }) => {
  const staging = mode === "staging";
  const deployed = staging || mode === "production";
  const worker = staging ? `${name}-staging` : deployed ? name : `${name}-dev`;
  const stageDrive = process.env.STOCKROOM_STAGING_HYPERDRIVE_ID;
  const prodDrive = process.env.STOCKROOM_PRODUCTION_HYPERDRIVE_ID;
  if (deployed && (!stageDrive?.match(/^[a-f0-9]{32}$/) || !prodDrive?.match(/^[a-f0-9]{32}$/) || stageDrive === prodDrive)) {
    throw new Error("Set separate staging and production Step 21 Hyperdrive IDs.");
  }
  const drive = deployed ? (staging ? stageDrive : prodDrive)! : "00000000000000000000000000000021";
  return {
    accountId: "bf93ed088d4bbd3b2c3bf90ecd917e57",
    worker: {
      name: worker,
      compatibilityDate: "2026-12-14",
      entrypoint,
      observability: { enabled: true, logs: { enabled: true }, traces: { enabled: true } },
      env: {
        AUTH_ORIGIN: bindings.text(deployed ? `https://${worker}.stockroom-inventory-mahad.workers.dev` : "http://localhost:8787"),
        WORKER_NAME: bindings.text(worker),
        AUTH_DB: bindings.d1({ name: `${worker}-auth`, id: deployed ? (staging ? stagingAuth : productionAuth) : "00000000-0000-0000-0000-000000000021" }),
        HYPERDRIVE: bindings.hyperdrive({ id: drive }),
        BETTER_AUTH_SECRET: bindings.secret(),
        CONFIRMATION_SECRET: bindings.secret(),
      },
      exports: { UserState: exports.durableObject({ storage: "sqlite" }) },
    },
  };
});
