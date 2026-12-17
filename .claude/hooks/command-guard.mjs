#!/usr/bin/env node
// PreToolUse hook on the Bash tool. A written rule is easy to forget; this
// hook stops the command before it runs. It refuses these classes of command
// and lets every other command through:
//   1. a command that names a .env file other than .env.example, or a file
//      ending in .env, in its text or after quote removal; a recursive
//      grep that does not keep .env files out; a search told to read files
//      git ignores; a command that names a key file (*.pem, *.key);
//   2. a command that bypasses a git hook, or a git commit or push while the
//      kit's hooks are off (core.hooksPath is not .githooks);
//   3. a force push with no branch named, or one to HEAD, @, main, master
//      or a name the shell fills in; a mirror push; a push that deletes
//      main or master, or writes another branch onto it; gh pr merge --admin;
//   4. git rebase --exec, git diff --no-index, --output on any git command,
//      git add --force, git switch --force or --discard-changes, gh pr merge
//      by any agent but the lead, and gh pr edit --base;
//   5. any command, when the hook input cannot be read;
//   6. a command that runs outside the sandbox (sandbox.excludedCommands)
//      and could run a program the guard cannot see: git --upload-pack,
//      --receive-pack, --exec or ls-remote -u, or a substitution or a
//      redirection to a file anywhere in the same command;
//   7. a git pull other than a fast-forward of main from origin, on main;
//   8. a gh pr create or edit body file outside the repo's .review/
//      folder, and any body file on gh pr merge;
//   9. git fetch, pull, push or ls-remote while .githooks/ differs from
//      where HEAD left origin/main; a git fetch that names a refspec or a
//      repository other than origin; gh pr create before HEAD is pushed;
//      gh pr merge --delete-branch; an excluded git command in a bare repo
//      or inside .git/; a command that could move origin/main
//      (update-ref, replace, a push to a repo other than origin).
//  10. a git switch, checkout or rebase (or an alias for one) that would
//      change a path the sandbox keeps read-only, such as .githooks/ or
//      .claude/hooks/, so git would half-apply it; a switch, checkout or
//      rebase that does not run alone, with literal words, as git's first
//      word; git rebase --continue, --skip or --abort that would write a
//      read-only path, end the rebase without the branch's change to one,
//      or apply an autostash that changes one, or whose saved state the
//      guard cannot read; and a command string nested more than 3 levels
//      deep, past what the guard reads. A resume is never sent to the owner.
// Classes 9 and 10 send some commands to the owner. That route comes last,
// after every other check has passed, and only for one plain git command.
// It reads the command text only, never a script the command runs, so a
// committed script may still load .env or set core.hooksPath.
// Node built-ins only. Exit 2 blocks the call and hands stderr to Claude Code.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const NAME = '.claude/hooks/command-guard.mjs';

// Class 1. Secrets live in .env files. Once a value enters an agent's
// context it can reach a log, a commit or a reply, so no tool reads one.
// A .env name starts at ".env" with no letter, digit, "_", "$", ".", ")" or
// "]" before it, so process.env, import.meta.env and os.environ are not
// names. ".env", or ".envrc" (direnv keeps secrets there too), must end
// there or go on with ".", "-" or "_", so a longer word such as
// .environment.ts is no .env name. The name then runs on through letters,
// digits, ".", "_" and "-". The flag i covers .ENV: macOS disks ignore
// letter case.
const ENV_NAME = /(?<![\w$.)\]])\.env(?:rc)?(?![a-z0-9])[\w.-]*/gi;
// A file whose name ends in .env (prod.env, config/app.env) holds secrets
// too. Its stem is a word or a dotted name, and nothing but a full stop
// that ends a sentence comes after ".env". So process.env.PORT and
// os.environ are not such names. Code reads the environment through a few
// well-known objects (process.env, import.meta.env, Deno.env), so a stem
// that ends in one of those is code, not a file name.
const ENV_SUFFIX = /(?<![\w$])((?:[\w-]+\.)*[\w-]+)\.env(?!\.?[\w$])/gi;
const ENV_OBJECTS = new Set(['process', 'meta', 'deno', 'bun', 'this', 'ctx', 'context']);
// A .env name may appear where it keeps .env files out of a search: inside
// the value of --exclude= or --exclude-dir= (grep), or of a negated glob
// after -g, --glob or --iglob (rg -g '!.env*').
const EXCLUDES = /(?:(?<![\w-])--exclude(?:-dir)?=['"]?|(?<![\w-])(?:-g|--i?glob)(?:=|\s+)['"]?!)[^\s'"]*$/;

function namesEnvFile(command) {
  for (const m of command.matchAll(ENV_NAME)) {
    if (EXCLUDES.test(command.slice(0, m.index))) continue;
    // A full stop after the name ends a sentence: ".env.example." is .env.example.
    if (m[0].replace(/\.+$/, '').toLowerCase() !== '.env.example') return true;
  }
  for (const m of command.matchAll(ENV_SUFFIX)) {
    if (EXCLUDES.test(command.slice(0, m.index))) continue;
    if (!ENV_OBJECTS.has(m[1].split('.').pop().toLowerCase())) return true;
  }
  return false;
}

// Class 1, for key files. A private key or certificate (*.pem, *.key) is a
// secret too. Code often reads a field named key (jq .key, obj.key), so a
// name counts as a file only when it stands as a whole word, or as the
// value after an option's "=", and its last path part starts with a
// letter, a digit or one of _ @ + ~ -, never a dot or a bracket. In the raw
// text it must follow the start, a space, "=", a quote, < or >, and end
// the word. After quote removal, the whole word must be such a path.
const KEY_PATH = '(?:[\\w@+~.-]*\\/)*[\\w@+~-][\\w@+~.-]*\\.(?:pem|key)';
const KEY_IN_TEXT = new RegExp(`(?:^|[\\s='"<>])${KEY_PATH}(?=$|[\\s'";&|<>)])`, 'i');
const KEY_WORD = new RegExp(`^(?:-[^=]*=)?${KEY_PATH}$`, 'i');

const namesKeyFile = (text) => KEY_IN_TEXT.test(text);

// Split a command into segments of words, the way a shell would at a first
// approximation: quotes group, a backslash escapes, and ; & | ( ) newline and
// backtick end a segment. A word that holds a space came from quotes and may
// be a command string (sh -c "..."), so the caller checks it again.
function segments(text) {
  const out = [];
  let words = [];
  let word = '';
  let inWord = false;
  let quote = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else word += c;
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '\\' && i + 1 < text.length && '"\\$`'.includes(text[i + 1])) word += text[++i];
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
    } else if (c === '\\' && i + 1 < text.length) {
      if (text[i + 1] !== '\n') word += text[i + 1];
      inWord = true;
      i += 1;
    } else if (' \t\r'.includes(c)) {
      endWord();
    } else if (';&|()\n`'.includes(c)) {
      endSegment();
    } else {
      word += c;
      inWord = true;
    }
  }
  endSegment();
  return out;
}

const isGit = (w) => w === 'git' || w.endsWith('/git');
const HOOKS_PATH = 'core.hookspath';

// Git global options that take the next word as their value.
const GLOBAL_WITH_ARG = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--exec-path']);

// Class 2. The git hooks run the secret scan and the checks. A bypass lets
// a secret or a red check into history, so every route around them is
// refused: --no-verify (and its abbreviations, which git accepts),
// git commit -n, git -c core.hooksPath=..., and a git config that writes
// core.hooksPath.
function bypassesHooks(words) {
  // GIT_CONFIG_PARAMETERS and GIT_CONFIG_KEY_<n> set config for one command.
  if (words.some((w) => /^GIT_CONFIG_/i.test(w) && w.toLowerCase().includes(HOOKS_PATH))) return true;
  const g = words.findIndex(isGit);
  if (g < 0) return false;
  let i = g + 1;
  while (i < words.length && words[i].startsWith('-')) {
    const w = words[i];
    if (w.toLowerCase().includes(HOOKS_PATH)) return true;
    if (GLOBAL_WITH_ARG.has(w)) {
      if ((words[i + 1] ?? '').toLowerCase().includes(HOOKS_PATH)) return true;
      i += 2;
    } else {
      i += 1;
    }
  }
  const sub = words[i];
  const args = words.slice(i + 1);
  if (args.some((w) => w.length >= 9 && '--no-verify'.startsWith(w))) return true;
  if (sub === 'commit' && commitSkipsHooks(args)) return true;
  if (sub === 'config' && configWritesHooksPath(args)) return true;
  return false;
}

// Short options of git commit that take a value: the rest of the cluster,
// or the next word, is that value, not more options.
const COMMIT_VALUE = 'mFcCtSu';
const COMMIT_VALUE_LONG = new Set(['--message', '--file', '--author', '--date', '--template', '--reuse-message', '--reedit-message', '--fixup', '--squash', '--trailer', '--cleanup', '--pathspec-from-file']);

function commitSkipsHooks(args) {
  for (let i = 0; i < args.length; i += 1) {
    const w = args[i];
    if (w === '--') return false;
    if (COMMIT_VALUE_LONG.has(w)) {
      i += 1;
      continue;
    }
    if (/^-[A-Za-z]+$/.test(w)) {
      for (const c of w.slice(1)) {
        if (c === 'n') return true;
        if (COMMIT_VALUE.includes(c)) {
          // "-m" alone takes the next word; "-mtext" holds its own value.
          if (w.endsWith(c) && 'mFcCt'.includes(c)) i += 1;
          break;
        }
      }
    }
  }
  return false;
}

function configWritesHooksPath(args) {
  const lower = args.map((w) => w.toLowerCase());
  const at = lower.indexOf(HOOKS_PATH);
  if (at < 0) return false;
  const readOnly = ['--get', '--get-all', '--get-regexp', '--list', '-l', 'get', 'list', '--show-origin', '--show-scope'];
  const writing = ['--unset', '--unset-all', '--add', '--replace-all', 'set', 'unset', '--rename-section', '--remove-section'];
  if (lower.some((w) => writing.includes(w))) return true;
  if (lower.some((w) => readOnly.includes(w))) return false;
  // git config <key> reads; git config <key> <value> writes.
  return at + 1 < args.length;
}

