#!/usr/bin/env bash
# Pull the latest Furnature code and launch the app.
#
#   ./scripts/run-latest.sh            # update the branch you're on, then launch
#   ./scripts/run-latest.sh <branch>   # switch to <branch> (e.g. a PR branch) first
#   ./scripts/run-latest.sh --web      # run in your browser instead (no Rust needed)
#
# Installs packages only when package-lock.json changed since the last run.
set -euo pipefail
cd "$(dirname "$0")/.."

web=0
branch=""
for arg in "$@"; do
  case "$arg" in
    --web) web=1 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) branch="$arg" ;;
  esac
done

need() { command -v "$1" >/dev/null 2>&1 || { echo "✗ $1 isn't installed. $2"; exit 1; }; }
need git "Install Xcode Command Line Tools: xcode-select --install"
need node "Install Node.js 20 or newer from https://nodejs.org"
need npm "It comes with Node.js: https://nodejs.org"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "✗ You have local changes to tracked files. Commit or stash them first (git stash)."
  exit 1
fi

echo "→ Fetching the latest code…"
git fetch --prune origin
if [ -n "$branch" ]; then
  git checkout "$branch" 2>/dev/null || git checkout -b "$branch" --track "origin/$branch"
fi
current="$(git rev-parse --abbrev-ref HEAD)"
git pull --ff-only origin "$current"
echo "✓ On $current at $(git log -1 --format='%h %s')"

stamp="node_modules/.furnature-lock-hash"
lock_hash="$(shasum package-lock.json | cut -d' ' -f1)"
if [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$lock_hash" ]; then
  echo "→ Installing packages…"
  npm ci
  echo "$lock_hash" > "$stamp"
fi

if [ "$web" = 1 ]; then
  echo "→ Starting in your browser at http://localhost:1420 (Ctrl+C to stop)"
  (sleep 3 && (open http://localhost:1420 2>/dev/null || xdg-open http://localhost:1420 2>/dev/null || true)) &
  exec npm run dev
fi

if ! command -v cargo >/dev/null 2>&1; then
  echo "✗ Rust isn't installed, so the desktop app can't be built."
  echo "  Install it with:  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
  echo "  Or run in your browser instead:  ./scripts/run-latest.sh --web"
  exit 1
fi
# Tauri needs a recent Rust. Check the cargo that will actually run (it can
# differ from rustc when Rust is installed twice, e.g. Homebrew and rustup).
need_rust="$(sed -n 's/^rust-version = "\(.*\)"/\1/p' src-tauri/Cargo.toml)"
have_rust="$(cargo --version 2>/dev/null | awk '{print $2}')"
older() { # true when version $1 is older than $2
  awk -v a="$1" -v b="$2" 'BEGIN {
    split(a, x, "."); split(b, y, ".");
    for (i = 1; i <= 3; i++) { if ((x[i] + 0) < (y[i] + 0)) exit 0; if ((x[i] + 0) > (y[i] + 0)) exit 1 }
    exit 1 }'
}
if [ -z "$have_rust" ] || { [ -n "$need_rust" ] && older "$have_rust" "$need_rust"; }; then
  echo "✗ Your Rust (cargo ${have_rust:-unknown}) is too old. Furnature needs ${need_rust} or newer."
  echo "  cargo found at: $(command -v cargo)"
  if [ "$(type -a cargo 2>/dev/null | wc -l)" -gt 1 ]; then
    echo "  You have more than one Rust installed:"
    type -a cargo | sed 's/^/    /'
    echo "  The first one wins. Remove the old one (brew uninstall rust, if it's Homebrew's),"
    echo "  or put ~/.cargo/bin first in your PATH."
  fi
  if command -v rustup >/dev/null 2>&1; then
    echo "  Update rustup's Rust with:  rustup update stable"
  elif command -v brew >/dev/null 2>&1 && brew list rust >/dev/null 2>&1; then
    echo "  Update it with:  brew upgrade rust"
  else
    echo "  Install the current version from https://rustup.rs"
  fi
  echo "  Or run in your browser instead:  ./scripts/run-latest.sh --web"
  exit 1
fi
echo "→ Launching Furnature (the first launch compiles for a few minutes; later ones are quick)…"
exec npm run tauri dev
