import test from 'node:test';
import { checkpoint, commandList, nativeEvent } from './scripts/compaction-fixture.mjs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { installFusion } from './extensions/fusion/index.mjs';
import { installGoal } from './extensions/goal/profile.mjs';
import { requestReplay } from './scripts/request-replay.mjs';

const fusion = ['fusion_reason', 'fusion_investigate', 'fusion_research', 'fusion_validate'];
const manage = ['update_goal', 'set_goal_tasks', 'update_goal_task'];
const draft = ['goal_questionnaire', 'propose_goal_draft'];
const base = ['read', 'bg_result', 'activate_fusion', 'get_goal', 'create_goal'];
const model = { id: 'fixture', input: ['text'], provider: 'openai', api: 'openai-responses', reasoning: true,
  compat: { supportsAdditionalTools: true, supportsMidConvoSystemMessages: true } };

async function session(provider = model) {
  const hooks = {}, tools = {}, commands = {}, branch = [], warnings = [];
  let active = [];
  const ctx = { model: provider, sessionManager: { getBranch: () => branch }, ui: { notify: text => warnings.push(text) },
    isIdle: () => true, hasPendingMessages: () => false };
  const pi = {
    on(type, fn) { (hooks[type] ??= []).push(fn); },
    registerCommand(name, command) { commands[name] = command; },
    getCommands: () => commandList(commands),
    registerTool(tool) {
      tools[tool.name] = { ...tool, exposure: 'direct', sourceInfo: { path: 'fixture' } };
      if (tool.defaultActive !== false) active.push(tool.name);
    },
    getActiveTools: () => [...active], getAllTools: () => Object.values(tools),
    setActiveTools(next) { active = [...next]; },
    appendEntry(customType, data) { branch.push({ type: 'custom', customType, data }); },
  };
  async function emit(type, data) {
    for (const fn of hooks[type] ?? []) {
      const result = await fn({ type, ...data }, ctx);
      if (type === 'before_provider_request' && result !== undefined) data = { payload: result };
    }
    return data?.payload;
  }
  const tool = (name, run) => ({ name, description: `Synthetic ${name}`, promptGuidelines: [`Rule: ${name}`],
    parameters: { type: 'object', properties: {} },
    execute() { return { content: [{ type: 'text', text: `done ${name}` }], details: run?.() }; } });
  pi.registerTool(tool('read'));
  await installFusion(pi, shell => {
    shell.registerCommand('fusion', { handler() {} });
    shell.registerTool(tool('bg_result', () => ({ schema_version: 'pi-background-tasks.fusion-result-view.v1',
      task_id: 'job', state: 'committed' })));
    for (const name of fusion) shell.registerTool(tool(name, () => ({
      schema_version: 'pi-background-tasks.fusion-launch.v1', task: { id: 'job' }, run_id: 'run' })));
    shell.on('session_start', () => shell.setActiveTools([...shell.getActiveTools(), ...fusion]));
  }, { piVersion: '1.10.0', version: '2.6.10' });
  await installGoal(pi, shell => {
    const state = { openGoals: () => [], tasksEnabled: true, runningGoalId: null, activeAudit: null, goalModalDepth: 0 };
    shell._goalCore = { state };
    const names = ['get_goal', 'create_goal', ...manage, ...draft];
    for (const name of names) shell.registerTool(tool(name, () => {
      if (name === 'create_goal') state.focusedGoalId = 'goal';
      if (name === 'update_goal') state.focusedGoalId = null;
    }));
    for (const event of ['session_start', 'before_agent_start']) shell.on(event, () =>
      shell.setActiveTools([...shell.getActiveTools().filter(n => !names.includes(n)), ...names]));
  }, 'fixture');
  await emit('session_start', { reason: 'new' });
  return { pi, emit, ctx, branch, warnings, active: pi.getActiveTools, tools };
}

