#!/usr/bin/env bash
#
# Arcadia's own implementation of the service contract.
# See docs/service-contract.md for what the three verbs must do.
#
#   scripts/services.sh [status|restart|stop]
#
# This is deliberately a thin adapter. The real work — pinning the toolchain,
# writing LaunchAgents that start through `mise exec`, managing logs — already
# lives in the restart-services script and is not reimplemented here. What this
# adds is the standard interface, so Arcadia can control this project the same
# way it controls any other, without knowing anything about launchd.
#
# It never touches git. Bringing the checkout to its base branch is Arcadia's
# job, under a safety contract a shell script has no way to honour.

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
ACTION="${1:-status}"

case "$ACTION" in
  status | restart | stop) ;;
  *)
    echo "usage: $0 [status|restart|stop]" >&2
    exit 2
    ;;
esac

# Decision 0082: the restart script points the live worker and Intelligence
# launchd services at ARCADIA_WORKSPACE, so restarting or stopping with an
# experiment workspace there would repoint or stop production. The CLI's
# experiment guard decides; status is read-only and never refused. Only a
# workspace whose config carries an experiment block is sent to the guard, so
# an ordinary restart never depends on the CLI being runnable (a recovery
# restart is often exactly when it is not).
# The path is resolved once, here, so the file test and the guard see the same
# directory: a relative ARCADIA_WORKSPACE would otherwise be tested against the
# caller's directory and handed to the CLI relative to $REPO.
if [[ "$ACTION" != "status" && -n "${ARCADIA_WORKSPACE:-}" ]]; then
  if ! WS_ABS="$(cd -- "$ARCADIA_WORKSPACE" 2>/dev/null && pwd -P)"; then
    echo "Refused: ARCADIA_WORKSPACE=$ARCADIA_WORKSPACE is not a directory; services.$ACTION will not guess which workspace it meant." >&2
    exit 3
  fi
  EXPERIMENT_CONFIG="$WS_ABS/config/arcadia.json"
  if [[ -f "$EXPERIMENT_CONFIG" ]] && grep -q '"experiment"' "$EXPERIMENT_CONFIG"; then
    if ! (cd "$REPO" && pnpm -s arcadia workspace guard "services.$ACTION" --workspace "$WS_ABS") >&2; then
      echo "Refused: the experiment guard did not allow services.$ACTION for ARCADIA_WORKSPACE=$WS_ABS (see above)." >&2
      exit 3
    fi
  fi
fi

