const draft = ['goal_questionnaire', 'propose_goal_draft'];
const tasks = ['set_goal_tasks', 'update_goal_task'];
const manage = ['update_goal', ...tasks];
const lazy = [...manage, ...draft];

const entries = ['get_goal', 'create_goal'];
const responses = ['openai-codex-responses', 'openai-responses', 'azure-openai-responses'];
const marker = 'junlin:goal-profile:v1';

export async function installGoal(pi, factory, source) {
  const shell = Object.create(pi);
  let owned = [], denied = new Set(), enabled, drafting;
  let native, available, refused, ready = false;
  let checkpoint, pending, quiet, running, stopped, touched, generation = 0;
  const calls = new Set();
  function used() { touched = true; quiet = false; }
  function latest(ctx) {
    return ctx.sessionManager.getBranch().findLast(e => e.type === 'compaction');
  }
  function fallback(ctx, reason) {
    if (!native) ctx.ui.notify(`Goal 原生曝光：${reason}`, 'warning');
    native = true;
  }
  function check(ctx) {
    const live = pi.getActiveTools();
    const tools = pi.getAllTools();
    available = [...entries, ...lazy].filter(n => {
      const matches = tools.filter(t => t.name === n);
      return matches.length === 1 && matches[0].sourceInfo?.path === source && matches[0].exposure === 'direct';
    });
    const model = ctx.model;
    if (refused) fallback(ctx, '宿主拒绝激活，保留过滤');
    if (available.length !== entries.length + lazy.length || entries.some(n => !live.includes(n))) {
      fallback(ctx, '工具来源冲突或已过滤');
    } else if (lazy.some(n => live.includes(n) && !owned.includes(n))) {
      fallback(ctx, '工具已被外部激活');
    } else if (!responses.includes(model?.api) || model.compat?.supportsMidConvoSystemMessages !== true ||
        model.compat?.supportsAdditionalTools !== true) fallback(ctx, 'Provider 增量能力未确认');
  }
  function start(event, ctx) {
    ready = true;
    native = refused = false;
    generation++;
    calls.clear();
    checkpoint = latest(ctx)?.id;
    pending = undefined;
    running = quiet = false;
    const saved = ctx.sessionManager.getBranch().findLast(e => e.customType === marker)?.data;
    // /tree keeps Pi's live loadout. Carry its ownership and revocations,
    // but derive draft and pool state afresh from the selected branch.
    const tree = event.type === 'session_tree';
    owned = lazy.filter(n => (tree && owned.includes(n)) || (Array.isArray(saved?.owned) && saved.owned.includes(n)));
    denied = new Set(lazy.filter(n => (tree && denied.has(n)) || (Array.isArray(saved?.denied) && saved.denied.includes(n))));
    if (tree && (owned.length || denied.size)) pi.appendEntry(marker, { owned, denied: [...denied] });
    enabled = undefined;
    drafting = false;
    check(ctx);
  }
  for (const name of ['session_start', 'session_tree']) pi.on(name, start);
  // The shell (and the engine inheriting this facade) writes a full profile.
  shell.setActiveTools = next => {
    enabled = tasks.every(n => next.includes(n));
    sync();
  };
  function sync(event, ctx, reclaim = false) {
    if (!ready) return;
    if (typeof event?.systemPromptOptions?.forceSystemPrompt === 'string') {
      fallback(ctx, '强制系统提示会合并增量声明');
    }
    if (ctx) check(ctx);
    const live = pi.getActiveTools();
    const lost = owned.filter(n => !live.includes(n));
    for (const name of lost) denied.add(name);
    if (ctx) {
      const entry = ctx.sessionManager.getBranch().findLast(e => e.customType === 'pi-goal-draft');
      if (entry && entry.data?.version !== 1) fallback(ctx, '草稿格式未验证');
      drafting = entry?.data?.version === 1 && !entry.data.clearedAt;
    }
    // 0.36.4 sets this on the scoped facade when its lazy engine loads.
    // Read the same pool as its dashboard; never load the engine for a probe.
    const state = shell._goalCore?.state;
    const open = state?.openGoals?.();
    if (ctx && state && !Array.isArray(open)) fallback(ctx, '目标池不可用');
    const wanted = native ? [...lazy] : [];
    if (!native && drafting) wanted.push(...draft);
    if (!native && (state?.focusedGoalId || open?.length)) wanted.push(...manage);
    const allowed = n => !tasks.includes(n) || !available.includes(n) || (enabled ?? state?.tasksEnabled) === true;
    const idle = reclaim && !native && quiet && !calls.size && !running && ctx.isIdle() && !ctx.hasPendingMessages() &&
      state?.runningGoalId === null && state.activeAudit === null && state.goalModalDepth === 0;
    const keep = live.filter(n => allowed(n) && !(owned.includes(n) &&
      ((available.includes(n) && denied.has(n)) || (idle && !wanted.includes(n)))));
    const delta = wanted.filter(n => available.includes(n) && allowed(n) && !denied.has(n) && !live.includes(n));
    if (delta.length) used();
    if (delta.length || keep.length !== live.length) pi.setActiveTools([...keep, ...delta]);
    if (lost.length || delta.length || keep.length !== live.length) {
      const actual = pi.getActiveTools();
      for (const name of delta) {
        if (actual.includes(name)) continue;
        denied.add(name);
        refused = true;
      }
      if (refused && ctx) fallback(ctx, '宿主拒绝激活，保留过滤');
      owned = [...owned, ...delta].filter(n => actual.includes(n));
      pi.appendEntry(marker, { owned, denied: [...denied] });
    }
  }
  shell.registerTool = tool => pi.registerTool({
    ...tool, defaultActive: !lazy.includes(tool.name),
    async execute(...args) {
      const current = generation;
      used();
      try { return await tool.execute(...args); }
      finally { if (generation === current) sync(null, args[4]); }
    },
  });
  await factory(shell);
  pi.on('session_shutdown', () => { ready = false; generation++; });
  pi.on('agent_start', () => { running = true; quiet = touched = stopped = false; });
  pi.on('tool_execution_start', e => {
    if (lazy.includes(e.toolName) || entries.includes(e.toolName)) { used(); calls.add(e.toolCallId); }
  });
  pi.on('tool_execution_end', e => { calls.delete(e.toolCallId); });
  pi.on('turn_end', e => { stopped = e.message?.stopReason === 'stop'; });
  pi.on('agent_settled', (e, ctx) => {
    quiet = running && stopped && !e.aborted && !touched;
    running = false;
    // Codex automatic compaction commits AFTER turn_end, without session_compact.
    const branch = ctx.sessionManager.getBranch();
    const i = branch.findLastIndex(entry => entry.type === 'compaction');
    const entry = branch[i];
    if (!entry?.id || checkpoint === entry.id) return;
    checkpoint = entry.id;
    const kind = 'pi-codex-compaction:automatic:v1';
    const saved = branch[i + 1];
    if (entry.details?.kind === kind && entry.details.mode === undefined && entry.firstKeptEntryId &&
        entry.details.assistantEntryId === entry.firstKeptEntryId && saved?.type === 'custom' &&
        saved.parentId === entry.id && saved.customType === `${kind}:saved` && saved.data?.version === 1) {
      sync(null, ctx, true);
    }
  });
  // Manual compact may still own Pi's idle lock. Allow one tick to release it.
  pi.on('session_compact', (event, ctx) => {
    const id = latest(ctx)?.id;
    if (!id || id === checkpoint || id !== event.compactionEntry?.id) return;
    checkpoint = id;
    if (!quiet || event.willRetry) return;
    if (ctx.isIdle()) return sync(null, ctx, true);
    const current = generation;
    pending = id;
    setImmediate(() => {
      if (current !== generation || pending !== id) return;
      pending = undefined;
      if (latest(ctx)?.id === id) sync(null, ctx, true);
    });
  });
  pi.on('before_provider_request', (_, ctx) => {
    pending = undefined;
    checkpoint = latest(ctx)?.id;
  });
  for (const name of ['session_start', 'session_tree', 'before_agent_start', 'model_select']) pi.on(name, sync);
}
