# Step 00: Readiness check

Fork: [Mahad-Usman-15/learn-mcp](https://github.com/Mahad-Usman-15/learn-mcp). The local clone points to the fork as `origin` and the bootcamp repo as `upstream`.

## Tool versions

| Tool | Version observed |
| --- | --- |
| Node.js | `v24.23.0` LTS, selected with `nvm use 24`. This meets the bootcamp's minimum of `24.22.1`. |
| npm | `11.21.3` under Node 24 LTS. |
| Git | `2.43.0` |
| Wrangler | `4.170.0` via `npx` at the repo root; Step 05 pins `4.169.0`. |

## Seven checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Fork, clone, and pushed tags for Steps 01–05 verified. The Step 00 diff review, commit, tag, and push in GitHub Desktop are pending. | Step 00 instructions. |
| 2. The terminal | All four tools printed versions with Node 24 LTS selected. `STOCKROOM_ENV` was `dev` in the shell that set it and unset in a separate shell. Shell exports reach child processes only; they do not change other terminal sessions. | Step 00 instructions. |
| 3. Reading TypeScript | Comfortable with the basics (self-assessed). | Reviewed the Step 00 TypeScript topics. |
| 4. HTTP, JSON and APIs | Comfortable with the basics (self-assessed). The GitHub API returned `HTTP/2 200`, `content-type: application/json; charset=utf-8`, and `default_branch: main`. A missing repository returned `404`. | Reviewed the Step 00 HTTP, JSON, and API topics. |
| 5. SQL basics | Comfortable with the basics (self-assessed). | Reviewed the Step 00 SQL topics. |
| 6. Keeping secrets safe | Comfortable with the basics (self-assessed). `git check-ignore` confirmed that `.gitignore` ignores `.dev.vars`. | Reviewed the Step 00 secrets topics. |
| 7. Working with Claude in a Claude project | Claude project created. Still to confirm: local folder and fork attached, no-commit/no-push instructions in place, plan and permissions reviewed, and `build-mcp-server` invoked in a new thread. | Step 00 instructions. |

The local clone contains all three bootcamp skills: `build-mcp-server` for designing and deploying MCP servers, `build-mcp-app` for interactive widgets, and `build-mcpb` for packaging local servers. Their availability in the Claude project still needs to be checked there.

## Reflection

- **What I learned:** The readiness check confirmed that I’m comfortable with the basics this bootcamp assumes.
- **What was hard and how I got past it:** The basics weren’t difficult for me. The main setup task was getting the Claude project ready.
- **What I’ll learn next on my own:** I want to understand how Neon row-level security keeps each company’s data separate.
