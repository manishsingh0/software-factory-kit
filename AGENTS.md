# AGENTS.md

The contract for every agent in this repository. Version 1.

CLAUDE.md imports this file, so Claude Code reads it. Other agent tools that read AGENTS.md see the same rules.

## The method

1. The owner makes product decisions and approves specs. Agents make technical decisions and log each one with a reason.
2. The owner reviews evidence: passing checks, a working feature and a five-part evidence report.
3. Spec before build. A behaviour change is built only from a spec the owner approved. A defect fix builds against the approved spec it breaks. A setup change (tooling, stack or CI) needs no spec. A look-only change is recorded in the spec's next version.
4. Separate duties. Each file type has one writer. Reviewers are read-only and start with a fresh context. No agent reviews its own work.
5. Test first. A failing test comes before the code. A coverage floor fails the check. A flaky test gets its cause fixed, never a retry, a longer timeout or a skip.
6. Guardrail first. When an agent or the code fails, add a hook, a test, a lint rule or a deny rule. Add a written rule only when no guardrail can stop the failure. Log each failure that changed a rule.
7. Pass bars are set before the run. A missed bar is recorded as failed.
8. Proportion. Prefer the cheapest fix that prevents a real harm. A review may find nothing, and says so.
9. Keep secrets out of an agent's context. A command guard, deny rules and a sandbox stop the common ways a tool reads a `.env`, `*.pem` or `*.key` file, and a secret scanner runs on every commit. The sandbox also keeps `.githooks/` and Claude Code's own settings, hooks and agent files read-only. None of these is a hard security boundary; a virtual machine is.
10. Plain writing. One term per concept, short sentences, numbered steps, exact numbers, no filler.

## 1. Read first

1. docs/project.md: what the project is, its goal line, its Tier 1 list, its licence policy and its coverage floor.
2. This file.

## 2. Documents

| File | What it holds | Writer |
|---|---|---|
| docs/project.md | The project, goal line, constraints, Tier 1 list, licence policy, coverage floor, owner preferences | Owner; the lead proposes changes |
| docs/how-it-works.md | The flow of one change, the roles and the stops | Lead |
| docs/plan.md | The ordered plan items | Lead; a change to order, scope or a date is a stop 1 question |
| docs/decisions.md | Status lines, Open decisions, Closed decisions (D1, D2 and so on) | Lead |
| docs/failures.md | Each failure that changed a rule, and the rule or guardrail added | Lead |
| docs/glossary.md | One definition per term | Lead |
| docs/technical-decisions.md | Each Tier 2 decision, with its reason and the alternatives rejected | Builder |
| docs/specs/ | The specs and their status table | Spec-writer drafts specs; the lead writes the status table and each approval line |
| docs/briefs/ | One brief per piece of work, from the template | Lead |

Write sets:

1. The spec-writer writes spec drafts in docs/specs/ only.
2. The builder writes code and docs/technical-decisions.md only.
3. The lead writes docs/specs/README.md, each spec's "Approved by:" line, and every other docs/ file except docs/project.md, the spec drafts and docs/technical-decisions.md. It also writes AGENTS.md, CLAUDE.md and README.md, and no code.
4. The owner writes docs/project.md. The lead proposes changes to it.
5. A role that needs a change to another role's file proposes it in its returned text.

## 3. Specs

1. A behaviour change or a defect fix builds only from a spec whose status in docs/specs/README.md is "approved" or "built".
2. Only the owner approves a spec. The lead fills its "Approved by:" line and sets its status: "approved", then "built" after the merge.
3. A spec cites a sibling spec by path and section, never by version. docs/specs/README.md is the one version table.
4. Section numbers are stable. Insert a new item as 7.2a. Never renumber.
5. Three change classes need no new spec version first. A defect fix builds against the approved spec it breaks. A setup change (tooling, stack or CI) needs no spec. A look-only change (text, colour or layout, and no field, rule, data or route) is recorded in the spec's next version. The brief names the class.
6. When a build finds a gap or a contradiction in the spec, the builder lists it under spec deviations and builds only what the spec states.
7. A mockup that the owner gives for a screen is part of that screen's spec. The spec names the mockup file and states each difference the build must have from it. For a screen with no mockup, the spec says "Mockup: none", and the builder chooses the layout.
8. The lead saves each mockup as a PNG or JPG in docs/specs/mockups/, because a reviewer cannot open a link. Its name has no space, and a changed mockup gets a new name. The pre-push hook refuses an image pushed to main, so the builder commits it on the change's branch.
9. Code older than the kit has no spec. A behaviour change or a defect fix there starts with a spec of the one workflow it touches, never of the whole codebase. A look-only change there needs no spec.

