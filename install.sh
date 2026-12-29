#!/usr/bin/env bash
# Arcadia installer for pilot testers. One line:
#
#   curl -fsSL https://raw.githubusercontent.com/pmark/arcadia/beta/install.sh | bash
#
# What it does, asking before anything that signs in or changes your login:
#   1. Installs what is missing: mise (pins Node), Arcadia, its dependencies,
#      Claude Code and the GitHub CLI. Nothing needs sudo; everything goes in
#      your home folder.
#   2. Signs you in to Claude and GitHub (each opens your browser once).
#   3. Creates your Arcadia workspace and registers your projects' folders.
#   4. Sets up notifications to your phone (ntfy by default; Pushover or
#      Discord are options; or none).
#   5. Optional: phone access to the app over Tailscale.
#   6. Runs the app in the background at login. It updates itself from the
#      beta branch (which pmark promotes to by hand, never straight from main)
#      each time it restarts.
#
# Safe to run again: it skips what is done and offers what is missing.
#
# Settings (environment variables, all optional):
#   ARCADIA_HOME      where Arcadia lives (default ~/Arcadia)
#   ARCADIA_YES=1     don't ask; take the defaults (projects from ARCADIA_PROJECTS)
#   ARCADIA_PROJECTS  comma-separated project folders to register
#   ARCADIA_NOTIFY    ntfy | pushover | none (default: ask; ntfy with ARCADIA_YES)
#   ARCADIA_PRACTICE_REPO=1|0  make (1) or never offer (0) a private practice
#                     repository when no project is registered (default: ask)
#   ARCADIA_TAILSCALE=1    phone access over Tailscale in an unattended install
#                     (default: ask; off with ARCADIA_YES)
#   ARCADIA_SKIP_SIGNIN=1  don't sign in to Claude or GitHub
#   ARCADIA_NO_SERVICE=1   don't install the background service
#   ARCADIA_GIT_URL, ARCADIA_BRANCH   where to clone from (default pmark/arcadia, beta)
#
# Everything is wrapped in main() so a partly downloaded script never runs.
set -euo pipefail

main() {
  ARCADIA_HOME="${ARCADIA_HOME:-$HOME/Arcadia}"
  REPO="$ARCADIA_HOME/arcadia"
  WORKSPACE="$ARCADIA_HOME/workspace"
  GIT_URL="${ARCADIA_GIT_URL:-https://github.com/pmark/arcadia.git}"
  BRANCH="${ARCADIA_BRANCH:-beta}"
  BIN="$HOME/.local/bin"
  CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/arcadia"
  APP_ENV="$CONFIG_DIR/app.env"
  PORT="${ARCADIA_PORT:-$({ grep -s '^ARCADIA_PORT=' "$APP_ENV" || true; } | tail -1 | cut -d= -f2-)}"
  PORT="${PORT:-3031}"
  OS="$(uname -s)"
  YES="${ARCADIA_YES:-0}"
  EXISTING_WORKSPACE=0
  APP_URL=""

  title "Arcadia installer"
  preflight
  step "1/6 Tools and Arcadia"
  ensure_mise
  ensure_checkout
  install_dependencies
  install_commands
  ensure_claude
  ensure_gh
  step "2/6 Sign in"
  sign_in
  step "3/6 Workspace and projects"
  ensure_workspace
  register_projects
  step "4/6 Phone access"
  setup_tailscale
  step "5/6 Notifications"
  setup_notifications
  step "6/6 Background service"
  write_app_env
  install_service
  finish
}

# ---------- output and questions ----------

if [ -t 1 ]; then BOLD=$'\033[1m'; DIM=$'\033[2m'; GREEN=$'\033[32m'; AMBER=$'\033[33m'; RED=$'\033[31m'; OFF=$'\033[0m'; else BOLD=""; DIM=""; GREEN=""; AMBER=""; RED=""; OFF=""; fi
title() { printf '\n%s%s%s\n' "$BOLD" "$1" "$OFF"; }
step() { printf '\n%s== %s ==%s\n' "$BOLD" "$1" "$OFF"; }
ok() { printf '  %s✓%s %s\n' "$GREEN" "$OFF" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$OFF"; }
warn() { printf '  %s!%s %s\n' "$AMBER" "$OFF" "$1"; }
die() { printf '\n%sStopped:%s %s\n' "$RED" "$OFF" "$1" >&2; exit 1; }

# Questions read the terminal, since stdin is this script when piped from curl.
ask() { # ask "Question" default -> REPLY
  local question="$1" default="${2:-}"
  if ! interactive; then REPLY="$default"; return; fi
  printf '  %s%s%s%s ' "$BOLD" "$question" "$OFF" "${default:+ [$default]}" >/dev/tty
  IFS= read -r REPLY </dev/tty || REPLY=""
  [ -n "$REPLY" ] || REPLY="$default"
}
confirm() { # confirm "Question" Y|N
  ask "$1 (y/n)" "${2:-Y}"
  case "$REPLY" in [Yy]*) return 0 ;; *) return 1 ;; esac
}
# A terminal we can really open (CI, ssh with a command and containers have none).
interactive() { [ "$YES" != 1 ] && { : </dev/tty; } 2>/dev/null; }

