#!/bin/sh
# Run once per clone: sh scripts/setup.sh. Safe to run again.
# A fresh clone runs no committed hook until core.hooksPath points at
# .githooks. This script sets it and checks for each tool the kit needs.
set -u
root=$(git rev-parse --show-toplevel 2>/dev/null) || {
  echo "setup: run this inside the git repository (git is needed too)." >&2
  exit 1
}
cd "$root" || exit 1

git config core.hooksPath .githooks
echo "setup: core.hooksPath is .githooks. The pre-commit, commit-msg, pre-merge-commit and pre-push hooks now run."

missing=0
need() {
  echo "setup: missing: $1. $2" >&2
  missing=1
}

# version_at_least <version> <major> <minor> [<patch>]
version_at_least() {
  v=$(printf '%s' "$1" | sed 's/^v//; s/[^0-9.].*//')
  major=$(printf '%s' "$v" | awk -F. '{print $1}')
  minor=$(printf '%s' "$v" | awk -F. '{print $2}')
  patch=$(printf '%s' "$v" | awk -F. '{print ($3 == "" ? 0 : $3)}')
  case "$major$minor$patch" in ''|*[!0-9]*) return 1;; esac
  [ "$major" -gt "$2" ] && return 0
  [ "$major" -lt "$2" ] && return 1
  [ "$minor" -gt "$3" ] && return 0
  [ "$minor" -lt "$3" ] && return 1
  [ "$patch" -ge "${4:-0}" ]
}

# git runs a hook only if it is executable, so a hook without the bit is
# skipped without a word. Some downloads and copies drop the bit.
for file in .githooks/pre-commit .githooks/commit-msg .githooks/pre-merge-commit .githooks/pre-push scripts/check scripts/check-fast; do
  [ -x "$file" ] || need "the executable bit on $file" "Fix: chmod +x $file"
done

if command -v node >/dev/null 2>&1; then
  node_v=$(node -p 'process.versions.node')
  version_at_least "$node_v" 22 0 || need "Node.js 22 or later (found $node_v)" "Install it from https://nodejs.org or with: brew install node"
else
  need "Node.js 22 or later" "Install it from https://nodejs.org or with: brew install node"
fi

if command -v gitleaks >/dev/null 2>&1; then
  leaks_v=$(gitleaks version 2>/dev/null)
  version_at_least "$leaks_v" 8 19 || need "gitleaks 8.19 or later (found $leaks_v)" "macOS: brew install gitleaks. Linux: the release binary from https://github.com/gitleaks/gitleaks/releases"
else
  need "gitleaks 8.19 or later" "macOS: brew install gitleaks. Linux: the release binary from https://github.com/gitleaks/gitleaks/releases"
fi

# .claude/settings.json requires the sandbox, so Claude Code will not start
# where the sandbox cannot run. macOS has it built in. Linux and WSL2 need
# bubblewrap and socat. WSL1 and native Windows have no sandbox.
system=$(uname -s 2>/dev/null)
release=$(uname -r 2>/dev/null)
case "$system" in
  Darwin) ;;
  Linux)
    case "$release" in
      *microsoft-standard*|*WSL2*) wsl=2;;
      *Microsoft*|*microsoft*) wsl=1;;
      *) wsl=;;
    esac
    if [ "$wsl" = 1 ]; then
      need "a platform with the sandbox: this is WSL1" "Claude Code will not start here with the sandbox required. Use WSL2: wsl --set-version <distro> 2"
    else
      sandbox_hint="Debian or Ubuntu: sudo apt-get install bubblewrap socat. Fedora: sudo dnf install bubblewrap socat."
      command -v bwrap >/dev/null 2>&1 || need "bubblewrap (bwrap), which the sandbox needs" "$sandbox_hint"
      command -v socat >/dev/null 2>&1 || need "socat, which the sandbox needs" "$sandbox_hint"
      if command -v bwrap >/dev/null 2>&1 && command -v socat >/dev/null 2>&1; then
        echo "setup: bubblewrap and socat found for the sandbox."
      fi
    fi;;
  *)
    need "a platform with the sandbox: this is $system" "Claude Code will not start here with the sandbox required. Use macOS, Linux or WSL2 on Windows.";;
esac

if command -v claude >/dev/null 2>&1; then
  # The guard's "onFailure": "block" needs 2.1.295 or later, and the
  # sandbox's credentials block needs 2.1.341 or later.
  claude_v=$(claude --version 2>/dev/null | awk '{print $1}')
  version_at_least "$claude_v" 2 1 341 || need "Claude Code 2.1.341 or later (found $claude_v)" "Update it with: claude update"
else
  need "Claude Code (the claude command)" "See https://code.claude.com/docs for the install steps."
fi

if command -v gh >/dev/null 2>&1; then
  if auth=$(gh auth status 2>&1); then
    case "$auth" in
      *workflow*) ;;
      *) echo "setup: your gh token may lack the workflow scope, so a push that changes .github/workflows/ can fail. Fix: gh auth refresh -s workflow" >&2;;
    esac
  else
    echo "setup: gh is not signed in. Fix: gh auth login" >&2
    missing=1
  fi
else
  need "the GitHub CLI (gh)" "macOS: brew install gh. Linux: see https://cli.github.com"
fi

if [ "$missing" -ne 0 ]; then
  echo "setup: install or fix the items above, then run sh scripts/setup.sh again." >&2
  exit 1
fi
echo "setup: all tools found. Next: fill in docs/project.md."