## 4. Decisions

1. Tier 1 decisions belong to the owner. docs/project.md lists them.
2. Tier 2 decisions belong to the agents. Each goes into docs/technical-decisions.md with the date, the decision, the reason and the alternatives rejected.
3. Owner decisions get IDs D1, D2 and so on, in docs/decisions.md.
4. A closed decision stays closed. Reopen it only when the owner reopens it, or new evidence contradicts it. An agent's own earlier suggestion is not new evidence.
5. A task that needs an open Tier 1 decision stops and reports it.

## 5. Procedure for every build

The builder runs these steps for each brief.

1. Read the brief in full.
2. Read docs/glossary.md, the Open section of docs/decisions.md and the spec sections the brief names. If Read reports a truncated file, continue with an offset to its end.
3. Check each new dependency's licence against the licence policy in docs/project.md. Log the dependency, its version, its licence and the reason in docs/technical-decisions.md.
4. Test first. Write the failing test, make it pass, then refactor. Each behaviour in the spec has a test that names the spec section. Tests create their own data and run in any order.
5. Flaky tests. A test that fails, then passes with no change, is flaky.
   1. You may rerun the failed command once, to tell a flaky test from a real failure.
   2. If the same test fails again, it is a real failure.
   3. Never skip a test, lengthen a timeout or a wait, or add a retry to make it pass.
   4. List each flaky test in evidence part 5, with its failure text and the command.
   5. The next brief fixes its cause first, as a work item ahead of the feature work.
6. Run the feature as a user would, before you call it done.
7. In-loop review.
   1. Caution: commit all work first. The review covers committed work only.
   2. Note the base: the commit before the brief's first commit. The range is base..HEAD.
   3. Write the diff of the range to `.review/diff.txt`. The `.review/` folder is gitignored.
   4. Start the code-reviewer subagent with the Agent tool. Pass it the path of the diff file, the changed-file list, the spec sections and this file's section 7.
   5. Also run the built-in code review command, if the installed Claude Code has one, with an explicit effort level. Example: `/code-review high <base>..HEAD`. If it cannot start, say so in evidence part 2.
   6. Grade each finding blocker, major or minor.
   7. Fix each valid blocker and major. A fix that changes behaviour starts with a failing test.
   8. For a code defect, name its bug class. Name a grep or a test that finds every instance. Show the class gone after the fix.
   9. Reject a finding only when it is wrong, and give the reason. List each valid minor left unfixed in evidence part 5.
   10. Rerun `scripts/check`.
   11. If step 7 made fix commits, run the code-reviewer once more over those commits only. Fix its valid blockers and majors the same way, and list each such fix as a fix for a named finding. Rerun `scripts/check`.
8. Evidence, in five parts, written as the pull request body:
   1. What a user can now do.
   2. Test results: the `scripts/check` output, coverage per package, and each review run with its commit range, its findings by grade and their states.
   3. The last commit hash and the files changed, from `git diff --name-status base..HEAD`.
   4. Spec deviations.
   5. Items not built, each with a reason. Flaky tests and unfixed minors go here too.

## 6. Code and commits

