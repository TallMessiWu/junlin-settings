import { specs, syncPatch } from './scripts/patches.mjs';

const args = process.argv.slice(2);
const apply = args[0] === '--apply';
const keys = apply ? args.slice(1) : args;
const plugins = Object.keys(specs).filter(key => key !== 'footer');
if ((apply && !keys.length) || keys.some(key => !plugins.includes(key))) {
  console.error(`node plugins.mjs [--apply] [${plugins.join(' ')}]`);
  process.exit(2);
}

for (const key of keys.length ? keys : plugins) {
  try { console.log(key, specs[key].package, syncPatch(key, apply, !keys.length)); }
  catch (error) { console.error(key, error.message); process.exitCode = 1; }
}
