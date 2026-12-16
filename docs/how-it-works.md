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

1. **Command guard** (`.claude/hooks/command-guard.mjs`). It reads each shell command's text before it runs and refuses: `.env`, `.env.*`, `*.env` and `.envrc` names; recursive searches that don't keep them out; hook bypasses; a commit or push while `core.hooksPath` isn't `.githooks`, as in a fresh clone before `sh scripts/setup.sh`; unsafe pushes; risky git options; and a merge by any agent but the lead. It doesn't check `*.pem` or `*.key` names, and it can't see what a script it runs reads. It refuses a few safe commands too: run `cp .env.example .env` yourself, and use `git commit -F <file>` for a message that names a `.env` file.
2. **Deny rules** (`.claude/settings.json`). Claude Code's Read and Edit tools can't open `.env`, `.env.*`, `*.env`, `.envrc`, `*.pem` or `*.key`. `!.env.example` carves the example back out; a negation only works for rules listed before it, so keep that order.
3. **Sandbox** (`.claude/settings.json`). Shell commands run sandboxed on macOS, Linux and WSL2; Linux and WSL2 need bubblewrap and socat, and `sh scripts/setup.sh` checks for them. Claude Code won't start without the sandbox, so native Windows and WSL1 need WSL2.
   - Sandboxed commands can't read `.env` files at any depth, your own tests and dev server included. That covers `.env.example` too: the sandbox has no carve-out for it, though the Read tool can still open it. Tests set placeholder values in fixtures. Run anything that needs real secrets outside Claude Code, in your own shell.
   - Sandboxed commands reach github.com only. Bootstrap adds the package registry hosts your stack installs from.
   - A command the sandbox blocks is never retried outside it, and sandboxed commands still ask for permission unless an allow rule covers them.
   - `gh pr` commands run outside the sandbox, because `gh` fails TLS checks inside it on macOS. `git fetch`, `git pull`, `git push` and `git ls-remote origin` run outside it too, so git can reach its credential store. The guard is the only check on those commands, so agents run each git and gh command on its own: a chained call stays sandboxed.
4. **Git hooks** (`.githooks/`). pre-commit runs the secret scan, the copy check and `scripts/check-fast`. pre-push refuses a push to main that changes code, so code reaches main only by a merged pull request.
5. **Rulesets on GitHub** (optional, `sh scripts/protect-main.sh`, needs admin rights). One ruleset blocks deleting and force-pushing main, with no bypass. The other requires a pull request and the three CI jobs, with repository admins as bypass so the lead's docs-only pushes still work. That bypass means it doesn't stop a push made with your own token. Rulesets need a public repo, or a private repo on GitHub Pro, Team or Enterprise; the pre-push hook protects main on every plan.

## What the owner does

1. Describe each change in plain words.
2. Approve specs.
3. Answer the stops.
4. Read the evidence in each pull request.

You don't need to read the code. The evidence tells you what a user can now do, what the tests and reviews found, and what wasn't built and why.
