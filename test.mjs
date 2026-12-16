import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const agent = mkdtempSync(join(tmpdir(), 'test-junlin-'));
const cc = join(agent, 'npm/node_modules/pi-cc-extensions');
const shell = join(cc, 'extensions/feature/shell');
const footer = join(shell, 'footer.ts');
const settings = join(agent, 'settings.json');
const read = file => readFileSync(file, 'utf8');
const save = (file, value) => writeFileSync(file, JSON.stringify(value));
mkdirSync(shell, { recursive: true });
save(join(cc, 'package.json'), { version: '1.0.27' });
test.after(() => rmSync(agent, { recursive: true, force: true }));

function run(...args) {
  const script = fileURLToPath(new URL('./sync.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8', env: { ...process.env, PI_CODING_AGENT_DIR: agent, CONFIRM_SAME_WORKSPACE: '' },
  });
  return result;
}

test('Pi discovers all three maintenance commands without advertising them to the model',
  { skip: !process.env.FUSION_PI_FIXTURE }, async () => {
    const sdk = pathToFileURL(join(process.env.FUSION_PI_FIXTURE, 'dist/core/skills.js'));
    const { loadSkillsFromDir, formatSkillsForPrompt } = await import(sdk);
    const dir = fileURLToPath(new URL('./.agents/skills/', import.meta.url));
    const { skills, diagnostics } = loadSkillsFromDir({ dir, source: 'project' });
    assert.deepEqual(diagnostics, []);
    const manual = skills.filter(s => s.name.startsWith('junlin-'));
    assert.deepEqual(manual.map(s => s.name).sort(), [
      'junlin-check-patches', 'junlin-sync-settings', 'junlin-update-settings',
    ]);
    assert.equal(formatSkillsForPrompt(manual), '');
  });

test('inventory separates optional wrappers from private package sources and uses the selected Pi root', () => {
  const original = { packages: ['npm:pi-goal-x', { source: './opt/junlin-goal/index.ts' },
    './opt/fusion/entry.ts', 'git:private-source'] };
  save(settings, original);
  const goal = join(agent, 'npm/node_modules/pi-goal-x');
  mkdirSync(goal, { recursive: true });
  save(join(goal, 'package.json'), { version: 'private-value' });
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./check.mjs', import.meta.url))], {
    encoding: 'utf8', env: { ...process.env, HOME: agent, PI_CODING_AGENT_DIR: '~' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pi-goal-x 版本未知/);
  assert.match(result.stdout, /包装入口（已配置）： goal, fusion/);
  assert.match(result.stdout, /其他来源数（保留）： 1/);
  assert.doesNotMatch(result.stdout + result.stderr, /private-/);
  assert.equal(read(settings), JSON.stringify(original));
});

test('preview, merge and repeat without changing unrelated settings', () => {
  const original = { packages: ['local-tool'], defaultTools: ['+grep'], theme: 'work' };
  save(settings, original);
  assert.equal(run('codemode').status, 0);
  assert.equal(read(settings), JSON.stringify(original));
  for (let i = 0; i < 2; i++) assert.equal(run('--apply', 'codemode').status, 0);
  assert.deepEqual(JSON.parse(read(settings)), { ...original, defaultTools: ['+grep', '+codemode'] });
  save(settings, { defaultTools: ['read', 'bash'] });
  assert.equal(run('--apply', 'codemode').status, 0);
  assert.deepEqual(JSON.parse(read(settings)).defaultTools, ['read', 'bash', 'codemode']);
});

test('model changes only the default provider and model, not the thinking level or tools', () => {
  const original = { defaultProvider: 'openai', defaultModel: 'other', defaultThinkingLevel: 'high', defaultTools: ['+codemode'] };
  save(settings, original);
  assert.equal(run('model').status, 0);
  assert.deepEqual(JSON.parse(read(settings)), original);
  assert.equal(run('--apply', 'model').status, 0);
  assert.deepEqual(JSON.parse(read(settings)), {
    ...original, defaultProvider: 'openai-codex', defaultModel: 'gpt-6.3-astra',
  });
  assert.match(run('model').stdout, /已一致/);
});