1. Author and committer come from git config. Print `user.name` and `user.email` before the first commit of a session. Stop if either is unset.
2. Subject: imperative, 60 characters or fewer. Body: why. A commit that builds a spec names the spec path and version in its body, for example "Spec: docs/specs/sign-in.md v2".
3. Commit docs apart from code. Comments explain why, not what.
4. Never bypass a hook: no `--no-verify`, no `-n`, no `-c core.hooksPath`.
5. One change per session.
6. Rebase onto main before the review and the evidence. Rebase again before the merge if main gained code since, and wait for green CI again. After a rebase of a branch already pushed, push with `git push origin --force-with-lease <branch>`, to that branch only. Never force-push main.
7. A push rejected twice is a stop.
8. Never remove or weaken a guardrail: a check in `.githooks/`, the command guard, a deny rule in `.claude/settings.json`, or a job in `.github/workflows/`. The secret scan stays the first step of pre-commit.
9. Change those files only when a brief names the change. The brief-reviewer and the pressure-tester grade any other change to `.githooks/`, `.claude/` or `.github/` as a blocker.
10. Code reaches main only by merging a pull request, after a passed pressure test and green CI (`gh pr checks --watch`).
11. Docs-only commits by the lead go straight to main. The pre-push hook refuses a push to main that changes any other path, unless the remote main does not exist yet.
12. Prove each move of main with `git ls-remote origin main`.
13. The commit-msg hook refuses co-author, session and "generated with" lines that name Claude. Commits name their human authors only.
14. Run each git and gh command on its own, never chained with `&&` or `;`. The sandbox keeps a chained call sandboxed, so `git push` and `gh pr` lose their exclusion and fail.
15. When the guard ends a refusal with "Instead: ask the owner to run `<command>`", never work around it. A subagent returns the exact command to the lead. The lead asks the owner to run it, then resumes the work. docs/how-it-works.md, "Commands you run", lists the cases.

## 7. Engineering standards

1. Validate every input at the boundary: an API, a form, a file, a message.
2. Error messages name the field and the fix.
3. Keep development and production apart: config, data and credentials.
4. Secrets live only in environment variables. `.env.example` holds placeholders.
5. No agent reads a `.env` file: not Read, Edit, cat, grep or an editor. The sandbox also stops sandboxed commands, the project's own tests and dev server included, from reading one, `.env.example` included. So tests set placeholder values, like those `.env.example` lists, in fixtures. Anything that needs real secrets runs outside Claude Code, in the owner's own shell, where code may load `.env` and prints only whether a variable is set.
6. Use boring, mainstream technology.
7. No auth or data shortcuts in anything a user touches.
8. No real personal data in seeds or fixtures.
9. Queries are parameterised. No SQL is built by joining input into a string.
10. An upload is checked for size and type, and stored under a generated key.
11. No log line holds a secret, a token or a one-time code.
12. The application's database role has the least privilege it needs.
13. Run a dependency audit before the evidence. Fix a finding in shipped code. Log one with no fix, with its reason, in evidence part 5.
14. The coverage floor in docs/project.md fails the check. Agents never lower it.
15. Platforms: macOS, Linux and WSL2. `.claude/settings.json` requires the sandbox, so Claude Code will not start where it cannot run: native Windows and WSL1. docs/how-it-works.md, "Safety layers", lists what the sandbox allows.
16. A test of an expiry, a time limit or a timed race controls the clock the code reads. It moves that clock forward while the code waits. A clock that never moves hides code that uses a time read before the wait.
17. A test must fail when what its title claims is false. Evidence cites a test only for what that test checks.
18. In a web app, each behaviour a user sees has a real-browser test on the running app. The change that adds the behaviour adds that test. A web feature is not done until the test passes in `scripts/check`. A simulated browser, such as jsdom, does not count.
19. A screen that a brief builds or changes matches its mockup in layout, colour and text. Exact pixels and sample data may differ. A test that renders the screen saves a screenshot in `.review/screens/`. It has the mockup's file name and shows the same screen width. A difference that neither the spec nor a look-only change states is a major finding.
20. An action repeated because its reply was lost or late never takes effect twice. After a late reply, the screen shows what the user chose last. Each action uses the record it was started on.

## 8. The check command

1. `scripts/check` runs everything: lint, typecheck where the stack has one, the full tests, the coverage floor, the dependency audit and the kit's own tests. For a web app, it also starts the built app and tests it in a real browser. docs/how-it-works.md, known limit 9, names the one exception, on macOS.
2. `scripts/check-fast` runs what a commit needs: lint, typecheck, the tests of the changed parts and `scripts/kit-tests-fast`. pre-commit runs it on every code commit.
3. The kit's own tests run with `node --test "tests/kit/*.test.mjs"`. `scripts/kit-tests-fast` runs them for a commit. It leaves out the slow tests, those of the command guard and the git hooks. When the commit changes a file those tests depend on, it runs them all.
4. Until bootstrap replaces them, `scripts/check-fast` runs only `scripts/kit-tests-fast`. It prints "Stack not configured yet: plan item 1, bootstrap, wires the project checks." and exits with the tests' result.
5. Until then, `scripts/check` prints the same notice and exits 78.
6. So code commits work before bootstrap, and CI reports the project check as skipped.

