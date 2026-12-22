#!/usr/bin/env bash
# Proves the built server entrypoints load under Node's ESM loader. Unit tests
# run through Vitest, which is more lenient about CommonJS named imports, so a
# bad import can pass every test and still crash `node dist/api.js`.
# With no env set, each process should get as far as env validation and exit.
set -euo pipefail
cd "$(dirname "$0")/.."
for entry in api worker; do
  out=$(env -i PATH="$PATH" node apps/server/dist/"$entry".js 2>&1 || true)
  if ! grep -q "Invalid environment configuration" <<<"$out"; then
    echo "dist/$entry.js failed to load:"
    echo "$out"
    exit 1
  fi
  echo "dist/$entry.js loads"
done
