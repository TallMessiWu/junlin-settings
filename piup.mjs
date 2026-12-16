#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { prepare, report, snapshot } from './scripts/patches.mjs';
import { compatibilitySnapshot, reportCompatibility } from './scripts/compatibility.mjs';
import { acquire, checkGit, readState, running, saveState } from './scripts/update-state.mjs';

const help = '请在 junlin-settings 仓库根目录运行 /skill:junlin-check-patches。';

async function main() {
  const state = readState();
  const current = snapshot();
  const compatibility = compatibilitySnapshot(current.version);
  let after = current;
  if (state.pending) {
    console.log('上次更新未完成。本次只复核和恢复，不再调用更新器。');
    if (state.pending.updater && running(state.pending.updater)) throw Error('官方更新进程仍在运行');
    delete state.pending.updater;
  } else {
    for (const [label, row] of Object.entries(compatibility)) {
      if (row.drift) throw Error(`${label}：${row.issues.join('；')}`);
    }
    checkGit();
    state.pending = prepare(current, state.verified);
    saveState(state);
    const child = spawn('pi', ['update', '--all', '--no-approve'], { stdio: 'inherit' });
    const finished = once(child, 'close');
    state.pending.updater = child.pid;
    saveState(state);
    const [code] = await finished;
    delete state.pending.updater;
    saveState(state);
    if (code !== 0) {
      console.error(`更新未完成，不重打。下次 piup 只复核和恢复。${help}`);
      return code ?? 1;
    }
    after = snapshot();
  }
  const checks = reportCompatibility(compatibility, compatibilitySnapshot(after.version));
  const result = report(state.pending, after, { verified:state.verified, update:() => saveState(state) });
  if (!result.unresolved) delete state.pending;
  saveState(state);
  return result.status || checks;
}

if (process.argv.length > 2) {
  console.error('直接运行 piup 即可更新用户级 Pi 和插件，不接受参数。');
  process.exitCode = 1;
} else {
  let release;
  try {
    release = acquire();
    process.exitCode = await main();
  } catch (error) {
    const reason = error.code || error instanceof SyntaxError || !error.message ? '请检查 .junlin-piup.json、安装目录和更新锁' : error.message;
    console.error(`已停止：${reason}。${help}`);
    process.exitCode = 2;
  } finally { release?.(); }
}