// Class 3. A force push rewrites history on the remote. On main or master
// it can drop merged work for everyone. The hook sees only the command text,
// not the current branch, so a force push must name its destination branch,
// and that branch must not be main or master. HEAD and @ name whatever is
// checked out, so they count as no name. A mirror push overwrites every
// branch, and a delete of main or master removes it, so both are refused too.
const PUSH_VALUE = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
const PROTECTED = new Set(['main', 'master']);

function pushVerdict(words) {
  const g = words.findIndex(isGit);
  if (g < 0) return null;
  let i = g + 1;
  while (i < words.length && words[i].startsWith('-')) i += GLOBAL_WITH_ARG.has(words[i]) ? 2 : 1;
  if (words[i] !== 'push') return null;
  let force = false;
  let del = false;
  const positional = [];
  const args = words.slice(i + 1);
  for (let j = 0; j < args.length; j += 1) {
    const w = args[j];
    if (PUSH_VALUE.has(w)) {
      j += 1;
    } else if (w === '--mirror') {
      return 'mirror';
    } else if (w.startsWith('--forc')) {
      force = true;
    } else if (w === '--delete') {
      del = true;
    } else if (/^-[A-Za-z0-9]+$/.test(w)) {
      if (w.includes('f')) force = true;
      if (w.includes('d')) del = true;
      if (w.endsWith('o')) j += 1;
    } else if (!w.startsWith('-')) {
      positional.push(w);
    }
  }
  const refspecs = positional.slice(1).map((r) => {
    const plus = r.startsWith('+');
    const spec = plus ? r.slice(1) : r;
    const colon = spec.lastIndexOf(':');
    const src = colon >= 0 ? spec.slice(0, colon) : spec;
    const dest = (colon >= 0 ? spec.slice(colon + 1) : spec).replace(/^refs\/heads\//, '');
    return { plus, src, dest, deletes: del || (colon >= 0 && src === '') };
  });
  if (refspecs.some((r) => r.deletes && PROTECTED.has(r.dest))) return 'delete';
  // Code reaches main only by a pull request merge. Pushing local main to
  // main (the lead's docs route) passes; another branch onto main does not.
  if (refspecs.some((r) => !r.deletes && PROTECTED.has(r.dest) && r.src.replace(/^refs\/heads\//, '') !== r.dest)) return 'onto';
  if (refspecs.some((r) => r.plus)) force = true;
  if (!force) return null;
  if (refspecs.length === 0) return 'push';
  // $, a backtick or * means the shell or git picks the branch at run time,
  // so the hook cannot see which branch it is.
  if (refspecs.some((r) => PROTECTED.has(r.dest) || r.dest === 'HEAD' || r.dest === '@' || r.dest === '' || /[$`*]/.test(r.dest))) return 'push';
  return null;
}

// Class 4. Git options that run a command, read any file, discard work or stage
// ignored files:
//   - git rebase --exec or -x runs a command on each commit;
//   - git diff --no-index reads any file, .env files included, and
//     --output writes one;
//   - git add -f or --force stages files .gitignore keeps out, such as .env;
//   - git switch -f, --force or --discard-changes throws away work.
const SHORT_VALUE = { rebase: 'sXCx', add: '', switch: 'cC' };

function gitSub(words) {
  const g = words.findIndex(isGit);
  if (g < 0) return null;
  let i = g + 1;
  while (i < words.length && words[i].startsWith('-')) i += GLOBAL_WITH_ARG.has(words[i]) ? 2 : 1;
  return { sub: words[i], args: words.slice(i + 1) };
}

function hasShort(args, letter, valueLetters) {
  for (const w of args) {
    if (w === '--') return false;
    if (!/^-[A-Za-z]+$/.test(w)) continue;
    for (const c of w.slice(1)) {
      if (c === letter) return true;
      if (valueLetters.includes(c)) break;
    }
  }
  return false;
}

function gitRiskyOption(words) {
  const git = gitSub(words);
  if (!git) return null;
  const { sub, args } = git;
  const long = (...names) => args.some((w) => names.some((n) => w === n || w.startsWith(`${n}=`)));
  if (sub === 'rebase' && (long('--exec') || hasShort(args, 'x', SHORT_VALUE.rebase))) return 'rebaseExec';
  if (sub === 'diff' && long('--no-index')) return 'diffFile';
  // --output makes diff, log, show and others write a file.
  if (long('--output')) return 'gitOutput';
  if (sub === 'add' && (long('--force') || hasShort(args, 'f', SHORT_VALUE.add))) return 'addForce';
  if (sub === 'switch' && (long('--force', '--discard-changes') || hasShort(args, 'f', SHORT_VALUE.switch))) return 'switchForce';
  return null;
}

// Class 2, by another route. In a fresh clone where scripts/setup.sh never
// ran, core.hooksPath is unset and the kit's git hooks never run: no secret
// scan, no check. So git commit and git push are refused until it is
// .githooks in the repository the command acts on: the working directory,
// a cd earlier in the same command, or the path after git -C. A command
// outside a git work tree passes. A path the shell fills in ($VAR, $(...),
// backticks) can't be checked from the text, so commit and push refuse it.
const dynamic = (path) => /[$`]/.test(path);

// The folder a git command acts on: the working directory, or the path
// after git -C. null when the shell fills it in.
function gitDir(words, cwd) {
  const g = words.findIndex(isGit);
  let dir = cwd;
  let i = g + 1;
  while (i < words.length && words[i].startsWith('-')) {
    if (words[i] === '-C' && words[i + 1] !== undefined) dir = dir === null || dynamic(words[i + 1]) ? null : resolve(dir, words[i + 1]);
    i += GLOBAL_WITH_ARG.has(words[i]) ? 2 : 1;
  }
  return dir;
}

// Runs git in dir, outside the sandbox, as this hook runs. Variables an
// outer git sets would point it at another repo. A repo's config could name
// an fsmonitor program, so that is off; callers use only commands that read
// refs, objects and the index, never the working tree.
function gitAt(dir, ...args) {
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[name];
  // No lazy fetch from a partial clone's promisor (a network program). No
  // replace refs, grafts or commit-graph file, which a sandboxed command can
  // write and which could change the parents merge-base reads.
  env.GIT_NO_LAZY_FETCH = '1';
  env.GIT_NO_REPLACE_OBJECTS = '1';
  env.GIT_GRAFT_FILE = '/dev/null';
  // Past maxBuffer, Node kills git and the check fails closed; 64 MiB keeps
  // a large repo's output from doing that.
  return spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.commitGraph=false', '-C', dir, ...args], { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
}

const insideWorkTree = (dir) => repoState(dir) === 'inside';

// 'inside' a work tree, 'git-dir' (a bare repo, or inside .git/),
// 'outside' any repo, or 'error' for any other git failure.
function repoState(dir) {
  const r = gitAt(dir, 'rev-parse', '--is-inside-work-tree', '--is-bare-repository', '--is-inside-git-dir');
  if (r.status !== 0) return /not a git repository/.test(r.stderr ?? '') ? 'outside' : 'error';
  const [work, bare, gitDir] = r.stdout.trim().split('\n');
  if (bare === 'true' || gitDir === 'true') return 'git-dir';
  return work === 'true' ? 'inside' : 'error';
}

function hooksVerdict(words, cwd) {
  const git = gitSub(words);
  if (!git || (git.sub !== 'commit' && git.sub !== 'push')) return null;
  const dir = gitDir(words, cwd);
  if (dir === null) return 'hooksUnknown';
  if (!insideWorkTree(dir)) return null;
  return gitAt(dir, 'config', '--get', 'core.hooksPath').stdout.trim() === '.githooks' ? null : 'hooksOff';
}

// Class 7. git pull runs outside the sandbox. A pull that makes a merge
// commit runs pre-merge-commit, and so the whole check, outside it. A pull
// of any branch but main checks out that branch's .githooks/ and runs its
// post-merge hook. So only a fast-forward of main from origin passes, with
// main checked out.
const PULL_OPTIONS = new Set(['--ff-only', '-q', '--quiet']);

function pullVerdict(ex, words, cwd) {
  if (ex.tool !== 'git' || ex.sub !== 'pull') return null;
  const options = ex.args.filter((w) => w.startsWith('-'));
  const repos = ex.args.filter((w) => !w.startsWith('-'));
  if (!options.includes('--ff-only') || options.some((w) => !PULL_OPTIONS.has(w))) return 'pull';
  if (repos.length !== 0 && (repos.length !== 2 || repos[0] !== 'origin' || repos[1] !== 'main')) return 'pull';
  const dir = gitDir(words, cwd);
  if (dir === null) return 'pull';
  const branch = gitAt(dir, 'symbolic-ref', '--quiet', '--short', 'HEAD');
  return branch.status === 0 && branch.stdout.trim() === 'main' ? null : 'pull';
}

// The working directory after a cd segment: null when the shell fills it in.
function afterCd(words, dir) {
  if (words[0] !== 'cd') return dir;
  const target = words.find((w, k) => k > 0 && !w.startsWith('-'));
  if (target === undefined) return process.env.HOME ?? dir;
  if (dir === null || dynamic(target)) return null;
  return resolve(dir, target.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'));
}

// Pull request rules:
//   - only the lead merges. Claude Code names the agent in agent_type when
//     the session runs with --agent or inside a subagent; with no agent
//     name, the owner is at the keyboard, so the merge passes;
//   - gh pr merge --admin merges past branch protection and red checks;
//   - gh pr edit --base moves a pull request onto another branch.
function ghVerdict(words, agentType) {
  const g = words.findIndex((w) => w === 'gh' || w.endsWith('/gh'));
  if (g < 0 || words[g + 1] !== 'pr') return null;
  const args = words.slice(g + 3);
  const has = (name) => args.some((w) => w === name || w.startsWith(`${name}=`));
  if (words[g + 2] === 'merge') {
    if (typeof agentType === 'string' && agentType !== 'lead') return 'mergeRole';
    if (has('--admin')) return 'admin';
  }
  if (words[g + 2] === 'edit' && (has('--base') || args.includes('-B'))) return 'editBase';
  return null;
}

// Class 1, by another route. rg and git grep skip files git ignores, .env
// files included, unless a flag tells them not to.
const RG_VALUE_SHORT = 'efgtTmABCEjMrd';

function searchReadsIgnored(words) {
  const r = words.findIndex((w) => w === 'rg' || w.endsWith('/rg'));
  if (r >= 0) {
    for (const w of words.slice(r + 1)) {
      if (w === '--') break;
      if (w.startsWith('--no-ignore') || w === '--unrestricted') return true;
      if (/^-[A-Za-z]+$/.test(w)) {
        for (const c of w.slice(1)) {
          if (c === 'u') return true;
          if (RG_VALUE_SHORT.includes(c)) break;
        }
      }
    }
  }
  const g = words.findIndex(isGit);
  if (g >= 0) {
    let i = g + 1;
    while (i < words.length && words[i].startsWith('-')) i += GLOBAL_WITH_ARG.has(words[i]) ? 2 : 1;
    if (words[i] === 'grep' && words.slice(i + 1).includes('--no-index')) return true;
  }
  return false;
}

// Class 1, by another route. A recursive grep reads every file under its
// folders, .env files included, and prints matching lines. It must carry
// excludes that cover .env, .env.* and .envrc names (--exclude='.env*'
// does), or --include patterns that none of those names match
// (--include='*.ts').
const GREP_VALUE_SHORT = 'efmABCdD';

function globMatches(glob, name) {
  const re = glob.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${re}$`).test(name);
}

function grepReadsEnv(words) {
  const g = words.findIndex((w) => /(^|\/)[ef]?grep$/.test(w));
  if (g < 0 || (g > 0 && isGit(words[g - 1]))) return false;
  let recursive = false;
  const excludes = [];
  const includes = [];
  const args = words.slice(g + 1);
  for (let j = 0; j < args.length; j += 1) {
    const w = args[j];
    if (w === '--') break;
    if (w === '--recursive' || w === '--dereference-recursive' || w === '--directories=recurse') recursive = true;
    else if (w.startsWith('--exclude=')) excludes.push(w.slice('--exclude='.length));
    else if (w === '--exclude') excludes.push(args[(j += 1)] ?? '');
    else if (w.startsWith('--include=')) includes.push(w.slice('--include='.length));
    else if (w === '--include') includes.push(args[(j += 1)] ?? '');
    else if (/^-[A-Za-z]+$/.test(w)) {
      for (let k = 1; k < w.length; k += 1) {
        const c = w[k];
        if (c === 'r' || c === 'R') recursive = true;
        if (GREP_VALUE_SHORT.includes(c)) {
          const value = k + 1 < w.length ? w.slice(k + 1) : args[(j += 1)];
          if (c === 'd' && value === 'recurse') recursive = true;
          break;
        }
      }
    }
  }
  if (!recursive) return false;
  const names = ['.env', '.env.local', '.envrc'];
  const excluded = (name) => excludes.some((x) => globMatches(x.toLowerCase(), name));
  if (names.every(excluded)) return false;
  // Only files that match an --include are read.
  const included = (name) => includes.some((x) => globMatches(x.toLowerCase(), name));
  if (includes.length > 0 && !names.some(included)) return false;
  return true;
}

// Excluded commands. .claude/settings.json lists these in
// sandbox.excludedCommands and pre-allows them, so they run outside the
// sandbox with no prompt. This guard is the only check on them.
const EXCLUDED_GIT = new Set(['fetch', 'pull', 'push', 'ls-remote']);
const EXCLUDED_GH = new Set(['create', 'edit', 'view', 'checks', 'merge']);
const isGh = (w) => w === 'gh' || w.endsWith('/gh');

function excluded(words) {
  const git = gitSub(words);
  if (git && EXCLUDED_GIT.has(git.sub)) return { tool: 'git', ...git };
  const g = words.findIndex(isGh);
  if (g >= 0 && words[g + 1] === 'pr' && EXCLUDED_GH.has(words[g + 2])) return { tool: 'gh', sub: words[g + 2], args: words.slice(g + 3) };
  return null;
}

// Class 6. Outside the sandbox, an option that makes git run a program
// it names runs that program with the owner's full access. Git accepts any
// unique prefix of a long option, so a prefix of one of these counts too.
const RUNS_PROGRAM = ['--upload-pack', '--receive-pack', '--exec'];

// A variable set before the command (GIT_SSH_COMMAND=..., PATH=...) and the
// git options -c, --config-env and --exec-path can name a program too.
// --git-dir, --work-tree and --bare point git at another repo, and so at
// its config.
const PROGRAM_GLOBALS = ['-c', '--config-env', '--exec-path', '--git-dir', '--work-tree', '--bare'];

function runsProgram(ex, words) {
  const at = words.findIndex(ex.tool === 'git' ? isGit : isGh);
  if (words.slice(0, at).some((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w))) return true;
  if (ex.tool !== 'git') return false;
  const globals = words.slice(at + 1, words.length - ex.args.length - 1);
  if (globals.some((w) => PROGRAM_GLOBALS.some((o) => w === o || w.startsWith(`${o}=`)))) return true;
  for (const w of ex.args) {
    if (w.startsWith('--') && w.length > 2) {
      const name = w.split('=')[0];
      if (RUNS_PROGRAM.some((o) => o.startsWith(name))) return true;
    } else if (ex.sub === 'ls-remote' && /^-[^-]/.test(w) && w.includes('u')) {
      // git ls-remote -u is --upload-pack, alone or in a cluster such as -qu.
      return true;
    }
  }
  return false;
}

// Class 6, by another route. A command substitution, a process
// substitution or a redirection to a file in the same command as an
// excluded command could run a program or write a file outside the
// sandbox. Only fd copies (2>&1) and /dev/null pass. Single quotes make
// everything literal; double quotes still expand $( and backticks.
const REDIRECT = /^(<<<|<<-?|<>|<&|>>|>&|>\||<|>)[ \t]*([^\s;&|()<>'"]*)/;

function substitutesOrRedirects(text) {
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      continue;
    }
    if (c === '\\') {
      i += 1;
      continue;
    }
    // Any $ outside single quotes: $(...) runs a command, $'...' escapes can
    // hide a quote from this scan, and bash splits an unquoted $name (even
    // $IFS) into words after this guard reads them.
    if (c === '`' || c === '$') return true;
    if (quote === '"') {
      if (c === '"') quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
    } else if ('{}*?[]()~^#'.includes(c)) {
      // The shell expands braces, globs and ~ after this guard reads the
      // words ({x,--body-file=k} becomes two words), zsh's extended glob adds
      // ^, # and ~, and zsh runs code in =(...) and in glob qualifiers. A
      // subshell hides the rest. A # comment is refused with them.
      return true;
    } else if (c === '<' || c === '>') {
      const m = REDIRECT.exec(text.slice(i));
      const [, op, target] = m;
      const fdCopy = (op === '>&' || op === '<&') && /^(\d+|-)$/.test(target);
      const devNull = !op.startsWith('<<') && target === '/dev/null';
      if (!fdCopy && !devNull) return true;
      i += m[0].length - 1;
    }
  }
  return false;
}

// Class 9. A fetch that names a refspec can write any ref, origin/main
// included (git fetch . +evil:refs/remotes/origin/main), and so fake the
// reference point of the hooks check below. Only fetches of origin that
// name at most one plain branch pass.
const FETCH_OPTIONS = new Set(['--prune', '-p', '--quiet', '-q']);
const BRANCH_NAME = /^[A-Za-z0-9._/-]+$/;

function fetchVerdict(ex) {
  if (ex.tool !== 'git' || ex.sub !== 'fetch') return null;
  const options = ex.args.filter((w) => w.startsWith('-'));
  const names = ex.args.filter((w) => !w.startsWith('-'));
  if (options.some((w) => !FETCH_OPTIONS.has(w))) return 'fetch';
  if (names.length > 2 || (names.length > 0 && names[0] !== 'origin')) return 'fetch';
  return names.length === 2 && !BRANCH_NAME.test(names[1]) ? 'fetch' : null;
}

// Class 9. Git runs the hooks in .githooks/ of the working tree. A sandboxed
// command can write there, and git fetch, pull, push and ls-remote then run
// those hooks outside the sandbox. So these commands run only while
// .githooks/ matches the point where HEAD left origin/main: no tracked
// change, staged or not, and no untracked or ignored file. Measuring from
// the merge base lets a main that lags origin/main still pull. With no
// origin/main yet (the first push), there is nothing to compare with.
// The working tree is read with Node, never with git: a git command that
// reads it could run a filter or fsmonitor program the repo's config names.
function treeHooks(lines, pathAt) {
  const out = new Map();
  for (const line of lines.split('\0').filter(Boolean)) {
    const [meta, path] = line.split('\t');
    const parts = meta.split(' ');
    out.set(path, `${parts[0]} ${parts[pathAt]}`);
  }
  return out;
}

function workTreeHooks(top, algo) {
  const out = new Map();
  const blob = (buf) => createHash(algo).update(`blob ${buf.length}\0`).update(buf).digest('hex');
  const walk = (rel) => {
    const abs = join(top, rel);
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) out.set(rel, `120000 ${blob(Buffer.from(readlinkSync(abs)))}`);
    else if (st.isDirectory()) for (const name of readdirSync(abs)) walk(`${rel}/${name}`);
    else if (st.isFile()) out.set(rel, `${st.mode & 0o100 ? '100755' : '100644'} ${blob(readFileSync(abs))}`);
    else out.set(rel, 'not a file');
  };
  try {
    lstatSync(join(top, '.githooks'));
  } catch (error) {
    if (error.code === 'ENOENT') return out;
    throw error;
  }
  walk('.githooks');
  return out;
}

const sameMap = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

function hooksChangedVerdict(ex, words, cwd) {
  if (ex.tool !== 'git') return null;
  const dir = gitDir(words, cwd);
  if (dir === null) return 'hooksUnknown';
  const state = repoState(dir);
  if (state === 'outside') return null;
  if (state === 'git-dir') return 'bareRepo';
  if (state === 'error') return 'hooksBase';
  try {
    const run = (...args) => {
      const r = gitAt(dir, ...args);
      if (r.status !== 0) throw new Error(r.stderr);
      return r.stdout;
    };
    if (run('for-each-ref', '--format=%(objectname)', 'refs/remotes/origin/main').trim() === '') return null;
    const base = run('merge-base', 'HEAD', 'refs/remotes/origin/main').trim();
    const top = run('rev-parse', '--show-toplevel').trim();
    const algo = run('rev-parse', '--show-object-format').trim();
    const reviewed = treeHooks(run('-C', top, 'ls-tree', '-r', '-z', base, '--', '.githooks'), 2);
    const staged = treeHooks(run('-C', top, 'ls-files', '-s', '-z', '--', '.githooks'), 1);
    const present = workTreeHooks(top, algo);
    return sameMap(reviewed, staged) && sameMap(reviewed, present) ? null : 'hooksChanged';
  } catch {
    return 'hooksBase';
  }
}

// Class 9. The hooks check measures from refs/remotes/origin/main, a local
// ref. These commands could move it, or make git read another object for
// it, so they are refused: git update-ref, git replace, a git symbolic-ref
// that writes, a git branch -r that writes, a push to any repo but origin
// or to a ref outside refs/heads/, and any text that names .git/refs or
// packed-refs. A script can still write the ref: this closes the common
// routes, not every route.
// Git accepts short clusters (-rd) and any unique prefix of a long option
// (--rem, --del), so an option counts when a cluster holds its letter, or
// when the word is a prefix of its long name.
const shortHas = (w, letters) => /^-[^-]/.test(w) && [...w.split('=')[0].slice(1)].some((c) => letters.includes(c));
const longPrefix = (w, names, min = 3) => {
  const name = w.split('=')[0];
  return name.startsWith('--') && name.length >= min && names.some((n) => n.startsWith(name));
};
const BRANCH_WRITE_LONG = ['--delete', '--move', '--copy', '--force', '--set-upstream-to', '--unset-upstream'];

function writesRefs(words) {
  const git = gitSub(words);
  if (!git) return false;
  const { sub, args } = git;
  if (sub === 'update-ref' || sub === 'replace') return true;
  if (sub === 'symbolic-ref') {
    return args.some((w) => shortHas(w, 'd') || longPrefix(w, ['--delete'])) || args.filter((w) => !w.startsWith('-')).length >= 2;
  }
  if (sub === 'branch' && args.some((w) => shortHas(w, 'r') || longPrefix(w, ['--remotes'], 5))) {
    return args.some((w) => shortHas(w, 'dDmMcCfu') || longPrefix(w, BRANCH_WRITE_LONG));
  }
  if (sub !== 'push') return false;
  // As in git, a positional repository wins over --repo.
  let repoOption = null;
  const positional = [];
  for (let j = 0; j < args.length; j += 1) {
    const w = args[j];
    if (w === '--repo') repoOption = args[(j += 1)] ?? '';
    else if (w.startsWith('--repo=')) repoOption = w.slice('--repo='.length);
    else if (PUSH_VALUE.has(w)) j += 1;
    else if (!w.startsWith('-')) positional.push(w);
  }
  const repo = positional.length > 0 ? positional[0] : repoOption;
  const refspecs = positional.slice(1);
  if (repo !== null && repo !== 'origin') return true;
  return refspecs.some((r) => {
    const dest = r.includes(':') ? r.slice(r.lastIndexOf(':') + 1) : r.replace(/^\+/, '');
    return dest.startsWith('refs/') && !dest.startsWith('refs/heads/');
  });
}

const NAMES_REF_STORE = /\.git\/refs\b|packed-refs/;

// Class 9. gh pr create pushes the branch itself when origin lacks HEAD,
// outside the sandbox and out of this guard's sight. So it runs only when
// HEAD equals origin/<current branch>.
function prUnpushedVerdict(ex, dir) {
  if (ex.tool !== 'gh' || ex.sub !== 'create') return null;
  if (dir === null) return 'prUnpushed';
  const branch = gitAt(dir, 'symbolic-ref', '--quiet', '--short', 'HEAD');
  if (branch.status !== 0) return 'prUnpushed';
  const head = gitAt(dir, 'rev-parse', '--verify', '--quiet', 'HEAD');
  const pushed = gitAt(dir, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch.stdout.trim()}`);
  return head.status === 0 && pushed.status === 0 && head.stdout.trim() === pushed.stdout.trim() ? null : 'prUnpushed';
}

// Class 8. gh pr create and gh pr edit post a file's text to GitHub, from
// outside the sandbox, so a body file could carry a key or a secret off the
// machine. The file must be a regular file under the repo's own .review/
// folder, where the builder writes the pull request body. --template reads
// a file into the body too. gh pr merge posts no file at all.
// gh takes a short option's value from the rest of the word (-Fx, -F=x) or
// from the next word, and a cluster such as -dF holds flags first. Any
// letter may come before F, so a cluster that holds F always names a file
// (fail closed: -tFix, a title, is read as the file "ix" and refused).
const BODY_LONG = { create: ['--body-file', '--template'], edit: ['--body-file'], merge: ['--body-file'] };
const BODY_SHORT = { create: 'FT', edit: 'F', merge: 'F' };

function bodyFiles(ex) {
  const files = [];
  const { args, sub } = ex;
  for (let j = 0; j < args.length; j += 1) {
    const w = args[j];
    if (w === '--') break;
    const long = BODY_LONG[sub].find((n) => w === n || w.startsWith(`${n}=`));
    if (long) {
      files.push(w === long ? args[(j += 1)] ?? '' : w.slice(long.length + 1));
    } else if (/^-[A-Za-z]/.test(w)) {
      const k = [...w].findIndex((c, at) => at > 0 && BODY_SHORT[sub].includes(c));
      if (k > 0) {
        const rest = w.slice(k + 1).replace(/^=/, '');
        files.push(rest !== '' ? rest : args[(j += 1)] ?? '');
      }
    }
  }
  return files;
}

// True when file, read from dir, is a regular file whose real path lies
// under the real .review/ folder of dir's work tree, and .review/ is no
// symlink. Any error fails closed.
function underReview(file, dir) {
  if (file === '' || file === '-' || dynamic(file)) return false;
  const top = gitAt(dir, 'rev-parse', '--show-toplevel');
  if (top.status !== 0) return false;
  try {
    const review = join(realpathSync(top.stdout.trim()), '.review');
    if (!lstatSync(review).isDirectory()) return false;
    const path = resolve(dir, file);
    const st = lstatSync(path);
    // A hard link (nlink > 1) shares its data with a file elsewhere.
    if (!st.isFile() || st.nlink !== 1) return false;
    return realpathSync(path).startsWith(review + sep);
  } catch {
    return false;
  }
}

// Class 9. gh pr merge --delete-branch makes gh check out the base branch
// and pull, outside the sandbox, so git runs the hooks in .githooks/.
function mergeDeletesBranch(ex) {
  if (ex.tool !== 'gh' || ex.sub !== 'merge') return false;
  // pflag also takes -d=true and -md=1.
  return ex.args.some((w) => w === '--delete-branch' || w.startsWith('--delete-branch=') || (/^-[^-]/.test(w) && w.split('=')[0].includes('d')));
}

function bodyFileVerdict(ex, dir) {
  if (ex.tool !== 'gh' || !BODY_LONG[ex.sub]) return null;
  const files = bodyFiles(ex);
  if (files.length === 0) return null;
  if (ex.sub === 'merge') return 'mergeBody';
  if (dir === null) return 'bodyFile';
  return files.every((f) => underReview(f, dir)) ? null : 'bodyFile';
}

// Class 10. The sandbox keeps these paths read-only: .githooks/ by the
// kit's denyWrite rule, the rest by Claude Code itself. A sandboxed git
// switch, checkout or rebase that would change one cannot write it, yet
// exits 0 and moves HEAD: the tree is left half-applied. So the guard reads
// what the command would change, and sends it to the owner when that
// touches a read-only path. When it cannot tell, it does the same.
const READ_ONLY = ['.githooks', '.claude/settings.json', '.claude/settings.local.json', '.claude/hooks', '.claude/agents', '.claude/commands', '.claude/skills', '.mcp.json'];
const READ_ONLY_SHOWN = ['.githooks/', '.claude/settings.json', '.claude/settings.local.json', '.claude/hooks/', '.claude/agents/', '.claude/commands/', '.claude/skills/', '.mcp.json'];
const EMPTY_TREE = 'empty';
const TREE_WRITERS = new Set(['switch', 'checkout', 'rebase']);
// git subcommands that are no alias. Any other word may be an alias, so
// the guard asks git what it stands for.
const BUILTINS = new Set([
  'add', 'am', 'apply', 'archive', 'bisect', 'blame', 'branch', 'bundle', 'cat-file', 'check-ignore', 'cherry', 'cherry-pick',
  'clean', 'clone', 'commit', 'commit-tree', 'config', 'count-objects', 'describe', 'diff', 'diff-files', 'diff-index', 'diff-tree',
  'fetch', 'for-each-ref', 'format-patch', 'fsck', 'gc', 'grep', 'hash-object', 'help', 'init', 'log', 'ls-files', 'ls-remote',
  'ls-tree', 'merge', 'merge-base', 'mktree', 'mv', 'name-rev', 'notes', 'pull', 'push', 'range-diff', 'read-tree', 'reflog',
  'remote', 'replace', 'reset', 'restore', 'rev-list', 'rev-parse', 'revert', 'rm', 'shortlog', 'show', 'show-ref', 'sparse-checkout',
  'stash', 'status', 'submodule', 'switch', 'checkout', 'rebase', 'symbolic-ref', 'tag', 'update-index', 'update-ref', 'var', 'version',
  'whatchanged', 'worktree', 'write-tree', 'annotate', 'bugreport', 'check-attr', 'check-mailmap', 'check-ref-format',
  'checkout-index', 'citool', 'column', 'commit-graph', 'credential', 'diagnose', 'difftool', 'fast-export', 'fast-import',
  'filter-branch', 'fmt-merge-msg', 'gui', 'hook', 'init-db', 'instaweb', 'interpret-trailers', 'maintenance', 'merge-file',
  'merge-tree', 'mergetool', 'mktag', 'multi-pack-index', 'pack-objects', 'pack-refs', 'patch-id', 'prune', 'prune-packed',
  'repack', 'replay', 'request-pull', 'rerere', 'send-email', 'show-branch', 'stripspace', 'unpack-objects', 'verify-commit',
  'verify-pack', 'verify-tag',
]);
// Only these options leave an up-to-date rebase with nothing to do. Any
// other one (--signoff, --whitespace=fix, -i) can make git replay.
const REBASE_NOOP_SAFE = new Set(['--onto', '--keep-base', '--quiet', '--verbose', '--stat', '--no-stat', '--verify', '--no-verify', '--no-fork-point', '--merge', '--no-autostash']);

// Each command's options: a long name maps to true when it takes a value
// (the next word, or after "="); a short letter maps to its long name.
// "rest" takes only the rest of the cluster. git accepts any unique prefix
// of a long name. An option not listed here makes the guard unsure.
const SWITCH_OPTIONS = {
  long: {
    '--create': true, '--force-create': true, '--orphan': true, '--conflict': true,
    '--detach': false, '--guess': false, '--no-guess': false, '--track': false, '--no-track': false,
    '--merge': false, '--quiet': false, '--progress': false, '--no-progress': false,
    '--force': false, '--discard-changes': false, '--recurse-submodules': false,
    '--no-recurse-submodules': false, '--ignore-other-worktrees': false,
    '--overwrite-ignore': false, '--no-overwrite-ignore': false,
  },
  short: { c: '--create', C: '--force-create', d: '--detach', t: '--track', m: '--merge', q: '--quiet', f: '--force' },
};
const CHECKOUT_OPTIONS = {
  long: {
    '-b': true, '-B': true, '--orphan': true, '--conflict': true, '--pathspec-from-file': true,
    '--pathspec-file-nul': false, '--detach': false, '--guess': false, '--no-guess': false,
    '--track': false, '--no-track': false, '--merge': false, '--quiet': false, '--progress': false,
    '--no-progress': false, '--force': false, '--ours': false, '--theirs': false, '--patch': false,
    '--ignore-skip-worktree-bits': false, '--ignore-other-worktrees': false,
    '--overwrite-ignore': false, '--no-overwrite-ignore': false, '--recurse-submodules': false,
    '--no-recurse-submodules': false, '--overlay': false, '--no-overlay': false, '-l': false,
  },
  short: { b: '-b', B: '-B', q: '--quiet', f: '--force', t: '--track', l: '-l', m: '--merge', p: '--patch', 2: '--ours', 3: '--theirs' },
};
const REBASE_OPTIONS = {
  long: {
    '--onto': true, '--strategy': true, '--strategy-option': true, '--exec': true, '--whitespace': true, '--trailer': true,
    '--keep-base': false, '--continue': false, '--skip': false, '--abort': false, '--quit': false,
    '--edit-todo': false, '--show-current-patch': false, '--apply': false, '--merge': false,
    '--empty': false, '--keep-empty': false, '--no-keep-empty': false, '--reapply-cherry-picks': false,
    '--no-reapply-cherry-picks': false, '--allow-empty-message': false, '--gpg-sign': false,
    '--no-gpg-sign': false, '--quiet': false, '--verbose': false, '--stat': false, '--no-stat': false,
    '--verify': false, '--no-verify': false, '--force-rebase': false, '--no-ff': false,
    '--fork-point': false, '--no-fork-point': false, '--ignore-whitespace': false,
    '--committer-date-is-author-date': false, '--ignore-date': false, '--reset-author-date': false,
    '--signoff': false, '--interactive': false, '--rebase-merges': false, '--no-rebase-merges': false,
    '--root': false, '--autosquash': false, '--no-autosquash': false, '--autostash': false,
    '--no-autostash': false, '--reschedule-failed-exec': false, '--no-reschedule-failed-exec': false,
    '--update-refs': false, '--no-update-refs': false,
  },
  short: { i: '--interactive', m: '--merge', s: '--strategy', X: '--strategy-option', x: '--exec', q: '--quiet', v: '--verbose', n: '--no-stat', f: '--force-rebase', r: '--rebase-merges', k: '--keep-empty', S: 'rest', C: 'rest' },
};
const REBASE_ACTIONS = ['--continue', '--skip', '--abort', '--quit', '--edit-todo', '--show-current-patch'];

// Splits args into options and operands as git's option parser does.
// Returns null for an option the table does not hold.
function parseOptions(args, table) {
  const options = new Map();
  const operands = [];
  let paths = null;
  for (let j = 0; j < args.length; j += 1) {
    const w = args[j];
    if (w === '--') {
      paths = args.slice(j + 1);
      break;
    }
    if (w.startsWith('--')) {
      const eq = w.indexOf('=');
      const name = eq < 0 ? w : w.slice(0, eq);
      const names = Object.hasOwn(table.long, name) ? [name] : Object.keys(table.long).filter((n) => n.startsWith('--') && n.startsWith(name));
      if (names.length !== 1) return null;
      const takesValue = table.long[names[0]];
      const value = eq >= 0 ? w.slice(eq + 1) : takesValue ? args[(j += 1)] : '';
      if (value === undefined) return null;
      options.set(names[0], value);
    } else if (w.startsWith('-') && w.length > 1) {
      for (let k = 1; k < w.length; k += 1) {
        const long = table.short[w[k]];
        if (long === undefined) return null;
        if (long === 'rest') break;
        if (table.long[long]) {
          const value = k + 1 < w.length ? w.slice(k + 1) : args[(j += 1)];
          if (value === undefined) return null;
          options.set(long, value);
          break;
        }
        options.set(long, '');
      }
    } else {
      operands.push(w);
    }
  }
  return { options, operands, paths };
}

// macOS disks ignore letter case, so .GitHooks/pre-push is a read-only
// path too. git ls-tree has no case-blind pathspec, so the whole tree is
// listed and filtered here.
const underReadOnly = (path) => {
  const p = path.toLowerCase();
  return READ_ONLY.some((r) => p === r || p.startsWith(`${r}/`));
};

// The read-only entries of a commit's tree: path -> "mode object". The
// top level is listed first, so a large tree never floods the output: only
// the names that match .githooks, .claude or .mcp.json in any case are
// listed in full.
const READ_ONLY_TOPS = new Set(READ_ONLY.map((p) => p.split('/')[0]));

function readOnlyEntries(top, commit) {
  if (commit === EMPTY_TREE) return new Map();
  const list = (...args) => {
    const r = gitAt(top, 'ls-tree', '-z', '--full-tree', ...args);
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout;
  };
  const names = list(commit).split('\0').filter(Boolean).map((line) => line.split('\t')[1]).filter((name) => READ_ONLY_TOPS.has(name.toLowerCase()));
  if (names.length === 0) return new Map();
  return new Map([...treeHooks(list('-r', commit, '--', ...names), 2)].filter(([path]) => underReadOnly(path)));
}

// The first read-only folder that a commit in range changed, or null.
// --full-history keeps side-branch commits that a rebase replays.
function replayTouches(top, range) {
  for (const [k, path] of READ_ONLY.entries()) {
    const r = gitAt(top, 'rev-list', '-1', '--full-history', ...range, '--', `:(icase)${path}`);
    if (r.status !== 0) throw new Unsure();
    if (r.stdout.trim() !== '') return READ_ONLY_SHOWN[k];
  }
  return null;
}

const firstDiff = (x, y) => [...new Set([...x.keys(), ...y.keys()])].sort().find((k) => x.get(k) !== y.get(k)) ?? null;

const firstDifference = (top, a, b) => firstDiff(readOnlyEntries(top, a), readOnlyEntries(top, b));

const commitOf = (top, name) => {
  const r = gitAt(top, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`);
  return r.status === 0 ? r.stdout.trim() : null;
};

// What git switch or git checkout would check out for a name: a local
// branch, then any commit, then the one remote branch of that name, which
// git would track (unless --no-guess).
function targetOf(top, name, guess) {
  const ref = name === '-' ? '@{-1}' : name;
  const found = commitOf(top, `refs/heads/${ref}`) ?? commitOf(top, ref);
  if (found || !guess) return found;
  const remote = gitAt(top, 'for-each-ref', '--format=%(objectname)', `refs/remotes/*/${ref}`);
  const lines = remote.status === 0 ? remote.stdout.split('\n').filter(Boolean) : [];
  return lines.length === 1 ? lines[0] : null;
}

// The path that a pathspec could write under a read-only path, or null.
// A pattern or pathspec magic could match one, so it counts. macOS disks
// ignore letter case, so the compare does too.
function pathTouches(top, dir, spec) {
  if (spec.startsWith(':') || /[*?[\\]/.test(spec)) return spec;
  const rel = relative(top, resolve(realpathSync(dir), spec)).split(sep).join('/').toLowerCase();
  if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return null;
  return READ_ONLY.some((p) => rel === '' || rel === p || rel.startsWith(`${p}/`) || p.startsWith(`${rel}/`)) ? spec : null;
}

class Unsure extends Error {}
const need = (value) => {
  if (value === null || value === undefined) throw new Unsure();
  return value;
};

function switchChange(top, head, args) {
  const p = need(parseOptions(args, SWITCH_OPTIONS));
  const operands = [...p.operands, ...(p.paths ?? [])];
  if (p.options.has('--orphan')) return firstDifference(top, head, EMPTY_TREE);
  if (p.options.has('--create') || p.options.has('--force-create')) {
    // With no start point, the new branch starts at HEAD: nothing changes.
    return operands.length === 0 ? null : firstDifference(top, head, need(commitOf(top, operands[0])));
  }
  if (operands.length === 0) return null;
  const guess = !p.options.has('--no-guess') && !p.options.has('--detach');
  return firstDifference(top, head, need(targetOf(top, operands[0], guess)));
}

function checkoutChange(top, head, args, dir) {
  const p = need(parseOptions(args, CHECKOUT_OPTIONS));
  if (p.options.has('--pathspec-from-file')) throw new Unsure();
  const touched = (paths) => paths.map((s) => pathTouches(top, dir, s)).find(Boolean) ?? null;
  // "git checkout <branch> --" names no path: it is a switch.
  if (p.paths !== null && p.paths.length > 0) return touched(p.paths);
  const ops = p.operands;
  if (p.options.has('-b') || p.options.has('-B') || p.options.has('--orphan')) {
    return ops.length === 0 ? null : firstDifference(top, head, need(commitOf(top, ops[0])));
  }
  if (ops.length === 0) return null;
  const ref = ops[0] === '-' ? '@{-1}' : ops[0];
  const commit = commitOf(top, `refs/heads/${ref}`) ?? commitOf(top, ref);
  if (commit) return ops.length === 1 ? firstDifference(top, head, commit) : touched(ops.slice(1));
  // A single name that is no commit may be a remote branch git would track.
  const remote = ops.length === 1 && !p.options.has('--no-guess') ? targetOf(top, ops[0], true) : null;
  return remote ? firstDifference(top, head, remote) : touched(ops);
}

// --continue, --skip and --abort resume a rebase from the state git saved
// under .git/. They run in the sandbox, never in the owner's shell: there
// a sandboxed command's writes to that state could run any program.
// --quit, --edit-todo and --show-current-patch write no tree. git accepts
// a unique prefix of a long option, so a word that may be the prefix of a
// resume counts as one.
const REBASE_RESUMES = ['--continue', '--skip', '--abort'];

const mayResume = (args) =>
  args.some((w) => {
    const name = w.split('=')[0];
    return name.length >= 3 && name.startsWith('--') && REBASE_RESUMES.some((a) => a.startsWith(name));
  });

// A sandboxed resume cannot write a read-only path either: git stops
// half-way, and with an edited todo list it finishes without the branch's
// change. So the guard reads the saved state, only ever to refuse: never
// to let a command through or to send one to the owner. Each value it
// reads must be a full object ID, and no value reaches git as an option
// or a path. Forged state that parses gains nothing: in the sandbox, the
// resume it drives can do nothing another sandboxed command cannot.
const FULL_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const STATE_MAX = 16 * 1024 * 1024;

// The folder of the rebase under way, or null when none is.
function rebaseFolder(top) {
  const found = [];
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const r = gitAt(top, 'rev-parse', '--git-path', name);
    if (r.status !== 0) throw new Unsure();
    const path = resolve(top, r.stdout.trim());
    let st;
    try {
      st = lstatSync(path);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw new Unsure();
    }
    if (!st.isDirectory()) throw new Unsure();
    found.push({ name, path });
  }
  if (found.length > 1) throw new Unsure();
  return found[0] ?? null;
}

// A state file's text. A link, a pipe or a file past STATE_MAX makes the
// guard unsure; reading a pipe would hang it. The checks look at the file
// that is open, so a swap after them changes nothing: O_NOFOLLOW refuses a
// link and O_NONBLOCK keeps a pipe from blocking the open.
function stateText(folder, name, optional = false) {
  let fd;
  try {
    fd = openSync(join(folder.path, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw new Unsure();
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > STATE_MAX) throw new Unsure();
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

// A word that must be the full ID of a commit.
function commitId(top, word) {
  if (!FULL_ID.test(word ?? '') || commitOf(top, word) !== word) throw new Unsure();
  return word;
}

// A state file that holds one commit ID, such as orig-head or onto.
function stateId(top, folder, name, optional = false) {
  const text = stateText(folder, name, optional);
  if (text === null) return null;
  return commitId(top, text.endsWith('\n') ? text.slice(0, -1) : text);
}

// The first read-only path a commit changes from its parent.
function commitTouches(top, id) {
  const r = gitAt(top, 'rev-list', '--parents', '-n', '1', id);
  if (r.status !== 0) throw new Unsure();
  const ids = r.stdout.trim().split(' ');
  if (ids[0] !== id || ids.length > 2) throw new Unsure();
  return firstDifference(top, ids[1] ?? EMPTY_TREE, id);
}

// A rebase applies its autostash when it ends, on --continue, --skip or
// --abort. In the sandbox it leaves out a change to a read-only path,
// keeps the stash and still exits 0. The stash's parents are HEAD at the
// time, the index, and a commit of the untracked files when it has any.
function stashTouches(top, stash) {
  const r = gitAt(top, 'rev-list', '--parents', '-n', '1', stash);
  if (r.status !== 0) throw new Unsure();
  const [id, base, index, untracked, ...rest] = r.stdout.trim().split(' ');
  if (id !== stash || !index || rest.length > 0) throw new Unsure();
  return (
    firstDifference(top, base, stash) ??
    firstDifference(top, base, index) ??
    (untracked ? firstDifference(top, EMPTY_TREE, untracked) : null)
  );
}

// The read-only entries of the index; a conflict counts as "unmerged".
function indexEntries(top) {
  const r = gitAt(top, 'ls-files', '--stage', '-z', '--', ...READ_ONLY.map((p) => `:(icase)${p}`));
  if (r.status !== 0) throw new Unsure();
  const out = new Map();
  for (const line of r.stdout.split('\0').filter(Boolean)) {
    const tab = line.indexOf('\t');
    const [mode, id, stage] = line.slice(0, tab).split(' ');
    const path = line.slice(tab + 1);
    if (underReadOnly(path)) out.set(path, stage === '0' ? `${mode} ${id}` : 'unmerged');
  }
  return out;
}

// The todo commands that apply a commit, and those that write no tree.
// git writes update-ref lines for --update-refs and label lines for
// --rebase-merges; the guard reads only their command word. Any other line
// makes the guard unsure: reset and merge write the tree from a label, and
// exec runs a command the guard does not read, as at a rebase start.
const TODO_PICKS = new Set(['pick', 'p', 'reword', 'r', 'edit', 'e', 'squash', 's', 'fixup', 'f']);
const TODO_DROPS = new Set(['drop', 'd']);
const TODO_NONE = new Set(['break', 'b', 'noop', 'label', 'l', 'update-ref', 'u']);

// The first read-only path a commit left in the todo list changes.
function todoTouches(top, text) {
  for (const line of text.split('\n')) {
    const words = line.trim().split(/\s+/);
    const command = words[0];
    if (command === '' || command.startsWith('#') || TODO_NONE.has(command)) continue;
    if (!TODO_PICKS.has(command) && !TODO_DROPS.has(command)) throw new Unsure();
    const at = (command === 'fixup' || command === 'f') && /^-[Cc]$/.test(words[1] ?? '') ? 2 : 1;
    const id = commitId(top, words[at]);
    const path = TODO_PICKS.has(command) ? commitTouches(top, id) : null;
    if (path) return path;
  }
  return null;
}

// A read-only path the branch changed, whose change the rebase would end
// without. last holds the read-only entries the rebase ends with.
function droppedPath(top, onto, origHead, last) {
  const base = readOnlyEntries(top, need(mergeBase(top, onto, origHead)));
  const ours = readOnlyEntries(top, onto);
  const theirs = readOnlyEntries(top, origHead);
  for (const path of [...new Set([...base.keys(), ...theirs.keys()])].sort()) {
    if (theirs.get(path) === base.get(path)) continue;
    // Both sides changed it, each its own way: git would merge it, which
    // the guard does not model.
    if (ours.get(path) !== base.get(path) && ours.get(path) !== theirs.get(path)) throw new Unsure();
    if (last.get(path) !== theirs.get(path)) return path;
  }
  return null;
}

// The verdict for git rebase --continue, --skip or --abort: the read-only
// path it would write or end the rebase without, the one its autostash
// would leave out, or null. git takes a resume only as the one word after
// git rebase.
function resumeVerdict(top, head, args) {
  const p = need(parseOptions(args, REBASE_OPTIONS));
  const action = REBASE_RESUMES.find((a) => p.options.has(a));
  if (args.length !== 1 || !action) throw new Unsure();
  const folder = rebaseFolder(top);
  // With no rebase under way, git only prints an error.
  if (folder === null) return null;
  const tip = need(head === EMPTY_TREE ? null : head);
  const origHead = stateId(top, folder, 'orig-head');
  const onto = stateId(top, folder, 'onto');
  const stash = stateId(top, folder, 'autostash', true);
  const stashed = stash === null ? null : stashTouches(top, stash);
  if (stashed) return `resumeStash:${stashed}`;
  const change = resumeChange(top, tip, action, folder, origHead, onto);
  return change ? `resumeReadOnly:${change}` : null;
}

function resumeChange(top, tip, action, folder, origHead, onto) {
  // --abort puts back the branch tip, in the index and the tree.
  if (action === '--abort') return firstDifference(top, tip, origHead) ?? firstDiff(indexEntries(top), readOnlyEntries(top, origHead));
  // --skip first puts the index and the tree back to HEAD.
  const skipped = action === '--skip' ? firstDiff(indexEntries(top), readOnlyEntries(top, tip)) : null;
  if (skipped) return skipped;
  // git rebase --edit-todo can pick any commit, so the todo list is read
  // whether or not the branch changes a read-only path.
  const left = folder.name === 'rebase-merge' ? todoTouches(top, stateText(folder, 'git-rebase-todo')) : null;
  if (left) return left;
  const replayed = replayTouches(top, [origHead, `^${onto}`]);
  if (!replayed) return null;
  // --apply saves numbered patches, not a todo list, and the guard reads no
  // count: it cannot tell which commits remain.
  if (folder.name === 'rebase-apply') return replayed;
  return droppedPath(top, onto, origHead, action === '--skip' ? readOnlyEntries(top, tip) : indexEntries(top));
}

function rebaseChange(top, head, args) {
  const p = need(parseOptions(args, REBASE_OPTIONS));
  if (REBASE_ACTIONS.some((a) => p.options.has(a))) return null;
  const ops = [...p.operands, ...(p.paths ?? [])];
  if (ops.length > 2) throw new Unsure();
  const root = p.options.has('--root');
  let tip = need(head);
  if (ops.length === 2) {
    // git rebase <upstream> <branch> first switches to <branch>.
    tip = need(targetOf(top, ops[1], false));
    const moved = firstDifference(top, head, tip);
    if (moved) return moved;
  }
  const upstream = root ? null : need(commitOf(top, ops[0] ?? '@{upstream}'));
  const base = root ? null : need(mergeBase(top, upstream, tip));
  let onto = upstream ?? EMPTY_TREE;
  if (p.options.has('--onto')) onto = need(commitOf(top, p.options.get('--onto')));
  else if (p.options.has('--keep-base')) onto = base;
  // With no upstream named, git uses the fork point, which this check does
  // not model, so the rebase counts as one that does work.
  const forkPoint = p.options.has('--fork-point') || (ops.length === 0 && !p.options.has('--no-fork-point'));
  const forced = [...p.options.keys()].some((o) => !REBASE_NOOP_SAFE.has(o));
  // The upstream is already in the branch: git says it is up to date.
  if (!forced && !forkPoint && onto === upstream && base === upstream) return null;
  // The replayed commits rewrite any read-only path they changed.
  return firstDifference(top, tip, onto) ?? replayTouches(top, [root ? tip : `${base}..${tip}`]);
}

function mergeBase(top, a, b) {
  const r = gitAt(top, 'merge-base', a, b);
  return r.status === 0 ? r.stdout.trim() : null;
}

const hasProgramGlobal = (globals) => globals.some((w) => PROGRAM_GLOBALS.some((o) => w === o || w.startsWith(`${o}=`)));

// The git subcommand a segment runs, through any aliases when the word is
// no builtin. Returns 'alias' when the aliases end in a shell command, a
// tree writer or a word git does not know, or when config the lookup
// cannot see could define the alias: a variable before git, an earlier
// segment, or a global option such as -c or --git-dir.
function treeSub(words, git, globals, cwd, alone, at) {
  if (git.sub === undefined || BUILTINS.has(git.sub)) return git.sub;
  if (!alone || at !== 0 || hasProgramGlobal(globals)) return 'alias';
  const dir = gitDir(words, cwd);
  if (dir === null) return 'alias';
  let word = git.sub;
  // git follows an alias to another alias, and skips options before it.
  for (let depth = 0; depth < 10; depth += 1) {
    const alias = gitAt(dir, 'config', '--get', `alias.${word}`);
    // No alias: the word is a command git finds on PATH (git lfs).
    if (alias.status !== 0) return depth === 0 ? git.sub : 'alias';
    const value = alias.stdout.trim();
    if (value.startsWith('!')) return 'alias';
    const next = value.split(/\s+/).find((w) => !w.startsWith('-'));
    if (next === undefined || TREE_WRITERS.has(next)) return 'alias';
    if (BUILTINS.has(next)) return git.sub;
    word = next;
  }
  return 'alias';
}

// alone: the segment is the whole command, with no expansion or
// redirection, so git meets the state the guard reads and gets its words.
function halfApplyVerdict(words, cwd, alone) {
  const git = gitSub(words);
  if (!git) return null;
  const at = words.findIndex(isGit);
  const globals = words.slice(at + 1, words.length - git.args.length - 1);
  const sub = treeSub(words, git, globals, cwd, alone, at);
  // The text of an alias does not show what runs, so it never goes to the
  // owner.
  if (sub === 'alias') return 'treeAlias';
  if (!TREE_WRITERS.has(sub)) return null;
  // A wrapper (xargs, echo), a variable or a global option could change
  // the words, the tree or the subcommand git gets.
  if (!alone || at !== 0 || hasProgramGlobal(globals) || git.args.some(dynamic)) return 'treeForm';
  const dir = gitDir(words, cwd);
  if (dir === null) return 'treeForm';
  const state = repoState(dir);
  if (state === 'outside' || state === 'git-dir') return null;
  // A resume the guard cannot read is refused, never sent to the owner.
  const resume = git.sub === 'rebase' && mayResume(git.args);
  const unsure = resume ? 'resumeUnsure' : 'halfApplyUnsure';
  if (state === 'error') return unsure;
  try {
    const top = gitAt(dir, 'rev-parse', '--show-toplevel');
    if (top.status !== 0) return unsure;
    const root = top.stdout.trim();
    // An unborn HEAD has an empty tree.
    const head = commitOf(root, 'HEAD') ?? (gitAt(root, 'symbolic-ref', '--quiet', 'HEAD').status === 0 ? EMPTY_TREE : null);
    if (resume) return resumeVerdict(root, head, git.args);
    const change =
      git.sub === 'switch' ? switchChange(root, need(head), git.args)
        : git.sub === 'checkout' ? checkoutChange(root, need(head), git.args, dir)
          : rebaseChange(root, head === EMPTY_TREE ? null : head, git.args);
    return change ? `halfApply:${change}` : null;
  } catch {
    return unsure;
  }
}

// These verdicts send the command to the owner, who runs it in their own
// shell, where no guard runs. So one is returned only after every segment
// and nested string has passed every other check: a command that another
// rule refuses gets that rule's message, never the owner route.
const OWNER_ROUTED = new Set(['hooksChanged', 'hooksBase', 'halfApply', 'halfApplyUnsure']);
const verdictKind = (why) => why.split(':')[0];

// The owner runs the exact text in their own shell, with no guard, so it
// must be one git command with literal words: no other command, no
// expansion and no redirection.
function plainGit(text) {
  const parts = segments(text);
  return parts.length === 1 && isGit(parts[0][0]) && !substitutesOrRedirects(text) && !/[<>]/.test(text);
}

// A shell that runs a string (sh -c, eval, or a shell reading a pipe)
// makes the quoted text a command. Elsewhere a quoted "git switch main" is
// only text, such as a commit message or a search pattern.
const SHELLS = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'yash', 'posh', 'tcsh', 'csh', 'fish', 'busybox',
  'eval', 'script', 'watch', 'su', 'flock', 'parallel', 'ssh',
]);
const runsShell = (parts) => parts.some((words) => words.some((w) => SHELLS.has(w.split('/').pop())));
// Commands whose quoted words are text: a message, a title or a pattern.
// Any other program (python3 -c, node -e) may run its string.
const TEXT_COMMANDS = new Set(['git', 'gh', 'grep', 'egrep', 'fgrep', 'rg', 'echo', 'printf']);
const commandWord = (words) => (words.find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) ?? '').split('/').pop();
// The shell runs a $( ) or a backtick even inside double quotes, so a word
// that holds one is never text. segments() drops the quote kind, so one
// inside single quotes counts too: the guard fails closed there.
const SUBSTITUTES = /\$\(|`/;
// How deep the guard reads quoted command strings. Past it, a string that
// may run fails closed.
const MAX_DEPTH = 3;

function gitVerdict(text, agentType, cwd) {
  const owner = { verdict: null };
  const parts = segments(text);
  const context = { shell: runsShell(parts), alone: true, text: false };
  const hard = scan(text, agentType, cwd, 0, owner, context);
  if (hard) return hard;
  if (owner.verdict && !plainGit(text)) return 'ownerAlone';
  return owner.verdict;
}

// Checks a command and each quoted command string inside it. Returns the
// first verdict that is not owner-routed; keeps the first owner-routed one.
function scan(text, agentType, cwd, depth, owner, context) {
  let dir = cwd;
  const defer = (why) => {
    if (!why || !OWNER_ROUTED.has(verdictKind(why))) return why;
    owner.verdict ??= why;
    return null;
  };
  const parts = segments(text);
  // A shell in this string, such as sh at the end of a pipe inside a
  // substitution, runs the quoted text of the other segments.
  const shell = context.shell || runsShell(parts);
  if (parts.some(excluded) && substitutesOrRedirects(text)) return 'shellForm';
  // An earlier segment could move the refs a later switch is checked
  // against, and an expansion could change its words.
  const alone = context.alone && parts.length === 1 && !substitutesOrRedirects(text);
  for (const words of parts) {
    dir = afterCd(words, dir);
    // The shell removes quotes and backslashes before a program sees a
    // name, so .e'n'v is .env. Check the words as the program gets them.
    if (namesEnvFile(words.join(' '))) return 'env';
    if (words.some((w) => KEY_WORD.test(w))) return 'key';
    const ex = excluded(words);
    if (ex && runsProgram(ex, words)) return 'runsProgram';
    const pull = ex && pullVerdict(ex, words, dir);
    if (pull) return pull;
    const body = ex && bodyFileVerdict(ex, dir);
    if (body) return body;
    if (ex && mergeDeletesBranch(ex)) return 'mergeDelete';
    if (writesRefs(words)) return 'refWrite';
    const fetch = ex && fetchVerdict(ex);
    if (fetch) return fetch;
    const unpushed = ex && prUnpushedVerdict(ex, dir);
    if (unpushed) return unpushed;
    // Quoted text that names a push or a switch is no command: it neither
    // half-applies nor goes to the owner.
    const hooksChanged = ex && !context.text && defer(hooksChangedVerdict(ex, words, dir));
    if (hooksChanged) return hooksChanged;
    if (bypassesHooks(words)) return 'hook';
    const hooks = hooksVerdict(words, dir);
    if (hooks) return hooks;
    const push = pushVerdict(words);
    if (push) return push;
    const gh = ghVerdict(words, agentType);
    if (gh) return gh;
    const risky = gitRiskyOption(words);
    if (risky) return risky;
    const half = !context.text && defer(halfApplyVerdict(words, dir, alone));
    if (half) return half;
    if (grepReadsEnv(words)) return 'grep';
    if (searchReadsIgnored(words)) return 'ignored';
    for (const w of words) {
      const substitutes = SUBSTITUTES.test(w);
      if (!substitutes && !/\s/.test(w)) continue;
      const text = !substitutes && (context.text || (TEXT_COMMANDS.has(commandWord(words)) && !shell));
      if (depth >= MAX_DEPTH) {
        if (!text) return 'deepNesting';
        continue;
      }
      const nested = scan(w, agentType, dir, depth + 1, owner, { shell, alone, text });
      if (nested) return nested;
    }
  }
  return null;
}

// The way out of a resume the guard refuses. --quit ends the rebase, keeps
// an autostash in the stash list and writes no file; the branch still
// points where it did before the rebase. git switch would refuse the
// stopped step's local changes, so checkout -f drops them; the guard checks
// that checkout like any other, and sends it to the owner when it changes
// a read-only path.
const RESUME_WAY_OUT =
  'Instead: run `git rebase --quit`. It ends the rebase, keeps any autostash in the stash list, and leaves the branch where it was before the rebase. ' +
  'Then run `git checkout -f <branch>` to drop the stopped step and return to the branch; the guard sends that command to the owner when it changes a read-only path. ' +
  'Then tell the lead which resume was refused and why.';

const MESSAGES = {
  env:
    'this command names a .env file, or a file ending in .env, other than .env.example. No tool reads, prints or edits a .env file. ' +
    'Instead: name the variable and the committed script that reads it; that script prints only whether the variable is set. ' +
    'To find where code loads the variables, search for dotenv or the variable name. ' +
    "To keep .env files out of a search, add --exclude='.env*'. " +
    'To mention the file name in a commit message, write the message to a file and use git commit -F <file>.',
  key:
    'this command names a key file: a name ending in .pem or .key. A private key or certificate is a secret, so no tool reads, prints or edits one. ' +
    'Instead: name the variable or setting that points the code at the file. ' +
    'To mention the file name in a commit message, write the message to a file and use git commit -F <file>.',
  hook:
    'this command bypasses a git hook (--no-verify, commit -n, or a change to core.hooksPath). ' +
    'Instead: fix what the hook reported and commit again. scripts/setup.sh is the one place that sets core.hooksPath.',
  hooksOff:
    "the kit's git hooks are off in this repository: core.hooksPath is not .githooks, so no secret scan or check would run. Instead: run sh scripts/setup.sh, then retry.",
  hooksUnknown:
    "git commit, fetch, pull, push and ls-remote must name the repository path literally (no $VAR, $(...) or backticks after cd or git -C), so the guard can check the kit's git hooks. Instead: use the literal path.",
  hooksChanged: (command) =>
    `\`.githooks/\` differs from main, so this command would run hooks that main never reviewed. Instead: ask the owner to run \`${command}\` in their own shell.`,
  hooksBase: (command) =>
    'this command runs outside the sandbox, and the guard cannot check `.githooks/`: HEAD and origin/main have no merge base, or a git call failed. ' +
    `Instead: ask the owner to run \`${command}\` in their own shell.`,
  halfApply: (command, path) =>
    `this command would change \`${path}\`, which the sandbox keeps read-only, so git would half-apply it. Instead: ask the owner to run \`${command}\` in their own shell.`,
  halfApplyUnsure: (command) =>
    'the guard cannot tell whether this command would change a path the sandbox keeps read-only (`.githooks/`, `.claude/settings.json`, `.claude/hooks/`, `.claude/agents/` and others), so git could half-apply it: a git call failed, a name did not resolve, or an option is unknown to the guard.' +
    `Instead: ask the owner to run \`${command}\` in their own shell.`,
  resumeReadOnly: (command, path) =>
    `\`${command}\` would change \`${path}\`, or end the rebase without the branch's change to it. ` +
    'The sandbox keeps that path read-only, so git would stop half-way, or exit 0 with the change left out. A resume runs only in the sandbox, never in the owner\'s shell. ' +
    RESUME_WAY_OUT,
  resumeStash: (command, path) =>
    `\`${command}\` would apply an autostash that changes \`${path}\`, which the sandbox keeps read-only. ` +
    'git would leave that change out, keep the stash, and still exit 0, so the folder would look done while it is half-applied. A resume runs only in the sandbox, never in the owner\'s shell. ' +
    RESUME_WAY_OUT,
  resumeUnsure: (command) =>
    `the guard cannot tell whether \`${command}\` would change a path the sandbox keeps read-only (\`.githooks/\`, \`.claude/settings.json\`, \`.claude/hooks/\`, \`.claude/agents/\` and others): ` +
    'a git call failed, an option is unknown to the guard, or the saved rebase state holds a value or a todo command (exec, reset, merge) the guard does not read. A resume runs only in the sandbox, never in the owner\'s shell. ' +
    RESUME_WAY_OUT,
  treeForm:
    'a git switch, checkout or rebase must run as a command of its own, so the guard can check what it would change: git as the first word, literal words, and no other command in the line. ' +
    'Outside single quotes it may hold none of $ ` { } * ? [ ] ( ) ~ ^ # < >, and no variable may come before git. It may not use git -c, --config-env, --exec-path, --git-dir, --work-tree or --bare. ' +
    "Instead: run it that way, with git -C <path> for another folder, and quote a revision, such as 'HEAD~1'. " +
    'To mention it in a commit message, write the message to a file and use git commit -F <file>.',
  treeAlias:
    'this command is a git alias, or may be one, and its text does not show what git will run: a shell command, a switch, a checkout or a rebase. Config that the guard cannot read (git -c, a variable, another command in the line) may define it. ' +
    'Instead: run the git command the alias stands for, on its own. ' +
    'To mention it in a commit message, write the message to a file and use git commit -F <file>.',
  deepNesting:
    'this command nests command strings more than 3 levels deep. ' +
    'Such a string is a $( ), a backtick, or a quoted string that may run as a command. ' +
    'The guard reads 3 levels, so it cannot check the command there. A $( or a backtick inside single quotes counts too. ' +
    'Instead: run the inner command on its own, or write the text to a file and pass the file.',
  ownerAlone:
    'this command needs the owner, who runs it outside the sandbox with no guard, so it must be one git command on its own, with literal words and no redirection. ' +
    'Instead: run the git command by itself, with git -C <path> for another folder. The guard then names it for the owner.',
  fetch:
    'git fetch runs outside the sandbox, and a refspec can rewrite any ref, origin/main included. Only git fetch, git fetch origin and git fetch origin <branch> pass, with --prune, -p, --quiet or -q. ' +
    'Instead: run git fetch origin, then use origin/<branch>.',
  prUnpushed:
    'gh pr create pushes the branch itself when origin lacks HEAD, outside the sandbox and out of the guard\'s sight. ' +
    'Instead: push the branch first with git push origin <your-branch>, then open the pull request.',
  push:
    'this force push names no branch, names HEAD or @, or names main or master. ' +
    'Instead: name the remote and your branch, for example git push origin --force-with-lease <your-branch>. Main and master are never force-pushed.',
  mirror:
    'git push --mirror overwrites every branch on the remote, main included. Instead: push one named branch, for example git push origin <your-branch>.',
  onto:
    'this push writes main or master from another branch. Code reaches main only by merging a pull request. ' +
    'Instead: push your branch with git push origin <your-branch>, and open a pull request.',
  mergeRole:
    'Only the lead merges a pull request. Instead: return the pull request URL to the lead with your evidence.',
  editBase:
    'gh pr edit --base moves the pull request onto another branch. Instead: keep the base the brief names; edit the title or body only.',
  admin:
    'gh pr merge --admin merges past the branch rules and red checks. Instead: wait for green CI with gh pr checks --watch, then merge without --admin.',
  rebaseExec:
    'git rebase --exec runs a command on each commit, out of the guard\'s sight. Instead: run git rebase origin/main, then run scripts/check.',
  diffFile:
    'git diff --no-index can read any file, .env files included. Instead: diff tracked files with git diff <range>.',
  gitOutput:
    '--output makes git write a file. Instead: let git print its output.',
  addForce:
    'git add --force stages files .gitignore keeps out, such as .env files. Instead: stage only files git does not ignore; a change to .gitignore needs a brief that names it.',
  switchForce:
    'git switch --force or --discard-changes throws away uncommitted work. Instead: commit or stash the work, then switch.',
  ignored:
    'this search reads files git ignores, .env files included (rg -u, rg --no-ignore, or git grep --no-index). ' +
    'Instead: drop that flag. rg and git grep skip ignored files by default.',
  delete:
    'this push deletes main or master. Main and master are never deleted from the remote. Instead: delete only your own branch, for example git push origin --delete <your-branch>.',
  runsProgram:
    'this command runs outside the sandbox, and --upload-pack, --receive-pack, --exec (or a prefix of one), git ls-remote -u, git -c, --config-env, --exec-path or a variable set before the command can make git or gh run a program it names. ' +
    'Instead: drop the option or the variable. The remote origin needs no program named.',
  bodyFile:
    "gh pr create and gh pr edit post a body file to GitHub from outside the sandbox, so the file must be a regular file under this repository's .review/ folder: no symlink, no -, no path outside it. " +
    'Instead: write the body to .review/pr-body.md and pass --body-file .review/pr-body.md.',
  refWrite:
    "this command could move a remote-tracking ref, such as origin/main, that the guard's hooks check measures from: git update-ref, git replace, a symbolic-ref or branch -r that writes, a push to a repo other than origin or to a ref outside refs/heads/, or a path in .git/refs or packed-refs. " +
    'Instead: let git fetch origin update the remote-tracking refs, and push only branches to origin, for example git push origin <your-branch>. ' +
    'To mention such a name in a commit message, write the message to a file and use git commit -F <file>.',
  bareRepo:
    'this command runs outside the sandbox in a bare repository or inside a .git folder, whose config and hooks a sandboxed command can write. Instead: run it from the work tree of the project.',
  mergeDelete:
    'gh pr merge --delete-branch (-d) checks out the base branch and pulls outside the sandbox, so git would run the hooks in .githooks/. ' +
    'Instead: merge with gh pr merge <number> --merge, then run git switch main and git pull --ff-only.',
  mergeBody:
    'gh pr merge posts no file (--body-file or -F). Instead: merge with gh pr merge <number> --merge, with no body file.',
  pull:
    'git pull runs outside the sandbox, so only a fast-forward of main from origin passes: git pull --ff-only, or git pull --ff-only origin main, with main checked out. ' +
    'Instead: run git switch main, then git pull --ff-only. To bring main into your branch, run git fetch origin, then git rebase origin/main.',
  shellForm:
    'this command holds a command that runs outside the sandbox (git fetch, pull, push or ls-remote, or gh pr), so it may not use $ outside single quotes, backticks, <(...), >(...), a here-document, a redirection to a file, a subshell, or an unquoted { } * ? [ ] ~ ^ # that the shell would expand. ' +
    'Instead: run each part as its own command, write each value literally, and quote any text that holds those characters. 2>&1, >/dev/null and 2>/dev/null are fine.',
  grep:
    'this recursive grep can read .env files and print their lines. ' +
    "Instead: add --exclude='.env*', which also covers .env.* and .envrc, or use rg or git grep, which skip files git ignores.",
};

export function verdict(command, agentType, cwd = process.cwd()) {
  if (namesEnvFile(command)) return 'env';
  if (namesKeyFile(command)) return 'key';
  if (NAMES_REF_STORE.test(command)) return 'refWrite';
  return gitVerdict(command, agentType, cwd);
}

function refuse(text) {
  process.stderr.write(`Refused by ${NAME}: ${text}\n`);
  process.exit(2);
}

// Class 5. If the input format changes, a guard that passes what it cannot
// read would fail open without anyone noticing. It refuses instead.
function unreadable() {
  refuse(
    "the hook could not read a command from its input, so it refuses every command. Claude Code's hook input format may have changed. " +
      'Stop and tell the owner. Do not edit or remove the guard to get past it.',
  );
}

function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    unreadable();
  }
  const command = input?.tool_input?.command;
  if (typeof command !== 'string') unreadable();
  const cwd = typeof input?.cwd === 'string' ? input.cwd : process.cwd();
  const why = verdict(command, input?.agent_type, cwd);
  if (!why) return;
  // A verdict may carry a detail after its kind: "halfApply:<path>".
  const kind = verdictKind(why);
  const detail = why.slice(kind.length + 1);
  refuse(typeof MESSAGES[kind] === 'function' ? MESSAGES[kind](command, detail) : MESSAGES[kind]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