test('Codex caches the inline tool delta inside the matching result boundary, including replay', async () => {
  const h = await session({ ...model, api: 'openai-codex-responses', provider: 'openai-codex' });
  const send = input => h.emit('before_provider_request', { payload: { input, tools: ['fixed'], provider: 'openai-codex', model: 'fixture', cacheKey: 'test', system: '', rules: [] } });
  for (const [name, group] of [['activate_fusion', fusion], ['create_goal', manage]]) {
    const call = { type: 'function_call', name, call_id: 'id' };
    const result = { type: 'function_call_output', call_id: 'id', output: 'ok' };
    const patch = [{ role: 'developer', content: 'This is an incremental tools update. More' },
      { type: 'additional_tools', role: 'developer', tools: group.map(name => ({ name })) },
      { role: 'developer', content: 'Updated system prompt section "tools":\n<tools>...</tools>' }];
    const prior = { role: 'user', content: 'before' };
    const original = [prior, call, result, ...patch];
    const first = await send([...original]);
    assert.deepEqual(first.input, [prior, call, ...patch, result]);
    assert.deepEqual(await send(first.input), first);
    const capture = requestReplay();
    capture(first);
    capture(await send([...original, { role: 'assistant', content: 'ok' }, prior]));
    for (const input of [[{ ...call, name: 'read' }, result, ...patch], [call, { ...result, call_id: 'foreign' }, ...patch],
      [call, result, ...patch.slice(0, 2)], [call, result, prior, ...patch], [call, result, patch[0], { ...patch[1], tools: [{ name: 'other' }] }, patch[2]]]) {
      assert.deepEqual((await send(input)).input, input);
    }
    h.ctx.model = model;
    assert.deepEqual((await send(original)).input, original);
    h.ctx.model = { ...model, api: 'openai-codex-responses', provider: 'openai-codex' };
  }
});

test('forced prompt folds incremental history: both modules fall back before first use', async () => {
  const h = await session();
  await h.emit('before_agent_start', { systemPromptOptions: { forceSystemPrompt: 'fixed' } });
  assert.deepEqual(h.active(), [...base.filter(n => n !== 'activate_fusion'), ...fusion, ...manage, ...draft]);
  assert.equal(h.warnings.length, 2);
});

test('unknown provider capabilities keep both native profiles without an activation gate', async () => {
  const h = await session({ ...model, compat: {} });
  assert.deepEqual(h.active(), ['read', 'bg_result', 'get_goal', 'create_goal', ...fusion, ...manage, ...draft]);
  assert.equal(h.warnings.length, 2);
});

test('idle checks still run; adapter, extension and uncertain boundaries preserve both groups, not permissions', async () => {
  const h = await session();
  for (const name of ['activate_fusion', 'create_goal', 'update_goal']) {
    await h.tools[name].execute(name, {}, undefined, undefined, h.ctx);
  }
  const opened = [...base, ...fusion, ...manage];
  const commands = h.pi.getCommands;
  const kind = 'pi-codex-compaction:automatic:v1';
  for (const [id, changes, getCommands = commands] of [
    ['extension', { fromExtension: true }],
    ['unknown origin', { fromExtension: undefined }],
    ['hook', { entry: { fromHook: true } }],
    ['automatic', { entry: { details: { kind } } }],
    ['standalone', { entry: { details: { kind, mode: 'standalone' } } }],
    ['unknown details', { entry: { details: {} } }],
    ['missing API', {}, null],
    ['throwing API', {}, () => { throw Error('unavailable'); }],
    ['invalid registry', {}, () => [{}]],
    ['adapter', {}, commands],
  ]) {
    h.pi.getCommands = getCommands;
    if (id === 'adapter') h.pi.registerCommand('server-compaction', { handler() {} });
    await h.emit('agent_start');
    await h.emit('before_provider_request');
    await h.emit('turn_end', { message: { stopReason: 'stop' } });
    await h.emit('agent_settled', { aborted: false });
    let idleChecks = 0;
    h.ctx.hasPendingMessages = () => { idleChecks++; return false; };
    const { entry, ...event } = changes;
    const saved = { ...checkpoint(id), ...entry };
    h.branch.push(saved);
    await h.emit('session_compact', { ...nativeEvent(saved), ...event });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(idleChecks, 2, id);
    assert.deepEqual(h.active(), opened, id);
  }
  const revoked = [fusion[0], manage[0]];
  h.pi.setActiveTools(opened.filter(n => !revoked.includes(n)));
  await h.emit('before_agent_start');
  await h.tools.create_goal.execute('again', {}, undefined, undefined, h.ctx);
  assert.deepEqual(h.active(), opened.filter(n => !revoked.includes(n) && n !== 'activate_fusion'));
});

