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
#
# Settings live in ~/.config/arcadia/app.env (switches, port, phone host name).
# Updates follow the release channel, ARCADIA_CHANNEL in app.env (default
# beta: the branch pmark promotes tested versions to, never main directly).
# They only fast-forward a clean checkout of that branch; anything else is
# left alone and said in the log. ARCADIA_AUTO_UPDATE=0 turns them off.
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
    restart) service restart ;;
    stop) service stop ;;
    start) service start ;;
    status) status ;;
    logs) tail -n 100 -f "$log_file" ;;
    *) echo "Usage: arcadia-app serve|update|restart|stop|start|status|logs" >&2; exit 2 ;;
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

# Serves until the app stops. While updates are on, the app watches its channel
# and exits with APP_UPDATE_EXIT once a newer version is out and nothing is
# running. This process stays, so the workers it started live on; it updates,
# then hands over to the new version of this script, which starts the app.
serve() {
  local child code=0 started
  update || say "Update step failed; serving the current version."
  started="$(date +%s)"
  ( serve_once ) &
  child=$!
  trap 'kill -TERM "$child" 2>/dev/null || true' TERM INT
  wait "$child" || code=$?
  # A signal ends the wait early: wait again for the app itself to stop.
  while kill -0 "$child" 2>/dev/null; do code=0; wait "$child" || code=$?; done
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
  if [ "${ARCADIA_AUTO_UPDATE:-1}" != 0 ]; then
    # One way to update at a time: the app's other one knows nothing of the channel or of going back.
    unset ARCADIA_APP_SELF_RESTART
    export ARCADIA_APP_CHANNEL="${ARCADIA_CHANNEL:-beta}"
    export ARCADIA_APP_BAD_UPDATE="${XDG_STATE_HOME:-$HOME/.local/state}/arcadia/bad-update"
  fi
  say "Starting: arcadia ${args[*]}"
  exec mise exec -- pnpm --silent arcadia "${args[@]}"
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
