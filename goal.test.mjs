import test from 'node:test';
import { checkpoint, commandList, nativeEvent } from './scripts/compaction-fixture.mjs';
import assert from 'node:assert/strict';
import { requestReplay } from './scripts/request-replay.mjs';
import { installGoal } from './extensions/goal/profile.mjs';

const base = ['read', 'get_goal', 'create_goal'];
const draft = ['goal_questionnaire', 'propose_goal_draft'];
const tasks = ['set_goal_tasks', 'update_goal_task'];
const manage = ['update_goal', ...tasks];
const names = [...base.slice(1), ...manage, ...draft];
const model = { api: 'openai-codex-responses', compat: { supportsAdditionalTools: true, supportsMidConvoSystemMessages: true } };

// Pi surface and the pinned shell's observable profile, command and tool behaviour.
async function host({ branch = [], active = ['read'], state = {}, provider = model, reason = 'startup', hidden, foreign, refused } = {}) {
  const hooks = {}, tools = {}, commands = {}, warnings = [], writes = [];
  const ctx = { model: provider, sessionManager: { getBranch: () => branch },
    ui: { notify: text => warnings.push(text) }, isIdle: () => true, hasPendingMessages: () => false };
  const pi = {
    on: (name, fn) => (hooks[name] ??= []).push(fn),
    getCommands: () => commandList(commands),
    registerCommand: (name, cmd) => { commands[name] = cmd; },
    registerTool(tool) {
      tools[tool.name] = tool;
      if (tool.defaultActive !== false && !active.includes(tool.name)) active.push(tool.name);
    },
    getAllTools: () => Object.keys(tools).map(name => ({ name, exposure: name === hidden ? 'hidden' : 'direct', sourceInfo: { path: name === foreign ? 'other' : 'wrapper' } })),
    getActiveTools: () => [...active],
    setActiveTools(next) { writes.push(next); active.splice(0, active.length, ...next.filter(n => n !== refused)); },
    appendEntry: (customType, data) => branch.push({ type: 'custom', customType, data }),
  };
  const pool = { focusedGoalId: null, runningGoalId: null, activeAudit: null, goalModalDepth: 0,
    openGoals: () => [], tasksEnabled: true, ...state };
  const record = data => pi.appendEntry('pi-goal-draft', { version: 1, ...data });
  await installGoal(pi, shell => {
    shell._goalCore = { state: pool };
    function profile() {
      const live = shell.getActiveTools();
      const next = [...live.filter(n => !names.includes(n)), ...names.filter(n => pool.tasksEnabled || !tasks.includes(n))];
      if (next.length !== live.length || next.some(n => !live.includes(n))) shell.setActiveTools(next);
    }
    for (const event of ['session_start', 'session_tree', 'before_agent_start']) shell.on(event, profile);
    shell.registerCommand('tasks', { handler(enabled) { pool.tasksEnabled = enabled; profile(); } });
    shell.registerCommand('goal', { handler: () => record({ mode: 'regular' }) });
    for (const name of names) shell.registerTool({ name, parameters: { type: 'object' }, promptGuidelines: [name],
      execute() {
        if (name === 'create_goal' || name === 'propose_goal_draft') pool.focusedGoalId = 'goal';
        if (name === 'propose_goal_draft') record({ clearedAt: 'now' });
        if (name === 'update_goal') pool.focusedGoalId = null;
        return { content: [{ type: 'text', text: tasks.includes(name) && !pool.focusedGoalId ? 'no goal' : 'ok' }] };
      } });
  }, 'wrapper');
  async function emit(type, data) {
    for (const fn of hooks[type] ?? []) await fn({ type, ...data }, ctx);
  }
  await emit('session_start', { reason });
  return { ctx, branch, active, pool, emit, commands, warnings, writes, tools,
    call: name => tools[name].execute('call', {}, undefined, undefined, ctx) };
}

