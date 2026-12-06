#!/usr/bin/env bash
# Resolves the workspace Arcadia itself would use, for scripts/services.sh, sourced, not run.
#
# Issue #1686: scripts/restart-services-impl.sh carries a built-in default workspace path that does not exist on this
# host. The services adapter must never guess a workspace from a path, so it asks Arcadia's own resolution
# (`arcadia workspace resolve`: --workspace flag, ARCADIA_WORKSPACE, the configured defaultWorkspace) and uses the answer
# only for read-only reporting or as a hint in a refusal. The implementation itself is hash-pinned by the terminal-Off
# operator action (ARCADIA_RESTART_IMPL_SHA256), so the fix lives here, not there.

# configured_workspace <repo>: prints the resolved workspace directory, or nothing when Arcadia resolves none (a null
# workspacePath, or a `refused` payload as under ARCADIA_REQUIRE_INLINE_WORKSPACE=1, whose path Arcadia declined to
# use), the directory is missing, the CLI cannot run, or it does not answer within ARCADIA_WORKSPACE_RESOLVE_TIMEOUT
# seconds (default 10; a message names the timeout on stderr). Always exits 0: a status or a refusal never depends on
# the CLI. The CLI is a cold start (mise, node, tsx), so callers resolve only when they need the answer.
configured_workspace() {
  local repo="$1" limit="${ARCADIA_WORKSPACE_RESOLVE_TIMEOUT:-10}" out pid watcher json first resolved
  [[ "$limit" =~ ^[1-9][0-9]*$ ]] || limit=10
  out="$(mktemp "${TMPDIR:-/tmp}/arcadia-resolve-workspace.XXXXXX")" || return 0
  (cd "$repo" && exec pnpm -s arcadia workspace resolve --json >"$out" 2>/dev/null) &
  pid=$!
  ( sleep "$limit"; : >"$out.timeout"; pkill -P "$pid"; kill "$pid" ) >/dev/null 2>&1 &
  watcher=$!
  { wait "$pid"; } 2>/dev/null || true
  { kill "$watcher"; pkill -P "$watcher"; } >/dev/null 2>&1 || true
  { wait "$watcher"; } 2>/dev/null || true
  if [[ -e "$out.timeout" ]]; then
    echo "arcadia workspace resolve did not answer within ${limit}s; no configured workspace is reported (set ARCADIA_WORKSPACE inline)." >&2
    rm -f "$out" "$out.timeout"
    return 0
  fi
  json="$(tr -d '\n' <"$out" 2>/dev/null || true)"
  rm -f "$out" "$out.timeout"
  # A refusal carries the path Arcadia declined to use; it is never a workspace.
  case "$json" in *'"refused"'*) return 0 ;; esac
  # The first workspacePath is data.workspacePath (it precedes any refused block); null means none resolved.
  first="$(printf '%s' "$json" | grep -o '"workspacePath": *\(null\|"[^"]*"\)' | head -n 1 || true)"
  resolved="$(printf '%s' "$first" | sed -n 's/^"workspacePath": *"\([^"]*\)"$/\1/p')"
  if [[ -n "$resolved" && -d "$resolved" ]]; then printf '%s\n' "$resolved"; fi
  return 0
}
