import { randomUUID } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import inventory from './inventory.json' with { type:'json' };

const home = homedir();
const expand = s => s === '~' || s.startsWith('~/') ? join(home, s.slice(1)) : s;
export const agent = resolve(expand(process.env.PI_CODING_AGENT_DIR || join(home, '.pi/agent')));
const legacy = join(home, '.config');
const custom = expand(process.env.XDG_CONFIG_HOME?.trim() || '');
const xdg = isAbsolute(custom) ? custom : legacy;
const names = { todo: 'rpiv-todo', ask: 'rpiv-ask-user-question' };

const guidance = {
  todo: { promptGuidelines: [
    'Use todo for complex 3+ steps, task lists or new requirements; skip trivial tasks/chat.',
    'Before work update id to status in_progress with activeForm (present continuous); only one in_progress. Mark completed immediately, never in batches.',
    'On failure, partial work or unresolved errors keep in_progress and create a blocker task.',
    'Batch independent items via create tasks[] without top-level subject. For dependencies create prerequisites first, then dependents with blockedBy; update via addBlockedBy/removeBlockedBy deltas. No cycles.',
  ] },
  ask: {
    description: 'Ask the user directly for structured decisions when requirements are ambiguous.',
    promptGuidelines: [
      'Group blocking decisions in one ask_user_question call: 1-4 questions, 2-4 options each with a 1-5 word label and trade-off description. Put any recommendation first with suffix (Recommended).',
      'Use multiSelect:true for multiple answers. Use options[].preview markdown to compare artifacts in single-select only.',
      'Custom input is automatic; never add Other or Type something. Esc cancels.',
    ],
  },
};

// Check every component before reading, including dangling links.
function inspect(path, directory = false) {
  if (dirname(path) !== path && !inspect(dirname(path), true)) return;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)) {
    throw Error('不安全链接或文件类型，请人工检查');
  }
  return stat;
}

export { names, guidance, xdg, legacy, inspect, validate };

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && x.length > 0;
export function parseConfig(raw, path) {
  let data;
  try { data = JSON.parse(raw); } catch { throw Error(`无效 JSON：${path}`); }
  if (!object(data)) throw Error(`需要 JSON 对象：${path}`);
  return data;
}

function validate(g) {
  if (!object(g) || ['description', 'promptSnippet'].some(k => k in g && !text(g[k])) ||
      ('promptGuidelines' in g && !(Array.isArray(g.promptGuidelines) && g.promptGuidelines.length && g.promptGuidelines.every(text)))) {
    throw Error('guidance 配置无效');
  }
}

export function replaceConfig(path, original, next) {
  const mode = (inspect(path)?.mode ?? 0o600) & 0o777;
  const tmp = path + '.' + randomUUID();
  try {
    if (next !== null) writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode });
    const latest = inspect(path) ? readFileSync(path, 'utf8') : null;
    if (latest !== original) throw Error('配置已变化，请重新检查');
    if (next !== null) renameSync(tmp, path);
    else rmSync(path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function syncRpiv(key, { apply, rollback, confirm = false }) {
  const name = names[key];
  const pkg = join(agent, 'npm/node_modules/@juicesharp', name, 'package.json');
  if (!inspect(pkg)) throw Error(`未安装 @juicesharp/${name}，请先检查 Pi 安装根`);
  const manifest = parseConfig(readFileSync(pkg, 'utf8'), pkg);
  const { version } = manifest;
  const expected = inventory.packages['npm:@juicesharp/' + name];
  const valid = text(version) && /^\d+\.\d+\.\d+$/.test(version);
  if (manifest.name !== '@juicesharp/' + name || !valid || (!rollback && version !== expected)) {
    throw Error(`${valid ? version : '未知版本'} 包或版本需复核，仅支持 ${expected}`);
  }
  if (!inspect(join(dirname(pkg), 'index.ts'))) throw Error('插件入口缺失，请检查安装');
  const path = join(xdg, name, 'config.json');
  const stat = inspect(path);
  if (!stat && xdg !== legacy && inspect(join(legacy, name, 'config.json'))) {
    throw Error('正在使用旧 ~/.config 配置，请先人工迁移，避免遮蔽');
  }
  const original = stat ? readFileSync(path, 'utf8') : null;
  const config = stat ? parseConfig(original, path) : {};
  const current = Object.hasOwn(config, 'guidance') ? config.guidance : {};
  validate(current);
  const wanted = guidance[key];
  const backup = join(dirname(path), '.rpiv-sync-rollback.json');
  const saved = inspect(backup);
  if (rollback) {
    if (!saved) throw Error('没有本机回退记录');
    const record = parseConfig(readFileSync(backup, 'utf8'), backup);
    const { before, after } = record;
    validate(before);
    validate(after);
    const fields = Object.keys(after);
    if (record.key !== key || typeof record.created !== 'boolean' || typeof record.addedGuidance !== 'boolean' ||
        (record.created && !record.addedGuidance) || (record.addedGuidance && Object.keys(before).length) ||
        !fields.length || Object.keys(before).some(k => !Object.hasOwn(after, k)) ||
        fields.some(k => !Object.hasOwn(wanted, k))) {
      throw Error('回退记录无效');
    }
    if (fields.some(k => !isDeepStrictEqual(current[k], after[k]))) throw Error('回退冲突：目标字段已修改');
    for (const k of fields) delete current[k];
    Object.assign(current, before);
    if (record.addedGuidance && !Object.keys(current).length) delete config.guidance;
    const remove = record.created && !Object.keys(config).length;
    replaceConfig(path, original, remove ? null : config);
    rmSync(backup);
    console.log(key, '已回退', path);
    return;
  }
  const changes = Object.keys(wanted).filter(k => !isDeepStrictEqual(current[k], wanted[k]));
  console.log(key, version, path, changes.map(k => `guidance.${k}`).join(', ') || '已一致');
  if (!changes.length) return;
  if (saved) throw Error('存在回退记录且配置冲突，请先复核');
  const conflicts = changes.filter(k => Object.hasOwn(current, k));
  if (conflicts.length) {
    console.log('自定义字段冲突：', conflicts.join(', '));
    if (apply && !confirm && process.env.CONFIRM_RPIV !== key) throw Error(`确认覆盖需 CONFIRM_RPIV=${key}`);
  }
  if (!apply) return;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const pick = (fields, source) => Object.fromEntries(fields.map(k => [k, source[k]]));
  const record = { key, created: !stat, addedGuidance: !config.guidance, before: pick(conflicts, current), after: pick(changes, wanted) };
  inspect(backup);
  const fd = openSync(backup, 'wx', 0o600);
  try {
    try { writeFileSync(fd, JSON.stringify(record)); } finally { closeSync(fd); }
    config.guidance = { ...current, ...wanted };
    replaceConfig(path, original, config);
  } catch (error) {
    rmSync(backup, { force: true });
    throw error;
  }
  console.log('已更新', path);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const apply = args[0] === '--apply';
  const rollback = args[0] === '--rollback';
  const selected = apply || rollback ? args.slice(1) : args;
  if (((apply || rollback) && selected.length !== 1) || selected.some(x => !Object.hasOwn(names, x))) {
    console.error('node rpiv-sync.mjs [--apply|--rollback] [todo|ask]');
    process.exit(2);
  }
  console.log(rollback ? '回退单个模块：' : apply ? '写入单个模块：' : '只读预览：', agent);
  for (const key of selected.length ? selected : Object.keys(names)) {
    try { syncRpiv(key, { apply, rollback }); } catch (error) {
      console.error(key, error.message);
      process.exitCode = 1;
    }
  }
}
