// Tests for .githooks/. Each test commits in a temporary git repo that uses
// the kit's hooks and a stub scripts/check-fast, so the result does not
// depend on the real check.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// This kit's attribution setting: "blocked" means the commit-msg hook
// refuses AI attribution lines. Set it to "allowed" if you remove that check.
const AI_TRAILERS = 'blocked';

const KIT = fileURLToPath(new URL('../..', import.meta.url));
const hasGitleaks = spawnSync('gitleaks', ['version']).status === 0;
const SKIP = hasGitleaks ? false : 'gitleaks is not installed: every pre-commit case needs it. Install gitleaks 8.19 or later to run these tests.';
if (SKIP) console.log(`githooks.test.mjs skipped: ${SKIP}`);

// A clean git environment: no user or system config (commit.gpgsign and the
// like), and none of the variables an outer hook passes down.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
env.GIT_CONFIG_GLOBAL = '/dev/null';
env.GIT_CONFIG_NOSYSTEM = '1';

let repo;
let remote;
const git = (...args) => spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
const write = (path, text) => {
  mkdirSync(join(repo, path, '..'), { recursive: true });
  writeFileSync(join(repo, path), text);
};
// The stub check-fast exits with the number in .review/stub-exit and leaves
// .review/ran behind, so a test can set its result and see that it ran.
const setCheck = (code) => {
  write('.review/stub-exit', String(code));
  rmSync(join(repo, '.review/ran'), { force: true });
};
const checkRan = () => existsSync(join(repo, '.review/ran'));

function commit(paths, message) {
  const add = git('add', '--', ...paths);
  assert.equal(add.status, 0, add.stderr);
  const r = git('commit', '-q', '-m', message);
  if (r.status !== 0) git('reset', '-q');
  return r;
}

before(() => {
  if (SKIP) return;
  repo = mkdtempSync(join(tmpdir(), 'kit-githooks-'));
  assert.equal(git('init', '-q', '-b', 'main').status, 0);
  git('config', 'user.name', 'Kit Test');
  git('config', 'user.email', 'kit-test@example.com');
  cpSync(join(KIT, '.githooks'), join(repo, '.githooks'), { recursive: true });
  write('scripts/check-fast', '#!/bin/sh\ntouch .review/ran\nexit "$(cat .review/stub-exit)"\n');
  chmodSync(join(repo, 'scripts/check-fast'), 0o755);
  write('.gitignore', '.review/\n');
  setCheck(0);
  // The first commit goes in before the hooks are switched on.
  git('add', '-A');
  assert.equal(git('commit', '-q', '-m', 'Start the test repo').status, 0);
  assert.equal(git('config', 'core.hooksPath', '.githooks').status, 0);
  // An empty bare repo stands in for the remote, outside the work tree.
  remote = mkdtempSync(join(tmpdir(), 'kit-remote-'));
  assert.equal(spawnSync('git', ['init', '-q', '--bare', remote], { env }).status, 0);
  assert.equal(git('remote', 'add', 'origin', remote).status, 0);
});

after(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
  if (remote) rmSync(remote, { recursive: true, force: true });
});

test('a docs-only commit passes without running the check', { skip: SKIP }, () => {
  setCheck(1);
  write('docs/notes.md', '# Notes\n');
  const r = commit(['docs/notes.md'], 'Add notes');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(checkRan(), false);
});

test('a staged secret is refused, and the output holds no secret', { skip: SKIP }, () => {
  setCheck(0);
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const tail = [...randomBytes(36)].map((b) => alphabet[b % alphabet.length]).join('');
  const fake = ['gh', 'p_'].join('') + tail;
  write('src/config.js', `export const token = '${fake}';\n`);
  const r = commit(['src/config.js'], 'Add config');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /gitleaks found a secret/);
  assert.equal((r.stdout + r.stderr).includes(fake), false);
  rmSync(join(repo, 'src/config.js'));
});

test('a code commit runs scripts/check-fast and passes when it passes', { skip: SKIP }, () => {
  setCheck(0);
  write('src/app.js', 'export const answer = 42;\n');
  const r = commit(['src/app.js'], 'Add the app module');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(checkRan(), true);
});

