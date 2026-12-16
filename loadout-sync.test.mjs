import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const bg = 'dist/extensions/background-tasks.js', attr = 'dist/extensions/anthropic-attribution.js';
const fusion = './opt/fusion/entry.ts', goal = './opt/junlin-goal/index.ts';
const original = [{ source: 'npm:pi-background-tasks@2.6.10', skills: [] }, 'npm:pi-goal-x', 'npm:pi-codex-compaction'];
const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
function save(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
}

function fixture(t, stub = true) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'loadout-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const agent = join(cwd, 'agent'), repo = join(cwd, 'repo');
  const settings = join(agent, 'settings.json');
  for (const path of ['sync.mjs', 'rpiv-sync.mjs', 'subagents-sync.mjs', 'loadout-sync.mjs', 'extensions', 'patches/manifest.json', 'inventory.json', 'scripts/patches.mjs']) {
    cpSync(join(import.meta.dirname, path), join(repo, path), { recursive: true });
  }
  // Stand in for the four release digests only in the disposable copy.
  if (stub) save(join(repo, 'extensions/fusion/pin.mjs'), `export function pinnedVersion() { return '2.6.10'; }`);
  save(join(cwd, 'pi'), '#!/bin/sh\n[ "$1" = --version ] || exit 1\necho 1.10.0\n');
  chmodSync(join(cwd, 'pi'), 0o700);
  save(settings, { packages: original, defaultTools: ['+codemode'], theme: 'private' });
  for (const [name, version, entries, extra] of [
    ['pi-background-tasks', '2.6.10', [bg, attr], ['extension', 'fusion-extension', 'delegate-extension'].map(x => `dist/src/${x}.js`)],
    ['pi-goal-x', '0.36.4', ['extensions/goal.ts'], ['dist/shell.js']],
  ]) {
    const dir = join(agent, 'npm/node_modules', name);
    save(join(dir, 'package.json'), { name, version, pi: { extensions: entries.map(x => './' + x) } });
    for (const file of [...entries, ...extra]) save(join(dir, file), 'throw Error("must not import")');
  }
  const env = { HOME: cwd, PATH: cwd, PI_CODING_AGENT_DIR: agent };
  function run(ok, ...args) {
    const { status, stderr, stdout } = spawnSync(process.execPath, [join(repo, 'sync.mjs'), ...args], { cwd, env, encoding: 'utf8' });
    assert.equal(status, ok ? 0 : 1, stderr + stdout);
    return stdout + stderr;
  }
  return { agent, repo, cwd, settings, env, run, apply: key => run(true, '--apply', key), undo: key => run(true, '--rollback', key) };
}

test('rollback after upgrade requires the same native entry, not the old version', t => {
  const { agent, settings, apply, undo, run } = fixture(t);
  apply('goal');
  const path = join(agent,'npm/node_modules/pi-goal-x/package.json');
  const next = { ...json(path), version:'0.37.0' };
  save(path, { ...next, pi:{ extensions:[] } });
  run(false, '--rollback','goal');
  save(path,next);
  undo('goal');
  assert.deepEqual(json(settings).packages, original);
  run(false,'--apply','goal');
});

for (const first of ['goal', 'fusion']) test(`${first} first: preview, persistent pair, idempotence, independent rollback`, t => {
  const { settings, agent, run, apply, undo } = fixture(t);
  const initial = read(settings);
  assert.match(run(true, 'fusion', 'goal'), /install/);
  assert.equal(read(settings), initial);
  assert.ok(!existsSync(join(agent, 'opt')));
  const second = first === 'goal' ? 'fusion' : 'goal';
  apply(first); apply(second);
  const data = json(settings);
  assert.deepEqual(data.packages, [{ ...original[0], extensions: [attr] }, fusion, { source: original[1], extensions: [] }, goal, original[2]]);
  const backup = join(agent, `.${first}-loadout.rollback.json`);
  assert.equal(statSync(backup).mode & 0o777, 0o600);
  assert.ok(!read(backup).includes('private'));
  const ino = statSync(settings).ino;
  assert.match(apply(first), /current/);
  assert.equal(statSync(settings).ino, ino);
  data.packages.unshift('npm:unrelated'); data.theme = 'new'; save(settings, data);
  undo(first);
  assert.ok(existsSync(join(agent, 'opt/compaction.mjs')));
  assert.match(apply(second), /current/);
  undo(second);
  assert.deepEqual(json(settings), { packages: ['npm:unrelated', ...original], theme: 'new', defaultTools: ['+codemode'] });
  assert.ok(!existsSync(backup));
});

