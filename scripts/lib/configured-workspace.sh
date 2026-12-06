#!/usr/bin/env bash
# Resolves the workspace Arcadia itself would use, for scripts/services.sh, sourced, not run.
#
# Issue #1686: scripts/restart-services-impl.sh carries a built-in default workspace path that does not exist on this
# host. The services adapter must never guess a workspace from a path, so it asks Arcadia's own resolution
# (`arcadia workspace resolve`: --workspace flag, ARCADIA_WORKSPACE, the configured defaultWorkspace) and uses the answer
# only for read-only reporting or as a hint in a refusal. The implementation itself is hash-pinned by the terminal-Off
# operator action (ARCADIA_RESTART_IMPL_SHA256), so the fix lives here, not there.

# configured_workspace <repo>: prints the resolved workspace directory, or nothing when Arcadia resolves none, the
# directory is missing, or the CLI cannot run. Always exits 0: a status or a refusal never depends on the CLI.
configured_workspace() {
  local repo="$1" json resolved
  json="$(cd "$repo" && pnpm -s arcadia workspace resolve --json 2>/dev/null)" || return 0
  resolved="$(printf '%s' "$json" | tr -d '\n' | sed -n 's/.*"workspacePath": *"\([^"]*\)".*/\1/p')"
  if [[ -n "$resolved" && -d "$resolved" ]]; then printf '%s\n' "$resolved"; fi
  return 0
}