const text = value => [{ type: 'text', text: value }];
async function replay(order, prepare, observeCheckpoint, adapter = false) {
  const h = await session();
  if (adapter) h.pi.registerCommand('server-compaction', { handler() {} });
  const capture = requestReplay();
  let retained = [];
  let messages = [], declared = [], expected = [...base], request, epoch, id = 0, previousLength = 0;
  const assistant = (content, stopReason) => ({ role: 'assistant', content, stopReason,
    provider: model.provider, api: model.api, model: model.id });
  // The host is synthetic: project actual active schemas and guidance into Pi system messages.
  function loadout() {
    assert.deepEqual(h.warnings, []);
    assert.deepEqual(h.active(), expected);
    const current = h.active().map(name => {
      const { description, parameters, promptSnippet, promptGuidelines } = h.tools[name];
      return { name, description, parameters, rules: promptGuidelines ?? [promptSnippet] };
    });
    assert.deepEqual(current.slice(0, declared.length), declared);
    const delta = current.slice(declared.length);
    if (delta.length) {
      messages.push({ role: 'system', content: delta.flatMap(t => t.rules).join('\n'),
        toolsAdded: delta.map(({ rules, ...tool }) => tool) });
      declared = structuredClone(current);
    }
  }
  async function send() {
    const { input, requestTools } = prepare(model, { messages }, new Set([model.provider]), model.compat);
    request = { provider: model.provider, model: model.id, cacheKey: 'fixture', system: messages[0].content,
      rules: ['synthetic'], tools: requestTools, input };
    request = await h.emit('before_provider_request', { payload: request });
    if (h.branch.some(e => e.type === 'compaction')) observeCheckpoint?.(request, h.active());
    const result = capture(request, epoch);
    assert.equal(result.compared, epoch ? 0 : previousLength);
    previousLength = input.length;
    epoch = undefined;
    assert.deepEqual(requestTools, []);
    const declarations = input.flatMap(item => item.type === 'additional_tools' ? item.tools : item.toolsAdded ?? []);
    assert.deepEqual(declarations.map(t => t.name), retained.length ? [...retained, ...expected.slice(base.length)] : expected);
    for (const tool of declared) for (const rule of tool.rules) {
      assert.ok(input.some(item => typeof item.content === 'string' && item.content.includes(rule)));
    }
  }
  async function turn(name, added = []) {
    await h.emit('before_agent_start');
    await h.emit('agent_start');
    loadout();
    const call = `call_${++id}`;
    messages.push({ role: 'user', content: `turn ${id}` });
    await send();
    assert.ok(expected.includes(name));
    messages.push(assistant([{ type: 'toolCall', id: call, name, arguments: {} }], 'toolUse'));
    const event = { toolName: name, toolCallId: call };
    await h.emit('tool_execution_start', event);
    const result = await h.tools[name].execute(call, {}, undefined, undefined, h.ctx);
    await h.emit('tool_execution_end', { ...event, result });
    messages.push({ role: 'toolResult', ...event, content: result.content, isError: false });
    expected.push(...added);
    loadout();
    await send();
    if (prepare !== synthetic) {
      assert.ok(request.input.some(i => i.type === 'function_call' && i.call_id === call && i.name === name));
      assert.ok(request.input.some(i => i.type === 'function_call_output' && i.call_id === call));
    }
    const message = assistant(text('ok'), 'stop');
    messages.push(message);
    await h.emit('turn_end', { message });
    await h.emit('agent_settled', { aborted: false });
  }
  for (let i = 0; i < (order ? 12 : 26); i++) await turn('read');
  if (!order) return;
  for (const group of order) {
    if (group === 'fusion') {
      await turn('activate_fusion', fusion);
      await turn('activate_fusion');
      await turn('fusion_reason');
      await turn('bg_result');
    } else {
      await turn('create_goal', manage);
      await turn('update_goal_task');
      await turn('update_goal');
    }
  }
  await turn('activate_fusion');
  await turn('create_goal');
  await turn('update_goal');
  for (let i = 0; i < 4; i++) await turn('read');
  const corrupted = structuredClone(request);
  corrupted.input.find(i => typeof i.content === 'string').content = 'changed instruction';
  assert.throws(() => capture(corrupted), /prefix changed: input/);

  const entry = checkpoint('checkpoint');
  h.branch.push(entry);
  await h.emit('session_compact', nativeEvent(entry));
  // Fusion checks idleness on the tick after the manual compaction lock releases.
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.active(), adapter ? expected : base);
  epoch = 'compaction';
  // Fold the full loadout before either idle handler runs.
  const folded = declared.map(({ rules, ...tool }) => tool);
  messages = [{ role: 'system', content: declared.flatMap(t => t.rules).join('\n'), toolsAdded: folded },
    { role: 'user', content: 'checkpoint summary' }];
  if (adapter) {
    for (let i = 0; i < 2; i++) {
      for (const name of ['read', 'create_goal', 'update_goal_task', 'update_goal',
        'activate_fusion', 'fusion_reason', 'bg_result']) await turn(name);
    }
    return;
  }
  retained = [...expected];
  messages.push({ role: 'system', content: 'Loadout changed', toolsRemoved: folded.slice(base.length) });
  declared = declared.slice(0, base.length);
  expected = [...base];
  await turn('read');
  await turn('create_goal', manage);
  await turn('activate_fusion', fusion);
  await turn('read');
  assert.deepEqual((await session()).active(), base);
}

