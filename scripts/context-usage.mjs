// One matched trial per invocation. No network, session files or arbitrary output labels.
import { readFileSync } from 'node:fs';

const missing = '未验证';
function summarize(rows) {
  if (rows == null || rows.length === 0) return missing;
  if (!Array.isArray(rows)) throw Error();
  const fields = ['estimate', 'input', 'cacheRead', 'reusable', 'ms'];
  const totals = { calls: rows.length };
  for (const row of rows) {
    for (const key of fields) {
      const value = row[key];
      if (value != null && (!Number.isSafeInteger(value) || value < 0)) throw Error();
    }
    if (row.input != null && (row.cacheRead > row.input || row.reusable > row.input)) throw Error();
  }
  const sum = (keys, value) => rows.every(row => keys.every(k => row[k] != null))
    ? rows.reduce((total, row) => total + value(row), 0) : missing;
  for (const key of fields) totals[key] = sum([key], row => row[key]);
  totals.uncached = sum(['input', 'cacheRead'], row => row.input - row.cacheRead);
  totals.gap = sum(['reusable', 'cacheRead'], row => Math.max(0, row.reusable - row.cacheRead));
  return totals;
}

try {
  const data = JSON.parse(readFileSync(0, 'utf8'));
  const report = {};
  for (const arm of ['original', 'stage1', 'control', 'activation']) {
    report[arm] = {};
    for (const phase of ['initial', 'first', 'reuse']) {
      report[arm][phase] = summarize(data[arm]?.[phase]);
    }
  }
  console.log(JSON.stringify(report, null, 2));
} catch {
  console.error('请输入脱敏数字记录，见 context-acceptance.md');
  process.exitCode = 1;
}
