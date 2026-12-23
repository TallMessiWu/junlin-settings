import test from 'node:test';
import { checkpoint, commandList, nativeEvent } from './scripts/compaction-fixture.mjs';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { requestReplay } from './scripts/request-replay.mjs';
import { installFusion } from './extensions/fusion/index.mjs';

test('machine preview checks distribution without importing the plugin or writing settings', t => {
  const root = mkdtempSync(join(tmpdir(), 'offline-fusion-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'pi-background-tasks', version: '2.8.0' }));
  const preview = path => spawnSync(process.execPath, ['extensions/fusion/preview.mjs', path], { encoding: 'utf8' });
  const missing = preview(root);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stdout, /native/);
  assert.ok(!missing.stdout.includes(root));
  assert.deepEqual(readdirSync(root), ['package.json']);
  if (process.env.FUSION_FIXTURE) assert.equal(preview(process.env.FUSION_FIXTURE).status, 0);
});

test('unverified Fusion versions delegate to the native factory without a startup warning', async () => {
  const pi = {};
  const native = await installFusion(pi, host => host, { piVersion: 'unknown', version: '2.8.0' });
  assert.equal(native, pi);
});

test('Pi loads the real wrapper against a temporary native factory, not a user package',
  { skip: !process.env.FUSION_PI_FIXTURE }, t => {
    const root = mkdtempSync(join(tmpdir(), 'pi-fusion-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = join(root, 'npm/node_modules/pi-background-tasks/dist/extensions');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'background-tasks.js'), `import { Type } from 'typebox';
      export default pi => pi.registerTool({ name: 'bg_run', parameters: Type.Object({}) });`);
    const goal = join(root, 'npm/node_modules/pi-goal-x');
    mkdirSync(join(goal, 'extensions'), { recursive: true });
    writeFileSync(join(goal, 'package.json'), JSON.stringify({ name: 'pi-goal-x', version: '0.39.4' }));
    writeFileSync(join(goal, 'extensions/goal.ts'), `export default pi => pi.registerCommand('goal', { handler() {} });`);
    const loader = resolve(process.env.FUSION_PI_FIXTURE, 'dist/core/extensions/loader.js');
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { loadExtensions } from ${JSON.stringify(loader)};
      const { extensions, errors } = await loadExtensions(['extensions/fusion/entry.ts', 'extensions/goal/index.ts'], process.cwd());
      if (errors.length || !extensions[0]?.tools.has('bg_run') || !extensions[1]?.commands.has('goal') ||
          extensions.some(ext => ext.handlers.get('session_start')?.length)) process.exitCode = 1;
    `], { env: { PATH: process.env.PATH, HOME: root, PI_CODING_AGENT_DIR: root, PI_SUBAGENT_CHILD: '1', JITI_FS_CACHE: 'false' } });
    assert.equal(probe.status, 0, probe.stderr.toString());
  });

const names = ['fusion_reason', 'fusion_investigate', 'fusion_research', 'fusion_validate'];
const gate = 'activate_fusion';
const base = ['read', 'bg_run', 'bg_result'];
const supported = { api: 'openai-codex-responses', compat: {
  supportsMidConvoSystemMessages: true, supportsAdditionalTools: true,
} };

async function host({ model = supported, restored, reason = 'startup', branch = [], exclude, early = [] } = {}) {
  const handlers = {}, commands = {}, tools = {}, notices = [], launches = [];
  let active;
  const ctx = { model, sessionManager: { getBranch: () => branch },
    ui: { notify: text => notices.push(text) }, isIdle: () => true, hasPendingMessages: () => false };
  const pi = {
    appendEntry(customType, data) { branch.push({ type: 'custom', customType, data }); },
    on(type, fn) { (handlers[type] ??= []).push(fn); },
    registerTool(tool) { if (tool.name !== exclude) tools[tool.name] = tool; },
    getCommands: () => commandList(commands),
    registerCommand(name, command) { commands[name] = command; },
    getAllTools: () => Object.values(tools).map(t => ({ exposure: 'direct', ...t, sourceInfo: { path: 'wrapper' } })),
    getActiveTools: () => [...active],
    setActiveTools(list) { active = [...new Set(list.filter(n => tools[n]))]; },
  };
  async function emit(type, event = {}) {
    for (const fn of handlers[type] ?? []) await fn({ type, ...event }, ctx);
  }
  async function call(name, args = {}) {
    assert.ok(active.includes(name), name);
    return tools[name].execute('call', args, undefined, undefined, ctx);
  }
  await installFusion(pi, async api => {
    for (const name of [...base, ...names]) api.registerTool({ name, parameters: { type: 'object' },
      promptGuidelines: [`rule:${name}`], async execute(_, args) {
        if (args.denied) throw new Error('permission denied');
        launches.push(name);
        if (name === 'bg_result') return { details: { schema_version: 'pi-background-tasks.fusion-result-view.v1',
          task_id: args.taskId, state: args.state ?? 'committed' } };
        if (!names.includes(name) || args.unknown) return { details: {} };
        const id = `job${launches.length}`;
        ctx.ui.notify(`finished ${id}`);
        return { details: { schema_version: 'pi-background-tasks.fusion-launch.v1', task: { id }, run_id: `run:${id}` } };
      } });
    api.registerCommand('fusion', { handler: async (_, commandCtx) => {
      await commandCtx.waitForIdle();
      launches.push('/fusion');
      commandCtx.ui.notify('finished command');
    } });
    api.on('session_start', () => api.setActiveTools([...api.getActiveTools().filter(n => !names.includes(n)), ...names]));
  }, { piVersion: '1.11.0', version: '2.8.0' });
  pi.setActiveTools(restored ?? [...Object.keys(tools).filter(n => tools[n].defaultActive !== false), ...early]);
  await emit('session_start', { reason });
  return { pi, ctx, call, emit, commands, notices, launches, tools, branch };
}

// Mock provider: serialize the loadout in order, including tool-contributed instructions.
function provider() {
  const capture = requestReplay(item => item.type === 'declaration' && item.name);
  let previous = [], input = [];
  return (h, epoch) => {
    if (epoch) { previous = []; input = []; }
    const live = h.pi.getActiveTools();
    assert.deepEqual(live.slice(0, previous.length), previous);
    for (const name of live.slice(previous.length)) {
      const { parameters, promptGuidelines, description } = h.tools[name];
      input.push({ type: 'declaration', name, parameters, description }, { type: 'rules', promptGuidelines });
    }
    previous = live;
    input.push({ type: 'tool_result', name: 'read', text: `line ${input.length}` });
    capture({ model: 'mock', provider: 'offline', cacheKey: 'fixed', system: 'base', rules: [], tools: [], input }, epoch);
    return input;
  };
}

test('delayed activation adds four declarations and rules once, never starts work', async () => {
  const h = await host(), send = provider();
  assert.deepEqual(h.pi.getActiveTools(), [...base, gate]);
  for (let i = 0; i < 8; i++) assert.ok(!JSON.stringify(send(h)).includes('rule:fusion_'));
  await h.call(gate);
  assert.deepEqual(h.pi.getActiveTools(), [...base, gate, ...names]);
  for (let i = 0; i < 4; i++) {
    await h.call(gate);
    const input = send(h);
    for (const n of names) assert.equal(input.filter(x => x.promptGuidelines?.includes(`rule:${n}`)).length, 1);
  }
  assert.deepEqual(h.launches, []);
});

test('explicit Fusion and unnamed multi-model tasks have a discoverable entry; forced prompt falls back', async () => {
  const h = await host();
  const entry = provider()(h).find(x => x.name === gate);
  assert.match(entry.description, /Fusion/i, 'explicit request');
  assert.match(entry.description, /multi-model/i, 'unnamed request');
  for (const capability of [/reason/i, /repository/i, /URL/, /read-only validation/i]) assert.match(entry.description, capability);
  await h.emit('before_agent_start', { systemPromptOptions: { forceSystemPrompt: 'fixed' } });
  assert.deepEqual(h.pi.getActiveTools(), [...base, ...names]);
  assert.ok(h.notices.length);
});

test('unsupported, incomplete, preactivated and filtered profiles retain native allowed tools with diagnosis', async () => {
  for (const options of [{ model: {} }, { model: { ...supported, api: 'other' } },
    { model: { ...supported, compat: { supportsAdditionalTools: true } } },
    { early: names }, { exclude: 'fusion_reason' }, { exclude: 'bg_result' }, { exclude: gate }]) {
    const h = await host(options), send = provider();
    assert.deepEqual(h.pi.getActiveTools(), [...base, ...names].filter(n => n !== options.exclude));
    assert.ok(h.notices.length);
    send(h); send(h);
  }
  const h = await host();
  h.ctx.model = {};
  await h.emit('model_select', { model: {} });
  assert.deepEqual(h.pi.getActiveTools(), [...base, ...names]);
});

test('an opened marker with a reset loadout recovers through the gate, never by forcing tools', async () => {
  const first = await host();
  await first.call(gate);
  const h = await host({ reason: 'resume', branch: first.branch });
  assert.deepEqual(h.pi.getActiveTools(), [...base, gate]);
  await h.call(gate);
  assert.deepEqual(h.pi.getActiveTools(), [...base, gate, ...names]);
});

test('an incomplete registry retains only authorized workflows on reset and before first activation', async () => {
  const first = await host();
  await first.call(gate);
  const restored = await host({ reason: 'resume', branch: first.branch, exclude: names[0] });
  assert.deepEqual(restored.pi.getActiveTools(), [...base, ...names.slice(1)]);
  const cold = await host();
  cold.tools[names[0]].exposure = 'hidden';
  await cold.emit('before_agent_start');
  assert.deepEqual(cold.pi.getActiveTools(), [...base, ...names.slice(1)]);
});

test('reload and resume keep order, partial revocation wins over activation, new session starts small', async () => {
  let h = await host();
  const send = provider();
  send(h);
  await h.call(gate);
  send(h);
  for (const reason of ['reload', 'resume']) {
    h = await host({ restored: h.pi.getActiveTools(), reason, branch: h.branch });
    send(h);
    await h.call(gate);
    send(h);
  }
  const revoked = h.pi.getActiveTools().filter(n => n !== names[0]);
  h.pi.setActiveTools(revoked);
  send(h, 'revoke');
  await assert.rejects(h.call(gate));
  assert.deepEqual(h.pi.getActiveTools(), revoked.filter(n => n !== gate));
  h = await host({ restored: revoked, reason: 'reload' });
  assert.ok(!h.pi.getActiveTools().includes(names[0]));
  assert.deepEqual((await host({ reason: 'new' })).pi.getActiveTools(), [...base, gate]);
});

test('startup partial and explicitly filtered profiles are not permission to fill gaps', async () => {
  for (const restored of [[...base, gate, names[0]], base, ['read', gate]]) {
    const h = await host({ restored });
    assert.deepEqual(h.pi.getActiveTools(), restored.filter(n => n !== gate));
  }
  const first = await host();
  await first.call(gate);
  const h = await host({ reason: 'resume', branch: first.branch });
  const set = h.pi.setActiveTools;
  h.pi.setActiveTools = list => set(list.filter(n => n !== names[2]));
  await assert.rejects(h.call(gate), /filtered/);
  assert.deepEqual(h.pi.getActiveTools(), [...base, ...names.filter(n => n !== names[2])]);
});

test('runtime revocation or filtering removes our dead gate and never refills the missing names', async () => {
  for (const removed of [names, ['bg_result'], [gate], [names[1]]]) {
    const h = await host();
    await h.call(gate);
    const kept = h.pi.getActiveTools().filter(n => !removed.includes(n));
    h.pi.setActiveTools(kept);
    await h.emit('before_agent_start');
    assert.deepEqual(h.pi.getActiveTools(), kept.filter(n => n !== gate));
    await assert.rejects(h.tools[gate].execute('', {}, null, null, h.ctx));
  }
  const h = await host();
  h.tools[gate].exposure = 'hidden';
  await h.emit('before_agent_start');
  assert.deepEqual(h.pi.getActiveTools(), base);
});

test('a hidden workflow is dropped, while a replacement gate belongs to its new owner', async () => {
  const h = await host();
  await h.call(gate);
  h.tools[names[0]].exposure = 'hidden';
  h.tools[gate].parameters = { type: 'object' };
  await h.emit('before_agent_start');
  assert.deepEqual(h.pi.getActiveTools(), [...base, gate, ...names.slice(1)]);
});

test('a tree switch cannot reinterpret live revocation as a fresh host reset', async () => {
  const h = await host();
  await h.call(gate);
  h.pi.setActiveTools([...base, gate]);
  await h.emit('session_tree');
  assert.deepEqual(h.pi.getActiveTools(), base);
});

test('command starts outside tool calls: unknown work protects only this activation', async () => {
  for (const path of ['command', 'unknown', 'denied', 'in-flight', 'revoked']) {
    const h = await host();
    await h.call(gate);
    if (path === 'command') {
      await h.commands.fusion.handler('reason', { ...h.ctx, waitForIdle: async () => {} });
      assert.deepEqual(h.launches, ['/fusion']);
      assert.ok(h.notices.includes('finished command'));
    } else if (path === 'unknown') await h.call(names[0], { unknown: true });
    else if (path === 'denied') await assert.rejects(h.call(names[0], { denied: true }), /permission denied/);
    else if (path === 'in-flight') await h.emit('tool_execution_start', { toolName: names[1], toolCallId: 'waiting' });
    else h.pi.setActiveTools(h.pi.getActiveTools().filter(n => n !== names[0]));
    await quietRun(h);
    await compact(h, path);
    assert.ok(h.pi.getActiveTools().includes(names[1]), path);
  }
});

async function quietRun(h) {
  await h.emit('agent_start');
  await h.emit('turn_start');
  await h.emit('before_provider_request');
  await h.emit('agent_settled', { aborted: false });
}
test('server drafts, partial saves and already-used windows do not count; even a fresh saved pair retains Fusion', async () => {
  const kind = 'pi-codex-compaction:automatic:v1';
  const h = await host();
  await h.call(gate);
  for (const id of ['draft', 'partial', 'retry', 'aborted', 'saved']) {
    await h.emit('agent_start');
    await h.emit('turn_start');
    await h.emit('before_provider_request');
    const entries = [{ type: 'compaction', id, firstKeptEntryId: 'assistant',
      details: { kind, assistantEntryId: 'assistant' } },
    { type: 'custom', parentId: id, customType: `${kind}:saved`, data: { version: 1 } }];
    await h.emit('turn_end', { entries });
    if (id !== 'draft') h.branch.push(...entries.slice(0, id === 'partial' ? 1 : 2));
    if (id === 'retry') { await h.emit('turn_start'); await h.emit('before_provider_request'); }
    await h.emit('agent_settled', { aborted: id === 'aborted' });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(names.every(n => h.pi.getActiveTools().includes(n)), id);
  }
  await h.call(gate);
  await quietRun(h);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(h.pi.getActiveTools().includes(names[0]));
});

async function compact(h, id) {
  const compactionEntry = checkpoint(id);
  h.branch.push(compactionEntry);
  await h.emit('session_compact', nativeEvent(compactionEntry));
  await new Promise(resolve => setImmediate(resolve));
}

test('no late deletion after a fresh request, pending messages, overflow, restored state or shutdown', async () => {
  for (const scenario of ['request', 'pending', 'overflow', 'startup', 'shutdown', 'tree', 'failed']) {
    const branch = scenario === 'startup' ? [{ type: 'message', id: 'old' }] : [];
    const h = await host({ branch });
    await h.call(gate);
    await quietRun(h);
    const compactionEntry = checkpoint('checkpoint');
    branch.push(compactionEntry);
    await h.emit('session_compact', { ...nativeEvent(compactionEntry), reason: scenario === 'overflow' ? 'overflow' : 'manual' });
    if (scenario === 'pending') h.ctx.hasPendingMessages = () => true;
    if (scenario === 'request') await h.emit('before_provider_request');
    if (scenario === 'shutdown') await h.emit('session_shutdown');
    if (scenario === 'tree') await h.emit('session_tree');
    if (scenario === 'failed') await h.emit('session_compact_failed', { aborted: true });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(h.pi.getActiveTools().includes(names[0]), scenario);
  }
});

test('four native launches, notification and terminal retrieval; only a committed idle Pi boundary resets', async () => {
  const h = await host(), send = provider();
  await h.call('bg_run');
  await h.call(gate);
  const jobs = [];
  for (const n of names) {
    const { details } = await h.call(n);
    jobs.push(details.task.id);
    assert.ok(h.notices.includes(`finished ${details.task.id}`));
  }
  assert.deepEqual(h.launches, ['bg_run', ...names]);
  const last = jobs.pop();
  for (const taskId of jobs) await h.call('bg_result', { taskId });
  await h.call('bg_result', { taskId: last, state: 'running' });
  await quietRun(h);
  await compact(h, 'busy');
  assert.ok(h.pi.getActiveTools().includes(names[0]));
  await h.call('bg_result', { taskId: last, state: 'failed' });
  await compact(h, 'recent');
  await quietRun(h);
  send(h);
  await h.emit('session_compact_failed', { aborted: true });
  await h.emit('session_compact', { compactionEntry: { id: 'uncommitted' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.pi.getActiveTools(), [...base, gate, ...names]);
  await compact(h, 'idle');
  assert.deepEqual(h.pi.getActiveTools(), [...base, gate]);
  send(h, 'compaction');
  await h.call(gate);
  send(h);
  assert.deepEqual(h.pi.getActiveTools(), [...base, gate, ...names]);
});
