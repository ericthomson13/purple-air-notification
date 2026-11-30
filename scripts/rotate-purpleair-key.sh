#!/usr/bin/env bash
# Rotates the deployed Worker's PURPLEAIR_API_KEY to the value in .env.
# (sync-secrets.sh only pushes secrets that are *missing*, so it never
# replaces an existing key - use this instead.)
#
# Usage: put the new read key in .env as PURPLEAIR_API_KEY, then
#   npm run key:rotate
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

set -a
# shellcheck disable=SC1091
source .env
set +a

if [[ -z "${PURPLEAIR_API_KEY:-}" ]]; then
  echo "PURPLEAIR_API_KEY is empty in .env" >&2
  exit 1
fi

# /v1/organization is free; confirms the key is valid and has points before
# we swap it in.
resp="$(curl -s -w '\n%{http_code}' -H "X-API-Key: $PURPLEAIR_API_KEY" https://api.purpleair.com/v1/organization)"
code="${resp##*$'\n'}"
body="${resp%$'\n'*}"
if [[ "$code" != "200" ]]; then
  echo "PurpleAir rejected the key (HTTP $code):" >&2
  echo "$body" >&2
  exit 1
fi
points="$(node -e 'console.log(JSON.parse(process.argv[1]).remaining_points)' "$body")"
echo "✓ Key is valid - $points points remaining"
if [[ "$points" -le 0 ]]; then
  echo "This key has no points left; add points before rotating to it." >&2
  exit 1
fi

printf '%s' "$PURPLEAIR_API_KEY" | npx wrangler secret put PURPLEAIR_API_KEY >/dev/null
echo "✓ PURPLEAIR_API_KEY updated on Cloudflare (takes effect on the next poll)"
