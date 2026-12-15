import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./sync.mjs', import.meta.url));
const save = (file, data) => writeFileSync(file, JSON.stringify(data));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const pkg = '@tintinweb/pi-subagents';
function machine(t, version = '0.27.0') {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'agent-test-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const root = join(cwd, 'user');
  const config = join(root, 'subagents.json');
  const project = join(cwd, '.pi/subagents.json');
  mkdirSync(root);
  mkdirSync(join(cwd, '.pi'));
  if (version) {
    const dir = join(root, 'npm/node_modules', pkg);
    mkdirSync(join(dir, 'src'), { recursive: true });
    save(join(dir, 'package.json'), { name: pkg, version });
    writeFileSync(join(dir, 'src/index.ts'), '');
  }
  const env = { HOME: cwd, PI_CODING_AGENT_DIR: root, XDG_CONFIG_HOME: join(cwd, 'xdg') };
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
  return { cwd, root, config, project, env, run };
}

function workflowMachine(t) {
  const m = machine(t);
  const dir = join(m.root, 'npm/node_modules', pkg, 'skills/workflow-authoring');
  mkdirSync(dir, { recursive: true });
  const skill = join(dir, 'SKILL.md');
  writeFileSync(skill, '---\nname: workflow-authoring\n---\nReference for scripts');
  return { ...m, skill };
}

test('Workflow 缺少配套 Skill、空文档或链接时预览和应用均停止', t => {
  const { run, skill, config, project } = workflowMachine(t);
  const original = { workflowToolExposure: 'inline', other: true };
  save(config, original);
  rmSync(skill);
  for (const args of [['workflow'], ['--apply', 'workflow']]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /workflow-authoring/);
  }
  for (const content of ['  ', '---\nname: workflow-authoring\n---\n', '---\nname: other\n---\nOther']) {
    writeFileSync(skill, content);
    assert.equal(run('--apply', 'workflow').status, 1);
  }
  rmSync(skill);
  symlinkSync(project, skill);
  assert.match(run('--apply', 'workflow').stderr, /链接/);
  assert.deepEqual(read(config), original);
});

test('Workflow 按用户和项目 defaultTools 检查 read，不替用户放开限制', t => {
  const { run, root, cwd, config } = workflowMachine(t);
  const user = join(root, 'settings.json');
  const project = join(cwd, '.pi/settings.json');
  for (const defaultTools of [['-read'], ['bash'], [], ['read', '-bash'], 'read']) {
    save(user, { defaultTools });
    assert.match(run('workflow').stderr, /read|defaultTools/);
    assert.equal(run('--apply', 'workflow').status, 1);
    assert.deepEqual(read(user), { defaultTools });
  }
  save(user, { defaultTools: ['bash'] });
  save(project, { defaultTools: ['+read'] });
  const preview = run('workflow');
  assert.equal(preview.status, 1);
  assert.match(preview.stdout, /项目.*settings.json/);
  assert.match(preview.stdout, /read.*可用/);
  assert.match(run('--apply', 'workflow').stderr, /用户.*read/);
  save(user, { defaultTools: ['+codemode'] });
  assert.equal(run('workflow').status, 0);
  save(project, { defaultTools: ['-read'] });
  assert.match(run('--apply', 'workflow').stderr, /read/);
  assert.ok(!existsSync(config));
});

test('Workflow 与 Agent 在同一配置独立应用、重放、回退，缺文档也能撤销', t => {
  const { run, skill, config } = workflowMachine(t);
  const original = { other: [1], workflowToolExposure: 'inline' };
  save(config, original);
  const ok = (...args) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.match(ok('workflow'), /inline.*skill/);
  assert.deepEqual(read(config), original);
  ok('--apply', 'workflow');
  assert.deepEqual(read(config), { ...original, workflowToolExposure: 'skill' });
  ok('--apply', 'agent');
  const inode = statSync(config).ino;
  assert.match(ok('--apply', 'workflow'), /已一致/);
  assert.equal(statSync(config).ino, inode);
  ok('--rollback', 'agent');
  assert.deepEqual(read(config), { ...original, workflowToolExposure: 'skill' });
  ok('--apply', 'agent');
  rmSync(skill);
  ok('--rollback', 'workflow');
  assert.deepEqual(read(config), { ...original, toolDescriptionMode: 'compact' });
  ok('--rollback', 'agent');
  assert.deepEqual(read(config), original);
});