test('preserve attribution denial and adopt exact manual pair only with explicit matching original', t => {
  const { settings, agent, run, apply, undo, cwd } = fixture(t);
  const source = { ...original[0], extensions: [bg] };
  save(settings, { packages: [source] }); apply('fusion');
  assert.deepEqual(json(settings).packages, [{ ...source, extensions: [] }, fusion]);
  const backup = join(agent, '.fusion-loadout.rollback.json'); rmSync(backup);
  assert.match(run(true, 'fusion'), /manual/);
  run(false, '--apply', 'fusion'); run(false, '--rollback', 'fusion');
  const file = join(cwd, 'original.json'); save(file, original[0]);
  run(false, '--apply', 'fusion', '--adopt-from', file);
  assert.ok(!existsSync(backup));
  save(file, source); const ino = statSync(settings).ino;
  run(true, '--apply', 'fusion', '--adopt-from', file);
  assert.equal(statSync(settings).ino, ino);
  undo('fusion'); assert.deepEqual(json(settings).packages, [source]);
});

test('managed updates keep original, reject drift and cannot change a shared guard under another wrapper', t => {
  const { agent, repo, run, apply, undo, settings } = fixture(t);
  apply('goal'); apply('fusion');
  const src = join(repo, 'extensions/goal/profile.mjs'), dst = join(agent, 'opt/junlin-goal/profile.mjs');
  save(src, 'new'); assert.match(run(true, 'goal'), /update/); apply('goal'); assert.equal(read(dst), 'new');
  save(join(repo, 'extensions/compaction.mjs'), 'new guard');
  run(false, '--apply', 'goal'); undo('fusion'); apply('goal');
  assert.equal(read(join(agent, 'opt/compaction.mjs')), 'new guard');
  save(dst, 'local'); run(false, '--apply', 'goal'); run(false, '--rollback', 'goal');
  save(dst, 'new'); const data = json(settings); data.packages[1].extensions.push('local'); save(settings, data);
  run(false, '--rollback', 'goal'); data.packages[1].extensions.pop(); save(settings, data);
  undo('goal'); assert.deepEqual(json(settings).packages, original);
});

test('refuse ambiguous scope, permissions, sources, order, host and package versions', t => {
  const { cwd, settings, agent, run } = fixture(t);
  for (const data of [
    { defaultTools: ['-get_goal'] }, { defaultTools: ['bash'] }, { codemode: { mode: 'only' } }, { extensions: [goal] },
    ...[[original[1], original[1]], [original[2], original[1]], ['npm:pi-goal-x@latest'], [{ source: original[1], enabled: false }],
      [{ source: original[1], extensions: [] }], [original[1], './opt/junlin-goal'], [original[1], goal]].map(packages => ({ packages })),
  ]) {
    save(settings, { packages: original, ...data }); run(false, '--apply', 'goal');
  }
  save(settings, { packages: original });
  const project = join(cwd, '.pi/settings.json');
  save(project, { packages: [] });
  assert.match(run(true, 'goal'), /install/);
  save(project, { packages: [original[1]] });
  run(false, '--apply', 'goal'); rmSync(project);
  const shadow = join(cwd, '.pi/extensions/goal.ts'); save(shadow, ''); run(false, '--apply', 'goal'); rmSync(shadow);
  const manifest = join(agent, 'npm/node_modules/pi-goal-x/package.json'), pkg = json(manifest);
  save(manifest, { ...pkg, pi: { extensions: ['./extensions/goal.ts', './unknown.ts'] } }); run(false, '--apply', 'goal');
  save(manifest, { ...pkg, version: 'next' }); run(false, '--apply', 'goal'); save(manifest, pkg);
  save(join(cwd, 'pi'), '#!/bin/sh\necho 1.11.0\n'); run(false, '--apply', 'goal');
  assert.ok(!existsSync(join(agent, 'opt')));
});

test('Fusion cannot elevate an excluded background entry or guess glob semantics', t => {
  const { agent, settings, run } = fixture(t);
  for (const extensions of [[attr], [], ['*'], [bg, 'unknown'], [bg, bg]]) {
    save(settings, { packages: [{ ...original[0], extensions }] });
    const before = read(settings); run(false, '--apply', 'fusion'); assert.equal(read(settings), before);
  }
  assert.ok(!existsSync(join(agent, 'opt')));
});

