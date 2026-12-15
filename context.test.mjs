import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requestReplay } from './scripts/request-replay.mjs';

test('自愿用量对照只输出分组数字，区分新增输入、旧前缀缺口和未验证项', () => {
  const script = fileURLToPath(new URL('./scripts/context-usage.mjs', import.meta.url));
  const run = data => spawnSync(process.execPath, [script], { input: JSON.stringify(data), encoding: 'utf8' });
  const first = { estimate: 130, input: 120, cacheRead: 80, reusable: 100, ms: 22, private: 'discard' };
  const result = run({ original: { first: [first, { input: 150, cacheRead: 120, reusable: 120, ms: 30 }] },
    stage1: { initial: [{ estimate: 80 }] } });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!result.stdout.includes('discard'));
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.original.first, { calls: 2, estimate: '未验证', input: 270, uncached: 70,
    cacheRead: 200, reusable: 220, gap: 20, ms: 52 });
  assert.equal(report.stage1.initial.estimate, 80);
  assert.equal(report.stage1.initial.input, '未验证');
  assert.equal(report.stage1.reuse, '未验证');
  assert.notEqual(run({ original: { first: [{ ...first, cacheRead: 121 }] } }).status, 0);
});

function request() {
  return { provider: 'offline', model: 'example', cacheKey: 'session', system: 'help', rules: ['read only'],
    tools: [{ name: 'read', parameters: { path: 'string' } }, { name: 'list' }],
    input: [{ role: 'user', content: 'Review files' }] };
}

for (const activate of [false, true]) {
  test(`连续请求保留完整前缀：${activate ? '中途追加一次，继续复用' : '无激活'}`, () => {
    const capture = requestReplay(item => item.type === 'declaration' && item.name);
    const req = request();
    const counts = [];
    for (let i = 0; i < 16; i++) {
      if (activate && i === 8) req.input.push({ type: 'declaration', name: 'extra', parameters: {} });
      const result = capture(req);
      counts.push(result.declarations);
      req.input.push({ type: 'function_call', call_id: String(i), name: 'read', arguments: JSON.stringify({ path: `file-${i}` }) },
        { type: 'function_call_output', call_id: String(i), output: `contents ${i}` });
    }
    assert.deepEqual(counts, [...Array(8).fill(0), ...Array(8).fill(activate ? 1 : 0)]);
    req.input[2].output = 'rewritten result';
    assert.throws(() => capture(req), /prefix/);
  });
}

test('重复声明失败；只有显式标记的 epoch 才能重建基线', () => {
  const capture = requestReplay(item => item.type === 'declaration' && item.name);
  const req = request();
  const declaration = { type: 'declaration', name: 'extra' };
  req.input.push(declaration);
  capture(req);
  req.input.push(declaration);
  assert.throws(() => capture(req), /duplicate/);
  assert.throws(() => capture(request(), 'reload'), /epoch/);
  for (const reason of ['compaction', 'revoke', 'provider-change']) {
    const next = request();
    next.system = reason;
    assert.deepEqual(capture(next, reason), { epoch: reason, compared: 0, declarations: 0 });
    assert.equal(capture(next).compared, 1);
  }
});

test('负对照：历史指令、参数、顺序或缓存身份漂移必须失败', () => {
  for (const mutate of [r => r.system += '!', r => r.rules.reverse(), r => r.tools.reverse(),
    r => r.tools[0].parameters.path = 'number', r => r.input.reverse(), r => r.input.pop(),
    r => r.input[0].content += '!', r => r.input[1] = { content: 'OK', role: 'assistant' },
    r => r.cacheKey += '!', r => r.provider += '!', r => r.model += '!']) {
    const capture = requestReplay();
    const req = request();
    req.rules.push('no network');
    req.input.push({ role: 'assistant', content: 'OK' });
    capture(req);
    mutate(req);
    assert.throws(() => capture(req), /prefix/);
  }
});
