import { closeSync, lstatSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';

const pkg = '@tintinweb/pi-subagents';
const agent = {
  key: 'toolDescriptionMode', target: 'compact', fallback: 'full',
  modes: ['full', 'compact', 'custom'], backup: '.agent-compact.rollback.json',
};

function regularFile(path) {
  for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error(`拒绝目录链接：${dir}`);
  }
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error(`拒绝链接或特殊文件：${path}`);
  return stat;
}

function object(text, path) {
  let data;
  try { data = JSON.parse(text); } catch { throw Error(`无效 JSON：${path}`); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(`需要 JSON 对象：${path}`);
  return data;
}

function settings(path, { key, modes }) {
  const before = regularFile(path) ? readFileSync(path, 'utf8') : null;
  const current = before === null ? {} : object(before, path);
  if (Object.hasOwn(current, key) && !modes.includes(current[key])) throw Error(`未知 ${key}：${path}`);
  return { before, current };
}

function checkPlugin(root) {
  const dir = join(root, 'npm/node_modules', pkg);
  const manifest = join(dir, 'package.json');
  if (!regularFile(manifest)) throw Error(`未找到 ${pkg}，请先检查插件安装`);
  const { name, version } = object(readFileSync(manifest, 'utf8'), manifest);
  console.log(pkg, version);
  if (name !== pkg || version !== '0.27.0') throw Error('插件兼容性未知，请先复核版本');
  if (!regularFile(join(dir, 'src/index.ts'))) throw Error('插件入口缺失，请检查安装');
}

const serialize = data => JSON.stringify(data, null, 2) + '\n';

export function syncSubagents(root, options) {
  root = resolve(root.replace(/^~(?=\/|$)/, () => homedir()));
  checkPlugin(root);
  const path = join(root, 'subagents.json');
  const project = join(process.cwd(), '.pi/subagents.json');
  if (path === project) throw Error('用户配置根指向项目，拒绝写入');
  const { before, current } = settings(path, agent);
  const override = settings(project, agent).current[agent.key];
  if (override) console.log('项目覆盖，实际生效：', override, project);
  syncField({ path, before, current }, agent, options);
}

function syncField({ path, before, current }, field, { write, confirm, rollback, apply }) {
  const { key, target, fallback, modes } = field;
  const backup = join(dirname(path), field.backup);
  const saved = regularFile(backup);
  if (rollback) {
    if (!saved) throw Error('没有本机回退记录');
    if (current[key] !== target) throw Error(`${key} 已修改，停止回退，请人工核对`);
    const { previous, created } = object(readFileSync(backup, 'utf8'), backup);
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