test('refuse conflicts, bulk writes, unconfirmed usage and unknown footer edits', () => {
  save(settings, { defaultTools: ['-codemode'] });
  assert.equal(run('--apply', 'codemode').status, 1);
  assert.equal(run('--apply', 'style', 'theme').status, 2);
  assert.equal(run('--apply', 'usage').status, 1);
  writeFileSync(footer, 'local change');
  assert.equal(run('--apply', 'footer').status, 1);
  assert.equal(read(footer), 'local change');
});

test('replay and check the patched footer', { skip: !process.env.CC_ORIGINAL }, async () => {
  copyFileSync(process.env.CC_ORIGINAL, footer);
  const preview = run('footer');
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(read(footer), read(process.env.CC_ORIGINAL));
  const apply = run('--apply', 'footer');
  assert.equal(apply.status, 0, apply.stderr);
  assert.match(run('--apply', 'footer').stdout, /已一致/);

  // 只测试哈希校验后的纯函数，不启动模型或连接账号
  const { stripTypeScriptTypes } = await import('node:module');
  const src = stripTypeScriptTypes(read(footer));
  const part = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const events = {};
  const rate = Function('pi', 'config', 'currentTui', 'displayTokenRate', 'formatTokenRate', 'currentTtftMs',
    'let agentRunning = false;' + part('pi.on("agent_start"', 'pi.on("model_select"') +
    'return () => {' + part('const rateMode =', 'const costLabel =') + 'return rateLabel;}')(
      { on: (key, fn) => { events[key] = fn; } },
      { footerTokenRateMode: 'live', footerTokenRate: true }, null,
      mode => mode === 'live' ? 100 : 10, (n, ms, mode) => [mode, n, ms], () => 500);
  events.agent_start();
  assert.deepEqual(rate(), ['live', 100, 500]);
  events.agent_end();
  assert.deepEqual(rate(), ['average', 10, 500]);
  const [hint, plugin] = Function('stripAnsi', part('function apiTierHint', 'let currentTui') +
    ';return [apiTierHint, colorPluginChip]')(s => s);
  for (const n of [100000, 200000, 272000]) {
    const tiers = [{ inputTokensAbove: n }];
    assert.equal(hint(tiers, 0, n * 0.9 - 1), undefined);
    assert.equal(hint(tiers, 0, n * 0.9).color, 'warning');
    assert.equal(hint(tiers, n, n + 1).color, 'warning');
    assert.equal(hint(tiers, n + 1, n + 1).color, 'error');
    assert.equal(hint(undefined, n + 1, n + 1), undefined);
  }
  const usage = Function('ctx', part('const lastUsage =', 'const SESSION_STATS_TTL_MS') + 'return lastUsage()');
  const model = { provider: 'test', id: 'm' };
  const entry = { type: 'message', message: { role: 'assistant', provider: 'test', model: 'm',
    usage: { input: 1000, cacheRead: 270000, cacheWrite: 1001, output: 500 } } };
  const ctx = { model, sessionManager: { getBranch: () => [entry] } };
  assert.equal(usage(ctx).lastInput, 272001);
  ctx.sessionManager.getBranch = () => [entry, { type: 'compaction' }];
  assert.equal(usage(ctx).lastInput, null);
  const theme = { fg: (key, value) => `<${key}>${value}`, getFgAnsi: key => `<${key}>` };
  assert.match(plugin(theme, 'chatgpt plan 20% 50% 51%'), /<error>20%.*<warning>50%.*<success>51%/);
  const cache = Function('theme', 'cachePct', 'glyphs', part('const cacheLabel =', 'const rateMode =') +
    'return ' + src.match(/\[FOOTER_CACHE_KEY, (.+)\],/)[1]);
  for (const n of [0, 79, 80]) assert.equal(cache(theme, n, {}), `<${n < 80 ? 'error' : 'dim'}>${n}%`);
  assert.equal(cache(theme, null, {}), '');
});
