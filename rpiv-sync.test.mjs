import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./rpiv-sync.mjs', import.meta.url));
const names = { todo: 'rpiv-todo', ask: 'rpiv-ask-user-question' };
const read = path => JSON.parse(readFileSync(path, 'utf8'));
function put(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}
function machine(t, custom = true) {
  const home = mkdtempSync(join(realpathSync(dirname(cli)), '.rpiv-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home };
  if (custom) Object.assign(env, { PI_CODING_AGENT_DIR: join(home, 'pi'), XDG_CONFIG_HOME: join(home, 'xdg') });
  const agent = env.PI_CODING_AGENT_DIR || join(home, '.pi/agent');
  const manifest = key => join(agent, 'npm/node_modules/@juicesharp', names[key], 'package.json');
  const config = key => join(env.XDG_CONFIG_HOME || join(home, '.config'), names[key], 'config.json');
  function install(key, version = '2.16.0') {
    put(manifest(key), { name: '@juicesharp/' + names[key], version });
    writeFileSync(join(dirname(manifest(key)), 'index.ts'), 'export default () => {}');
  }
  function run(status, ...args) {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: home, env, encoding: 'utf8' });
    assert.equal(r.status, status, r.stdout + r.stderr);
    return r.stdout + r.stderr;
  }
  return { home, env, config, manifest, install, run };
}

test('插件版本变化后按已写入的字段回退，不放宽新部署', t => {
  const m = machine(t);
  m.install('todo');
  put(m.config('todo'), { unrelated:42 });
  m.run(0, '--apply', 'todo');
  m.install('todo','2.17.0');
  m.run(0, '--rollback', 'todo');
  assert.deepEqual(read(m.config('todo')), { unrelated:42 });
  m.run(1, '--apply', 'todo');
});

test('入口缺失或链接时不写配置和回退记录', t => {
  const m = machine(t);
  m.install('ask');
  const entry = join(dirname(m.manifest('ask')), 'index.ts');
  rmSync(entry, { force: true });
  assert.match(m.run(1, '--apply', 'ask'), /入口/);
  symlinkSync(m.manifest('ask'), entry);
  assert.match(m.run(1, '--apply', 'ask'), /链接/);
  assert.ok(!existsSync(m.env.XDG_CONFIG_HOME));
});

test('只读预览区分 Pi 安装根和 XDG 目标，缺包不安装', t => {
  const a = machine(t), b = machine(t, false);
  a.install('todo'); b.install('ask');
  assert.match(a.run(0, 'todo'), /2\.16\.0.*xdg.*rpiv-todo.*guidance.promptGuidelines/);
  assert.match(b.run(0, 'ask'), /2\.16\.0.*\.config.*rpiv-ask-user-question.*guidance.description/);
  assert.match(a.run(1, '--apply', 'ask'), /未安装/);
  assert.ok(!existsSync(a.env.XDG_CONFIG_HOME) && !existsSync(join(b.home, '.config')));
});

test('拒绝未知版本、坏配置、跨机器链接及遮蔽旧根', t => {
  const m = machine(t), b = machine(t, false);
  m.install('todo', '2.17.0');
  assert.match(m.run(1, '--apply', 'todo'), /2\.17\.0.*复核/);
  m.install('todo');
  const path = m.config('todo');
  put(b.config('todo'), { local: true });
  symlinkSync(join(b.home, '.config'), m.env.XDG_CONFIG_HOME);
  assert.match(m.run(1, '--apply', 'todo'), /链接/);
  assert.deepEqual(read(b.config('todo')), { local: true });
  rmSync(m.env.XDG_CONFIG_HOME);
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(b.config('todo'), path);
  assert.match(m.run(1, 'todo'), /链接/);
  rmSync(path);
  for (const raw of ['{sensitiveValue', 'null', '[]', '{"guidance":null}', '{"guidance":{"promptGuidelines":[1]}}']) {
    writeFileSync(path, raw);
    assert.doesNotMatch(m.run(1, '--apply', 'todo'), /sensitiveValue/);
    assert.equal(readFileSync(path, 'utf8'), raw);
  }
  rmSync(path);
  put(join(m.home, '.config/rpiv-todo/config.json'), { local: true });
  assert.match(m.run(1, '--apply', 'todo'), /旧/);
  assert.ok(!existsSync(path));
});

