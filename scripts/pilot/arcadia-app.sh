#!/usr/bin/env bash
# arcadia-app: run and look after the operator app installed by install.sh.
#
#   arcadia-app serve     what the background service runs: update, then serve,
#                         and again whenever the app asks for a newer version
#   arcadia-app restart   restart the service (it updates itself on the way up)
#   arcadia-app status    is it running, and where
#   arcadia-app logs      follow its log
#   arcadia-app stop | start
#   arcadia-app update    update now without restarting
#   arcadia-app install-dev [--env-from <pid>]
#                         run this checkout as a login service that follows
#                         main (a developer's own checkout, not a pilot's)
#
# Settings live in ~/.config/arcadia/app.env (switches, port, phone host name).
# Updates follow the release channel, ARCADIA_CHANNEL in app.env (default
# beta: the branch pmark promotes tested versions to, never main directly).
# They only fast-forward a clean checkout of that branch; anything else is
# left alone and said in the log. ARCADIA_AUTO_UPDATE=0 turns them off.
#
# ARCADIA_APP_MODE=dev (set by install-dev) is a developer's checkout instead:
# no channel, and the app follows main itself (ARCADIA_APP_SELF_RESTART=1:
# the PR flow pulls merged main, the app rebuilds and restarts when idle).
# Either way the login service (launchd KeepAlive, systemd Restart=always)
# keeps it running across crashes, logouts and reboots (operator, 2026-12-18).
set -euo pipefail

main() {
  local self_dir repo
  self_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
  repo="${ARCADIA_REPO:-$(cd "$self_dir/../.." && pwd -P)}"
  local config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/arcadia"
  local env_file="${ARCADIA_APP_ENV:-$config_dir/app.env}"
  local label="dev.arcadia.app"
  local log_file
  if [ "$(uname -s)" = Darwin ]; then log_file="$HOME/Library/Logs/arcadia-app.log"; else log_file="${XDG_STATE_HOME:-$HOME/.local/state}/arcadia/app.log"; fi

  case "${1:-status}" in
    serve) serve ;;
    update) update manual ;;
    install-dev) shift; install_dev "$@" ;;
    restart) service restart ;;
    stop) service stop ;;
    start) service start ;;
    status) status ;;
    logs) tail -n 100 -f "$log_file" ;;
    *) echo "Usage: arcadia-app serve|update|restart|stop|start|status|logs|install-dev" >&2; exit 2 ;;
  esac
}

