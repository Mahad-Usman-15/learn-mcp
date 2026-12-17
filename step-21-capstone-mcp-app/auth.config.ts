import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./src/auth";

// Schema generation uses a disposable SQLite database, never the deployed D1 database.
export const { auth } = createAuth(
  new DatabaseSync(":memory:"),
  "http://localhost:8787",
  "local-schema-generation-only-do-not-deploy",
);
