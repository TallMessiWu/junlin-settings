// Same checks as piup, without running an update or modifying installed files.
import { report, snapshot } from './scripts/patches.mjs';
import { compatibilitySnapshot, reportCompatibility } from './scripts/compatibility.mjs';

const current = snapshot();
const compatibility = compatibilitySnapshot(current.version);
const checks = reportCompatibility(compatibility, compatibility);
process.exitCode = report(current, current) || checks;