say() { printf '[arcadia-app %s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }

load_env() {
  if [ -f "$env_file" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$env_file"
    set +a
  fi
}

# Fast-forwards a clean checkout of the channel's branch, then installs and rebuilds what
# changed. On a failed install or build it returns to the commit it started
# from, so the service keeps running the last version that worked.
# ARCADIA_AUTO_UPDATE=0 stops only the update on start; 'arcadia-app update' still works.
update() {
  local mode="${1:-auto}"
  load_env
  cd "$repo"
  if [ "${ARCADIA_APP_MODE:-}" = dev ]; then
    [ "$mode" = auto ] || say "This is a dev checkout: the app pulls merged main and restarts itself; nothing to update here."
    ensure_built
    return 0
  fi
  if [ "$mode" = auto ] && [ "${ARCADIA_AUTO_UPDATE:-1}" = 0 ]; then say "Updates on start are off (ARCADIA_AUTO_UPDATE=0)."; return 0; fi
  local branch channel="${ARCADIA_CHANNEL:-beta}"
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")"
  if [ "$branch" != "$channel" ]; then say "Not updating: the checkout is on '$branch', not the '$channel' channel."; return 0; fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then say "Not updating: the checkout has local changes."; return 0; fi
  if ! git fetch --quiet origin "$channel"; then say "Not updating: couldn't reach GitHub."; return 0; fi
  local before after
  before="$(git rev-parse HEAD)"
  after="$(git rev-parse FETCH_HEAD)"
  if [ "$before" = "$after" ]; then say "Up to date at ${before:0:7}."; ensure_built; return 0; fi
  local bad_file="${XDG_STATE_HOME:-$HOME/.local/state}/arcadia/bad-update"
  # Tried again after a day: the failure may have been the network, not the version.
  if [ "$(cat "$bad_file" 2>/dev/null || true)" = "$after" ] && [ -n "$(find "$bad_file" -mmin -1440 2>/dev/null)" ]; then say "Not updating: ${after:0:7} failed to build before; waiting for a newer $channel."; ensure_built; return 0; fi
  if ! git merge --ff-only --quiet FETCH_HEAD; then say "Not updating: $channel can't fast-forward to origin/$channel."; return 0; fi
  say "Updated ${before:0:7} -> ${after:0:7}."
  # Keep the last good build: a failed build can leave no dist at all.
  local dist="$repo/apps/web/dist" saved="$repo/apps/web/.dist-last-good"
  rm -rf "$saved"
  [ ! -d "$dist" ] || cp -R "$dist" "$saved"
  if ! build_all "$before"; then
    say "The new version didn't build; going back to ${before:0:7}."
    mkdir -p "$(dirname "$bad_file")" && printf '%s\n' "$after" >"$bad_file"
    git reset --quiet --keep "$before" || true
    if ! build_all ""; then
      say "Rebuilding ${before:0:7} failed too; serving its last good build."
      if [ -d "$saved" ]; then rm -rf "$dist" && mv "$saved" "$dist"; fi
    fi
  fi
  rm -rf "$saved"
}

# Installs dependencies (when the lockfile changed since $1, or always without $1) and builds the web app.
build_all() {
  local since="$1"
  if [ -z "$since" ] || ! git diff --quiet "$since" HEAD -- pnpm-lock.yaml package.json apps/web/package.json mise.toml mise.lock; then
    mise install --quiet >/dev/null && mise exec -- pnpm install --frozen-lockfile || return 1
  fi
  mise exec -- pnpm --filter arcadia-web build >/dev/null || return 1
}

ensure_built() {
  [ -f "$repo/apps/web/dist/index.html" ] || build_all "" || say "The web app isn't built and the build failed."
}

# The exit code the app uses to ask for an update (apps/web/server/selfRestart.ts RESTART_EXIT_CODE).
APP_UPDATE_EXIT=75
# The exit code of a start refused because an app already runs for this loop state (src/loop/serveLock.ts).
APP_BUSY_EXIT=73

# Serves until the app stops. While updates are on, the app watches its channel
# and exits with APP_UPDATE_EXIT once a newer version is out and nothing is
# running. This process stays, so the workers it started live on; it updates,
# then hands over to the new version of this script, which starts the app.
#
# An app already running for the same loop state (one started by hand, say)
# makes the start exit APP_BUSY_EXIT. Then this waits quietly and tries again,
# so the service takes over once that app stops, without a log line every try.
serve() {
  local child="" code=0 started stopping=0
  update || say "Update step failed; serving the current version."
  trap 'stopping=1; kill -TERM "$child" 2>/dev/null || true' TERM INT
  ARCADIA_APP_WAITING=0
  while :; do
    code=0
    started="$(date +%s)"
    ( serve_once ) &
    child=$!
    wait "$child" || code=$?
    # A signal ends the wait early: wait again for the app itself to stop.
    while kill -0 "$child" 2>/dev/null; do code=0; wait "$child" || code=$?; done
    [ "$stopping" = 0 ] || break
    [ "$code" = "$APP_BUSY_EXIT" ] || break
    [ "$ARCADIA_APP_WAITING" = 1 ] || say "Another Arcadia app already runs for this workspace. Waiting; this service takes over when it stops."
    ARCADIA_APP_WAITING=1
    sleep "${ARCADIA_APP_BUSY_WAIT:-30}" &
    child=$!
    wait "$child" || true
    [ "$stopping" = 0 ] || { code=0; break; }
  done
  trap - TERM INT
  [ "$code" = "$APP_UPDATE_EXIT" ] || return "$code"
  # Never spin: an update that didn't take would otherwise restart the app at once, over and over.
  [ $(($(date +%s) - started)) -ge "${ARCADIA_APP_MIN_RUN:-60}" ] || sleep "${ARCADIA_APP_MIN_RUN:-60}"
  update || say "Update step failed; serving the current version."
  exec /bin/bash "$repo/scripts/pilot/arcadia-app.sh" serve
}

serve_once() {
  trap - TERM INT
  load_env
  cd "$repo"
  # app.env can turn the app off with ARCADIA_OPERATOR_APP=0; 'loop serve' then refuses.
  export ARCADIA_OPERATOR_APP="${ARCADIA_OPERATOR_APP:-1}"
  local args=(loop serve --port "${ARCADIA_PORT:-3031}")
  local host
  for host in ${ARCADIA_ALLOW_HOSTS:-}; do args+=(--allow-host "$host"); done
  if [ "${ARCADIA_APP_MODE:-}" = dev ]; then
    # A dev checkout follows main through the app's own pull and restart (ARCADIA_AUTO_UPDATE=0: stays put).
    if [ "${ARCADIA_AUTO_UPDATE:-1}" != 0 ]; then export ARCADIA_APP_SELF_RESTART=1; else unset ARCADIA_APP_SELF_RESTART; fi
    unset ARCADIA_APP_CHANNEL ARCADIA_APP_BAD_UPDATE
  elif [ "${ARCADIA_AUTO_UPDATE:-1}" != 0 ]; then
    # One way to update at a time: the app's other one knows nothing of the channel or of going back.
    unset ARCADIA_APP_SELF_RESTART
    export ARCADIA_APP_CHANNEL="${ARCADIA_CHANNEL:-beta}"
    export ARCADIA_APP_BAD_UPDATE="${XDG_STATE_HOME:-$HOME/.local/state}/arcadia/bad-update"
  fi
  if [ "${ARCADIA_APP_WAITING:-0}" = 1 ]; then
    # Still waiting for the other app to stop: say nothing new each try. A start that gets in says so itself.
    export ARCADIA_SERVE_QUIET_BUSY=1
  else
    say "Starting: arcadia ${args[*]}"
  fi
  if command -v mise >/dev/null 2>&1; then exec mise exec -- pnpm --silent arcadia "${args[@]}"; fi
  exec pnpm --silent arcadia "${args[@]}"
}

service() {
  local action="$1"
  if [ "$(uname -s)" = Darwin ]; then
    local plist="$HOME/Library/LaunchAgents/$label.plist" domain="gui/$(id -u)"
    case "$action" in
      restart) launchctl kickstart -k "$domain/$label" ;;
      stop) launchctl bootout "$domain/$label" 2>/dev/null || true ;;
      start) launchctl bootstrap "$domain" "$plist" 2>/dev/null || launchctl kickstart "$domain/$label" ;;
    esac
  elif command -v systemctl >/dev/null 2>&1; then
    systemctl --user "$action" arcadia-app.service
  else
    echo "No service manager here; run 'arcadia-app serve' in a terminal instead." >&2
    return 1
  fi
  [ "$action" = stop ] || say "Done. 'arcadia-app logs' shows it starting."
}