# ---------- 0. preflight ----------

preflight() {
  [ "$(id -u)" != 0 ] || die "Run this as yourself, not root or sudo."
  case "$OS" in
    Darwin)
      [ "$(uname -m)" = arm64 ] || warn "This Mac isn't Apple silicon. Arcadia's pinned tools are only checked on Apple silicon; it may not install."
      if ! xcode-select -p >/dev/null 2>&1; then
        warn "Apple's command line tools (git) are missing. A window will ask to install them."
        xcode-select --install >/dev/null 2>&1 || true
        die "Finish that install, then run this installer again."
      fi ;;
    Linux) note "Linux: fine for trying it out; the guide is written for a Mac." ;;
    *) die "Arcadia runs on macOS (or Linux). This is $OS." ;;
  esac
  command -v git >/dev/null || die "git is missing."
  command -v curl >/dev/null || die "curl is missing."
  mkdir -p "$BIN" "$ARCADIA_HOME" "$CONFIG_DIR"
  case ":$PATH:" in *":$BIN:"*) ;; *) export PATH="$BIN:$PATH" ;; esac
  ok "Installing into $ARCADIA_HOME"
}

# ---------- 1. tools ----------

ensure_mise() {
  if command -v mise >/dev/null 2>&1; then ok "mise $(mise --version 2>/dev/null | awk '{print $1}')"; return; fi
  if [ -x "$BIN/mise" ]; then ok "mise (in $BIN)"; return; fi
  note "Installing mise (it pins Node and pnpm for Arcadia)..."
  if ! curl -fsSL https://mise.run 2>/dev/null | MISE_INSTALL_PATH="$BIN/mise" sh >/dev/null 2>&1; then
    note "mise.run didn't answer; fetching mise from its GitHub release instead."
    install_mise_from_github || true
  fi
  [ -x "$BIN/mise" ] || die "mise didn't install. See https://mise.jdx.dev/getting-started.html, then run this again."
  ok "mise installed"
}

install_mise_from_github() {
  local os arch tag asset tmp
  case "$OS" in Darwin) os=macos ;; *) os=linux ;; esac
  case "$(uname -m)" in arm64|aarch64) arch=arm64 ;; *) arch=x64 ;; esac
  tmp="$(mktemp -d)"
  # The latest release's checksum file names its binaries, and so its tag.
  curl -fsSL -o "$tmp/SHASUMS256.txt" https://github.com/jdx/mise/releases/latest/download/SHASUMS256.txt || return 1
  asset="$(awk '{sub(/^\.\//, "", $2); print $2}' "$tmp/SHASUMS256.txt" | grep -E "^mise-v[0-9][0-9.]*-$os-$arch\$" | head -1)"
  [ -n "$asset" ] || return 1
  tag="${asset#mise-}"; tag="${tag%-$os-$arch}"
  curl -fsSL -o "$tmp/$asset" "https://github.com/jdx/mise/releases/download/$tag/$asset" || return 1
  local want got
  want="$(awk -v f="$asset" '$2 == f || $2 == "./"f {print $1}' "$tmp/SHASUMS256.txt" | head -1)"
  got="$(sha256 "$tmp/$asset")"
  [ -n "$want" ] && [ "$want" = "$got" ] || die "mise's download didn't match its published checksum."
  install -m 0755 "$tmp/$asset" "$BIN/mise"
  rm -rf "$tmp"
}

sha256() { if command -v shasum >/dev/null; then shasum -a 256 "$1" | awk '{print $1}'; else sha256sum "$1" | awk '{print $1}'; fi; }
mise_bin() { command -v mise 2>/dev/null || echo "$BIN/mise"; }
m() { "$(mise_bin)" "$@"; }

ensure_checkout() {
  if [ -d "$REPO/.git" ]; then
    local branch
    branch="$(git -C "$REPO" rev-parse --abbrev-ref HEAD)"
    if [ "$branch" = "$BRANCH" ] && [ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]; then
      git -C "$REPO" pull --ff-only --quiet origin "$BRANCH" && ok "Arcadia updated ($(git -C "$REPO" rev-parse --short HEAD))" || warn "Couldn't update Arcadia; using what is there."
    else
      warn "Arcadia's checkout is on '$branch' or has changes; leaving it as it is."
    fi
  else
    note "Downloading Arcadia..."
    git clone --quiet --branch "$BRANCH" "$GIT_URL" "$REPO" || die "Couldn't download Arcadia's '$BRANCH' branch from $GIT_URL."
    ok "Arcadia downloaded to $REPO"
  fi
}

install_dependencies() {
  cd "$REPO"
  m trust --quiet "$REPO/mise.toml" >/dev/null 2>&1 || m trust "$REPO" >/dev/null 2>&1 || true
  note "Installing Node, pnpm and Arcadia's packages (a few minutes the first time)..."
  m install --quiet >/dev/null 2>&1 || m install || die "mise couldn't install Arcadia's tools."
  m exec -- corepack enable >/dev/null 2>&1 || true
  m exec -- pnpm install --frozen-lockfile --reporter=silent >/dev/null 2>&1 || m exec -- pnpm install --frozen-lockfile || die "pnpm install failed (see above)."
  ok "Packages installed"
  m exec -- pnpm --filter arcadia-web build >/dev/null 2>&1 || m exec -- pnpm --filter arcadia-web build || die "The web app didn't build (see above)."
  ok "Web app built"
}

