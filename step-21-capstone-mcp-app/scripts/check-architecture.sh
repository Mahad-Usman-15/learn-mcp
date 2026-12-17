#!/usr/bin/env bash
set -euo pipefail
if grep -En "(from ['\"]pg['\"]|set_config\\(|query\\(['\"]BEGIN)" src/*.ts | grep -v '^src/database.ts:'; then
  echo 'Postgres client, tenant selection, and transaction creation belong in src/database.ts.' >&2
  exit 1
fi
if grep -En '\.query\(' src/*.ts | grep -vE '^src/(database|inventory)\.ts:'; then
  echo 'Only the database and inventory query modules can issue business SQL.' >&2
  exit 1
fi
echo 'Inventory architecture boundaries passed.'
