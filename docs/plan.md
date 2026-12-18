# Plan

Version 1. The lead writes this file.

The lead acts on the next item without asking. A change to the order, the scope or a date is a Tier 1 question: stop 1.

## Phase 1

### 1. Bootstrap

Class: setup. No spec.

1. The lead recommends a stack, with reasons and its mainstream default, against docs/project.md.
2. The owner approves it as decision D1 in docs/decisions.md.
3. The lead writes the build brief.
4. The builder wires `scripts/check` and `scripts/check-fast` for that stack: lint, typecheck, tests, the coverage floor from docs/project.md and a dependency audit.
5. The brief names the package registry hosts the stack installs from, and the builder adds them to `sandbox.network.allowedDomains` in `.claude/settings.json`. Until then, the allowlist holds only github.com. docs/how-it-works.md, Safety layers item 3, says what happens to other hosts. The brief also names the matching change to the expected host list in `tests/kit/wiring.test.mjs`, with its reason.
6. Both scripts keep running the kit's own tests (`node --test "tests/kit/*.test.mjs"`).
7. The builder makes CI run `scripts/check` for real, so the project check no longer reports "skipped".
8. The change gets a brief, a test-first build, a review and a pressure test, like any other.

Done when: `scripts/check` exits 0 on a fresh clone, and CI runs it on the bootstrap pull request.

### 2. First feature spec

[The first behaviour change. The lead fills this in after bootstrap, from docs/project.md.]
