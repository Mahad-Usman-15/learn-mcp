import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import type { DatabaseSync } from "node:sqlite";
import { companyClaim, getCaller } from "./membership";
import { adminScope, scope, writeScope } from "./scopes";
export { scope } from "./scopes";

export const authPath = "/api/auth";
export const companyPage = "/connect/company";

// The Worker has no general-purpose DNS-pinning transport. Only fetch exact,
// operator-reviewed public documents; redirects and arbitrary key URLs are refused.
const clientDocuments = new Set([
  "https://claude.ai/oauth/mcp-oauth-client-metadata",
  "https://claude.ai/oauth/claude-code-client-metadata",
  "https://chatgpt.com/oauth/client.json",
]);
const chatGptKeys = "https://chatgpt.com/oauth/jwks.json";

export function createAuth(database: D1Database | DatabaseSync, origin: string, secret: string) {
  let selectedCompany: string | undefined;
  const auth = betterAuth({
    appName: "Stockroom Inventory",
    database,
    baseURL: origin,
    basePath: authPath,
    secret,
    disabledPaths: ["/token", "/oauth2/create-client", "/organization/invite-member", "/organization/remove-member",
      "/organization/update-member-role", "/organization/delete"],
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    rateLimit: { enabled: true, storage: "database" },
    emailAndPassword: { enabled: true, minPasswordLength: 12 },
    plugins: [
      organization({
        allowUserToCreateOrganization: false,
        disableOrganizationDeletion: true,
        requireEmailVerificationOnInvitation: true,
      }),
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        resource: `${origin}/mcp`,
        scopes: [scope, writeScope, adminScope, "offline_access"],
        grantTypes: ["authorization_code", "refresh_token"],
        loginPage: "/connect/sign-in",
        consentPage: companyPage,
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        refreshTokenReuseInterval: 0,
        postLogin: {
          page: companyPage,
          shouldRedirect: ({ isContinuation }) => !isContinuation || !selectedCompany,
          consentReferenceId: async ({ user }) => {
            if (!selectedCompany || !user || !("batch" in database)) {
              throw new APIError("FORBIDDEN", { message: "Choose a company first." });
            }
            const caller = await getCaller(database, user.id, selectedCompany);
            if (!caller) throw new APIError("FORBIDDEN", { message: "You are no longer a member of that company." });
            return caller.orgId;
          },
        },
        customAccessTokenClaims: ({ referenceId }) => ({ [companyClaim]: referenceId }),
      }),
      cimd({
        metadataProfile: "mcp-2026-07-28",
        isMetadataDocumentUrlAllowed: (url) => clientDocuments.has(url),
        fetchClientMetadataResource: async (url, init) => {
          if (!clientDocuments.has(String(url)) && String(url) !== chatGptKeys) {
            throw new Error("Unapproved OAuth metadata URL");
          }
          // Workers support manual redirects; CIMD rejects any 3xx response.
          try {
            return await fetch(url, { ...init, redirect: "manual" });
          } catch {
            throw new Error("OAuth client metadata is unavailable");
          }
        },
      }),
    ],
  });

  // Held only across the two Better Auth calls made by one company form submission.
  // A second tab or an ordinary request cannot change this flow's selection.
  return {
    auth,
    selectCompany(orgId: string) {
      selectedCompany = orgId;
    },
  };
}
