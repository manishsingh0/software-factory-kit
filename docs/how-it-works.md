# How it works

This page follows one change from your description to a merged pull request. AGENTS.md holds the full rules, and each file in `.claude/agents/` holds one role's.

## The flow of one change

1. You describe the change to the lead in plain words.
2. The lead classifies it in one line: setup, look-only, defect or behaviour change.
3. For a behaviour change, the spec-writer drafts a spec version. The brief-reviewer checks the spec-writer's brief first, and the spec-reviewer tries to break the draft.
4. You approve the spec, or ask for changes. A behaviour change gets built only from an approved spec.
5. The lead writes a build brief from the template. The brief-reviewer checks it against the code on disk.
6. The builder works on a branch, test first. It runs the feature, has the code-reviewer review its commits, fixes what it finds, and opens a pull request with five-part evidence.
7. A fresh pressure-tester checks the evidence, the changed files and the commit list. Its blockers and majors, and a red first CI run, go back to the builder as one fix-up.
8. CI runs on the pull request. The lead waits for green.
9. The lead merges the pull request, proves main moved with `git ls-remote`, and writes one Status line in docs/decisions.md.

A setup change, such as bootstrap, skips steps 3 and 4 once you've made its Tier 1 decisions. A defect fix skips them because it builds against the spec it breaks. A look-only change (text, colour or layout) skips them, and the spec's next version records it.

```mermaid
flowchart TD
    A[You describe the change] --> B[Lead classifies it]
    B -->|behaviour change| C[Spec-writer drafts the spec]
    C --> D[Spec-reviewer tries to break it]
    D --> E{{STOP: you approve the spec}}
    E --> F[Lead writes the build brief]
    B -->|setup, look-only or defect| F
    B -.->|Tier 1 or scope question| S1{{STOP: you decide}}
    S1 -.-> B
    F --> G[Brief-reviewer checks the brief]
    G --> H[Builder builds test first on a branch]
    H --> I[Code-reviewer reviews the commits]
    I --> J[Builder fixes, opens the pull request]
    J --> K[Pressure-tester checks the evidence]
    K -->|blockers or majors| L[One fix-up by the builder]
    L --> Q[Fresh pressure-tester]
    Q -->|still failing| S3{{STOP: second fix-up}}
    K -->|passed| M[CI runs]
    Q -->|passed| M
    M -->|red after the fix-up| S4{{STOP: check still red}}
    M -->|green| N[Lead merges and proves main moved]
    N --> O[Lead writes a Status line]
    H -.->|any time| S5{{STOP: failed release step, usage limit, or push rejected twice}}
```

## The roles

| Role | Agent file | Tools | Writes |
|---|---|---|---|
| Lead | .claude/agents/lead.md | All | docs/ except project.md, spec drafts and technical decisions; AGENTS.md, CLAUDE.md, README.md. No code. |
| Spec-writer | .claude/agents/spec-writer.md | Read, Grep, Glob, Edit, Write | Spec drafts in docs/specs/ |
| Spec-reviewer | .claude/agents/spec-reviewer.md | Read, Grep, Glob | Nothing |
| Brief-reviewer | .claude/agents/brief-reviewer.md | Read, Grep, Glob | Nothing |
| Builder | .claude/agents/builder.md | All | The brief's write set and docs/technical-decisions.md |
| Code-reviewer | .claude/agents/code-reviewer.md | Read, Grep, Glob | Nothing |
| Pressure-tester | .claude/agents/pressure-tester.md | Read, Grep, Glob | Nothing |

The reviewers can't run commands or edit files. Each starts with a fresh context, so it doesn't share the builder's assumptions.

## The seven stops

The lead stops and asks you on each of these:

1. a Tier 1, scope or reopening question;
2. a spec version waiting for your approval;
3. a second fix-up of one change;
4. a check still red after one fix-up;
5. a failed release step, when the project has one;
6. a usage-limit notice;
7. a push rejected twice.

At a stop, the lead writes the state in docs/decisions.md and asks you on one question screen. It does nothing more on that change until you answer.