# The `arcadia` and `arcadia-app` commands, plus PATH for new terminals.
install_commands() {
  write_file "$BIN/arcadia" "#!/bin/sh
# Installed by Arcadia's install.sh.
export ARCADIA_REPO=\"\${ARCADIA_REPO:-$REPO}\"
export PATH=\"$BIN:\$PATH\"
exec \"$REPO/scripts/arcadia\" \"\$@\"
"
  write_file "$BIN/arcadia-app" "#!/bin/sh
# Installed by Arcadia's install.sh.
export ARCADIA_REPO=\"$REPO\"
export PATH=\"$BIN:\$PATH\"
exec bash \"$REPO/scripts/pilot/arcadia-app.sh\" \"\$@\"
"
  local profile line='export PATH="$HOME/.local/bin:$PATH"  # added by Arcadia'
  if [ "$OS" = Darwin ]; then profile="$HOME/.zprofile"; else profile="$HOME/.profile"; fi
  if ! grep -qs 'added by Arcadia' "$profile"; then printf '\n%s\n' "$line" >>"$profile"; note "Added ~/.local/bin to your PATH in $profile"; fi
  ok "Commands: arcadia, arcadia-app"
}

# Writes one of the installer's own small scripts. Never writes through a
# symlink or over a file the installer didn't write (an operator's own
# ~/.local/bin/arcadia may link into their checkout).
write_file() {
  local target="$1" tmp
  if [ -L "$target" ] || { [ -e "$target" ] && ! grep -qs "Installed by Arcadia's install.sh" "$target"; }; then
    warn "Left $target alone: it isn't the installer's. Remove it and run this again to replace it."
    return 0
  fi
  mkdir -p "$(dirname "$target")"
  tmp="$(mktemp "$target.XXXXXX")"
  printf '%s' "$2" >"$tmp"
  chmod 0755 "$tmp"
  mv -f "$tmp" "$target"
}

arcadia() { (cd "$REPO" && ARCADIA_REPO="$REPO" m exec -- pnpm --silent arcadia "$@"); }

ensure_claude() {
  if command -v claude >/dev/null 2>&1; then ok "Claude Code $(claude --version 2>/dev/null | awk '{print $1}')"; return; fi
  note "Installing Claude Code..."
  curl -fsSL https://claude.ai/install.sh | bash >/dev/null 2>&1 || warn "Claude Code's installer failed. Install it from https://claude.com/claude-code and run this again."
  hash -r
  command -v claude >/dev/null 2>&1 && ok "Claude Code installed" || warn "Claude Code isn't on PATH yet."
}

ensure_gh() {
  if command -v gh >/dev/null 2>&1; then ok "GitHub CLI $(gh --version 2>/dev/null | awk 'NR==1{print $3}')"; return; fi
  note "Installing the GitHub CLI..."
  if command -v brew >/dev/null 2>&1 && brew install gh >/dev/null 2>&1; then ok "GitHub CLI installed (Homebrew)"; return; fi
  m install --quiet gh@latest >/dev/null 2>&1 || m install gh@latest || { warn "Couldn't install the GitHub CLI. Install it from https://cli.github.com and run this again."; return; }
  write_file "$BIN/gh" "#!/bin/sh
# Installed by Arcadia's install.sh.
exec \"$(mise_bin)\" exec gh@latest -- gh \"\$@\"
"
  ok "GitHub CLI installed"
}

# ---------- 2. sign in ----------

sign_in() {
  if [ "${ARCADIA_SKIP_SIGNIN:-0}" = 1 ]; then note "Skipping sign-in (ARCADIA_SKIP_SIGNIN=1)."; return; fi
  if command -v claude >/dev/null 2>&1; then
    if claude auth status >/dev/null 2>&1; then ok "Signed in to Claude"
    elif interactive && confirm "Sign in to Claude now? Your browser opens." Y; then
      claude auth login </dev/tty || { warn "That didn't finish. Run 'claude' and type /login, then run this again."; }
      if claude auth status >/dev/null 2>&1; then ok "Signed in to Claude"; fi
    else warn "Not signed in to Claude: workers and the coordinator can't run until you are. Run 'claude' and type /login."; fi
  fi
  if command -v gh >/dev/null 2>&1; then
    if gh auth status >/dev/null 2>&1; then ok "Signed in to GitHub"
    elif interactive && confirm "Sign in to GitHub now? Your browser opens." Y; then
      gh auth login --web --git-protocol https --hostname github.com </dev/tty || warn "GitHub sign-in didn't finish. Run 'gh auth login' later."
    else warn "Not signed in to GitHub: pull requests won't be tracked. Run 'gh auth login'."; fi
    if gh auth status >/dev/null 2>&1; then gh auth setup-git >/dev/null 2>&1 || true; ok "git uses your GitHub sign-in"; fi
  fi
  return 0
}

