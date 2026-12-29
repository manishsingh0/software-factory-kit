# Spec template

Copy this file to docs/specs/<name>.md. Keep every section. Write "none" in a section that does not apply. Keep sentences under 20 words. Write procedures as numbered steps. Use no analogies.

---

# <Workflow name>

Status: see docs/specs/README.md.
Version: 1.
Approved by: <owner> on <date>. Blank until the owner approves; the lead fills it.

## 1. Purpose

One paragraph: what the workflow does, and for whom.

## 2. Decisions this spec depends on

List each decision ID from docs/decisions.md. An open decision whose outcome would change this spec blocks approval until it closes.

Cite a sibling spec by path and section, never by version. Section numbers are stable: insert a new item as 7.2a, never renumber.

## 3. Roles

Who does each part. Use terms from docs/glossary.md.

## 4. Trigger and end state

Trigger: the event that starts the workflow.
End state: what exists when the workflow is complete.

## 5. Procedure

Numbered steps, one instruction each. Put a caution before the step it applies to.

State what happens on an empty list, a double submit, a partial failure, and a lost or late reply. For that reply, state what the user sees and what repeating the action does. If one does not apply, say why.

## 6. Screens or interfaces

One subsection per screen, endpoint or command. For each: who uses it, each field with its type and validation, each action, and each error message with the field and the fix.

For each screen, name each mockup file in docs/specs/mockups/, or write "Mockup: none". State each difference the build must have from the mockup.

## 7. Data recorded

Each entity and field this workflow creates or changes.

## 8. Out of scope

What this spec does not cover, and where it lives instead.

## 9. Acceptance tests

Numbered. Each test states:

1. what it checks;
2. who runs it (an automated test, or a named role);
3. the sample size, where the test repeats;
4. the pass bar, set before the build. A missed bar is recorded as failed.

## 10. Open questions

Each question for the owner, with a proposed default. Approval waits until this list is empty.

## Change log

- v1, <date>: first version.