# Issue #2632: REPO is this script's own checkout and the restart implementation
# hashes that path into the com.arcadia.local.<cksum>.* launchd labels, so a
# restart from a linked git worktree loads a second label set and unloads or
# orphans the live one. Refuse restart and stop there (status stays read-only).
# The guard lives here, not in the hash-pinned restart implementation.
# ARCADIA_ALLOW_NONMAIN_CHECKOUT=<reason> overrides it, and the reason is printed.
# If git cannot decide, proceed with a warning rather than block a recovery restart.
if [[ "$ACTION" != "status" ]]; then
  # Probe this script's own checkout: drop inherited repository variables (GIT_DIR and friends would
  # point git at another repository) and avoid --path-format (git < 2.31 echoes it back).
  GIT_DIR_ABS="$(env -u GIT_DIR -u GIT_COMMON_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C "$REPO" rev-parse --absolute-git-dir 2>/dev/null)" || GIT_DIR_ABS=""
  GIT_COMMON_ABS="$(env -u GIT_DIR -u GIT_COMMON_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C "$REPO" rev-parse --git-common-dir 2>/dev/null)" || GIT_COMMON_ABS=""
  if [[ -n "$GIT_COMMON_ABS" && "$GIT_COMMON_ABS" != /* ]]; then GIT_COMMON_ABS="$REPO/$GIT_COMMON_ABS"; fi
  if [[ -z "$GIT_DIR_ABS" || -z "$GIT_COMMON_ABS" ]]; then
    echo "warning: git cannot tell whether $REPO is the main checkout or a linked worktree; proceeding with services.$ACTION." >&2
  elif [[ "$(cd "$GIT_DIR_ABS" && pwd -P)" != "$(cd "$GIT_COMMON_ABS" && pwd -P)" ]]; then
    MAIN_CHECKOUT="$(dirname "$(cd "$GIT_COMMON_ABS" && pwd -P)")"
    if [[ -n "${ARCADIA_ALLOW_NONMAIN_CHECKOUT:-}" ]]; then
      echo "warning: services.$ACTION from linked worktree $REPO (main checkout: $MAIN_CHECKOUT) allowed by ARCADIA_ALLOW_NONMAIN_CHECKOUT=$ARCADIA_ALLOW_NONMAIN_CHECKOUT" >&2
    else
      echo "Refused: $REPO is a linked git worktree, and services.$ACTION from it would replace the live launchd label set (labels are hashed from the checkout path)." >&2
      echo "Run it from the main checkout instead: $MAIN_CHECKOUT/scripts/services.sh $ACTION. Read-only: scripts/services.sh status. Override only with ARCADIA_ALLOW_NONMAIN_CHECKOUT=<reason>." >&2
      exit 3
    fi
  fi
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  # Honest refusal rather than a confusing launchctl error. The contract is
  # portable; this particular implementation is not, which is exactly why the
  # script belongs to the project rather than to Arcadia.
  echo "Arcadia's services are managed by launchd and only run on macOS." >&2
  echo "On another platform, run the dashboard, worker, and Intelligence processes directly." >&2
  exit 2
fi

# The restart implementation is versioned here (scripts/restart-services-impl.sh,
# vendored from the restart-arcadia-services skill so its readiness probe can be
# fixed and tested). ARCADIA_RESTART_SCRIPT still overrides it.
IMPL="${ARCADIA_RESTART_SCRIPT:-$REPO/scripts/restart-services-impl.sh}"

if [[ ! -x "$IMPL" ]]; then
  echo "Service control script not found or not executable: $IMPL" >&2
  echo "Set ARCADIA_RESTART_SCRIPT to a restart implementation, or restore scripts/restart-services-impl.sh." >&2
  exit 2
fi

# A caller that pinned the implementation it reviewed (the rehearsal-chain
# terminal-Off action does) passes that pin here, so what was verified is what
# runs: a different file refuses instead of running.
if [[ -n "${ARCADIA_RESTART_IMPL_SHA256:-}" ]]; then
  if command -v shasum >/dev/null; then IMPL_SHA="$(shasum -a 256 "$IMPL" | cut -d' ' -f1)"; else IMPL_SHA="$(sha256sum "$IMPL" | cut -d' ' -f1)"; fi
  if [[ "$IMPL_SHA" != "$ARCADIA_RESTART_IMPL_SHA256" ]]; then
    echo "Refused: the restart implementation $IMPL (sha256 $IMPL_SHA) is not the pinned one ($ARCADIA_RESTART_IMPL_SHA256)." >&2
    exit 3
  fi
fi

# Rehearsal freeze window (docs/agent-guidance/rehearsal-freeze-window.md):
# restarting or stopping services under a live managed-production run unloads
# the worker it depends on, so the CLI's read-only freeze check refuses while
# production is Active. ARCADIA_FREEZE_OVERRIDE=<reason> bypasses it, and the
# reason is printed with the check's receipt. The run's own Off-first terminal
# step turns production Off before it restarts, so it passes.
# Any structured refusal from the CLI refuses here too (PRODUCTION_ACTIVE_FREEZE,
# INLINE_WORKSPACE_REQUIRED, ...). As with the guard above, a recovery restart
# must not depend on the CLI being runnable, so it fails open with a warning
# only when the CLI is missing or broken (no structured error, or
# UNEXPECTED_ERROR, SQLITE_NATIVE_ABI_MISMATCH, USAGE_ERROR) or reports that
# production status itself cannot be read (PRODUCTION_FREEZE_UNVERIFIED).
if [[ "$ACTION" != "status" ]]; then
  FREEZE_STATUS=0
  FREEZE_OUTPUT="$(cd "$REPO" && pnpm -s arcadia production freeze-check "services.$ACTION" --json 2>&1)" || FREEZE_STATUS=$?
  FREEZE_CODE=""
  if [[ "$FREEZE_STATUS" -ne 0 ]]; then
    FREEZE_CODE="$(printf '%s\n' "$FREEZE_OUTPUT" | grep -o '"code": *"[A-Z_]*"' | head -n 1 | sed 's/.*"\([A-Z_]*\)"$/\1/' || true)"
  fi
  if [[ "$FREEZE_STATUS" -eq 0 ]]; then
    if [[ -n "${ARCADIA_FREEZE_OVERRIDE:-}" ]]; then
      printf '%s\n' "$FREEZE_OUTPUT" >&2
      echo "warning: rehearsal freeze override recorded for services.$ACTION: ARCADIA_FREEZE_OVERRIDE=$ARCADIA_FREEZE_OVERRIDE" >&2
    fi
  elif [[ "$FREEZE_CODE" == "PRODUCTION_ACTIVE_FREEZE" ]]; then
    printf '%s\n' "$FREEZE_OUTPUT" >&2
    echo "Refused (production_active_freeze): managed production is Active, so services.$ACTION would disrupt the live run." >&2
    echo "Read-only instead: scripts/services.sh status. After the terminal production Off receipt the release-manager or orchestrator session runs recover-arcadia-host-services.sh. Override only with ARCADIA_FREEZE_OVERRIDE=<reason>." >&2
    exit 3
  elif [[ -n "$FREEZE_CODE" && ! "$FREEZE_CODE" =~ ^(PRODUCTION_FREEZE_UNVERIFIED|UNEXPECTED_ERROR|SQLITE_NATIVE_ABI_MISMATCH|USAGE_ERROR)$ ]]; then
    printf '%s\n' "$FREEZE_OUTPUT" >&2
    echo "Refused ($FREEZE_CODE): the rehearsal freeze check refused services.$ACTION; fix the cause above and retry (see docs/agent-guidance/rehearsal-freeze-window.md)." >&2
    exit 3
  else
    echo "warning: could not read managed production status (freeze check exit $FREEZE_STATUS${FREEZE_CODE:+, $FREEZE_CODE}); proceeding with services.$ACTION (fail open). Check with: pnpm arcadia production status" >&2
    if [[ -n "${ARCADIA_FREEZE_OVERRIDE:-}" ]]; then
      echo "warning: rehearsal freeze override recorded for services.$ACTION: ARCADIA_FREEZE_OVERRIDE=$ARCADIA_FREEZE_OVERRIDE" >&2
    fi
  fi
fi

# That script takes <action> <repo>; Rebuster's takes them the other way round.
# Normalizing the argument order is the whole point of this adapter existing.
if [[ "$ACTION" == "status" ]]; then
  # Issue #2183: when the worker is stopped because another agent holds the worker lock, say who. The diagnosis is
  # read-only and is added here, not in the pinned implementation. The implementation's own output and exit status
  # pass through unchanged.
  # shellcheck source=lib/worker-lock-holder.sh
  source "$REPO/scripts/lib/worker-lock-holder.sh"
  STATUS_CODE=0
  STATUS_OUTPUT="$("$IMPL" status "$REPO")" || STATUS_CODE=$?
  # The workspace the worker serves: ARCADIA_WORKSPACE, else the one Arcadia itself resolves (Issue #1686: never the
  # implementation's built-in default path, which does not exist on this host). None resolved means no lock note.
  # Resolving starts the CLI cold, so it happens only when a stopped worker needs the note, once, within a bounded wait.
  # shellcheck source=lib/configured-workspace.sh
  source "$REPO/scripts/lib/configured-workspace.sh"
  STATUS_WORKSPACE="${ARCADIA_WORKSPACE:-}"
  STATUS_WORKSPACE_RESOLVED="${ARCADIA_WORKSPACE:+1}"
  if [[ -n "$STATUS_OUTPUT" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
      printf '%s\n' "$line"
      if [[ "$line" == "worker: stopped" ]]; then
        if [[ -z "$STATUS_WORKSPACE_RESOLVED" ]]; then STATUS_WORKSPACE="$(configured_workspace "$REPO")"; STATUS_WORKSPACE_RESOLVED=1; fi
        worker_lock_holder_note "$REPO" "$STATUS_WORKSPACE" || true
      fi
    done <<<"$STATUS_OUTPUT"
  fi
  exit "$STATUS_CODE"
fi
if [[ "$ACTION" != "restart" ]]; then
  exec "$IMPL" "$ACTION" "$REPO"
fi

# Issue #1686: the implementation falls back to a built-in default workspace path that does not exist on this host
# when ARCADIA_WORKSPACE is unset. A restart must name the workspace it serves, never guess one, so refuse here
# (the implementation is hash-pinned, so the guard lives in this adapter). The hint is Arcadia's own resolution and is
# only a hint: the operator still sets ARCADIA_WORKSPACE inline.
if [[ -z "${ARCADIA_WORKSPACE:-}" ]]; then
  # shellcheck source=lib/configured-workspace.sh
  source "$REPO/scripts/lib/configured-workspace.sh"
  RESOLVED_WORKSPACE="$(configured_workspace "$REPO")"
  echo "Refused: ARCADIA_WORKSPACE is not set; services.restart will not guess which workspace the worker and Intelligence serve." >&2
  if [[ -n "$RESOLVED_WORKSPACE" ]]; then
    echo "Arcadia resolves its configured workspace to $RESOLVED_WORKSPACE; if that is the live one, run: ARCADIA_WORKSPACE=$RESOLVED_WORKSPACE scripts/services.sh restart" >&2
  else
    echo "Run: ARCADIA_WORKSPACE=<live workspace> scripts/services.sh restart (arcadia workspace resolve shows what Arcadia would use)." >&2
  fi
  exit 3
fi

# A failed restart rolls every service back. The implementation's readiness
# probes now wait for a slow service (scripts/lib/ready-probe.sh), which removes
# the single-slow-probe failure of Issue #430; as a second guard a failed
# restart is still retried, up to ARCADIA_RESTART_ATTEMPTS attempts in total
# (default 2), instead of stopping at a full outage.
ATTEMPTS="${ARCADIA_RESTART_ATTEMPTS:-2}"
# Reject anything but a plain decimal 1-10 (a leading zero would read as octal
# in the comparison below and silently defeat the limit).
if [[ ! "$ATTEMPTS" =~ ^([1-9]|10)$ ]]; then
  echo "ARCADIA_RESTART_ATTEMPTS must be an integer from 1 to 10, got: $ATTEMPTS" >&2
  exit 2
fi
attempt=1
until "$IMPL" "$ACTION" "$REPO" | sed 's/^Arcadia services are ready for /Arcadia services passed health checks for /'; do
  status=$?
  if [[ "$attempt" -ge "$ATTEMPTS" ]]; then
    echo "Restart failed after $attempt attempt(s)." >&2
    exit "$status"
  fi
  echo "Restart attempt $attempt failed (exit $status); retrying ($((attempt + 1))/$ATTEMPTS)." >&2
  attempt=$((attempt + 1))
  sleep "${ARCADIA_RESTART_RETRY_DELAY:-3}"
done

# The restart is not complete until the operator's PR routes are compiled.
# Health gates remain in the implementation. Optional warming fails softly,
# never rolling back healthy services or waiting for a missing cache's scan.
if [[ "${ARCADIA_DASHBOARD_WARM:-1}" != "0" ]]; then
  DASHBOARD_URL="${ARCADIA_DASHBOARD_URL:-http://127.0.0.1:3020}"
  if (source "$REPO/scripts/lib/ready-probe.sh"; warm_pull_request_routes "$DASHBOARD_URL" "$READY_DEADLINE"); then
    echo "Arcadia services are ready for $REPO (PR routes warmed; inventory may still be refreshing)."
  else
    echo "Arcadia services are ready for $REPO (PR route warmup incomplete; see warning)."
  fi
else
  echo "Arcadia services are ready for $REPO (PR route warmup disabled)."
fi

# Warm the development dashboard's slowest reads so the operator's first visit
# after a restart is not a cold page compile plus a cold CLI projection (the
# /production queue took 14 s cold, /api/plans up to 50 s). Detached and bounded: it never delays or
# fails the restart. ARCADIA_DASHBOARD_WARM=0 turns it off.
if [[ "${ARCADIA_DASHBOARD_WARM:-1}" != "0" ]]; then
  DASHBOARD_URL="${ARCADIA_DASHBOARD_URL:-http://127.0.0.1:3020}"
  (
    # The dashboard may still be coming up; wait for it (up to about a minute) before warming.
    for _ in $(seq 1 30); do
      curl -fsS -o /dev/null --max-time 5 "$DASHBOARD_URL/" && break
      sleep 2
    done
    for path in /production "/api/production-console?part=core" "/api/production-console?part=queue" /plans /api/plans; do
      curl -fsS -o /dev/null --max-time 90 "$DASHBOARD_URL$path" || true
    done
  ) </dev/null >/dev/null 2>&1 &
fi

# A restarted worker only starts reading correctly again the moment it is
# restarted; the fixed go-broker executables a coding agent's `arcadia go`
# talks to are a separate, compiled artifact that `go-broker install` alone
# refreshes, and nothing else does it automatically. Piggyback on this
# restart rather than adding a second trigger (a git hook, a timer): a
# restart already means "runtime code changed, services are catching up",
# which is exactly when the broker can also be behind. `go-broker ensure` is
# a cheap no-op when the installed broker already matches HEAD, so this costs
# nothing on the common restart that has nothing to do with the broker.
# Failure here must never fail the restart the operator actually asked for.
# A rehearsal freeze override covers only the step it was given for: the
# ensure runs without ARCADIA_FREEZE_OVERRIDE, so an override that let this
# restart through under an Active policy never also reinstalls the broker the
# live run's Sessions use. That ensure then refuses, which leaves the broker
# at its installed revision and only warns here; the restart stays complete.
ENSURE_LOG="$HOME/.local/share/arcadia/go-broker/ensure.log"
if ! mkdir -p "$(dirname "$ENSURE_LOG")" 2>&1; then
  echo "warning: could not create $(dirname "$ENSURE_LOG"); skipping go-broker ensure" >&2
elif ! (cd "$REPO" && env -u ARCADIA_FREEZE_OVERRIDE pnpm arcadia go-broker ensure) >>"$ENSURE_LOG" 2>&1; then
  if [[ -n "${ARCADIA_FREEZE_OVERRIDE:-}" ]]; then
    # A plain manual install would refuse too, so name only the two real routes.
    echo "note: the restart's ARCADIA_FREEZE_OVERRIDE does not extend to go-broker ensure, which did not reinstall the broker (see $ENSURE_LOG). Either run it with its own override, ARCADIA_FREEZE_OVERRIDE=<reason> pnpm arcadia go-broker ensure, or leave it to the batched install (reinstall-go-broker.sh) after the terminal production Off receipt." >&2
  else
    echo "warning: go-broker ensure failed after restart; run 'pnpm arcadia go-broker install' manually in $REPO (see $ENSURE_LOG)" >&2
  fi
# The ensure may just have installed the first release with liveness-check, so
# point the timer at it now rather than leaving it on the checkout until the next restart.
elif ! "$IMPL" liveness "$REPO"; then
  echo "warning: liveness-check could not be pointed at the installed release; see scripts/services.sh status." >&2
fi