## Safety layers

Each layer stops a different mistake. None of them is a hard security boundary: the sandbox docs say so plainly. For one, run Claude Code in a virtual machine.

1. **Command guard** (`.claude/hooks/command-guard.mjs`). It reads each shell command's text before it runs. It refuses these:
   - `.env`, `.env.*`, `*.env`, `.envrc`, `*.pem` and `*.key` names, also after quote removal (`jq .key` still passes);
   - recursive searches that don't keep `.env` files out;
   - hook bypasses, and a commit or push while `core.hooksPath` isn't `.githooks`, as in a fresh clone before `sh scripts/setup.sh`;
   - unsafe pushes, risky git options, and a merge by any agent but the lead;
   - in a command that runs outside the sandbox: options that run another program, such as `--upload-pack` or `--exec`, and any `$`, backtick, subshell or redirection to a file;
   - a `gh pr` body file outside the repo's own `.review/` folder, and any body file on `gh pr merge`;
   - `git pull` in any form but `git pull --ff-only` on main, and `git fetch` in any form but a plain fetch from origin.

   It can't see what a script it runs reads. It refuses a few safe commands too: run `cp .env.example .env` yourself. For a commit message that names a `.env` file or a git command, use `git commit -F <file>`.
2. **Deny and ask rules** (`.claude/settings.json`). Claude Code's Read and Edit tools can't open `.env`, `.env.*`, `*.env`, `.envrc`, `*.pem` or `*.key`. `!.env.example` carves the example back out; a negation only works for rules listed before it, so keep that order. An Edit of `.githooks/`, `.github/` or `docs/project.md` asks you first.
3. **Sandbox** (`.claude/settings.json`). Shell commands run sandboxed on macOS, Linux and WSL2; Linux and WSL2 need bubblewrap and socat, and `sh scripts/setup.sh` checks for them. Claude Code won't start without the sandbox, so native Windows and WSL1 need WSL2.
   - Sandboxed commands can't read `.env`, `*.pem` or `*.key` files at any depth, your own tests and dev server included. That covers `.env.example` too: the sandbox has no carve-out for it, though the Read tool can still open it. Tests set placeholder values in fixtures. Run anything that needs real secrets outside Claude Code, in your own shell.
   - Sandboxed commands can't write `.githooks/`. Claude Code's own sandbox also keeps `.claude/settings.json`, `.claude/settings.local.json`, `.claude/hooks/`, `.claude/agents/`, `.claude/commands/`, `.claude/skills/` and `.mcp.json` read-only.
   - Sandboxed commands reach github.com only. Bootstrap adds the package registry hosts your stack installs from.
   - A command the sandbox blocks is never retried outside it, and sandboxed commands still ask for permission unless an allow rule covers them.
   - `gh pr` commands run outside the sandbox, because `gh` fails TLS checks inside it on macOS. `git fetch`, `git pull`, `git push` and `git ls-remote origin` run outside it too, so git can reach its credential store. The guard is the only check on those commands, so agents run each git and gh command on its own: a chained call stays sandboxed. While `.githooks/` on the branch differs from main, the guard refuses them, because they would run hooks that main never reviewed.
4. **Git hooks** (`.githooks/`). pre-commit runs the secret scan, the copy check and `scripts/check-fast`. pre-push refuses a push to main that changes code, so code reaches main only by a merged pull request.
5. **Rulesets on GitHub** (optional, `sh scripts/protect-main.sh`, needs admin rights). One ruleset blocks deleting and force-pushing main, with no bypass. The other requires a pull request and the three CI jobs, with repository admins as bypass so the lead's docs-only pushes still work. That bypass means it doesn't stop a push made with your own token. Rulesets need a public repo, or a private repo on GitHub Pro, Team or Enterprise; the pre-push hook protects main on every plan.

### Commands you run

Some commands the guard refuses in Claude Code and sends to you. Its message ends "Instead: ask the owner to run `<command>` in their own shell". The agent returns that command to the lead, and the lead asks you to run it. There are three cases:

1. A fetch, pull, push or ls-remote while `.githooks/` on the branch differs from main. In your shell, git runs those hooks with no sandbox, so read the hook change in the pull request first.
2. A `git switch`, `git checkout` or `git rebase` that would change one of the read-only paths listed above. Inside the sandbox, git can't write them: it would move the branch and leave old files behind. After the lead merges such a branch, you run `git switch main`, then `git pull --ff-only`.
3. `git rebase --continue`, `--skip` or `--abort`. A sandboxed command can write the rebase's saved state, so the guard doesn't read it. Check that state before you run the command:
   - For `--continue` or `--skip` after a standard rebase, read each line of `.git/rebase-merge/git-rebase-todo`, `pick` and `exec` (`x`) lines included. Each must be a commit or a command you expect.
   - After a rebase with `--apply`, `.git/rebase-apply/` holds numbered patch files, such as `0002`, not a todo file. Read each patch from the number in `next` to the number in `last`. Read the commit named on its first line, with `git show`, and the diff below that line. git applies the commit while the file `rebasing` is there, and the diff once it is gone.
   - For `--continue` only, `git diff --cached` must show only changes you expect. The saved message in `.git/rebase-merge/message` or `.git/rebase-apply/final-commit` must be one you expect: git commits both.
   - For `--abort`, check with `git reflog` that `orig-head` and `head-name` name the branch and commit from before the rebase.
   - For all three: if either folder holds an `autostash` file, run `git stash show -p --include-untracked` with the ID in it. git applies that stash when the rebase ends.

### Guardrails and written rules

A guardrail stops a mistake by itself. A written rule relies on an agent to follow it, and on a reviewer to catch a breach.

| Boundary | Kind |
|---|---|
| Reading `.env`, `*.pem` and `*.key` files | Guardrail: deny rules, sandbox and guard |
| Writing `.githooks/` | Guardrail: the sandbox, plus an ask rule on Edit |
| Writing `.claude/settings.json`, `.claude/hooks/` and `.claude/agents/` | Guardrail for shell commands: Claude Code's sandbox |
| Pushing code straight to main | Guardrail: the pre-push hook |
| Writing `.github/` | Written rule, plus an ask rule on Edit. The brief-reviewer and the pressure-tester grade an unnamed change as a blocker. Bootstrap edits the CI workflow, so the sandbox doesn't block it. |
| Writing `docs/project.md` | Written rule, plus an ask rule on Edit. The pressure-tester checks it. |
| Each role's write set | Written rule. The pressure-tester checks each changed path against the brief. |

### Known limits

1. The guard compares `.githooks/` with your local `origin/main`, which a sandboxed command can move. A hook still changes only through an Edit you approve, so read each hook Edit before you approve it.
2. The switch check misses a command that the shell assembles, such as `git${IFS}switch`, `xargs git`, `git submodule foreach` or `git filter-branch`. The worst result is a half-switched folder. The hook files stay unwritable.
3. `git restore`, `reset`, `stash`, `merge`, `cherry-pick` and `revert` aren't checked for read-only paths. None is pre-allowed, so Claude Code asks you first.
4. The guard can't see what a script or a test runs.
5. The rebase checks above miss some saved state that git reads when you resume:
   - `.git/rebase-apply/apply-opt` holds options for each patch. A planted `--directory` moved where a patch landed in a test; `-R`, `--include` and `--exclude` can change it too.
   - `.git/rebase-merge/strategy` names the merge strategy. A planted name might make git run a program from the work tree. Untested.
   - `.git/rebase-merge/strategy_opts` can settle a conflict you never see.
   - `head-name`, `author-script` and, with `--merge`, `update-refs` set the branch, the author and other branches the rebase moves.

## What the owner does

1. Describe each change in plain words.
2. Approve specs.
3. Answer the stops.
4. Read the evidence in each pull request.

You don't need to read the code. The evidence tells you what a user can now do, what the tests and reviews found, and what wasn't built and why.
