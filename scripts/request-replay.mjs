// Capture the final JSON request, before a mock provider responds. Never log payloads.
import assert from 'node:assert/strict';

export function requestReplay(declarationId) {
  let previous;
  return function capture({ input, ...header }, epoch) {
    if (epoch !== undefined) {
      assert.ok(['compaction', 'revoke', 'provider-change'].includes(epoch), 'unknown epoch');
    }
    assert.ok(Array.isArray(input), 'missing ordered input');
    for (const field of ['provider', 'model', 'cacheKey', 'tools', 'system', 'rules']) {
      assert.ok(header[field] !== undefined, `missing ${field}`);
    }
    // Snapshot now: the host can reuse and mutate its arrays after the call.
    const fixed = JSON.stringify(header);
    const items = input.map(item => JSON.stringify(item));
    const ids = declarationId ? input.map(declarationId).filter(Boolean) : undefined;
    if (ids) assert.ok(ids.length === new Set(ids).size, 'duplicate declaration');
    const compare = previous && !epoch;
    if (compare) {
      assert.ok(previous.fixed === fixed, 'request prefix changed: header');
      previous.items.forEach((item, i) => {
        assert.ok(item === items[i], `request prefix changed: input[${i}]`);
      });
    }
    const compared = compare ? previous.items.length : 0;
    previous = { fixed, items };
    return { epoch, compared, declarations: ids?.length };
  };
}
