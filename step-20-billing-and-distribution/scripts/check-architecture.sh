#!/usr/bin/env bash
# This textual guard cannot detect dynamically computed imports, aliases, or
# whether a value comes from trusted runtime data. Keep the isolation tests.
set -euo pipefail
cd "$(dirname "$0")/.."
test -d src && test -d widgets || { echo "Missing src or widgets"; exit 1; }

check() {
  local rule=$1 pattern=$2 allowed=$3 matches status=0
  matches=$(grep -rnE --include='*.ts' --include='*.tsx' "$pattern" src widgets) || status=$?
  if (( status > 1 )); then return "$status"; fi
  while IFS= read -r match; do
    [[ -z $match || $match =~ $allowed ]] && continue
    printf '%s: %s\n' "$rule" "$match" >&2
    failed=1
  done <<< "$matches"
}

failed=0
check "database boundary" "['\"]pg(['\"]|/)|set_config\\(|\\.query\\(['\"]BEGIN" '^src/database\.ts:'
check "secret boundary" '\.(BETTER_AUTH_SECRET|CONFIRMATION_SECRET)\b' '^src/(routes|index|tool-confirmation)\.ts:'
check "Stripe secret boundary" '\bBILLING_STRIPE_(KEY|WEBHOOK)\b' '^src/stripe\.ts:'
check "Durable Object names" '\.(getByName|idFromName)\(' '^src/(index|routes)\.ts:[0-9]+:.*getByName\(tenantObjectName\(|^src/(billing-store|event-delivery)\.ts:[0-9]+:.*getByName\(tenantKey\('
check "settings cache keys" 'tenantKey\(.*"settings"|cache\.(get|put|delete)\(' '^src/company-settings\.ts:'
check "widget imports" "['\"]([^'\"]*/)?src/" "^src/|^widgets/.*['\"]\\.\\./src/((order|report)-schemas|billing-schema)['\"]"
check "tenant input fields" '\b(orgId|userId|org_id|user_id):[[:space:]]*z\.' '^src/(membership|import-csv|event-store|report-workflow|user-state|tenant|report-schemas|tool-confirmation)\.ts:'
if (( failed )); then exit 1; fi
echo "Architecture boundaries passed."