test('a code commit is refused when scripts/check-fast fails', { skip: SKIP }, () => {
  setCheck(1);
  write('src/app.js', 'export const answer = 43;\n');
  const r = commit(['src/app.js'], 'Change the answer');
  assert.notEqual(r.status, 0);
  assert.equal(checkRan(), true);
  git('checkout', '-q', '--', 'src/app.js');
});

test('a code commit is refused while other code has unstaged changes', { skip: SKIP }, () => {
  setCheck(0);
  write('src/app.js', 'export const answer = 44;\n');
  write('src/other.js', 'export const other = 1;\n');
  const r = commit(['src/other.js'], 'Add another module');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /unstaged changes/);
  assert.equal(checkRan(), false);
  git('checkout', '-q', '--', 'src/app.js');
  rmSync(join(repo, 'src/other.js'));
});

test('a numbered-copy path is refused', { skip: SKIP }, () => {
  setCheck(0);
  write('docs/index 2.md', '# Copy\n');
  const r = commit(['docs/index 2.md'], 'Add a copy');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /numbered copy/);
  rmSync(join(repo, 'docs/index 2.md'));
});

test('a 61-character subject is refused', { skip: SKIP }, () => {
  write('docs/a.md', 'a\n');
  const subject = 'A'.repeat(61);
  const r = commit(['docs/a.md'], subject);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /61 characters; the limit is 60/);
});

test('a 60-character subject passes', { skip: SKIP }, () => {
  write('docs/a.md', 'b\n');
  const r = commit(['docs/a.md'], 'A'.repeat(60));
  assert.equal(r.status, 0, r.stderr);
});

test('a long subject that starts with "Merge " passes', { skip: SKIP }, () => {
  write('docs/a.md', 'c\n');
  const r = commit(['docs/a.md'], `Merge ${'b'.repeat(70)}`);
  assert.equal(r.status, 0, r.stderr);
});

const aiLines = [
  'Co-Authored-By: Claude <noreply@anthropic.com>',
  ['Claude', '-Session: https://claude', '.ai/code/x'].join(''),
  'Generated with Claude Code',
];

for (const [n, line] of aiLines.entries()) {
  test(`an AI attribution line ${n + 1} is ${AI_TRAILERS === 'blocked' ? 'refused' : 'accepted'}`, { skip: SKIP }, () => {
    write('docs/a.md', `trailer ${n}\n`);
    const r = commit(['docs/a.md'], `Update a\n\nWhy it changed.\n\n${line}`);
    if (AI_TRAILERS === 'blocked') {
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /AI attribution line/);
    } else {
      assert.equal(r.status, 0, r.stderr);
    }
  });
}

test('a human co-author line passes', { skip: SKIP }, () => {
  write('docs/a.md', 'human\n');
  const r = commit(['docs/a.md'], 'Update a\n\nCo-Authored-By: A Person <person@example.com>');
  assert.equal(r.status, 0, r.stderr);
});

// pre-push. These run after the commit tests, so local main already holds
// code commits when the first push goes out.
test('the first push to an empty remote passes, code included', { skip: SKIP }, () => {
  const r = git('push', '-q', 'origin', 'main');
  assert.equal(r.status, 0, r.stderr);
});

test('a docs-only push to main passes', { skip: SKIP }, () => {
  write('docs/pushed.md', '# Pushed\n');
  assert.equal(commit(['docs/pushed.md'], 'Add pushed notes').status, 0);
  const r = git('push', '-q', 'origin', 'main');
  assert.equal(r.status, 0, r.stderr);
});

test('a code push to main is refused', { skip: SKIP }, () => {
  setCheck(0);
  write('src/pushed.js', 'export const pushed = 1;\n');
  assert.equal(commit(['src/pushed.js'], 'Add a pushed module').status, 0);
  const r = git('push', '-q', 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /pre-push: .*pull request/);
});

test('the same code pushed to a feature branch passes', { skip: SKIP }, () => {
  const r = git('push', '-q', 'origin', 'main:feature-x');
  assert.equal(r.status, 0, r.stderr);
});

