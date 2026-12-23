import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Exercise the same symlink and three CLI entry points used on a second machine.
const repo = dirname(fileURLToPath(import.meta.url));
const fixtures = { 'pi-goal-x': process.env.GOAL_FIXTURE, 'pi-background-tasks': process.env.FUSION_FIXTURE };
test('deploy both → audit → simulated piup from another directory → independent rollback',
  { skip: !Object.values(fixtures).every(Boolean) && 'set GOAL_FIXTURE and FUSION_FIXTURE' }, t => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'junlin-machine-')));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const agent = join(home, 'agent');
    const bin = join(home, 'bin');
    mkdirSync(bin);
    const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, PI_CODING_AGENT_DIR: agent };
    symlinkSync(process.execPath, join(bin, 'node'));
    symlinkSync(join(repo, 'piup.mjs'), join(bin, 'piup'));
    writeFileSync(join(bin, 'pi'), `#!/bin/sh
case "$*" in
  --version) echo 1.11.0;;
  'update --all --no-approve') echo update >> "$HOME/updates";;
  *) exit 99;;
esac\n`, { mode: 0o700 });
    const run = (...args) => {
      const result = spawnSync(args[0], args.slice(1), { cwd: home, encoding: 'utf8', timeout: 30000, env });
      assert.equal(result.status, 0, result.stdout + result.stderr);
    };
    const sync = (...args) => run('node', join(repo, 'sync.mjs'), ...args);
    for (const [name, dir] of Object.entries(fixtures)) {
      const target = join(agent, 'npm/node_modules', name);
      mkdirSync(target, { recursive: true });
      for (const part of ['package.json', 'dist', 'extensions']) cpSync(join(dir, part), join(target, part), { recursive: true });
    }
    const settings = join(agent, 'settings.json');
    const background = { source: 'npm:pi-background-tasks', extensions: ['dist/extensions/background-tasks.js'] };
    const initial = { packages: [background, 'npm:pi-goal-x'], theme: 'local' };
    writeFileSync(settings, JSON.stringify(initial));
    sync('--apply', 'fusion');
    sync('--apply', 'goal');
    const deployed = readFileSync(settings, 'utf8');
    const packages = JSON.parse(deployed).packages;
    assert.ok(packages.includes('./opt/fusion/entry.ts') && packages.includes('./opt/junlin-goal/index.ts'));
    run('node', join(repo, 'audit.mjs'));
    run('piup');
    assert.equal(readFileSync(join(home, 'updates'), 'utf8'), 'update\n');
    assert.equal(readFileSync(settings, 'utf8'), deployed);
    sync('--rollback', 'fusion');
    assert.ok(JSON.parse(readFileSync(settings)).packages.includes('./opt/junlin-goal/index.ts'));
    assert.deepEqual(JSON.parse(readFileSync(settings)).packages[0], background);
    run('node', join(repo, 'audit.mjs'));
    sync('--rollback', 'goal');
    assert.deepEqual(JSON.parse(readFileSync(settings)), initial);
  });

test('Pi loads both published factories: lazy tools, result channel and paged Goal state',
  { skip: !process.env.FUSION_PI_FIXTURE || !Object.values(fixtures).every(Boolean) }, t => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'junlin-factories-')));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    for (const [name, dir] of Object.entries(fixtures)) {
      const target = join(home, 'npm/node_modules', name);
      mkdirSync(target, { recursive: true });
      for (const part of ['package.json', 'dist', 'extensions']) cpSync(join(dir, part), join(target, part), { recursive: true });
    }
    const loader = join(process.env.FUSION_PI_FIXTURE, 'dist/core/extensions/loader.js');
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { loadExtensions } from ${JSON.stringify(loader)};
      globalThis.fetch = () => { throw Error('offline'); };
      const { extensions, errors } = await loadExtensions(['extensions/fusion/entry.ts', 'extensions/goal/index.ts'], process.cwd());
      assert.deepEqual(errors, []);
      const [fusion, goal] = extensions;
      const active = (ext, name) => ext.tools.get(name).definition.defaultActive !== false;
      assert(fusion.commands.has('fusion') && goal.commands.has('goal'));
      for (const name of ['bg_run', 'bg_result', 'activate_fusion']) assert(active(fusion, name));
      for (const name of ['fusion_reason', 'fusion_research', 'fusion_investigate', 'fusion_validate']) assert(!active(fusion, name));
      for (const name of ['get_goal', 'create_goal']) assert(active(goal, name));
      for (const name of ['update_goal', 'set_goal_tasks', 'update_goal_task', 'goal_questionnaire', 'propose_goal_draft']) assert(!active(goal, name));
      const fields = goal.tools.get('get_goal').definition.parameters.properties;
      for (const key of ['section', 'task_id', 'cursor', 'verbose', 'include_history']) assert(key in fields);
    `], { cwd: repo, encoding: 'utf8', timeout: 15000,
      env: { HOME: home, PI_CODING_AGENT_DIR: home, PATH: process.env.PATH, JITI_FS_CACHE: 'false' } });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
