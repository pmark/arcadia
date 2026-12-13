#!/usr/bin/env bash
# Enable Corepack's pnpm and fetch it before `pnpm install`, with bounded retries (#1347).
#
# A CI job once stalled after "Corepack is about to download .../pnpm-11.7.0.tgz" and
# printed nothing more until its 10-minute job limit. Here the download never prompts,
# each attempt is bounded, a retry logs Corepack's own debug output (DEBUG=corepack)
# as diagnostics, and three failed attempts fail the step with an error. Later
# `pnpm install` steps reuse the fetched pnpm from Corepack's cache.
#
# Tunables (tests use small values): CI_PNPM_FETCH_TIMEOUT seconds per attempt (90),
# CI_PNPM_FETCH_PAUSE seconds between attempts (5).
set -uo pipefail

export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
per_attempt="${CI_PNPM_FETCH_TIMEOUT:-90}"
pause="${CI_PNPM_FETCH_PAUSE:-5}"

corepack enable pnpm || { echo "::error::corepack enable pnpm failed"; exit 1; }

for attempt in 1 2 3; do
  if [ "$attempt" -gt 1 ]; then
    export DEBUG=corepack
  fi
  if timeout --kill-after=5 "$per_attempt" pnpm --version; then
    exit 0
  fi
  echo "::warning::Corepack pnpm fetch failed or passed ${per_attempt}s (attempt $attempt)"
  if [ "$attempt" -lt 3 ]; then
    sleep "$pause"
  fi
done
echo "::error::Corepack could not fetch pnpm after 3 attempts"
exit 1