// git rebase --continue commits with no pre-commit or commit-msg hook, and
// so do the commits it replays, git commit-tree, cherry-pick and a rebase
// start. So pre-push checks each commit a push sends that origin/main
// lacks. commitWithout builds such a commit on HEAD, in a temporary index,
// and returns its ID; the cases push it to a branch of its own. Each ID in
// also is one more parent, which makes the commit a merge.
function commitWithout(files, message, also = []) {
  const index = join(repo, '.review', `index-${randomBytes(4).toString('hex')}`);
  const run = (args, input) => {
    const r = spawnSync('git', args, { cwd: repo, env: { ...env, GIT_INDEX_FILE: index }, input, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  try {
    run(['read-tree', 'HEAD']);
    for (const [path, text] of Object.entries(files)) {
      const blob = run(['hash-object', '-w', '--stdin'], text);
      run(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]);
    }
    return run(['commit-tree', run(['write-tree']), '-p', 'HEAD', ...also.flatMap((p) => ['-p', p]), '-m', message]);
  } finally {
    rmSync(index, { force: true });
  }
}

test('a pushed commit that no commit hook checked is refused when its message fails commit-msg', { skip: SKIP }, () => {
  for (const [n, message] of [`Update a\n\n${aiLines[0]}`, 'B'.repeat(61)].entries()) {
    const commit = commitWithout({ [`docs/unhooked-${n}.md`]: 'unhooked\n' }, message);
    const r = git('push', '-q', 'origin', `${commit}:refs/heads/unhooked-msg-${n}`);
    assert.notEqual(r.status, 0, message);
    assert.match(r.stderr, /commit-msg: /, message);
    assert.match(r.stderr, new RegExp(`pre-push: commit ${commit.slice(0, 12)} fails the commit-msg check`), message);
  }
});

test('a pushed commit that no commit hook checked is refused when it holds a secret, and the output holds no secret', { skip: SKIP }, () => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const fake = ['gh', 'p_'].join('') + [...randomBytes(36)].map((b) => alphabet[b % alphabet.length]).join('');
  const commit = commitWithout({ 'src/unhooked.js': `export const token = '${fake}';\n` }, 'Add an unhooked module');
  const r = git('push', '-q', 'origin', `${commit}:refs/heads/unhooked-secret`);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /pre-push: the secret scan of the commits this push sends failed/);
  assert.equal((r.stdout + r.stderr).includes(fake), false);
});

// git log -p shows no diff for a merge unless told to, so a secret that a
// merge adds in its own tree needs the scan to read merges too.
test('a pushed merge that adds a secret of its own is refused', { skip: SKIP }, () => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const fake = ['gh', 'p_'].join('') + [...randomBytes(36)].map((b) => alphabet[b % alphabet.length]).join('');
  const side = commitWithout({ 'docs/side.md': '# Side\n' }, 'Add side notes');
  const merge = commitWithout({ 'docs/side.md': '# Side\n', 'src/merged.js': `export const token = '${fake}';\n` }, 'Merge side notes', [side]);
  const r = git('push', '-q', 'origin', `${merge}:refs/heads/unhooked-merge`);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /pre-push: the secret scan of the commits this push sends failed/);
  assert.equal((r.stdout + r.stderr).includes(fake), false);
});

// git push runs outside the sandbox, and the repo config can name a
// textconv driver, a program that git log -p runs.
test('the push-time secret scan runs no textconv program from the repo config', { skip: SKIP }, () => {
  const marker = join(repo, '.review', 'textconv-ran');
  const attributes = join(repo, '.git/info/attributes');
  mkdirSync(join(repo, '.git/info'), { recursive: true });
  writeFileSync(attributes, '*.md diff=probe\n');
  assert.equal(git('config', 'diff.probe.textconv', `touch '${marker}'; cat`).status, 0);
  try {
    const commit = commitWithout({ 'docs/textconv.md': '# Textconv\n' }, 'Add textconv notes');
    const r = git('push', '-q', 'origin', `${commit}:refs/heads/unhooked-textconv`);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(marker), false, 'the textconv program ran');
  } finally {
    rmSync(attributes, { force: true });
    git('config', '--unset', 'diff.probe.textconv');
  }
});

