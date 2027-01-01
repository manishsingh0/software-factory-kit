# Brief template

The lead copies this file to docs/briefs/<plan item>-<short name>.md for each piece of work. Fill each part. Delete what does not apply. The brief-reviewer checks every brief against this file before its subagent starts.

## Header

- Change class: setup, look-only, defect or behaviour change.
- Plan item: its number and name in docs/plan.md.
- Spec: its path and version, from docs/specs/README.md. A setup change writes "none: setup change". A look-only change names the spec it will be recorded in, or "none: no spec yet".
- Sections to read: the spec sections the builder reads.
- Mockup: the path of each mockup for the screens this brief builds or changes, or "none". A new mockup also goes in the write set. List each built look-only change to these screens that the spec does not record yet.
- Branch: the branch name.
- Write set: each path or folder the subagent may change.

## Constraints

1. Test first. Each behaviour has a failing test before its code, and the test names its spec section.
2. The owner runs no step. The brief holds no manual test step.
3. No retry of a flaky test. A flaky test from the last evidence opens this brief, as its first work item.
4. One code commit per work item. Its docs/technical-decisions.md entries go in a docs commit before it.
5. Build for real use: no auth or data shortcut in anything a user touches.
6. Each recursive grep carries `--exclude='.env*'`.
7. This brief stays under 5,000 words. A larger task is split into two briefs.

## Work items

Each work item is a numbered step:

1. Goal: what it achieves, stated as an outcome.
2. Constraints: what limits it.
3. Time estimate.
4. Output: a repo path, or "returned text only".
5. Then: the next item, or "stop and return to the lead".

## Evidence

The builder writes the evidence as the pull request body and returns the same text to the lead. AGENTS.md section 5, step 8, defines the five parts:

1. What a user can now do.
2. Test results: the check output, coverage per package and each review run.
3. The last commit hash and the files changed.
4. Spec deviations.
5. Items not built, each with a reason.

## Notes file

The builder appends each item to `.review/notes-<brief name>.md` (gitignored) as it happens:

1. each flaky test, with its failure text and command;
2. each Tier 2 choice not yet logged;
3. each review finding, with its grade and state.

After a context compaction, the builder reads this brief and the notes file, and rebuilds its evidence from them.

## Spec-writer brief

A brief for the spec-writer replaces the parts above with these:

1. Header: the plan item, the spec path, the version to draft, and the sections in scope. Write set: the spec's path.
2. The change: the owner's words, quoted, and the lead's one-line reading of them.
3. Inputs: the decisions, the path of each mockup or "none", sibling spec sections and code paths the spec-writer reads, and the built look-only changes not yet recorded in this spec.
4. Constraints: no command runs; questions for the owner go in the returned text; under 5,000 words.
5. Return: the draft's path, its version line, a summary of the change and each open question.

## Review record

The brief-reviewer's findings, and what was fixed, logged or rejected, with a reason for each rejection. The builder does not build anything listed here.
