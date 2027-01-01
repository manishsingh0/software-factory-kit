# Software Factory Kit

A starter repository that gives Claude Code a governed, multi-agent workflow: you describe a change, and agents take it from spec to merged pull request while you approve and read evidence.

## Why

If you can't read every diff, you still need to trust what gets merged. A single agent that writes, reviews and approves its own work gives you little reason to.

This kit splits the work across roles that check each other, and you review evidence: passing checks, a working feature and a five-part report in each pull request. Hooks and tests enforce the rules wherever they can.

The method, in ten principles:

1. You make product decisions and approve specs. Agents make technical decisions and log each one with a reason.
2. You review evidence: passing checks, a working feature and a five-part report.
3. A behaviour change gets built only from a spec you approved. A defect fix builds against the spec it breaks, a setup change needs no spec, and a look-only change (text, colour or layout) is recorded in the spec's next version.
4. Each file type has one writer. Reviewers are read-only, start fresh, and never review their own work.
5. Tests come first. A coverage floor fails the check. A flaky test gets its cause fixed, never a retry.
6. When something fails, add a hook, a test or a deny rule before a written rule.
7. Pass bars are set before the run. A missed bar is a fail.
8. The cheapest fix that prevents a real harm wins. A review may find nothing.
9. Secrets stay out of an agent's context as far as a guard, deny rules and a sandbox can keep them out. A secret scanner runs on every commit.
10. Plain writing: one term per concept, short sentences, exact numbers.

## How a change flows

1. You describe the change to the lead agent in plain words.
2. The lead classifies it. A behaviour change gets a spec, drafted by the spec-writer and attacked by the spec-reviewer.
3. You approve the spec.
4. The lead writes a build brief, and the brief-reviewer checks it against the code on disk.
5. The builder works test first on a branch, gets its commits reviewed by the code-reviewer, and opens a pull request with the evidence.
6. A fresh pressure-tester checks the evidence and every changed file. Blockers and majors go back for one fix-up.
7. CI goes green, the lead merges, and proves main moved.

[docs/how-it-works.md](docs/how-it-works.md) has the full flow and a diagram.

## The roles

| Role | Agent file | Tools | Writes |
|---|---|---|---|
| Lead | [lead.md](.claude/agents/lead.md), the main session | All | docs/ (except project.md, spec drafts and technical decisions), AGENTS.md, CLAUDE.md, README.md. No code. |
| Spec-writer | [spec-writer.md](.claude/agents/spec-writer.md) | Read, Grep, Glob, Edit, Write | Spec drafts in docs/specs/ |
| Spec-reviewer | [spec-reviewer.md](.claude/agents/spec-reviewer.md) | Read, Grep, Glob | Nothing |
| Brief-reviewer | [brief-reviewer.md](.claude/agents/brief-reviewer.md) | Read, Grep, Glob | Nothing |
| Builder | [builder.md](.claude/agents/builder.md) | All | Code and docs/technical-decisions.md |
| Code-reviewer | [code-reviewer.md](.claude/agents/code-reviewer.md) | Read, Grep, Glob | Nothing |
| Pressure-tester | [pressure-tester.md](.claude/agents/pressure-tester.md) | Read, Grep, Glob | Nothing |

## Where you step in

The lead stops and asks you on each of these:

1. a Tier 1, scope or reopening question;
2. a spec version waiting for your approval;
3. a second fix-up of one change;
4. a check still red after one fix-up;
5. a failed release step, when the project has one;
6. a usage-limit notice;
7. a push rejected twice.

docs/project.md lists the Tier 1 decisions, such as scope, cost and hosting, that are yours.

## Quick start

Prerequisites, with the versions this kit was tested on:

- Claude Code 2.1.348
- git 2.50
- GitHub CLI (gh) 2.103, signed in with `gh auth login`
- Node.js 22 or later (tested on 22 in CI)
- gitleaks 8.19 or later (tested on 8.30.1)
- macOS, Linux or WSL2, for the sandbox. Linux and WSL2 also need bubblewrap and socat.

