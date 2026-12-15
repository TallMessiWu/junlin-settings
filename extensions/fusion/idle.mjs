// Observe original receipts before any other extension can transform tool results.
export function idleWindow(pi, watched, reclaim) {
  const tasks = new Map(), calls = new Set();
  let unknown = false, pending = 0, quiet = false, cleanRun = false;
  let latest, generation = 0;
  const checkpoint = ctx => ctx.sessionManager.getBranch().findLast(e => e.type === 'compaction');
  function touch() {
    generation++;
    quiet = cleanRun = false;
  }
  function baseline(ctx, uncertain) {
    touch();
    latest = checkpoint(ctx)?.id;
    unknown ||= uncertain;
  }
  function observe(tool) {
    const result = tool.name === 'bg_result';
    return { ...tool, async execute(...args) {
      pending++;
      touch();
      try {
        const receipt = await tool.execute(...args);
        const d = receipt?.details;
        if (!result) {
          const id = d?.task?.id;
          if (d?.schema_version !== 'pi-background-tasks.fusion-launch.v1' ||
              typeof id !== 'string' || !id || typeof d.run_id !== 'string' || !d.run_id || tasks.has(id)) unknown = true;
          else tasks.set(id, d.run_id);
        } else if (d?.schema_version === 'pi-background-tasks.fusion-result-view.v1') {
          if (!tasks.has(d.task_id)) unknown = true;
          else if (['committed', 'failed', 'cancelled'].includes(d.state)) tasks.delete(d.task_id);
        }
        return receipt;
      } catch (error) {
        if (!result) unknown = true;
        throw error;
      } finally {
        pending--;
        touch();
      }
    } };
  }
  pi.on('tool_execution_start', event => {
    if (!watched.includes(event.toolName)) return;
    touch();
    if (!event.toolCallId || calls.has(event.toolCallId)) unknown = true;
    calls.add(event.toolCallId);
  });
  pi.on('tool_execution_end', event => {
    if (!watched.includes(event.toolName)) return;
    touch();
    calls.delete(event.toolCallId);
  });
  let requested = false;
  pi.on('agent_start', () => {
    generation++;
    quiet = requested = false;
    cleanRun = true;
  });
  pi.on('session_shutdown', touch);
  pi.on('session_compact_failed', () => { generation++; });
  // Only observe the boundary; never inspect or modify a provider payload.
  pi.on('before_provider_request', (_, ctx) => {
    generation++;
    requested = true;
    latest = checkpoint(ctx)?.id;
  });
  pi.on('agent_settled', (event, ctx) => {
    quiet = cleanRun && requested && event.aborted === false;
    cleanRun = false;
    const branch = ctx.sessionManager.getBranch();
    const i = branch.findLastIndex(e => e.type === 'compaction');
    const entry = branch[i], saved = branch[i + 1];
    if (!entry?.id || entry.id === latest) return;
    latest = entry.id;
    const kind = 'pi-codex-compaction:automatic:v1';
    if (entry.details?.kind === kind && !('mode' in entry.details) && entry.firstKeptEntryId &&
        entry.details.assistantEntryId === entry.firstKeptEntryId && saved?.type === 'custom' &&
        saved.parentId === entry.id && saved.customType === `${kind}:saved` && saved.data?.version === 1) {
      consider(ctx, entry.id);
    }
  });
  pi.on('session_compact', (event, ctx) => {
    const id = checkpoint(ctx)?.id;
    if (!id || id === latest || id !== event.compactionEntry?.id) return;
    latest = id;
    if (event.willRetry === false && ['manual', 'threshold'].includes(event.reason)) consider(ctx, id);
  });
  function consider(ctx, id) {
    const ticket = ++generation;
    if (!quiet) return;
    // Manual compact still owns the controller inside its notification.
    setImmediate(() => {
      if (ticket !== generation || unknown || pending || calls.size || tasks.size) return;
      try {
        if (!ctx.isIdle() || ctx.hasPendingMessages() || checkpoint(ctx)?.id !== id) return;
        touch();
        reclaim(ctx);
      } catch {
        unknown = true;
        console.warn('Fusion: checkpoint reset could not be verified; further resets disabled');
      }
    });
  }
  // /fusion can launch privately, even when the handler resolves undefined.
  return { baseline, observe, touch, command() { touch(); unknown = true; } };
}