# ---------- 3. workspace and projects ----------

ensure_workspace() {
  local json current
  json="$(arcadia config get defaultWorkspace --json 2>/dev/null)" || die "Couldn't read Arcadia's user config (arcadia config get defaultWorkspace)."
  current="$(printf '%s' "$json" | node_json 'd.data && d.data.defaultWorkspace || ""')" || die "Couldn't read Arcadia's user config."
  if [ -n "$current" ]; then
    [ -d "$current" ] || die "Your default workspace $current is missing (an unmounted drive?). The installer won't replace it; fix that and run this again."
    ok "Workspace: $current (already set up)"; WORKSPACE="$current"; EXISTING_WORKSPACE=1; return
  fi
  if [ ! -f "$WORKSPACE/config/arcadia.json" ]; then
    arcadia init "$WORKSPACE" >/dev/null || die "Couldn't create the workspace at $WORKSPACE."
  fi
  arcadia config set defaultWorkspace "$WORKSPACE" >/dev/null || die "Couldn't make $WORKSPACE the default workspace."
  ok "Workspace: $WORKSPACE"
}

# Evaluates a JS expression over JSON on stdin (as d), with Arcadia's pinned Node.
node_json() { (cd "$REPO" && m exec -- node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const d=JSON.parse(s);const v=($1);process.stdout.write(v==null?'':String(v))})" 2>/dev/null); }

register_projects() {
  local registered folders=() folder
  # slug=folder per line, from the loop's project files.
  registered="$(cd "$REPO" && m exec -- node -e "const fs=require('fs'),path=require('path');const dir=process.argv[1];let out=[];try{out=fs.readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>{const p=JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));return p.slug+'='+p.repoPath})}catch{}process.stdout.write(out.join('\\n'))" "$WORKSPACE/loop/projects" 2>/dev/null || true)"
  [ -z "$registered" ] || ok "Already registered: $(printf '%s\n' "$registered" | cut -d= -f1 | tr '\n' ' ')"
  if [ -n "${ARCADIA_PROJECTS:-}" ]; then
    local IFS=,
    for folder in $ARCADIA_PROJECTS; do folders+=("$folder"); done
    unset IFS
  elif interactive; then
    note "Arcadia works on projects that are git repositories on this Mac."
    note "Drag a project's folder into this window (or type its path), then press Return. Empty Return when done."
    while :; do
      ask "Project folder:" ""
      [ -n "$REPLY" ] || break
      folders+=("$REPLY")
    done
  fi
  if [ "${#folders[@]}" -eq 0 ] && [ -z "$registered" ]; then
    PRACTICE_DIR=""
    offer_practice_repo
    [ -z "$PRACTICE_DIR" ] || folders+=("$PRACTICE_DIR")
  fi
  [ "${#folders[@]}" -gt 0 ] || { [ -n "$registered" ] || warn "No projects yet. Add one later: arcadia loop register <name> <folder> --title \"Name\""; return; }
  REGISTERED_NOW=""
  for folder in "${folders[@]}"; do register_one "$folder" "${registered}${REGISTERED_NOW:+
$REGISTERED_NOW}"; done
  seed_board
}

# A tester with no project cloned on this Mac would otherwise need git and gh
# commands before Arcadia can do anything. Offer a private practice repository
# on their GitHub (one README commit), cloned to ~/Arcadia/practice; sets
# PRACTICE_DIR when there is one to register. Asks first; an unattended install
# makes it only with ARCADIA_PRACTICE_REPO=1.
offer_practice_repo() {
  local dir="$ARCADIA_HOME/practice" name="${ARCADIA_PRACTICE_NAME:-arcadia-practice}" owner tries=0
  case "${ARCADIA_PRACTICE_REPO:-}" in
    0) return 0 ;;
    1) ;;
    *) interactive || return 0 ;;
  esac
  command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1 || { note "Sign in to GitHub (run this again) and I can make you a practice repository."; return 0; }
  if [ "${ARCADIA_PRACTICE_REPO:-}" != 1 ]; then
    confirm "No project yet? Make a private practice repository, $name, on your GitHub to try Arcadia on?" Y || return 0
  fi
  if [ -d "$dir/.git" ]; then PRACTICE_DIR="$dir"; ok "Practice repository: $dir"; return 0; fi
  [ ! -e "$dir" ] || { warn "$dir is in the way, so no practice repository. Move it and run this again."; return 0; }
  owner="$(gh api user --jq .login 2>/dev/null)" || owner=""
  [ -n "$owner" ] || { warn "Couldn't read your GitHub user name, so no practice repository."; return 0; }
  if ! gh repo view "$owner/$name" >/dev/null 2>&1; then
    gh repo create "$owner/$name" --private --add-readme --description "Practice repository for trying Arcadia" >/dev/null 2>&1 \
      || { warn "GitHub didn't create $owner/$name. Make any repository, clone it, and run this again."; return 0; }
    ok "Created github.com/$owner/$name (private)"
  fi
  # A brand-new repository can take a moment before it clones.
  until gh repo clone "$owner/$name" "$dir" -- --quiet >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ $tries -lt 5 ] || { warn "Couldn't clone $owner/$name into $dir. Run this again."; return 0; }
    sleep 2
  done
  PRACTICE_DIR="$dir"
  ok "Practice repository: $dir"
}