test('整数组冲突需确认；回退只还原改过的字段，遇到后续目标编辑停止', t => {
  const m = machine(t);
  m.install('todo'); m.install('ask');
  const path = m.config('ask');
  const original = { guidance: { promptGuidelines: ['one', 'two'] } };
  put(path, original);
  assert.match(m.run(0), /冲突.*promptGuidelines/);
  assert.match(m.run(1, '--apply', 'ask'), /CONFIRM_RPIV/);
  assert.deepEqual(read(path), original);
  m.env.CONFIRM_RPIV = 'ask';
  m.run(0, '--apply', 'ask');
  m.run(0, '--apply', 'ask');
  m.run(0, '--apply', 'todo');
  const applied = read(path);
  assert.ok(!applied.guidance.promptGuidelines.includes('one'));
  const edited = structuredClone(applied);
  edited.guidance.promptGuidelines.push('new');
  put(path, edited);
  assert.match(m.run(1, '--rollback', 'ask'), /冲突/);
  assert.deepEqual(read(path), edited);
  applied.guidance.promptSnippet = 'later';
  put(path, applied);
  m.run(0, '--rollback', 'ask');
  assert.deepEqual(read(path), { guidance: { promptGuidelines: ['one', 'two'], promptSnippet: 'later' } });
  assert.match(m.run(0, 'todo'), /已一致/);
  m.run(0, '--rollback', 'todo');
  assert.ok(!existsSync(m.config('todo')));
});

test('回退记录仅含变更字段，损坏记录不能触发删除', t => {
  const m = machine(t);
  m.install('todo');
  const path = m.config('todo');
  put(path, { guidance: { promptSnippet: 'keep-local' } });
  m.run(0, '--apply', 'todo');
  const applied = read(path);
  const backup = join(dirname(path), '.rpiv-sync-rollback.json');
  assert.doesNotMatch(readFileSync(backup, 'utf8'), /keep-local/);
  put(backup, { ...read(backup), created: 'false' });
  assert.match(m.run(1, '--rollback', 'todo'), /无效/);
  assert.deepEqual(read(path), applied);
});

test('目标写入故障不留下半份配置或阻断后续应用，回退失败可以重试', t => {
  const m = machine(t);
  m.install('todo');
  const path = m.config('todo');
  put(path, { local: 1 });
  const fault = join(m.home, 'fault.cjs');
  writeFileSync(fault, `
    const fs = require('node:fs');
    const target = ${JSON.stringify(path)};
    const rename = fs.renameSync, write = fs.writeFileSync;
    const fail = () => { throw Error('disk error'); };
    fs.renameSync = (a,b) => b === target ? fail() : rename(a,b);
    fs.writeFileSync = (p,...args) => p === target ? fail() : write(p,...args);
    require('node:module').syncBuiltinESMExports();
  `);
  m.env.NODE_OPTIONS = `--require="${fault}"`;
  assert.match(m.run(1, '--apply', 'todo'), /disk error/);
  assert.deepEqual(read(path), { local: 1 });
  assert.deepEqual(readdirSync(dirname(path)), ['config.json']);
  delete m.env.NODE_OPTIONS;
  m.run(0, '--apply', 'todo');
  const applied = read(path);
  m.env.NODE_OPTIONS = `--require="${fault}"`;
  m.run(1, '--rollback', 'todo');
  assert.deepEqual(read(path), applied);
  delete m.env.NODE_OPTIONS;
  m.run(0, '--rollback', 'todo');
  assert.deepEqual(read(path), { local: 1 });
});

test('Ask 独立应用，保留单选、多选、预览与自定义输入限制', t => {
  const m = machine(t, false);
  m.install('ask');
  put(m.config('todo'), { overlay: true });
  m.run(0, '--apply', 'ask');
  const { description, promptGuidelines } = read(m.config('ask')).guidance;
  assert.match(description, /ambiguous/);
  const rules = promptGuidelines.join(' ');
  for (const rule of [/1-4 questions/, /2-4 options/, /multiSelect/, /preview.*single-select/i, /first.*Recommended/, /custom.*Other.*Type something/i]) assert.match(rules, rule);
  assert.deepEqual(read(m.config('todo')), { overlay: true });
});

test('Todo 仅改指导数组；失败规则要求维持进行中并创建阻塞项', t => {
  const m = machine(t);
  m.install('todo');
  const other = { overlay: false, guidance: { promptSnippet: 'local', extra: [1] } };
  put(m.config('todo'), other);
  m.run(0, '--apply', 'todo');
  const config = read(m.config('todo'));
  const rules = config.guidance.promptGuidelines.join(' ');
  delete config.guidance.promptGuidelines;
  assert.deepEqual(config, other);
  assert.ok(!existsSync(m.config('ask')));
  assert.match(m.run(0, '--apply', 'todo'), /已一致/);
  for (const rule of [/3\+/, /one.*in_progress/i, /completed immediately/i, /addBlockedBy/, /removeBlockedBy/, /independent.*tasks\[\]/i]) assert.match(rules, rule);
  assert.match(rules, /fail.*keep.*in_progress.*create.*blocker/i);
});
