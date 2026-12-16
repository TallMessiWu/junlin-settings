import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function fixture(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'instructions-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, PATH: home, PI_CODING_AGENT_DIR: '~/agent', CODEX_HOME: join(home, 'alt') };
  for (const name of ['pi', 'codex']) symlinkSync(process.execPath, join(home, name));
  const run = (...args) => spawnSync(process.execPath, ['instructions.mjs', ...args], { env, encoding: 'utf8' });
  return { home, run, shared: join(home, '.agents/AGENTS.md'), pi: join(home, 'agent/AGENTS.md'), codex: join(home, 'alt/AGENTS.md') };
}

test('预览不写入，按范围创建，保留共享指令', t => {
  const { run, shared, pi, codex } = fixture(t);
  assert.equal(run().status, 0);
  assert.ok(!existsSync(shared));
  assert.equal(run('--apply', 'pi').status, 0);
  assert.equal(realpathSync(pi), shared);
  assert.ok(!existsSync(codex));
  assert.deepEqual(readFileSync(shared), readFileSync('config/AGENTS.md'));
  writeFileSync(shared, 'existing');
  assert.equal(run('--apply').status, 0);
  assert.equal(realpathSync(codex), shared);
  assert.equal(run('--apply').status, 0);
  assert.equal(readFileSync(shared, 'utf8'), 'existing');
});

test('独立文件和断链都阻止整批写入，未安装的工具跳过', t => {
  const { home, run, shared, pi, codex } = fixture(t);
  mkdirSync(join(home, 'alt'));
  writeFileSync(codex, 'keep');
  assert.equal(run('--apply').status, 2);
  assert.ok(!existsSync(shared));
  assert.equal(readFileSync(codex, 'utf8'), 'keep');
  rmSync(codex);
  symlinkSync('missing', codex);
  assert.equal(run('--apply').status, 2);
  assert.ok(!existsSync(pi));
  rmSync(join(home, 'codex'));
  assert.equal(run('--apply').status, 0);
  assert.equal(realpathSync(pi), shared);
});