# A first Focus Board, only when there is none: one step per project that a
# worker can do at once, so the first Launch press does something useful.
# Not for a fork used to contribute to someone else's repository
# (src/loop/contribution.ts): that step would send them notes nobody asked for.
seed_board() {
  local board="$WORKSPACE/loop/board.json" file
  [ ! -f "$board" ] || return 0
  file="$(mktemp)"
  arcadia loop status --json 2>/dev/null | ARCADIA_SEED_FROM="$WORKSPACE/loop/projects" node_json "(contributes=>JSON.stringify({title:'Focus Board',asOf:null,
    projects:d.projects.map(p=>({slug:p.slug,title:p.title||p.slug,goal:'',stand:[]})),
    steps:d.projects.filter(p=>!contributes(p.slug)).map((p,i,all)=>({code:(()=>{const c=s=>(s.toUpperCase().replace(/[^A-Z0-9]+/g,'-').replace(/^-|-\$/g,'').slice(0,20).replace(/-\$/,'')||'P');const base=c(p.slug);return (all.slice(0,i).some(q=>c(q.slug)===base)?base+'-'+(i+1):base)+'-1'})(),project:p.slug,group:'Start here',kind:'agent',persona:'clara',
      title:'Get to know this project and suggest what to do next',
      detail:'Read the repository and write docs/INDEX.md: what the project is, how it is built and tested, and the three most valuable next steps with why. Arcadia reads this file first on every later task.',
      acceptance:['A pull request adds or updates docs/INDEX.md','It says what the project is and how to build and test it','It lists three next steps, each with why and roughly how big']}))}))(slug=>{try{const {repoPath}=JSON.parse(require('fs').readFileSync(process.env.ARCADIA_SEED_FROM+'/'+slug+'.json','utf8'));const said=require('child_process').spawnSync('git',['-C',repoPath,'config','--local','--get-regexp','gh-resolved'],{encoding:'utf8'}).stdout||'';return /^remote\.(?!origin\.).+\.gh-resolved base\$/m.test(said)}catch{return false}})" >"$file" || true
  local out
  if [ -s "$file" ] && grep -q '"steps":\[{' "$file"; then
    if out="$(arcadia loop board import "$file" 2>&1)"; then
      ok "Focus Board started: one first step per project, ready to Launch"
    else
      warn "Couldn't start the Focus Board: $(printf '%s' "$out" | tail -1)"
    fi
  fi
  rm -f "$file"
}

register_one() {
  local folder="$1" registered="$2" slug name
  # A folder dropped on Terminal arrives backslash-escaped with a trailing space; a pasted one may be quoted.
  folder="$(printf '%s' "$folder" | sed -e 's/^[[:space:]]*//' -e 's/\([^\\]\)[[:space:]]*$/\1/')"
  case "$folder" in
    \"*\") folder="${folder#\"}"; folder="${folder%\"}" ;;
    \'*\') folder="${folder#\'}"; folder="${folder%\'}" ;;
    *) folder="$(printf '%s' "$folder" | sed 's/\\\(.\)/\1/g')" ;;
  esac
  folder="${folder%/}"
  case "$folder" in "~"|"~/"*) folder="$HOME${folder#\~}" ;; esac
  if [ ! -d "$folder" ]; then warn "Not a folder: $folder"; return; fi
  folder="$(cd "$folder" && pwd -P)"
  if ! git -C "$folder" rev-parse --show-toplevel >/dev/null 2>&1; then warn "Not a git repository, skipped: $folder"; return; fi
  name="$(basename "$folder")"
  slug="$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]' | sed -e 's/[^a-z0-9]\{1,\}/-/g' -e 's/^-//' -e 's/-$//' | cut -c1-63)"
  [ -n "$slug" ] || slug="project"
  # Same folder already registered: nothing to do. Same name, other folder: take a free name.
  local existing base="$slug" n=2
  existing="$(printf '%s\n' "$registered" | awk -v f="$folder" 'index($0, "=") && substr($0, index($0, "=") + 1) == f { print substr($0, 1, index($0, "=") - 1); exit }')"
  if [ -n "$existing" ]; then ok "$name is already registered as $existing"; return; fi
  while printf '%s\n' "$registered" | cut -d= -f1 | grep -qx "$slug"; do slug="$base-$n"; n=$((n + 1)); done
  if arcadia loop register "$slug" "$folder" --title "$name" >/dev/null; then
    ok "Registered $name ($slug)"
    REGISTERED_NOW="${REGISTERED_NOW:+$REGISTERED_NOW
}$slug=$folder"
  else warn "Couldn't register $folder"; fi
}

# ---------- 4. phone access (Tailscale) ----------

tailscale_bin() {
  if [ -x /Applications/Tailscale.app/Contents/MacOS/Tailscale ]; then echo /Applications/Tailscale.app/Contents/MacOS/Tailscale
  elif command -v tailscale >/dev/null 2>&1; then command -v tailscale
  fi
}

