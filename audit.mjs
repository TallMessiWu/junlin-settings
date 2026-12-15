// Same checks as piup, without running an update or modifying installed files.
import { report, snapshot } from './scripts/patches.mjs';

const current = snapshot();
process.exitCode = report(current, current);
