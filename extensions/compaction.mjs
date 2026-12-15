// Codex reprocessed a trailing Pi tool patch on the next user turn. Keep the
// matching result last on both first send and replay, without editing Pi history.
export function resultBoundary(payload, model, callers, additions) {
  const input = payload?.input;
  if (model?.api !== 'openai-codex-responses' || !Array.isArray(input)) return;
  let ordered;
  for (let i = 1; i + 3 < input.length; i++) {
    const result = input[i];
    if (result?.type !== 'function_call_output') continue;
    const call = input[i - 1], notice = input[i + 1], batch = input[i + 2], rules = input[i + 3];
    if (call?.type !== 'function_call' || !callers.includes(call.name) || !call.call_id ||
        result.call_id !== call.call_id || notice?.role !== 'developer' ||
        typeof notice.content !== 'string' || !notice.content.startsWith('This is an incremental tools update.') ||
        batch?.type !== 'additional_tools' || batch.role !== 'developer' ||
        !Array.isArray(batch.tools) || !batch.tools.length || !batch.tools.every(t => additions.includes(t?.name)) ||
        rules?.role !== 'developer' || typeof rules.content !== 'string' || !rules.content.includes('<tools>')) continue;
    ordered ??= input.slice();
    ordered.splice(i, 4, notice, batch, rules, result);
    i += 3;
  }
  if (ordered) return { ...payload, input: ordered };
}

// Pi 1.10.0: only native summaries without a hybridTools adapter can drop
// idle tools. A retained declaration can otherwise move back into the header.
function nativeEntry(entry) {
  const details = entry?.details;
  return entry?.type === 'compaction' && entry.fromHook === false &&
    Array.isArray(details?.readFiles) && Array.isArray(details.modifiedFiles) &&
    Object.keys(details).length === 2;
}

export function canReclaim(pi, event, entry) {
  if (event?.type !== 'session_compact' || event.fromExtension !== false || event.willRetry !== false ||
      !['manual', 'threshold'].includes(event.reason) || !nativeEntry(entry) ||
      !nativeEntry(event.compactionEntry) || entry.id !== event.compactionEntry.id) return false;
  try {
    const commands = pi.getCommands();
    if (!Array.isArray(commands)) return false;
    for (const command of commands) {
      const name = command?.name;
      if (typeof name !== 'string' || !name.trim() || name.includes('server-compaction') ||
          command.sourceInfo?.path?.includes('pi-codex-compaction')) return false;
    }
    return true;
  } catch {
    return false;
  }
}