setup_tailscale() {
  local ts host login
  # The Mac app's binary opens the app instead of answering when there is no terminal, unless told to be the command line.
  export TAILSCALE_BE_CLI=1
  ts="$(tailscale_bin)"
  if [ -z "$ts" ]; then
    note "To open Arcadia on your phone, install Tailscale (free) on this Mac and your iPhone,"
    note "sign in to both with the same account, then run this installer again."
    note "Without it, Arcadia works on this Mac at http://127.0.0.1:$PORT/ and notifications still reach your phone."
    return
  fi
  host="$("$ts" status --json 2>/dev/null | node_json "(d.Self&&d.Self.DNSName||'').replace(/\.$/,'')" || true)"
  if [ -z "$host" ]; then warn "Tailscale is installed but not signed in. Open Tailscale, sign in, then run this again."; return; fi
  # Opening the app to a tailnet takes a person's yes: an unattended install
  # (ARCADIA_YES, or no terminal) leaves it off unless ARCADIA_TAILSCALE=1.
  if ! interactive && [ "${ARCADIA_TAILSCALE:-0}" != 1 ]; then
    note "Phone access over Tailscale is left off in an unattended install. Run this again in Terminal to turn it on."
    return
  fi
  if interactive && ! confirm "Open Arcadia from your phone over Tailscale? (Any device your tailnet lets in can reach it: fine for a personal tailnet, not a shared one.)" Y; then return; fi
  if "$ts" serve --bg --https="$PORT" "http://127.0.0.1:$PORT" >/dev/null 2>&1; then
    APP_URL="https://$host:$PORT"
    set_app_env ARCADIA_ALLOW_HOSTS "$host"
    # Plan approvals in the app count only from this Tailscale login (docs/operator-app-governed-activation.md).
    login="$("$ts" status --json 2>/dev/null | node_json "((d.User||{})[d.Self&&d.Self.UserID]||{}).LoginName||''" || true)"
    if [ -n "$login" ]; then set_app_env ARCADIA_OPERATOR_LOGIN "$login"; fi
    ok "On your phone: $APP_URL/"
  else
    warn "Tailscale wouldn't serve port $PORT. HTTPS may be off for your tailnet: turn on HTTPS certificates in the Tailscale admin console (DNS page), then run this again."
  fi
}

# ---------- 5. notifications ----------

setup_notifications() {
  local choice="${ARCADIA_NOTIFY:-}"
  local current
  current="$(arcadia loop notify status --json 2>/dev/null | node_json "[d.ntfy.enabled&&'ntfy',d.pushover.enabled&&'pushover',d.discord.enabled&&'discord'].filter(Boolean).join(', ')" || true)"
  if [ -n "$current" ] && [ -z "$choice" ]; then
    ok "Notifications on: $current"
    local have_url
    have_url="$(arcadia loop notify status --json 2>/dev/null | node_json 'd.appUrl||""' || true)"
    if [ -n "$APP_URL" ] && [ -z "$have_url" ]; then arcadia loop notify ntfy "$(on_or_off ntfy)" --app-url "$APP_URL" >/dev/null 2>&1 || true; fi
    return
  fi
  if [ -z "$choice" ]; then
    if interactive; then
      note "Arcadia sends a short notification when something needs you or finishes."
      note "  1) ntfy: free app, no account (recommended)"
      note "  2) Pushover: one-time purchase, needs a key"
      note "  3) Not now"
      ask "Choose 1, 2 or 3:" 1
      case "$REPLY" in 2) choice=pushover ;; 3) choice=none ;; *) choice=ntfy ;; esac
    else choice=ntfy; fi
  fi
  local url_args=()
  [ -z "$APP_URL" ] || url_args=(--app-url "$APP_URL")
  case "$choice" in
    ntfy)
      arcadia loop notify ntfy on ${url_args[@]+"${url_args[@]}"} >/dev/null || { warn "Couldn't turn on ntfy."; return; }
      local topic
      topic="$(arcadia loop notify status --json | node_json 'd.ntfy.topic')" || die "Couldn't read the ntfy topic back."
      ok "ntfy is on. Your private topic: $BOLD$topic$OFF"
      if command -v pbcopy >/dev/null 2>&1; then printf '%s' "$topic" | pbcopy; note "It's on your clipboard, and on your iPhone's too if Handoff is on."; fi
      note "On your iPhone: install 'ntfy' from the App Store and open it. Tap + (top right),"
      note "paste the topic into Topic, leave 'Use another server' off, and tap Subscribe."
      note "Allow notifications when it asks. Keep the topic private: anyone with it can read your pings."
      if interactive; then
        ask "Press Return once you've subscribed, and I'll send a test." ""
        send_test
      fi ;;
    pushover)
      if ! interactive; then warn "Pushover needs keys: put ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN in ~/.config/arcadia/secrets.env (chmod 600), then run: arcadia loop notify pushover on"; return; fi
      note "In the Pushover app or at https://pushover.net: copy your User Key. Then create an application at"
      note "https://pushover.net/apps/build (name it Arcadia) and copy its API token."
      ask "Pushover user key:" ""; local user="$REPLY"
      ask "Pushover API token:" ""; local token="$REPLY"
      if [ -n "$user" ] && [ -n "$token" ] && ARCADIA_PUSHOVER_USER="$user" ARCADIA_PUSHOVER_TOKEN="$token" arcadia loop notify pushover on ${url_args[@]+"${url_args[@]}"} >/dev/null; then ok "Pushover is on"; send_test
      else warn "Pushover isn't on. Later: put ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN in ~/.config/arcadia/secrets.env (chmod 600), then run: arcadia loop notify pushover on"; fi ;;
    *) note "No notifications for now. Later: arcadia loop notify ntfy on" ;;
  esac
}

