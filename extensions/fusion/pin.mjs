import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Compatibility fingerprints, not an integrity check for untrusted packages.
const files = {
  'extensions/background-tasks.js': '09ddef6fb80828c0823e421312673a8a6bed903838335b295859c0e918ad8c12',
  'src/extension.js': '9a34e427832d60ae47e4af5f4de09672cf7c16c077725358bb3c257df1a7e838',
  'src/fusion-extension.js': 'c0b409fd3674dc0f0690445593c2c0d99eafa52c5e4f9e528125f10a3e1f5a5b',
  'src/delegate-extension.js': '6123acf69a0c5a1bedc05c9e05dbfc8e7beae59ecd245ecd456e589d2107973a',
};

export function pinnedVersion(root) {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    if (pkg.name !== 'pi-background-tasks' || pkg.version !== '2.6.10' ||
        !pkg.pi.extensions.includes('./dist/extensions/background-tasks.js')) return;
    for (const [file, hash] of Object.entries(files)) {
      const bytes = readFileSync(join(root, 'dist', file));
      if (createHash('sha256').update(bytes).digest('hex') !== hash) return;
    }
    return pkg.version;
  } catch {
    return undefined;
  }
}
