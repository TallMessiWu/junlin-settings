import { idleWindow } from './idle.mjs';

const names = ['fusion_reason', 'fusion_investigate', 'fusion_research', 'fusion_validate'];
const gate = 'activate_fusion';
const managed = name => names.includes(name);
const marker = 'fusion-loadout:v1';

function supports(model) {
  return ['openai-codex-responses', 'openai-responses'].includes(model?.api)
    && model.compat?.supportsAdditionalTools === true
    && model.compat.supportsMidConvoSystemMessages === true;
}

export async function installFusion(pi, factory, { piVersion, version }) {
  const warn = (ctx, reason) => ctx.ui.notify(`Fusion: ${reason}; dynamic loading off`, 'warning');
  if (piVersion !== '1.10.0' || version !== '2.6.10') {
    pi.on('session_start', (_, ctx) => warn(ctx, 'unverified version'));
    return factory(pi);
  }

  const schemas = new Map();
  let command = false, dynamic = false, opened = false;
  const idle = idleWindow(pi, [gate, 'bg_result', ...names], ctx => {
    if (!dynamic || !opened || !check(ctx)) return;
    pi.setActiveTools(pi.getActiveTools().filter(n => !managed(n)));
    opened = false;
    pi.appendEntry(marker, { opened });
  });
  // Only this factory sees the facade. In 2.6.10 its Fusion startup writer
  // moves the four names to the tail, even when they were already restored.
  await factory({ ...pi,
    registerCommand(name, options) {
      if (name !== 'fusion') return pi.registerCommand(name, options);
      command = true;
      pi.registerCommand(name, { ...options, handler(...args) {
        idle.command();
        return options.handler(...args);
      } });
    },
    registerTool(tool) {
      schemas.set(tool.name, tool.parameters);
      if (managed(tool.name)) tool = { ...idle.observe(tool), defaultActive: false };
      else if (tool.name === 'bg_result') tool = idle.observe(tool);
      pi.registerTool(tool);
    },
    setActiveTools(next) {
      const live = pi.getActiveTools();
      if (names.every(n => next.includes(n)) && !next.some(n => !live.includes(n) && !managed(n))) {
        next = live.filter(n => n !== 'fusion_brainstorm');
      }
      // bg_result also has an auto-enable writer. Do not undo a user filter.
      pi.setActiveTools(next.filter(n => n !== 'bg_result' || live.includes(n)));
    },
  });
  if (!names.some(n => schemas.has(n))) {
    pi.on('session_start', (_, ctx) => warn(ctx, 'feature unavailable'));
    return;
  }

  function owned() {
    return pi.getAllTools().filter(t => t.exposure === 'direct' && schemas.has(t.name)
      && t.parameters === schemas.get(t.name)).map(t => t.name);
  }
  function fallback(ctx, reason, append) {
    dynamic = false;
    const allowed = owned();
    const live = pi.getActiveTools().filter(n => n !== gate || !allowed.includes(gate));
    const delta = append ? names.filter(n => allowed.includes(n) && !live.includes(n)) : [];
    pi.setActiveTools([...live, ...delta]);
    warn(ctx, reason);
  }
  function check(ctx, model = ctx.model) {
    const live = pi.getActiveTools(), allowed = owned();
    if (!live.includes(gate) || !live.includes('bg_result') ||
        ![gate, 'bg_result', ...names].every(n => allowed.includes(n)) ||
        names.some(n => live.includes(n) !== opened)) {
      warn(ctx, 'permissions or ownership changed');
      dynamic = false;
    } else if (!supports(model)) fallback(ctx, 'provider lacks incremental declarations or instructions', !opened);
    return dynamic;
  }
  const parameters = { type: 'object', properties: {}, additionalProperties: false };
  schemas.set(gate, parameters);
  pi.registerTool({ name: gate, label: 'Activate Fusion', parameters,
    description: 'Enable Fusion multi-model reasoning without tools, bounded read-only repository investigation, supplied public URL research (not search), and read-only validation. Does not launch work.',
    promptSnippet: 'Activate Fusion before first use; use available workflows directly thereafter.',
    async execute(_id, _args, _signal, _update, ctx) {
      if (!dynamic || !check(ctx)) throw new Error('Fusion activation unavailable');
      idle.touch();
      if (!opened) {
        pi.setActiveTools([...pi.getActiveTools(), ...names]);
        opened = true;
        if (!check(ctx)) throw new Error('Fusion activation filtered');
        pi.appendEntry(marker, { opened });
      }
      return { content: [{ type: 'text', text: 'Fusion enabled. No task started.' }], details: {} };
    },
  });
  function start({ reason }, ctx) {
    const live = pi.getActiveTools(), allowed = owned();
    const branch = ctx.sessionManager.getBranch();
    const saved = branch.findLast(e => e.type === 'custom' && e.customType === marker);
    const restoring = Boolean(saved) || ['reload', 'resume', 'fork', 'tree'].includes(reason)
      || branch.some(e => e.type === 'message' || e.type === 'compaction');
    idle.baseline(ctx, restoring);
    opened = names.every(n => live.includes(n));
    if (live.some(managed) && !(restoring && opened && live.includes(gate))) {
      return fallback(ctx, 'preactivated or partial profile', !restoring);
    }
    if (!command || ![gate, 'bg_result', ...names].every(n => allowed.includes(n)) ||
        !live.includes('bg_result') || !live.includes(gate) || (saved && saved.data?.opened !== opened)) {
      return fallback(ctx, 'missing, filtered or conflicting tools', !restoring);
    }
    dynamic = true;
    check(ctx);
  }
  pi.on('session_start', start);
  pi.on('session_tree', (_, ctx) => start({ reason: 'tree' }, ctx));
  pi.on('session_shutdown', () => { dynamic = false; });
  pi.on('model_select', (event, ctx) => { if (dynamic) check(ctx, event.model); });
  pi.on('before_agent_start', (event, ctx) => {
    if (!dynamic || !check(ctx)) return;
    if (typeof event.systemPromptOptions?.forceSystemPrompt === 'string') {
      fallback(ctx, 'forced system prompt', !opened);
    }
  });
}
