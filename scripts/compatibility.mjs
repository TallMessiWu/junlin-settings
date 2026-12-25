import { isDeepStrictEqual as equal } from 'node:util';
import inventory from '../inventory.json' with { type: 'json' };

export function compatibilitySnapshot(version) {
  const row = { version, issues: [] };
  if (version !== inventory.pi) row.issues.push(`未验证宿主，基准 ${inventory.pi}`);
  return { Pi: row };
}

export function reportCompatibility(before, after) {
  let review = false;
  for (const [label, row] of Object.entries(after)) {
    const prior = before[label];
    const changed = !equal(prior, row);
    if (!changed && !row.issues.length && !row.summary && !row.version) continue;
    const versions = prior.version !== row.version ? `${prior.version ?? '-'} → ${row.version ?? '-'}` : row.version;
    const details = [versions, changed && '更新前后版本变化', ...row.issues];
    review ||= changed || !!row.issues.length;
    console.log(`${changed || row.issues.length ? '⚠' : '·'} ${label}：${details.filter(Boolean).join('；')}`);
  }
  if (review) console.log('请在配置仓运行 /skill:junlin-check-patches，复核兼容性和上游原生替代。');
  return review ? 2 : 0;
}