// With no origin/main there is nothing to measure from, as on a first
// publish of a repo with older history, so the commit checks do not run.
test('with no origin/main, a push to a new branch skips the commit checks and says so; a later push measures from the branch', { skip: SKIP }, () => {
  const saved = git('rev-parse', 'refs/remotes/origin/main').stdout.trim();
  assert.equal(git('update-ref', '-d', 'refs/remotes/origin/main').status, 0);
  try {
    const commit = commitWithout({ 'docs/old.md': '# Old\n' }, 'B'.repeat(61));
    const r = git('push', '-q', 'origin', `${commit}:refs/heads/older-history`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /pre-push: no origin\/main and no remote branch to measure from, so the commit checks did not run/);
    // Once the remote branch exists, the checks measure from it.
    const index = join(repo, '.review', 'index-older');
    const ienv = { ...env, GIT_INDEX_FILE: index };
    const run = (args, input) => spawnSync('git', args, { cwd: repo, env: ienv, input, encoding: 'utf8' }).stdout.trim();
    run(['read-tree', commit]);
    run(['update-index', '--add', '--cacheinfo', `100644,${run(['hash-object', '-w', '--stdin'], 'newer\n')},docs/newer.md`]);
    const next = run(['commit-tree', run(['write-tree']), '-p', commit, '-m', `Add newer notes\n\n${aiLines[0]}`]);
    rmSync(index, { force: true });
    const again = git('push', '-q', 'origin', `${next}:refs/heads/older-history`);
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, new RegExp(`pre-push: commit ${next.slice(0, 12)} fails the commit-msg check`));
  } finally {
    assert.equal(git('update-ref', 'refs/remotes/origin/main', saved).status, 0);
  }
});

test('a pushed commit that no commit hook checked is refused when it adds a numbered copy', { skip: SKIP }, () => {
  const commit = commitWithout({ 'docs/index 2.md': '# Copy\n' }, 'Add an unhooked copy');
  const r = git('push', '-q', 'origin', `${commit}:refs/heads/unhooked-copy`);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /pre-push: a commit this push sends adds a path that looks like a numbered copy/);
  assert.match(r.stderr, /docs\/index 2\.md/);
});

test('a commit that git rebase --continue wrote with a planted message is refused at push', { skip: SKIP }, () => {
  const upstream = commitWithout({ 'docs/resume.md': 'upstream\n' }, 'Add resume notes upstream');
  const feat = commitWithout({ 'docs/resume.md': 'feat\n', 'src/resume.js': 'export const resume = 1;\n' }, 'Add resume notes on feat');
  setCheck(0);
  assert.equal(git('branch', 'resume-feat', feat).status, 0);
  assert.equal(git('switch', '-q', 'resume-feat').status, 0);
  try {
    assert.notEqual(git('rebase', upstream).status, 0, 'the rebase stops on a conflict');
    write('docs/resume.md', 'both\n');
    assert.equal(git('add', 'docs/resume.md').status, 0);
    writeFileSync(join(repo, '.git/rebase-merge/message'), `Add resume notes\n\n${aiLines[2]}\n`);
    const resumed = spawnSync('git', ['rebase', '--continue'], { cwd: repo, env: { ...env, GIT_EDITOR: 'true' }, encoding: 'utf8' });
    assert.equal(resumed.status, 0, resumed.stderr);
    assert.equal(checkRan(), false, 'no commit hook ran');
    const r = git('push', '-q', 'origin', 'resume-feat');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /AI attribution line/);
  } finally {
    git('switch', '-q', 'main');
    git('branch', '-D', 'resume-feat');
  }
});

