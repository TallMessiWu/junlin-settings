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