test('actual release pin rejects synthetic Fusion; links and occupied targets fail closed', t => {
  const { cwd, agent, run } = fixture(t, false);
  assert.match(run(false, '--apply', 'fusion'), /指纹/);
  const opt = join(agent, 'opt'); symlinkSync(cwd, opt); run(false, '--apply', 'goal'); rmSync(opt);
  save(join(opt, 'compaction.mjs'), 'foreign'); run(false, '--apply', 'goal'); rmSync(join(opt, 'compaction.mjs'));
  mkdirSync(join(opt, 'junlin-goal')); run(false, '--apply', 'goal'); rmSync(opt, { recursive: true });
  const shell = join(agent, 'npm/node_modules/pi-goal-x/dist/shell.js'); rmSync(shell); symlinkSync(join(cwd, 'pi'), shell);
  run(false, '--apply', 'goal'); assert.ok(!existsSync(opt));
});

test('Goal inspection reports the manual pair, never infers a string original or takes over stale files', t => {
  const { env, agent, repo, run, cwd, settings, apply, undo } = fixture(t);
  apply('goal');
  const backup = join(agent, '.goal-loadout.rollback.json'); rmSync(backup);
  const probe = `import { inspectLoadout } from './repo/loadout-sync.mjs';
    console.log(JSON.stringify(inspectLoadout(process.env.PI_CODING_AGENT_DIR, 'goal')));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { env, cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { state: 'manual', version: '0.36.4', source: original[1], extensions: [], wrapper: goal });
  const file = join(cwd, 'original.json'); save(file, JSON.stringify(original[1]));
  const entry = join(agent, goal); save(entry, 'manual edit');
  run(false, '--apply', 'goal', '--adopt-from', file);
  assert.equal(read(entry), 'manual edit'); assert.ok(!existsSync(backup));
  save(entry, read(join(repo, 'extensions/goal/index.ts')));
  run(true, '--apply', 'goal', '--adopt-from', file);
  undo('goal'); assert.deepEqual(json(settings).packages, original);
});

test('reject altered records, extra files, guard drift and linked backup without replaying settings', t => {
  const { agent, run, settings, apply, undo } = fixture(t);
  apply('goal');
  const backup = join(agent, '.goal-loadout.rollback.json'), record = read(backup), managed = read(settings);
  const guard = join(agent, 'opt/compaction.mjs'), text = read(guard), extra = join(agent, 'opt/junlin-goal/local');
  save(guard, 'changed'); run(false, '--rollback', 'goal'); save(guard, text);
  save(extra, 'keep'); run(false, '--rollback', 'goal'); assert.equal(read(extra), 'keep'); rmSync(extra);
  save(backup, { ...json(backup), original: { source: original[1] } }); run(false, '--rollback', 'goal');
  rmSync(backup); symlinkSync(settings, backup); run(false, '--apply', 'goal'); rmSync(backup);
  assert.equal(read(settings), managed);
  save(backup, record); chmodSync(backup, 0o600); undo('goal');
});

test('late write failure undoes install, update and rollback, including metadata', t => {
  const { env, cwd, agent, repo, run, settings, apply, undo } = fixture(t);
  const hook = join(cwd, 'fault.cjs');
  save(hook, `const fs = require('node:fs'), rename = fs.renameSync;
    fs.renameSync = (from, to) => { if (to === process.env.FAIL) throw Error('injected'); return rename(from, to); };
    require('node:module').syncBuiltinESMExports();`);
  env.NODE_OPTIONS = '--require=' + hook; env.FAIL = settings;
  const before = read(settings), backup = join(agent, '.goal-loadout.rollback.json');
  assert.match(run(false, '--apply', 'goal'), /injected/);
  assert.equal(read(settings), before); assert.ok(!existsSync(backup)); assert.ok(!existsSync(join(agent, 'opt')));
  delete env.FAIL; apply('goal'); const managed = read(settings), record = read(backup);
  const entry = join(agent, goal), old = read(entry);
  save(join(repo, 'extensions/goal/index.ts'), 'changed');
  env.FAIL = backup; assert.match(run(false, '--apply', 'goal'), /injected/);
  assert.equal(read(entry), old); assert.equal(read(backup), record);
  env.FAIL = settings; assert.match(run(false, '--rollback', 'goal'), /injected/);
  assert.equal(read(settings), managed); assert.equal(read(backup), record);
  delete env.FAIL; undo('goal');
});
