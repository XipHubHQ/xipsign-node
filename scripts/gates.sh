#!/bin/sh
# The repository's gate, which its test workflow runs before the specs, on each pull request and each
# push to main: the SDK as openapi.json generates it, formatted, built and typechecked.
set -eu
cd "$(dirname "$0")/.."

pnpm generate
generated=$(git status --porcelain -- src/client src/api-version.gen.ts src/answer-shapes.gen.ts)
if [ -n "$generated" ]; then
  echo "The SDK differs from what openapi.json generates: run pnpm generate and commit it." >&2
  echo "$generated" >&2
  exit 1
fi

pnpm format:check
pnpm build
pnpm typecheck
echo "Gates: GREEN"
