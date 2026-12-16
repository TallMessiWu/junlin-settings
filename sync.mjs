import { existsSync, readFileSync } from 'node:fs';
import { syncPatch } from './scripts/patches.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { agent, inspect, parseConfig, replaceConfig, syncRpiv } from './rpiv-sync.mjs';
import { syncSubagents } from './subagents-sync.mjs';
import { syncLoadout } from './loadout-sync.mjs';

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
  agent: null,
  workflow: null,
  todo: null,
  ask: null,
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

const loadouts = ['fusion', 'goal'];
const contextModules = ['agent', 'workflow', 'todo', 'ask', ...loadouts];
const argv = process.argv.slice(2);
const args = argv.length === 1 && argv[0] === '--context' ? contextModules : argv;
const rollback = args.length === 2 && args[0] === '--rollback' && contextModules.includes(args[1]);
const adoptFrom = args.length === 4 && args[0] === '--apply' && loadouts.includes(args[1]) && args[2] === '--adopt-from' && args[3];
const write = rollback || args[0] === '--apply';
const confirm = write && args.length === 3 && ['agent', 'todo', 'ask'].includes(args[1]) && args[2] === '--confirm';
const selected = confirm || adoptFrom ? [args[1]] : write ? args.slice(1) : args;
if ((write && selected.length !== 1) || selected.some(x => !Object.hasOwn(modules, x) && !loadouts.includes(x))) {
  console.error(`node sync.mjs [--apply] [${[...Object.keys(modules), ...loadouts].join('|')}]`);
  console.error(`node sync.mjs --context  # 只读预览 ${contextModules.join(' ')}`);
  console.error('node sync.mjs --apply fusion|goal [--adopt-from FILE] | --rollback fusion|goal');
  console.error('node sync.mjs --apply agent|todo|ask [--confirm] | --rollback agent|workflow|todo|ask');
  process.exit(2);
}
console.log(write ? '写入单个模块：' : '只读预览：', agent);
for (const name of selected.length ? selected : Object.keys(modules)) {
  try {
    if (name === 'footer') {
      console.log(name, syncPatch(name, write));
      continue;
    }
    if (loadouts.includes(name)) {
      syncLoadout(agent, name, { write, rollback, adoptFrom });
      continue;
    }
    if (name === 'todo' || name === 'ask') {
      syncRpiv(name, { apply: write && !rollback, rollback, confirm });
      continue;
    }
    if (name === 'agent' || name === 'workflow') {
      syncSubagents(agent, { name, write, confirm, rollback });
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
