#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { report, root, snapshot } from './scripts/patches.mjs';
import { compatibilitySnapshot, reportCompatibility } from './scripts/compatibility.mjs';

function main() {
  if (process.argv.length > 2) {
    console.error('直接运行 piup 即可更新 Pi 和所有插件，不接受参数。');
    return 1;
  }
  const before = snapshot();
  const compatibility = compatibilitySnapshot(before.version);
  const update = spawnSync('pi', ['update', '--all'], { stdio: 'inherit' });
  if (update.status !== 0) {
    console.error(`更新未完成，不重打。请在 ${root} 运行 /skill:junlin-check-patches。`);
    return update.status ?? 1;
  }
  const after = snapshot();
  const checks = reportCompatibility(compatibility, compatibilitySnapshot(after.version));
  return report(before, after, true) || checks;
}

try { process.exitCode = main(); } catch (error) {
  console.error(error.message, `请在 ${root} 运行 /skill:junlin-check-patches。`);
  process.exitCode = 1;
}