test('provider sees a stable ordered prefix through late creation, completion, reload and resume', async () => {
  let h = await host();
  const capture = requestReplay(item => item.type === 'additional_tool' && item.tool.name);
  const declaration = name => ({ name, parameters: h.tools[name]?.parameters, rules: h.tools[name]?.promptGuidelines });
  const input = [];
  const request = { provider: 'mock', model: 'responses', cacheKey: 'stable', system: 'base',
    tools: h.active.map(declaration), rules: ['ordinary work'], input };
  let previous = structuredClone(request.tools);
  async function send() {
    await h.emit('before_provider_request');
    const current = h.active.map(declaration);
    assert.deepEqual(current.slice(0, previous.length), previous);
    for (const tool of current.slice(previous.length)) input.push({ type: 'additional_tool', tool });
    previous = current;
    return capture(request).declarations;
  }
  for (let i = 0; i < 8; i++) {
    await h.emit('before_agent_start');
    input.push({ role: 'user', content: String(i) });
    assert.equal(await send(), 0);
    input.push({ role: 'assistant', content: 'ok' });
  }
  for (const name of ['create_goal', 'set_goal_tasks', 'update_goal_task', 'update_goal']) {
    assert.ok(h.active.includes(name));
    input.push({ type: 'function_call', name, arguments: {} },
      { type: 'function_call_output', name, output: (await h.call(name)).content });
    assert.equal(await send(), 3);
  }
  for (const reason of ['reload', 'resume']) {
    h = await host({ branch: h.branch, active: [...h.active], reason });
    assert.deepEqual(h.warnings, []);
    assert.equal(await send(), 3);
  }
  assert.deepEqual((await host({ reason: 'new' })).active, base);
  assert.throws(() => capture({ ...request, system: 'rewritten' }), /prefix/);
});

test('switching to another branch does not forget external revocation or treat our live tools as foreign', async () => {
  const h = await host();
  await h.call('create_goal');
  h.active.splice(h.active.indexOf('set_goal_tasks'), 1);
  await h.emit('before_agent_start');
  h.branch.length = 0;
  await h.emit('session_tree');
  assert.deepEqual(h.warnings, []);
  assert.deepEqual(h.active, [...base, 'update_goal', 'update_goal_task']);
});

test('selected branch revocations also remove already live owned management and draft tools', async () => {
  const h = await host();
  await h.commands.goal.handler('idea');
  await h.emit('before_agent_start');
  await h.call('create_goal');
  assert.deepEqual(h.active, [...base, ...draft, ...manage]);
  h.branch.push({ type: 'custom', customType: 'junlin:goal-profile:v1',
    data: { owned: [], denied: [draft[0], manage[0], tasks[1]] } });
  await h.emit('session_tree');
  assert.deepEqual(h.active, [...base, draft[1], tasks[0]]);
  await h.emit('before_agent_start');
  assert.deepEqual(h.active, [...base, draft[1], tasks[0]]);
});

test('tree switch reads current draft and open pool, and a late external activation stops dynamic control', async () => {
  const h = await host();
  h.branch.push({ type: 'custom', customType: 'pi-goal-draft', data: { version: 1 } });
  h.pool.openGoals = () => [{ status: 'paused' }];
  await h.emit('session_tree');
  assert.deepEqual(new Set(h.active), new Set([...base, ...draft, ...manage]));
  const other = await host();
  other.active.push('goal_questionnaire');
  await other.emit('before_agent_start');
  assert.equal(other.warnings.length, 1);
  assert.deepEqual(new Set(other.active), new Set([...base, ...draft, ...manage]));
});

async function quietRun(h, commit = () => {}) {
  await h.emit('before_agent_start');
  await h.emit('agent_start');
  await h.emit('turn_end', { message: { stopReason: 'stop' } });
  commit();
  await h.emit('agent_settled', { aborted: false });
}

test('Pi checkpoint reclaims only idle groups once, never on cancel, failure or uncommitted event; reuse works', async () => {
  const h = await host();
  await h.commands.goal.handler('idea');
  await h.emit('before_agent_start');
  await h.call('propose_goal_draft');
  await quietRun(h);
  const event = nativeEvent(checkpoint('one'));
  await h.emit('session_compact_failed', { aborted: true });
  await h.emit('session_compact_failed', { aborted: false });
  await h.emit('session_compact', event);
  assert.deepEqual(h.active, [...base, ...draft, ...manage]);
  h.branch.push(event.compactionEntry);
  await h.emit('session_compact', event);
  assert.deepEqual(h.active, [...base, ...manage]);
  await h.commands.goal.handler('next');
  await quietRun(h);
  await h.call('update_goal');
  await quietRun(h);
  await h.emit('session_compact', event);
  assert.deepEqual(h.active, [...base, ...manage, ...draft]);
  const second = checkpoint('two');
  h.branch.push(second);
  await h.emit('session_compact', nativeEvent(second));
  assert.deepEqual(h.active, [...base, ...draft]);
  await h.call('create_goal');
  assert.deepEqual(h.active, [...base, ...draft, ...manage]);
});