function synthetic(_, { messages }) { return { input: messages, requestTools: [] }; }
const fixture = process.env.PI_AI_FIXTURE;
async function responses() {
  const pkg = JSON.parse(await readFile(resolve(fixture, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@earendil-works/pi-ai');
  assert.equal(pkg.version, '1.10.0');
  return import(pathToFileURL(resolve(fixture, 'dist/api/openai-responses-shared.js')));
}
const compact = process.env.PIUP_ORIGINALS && resolve(process.env.PIUP_ORIGINALS, 'pi-codex-compaction');
async function hybrid() {
  const pkg = JSON.parse(await readFile(resolve(compact, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'pi-codex-compaction');
  assert.equal(pkg.version, '0.3.1');
  return import(pathToFileURL(resolve(compact, 'src/inline-tools.ts')));
}

test('installed adapter: retained checkpoint keeps final hybridTools header and ordered input stable',
  { skip: !fixture || !compact }, async () => {
    const { hybridTools } = await hybrid();
    const { prepareResponsesPrompt } = await responses();
    const capture = requestReplay();
    let count = 0, previous = 0;
    await replay(['fusion', 'goal'], prepareResponsesPrompt, (request, active) => {
      const final = JSON.parse(JSON.stringify(hybridTools(request, active)));
      assert.deepEqual(final.tools.flatMap(ns => ns.tools.map(t => t.name)), [...base, ...fusion, ...manage]);
      assert.equal(capture(final).compared, previous);
      assert.ok(final.input.length > previous);
      previous = final.input.length;
      count++;
    }, true);
    assert.equal(count, 28);
  });

// Negative control only: simulate the old policy by hiding the adapter from both modules.
test('negative control: hybridTools changes the serialized header on reactivation',
  { skip: !fixture || !compact }, async () => {
    const { hybridTools } = await hybrid();
    const { prepareResponsesPrompt } = await responses();
    const wire = [];
    await replay(['fusion', 'goal'], prepareResponsesPrompt, (request, active) => {
      const first = request.input.find(i => i.type === 'additional_tools');
      assert.deepEqual(first.tools.map(t => t.name), [...base, ...fusion, ...manage]);
      const final = JSON.parse(JSON.stringify(hybridTools(request, active)));
      wire.push(final);
    });
    assert.equal(wire.length, 8);
    const names = r => r.tools.flatMap(ns => ns.tools.map(t => t.name));
    assert.deepEqual(names(wire[0]), base);
    assert.deepEqual(names(wire[3]), [...base, ...manage]);
    assert.deepEqual(names(wire[5]), [...base, ...fusion, ...manage]);
    const removal = wire[0].input.find(i => i.content?.includes('no longer available'));
    for (const name of [...fusion, ...manage]) assert.ok(removal.content.includes(`- ${name}`));
    assert.deepEqual(wire[7].input.flatMap(i => i.type === 'additional_tools' ? i.tools.map(t => t.name) : []),
      [...manage, ...fusion]);
    for (let i = 1; i < wire.length; i++) {
      const capture = requestReplay();
      capture(wire[i - 1]);
      if (i === 3 || i === 5) assert.throws(() => capture(wire[i]), /prefix changed: header/);
      else capture(wire[i]);
    }
  });
for (const order of [null, ['fusion', 'goal'], ['goal', 'fusion']]) {
  const scenario = order?.join(' → ') ?? 'no activation';
  test(`combined transcript: ${scenario}`, () => replay(order, synthetic));
  test(`Pi Responses: ${scenario}`, { skip: !fixture && 'set PI_AI_FIXTURE to pi-ai 1.10.0' }, async () => {
    const api = await responses();
    await replay(order, api.prepareResponsesPrompt);
  });
}