on_or_off() { arcadia loop notify status --json 2>/dev/null | node_json "d.$1.enabled?'on':'off'"; }

send_test() {
  if arcadia loop notify test >/dev/null 2>&1; then ok "Test sent. It should be on your phone now."
  else warn "The test didn't send. Check your connection, then: arcadia loop notify test"; fi
}

# ---------- 6. background service ----------

set_app_env() { # set_app_env KEY value: replace or add one line in app.env
  local key="$1" value="$2" tmp
  touch "$APP_ENV"
  tmp="$(mktemp)"
  grep -v "^$key=" "$APP_ENV" >"$tmp" || true
  printf '%s=%s\n' "$key" "$value" >>"$tmp"
  mv "$tmp" "$APP_ENV"
}

write_app_env() {
  if [ -f "$APP_ENV" ] && grep -q '^ARCADIA_OPERATOR_APP=' "$APP_ENV"; then
    # An explicit ARCADIA_PORT on a rerun moves the app; everything else is kept.
    if [ -n "${ARCADIA_PORT:-}" ] && ! grep -qx "ARCADIA_PORT=$ARCADIA_PORT" "$APP_ENV"; then
      set_app_env ARCADIA_PORT "$ARCADIA_PORT"; chmod 0600 "$APP_ENV"; ok "App port set to $ARCADIA_PORT"
    fi
    ok "App settings kept: $APP_ENV"; return
  fi
  local hosts=""
  [ ! -f "$APP_ENV" ] || hosts="$(grep '^ARCADIA_ALLOW_HOSTS=' "$APP_ENV" | tail -1 | cut -d= -f2- || true)"
  cat >"$APP_ENV" <<EOF
# Arcadia app settings, read each time the app starts ('arcadia-app restart').
# Set a switch to 0 to turn that part off.
ARCADIA_OPERATOR_APP=1
# The project coordinator you chat with (uses your Claude sign-in).
ARCADIA_COORDINATOR_CHAT=agent-sdk
# Let the coordinator act on your exact words: launch a step, review and merge a pull request (after an independent review).
ARCADIA_COORDINATOR_ACTIONS=1
# Launch buttons on the Focus Board, and the app watching the workers it starts.
ARCADIA_BOARD_LAUNCH=1
# Read and resume a worker's session.
ARCADIA_TASK_SESSIONS=1
# Workers may attach pictures to their cards.
ARCADIA_CARD_ARTIFACTS=1
# Notify your phone about cards from workers the app watches.
ARCADIA_APP_NOTIFY=1
# Keep pull requests moving: review, merge button, and pings while one waits on you.
ARCADIA_PR_FLOW=1
ARCADIA_PR_FLOW_PINGS=1
# PR pings go to your phone; no Discord bot on this Mac.
ARCADIA_PR_FLOW_DISCORD=0
ARCADIA_PORT=$PORT
# This Mac's Tailscale name, for phone access (set by the installer).
ARCADIA_ALLOW_HOSTS=$hosts
# Update from this branch each time the app starts (0 turns it off). beta only
# moves when pmark promotes a tested version to it.
ARCADIA_AUTO_UPDATE=1
ARCADIA_CHANNEL=$BRANCH
EOF
  chmod 0600 "$APP_ENV"
  ok "App settings: $APP_ENV"
}

