#!/bin/bash
# Get the newest Furniture app: downloads the latest code from GitHub, builds it
# on this Mac, puts it in Applications and opens it. Run it again any time to
# update. Made to be sent to someone as a single file:
#
#   bash ~/Downloads/get-furniture.sh
#   bash ~/Downloads/get-furniture.sh <branch>   # build one particular branch
#
# Needs no password and nothing preinstalled except Apple's Command Line Tools,
# which it offers to install. Everything else (Node, Rust, the code) goes in
# ~/.furniture-build and is used only by this script. Delete that folder to
# remove it all.
#
# "Latest" is the branch with the newest commit, so it works before and after
# pull requests are merged. Merge commits don't count: merging the oldest of
# several stacked pull requests into main must not make main look newest.
#
# Must run on the bash 3.2 that comes with macOS.
set -euo pipefail

REPO="${FURNITURE_REPO:-https://github.com/npatanjo/juhl.git}"
ROOT="$HOME/.furniture-build"
CODE="$ROOT/code"
NODE_MAJOR=22

say() { printf '\n→ %s\n' "$*"; }
die() { printf '\n✗ %s\n' "$*" >&2; exit 1; }

# Prints the remote branch to build. $CODE must be freshly fetched.
latest_branch() {
  local best="" best_time=0 ref time
  for ref in origin/main $(git -C "$CODE" for-each-ref --format='%(refname:short)' refs/remotes/origin); do
    case "$ref" in origin | origin/HEAD) continue ;; esac
    time="$(git -C "$CODE" log -1 --no-merges --format=%ct "$ref" -- 2>/dev/null || true)"
    [ -n "$time" ] || continue
    # On a tie, take the branch that contains the other one.
    if [ "$time" -gt "$best_time" ] ||
      { [ "$time" -eq "$best_time" ] && git -C "$CODE" merge-base --is-ancestor "$best" "$ref"; }; then
      best="$ref"
      best_time="$time"
    fi
  done
  [ -n "$best" ] || return 1
  echo "${best#origin/}"
}

get_apple_tools() {
  xcode-select -p >/dev/null 2>&1 && return
  say "Your Mac needs Apple's free Command Line Tools."
  echo "  A window is opening. Click Install and leave this running; it carries on by itself."
  xcode-select --install >/dev/null 2>&1 || true
  until xcode-select -p >/dev/null 2>&1; do sleep 5; done
}

get_code() {
  export GIT_TERMINAL_PROMPT=0
  say "Getting the latest code"
  if [ ! -d "$CODE/.git" ]; then
    rm -rf "$CODE"
    git clone --quiet --filter=blob:none --no-checkout "$REPO" "$CODE"
  fi
  git -C "$CODE" fetch --quiet --prune origin '+refs/heads/*:refs/remotes/origin/*'
}

get_node() {
  local dir="$ROOT/node-$NODE_MAJOR" arch=x64 url line file tmp
  export PATH="$dir/bin:$PATH"
  [ -x "$dir/bin/node" ] && return
  say "Getting Node.js (first time only)"
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ] && arch=arm64
  url="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
  tmp="$(mktemp -d "$ROOT/tmp.XXXXXX")"
  curl -fsSL "$url/SHASUMS256.txt" -o "$tmp/sums"
  line="$(grep -- "-darwin-$arch.tar.gz\$" "$tmp/sums")"
  file="${line##* }"
  curl -fL --progress-bar "$url/$file" -o "$tmp/$file"
  (cd "$tmp" && echo "$line" | shasum -a 256 -c - >/dev/null) || die "The Node.js download was damaged. Run this again."
  mkdir "$tmp/node"
  tar -xzf "$tmp/$file" -C "$tmp/node" --strip-components 1
  rm -rf "$dir"
  mv "$tmp/node" "$dir"
  rm -rf "$tmp"
}

