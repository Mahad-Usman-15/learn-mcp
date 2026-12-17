import { companyClaim, getCaller, type Caller } from "./membership";

export function resolveTenant(db: D1Database, claims: { sub?: unknown; [companyClaim]?: unknown }) {
  const { sub, [companyClaim]: company } = claims;
  return typeof sub === "string" && sub && typeof company === "string" && company
    ? getCaller(db, sub, company) : Promise.resolve(null);
}

export function tenantKey(caller: Pick<Caller, "orgId">, ...parts: string[]) {
  return ["org", encodeURIComponent(caller.orgId), ...parts.map(encodeURIComponent)].join(":");
}