# Makes this checkout a login service that follows main: a developer's own
# checkout, started by hand until now (operator, 2026-12-18). Reuses
# install.sh's service, so a pilot's Mac and a developer's run the same one.
# Without app.env it writes one from the ARCADIA_* settings of --env-from's
# process (the app started by hand, so the service runs with the same
# switches), else from this shell. The app started by hand keeps running; the
# service waits and takes over once it stops.
install_dev() {
  local from=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --env-from) from="${2:-}"; shift 2 ;;
      *) echo "Usage: arcadia-app install-dev [--env-from <pid>]" >&2; return 2 ;;
    esac
  done
  local installer="$repo/install.sh"
  [ -f "$installer" ] || { echo "No install.sh in $repo." >&2; return 1; }
  if [ -f "$env_file" ]; then
    say "Keeping the settings already in $env_file${from:+ (--env-from $from not used; move that file aside to take the settings from process $from)}."
  else
    mkdir -p "$(dirname "$env_file")"
    ( umask 077; dev_env "$from" >"$env_file" )
    say "Wrote $env_file from $(if [ -n "$from" ]; then echo "process $from"; else echo "this shell"; fi)'s Arcadia settings."
  fi
  grep -q '^ARCADIA_APP_MODE=' "$env_file" || printf 'ARCADIA_APP_MODE=dev\n' >>"$env_file"
  chmod 600 "$env_file"
  (
    # install.sh's functions, with this checkout and settings in place of a pilot's.
    ARCADIA_INSTALL_LIB=1 . "$installer"
    REPO="$repo"; APP_ENV="$env_file"; OS="$(uname -s)"; BIN="$HOME/.local/bin"; EXISTING_WORKSPACE=0; YES=1
    PORT="$({ grep -s '^ARCADIA_PORT=' "$env_file" || true; } | tail -1 | cut -d= -f2-)"; PORT="${PORT:-3031}"
    write_file "$BIN/arcadia-app" "#!/bin/sh
# Installed by Arcadia's install.sh.
export ARCADIA_REPO=\"$repo\"
export PATH=\"$BIN:\$PATH\"
exec bash \"$repo/scripts/pilot/arcadia-app.sh\" \"\$@\"
"
    # The app started by hand answers on the port: skip only the first look (the "something else
    # answers" refusal), so the service still goes in and waits for it; the readiness wait looks for real.
    local first_look=1
    port_busy() {
      if [ "$first_look" = 1 ]; then first_look=0; return 1; fi
      curl -sS -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" 2>/dev/null
    }
    install_service
  )
}

