#!/bin/bash
# QA Crew setup for macOS. Run it from Terminal with the one line in README.md; it needs no admin rights and installs
# for this user only.
#   1. Node.js, private to QA Crew, checked against the official SHA-256 checksum from nodejs.org
#   2. Claude Code, with Anthropic's official installer (skipped when it is already installed)
#   3. setup.js from GitHub, which installs the toolkit, the qa-crew plugin, the test browser and the QA Crew app
# Running it again updates QA Crew and keeps the QA's apps, test cases, test accounts and reports.
#
# For testing: QA_CREW_HOME (install folder), QA_CREW_SOURCE (a local toolkit folder instead of GitHub),
# QA_CREW_REPO and QA_CREW_REF (another repository or branch), QA_CREW_SETUP_ARGS (more setup.js options, such as --no-start).
set -euo pipefail

REPO="${QA_CREW_REPO:-theursolutions/releaseguard-ai}"
REF="${QA_CREW_REF:-main}"
BASE="${QA_CREW_HOME:-$HOME/.qa-crew}"
NODE_RELEASE="https://nodejs.org/dist/latest-v24.x"

step() { printf '  > %s\n' "$1"; }
stop_setup() {
  printf '\n  Setup stopped: %s\n' "$1" >&2
  exit 1
}

printf '\n  QA Crew setup\n  Installing into %s (only for you; no admin rights needed)\n\n' "$BASE"

[ "$(uname -s)" = "Darwin" ] || stop_setup "This setup is for macOS. On Windows, use QA-Crew-Setup.cmd."
mkdir -p "$BASE/download"

# 1. Node.js
NODE="$BASE/node/bin/node"
if [ ! -x "$NODE" ]; then
  case "$(uname -m)" in
    arm64) ARCH=arm64 ;;
    x86_64) ARCH=x64 ;;
    *) stop_setup "This Mac's processor ($(uname -m)) is not supported." ;;
  esac
  step "Downloading Node.js ($ARCH)"
  SUMS="$(curl -fsSL "$NODE_RELEASE/SHASUMS256.txt")" || stop_setup "Could not reach nodejs.org. Check the internet connection and run setup again."
  LINE="$(printf '%s\n' "$SUMS" | grep -E "  node-v[0-9.]+-darwin-$ARCH\.tar\.gz$" | head -n 1)"
  [ -n "$LINE" ] || stop_setup "Could not find Node.js for this Mac on nodejs.org."
  EXPECTED="${LINE%% *}"
  FILE="${LINE##* }"
  ARCHIVE="$BASE/download/$FILE"
  curl -fsSL -o "$ARCHIVE" "$NODE_RELEASE/$FILE" || stop_setup "Could not download Node.js. Run setup again."
  ACTUAL="$(shasum -a 256 "$ARCHIVE" | cut -d ' ' -f 1)"
  if [ "$ACTUAL" != "$EXPECTED" ]; then
    rm -f "$ARCHIVE"
    stop_setup "The Node.js download was damaged (its checksum does not match). Run setup again."
  fi
  rm -rf "$BASE/download/node" "$BASE/node"
  mkdir -p "$BASE/download/node"
  tar -xzf "$ARCHIVE" -C "$BASE/download/node"
  mv "$BASE/download/node/"*/ "$BASE/node"
  rm -rf "$BASE/download/node" "$ARCHIVE"
fi

# 2. Claude Code
if ! command -v claude > /dev/null 2>&1 && [ ! -x "$HOME/.local/bin/claude" ]; then
  step "Installing Claude Code (Anthropic's official installer)"
  curl -fsSL https://claude.ai/install.sh | bash || true
  [ -x "$HOME/.local/bin/claude" ] || command -v claude > /dev/null 2>&1 || stop_setup "Claude Code did not install. Check the internet connection and run setup again."
fi

# 3. Everything else
SETUP="$BASE/setup.js"
EXTRA=()
if [ -n "${QA_CREW_SOURCE:-}" ]; then
  cp "$QA_CREW_SOURCE/qa-crew-setup/setup.js" "$SETUP"
  EXTRA=(--source "$QA_CREW_SOURCE")
else
  curl -fsSL -o "$SETUP" "https://raw.githubusercontent.com/$REPO/$REF/toolkit/qa-crew-setup/setup.js" || stop_setup "Could not download QA Crew from GitHub. Run setup again."
fi

# shellcheck disable=SC2086 # QA_CREW_SETUP_ARGS is a list of options
exec "$NODE" "$SETUP" --base "$BASE" --repo "$REPO" --ref "$REF" ${EXTRA[@]+"${EXTRA[@]}"} ${QA_CREW_SETUP_ARGS:-}
