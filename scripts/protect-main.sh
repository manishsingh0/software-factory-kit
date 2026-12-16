#!/bin/sh
# Optional. The owner runs it once, in their own shell, after the first
# push: sh scripts/protect-main.sh. It is not pre-allowed for agents.
# It applies the two GitHub rulesets in .github/rulesets/ to main:
#   - main-history.json: no deletion and no force push, with no bypass;
#   - main-pull-request.json: a pull request and green CI jobs, with
#     repository admins as bypass, so the lead's docs-only pushes still work.
# The bypass means the second ruleset does not stop a push made with the
# owner's own token. The pre-push hook stays the control on every plan.
# Needs admin rights on the repo. Rulesets work on public repos on every
# plan, and on private repos only with GitHub Pro, Team or Enterprise.
# Safe to run again: a ruleset already on the repo, by name, is skipped.
set -eu
cd "$(git rev-parse --show-toplevel)"

plan_hint="Rulesets need a public repo, or a private repo on GitHub Pro, Team or Enterprise. Make the repo public or upgrade the plan, then run this again. The pre-push hook still protects main without them."

if ! view=$(gh repo view --json nameWithOwner,visibility,viewerPermission --jq '.nameWithOwner + " " + .visibility + " " + .viewerPermission'); then
  echo "protect-main: gh could not read this repo. Push it to GitHub first, and sign in with gh auth login." >&2
  exit 1
fi
set -- $view
repo=$1 visibility=$2 permission=$3
owner=${repo%%/*}

if [ "$permission" != ADMIN ]; then
  echo "protect-main: you need admin rights on $repo to add rulesets (you have ${permission:-no access})." >&2
  exit 1
fi

if [ "$visibility" != PUBLIC ]; then
  # GitHub may accept a ruleset on a Free private repo and never enforce it,
  # so the plan is checked first.
  set -- $(gh api user --jq '.login + " " + (.plan.name // "")')
  if [ "${1:-}" = "$owner" ]; then
    plan=${2:-}
  else
    plan=$(gh api "orgs/$owner" --jq '.plan.name // ""' 2>/dev/null || true)
  fi
  if [ "$plan" = free ]; then
    echo "protect-main: $repo is $(printf '%s' "$visibility" | tr 'A-Z' 'a-z') on the Free plan. $plan_hint" >&2
    exit 1
  fi
  [ -n "$plan" ] || echo "protect-main: could not read the plan of $owner. $plan_hint" >&2
fi

existing=$(gh api "repos/$repo/rulesets" --jq '.[].name')
for file in .github/rulesets/main-history.json .github/rulesets/main-pull-request.json; do
  name=$(node -p "JSON.parse(require('fs').readFileSync('$file', 'utf8')).name")
  if printf '%s\n' "$existing" | grep -qxF "$name"; then
    echo "protect-main: \"$name\" is already on $repo; skipped."
    continue
  fi
  if ! out=$(gh api --method POST "repos/$repo/rulesets" --input "$file" 2>&1); then
    echo "protect-main: GitHub refused \"$name\": $out" >&2
    case "$out" in
      *[Uu]pgrade*|*403*) echo "protect-main: $plan_hint" >&2;;
    esac
    exit 1
  fi
  echo "protect-main: added \"$name\" to $repo."
done
