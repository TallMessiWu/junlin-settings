export function checkpoint(id) {
  return { type: 'compaction', id, firstKeptEntryId: 'kept', fromHook: false,
    details: { readFiles: [], modifiedFiles: [] } };
}

export function nativeEvent(compactionEntry) {
  return { compactionEntry, fromExtension: false, reason: 'manual', willRetry: false };
}

export function commandList(commands) {
  return Object.keys(commands).map(name => ({ name, source: 'extension' }));
}
