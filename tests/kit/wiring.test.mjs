// Checks that the guardrails are wired: the command guard runs on every
// Bash call, the reviewers stay read-only, and each role in AGENTS.md has
// its agent file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'node:path';

const KIT = fileURLToPath(new URL('../..', import.meta.url));
const read = (path) => readFileSync(join(KIT, path), 'utf8');

function frontmatter(path) {
  const m = read(path).match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(m, `${path} has no frontmatter`);
  return Object.fromEntries(
    m[1].split('\n').map((line) => {
      const at = line.indexOf(':');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
}

test('settings.json runs the command guard on every Bash call', () => {
  const settings = JSON.parse(read('.claude/settings.json'));
  const entries = settings.hooks?.PreToolUse ?? [];
  const bash = entries.filter((e) => e.matcher === 'Bash');
  assert.equal(bash.length, 1, 'one PreToolUse entry with matcher Bash');
  const guard = bash[0].hooks.find((h) => h.type === 'command' && h.command === 'node "$CLAUDE_PROJECT_DIR"/.claude/hooks/command-guard.mjs');
  assert.ok(guard, 'the guard hook is wired');
  // A guard that crashes must block the command, not let it through.
  assert.equal(guard.onFailure, 'block');
  assert.ok(existsSync(join(KIT, '.claude/hooks/command-guard.mjs')));
});

test('settings.json pre-allows the routine commands of the flow', () => {
  const allow = JSON.parse(read('.claude/settings.json')).permissions?.allow ?? [];
  const expected = [
    ...['status', 'diff', 'log', 'show', 'add', 'commit', 'switch', 'fetch', 'pull'].map((c) => `Bash(git ${c} *)`),
    'Bash(git rebase origin/main)',
    'Bash(git rebase --continue)',
    'Bash(git push origin *)',
    'Bash(git ls-remote origin *)',
    ...['create', 'view', 'edit', 'checks', 'merge'].map((c) => `Bash(gh pr ${c} *)`),
    'Bash(node --test *)',
    'Bash(sh scripts/check)',
    'Bash(sh scripts/check-fast)',
    'Bash(sh scripts/setup.sh)',
  ];
  assert.deepEqual([...allow].sort(), [...expected].sort());
});

// Edit rules cover every built-in tool that edits files. A leading "/"
// anchors the path at the project folder in project settings.
test('gap 6: settings.json asks the owner before each edit of a protected path', () => {
  const ask = JSON.parse(read('.claude/settings.json')).permissions?.ask ?? [];
  for (const rule of ['Edit(/.githooks/**)', 'Edit(/.github/**)', 'Edit(/docs/project.md)']) {
    assert.ok(ask.includes(rule), `ask holds ${rule}`);
  }
});

test('settings.json keeps .env files unreadable and .env.example readable', () => {
  const deny = JSON.parse(read('.claude/settings.json')).permissions?.deny ?? [];
  for (const tool of ['Read', 'Edit']) {
    const env = '.e' + 'nv';
    const rules = [`${tool}(${env})`, `${tool}(${env}.*)`, `${tool}(*${env})`, `${tool}(${env}rc)`, `${tool}(!${env}.example)`, `${tool}(*.pem)`, `${tool}(*.key)`];
    for (const rule of rules) assert.ok(deny.includes(rule), `deny holds ${rule}`);
    // A negation carves out only from the rules listed before it.
    assert.ok(deny.indexOf(`${tool}(!${env}.example)`) > deny.indexOf(`${tool}(${env}.*)`));
    assert.ok(deny.indexOf(`${tool}(!${env}.example)`) > deny.indexOf(`${tool}(*${env})`));
  }
});

test('.gitignore keeps the secret files out of git', () => {
  const lines = read('.gitignore').split('\n');
  const env = '.e' + 'nv';
  for (const name of [env, `${env}.*`, `*${env}`, `${env}rc`, '*.pem', '*.key']) assert.ok(lines.includes(name), `.gitignore lists ${name}`);
  assert.ok(lines.includes(`!${env}.example`));
  // A pattern such as "* [0-9]" would hide a real file like "Week 3.md";
  // pre-commit refuses numbered copies instead.
  assert.equal(lines.some((l) => /^\* \[0-9\]/.test(l)), false, 'no numbered-copy pattern');
});

// Claude Code loads CLAUDE.local.md beside CLAUDE.md: the owner's private
// notes, which git must never stage.
test('.gitignore keeps CLAUDE.local.md out of git, with the Claude Code local files', () => {
  const blocks = read('.gitignore').split(/\n\s*\n/).map((b) => b.split('\n'));
  const block = blocks.find((lines) => lines[0] === '# Claude Code local files');
  assert.ok(block, '.gitignore has the Claude Code local files block');
  assert.ok(block.includes('CLAUDE.local.md'), 'the block lists CLAUDE.local.md');
});

test('every git hook exists, is executable, and is checked by setup.sh and listed in the README', () => {
  const setup = read('scripts/setup.sh');
  const readme = read('README.md');
  for (const hook of ['pre-commit', 'commit-msg', 'pre-merge-commit', 'pre-push']) {
    const path = `.githooks/${hook}`;
    assert.ok(existsSync(join(KIT, path)), `${path} exists`);
    assert.ok(statSync(join(KIT, path)).mode & 0o100, `${path} is executable`);
    assert.ok(setup.includes(path), `setup.sh checks ${path}`);
    assert.ok(readme.includes(`[${path}](${path})`), `README lists ${path}`);
  }
});

test('the pull request template holds the five evidence parts and no pre-printed review line', () => {
  const t = read('.github/pull_request_template.md');
  assert.equal(t.includes('Reviewed by'), false);
  assert.equal((t.match(/^## [1-5]\. /gm) ?? []).length, 5);
});

test('no kit file tells an agent to grep with excludes that miss .envrc', () => {
  const env = '.e' + 'nv';
  const twoForm = `--exclude='${env}' --exclude='${env}.*'`;
  const files = ['README.md', 'AGENTS.md', 'docs/briefs/brief-template.md', '.claude/hooks/command-guard.mjs',
    ...['lead', 'spec-writer', 'spec-reviewer', 'brief-reviewer', 'builder', 'code-reviewer', 'pressure-tester'].map((n) => `.claude/agents/${n}.md`)];
  for (const f of files) assert.equal(read(f).includes(twoForm), false, `${f} uses the two-exclude form`);
});

test('settings.json turns off AI attribution with the object form', () => {
  const settings = JSON.parse(read('.claude/settings.json'));
  assert.deepEqual(settings.attribution, { commit: '', pr: '', sessionUrl: false });
});

test('every reviewer has exactly the tools Read, Grep and Glob', () => {
  for (const name of ['spec-reviewer', 'brief-reviewer', 'code-reviewer', 'pressure-tester']) {
    const tools = frontmatter(`.claude/agents/${name}.md`).tools;
    assert.deepEqual(tools.split(',').map((t) => t.trim()).sort(), ['Glob', 'Grep', 'Read'], name);
  }
});

test('the lead and the builder inherit every tool', () => {
  for (const name of ['lead', 'builder']) {
    assert.equal(frontmatter(`.claude/agents/${name}.md`).tools, undefined, name);
  }
});

test('every agent file in the AGENTS.md roles table exists and names its role', () => {
  const roles = read('AGENTS.md').split('## 9. Roles')[1].split('\n## ')[0];
  const files = [...roles.matchAll(/^\| [^|]+ \| (\.claude\/agents\/[\w-]+\.md)/gm)].map((m) => m[1]);
  assert.equal(files.length, 7, 'seven roles');
  for (const file of files) {
    assert.ok(existsSync(join(KIT, file)), `${file} exists`);
    assert.equal(frontmatter(file).name, file.match(/([\w-]+)\.md$/)[1]);
  }
});

// The two rulesets for main, and the script that applies them.
const RULESETS = ['.github/rulesets/main-history.json', '.github/rulesets/main-pull-request.json'];

test('ruleset A blocks deletion and force pushes on main, with no bypass', () => {
  const a = JSON.parse(read(RULESETS[0]));
  assert.equal(a.target, 'branch');
  assert.equal(a.enforcement, 'active');
  assert.deepEqual(a.conditions.ref_name.include, ['refs/heads/main']);
  assert.deepEqual(a.bypass_actors, []);
  assert.deepEqual(a.rules.map((r) => r.type).sort(), ['deletion', 'non_fast_forward']);
});

test('ruleset B requires a pull request and the CI jobs, with repository admins as bypass', () => {
  const b = JSON.parse(read(RULESETS[1]));
  assert.deepEqual(b.conditions.ref_name.include, ['refs/heads/main']);
  assert.deepEqual(b.bypass_actors, [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }]);
  const pr = b.rules.find((r) => r.type === 'pull_request');
  assert.equal(pr.parameters.required_approving_review_count, 0);
  const checks = b.rules.find((r) => r.type === 'required_status_checks');
  const jobs = [...read('.github/workflows/check.yml').matchAll(/^ {4}name: (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(checks.parameters.required_status_checks.map((c) => c.context).sort(), jobs.sort());
});

// protect-main.sh runs against a fake gh that logs each call. FAKE_VIEW is
// what "gh repo view" prints; FAKE_USER is "login plan" for "gh api user";
// FAKE_ORG_PLAN is the plan "gh api orgs/<org>" shows, often empty;
// FAKE_EXISTING lists ruleset names already on the repo; FAKE_POST_FAIL
// makes each POST fail with that text.
function runProtect({ view, user = 'owner pro', orgPlan = '', existing = '', postFail = '' }) {
  const dir = mkdtempSync(join(tmpdir(), 'kit-protect-'));
  try {
    mkdirSync(join(dir, 'bin'));
    const log = join(dir, 'gh.log');
    writeFileSync(join(dir, 'bin', 'gh'), [
      '#!/bin/sh',
      'echo "$*" >> "$FAKE_LOG"',
      'case "$1 $2" in',
      '  "repo view") echo "$FAKE_VIEW";;',
      '  "api --method") if [ -n "$FAKE_POST_FAIL" ]; then echo "$FAKE_POST_FAIL" >&2; exit 1; fi; echo "{}";;',
      '  "api repos/"*) printf "%s\\n" "$FAKE_EXISTING";;',
      '  "api orgs/"*) echo "$FAKE_ORG_PLAN";;',
      '  "api user") echo "$FAKE_USER";;',
      'esac',
      '',
    ].join('\n'));
    chmodSync(join(dir, 'bin', 'gh'), 0o755);
    const r = spawnSync('sh', ['scripts/protect-main.sh'], {
      cwd: KIT,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FAKE_LOG: log, FAKE_VIEW: view, FAKE_USER: user, FAKE_ORG_PLAN: orgPlan, FAKE_EXISTING: existing, FAKE_POST_FAIL: postFail },
    });
    return { ...r, log: existsSync(log) ? readFileSync(log, 'utf8') : '' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('protect-main.sh posts both rulesets for an admin', () => {
  const r = runProtect({ view: 'owner/repo PUBLIC ADMIN' });
  assert.equal(r.status, 0, r.stderr);
  for (const f of RULESETS) assert.match(r.log, new RegExp(`api --method POST repos/owner/repo/rulesets --input ${f}`));
});

test('protect-main.sh refuses without admin rights and posts nothing', () => {
  const r = runProtect({ view: 'owner/repo PUBLIC WRITE' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /admin/);
  assert.doesNotMatch(r.log, /--method POST/);
});

test('protect-main.sh refuses a private repo on the Free plan before posting', () => {
  const r = runProtect({ view: 'owner/repo PRIVATE ADMIN', user: 'owner free' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /public.*Pro, Team or Enterprise/);
  assert.doesNotMatch(r.log, /--method POST/);
});

test('protect-main.sh refuses a private repo of an organization on the Free plan', () => {
  const r = runProtect({ view: 'acme/repo PRIVATE ADMIN', user: 'someone pro', orgPlan: 'free' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /public.*Pro, Team or Enterprise/);
});

test('protect-main.sh posts for a private repo on a paid plan', () => {
  const r = runProtect({ view: 'owner/repo PRIVATE ADMIN', user: 'owner pro' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.log, /--method POST/);
});

test('protect-main.sh explains the plan limit when GitHub refuses the ruleset', () => {
  const r = runProtect({ view: 'acme/repo PRIVATE ADMIN', user: 'someone free', orgPlan: '', postFail: 'Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /public.*Pro, Team or Enterprise/);
});

test('protect-main.sh skips a ruleset that already exists', () => {
  const a = JSON.parse(read(RULESETS[0])).name;
  const r = runProtect({ view: 'owner/repo PUBLIC ADMIN', existing: a });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.log, new RegExp(`--input ${RULESETS[0]}`));
  assert.match(r.log, new RegExp(`--input ${RULESETS[1]}`));
});

test('the README folder map lists the rulesets and protect-main.sh', () => {
  const readme = read('README.md');
  for (const path of [...RULESETS, 'scripts/protect-main.sh']) assert.ok(readme.includes(`[${path}](${path})`), `README lists ${path}`);
});

test('settings.json requires the sandbox as an extra layer', () => {
  const sandbox = JSON.parse(read('.claude/settings.json')).sandbox;
  assert.equal(sandbox.enabled, true);
  assert.equal(sandbox.failIfUnavailable, true);
  // Without this, a matching allow rule approves an unsandboxed retry with no prompt.
  assert.equal(sandbox.allowUnsandboxedCommands, false);
  assert.equal(sandbox.autoAllowBashIfSandboxed, false);
  assert.deepEqual(sandbox.network.allowedDomains, ['github.com']);
  assert.deepEqual([...sandbox.excludedCommands].sort(), [
    'gh pr create *', 'gh pr edit *', 'gh pr view *', 'gh pr checks *', 'gh pr merge *',
    'git fetch *', 'git pull *', 'git push *', 'git ls-remote origin *',
  ].sort());
  const env = '.e' + 'nv';
  const denied = sandbox.credentials.files.filter((f) => f.mode === 'deny').map((f) => f.path);
  for (const name of [env, `${env}.*`, `*${env}`, `${env}rc`]) {
    assert.ok(denied.includes(`./${name}`), `sandbox denies ./${name}`);
    assert.ok(denied.includes(`./**/${name}`), `sandbox denies ./**/${name} at any depth`);
  }
});

test('gap 5: the sandbox denies key files as it denies .env files', () => {
  const files = JSON.parse(read('.claude/settings.json')).sandbox.credentials.files;
  const denied = files.filter((f) => f.mode === 'deny').map((f) => f.path);
  for (const name of ['*.pem', '*.key']) {
    assert.ok(denied.includes(`./${name}`), `sandbox denies ./${name}`);
    assert.ok(denied.includes(`./**/${name}`), `sandbox denies ./**/${name} at any depth`);
  }
});

// No sandboxed command writes .githooks/, so a moved origin/main ref
// gains nothing. "./" ties the path to the project root, so kit tests may
// still write .githooks/ in temporary repos. .github/ stays writable:
// bootstrap edits the CI workflow.
test('gap 3: the sandbox denies writes to the project .githooks/ only', () => {
  const sandbox = JSON.parse(read('.claude/settings.json')).sandbox;
  assert.deepEqual(sandbox.filesystem?.denyWrite, ['./.githooks']);
});

// The guard sends some commands to the owner with one phrase. The lead and
// the builder each say, by that phrase, what to do with such a command.
test('gap 3: the lead and the builder handle each command the guard sends to the owner', () => {
  const phrase = 'ask the owner to run';
  assert.ok(read('.claude/hooks/command-guard.mjs').includes(`Instead: ${phrase}`));
  for (const path of ['.claude/agents/lead.md', '.claude/agents/builder.md']) {
    assert.ok(read(path).includes(`"${phrase}"`), `${path} names the phrase`);
  }
  // After a merge the lead switches to main; on some branches the owner runs it.
  assert.match(read('.claude/agents/lead.md'), /^12\. .*\.claude\/settings\.json.*the owner runs it/m);
});

test('protect-main.sh is not pre-allowed', () => {
  const allow = JSON.parse(read('.claude/settings.json')).permissions?.allow ?? [];
  assert.equal(allow.some((rule) => rule.includes('protect-main')), false);
});

// Review IDs live only in gitignored notes, so a kit file that cites one
// points an adopter at nothing. Comments and messages state the reason.
const REVIEW_ID = /\bR[0-9]+-[A-Za-z]+[0-9]+\b|review findings? R[0-9]/;

// The scan covers a fixed list, not whole folders: an adopter may add a
// file anywhere, even in .claude/agents/ or tests/kit/. The list holds the
// rule files the lead edits only within the kit's rules, and each shipped
// file that no step of the flow fills in. Left out: README.md and
// scripts/check and check-fast, which the adopter and bootstrap fill in;
// every other docs/ file, the two templates included, which ships for the
// lead and the owner to fill in or copy; .claude/settings.json
// and .github/workflows/check.yml, which bootstrap edits.
const REVIEW_ID_SCANNED = [
  'AGENTS.md',
  'CLAUDE.md',
  'docs/how-it-works.md',
  ...['lead', 'spec-writer', 'spec-reviewer', 'brief-reviewer', 'builder', 'code-reviewer', 'pressure-tester'].map((n) => `.claude/agents/${n}.md`),
  '.claude/hooks/command-guard.mjs',
  ...['pre-commit', 'commit-msg', 'pre-merge-commit', 'pre-push'].map((h) => `.githooks/${h}`),
  ...['command-guard', 'githooks', 'wiring'].map((t) => `tests/kit/${t}.test.mjs`),
  'scripts/kit-tests-fast',
  'scripts/setup.sh',
  'scripts/protect-main.sh',
  '.github/pull_request_template.md',
  ...RULESETS,
];

// Secret files are never read, not even to scan them.
const SECRET_FILE = new RegExp(`(^\\.e${'nv'})|(\\.e${'nv'}$)|\\.(pem|key)$`, 'i');

function reviewIdHits(root) {
  const paths = REVIEW_ID_SCANNED.filter((path) => !SECRET_FILE.test(basename(path)));
  return paths.filter((path) => REVIEW_ID.test(readFileSync(join(root, path), 'utf8')));
}

test('no kit file cites a review ID', () => {
  assert.equal(REVIEW_ID_SCANNED.length, 24);
  // A renamed kit file fails here, so the list is kept current.
  for (const path of REVIEW_ID_SCANNED) assert.ok(existsSync(join(KIT, path)), `${path} exists`);
  assert.deepEqual(REVIEW_ID_SCANNED.filter((path) => SECRET_FILE.test(basename(path))), []);
  assert.deepEqual(reviewIdHits(KIT), []);
});

test("an adopter's own file never fails the review-ID scan, and a kit rule file still does", () => {
  // Built in parts, so this file's own text holds no review ID.
  const probe = `Our robot is R${2}-D${2}.\n`;
  const dir = mkdtempSync(join(tmpdir(), 'kit-review-id-'));
  try {
    for (const path of REVIEW_ID_SCANNED) {
      mkdirSync(join(dir, dirname(path)), { recursive: true });
      writeFileSync(join(dir, path), read(path));
    }
    // An adopter's files, in docs/ and beside the kit's own agents and tests.
    for (const path of ['docs/robot.md', '.claude/agents/robot.md', 'tests/kit/robot.test.mjs']) {
      writeFileSync(join(dir, path), probe);
    }
    assert.deepEqual(reviewIdHits(dir), []);
    writeFileSync(join(dir, 'AGENTS.md'), `${read('AGENTS.md')}${probe}`);
    assert.deepEqual(reviewIdHits(dir), ['AGENTS.md']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
