import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { agent, inspect, parseConfig, replaceConfig } from './scripts/config-fs.mjs';
import { syncPatch } from './scripts/patches.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const cc = join(agent, 'npm/node_modules/pi-cc-extensions');
const read = path => readFileSync(path, 'utf8');
const json = path => parseConfig(read(path), path);

const modules = {
  model: ['settings.json', { defaultProvider: 'openai-codex', defaultModel: 'gpt-6.3-astra' }],
  theme: ['settings.json', { theme: 'cc-light/cc-dark' }],
  codemode: ['settings.json', {}],
  style: ['pi-cc-extensions.json'],
  long: ['openai-long-context.json'],
  usage: ['pi-usage.json'],
  footer: null,
};

function plan(name) {
  const [file, defaults] = modules[name];
  const path = join(agent, file);
  const before = inspect(path) ? read(path) : null;
  const current = before === null ? {} : parseConfig(before, path);
  const wanted = defaults ?? json(join(root, 'config', file));
  if (name === 'codemode') {
    const tools = current.defaultTools ?? ['+codemode'];
    if (!Array.isArray(tools) || tools.some(x => typeof x !== 'string') ||
        tools.includes('-codemode') || current.codemode?.mode === 'only' ||
        current.extensions?.includes('-builtin:codemode')) throw Error('已有特殊工具策略，请人工确认');
    const relative = tools.length && tools.every(x => /^[+-]/.test(x));
    wanted.defaultTools = tools.some(x => ['codemode', '+codemode'].includes(x))
      ? tools : [...tools, relative ? '+codemode' : 'codemode'];
  }
  const changes = Object.keys(wanted).filter(k => !isDeepStrictEqual(current[k], wanted[k]));
  if (!changes.length) return;
  return { path, before, after: { ...current, ...wanted }, changes };
}

const args = process.argv.slice(2);
const write = args[0] === '--apply';
const selected = write ? args.slice(1) : args;
if ((write && selected.length !== 1) || selected.some(x => !Object.hasOwn(modules, x))) {
  console.error(`node sync.mjs [--apply] [${Object.keys(modules).join('|')}]`);
  process.exit(2);
}
console.log(write ? '写入单个模块：' : '只读预览：', agent);
for (const name of selected.length ? selected : Object.keys(modules)) {
  try {
    if (name === 'footer') {
      console.log(name, syncPatch(name, write));
      continue;
    }
    const change = plan(name);
    console.log(name, change ? change.changes.join(', ') : '已一致');
    if (!write || !change) continue;
    if (name === 'usage' && process.env.CONFIRM_SAME_WORKSPACE !== 'yes') {
      throw Error('需确认两个登录为同一账号和 workspace，见 README');
    }
    if (['style', 'theme'].includes(name) && !existsSync(join(cc, 'package.json'))) throw Error('未找到 CC Style');
    replaceConfig(change.path, change.before, change.after);
    console.log('已更新', change.path);
  } catch (error) {
    console.error(name, error.message);
    process.exitCode = 1;
  }
}
