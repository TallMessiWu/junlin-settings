import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { agent, syncRpiv } from './rpiv-sync.mjs';
import { syncSubagents } from './subagents-sync.mjs';
import { syncLoadout } from './loadout-sync.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const cc = join(agent, 'npm/node_modules/pi-cc-extensions');
const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const sha = text => createHash('sha256').update(text).digest('hex');
const footerSpec = json(join(root, 'patches/footer.json'));
const { patches, hashes } = footerSpec;

function footer() {
  const version = json(join(cc, 'package.json')).version;
  if (version !== footerSpec.version) throw Error(`CC ${version}：请先人工对照补丁，不自动降级`);
  const path = join(cc, footerSpec.file);
  const before = read(path);
  const stage = hashes.indexOf(sha(before));
  if (stage < 0) throw Error('footer.ts 有未知改动，保留原文件');
  const changes = patches.slice(stage);
  if (!changes.length) return;

  // 在临时目录重放，确保每一步都和已验证的版本一致
  const cwd = mkdtempSync(join(tmpdir(), 'junlin-cc-'));
  try {
    const file = join(cwd, 'footer.ts');
    writeFileSync(file, before);
    for (let i = stage; i < patches.length; i++) {
      execFileSync('git', ['apply', '--no-index', join(root, 'patches', patches[i] + '.patch')], { cwd });
      if (sha(read(file)) !== hashes[i + 1]) throw Error(`补丁结果不匹配：${patches[i]}`);
    }
    return { path, before, after: read(file), changes };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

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
  if (name === 'footer') return footer();
  const [file, defaults] = modules[name];
  const path = join(agent, file);
  const before = existsSync(path) ? read(path) : null;
  const current = before === null ? {} : JSON.parse(before);
  if (!current || Array.isArray(current) || typeof current !== 'object') throw Error('配置不是 JSON 对象');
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
  const after = JSON.stringify({ ...current, ...wanted }, null, 2) + '\n';
  return { path, before, after, changes };
}

function apply({ path, before, after }) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw Error('目标不是普通文件，请人工处理');
  const tmp = path + '.' + randomUUID();
  try {
    if (after !== null) writeFileSync(tmp, after, { flag: 'wx', mode: stat?.mode ?? 0o600 });
    if ((existsSync(path) ? read(path) : null) !== before) throw Error('配置已发生变化，请重新检查');
    if (after === null) rmSync(path);
    else renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

const args = process.argv.slice(2);
const loadouts = ['fusion', 'goal'];
const rollback = args.length === 2 && args[0] === '--rollback' && ['agent', 'workflow', 'todo', 'ask', ...loadouts].includes(args[1]);
const adoptFrom = args.length === 4 && args[0] === '--apply' && loadouts.includes(args[1]) && args[2] === '--adopt-from' && args[3];
const write = rollback || args[0] === '--apply';
const confirm = write && args.length === 3 && ['agent', 'todo', 'ask'].includes(args[1]) && args[2] === '--confirm';
const selected = confirm || adoptFrom ? [args[1]] : write ? args.slice(1) : args;
if ((write && selected.length !== 1) || selected.some(x => !Object.hasOwn(modules, x) && !loadouts.includes(x))) {
  console.error(`node sync.mjs [--apply] [${[...Object.keys(modules), ...loadouts].join('|')}]`);
  console.error('node sync.mjs --apply fusion|goal [--adopt-from FILE] | --rollback fusion|goal');
  console.error('node sync.mjs --apply agent|todo|ask [--confirm] | --rollback agent|workflow|todo|ask');
  process.exit(2);
}
console.log(write ? '写入单个模块：' : '只读预览：', agent);
for (const name of selected.length ? selected : Object.keys(modules)) {
  try {
    if (loadouts.includes(name)) {
      syncLoadout(agent, name, { write, rollback, adoptFrom });
      continue;
    }
    if (name === 'todo' || name === 'ask') {
      syncRpiv(name, { apply: write && !rollback, rollback, confirm });
      continue;
    }
    if (name === 'agent' || name === 'workflow') {
      syncSubagents(agent, { name, write, confirm, rollback, apply });
      continue;
    }
    const change = plan(name);
    console.log(name, change ? change.changes.join(', ') : '已一致');
    if (!write || !change) continue;
    if (name === 'usage' && process.env.CONFIRM_SAME_WORKSPACE !== 'yes') {
      throw Error('需确认两个登录为同一账号和 workspace，见 README');
    }
    if (['style', 'theme'].includes(name) && !existsSync(join(cc, 'package.json'))) throw Error('未找到 CC Style');
    apply(change);
    console.log('已更新', change.path);
  } catch (error) {
    console.error(name, error.message);
    process.exitCode = 1;
  }
}
