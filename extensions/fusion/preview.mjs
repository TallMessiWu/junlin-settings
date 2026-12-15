import { pinnedVersion } from './pin.mjs';

if (pinnedVersion(process.argv[2])) {
  console.log('Fusion candidate: pi-background-tasks 2.6.10; replace only dist/extensions/background-tasks.js.');
  console.log('Pi 1.10.0, exclusive ownership, filters, provider and prefix still require verification.');
} else {
  console.log('Missing or unverified build: retain native entry. Pass the installed package directory.');
  process.exitCode = 1;
}
