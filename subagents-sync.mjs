import { closeSync, lstatSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';

import inventory from './inventory.json' with { type:'json' };

const pkg = '@tintinweb/pi-subagents';
const agent = {
  key: 'toolDescriptionMode', target: 'compact', fallback: 'full',
  modes: ['full', 'compact', 'custom'], backup: '.agent-compact.rollback.json',
};

const workflow = {
  key: 'workflowToolExposure', target: 'skill', fallback: 'inline',
  modes: ['inline', 'skill', 'deferred'], backup: '.workflow-skill.rollback.json',
};

function regularFile(path) {
  for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error(`拒绝目录链接：${dir}`);
  }
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error(`拒绝链接或特殊文件：${path}`);
  return stat;
}

export function parseConfig(text, path) {
  let data;
  try { data = JSON.parse(text); } catch { throw Error(`无效 JSON：${path}`); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(`需要 JSON 对象：${path}`);
  return data;
}

function settings(path, { key, modes }) {
  const before = regularFile(path) ? readFileSync(path, 'utf8') : null;
  const current = before === null ? {} : parseConfig(before, path);
  if (Object.hasOwn(current, key) && !modes.includes(current[key])) throw Error(`未知 ${key}：${path}`);
  return { before, current };
}

function checkPlugin(root, rollback) {
  const dir = join(root, 'npm/node_modules', pkg);
  const manifest = join(dir, 'package.json');
  if (!regularFile(manifest)) throw Error(`未找到 ${pkg}，请先检查插件安装`);
  const { name, version } = parseConfig(readFileSync(manifest, 'utf8'), manifest);
  const valid = typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version);
  console.log(pkg, valid ? version : '未知版本');
  if (name !== pkg || !valid || (!rollback && version !== inventory.packages['npm:' + pkg])) {
    throw Error('插件兼容性未知，请先复核版本');
  }
  if (!regularFile(join(dir, 'src/index.ts'))) throw Error('插件入口缺失，请检查安装');
  return dir;
}

function checkRead(root) {
  let enabled = true; // Pi 默认包含 read；纯 +/- 列表调整上一层，普通列表替换。
  let userEnabled = true;
  for (const dir of [root, join(process.cwd(), '.pi')]) {
    const path = join(dir, 'settings.json');
    if (!regularFile(path)) continue;
    const { defaultTools: tools, codemode } = parseConfig(readFileSync(path, 'utf8'), path);
    if (codemode?.mode === 'only') throw Error(`无法确认直接 read 能力：${path}`);
    if (tools === undefined) continue;
    if (dir !== root) console.log('项目 defaultTools：', path);
    const modifier = name => /^[+-]/.test(name);
    if (!Array.isArray(tools) || tools.some(x => typeof x !== 'string' || !x.trim()) ||
        (tools.some(modifier) && !tools.every(x => /^[+-][^*]+$/.test(x)))) {
      throw Error(`无法识别 defaultTools：${path}`);
    }
    if (!tools.length || !tools.some(modifier)) enabled = tools.includes('read');
    else for (const name of tools) {
      if (name === '+read') enabled = true;
      if (name === '-read') enabled = false;
    }
    if (dir === root) userEnabled = enabled;
  }
  if (!enabled) throw Error('defaultTools 未启用 read，请保留原模式');
  console.log('按当前项目 defaultTools 判断 read 可用');
  if (!userEnabled) throw Error('用户默认未启用 read，不能仅凭项目授权修改全局配置');
}

const serialize = data => JSON.stringify(data, null, 2) + '\n';

export function syncSubagents(root, options) {
  root = resolve(root.replace(/^~(?=\/|$)/, () => homedir()));
  const dir = checkPlugin(root, options.rollback);
  const field = options.name === 'workflow' ? workflow : agent;
  const path = join(root, 'subagents.json');
  const project = join(process.cwd(), '.pi/subagents.json');
  if (path === project) throw Error('用户配置根指向项目，拒绝写入');
  const { before, current } = settings(path, field);
  const local = settings(project, field).current;
  const override = local[field.key];
  if (override) console.log('项目覆盖，实际生效：', override, project);
  if (field === workflow && !options.rollback) {
    const skill = join(dir, 'skills/workflow-authoring/SKILL.md');
    const text = regularFile(skill) && readFileSync(skill, 'utf8');
    const parts = text && /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
    if (!parts || !/^name: workflow-authoring\r?$/m.test(parts[1]) || !parts[2].trim()) {
      throw Error(`配套 Skill 缺失、无效或为空：${skill}`);
    }
    console.log('配套 Skill 可读：', skill);
    checkRead(root);
    if (override) throw Error('存在项目覆盖，不修改用户默认值；请在无覆盖目录复核');
    for (const [data, source] of [[current, path], [local, project]]) {
      if (data.workflowsEnabled !== undefined && data.workflowsEnabled !== true) {
        throw Error(`workflowsEnabled 已禁用或无效：${source}`);
      }
    }
    if (current[field.key] === 'deferred') throw Error('保留自定义 deferred 策略，请先人工复核');
  }
  syncField({ path, before, current }, field, options);
}

function syncField({ path, before, current }, field, { write, confirm, rollback, apply }) {
  const { key, target, fallback, modes } = field;
  const backup = join(dirname(path), field.backup);
  const saved = regularFile(backup);
  if (rollback) {
    if (!saved) throw Error('没有本机回退记录');
    if (current[key] !== target) throw Error(`${key} 已修改，停止回退，请人工核对`);
    const { previous, created } = parseConfig(readFileSync(backup, 'utf8'), backup);
    const valid = previous === null || (!created && previous !== target && modes.includes(previous));
    if (!valid || typeof created !== 'boolean') {
      throw Error('回退记录无效');
    }
    if (previous === null) delete current[key];
    else current[key] = previous;
    const after = created && !Object.keys(current).length ? null : serialize(current);
    apply({ path, before, after });
    rmSync(backup);
    return console.log('已回退', path, key);
  }
  if (current[key] === target) return console.log(path, key, target, '已一致');
  console.log(path, key, current[key] ?? `默认 ${fallback}`, '→', target);
  if (saved) throw Error('已有回退记录且字段已修改，请人工核对');
  if (Object.hasOwn(current, key) && current[key] !== fallback && !confirm) {
    const message = '自定义描述冲突，确认后使用 --apply agent --confirm';
    if (write) throw Error(message);
    console.log(message);
  }
  if (!write) return;
  const after = serialize({ ...current, [key]: target });
  const fd = openSync(backup, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, serialize({ previous: current[key] ?? null, created: before === null }));
    } finally {
      closeSync(fd);
    }
    apply({ path, before, after });
  } catch (error) {
    rmSync(backup, { force: true });
    throw error;
  }
  console.log('已更新', path);
}
