import { join } from 'node:path';
import { getAgentDir, VERSION, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { installFusion } from './index.mjs';
import { pinnedVersion } from './pin.mjs';

// Load through Pi's extension loader so the package retains host-provided imports.
// Never resolve a possibly unrelated dependency from the working directory.
export default async function fusion(pi: ExtensionAPI) {
  const root = join(getAgentDir(), 'npm', 'node_modules', 'pi-background-tasks');
  const version = pinnedVersion(root);
  const { default: factory } = await import(join(root, 'dist/extensions/background-tasks.js'));
  await installFusion(pi, factory, { version, piVersion: VERSION });
}