Steps:

1. Create your repository from the template, or use GitHub's "Use this template" button:
   `gh repo create <your-repo> --template manishsingh0/software-factory-kit --private --clone`
2. `cd <your-repo> && sh scripts/setup.sh`. It switches on the git hooks and checks your tools.
3. Fill in [docs/project.md](docs/project.md) and replace the title of this README. Commit and push both: `git add -A && git commit -m "Describe the project" && git push`.
4. Keep [LICENSE](LICENSE): it holds the kit's copyright and permission notice. If you want your own code under another licence, put that in a separate file.
5. Start the lead: `claude --agent lead`. Use one session per change.
6. Send a first message like this: "Run plan item 1, bootstrap, for a [one-line description of your app]."
7. Optional: `sh scripts/protect-main.sh` adds GitHub rulesets to main. See [Safety layers](docs/how-it-works.md#safety-layers).

### Add the kit to a repo that has code

Use these steps in place of steps 1 to 6.

1. Check three things first:
   - The default branch is `main`, the one name the kit uses. If yours has another name, rename it on GitHub and in your clone.
   - The lead saves its notes straight to `main`, often. So GitHub must let each person push there, and allow merge commits. If a push to `main` publishes your project, make publishing skip Markdown-only changes, or accept it.
   - `gitleaks git --redact -v .` finds no secret, because CI scans the whole history. Replace each real secret at its source. Then list the fingerprint gitleaks prints in `.gitleaksignore`.
2. Commit and push your work. Run `git switch main` and `git pull`, then switch to a new branch. In the repo's top folder, copy the kit's files in. This replaces no file of yours, and lists each one it kept:

   ```sh
   kit=$(mktemp -d) &&
   git clone --depth 1 https://github.com/manishsingh0/software-factory-kit.git "$kit" &&
   git -C "$kit" ls-files -- ':!README.md' ':!LICENSE' | while IFS= read -r f; do
     if [ -e "$f" ] || [ -L "$f" ]; then echo "kept yours: $f"
     else mkdir -p "$(dirname "$f")" && cp -p "$kit/$f" "$f"; fi
   done &&
   cp "$kit/LICENSE" LICENSE-software-factory-kit
   ```

3. Settle each file it kept. `echo "$kit"` prints the folder that holds the kit's version.

   | File | What to do |
   |---|---|
   | AGENTS.md | Put the kit's text first, and yours below it |
   | CLAUDE.md | Add the line `@AGENTS.md` at the top |
   | .gitignore | Add the kit's blocks for secrets, Claude Code local files and `.review/`. Remove any line that hides a kit file, such as `.claude/` |
   | .env.example, .gitattributes | Keep yours |
   | .claude/settings.json | Use the kit's. Its tests check the allowed commands and hosts |
   | Any other file | Rename yours, update what calls it, and copy the kit's in |

4. Note the checks that Husky, or any other tool that installs git hooks, runs. Then remove the tool: it can switch off the kit's hooks, the secret scan included. Bootstrap moves its checks into `scripts/check-fast`.
5. Leave the kit's files out of your own test runner, linter, formatter and published docs site. Vitest, for example, picks up `tests/kit/` and fails.
6. Run `sh scripts/setup.sh` and fill in [docs/project.md](docs/project.md). Commit, push the branch and merge it with a pull request. Then run `git switch main` and `git pull`.
7. Start the lead with `claude --agent lead`, and send: "Run plan item 1, bootstrap. This repo already has code." Add the checks you noted in step 4.

### Work as a team

The kit suits two or three people who trust each other. Each works in their own clone, with their own lead.

1. Each person runs `sh scripts/setup.sh` once in their clone.
2. In docs/project.md, section 9, write that the project has a team, and name one owner by their git `user.name`. Only the owner approves specs and makes Tier 1 decisions.

One risk stays: a person who skips `sh scripts/setup.sh` can push code straight to `main`, and CI checks it only afterwards. `scripts/protect-main.sh` stops that for everyone but repository admins. It also stops a non-admin's lead from saving its notes.

## Folder map

| Path | What it's for |
|---|---|
| [README.md](README.md) | This page |
| [LICENSE](LICENSE) | The MIT licence |
| [AGENTS.md](AGENTS.md) | The contract every agent follows |
| [CLAUDE.md](CLAUDE.md) | One line that imports AGENTS.md into Claude Code |
| [.env.example](.env.example) | Placeholder environment variables; copy to `.env` |
| [.gitignore](.gitignore) | Secrets, OS and editor files, build output |
| [.gitattributes](.gitattributes) | Line endings and binary types |
| [.claude/settings.json](.claude/settings.json) | The command guard hook, deny and ask rules, sandbox and attribution settings |
| [.claude/hooks/command-guard.mjs](.claude/hooks/command-guard.mjs) | Refuses risky shell commands |
| [.claude/agents/lead.md](.claude/agents/lead.md) | The lead role |
| [.claude/agents/spec-writer.md](.claude/agents/spec-writer.md) | The spec-writer role |
| [.claude/agents/spec-reviewer.md](.claude/agents/spec-reviewer.md) | The spec-reviewer role |
| [.claude/agents/brief-reviewer.md](.claude/agents/brief-reviewer.md) | The brief-reviewer role |
| [.claude/agents/builder.md](.claude/agents/builder.md) | The builder role |
| [.claude/agents/code-reviewer.md](.claude/agents/code-reviewer.md) | The code-reviewer role |
| [.claude/agents/pressure-tester.md](.claude/agents/pressure-tester.md) | The pressure-tester role |
| [.githooks/pre-commit](.githooks/pre-commit) | Secret scan, copy check, then `scripts/check-fast` |
| [.githooks/commit-msg](.githooks/commit-msg) | Subject length and AI attribution lines |
| [.githooks/pre-merge-commit](.githooks/pre-merge-commit) | Runs pre-commit for merge commits |
| [.githooks/pre-push](.githooks/pre-push) | Refuses code pushed straight to main |
| [scripts/protect-main.sh](scripts/protect-main.sh) | Optional: applies the rulesets to main |
| [scripts/setup.sh](scripts/setup.sh) | Switches on the hooks and checks your tools |
| [scripts/check](scripts/check) | The full check; a placeholder until bootstrap |
| [scripts/check-fast](scripts/check-fast) | The per-commit check; runs only `scripts/kit-tests-fast` until bootstrap |
| [scripts/kit-tests-fast](scripts/kit-tests-fast) | The kit's own tests for a commit; runs the slow ones only when a file they depend on changed |
| [docs/project.md](docs/project.md) | The one file you fill in |
| [docs/how-it-works.md](docs/how-it-works.md) | The flow of one change, with a diagram |
| [docs/plan.md](docs/plan.md) | The ordered plan, starting with bootstrap |
| [docs/decisions.md](docs/decisions.md) | Status, open and closed decisions |
| [docs/failures.md](docs/failures.md) | Failures that changed a rule |
| [docs/glossary.md](docs/glossary.md) | One definition per term |
| [docs/technical-decisions.md](docs/technical-decisions.md) | The agents' technical choices, with reasons |
| [docs/specs/README.md](docs/specs/README.md) | The spec status table |
| [docs/specs/spec-template.md](docs/specs/spec-template.md) | The spec template |
| [docs/briefs/brief-template.md](docs/briefs/brief-template.md) | The brief template |
| [.github/pull_request_template.md](.github/pull_request_template.md) | The five evidence parts |
| [.github/workflows/check.yml](.github/workflows/check.yml) | CI: kit tests, secret scan, project check |
| [.github/rulesets/main-history.json](.github/rulesets/main-history.json) | Ruleset: no deleting or force-pushing main |
| [.github/rulesets/main-pull-request.json](.github/rulesets/main-pull-request.json) | Ruleset: pull request and CI for main |
| [tests/kit/command-guard.test.mjs](tests/kit/command-guard.test.mjs) | Tests for the command guard |
| [tests/kit/githooks.test.mjs](tests/kit/githooks.test.mjs) | Tests for the git hooks |
| [tests/kit/wiring.test.mjs](tests/kit/wiring.test.mjs) | Checks settings and agent files |

## Adapting it

- **Models per role.** Each agent file sets `model: opus`; change it to `sonnet`, `haiku` or a full model ID. After a usage-limit notice, tell the lead which fallback model to pass.
- **Coverage floor, licence policy and Tier 1 list.** docs/project.md, sections 7, 6 and 5.
- **Attribution.** The commit-msg hook refuses Claude attribution lines, and `.claude/settings.json` sets `"attribution"` to empty values. Keep that form: `"attribution": false` makes older versions skip the whole file, guard included.
- **Guard, deny rules and sandbox.** [Safety layers](docs/how-it-works.md#safety-layers) says what each covers. Keep the deny rules in their order.
- **Guardrails and written rules.** The sandbox keeps `.githooks/` and Claude Code's own settings, hooks and agent files read-only for shell commands. `.github/` and `docs/project.md` stay written rules that the pressure-tester checks: bootstrap edits the CI workflow, so the sandbox can't block `.github/`. An Edit of any of those three paths asks you first. [Guardrails and written rules](docs/how-it-works.md#guardrails-and-written-rules) lists each boundary.

## Costs and limits

- `.claude/settings.json` pre-allows the routine commands: `git` status, diff, log, show, add, commit, switch, fetch and pull; `git rebase origin/main` and `--continue`; `git push origin` and `git ls-remote origin`; `gh pr` create, view, edit, checks and merge; `node --test`; and `sh scripts/check`, `sh scripts/check-fast` and `sh scripts/setup.sh`. The guard still runs before each. For any other command, your permission mode decides. In auto mode, the default for a terminal session when it's available, a classifier model approves or blocks it, usually without asking you. In manual mode, Claude Code asks you, apart from built-in read-only commands such as `ls`, `cat` and `grep` inside the project. In both modes, ask rules still ask you and deny rules still block.
- Sandboxed commands, your own tests included, can't read `.env` files, `.env.example` included. Run work that needs real secrets outside Claude Code. The guard also refuses a few safe commands, such as `cp .env.example .env`; run those yourself.
- The sandbox's network allowlist holds github.com, plus the package registry hosts bootstrap adds. For another host, manual mode asks you, and in auto mode the classifier can approve it for one command. To refuse other hosts with no prompt, see [Safety layers](docs/how-it-works.md#safety-layers), item 3.
- Sandboxed commands see each variable exported in the shell that starts Claude Code, tokens included. [Known limits](docs/how-it-works.md#known-limits), item 8, says how to hide one.
- The guard refuses `git commit` and `git push` until `sh scripts/setup.sh` has switched the hooks on.
- Some commands go to you to run in your own shell: a push of a branch that changes `.githooks/`, and a switch across Claude Code's read-only files. Rebase resumes run in the sandbox. The lead asks you each time. [Commands you run](docs/how-it-works.md#commands-you-run) says what to check first.
- Every role runs a large model at high effort. One behaviour change takes 7 subagent runs when reviews find nothing, and 13 with one spec fix, one round of review fixes and one build fix-up.
- The method can't rescue a vague spec.
- Tested on macOS only; the CI workflow targets Ubuntu.

## Licence and upkeep

MIT. See [LICENSE](LICENSE). Maintained as time allows.

Not affiliated with or endorsed by Anthropic.
