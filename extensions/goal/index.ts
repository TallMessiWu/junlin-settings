import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAgentDir, VERSION, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { installGoal } from './profile.mjs';

// Load through Pi's extension importer so goal.ts gets the host's package aliases.
export default async function goal(pi: ExtensionAPI) {
  const root = join(getAgentDir(), 'npm', 'node_modules', 'pi-goal-x');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const factory = (await import(join(root, 'extensions', 'goal.ts'))).default;
  if (pkg.name !== 'pi-goal-x' || pkg.version !== '0.36.4' || VERSION !== '1.10.0' ||
      process.env.PI_SUBAGENT_CHILD === '1' || Number(process.env.PI_SUBAGENT_DEPTH) > 0) {
    pi.on('session_start', (_, ctx) => ctx.ui.notify('Goal 原生模式：版本未验证或委派会话', 'warning'));
    return factory(pi);
  }
  await installGoal(pi, factory, fileURLToPath(import.meta.url));
}