# The ARCADIA_* settings (and port and phone host names) of process $1, or of this shell.
dev_env() {
  local pid="$1" envs args
  if [ -n "$pid" ]; then
    if [ -r "/proc/$pid/environ" ]; then envs="$(tr '\0' '\n' <"/proc/$pid/environ")"; args="$(tr '\0' ' ' <"/proc/$pid/cmdline")"
    else envs="$(ps -E -ww -o command= -p "$pid" | tr ' ' '\n')"; args="$(ps -ww -o command= -p "$pid")"; fi
  else
    envs="$(env)"; args=""
  fi
  printf '# Arcadia app settings for this dev checkout (arcadia-app install-dev).\n'
  printf '%s\n' "$envs" | { grep -E '^ARCADIA_[A-Z0-9_]+=' || true; } \
    | { grep -vE '^ARCADIA_(SERVE_SUPERVISED|SERVE_SUPERVISOR_PID|LOOP_RUN_SUPERVISED|APP_ENV|REPO|APP_CHANNEL|APP_BAD_UPDATE|APP_WAITING|SERVE_QUIET_BUSY|NO_SERVICE|INSTALL_LIB|APP_BUSY_WAIT)=' || true; } \
    | sort -u | sed -E "s/'/'\\\\''/g; s/^([A-Z0-9_]+)=(.*)$/\\1='\\2'/"
  local port hosts
  port="$(printf '%s\n' "$args" | sed -nE 's/.*--port[ =]([0-9]+).*/\1/p')"
  hosts="$(printf '%s\n' "$args" | { grep -oE -- '--allow-host[ =][^ ]+' || true; } | sed -E 's/--allow-host[ =]//' | tr '\n' ' ' | sed 's/ $//')"
  if [ -n "$port" ] && ! printf '%s\n' "$envs" | grep -q '^ARCADIA_PORT='; then printf 'ARCADIA_PORT=%s\n' "$port"; fi
  if [ -n "$hosts" ] && ! printf '%s\n' "$envs" | grep -q '^ARCADIA_ALLOW_HOSTS='; then printf 'ARCADIA_ALLOW_HOSTS="%s"\n' "$hosts"; fi
}

status() {
  load_env
  local port="${ARCADIA_PORT:-3031}"
  if curl -sS -o /dev/null --max-time 3 "http://127.0.0.1:$port/" 2>/dev/null; then
    echo "Arcadia is running: http://127.0.0.1:$port/"
    local host
    for host in ${ARCADIA_ALLOW_HOSTS:-}; do echo "On your phone: https://$host:$port/"; done
  else
    echo "Arcadia isn't answering on port $port. 'arcadia-app logs' shows why; 'arcadia-app restart' restarts it."
    return 1
  fi
}

# One line, so bash reads nothing more from this file: an update may have replaced it meanwhile.
main "$@"; exit $?