test('automatic server commits retain Goal even with the matching saved child', async () => {
  const h = await host();
  await h.call('create_goal');
  await h.call('update_goal');
  const kind = 'pi-codex-compaction:automatic:v1';
  const pair = id => [{ ...checkpoint(id), details: { kind, assistantEntryId: 'kept' } },
    { type: 'custom', parentId: id, customType: `${kind}:saved`, data: { version: 1 } }];
  await quietRun(h, () => h.branch.push(pair('missing')[0]));
  await quietRun(h, () => h.branch.push(pair('wrong')[0], pair('other')[1]));
  await h.emit('agent_start');
  h.branch.push(...pair('late'));
  await h.emit('before_provider_request');
  await h.emit('turn_end', { message: { stopReason: 'stop' } });
  await h.emit('agent_settled');
  assert.deepEqual(h.active, [...base, ...manage]);
  await quietRun(h, () => h.branch.push(...pair('good')));
  assert.deepEqual(h.active, [...base, ...manage]);
  await h.commands.tasks.handler(false);
  assert.deepEqual(h.active, [...base, 'update_goal']);
  await h.commands.tasks.handler(true);
  await h.call('create_goal');
  assert.deepEqual(h.active, [...base, ...manage]);
});

test('uncertain draft or pending work cannot be reclaimed; host refusal is not repeatedly overridden', async () => {
  const h = await host();
  await h.commands.goal.handler('idea');
  await quietRun(h);
  h.branch.push({ type: 'custom', customType: 'pi-goal-draft', data: { version: 2 } });
  const entry = checkpoint('unknown');
  h.branch.push(entry);
  await h.emit('session_compact', nativeEvent(entry));
  assert.ok(draft.every(n => h.active.includes(n)));
  const blocked = await host({ refused: tasks[0] });
  await blocked.call('create_goal');
  await blocked.emit('before_agent_start');
  assert.equal(blocked.warnings.length, 1);
  assert.equal(blocked.writes.filter(next => next.includes(tasks[0])).length, 1);
  assert.ok(!blocked.active.includes(tasks[0]));
});

test('manual lock release permits idle reset, but not across a new request or active audit', async () => {
  const h = await host();
  await h.call('create_goal');
  await h.call('update_goal');
  for (const id of ['audit', 'late', 'ok']) {
    await quietRun(h);
    h.pool.activeAudit = id === 'audit' ? {} : null;
    h.ctx.isIdle = () => false;
    const entry = checkpoint(id);
    h.branch.push(entry);
    await h.emit('session_compact', nativeEvent(entry));
    if (id === 'late') await h.emit('before_provider_request');
    h.ctx.isIdle = () => true;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.active, id === 'ok' ? base : [...base, ...manage]);
  }
});

test('unknown capability, eager load, ownership conflict or filtering explain native fallback', async () => {
  for (const options of [{ provider: {} }, { active: ['read', 'update_goal'] }, { foreign: draft[0] }, { hidden: tasks[1] }]) {
    const h = await host(options);
    assert.equal(h.warnings.length, 1);
    assert.deepEqual(new Set(h.active), new Set([...base, ...manage, ...draft].filter(n => n !== options.hidden && n !== options.foreign)));
    const replay = requestReplay();
    const input = [];
    for (let i = 0; i < 3; i++) {
      await h.emit('before_agent_start');
      input.push({ role: 'user', content: String(i) });
      replay({ provider: 'mock', model: 'native', cacheKey: 'same', system: 'base', rules: [], tools: h.active, input });
    }
  }
});

test('task profile changes take effect immediately; external revocation beats later profile writes and reload', async () => {
  const h = await host({ state: { tasksEnabled: false } });
  await h.call('create_goal');
  assert.deepEqual(h.active, [...base, 'update_goal']);
  await h.commands.tasks.handler(true);
  assert.deepEqual(h.active, [...base, ...manage]);
  h.active.splice(h.active.indexOf(tasks[0]), 1);
  await h.commands.tasks.handler(false);
  assert.deepEqual(h.active, [...base, 'update_goal']);
  await h.commands.tasks.handler(true);
  await h.emit('before_agent_start');
  assert.deepEqual(h.active, [...base, 'update_goal', tasks[1]]);
  const reload = await host({ ...h, reason: 'reload', state: h.pool });
  assert.deepEqual(reload.active, [...base, 'update_goal', tasks[1]]);
});

test('ordinary work stays light; /goal exposes both draft tools, confirmation unlocks tracking in-run', async () => {
  const h = await host();
  await h.emit('before_agent_start');
  assert.deepEqual(h.active, base);
  assert.equal(h.pool.focusedGoalId, null);
  await h.commands.goal.handler('idea', h.ctx);
  await h.emit('before_agent_start');
  assert.deepEqual(h.active, [...base, ...draft]);
  await h.call('goal_questionnaire');
  await h.call('propose_goal_draft');
  assert.deepEqual(h.active, [...base, ...draft, ...manage]);
  await h.call('set_goal_tasks');
  await h.call('update_goal');
  assert.equal((await h.call('update_goal_task')).content[0].text, 'no goal');
  assert.deepEqual(h.active, [...base, ...draft, ...manage]);
});