test('Workflow 不改变项目覆盖、显式禁用或 deferred 策略', t => {
  const { run, config, project } = workflowMachine(t);
  for (const [user, local, reason] of [
    [{}, { workflowToolExposure: 'inline' }, /项目覆盖.*inline/],
    [{}, { workflowToolExposure: 'skill' }, /项目覆盖.*skill/],
    [{ workflowsEnabled: false }, {}, /workflowsEnabled/],
    [{}, { workflowsEnabled: false }, /workflowsEnabled/],
    [{ workflowToolExposure: 'deferred' }, {}, /deferred/],
  ]) {
    save(config, user);
    save(project, local);
    const preview = run('workflow');
    assert.match(preview.stdout + preview.stderr, reason);
    assert.equal(run('--apply', 'workflow').status, 1);
    assert.deepEqual(read(project), local);
    assert.deepEqual(read(config), user);
  }
});

const fixture = process.env.SUBAGENTS_FIXTURE;
test('真实 Workflow 新会话保留参数与授权，普通请求零读取，授权后先读再模拟执行', { skip: !fixture }, t => {
  const { cwd, env, run, skill: skillPath } = workflowMachine(t);
  writeFileSync(skillPath, readFileSync(join(fixture, 'skills/workflow-authoring/SKILL.md')));
  const probe = fileURLToPath(new URL('./scripts/agent-session.mjs', import.meta.url));
  function session(mode) {
    const result = spawnSync(process.execPath, ['--experimental-import-meta-resolve', probe, resolve(fixture), mode],
      { cwd, env, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.trim().split('\n').at(-1));
  }
  const inline = session('inline');
  assert.equal(run('--apply', 'workflow').status, 0);
  const skill = session('skill');
  assert.ok(skill.parameters.properties.script);
  assert.deepEqual(skill.parameters, inline.parameters);
  assert.ok(skill.length < inline.length);
  assert.deepEqual(skill.calls, ['read', 'SubagentWorkflow']);
});

test('真实插件新会话：Agent 可见、参数不变、显式调用一次直接返回', { skip: !fixture }, t => {
  const { cwd, env, run } = machine(t);
  const probe = fileURLToPath(new URL('./scripts/agent-session.mjs', import.meta.url));
  function session() {
    const result = spawnSync(process.execPath, ['--experimental-import-meta-resolve', probe, resolve(fixture)], { cwd, env, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.trim().split('\n').at(-1));
  }
  const full = session();
  assert.equal(run('--apply', 'agent').status, 0);
  const compact = session();
  assert.deepEqual(compact.parameters, full.parameters);
  assert.ok(compact.length < full.length);
});

test('原子替换失败不改变原文件或留下临时文件，回退失败可重试', t => {
  const { root, config, run, env, cwd } = machine(t);
  save(config, { other: 1 });
  const fault = join(cwd, 'fault.cjs');
  writeFileSync(fault, `require('node:fs').renameSync = () => { throw Error('rename failed'); };
    require('node:module').syncBuiltinESMExports();`);
  env.NODE_OPTIONS = `--require="${fault}"`;
  assert.match(run('--apply', 'agent').stderr, /rename failed/);
  assert.deepEqual(read(config), { other: 1 });
  assert.deepEqual(readdirSync(root).sort(), ['npm', 'subagents.json']);
  delete env.NODE_OPTIONS;
  assert.equal(run('--apply', 'agent').status, 0);
  env.NODE_OPTIONS = `--require="${fault}"`;
  assert.match(run('--rollback', 'agent').stderr, /rename failed/);
  assert.equal(read(config).toolDescriptionMode, 'compact');
  delete env.NODE_OPTIONS;
  assert.equal(run('--rollback', 'agent').status, 0);
  assert.deepEqual(read(config), { other: 1 });
});

test('本机回退只保存被改字段，保留后续编辑并拒绝同字段漂移', t => {
  const { root, config, run } = machine(t);
  save(config, { toolDescriptionMode: 'custom', other: 'private-value' });
  assert.equal(run('--apply', 'agent', '--confirm').status, 0);
  const backup = join(root, '.agent-compact.rollback.json');
  assert.equal(statSync(backup).mode & 0o777, 0o600);
  assert.ok(!readFileSync(backup, 'utf8').includes('private-value'));
  const edited = { other: 'later', toolDescriptionMode: 'full' };
  save(config, edited);
  const conflict = run('--rollback', 'agent');
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /已修改/);
  assert.deepEqual(read(config), edited);
  assert.equal(run('--apply', 'agent').status, 1);
  save(config, { ...edited, toolDescriptionMode: 'compact' });
  const restored = run('--rollback', 'agent');
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(read(config), { other: 'later', toolDescriptionMode: 'custom' });
  assert.ok(!existsSync(backup));
  rmSync(config);
  assert.equal(run('--apply', 'agent').status, 0);
  assert.equal(run('--rollback', 'agent').status, 0);
  assert.ok(!existsSync(config));
});

test('不兼容、缺入口、损坏或链接均拒绝确认写入', t => {
  const unknown = machine(t, '9.0.0');
  const result = unknown.run('--apply', 'agent');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /9\.0\.0/);
  assert.match(result.stderr, /兼容/);
  assert.ok(!existsSync(unknown.config));
  const { config, project, root, env, run } = machine(t);
  const refuse = () => assert.equal(run('--apply', 'agent', '--confirm').status, 1);
  for (const bad of ['{', '[]', 'null', '{"toolDescriptionMode":"future"}']) {
    writeFileSync(config, bad);
    refuse();
    assert.equal(readFileSync(config, 'utf8'), bad);
  }
  rmSync(config);
  save(project, []);
  refuse();
  save(project, {});
  symlinkSync(project, config);
  refuse();
  rmSync(config);
  symlinkSync(root, root + '-link');
  env.PI_CODING_AGENT_DIR = root + '-link';
  refuse();
  env.PI_CODING_AGENT_DIR = root;
  rmSync(join(root, 'npm/node_modules', pkg, 'src/index.ts'));
  refuse();
  assert.ok(!existsSync(config));
});