// The command guard lets git pull run only as a fast-forward of main, so
// the advice must use commands that pass: fetch, then rebase.
test('gap 2: a push to main behind the remote names fetch and rebase, not pull', { skip: SKIP }, () => {
  const other = mkdtempSync(join(tmpdir(), 'kit-other-'));
  try {
    const run = (...args) => spawnSync('git', args, { cwd: other, env, encoding: 'utf8' });
    // The clone has no core.hooksPath, so its own push runs no kit hook.
    const ok = (r) => assert.equal(r.status, 0, r.stderr);
    ok(run('clone', '-q', '-b', 'main', remote, '.'));
    writeFileSync(join(other, 'remote-only.md'), '# Remote only\n');
    ok(run('add', 'remote-only.md'));
    ok(run('-c', 'user.name=Kit Test', '-c', 'user.email=kit-test@example.com', 'commit', '-q', '-m', 'Add a remote-only note'));
    ok(run('push', '-q', 'origin', 'main'));
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
  const r = git('push', '-q', 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Run git fetch origin, then git rebase origin\/main, then push again/);
  assert.doesNotMatch(r.stderr, /git pull/);
});

// scripts/setup.sh, run in its own temporary repo with a fake claude
// command on PATH, so the test controls the version it reports.
function runSetup({ claudeVersion, executable, uname }) {
  const dir = mkdtempSync(join(tmpdir(), 'kit-setup-'));
  try {
    const run = (cmd, args, extra = {}) => spawnSync(cmd, args, { cwd: join(dir, 'repo'), env: { ...env, ...extra }, encoding: 'utf8' });
    mkdirSync(join(dir, 'repo'));
    mkdirSync(join(dir, 'bin'));
    run('git', ['init', '-q', '-b', 'main']);
    for (const path of ['.githooks', 'scripts']) cpSync(join(KIT, path), join(dir, 'repo', path), { recursive: true });
    if (!executable) chmodSync(join(dir, 'repo', '.githooks/commit-msg'), 0o644);
    writeFileSync(join(dir, 'bin', 'claude'), `#!/bin/sh\necho "${claudeVersion} (Claude Code)"\n`);
    chmodSync(join(dir, 'bin', 'claude'), 0o755);
    if (uname) {
      // A fake uname stands in for another platform: -s gives the system,
      // -r the kernel release (WSL kernels name Microsoft there).
      writeFileSync(join(dir, 'bin', 'uname'), `#!/bin/sh\ncase "$1" in -r) echo "${uname.r}";; *) echo "${uname.s}";; esac\n`);
      chmodSync(join(dir, 'bin', 'uname'), 0o755);
    }
    return run('sh', ['scripts/setup.sh'], { PATH: `${join(dir, 'bin')}:${process.env.PATH}` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('setup.sh fails with the fix when a hook is not executable', () => {
  const r = runSetup({ claudeVersion: '2.1.348', executable: false });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /chmod \+x \.githooks\/commit-msg/);
});

test('setup.sh fails when Claude Code is older than 2.1.341', () => {
  const r = runSetup({ claudeVersion: '2.1.200', executable: true });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Claude Code 2\.1\.341 or later \(found 2\.1\.200\)/);
});

test('setup.sh reports neither when hooks are executable and Claude Code is new enough', () => {
  const r = runSetup({ claudeVersion: '2.1.348', executable: true });
  assert.doesNotMatch(r.stderr, /chmod \+x|Claude Code 2\.1\.341/);
});

// The sandbox needs bubblewrap and socat on Linux and WSL2. The test checks
// the message against what this machine really has on PATH.
const onPath = (tool) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0;

for (const [name, uname] of [
  ['Linux', { s: 'Linux', r: '6.8.0-45-generic' }],
  ['WSL2', { s: 'Linux', r: '5.15.153.1-microsoft-standard-WSL2' }],
]) {
  test(`setup.sh on ${name} checks for bubblewrap and socat`, () => {
    const r = runSetup({ claudeVersion: '2.1.348', executable: true, uname });
    for (const [tool, label] of [['bwrap', /bubblewrap/], ['socat', /socat/]]) {
      if (onPath(tool)) assert.doesNotMatch(r.stderr, new RegExp(`missing: ${label.source}`));
      else {
        assert.match(r.stderr, new RegExp(`missing: ${label.source}`));
        assert.equal(r.status, 1);
      }
    }
    assert.match(r.stderr + r.stdout, /apt-get install bubblewrap socat|bubblewrap and socat found/);
  });
}

for (const [name, uname] of [
  ['WSL1', { s: 'Linux', r: '4.4.0-19041-Microsoft' }],
  ['native Windows', { s: 'MINGW64_NT-10.0-19045', r: '3.4.10' }],
]) {
  test(`setup.sh on ${name} says the sandbox needs WSL2`, () => {
    const r = runSetup({ claudeVersion: '2.1.348', executable: true, uname });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Claude Code will not start.*WSL2/);
  });
}

test('setup.sh on macOS needs no bubblewrap', () => {
  const r = runSetup({ claudeVersion: '2.1.348', executable: true, uname: { s: 'Darwin', r: '24.6.0' } });
  assert.doesNotMatch(r.stderr, /bubblewrap|WSL2/);
});

// scripts/kit-tests-fast, run in a temporary repo of its own. Each test file
// there is a stub that logs its name, so a case sees which files ran. With
// hook, git commit -a runs the script through the kit's pre-commit hook.
const EVERY_FILE = ['added', 'command-guard', 'githooks', 'wiring'];

function runKitTestsFast(change, hook = false) {
  const dir = mkdtempSync(join(tmpdir(), 'kit-fast-'));
  try {
    // With NODE_TEST_CONTEXT set, node --test runs no file and exits 0.
    const { NODE_TEST_CONTEXT: _, ...clean } = env;
    const run = (cmd, ...args) => spawnSync(cmd, args, { cwd: dir, env: clean, encoding: 'utf8' });
    const git = (...args) => {
      const r = run('git', ...args);
      assert.equal(r.status, 0, r.stderr);
    };
    const put = (path, text) => {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    for (const name of EVERY_FILE) {
      put(`tests/kit/${name}.test.mjs`, `import { appendFileSync } from 'node:fs';\nappendFileSync('.review/ran', '${name}\\n');\n`);
    }
    for (const path of ['.claude/hooks/a.mjs', 'scripts/a.sh', 'src/a.js']) put(path, `// ${path}\n`);
    put('.review/ran', '');
    put('.gitignore', '.review/\n');
    cpSync(join(KIT, '.githooks'), join(dir, '.githooks'), { recursive: true });
    cpSync(join(KIT, 'scripts/kit-tests-fast'), join(dir, 'scripts/kit-tests-fast'));
    put('scripts/check-fast', '#!/bin/sh\nexec sh scripts/kit-tests-fast\n');
    chmodSync(join(dir, 'scripts/check-fast'), 0o755);
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Kit Test');
    git('config', 'user.email', 'kit-test@example.com');
    git('add', '-A');
    git('commit', '-q', '-m', 'Start the test repo');
    change({ git, put });
    if (hook) git('config', 'core.hooksPath', '.githooks');
    const r = hook ? run('git', 'commit', '-q', '-a', '-m', 'Change a file') : run('sh', 'scripts/kit-tests-fast');
    const ran = readFileSync(join(dir, '.review/ran'), 'utf8').split('\n').filter(Boolean).sort();
    return { ...r, ran, saysLeftOut: /left out.*CI runs them/.test(r.stdout + r.stderr) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('kit-tests-fast leaves out only the two slow files when nothing they test changed', () => {
  const r = runKitTestsFast(({ git, put }) => {
    put('src/a.js', 'export const a = 1;\n');
    git('add', 'src/a.js');
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.ran, ['added', 'wiring']);
  assert.equal(r.saysLeftOut, true);
});

for (const [name, change, hook] of [
  ...['.claude/hooks/a.mjs', '.githooks/pre-push', 'scripts/a.sh', 'tests/kit/new.txt'].map((path) => [
    `${path} changes`, ({ git, put }) => { put(path, '# changed\n'); git('add', path); }]),
  ['a file they test is deleted', ({ git }) => git('rm', '-q', 'scripts/a.sh')],
  ['a file they test is renamed out of its folder', ({ git }) => git('mv', 'scripts/a.sh', 'src/a.sh')],
  ['git commit -a changes the guard', ({ put }) => put('.claude/hooks/a.mjs', '// changed\n'), true],
  ['a new file is untracked and the git config hides it', ({ git, put }) => {
    git('config', 'status.showUntrackedFiles', 'no');
    put('.claude/hooks/new.mjs', '// new\n');
  }],
  // Git refuses to read a repo whose format it does not know.
  ['git cannot say what changed', ({ git }) => git('config', 'core.repositoryFormatVersion', '99')],
]) {
  test(`kit-tests-fast runs every kit test when ${name}`, { skip: hook && SKIP }, () => {
    const r = runKitTestsFast(change, hook);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.ran, EVERY_FILE);
    assert.equal(r.saysLeftOut, false);
  });
}

test('kit-tests-fast fails when a kit test fails', () => {
  const r = runKitTestsFast(({ git, put }) => {
    put('tests/kit/added.test.mjs', "throw new Error('broken');\n");
    git('commit', '-q', '-a', '-m', 'Break a kit test');
  });
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.ran, ['wiring']);
});
