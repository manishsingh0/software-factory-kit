# Plan

Version 1. The lead writes this file.

The lead acts on the next item without asking. A change to the order, the scope or a date is a Tier 1 question: stop 1.

## Phase 1

### 1. Bootstrap

Class: setup. No spec.

1. The lead recommends a stack, with reasons and its mainstream default, against docs/project.md.
2. The owner approves it as decision D1 in docs/decisions.md.
3. The lead writes the build brief.
4. The builder wires `scripts/check` and `scripts/check-fast` for that stack: lint, typecheck, tests, the coverage floor from docs/project.md and a dependency audit. For a web app, `scripts/check` also starts the built app and tests it in a real browser. On macOS that needs the setting in docs/how-it-works.md, known limit 9. The lead asks the owner for it with D1.
5. The brief names the package registry hosts the stack installs from, and the builder adds them to `sandbox.network.allowedDomains` in `.claude/settings.json`. Until then, the allowlist holds only github.com. docs/how-it-works.md, Safety layers item 3, says what happens to other hosts. The brief also names the matching change to the expected host list in `tests/kit/wiring.test.mjs`, with its reason. For a web app, the brief also names the host the test browser downloads from. It names a gitignored folder in the project that holds the browser. If the owner said yes to the setting in known limit 9, the brief names that change too. It names the Chromium mode: `--single-process` in the macOS sandbox, and normal in CI.
6. `scripts/check` runs all the kit's own tests (`node --test "tests/kit/*.test.mjs"`). `scripts/check-fast` keeps running `sh scripts/kit-tests-fast`, and fails when it fails. The project's own test run leaves `tests/kit/` out.
7. The builder makes CI run `scripts/check` for real, so the project check no longer reports "skipped".
8. The change gets a brief, a test-first build, a review and a pressure test, like any other.

In a repo that had code before the kit, these replace steps 1 and 2:

1. The lead keeps the stack. It lists the tests and checks the repo has.
2. It runs them before any change, and shows the owner each test that already fails. Some fail only in the sandbox, which blocks `.env` files, local ports and other hosts. It says which.
3. The owner approves as D1: the checks to connect, what happens to each failing test, and the coverage floor. The floor starts at the measured figure, and the owner sets it in docs/project.md, section 7.

Step 4 then connects what the repo has, and adds only what is missing.

Done when: `scripts/check` exits 0 on a fresh clone, and CI runs it on the bootstrap pull request.

### 2. First feature spec

[The first behaviour change. The lead fills this in after bootstrap, from docs/project.md.]