older() { # true when version $1 is older than $2
  awk -v a="$1" -v b="$2" 'BEGIN {
    split(a, x, "."); split(b, y, ".");
    for (i = 1; i <= 3; i++) { if ((x[i] + 0) < (y[i] + 0)) exit 0; if ((x[i] + 0) > (y[i] + 0)) exit 1 }
    exit 1 }'
}

get_rust() {
  local need have
  export RUSTUP_HOME="$ROOT/rustup" CARGO_HOME="$ROOT/cargo"
  export RUSTUP_TOOLCHAIN=stable
  export PATH="$CARGO_HOME/bin:$PATH"
  if [ ! -x "$CARGO_HOME/bin/cargo" ] || ! "$CARGO_HOME/bin/cargo" --version >/dev/null 2>&1; then
    say "Getting Rust (first time only)"
    curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs -o "$ROOT/rustup-init.sh"
    RUSTUP_INIT_SKIP_PATH_CHECK=yes sh "$ROOT/rustup-init.sh" -y -q --no-modify-path --profile minimal --default-toolchain stable
  fi
  need="$(sed -n 's/^rust-version = "\(.*\)"/\1/p' "$CODE/src-tauri/Cargo.toml")"
  have="$(cargo --version | awk '{print $2}')"
  if [ -n "$need" ] && older "$have" "$need"; then
    say "Updating Rust"
    rustup update stable
  fi
}

install_app() { # $1 = the built .app
  local name dest
  name="$(basename "$1")"
  APPS=/Applications
  [ -w "$APPS" ] || { APPS="$HOME/Applications"; mkdir -p "$APPS"; }
  dest="$APPS/$name"
  if pgrep -f "$dest/Contents/MacOS/" >/dev/null; then
    say "The new version is ready. Save your work and quit $(basename "$name" .app) to finish."
    while pgrep -f "$dest/Contents/MacOS/" >/dev/null; do sleep 2; done
  fi
  # Copy it fully before touching the version that's there now.
  rm -rf "$dest.new"
  ditto "$1" "$dest.new"
  rm -rf "$dest"
  mv "$dest.new" "$dest"
  echo "$dest" > "$ROOT/installed-app"
}

main() {
  local branch commit app
  [ "$(uname)" = Darwin ] || die "This script is for Macs."
  [ "$(id -u)" != 0 ] || die "Run this without sudo."
  mkdir -p "$ROOT"
  trap 'code=$?; [ $code = 0 ] || printf "\n✗ That did not finish. Any Furniture app you already had is unchanged.\n  Check your internet and run this again. If it fails again, send Nate the text above.\n" >&2' EXIT

  get_apple_tools
  get_code
  branch="${1:-$(latest_branch)}"
  commit="$(git -C "$CODE" rev-parse --verify --quiet "origin/$branch^{commit}")" || die "There is no branch called $branch."
  git -C "$CODE" checkout --quiet --force --detach "$commit"
  echo "  $(git -C "$CODE" log -1 --date=format:'%b %e, %Y' --format='%cd: %s')"

  app="$(cat "$ROOT/installed-app" 2>/dev/null || true)"
  if [ -n "$app" ] && [ -d "$app" ] && [ "$(cat "$ROOT/installed-commit" 2>/dev/null || true)" = "$commit" ]; then
    say "You already have the latest version. Opening it."
    open "$app"
    return
  fi

  get_node
  get_rust
  cd "$CODE"
  say "Getting the app's packages"
  npm ci --no-audit --no-fund --loglevel=error
  say "Building the app (several minutes the first time, quicker after that)"
  rm -rf src-tauri/target/release/bundle/macos
  npx tauri build --bundles app
  app="$(ls -d "$CODE"/src-tauri/target/release/bundle/macos/*.app)"
  install_app "$app"
  echo "$commit" > "$ROOT/installed-commit"
  app="$(cat "$ROOT/installed-app")"
  say "Done. $(basename "$app" .app) is in $(dirname "$app"). Run this script again any time to update."
  open "$app"
}

# Lets the tests load the functions without running anything.
[ "${FURNITURE_SOURCE_ONLY:-}" = 1 ] || main "$@"