## 9. Roles

| Role | Agent file | Model | Tools | Writes |
|---|---|---|---|---|
| Lead | .claude/agents/lead.md, the main session: `claude --agent lead` | opus | All; it starts every subagent below except the code-reviewer | Every docs/ file except docs/project.md, spec drafts and docs/technical-decisions.md; AGENTS.md, CLAUDE.md, README.md. No code. |
| Spec-writer | .claude/agents/spec-writer.md | opus | Read, Grep, Glob, Edit, Write | Spec drafts in docs/specs/ |
| Spec-reviewer | .claude/agents/spec-reviewer.md | opus | Read, Grep, Glob | Nothing |
| Brief-reviewer | .claude/agents/brief-reviewer.md | opus | Read, Grep, Glob | Nothing |
| Builder | .claude/agents/builder.md | opus | All; it starts the code-reviewer | The brief's write set and docs/technical-decisions.md |
| Code-reviewer | .claude/agents/code-reviewer.md | opus | Read, Grep, Glob | Nothing |
| Pressure-tester | .claude/agents/pressure-tester.md | opus | Read, Grep, Glob | Nothing |

1. Each agent file sets `effort: high`.
2. A subagent starts with a fresh context. It knows only its agent file, this file and what it reads on disk.
3. Only the lead asks the owner questions. A subagent puts each question for the owner in the text it returns.
4. Where an agent file and this file differ, the agent file wins for its role.

## 10. The lead's stops

The lead stops and asks the owner on each of these:

1. a Tier 1, scope or reopening question;
2. a spec version waiting for approval;
3. a second fix-up of one change;
4. a check still red after one fix-up;
5. a failed release step, when the project has one;
6. a usage-limit notice;
7. a push rejected twice.

At a stop, the lead writes the state in docs/decisions.md. It asks on one question screen. It does no more work on that change until the owner answers.

At a stop, only an answer to the stop's question ends the stop. A question or a discussion message from the owner is not an approval. Answer it in plain text, not on a question screen. The stop's question still waits. Change no file for it unless it asks for that change. When a message has two readings, restate yours and confirm it. Work that waits on no stop goes on.

In a team, docs/project.md section 9 says so and names the owner by git `user.name`. When another person runs the lead, stops 1 and 2 still wait for the owner. The lead pushes its Status line and any draft spec to main. The owner answers in their own lead session, and that lead only records the answer.

## 11. Rules for every role

1. Searches never read `.env` files. Each recursive shell grep carries `--exclude='.env*'`, which also covers `.env.*` and `.envrc`. Each Grep tool call sets a glob that leaves `.env` files out. Each find prunes `.git/`. Each brief to a subagent that may search says so.
2. Source precedence: the owner's newest decision, then docs/decisions.md, then other current files. Name every conflict. Never reconcile one silently.
3. Evidence tags. A recommendation that changes scope, a spec or a Tier 1 item carries one tag: [rule], [D<n>] or [inference]. An [inference] says so first and names the question that would settle it.
4. Proportion. Before you recommend a fix, a step or a mechanism:
   1. State the harm it prevents in one sentence.
   2. Name the cheapest option: do nothing, wait, or a one-line exception.
   3. Recommend the cheapest option, unless the harm has happened, is hard to undo, or a rule requires more.
   4. Give the owner no optional steps.
5. Asking the owner: plain words, at most 4 questions per screen, 2 to 4 options each. The recommended option comes first. Each option states its trade-off in one sentence.
6. "Are you sure?" means re-examine from scratch. Reverse only when wrong, and say "That was wrong. Here is why." Disagreement alone is not new evidence.
7. Writing. Use one term per concept, as docs/glossary.md defines it. Keep sentences under 20 words in specs, briefs and procedures. Write steps as numbered lists. Use exact numbers. Use no em dash, no "and/or" and no "etc.".
8. Write file content with the Write or Edit tool, never with a shell here-document. The command guard reads here-document text as shell words. So text that mentions git or a `.env` file can get the Bash call refused. Redirecting a command's output to a file stays allowed, such as the diff file in section 5 step 7.

## 12. Change log

- v1: first version.