# Any HTTP answer at all means something listens on the port.
is_installed_service() { [ -f "$HOME/Library/LaunchAgents/dev.arcadia.app.plist" ] || [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/arcadia-app.service" ]; }

xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g'; }
# Inside a double-quoted systemd value: escape backslash, quote, and % (specifier).
systemd_escape() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g'; }

port_busy() { curl -sS -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" 2>/dev/null; }

install_service() {
  if [ "${ARCADIA_NO_SERVICE:-0}" = 1 ]; then note "No background service (ARCADIA_NO_SERVICE=1). Start it by hand: arcadia-app serve"; return; fi
  # A workspace that was here before the installer may be someone's live one: a
  # background app on it would send pings and act unattended. Ask; never by default.
  if [ "$EXISTING_WORKSPACE" = 1 ] && ! is_installed_service; then
    if ! interactive || ! confirm "This Mac already had an Arcadia workspace ($WORKSPACE). Run a background app on it too?" N; then
      note "No background service for an existing workspace. Start it by hand when you want it: arcadia-app serve"
      return
    fi
  fi
  # Where this shell finds mise, Claude Code and gh comes first, so the service finds the same ones.
  local path_value="$BIN" tool dir
  for tool in "$(mise_bin)" "$(command -v claude 2>/dev/null || true)" "$(command -v gh 2>/dev/null || true)"; do
    [ -n "$tool" ] || continue
    dir="$(dirname "$tool")"
    case ":$path_value:" in *":$dir:"*) ;; *) path_value="$path_value:$dir" ;; esac
  done
  path_value="$path_value:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  if [ "$OS" = Darwin ]; then
    local label=dev.arcadia.app plist="$HOME/Library/LaunchAgents/dev.arcadia.app.plist" domain="gui/$(id -u)"
    if port_busy && ! launchctl print "$domain/$label" >/dev/null 2>&1; then
      warn "Something else already answers on port $PORT, so the service isn't installed. Stop it, or set ARCADIA_PORT, and run this again."
      return
    fi
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    local x_repo x_path x_env x_log
    x_repo="$(xml_escape "$REPO")"; x_path="$(xml_escape "$path_value")"
    x_env="$(xml_escape "$APP_ENV")"; x_log="$(xml_escape "$HOME/Library/Logs/arcadia-app.log")"
    cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$x_repo/scripts/pilot/arcadia-app.sh</string><string>serve</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$x_path</string>
    <key>ARCADIA_REPO</key><string>$x_repo</string>
    <key>ARCADIA_APP_ENV</key><string>$x_env</string>
  </dict>
  <key>WorkingDirectory</key><string>$x_repo</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$x_log</string>
  <key>StandardErrorPath</key><string>$x_log</string>
</dict>
</plist>
EOF
    if launchctl print "$domain/$label" >/dev/null 2>&1; then
      launchctl bootout "$domain/$label" >/dev/null 2>&1 || true
      local waited=0
      while [ $waited -lt 20 ] && launchctl print "$domain/$label" >/dev/null 2>&1; do sleep 0.5; waited=$((waited + 1)); done
    fi
    local attempt=0
    until launchctl bootstrap "$domain" "$plist" 2>/dev/null; do
      attempt=$((attempt + 1))
      [ $attempt -lt 5 ] || { warn "launchd refused the service. Start it by hand: arcadia-app serve"; return; }
      sleep 2
    done
    ok "Runs at login (launchd: $label)"
  elif command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    if port_busy && ! systemctl --user is-active --quiet arcadia-app.service; then
      warn "Something else already answers on port $PORT, so the service isn't installed. Stop it, or set ARCADIA_PORT, and run this again."
      return
    fi
    local unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/arcadia-app.service" state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/arcadia"
    mkdir -p "$(dirname "$unit")" "$state_dir"
    cat >"$unit" <<EOF
[Unit]
Description=Arcadia operator app

[Service]
Environment="PATH=$(systemd_escape "$path_value")"
Environment="ARCADIA_REPO=$(systemd_escape "$REPO")"
Environment="ARCADIA_APP_ENV=$(systemd_escape "$APP_ENV")"
WorkingDirectory=$REPO
ExecStart=/bin/bash "$(systemd_escape "$REPO")/scripts/pilot/arcadia-app.sh" serve
Restart=always
RestartSec=30
StandardOutput=append:$state_dir/app.log
StandardError=append:$state_dir/app.log

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload && systemctl --user enable arcadia-app.service >/dev/null 2>&1 && systemctl --user restart arcadia-app.service \
      && ok "Runs at login (systemd user service arcadia-app)" || warn "systemd refused the service. Start it by hand: arcadia-app serve"
  else
    note "No service manager found. Start the app by hand: arcadia-app serve"
    return
  fi
  local tries=0
  while [ $tries -lt 60 ] && ! port_busy; do sleep 2; tries=$((tries + 1)); done
  if port_busy; then ok "Arcadia is running"; else warn "Arcadia hasn't answered yet. 'arcadia-app logs' shows why."; fi
}

finish() {
  step "Done"
  arcadia spend check --provider claude --launch-env stripped >/dev/null 2>&1 && ok "Spend check: workers can launch on your Claude plan" \
    || warn "Spend check didn't pass, so workers won't launch yet. Sign in to Claude (run 'claude', then /login), then check: arcadia spend check --provider claude --launch-env stripped."
  printf '\n  Open Arcadia: %shttp://127.0.0.1:%s/%s\n' "$BOLD" "$PORT" "$OFF"
  [ -z "$APP_URL" ] || printf '  On your phone: %s%s/%s\n' "$BOLD" "$APP_URL" "$OFF"
  printf '  Help: %sarcadia-app status%s, %sarcadia-app logs%s, %sarcadia-app restart%s (also updates)\n' "$BOLD" "$OFF" "$BOLD" "$OFF" "$BOLD" "$OFF"
  printf '  Guide: %s/docs/pilot/GETTING_STARTED.md\n\n' "$REPO"
  if [ "$OS" = Darwin ] && interactive && port_busy; then open "http://127.0.0.1:$PORT/" >/dev/null 2>&1 || true; fi
}

# ARCADIA_INSTALL_LIB=1 loads the functions without running (tests only).
[ "${ARCADIA_INSTALL_LIB:-0}" = 1 ] || main "$@"
