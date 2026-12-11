#!/usr/bin/env bash
# Promote a tested commit of main to the beta branch, which pilot testers'
# apps update from when they restart. beta never moves on its own.
#
#   scripts/pilot/promote-beta.sh            # promote origin/main's head
#   scripts/pilot/promote-beta.sh <commit>   # promote that commit of main
#   scripts/pilot/promote-beta.sh --dry-run [<commit>]
#
# Refuses unless the commit is on origin/main, its GitHub checks all passed,
# and beta fast-forwards to it (beta only ever moves forward along main).
# Rolling back is a new commit on main, promoted the same way.
set -euo pipefail

main() {
  local dry=0 target=""
  for arg in "$@"; do
    case "$arg" in
      --dry-run) dry=1 ;;
      -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
      *) target="$arg" ;;
    esac
  done
  cd "$(dirname "${BASH_SOURCE[0]}")/../.."
  git fetch --quiet origin main
  local sha
  sha="$(git rev-parse --verify "${target:-origin/main}^{commit}")" || { echo "Not a commit: ${target}" >&2; exit 2; }
  git merge-base --is-ancestor "$sha" origin/main || { echo "Refused: ${sha:0:7} is not on main." >&2; exit 3; }

  local beta=""
  if git ls-remote --exit-code --heads origin beta >/dev/null 2>&1; then
    git fetch --quiet origin beta
    beta="$(git rev-parse origin/beta)"
    [ "$beta" != "$sha" ] || { echo "beta is already at ${sha:0:7}."; exit 0; }
    git merge-base --is-ancestor "$beta" "$sha" || { echo "Refused: beta (${beta:0:7}) is not behind ${sha:0:7} on main, so this would not be a fast-forward." >&2; exit 3; }
  fi

  if command -v gh >/dev/null 2>&1; then
    local repo runs page=1 chunk
    repo="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || echo pmark/arcadia)"
    # name=conclusion for every check run, every page.
    runs=""
    while :; do
      chunk="$(gh api "repos/$repo/commits/$sha/check-runs?per_page=100&page=$page" --jq '.check_runs[] | "\(.name)=\(.conclusion // "pending")"')"
      [ -n "$chunk" ] || break
      runs="${runs:+$runs
}$chunk"
      [ "$(printf '%s\n' "$chunk" | wc -l)" -ge 100 ] || break
      page=$((page + 1))
    done
    # CI's required checks (ci.yml) must each have run; override with ARCADIA_REQUIRED_CHECKS.
    local required="${ARCADIA_REQUIRED_CHECKS:-lint unit-1 unit-2 unit-3 unit-4 dashboard e2e}" name missing=""
    for name in $required; do
      printf '%s\n' "$runs" | grep -q "^$name=" || missing="${missing:+$missing,}$name"
    done
    [ -z "$missing" ] || { echo "Refused: ${sha:0:7} has no result yet for required checks ($missing). Wait for CI to finish." >&2; exit 3; }
    # Every check run must have finished as success, skipped or neutral (skipped and neutral are how
    # GitHub marks a job that didn't need to run); pending, failure, cancelled, timed_out,
    # action_required, stale and startup_failure all refuse.
    local bad
    bad="$(printf '%s\n' "$runs" | grep -vE '=(success|skipped|neutral)$' | sort -u | paste -sd, - || true)"
    [ -z "$bad" ] || { echo "Refused: ${sha:0:7}'s checks aren't all passed ($bad). Wait for them, or pick another commit." >&2; exit 3; }
    # Commit statuses too (e.g. arcadia/independent-review), every page: none may be pending, failed or errored.
    page=1; bad=""
    while :; do
      chunk="$(gh api "repos/$repo/commits/$sha/status?per_page=100&page=$page" --jq '.statuses[] | "\(.context)=\(.state)"')"
      [ -n "$chunk" ] || break
      bad="${bad:+$bad,}$(printf '%s\n' "$chunk" | grep -v '=success$' | paste -sd, - || true)"
      bad="${bad%,}"
      [ "$(printf '%s\n' "$chunk" | wc -l)" -ge 100 ] || break
      page=$((page + 1))
    done
    [ -z "$bad" ] || { echo "Refused: ${sha:0:7} has commit statuses that haven't passed ($bad)." >&2; exit 3; }
  else
    echo "gh isn't installed, so the checks weren't read. Install gh to promote." >&2; exit 3
  fi

  echo "beta: ${beta:+${beta:0:7} -> }${sha:0:7}"
  git log -20 --oneline --no-decorate "${beta:+$beta..}$sha"
  if [ "$dry" = 1 ]; then echo "(dry run: nothing pushed)"; exit 0; fi
  git push origin "$sha:refs/heads/beta"
  echo "Promoted. Testers get it the next time their app restarts ('arcadia-app restart')."
}

main "$@"