test('显式确认覆盖 custom，仅改用户字段；重复应用不写', t => {
  const { run, config, project } = machine(t);
  const original = { toolDescriptionMode: 'custom', workflowToolExposure: 'inline', nested: { list: [1, 2] } };
  save(config, original);
  save(project, { toolDescriptionMode: 'full' });
  const conflict = run('--apply', 'agent');
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /--confirm/);
  assert.deepEqual(read(config), original);
  const result = run('--apply', 'agent', '--confirm');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(read(config), { ...original, toolDescriptionMode: 'compact' });
  assert.deepEqual(read(project), { toolDescriptionMode: 'full' });
  const inode = statSync(config).ino;
  assert.match(run('--apply', 'agent').stdout, /已一致/);
  assert.equal(statSync(config).ino, inode);
});

test('按 Pi 展开用户根，默认预览不创建配置，应用不跨机器', t => {
  const first = machine(t);
  const second = machine(t);
  first.env.PI_CODING_AGENT_DIR = '~/user';
  const preview = first.run(); // 其他模块可能未安装
  assert.ok(preview.stdout.includes(first.config));
  assert.match(preview.stdout, /默认 full.*compact/);
  assert.deepEqual(readdirSync(first.root), ['npm']);
  assert.equal(first.run('--apply', 'agent').status, 0);
  assert.deepEqual(read(first.config), { toolDescriptionMode: 'compact' });
  assert.deepEqual(readdirSync(second.root), ['npm']);
  assert.ok(!existsSync(first.env.XDG_CONFIG_HOME));
});

test('预览区分机器、版本和项目覆盖，不写入', t => {
  const clean = machine(t, null);
  const work = machine(t);
  save(work.config, { toolDescriptionMode: 'custom' });
  save(work.project, { toolDescriptionMode: 'full' });
  const missing = clean.run('agent');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /未找到.*pi-subagents/);
  const preview = work.run('agent');
  assert.equal(preview.status, 0, preview.stderr);
  assert.ok(preview.stdout.includes(work.root));
  assert.match(preview.stdout, /0\.27\.0/);
  assert.match(preview.stdout, /custom.*compact/);
  assert.match(preview.stdout, /项目覆盖.*full/);
  assert.deepEqual(readdirSync(clean.root), []);
  assert.deepEqual(readdirSync(work.root).sort(), ['npm', 'subagents.json']);
  assert.equal(read(work.config).toolDescriptionMode, 'custom');
});
