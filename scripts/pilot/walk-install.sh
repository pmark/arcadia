#!/usr/bin/env bash
# Walk the beta install line from a throwaway HOME, headless, and time it.
#
#   scripts/pilot/walk-install.sh [<commit>] [--keep]
#
# A stand-in for a clean macOS account: a fresh HOME with no Arcadia, mise,
# Node, Claude Code or GitHub CLI, a bare PATH, and a throwaway test
# repository. It serves <commit> (default HEAD) as the 'beta' branch of a
# local copy of this repository, pipes that commit's install.sh to bash the
# way the install line does, then starts the app from the new HOME and checks
# that it answers and that the first Focus Board step is ready to Launch.
#
# Unattended, so it takes the installer's defaults: no sign-in, no
# notifications, no Tailscale, and no launchd service (that would land in
# this login's own launchd, not the throwaway HOME's). Those steps, and the
# worker's pull request and merge, need a real clean account: see
# docs/pilot/walkthroughs/. It downloads mise, Node, pnpm packages, Claude
# Code and gh, so it needs the network and a few minutes.
#
# Prints a record (commit, timings, result) and writes it to walk.json in the
# throwaway folder; --keep leaves that folder for a look afterwards.
set -euo pipefail

main() {
  local target="HEAD" keep=0 arg
  for arg in "$@"; do
    case "$arg" in
      --keep) keep=1 ;;
      -h|--help) sed -n '2,21p' "$0"; exit 0 ;;
      *) target="$arg" ;;
    esac
  done
  local repo sha
  repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
  sha="$(git -C "$repo" rev-parse --verify "$target^{commit}")" || { echo "Not a commit: $target" >&2; exit 2; }

  W="$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/arcadia-walk.XXXXXX")"
  H="$W/home"; PORT="${WALK_PORT:-3931}"
  mkdir -p "$H/Projects/hello-beta" "$W/tmp" "$W/shim"
  [ "$keep" = 1 ] || trap 'stop_app; rm -rf "$W"' EXIT
  [ "$keep" = 0 ] || trap 'stop_app' EXIT

  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then echo "Port $PORT is busy; set WALK_PORT." >&2; exit 2; fi

  # The release channel, as the installer will clone it.
  git clone --quiet --bare "$repo" "$W/origin.git"
  git -C "$W/origin.git" branch -f beta "$sha"
  git -C "$W/origin.git" show "$sha:install.sh" >"$W/install.sh"

  # The throwaway test repository a tester registers.
  (cd "$H/Projects/hello-beta" && git init --quiet -b main && echo "# hello-beta" >README.md && git add README.md \
    && git -c user.name=Tester -c user.email=tester@example.invalid commit --quiet -m "First commit")

  # macOS mktemp ignores TMPDIR and writes under /var/folders, which sandboxes
  # often refuse; this puts it under the throwaway TMPDIR instead.
  cat >"$W/shim/mktemp" <<'EOF'
#!/bin/bash
for a in "$@"; do case "$a" in -*) ;; *) exec /usr/bin/mktemp "$@" ;; esac; done
exec /usr/bin/mktemp "$@" "${TMPDIR:-/tmp}/tmp.XXXXXXXXXX"
EOF
  chmod +x "$W/shim/mktemp"

  local t0 t1 t2 t3 rc=0 app="no" step="" verdict
  t0=$(date +%s)
  clean_env ARCADIA_YES=1 ARCADIA_NO_SERVICE=1 ARCADIA_NOTIFY=none ARCADIA_PORT="$PORT" \
    ARCADIA_GIT_URL="$W/origin.git" ARCADIA_BRANCH=beta ARCADIA_PROJECTS="$H/Projects/hello-beta" \
    /bin/bash -c 'curl -fsSL "file://$0" | bash' "$W/install.sh" >"$W/install.log" 2>&1 || rc=$?
  t1=$(date +%s)
  echo "install.sh exited $rc in $((t1 - t0))s (log: $W/install.log)"

  if [ "$rc" = 0 ]; then
    (cd "$H" && clean_env "$H/.local/bin/arcadia-app" serve >"$W/serve.log" 2>&1) &
    APP_PID=$!
    local i
    for i in $(seq 1 90); do
      if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then app="yes"; break; fi
      sleep 2
    done
    t2=$(date +%s)
    echo "App answered on http://127.0.0.1:$PORT/: $app ($((t2 - t1))s)"
    # The seeded board's first step code, e.g. "HELLO-BETA-1".
    step="$(sed -n 's/^ *"code": "\([^"]*\)".*/\1/p' "$H/Arcadia/workspace/loop/board.json" 2>/dev/null | head -1)"
    echo "First Focus Board step: ${step:-none}"
    stop_app
  fi
  t3=$(date +%s)

  verdict="fail"
  [ "$rc" = 0 ] && [ "$app" = yes ] && [ -n "$step" ] && verdict="pass"
  printf '{"commit":"%s","walkedAt":"%s","installSeconds":%s,"appAnswered":%s,"firstStep":"%s","totalSeconds":%s,"verdict":"%s"}\n' \
    "$sha" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$((t1 - t0))" "$([ "$app" = yes ] && echo true || echo false)" "$step" "$((t3 - t0))" "$verdict" | tee "$W/walk.json"
  [ "$keep" = 0 ] || echo "Kept: $W"
  [ "$verdict" = pass ]
}

# A fresh login's environment: the throwaway HOME, a bare PATH (plus the
# installer's own bin, which a new Terminal window gets from .zprofile), and
# any proxy the host needs to reach the network.
clean_env() {
  local pass=() v
  for v in HTTP_PROXY HTTPS_PROXY http_proxy https_proxy ALL_PROXY NO_PROXY no_proxy GIT_CONFIG_PARAMETERS; do
    [ -z "${!v:-}" ] || pass+=("$v=${!v}")
  done
  env -i ${pass[@]+"${pass[@]}"} HOME="$H" USER="${USER:-tester}" LOGNAME="${USER:-tester}" SHELL=/bin/zsh TERM=dumb LANG=en_US.UTF-8 \
    TMPDIR="$W/tmp" PATH="$H/.local/bin:$W/shim:/usr/bin:/bin:/usr/sbin:/sbin" "$@"
}

# Stops the app and everything it started (arcadia-app -> mise -> pnpm -> node).
stop_app() {
  [ -n "${APP_PID:-}" ] || return 0
  kill_tree "$APP_PID"
  APP_PID=""
}
kill_tree() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null || true); do kill_tree "$child"; done
  kill "$1" 2>/dev/null || true
}

main "$@"
