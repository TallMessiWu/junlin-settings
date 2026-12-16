import { report, snapshot } from './scripts/patches.mjs';
import { compatibilitySnapshot, reportCompatibility } from './scripts/compatibility.mjs';
import { checkGit, readState } from './scripts/update-state.mjs';

try {
  const { pending, verified } = readState();
  const current = snapshot();
  const compatibility = compatibilitySnapshot(current.version);
  const checks = reportCompatibility(compatibility, compatibility);
  if (pending) console.log('上次更新未完成。piup 将先复核和恢复。');
  const result = report(pending ?? current, current, { verified });
  process.exitCode = pending ? 2 : result.status || checks;
  try { checkGit(); }
  catch (error) {
    console.error(error.code ? '无法核对用户级 Git 工作树' : error.message);
    process.exitCode = 2;
  }
} catch {
  console.error('无法完成只读审计，请检查 Pi 版本、安装目录和 .junlin-piup.json。');
  process.exitCode = 2;
}
