import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { pinnedVersion } from './extensions/fusion/pin.mjs';

import inventory from './inventory.json' with { type:'json' };

const background = 'dist/extensions/background-tasks.js';
const attribution = 'dist/extensions/anthropic-attribution.js';
const specs = {
  fusion: {
    name: 'pi-background-tasks', dir: 'fusion', entry: 'entry.ts',
    extensions: [background, attribution],
    required: ['dist/src/extension.js', 'dist/src/fusion-extension.js', 'dist/src/delegate-extension.js'],
  },
  goal: {
    name: 'pi-goal-x', dir: 'junlin-goal', entry: 'index.ts',
    extensions: ['extensions/goal.ts'], required: ['dist/shell.js'],
  },
};
for (const spec of Object.values(specs)) spec.version = inventory.packages['npm:' + spec.name];
const repo = join(import.meta.dirname, 'extensions');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const serialize = value => JSON.stringify(value, null, 2) + '\n';
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
function check(ok, message) { if (!ok) throw Error(message); }

function stat(path, directory = false) {
  for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
    const parent = lstatSync(dir, { throwIfNoEntry: false });
    check(!parent || parent.isDirectory(), `拒绝链接或异常目录：${dir}`);
  }
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info) check(directory ? info.isDirectory() : info.isFile() && info.nlink === 1, `拒绝链接或异常类型：${path}`);
  return info;
}
function read(path) {
  check(stat(path), `缺少文件：${path}`);
  const bytes = readFileSync(path), text = bytes.toString('utf8');
  check(bytes.equals(Buffer.from(text)), `无效 UTF-8：${path}`);
  return text;
}
function parse(text, path) {
  try { return JSON.parse(text); } catch { throw Error(`无效 JSON：${path}`); }
}
function tree(dir) {
  return Object.fromEntries(readdirSync(dir).sort().map(name => [name, read(join(dir, name))]));
}
const hashes = files => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, hash(text)]));

function checkHost(root, spec, rollback) {
  const version = execFileSync('pi', ['--version'], {
    encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, PI_CODING_AGENT_DIR: root },
  }).trim();
  const compatible = (actual, expected) => rollback ? typeof actual === 'string' && /^\d+\.\d+\.\d+$/.test(actual) : actual === expected;
  check(compatible(version, inventory.pi), `仅支持 Pi ${inventory.pi}`);
  const dir = join(root, 'npm/node_modules', spec.name), path = join(dir, 'package.json');
  const pkg = parse(read(path), path), entries = pkg?.pi?.extensions;
  check(pkg?.name === spec.name && compatible(pkg.version, spec.version), `需要 ${spec.name}@${spec.version}`);
  check(Array.isArray(entries) && entries.every(x => typeof x === 'string') &&
    equal(entries.map(x => x.replace(/^\.\//, '')).sort(), [...spec.extensions].sort()), '未知 pi.extensions');
  for (const file of [...spec.extensions, ...spec.required]) check(stat(join(dir, file)), `缺少 ${file}`);
  if (!rollback && spec === specs.fusion) check(pinnedVersion(dir) === spec.version, 'Fusion 发行文件指纹不符');
}

function checkScope(root, settings, spec) {
  const project = join(process.cwd(), '.pi');
  check(root !== project, '用户配置根指向项目');
  const path = join(project, 'settings.json');
  if (stat(path)) {
    const local = parse(read(path), path);
    check(object(local) && (local.packages === undefined || equal(local.packages, [])) &&
      !['extensions', 'defaultTools', 'codemode'].some(k => Object.hasOwn(local, k)), '项目覆盖，停止同步');
  }
  check(!stat(join(project, 'npm/node_modules', spec.name), true), '存在项目安装副本');
  for (const base of [root, project]) {
    const dir = join(base, 'extensions');
    if (stat(dir, true)) {
      const names = [spec.name, spec.dir, spec === specs.goal ? 'goal' : 'background-tasks'];
      check(!readdirSync(dir).some(x => names.includes(x.toLowerCase().split('.')[0])), '存在同名自动加载扩展');
    }
  }
  check(object(settings) && Array.isArray(settings.packages), '需要用户 packages');
  const { defaultTools, extensions, codemode } = settings;
  check(defaultTools === undefined || (Array.isArray(defaultTools) && defaultTools.length &&
    defaultTools.every(x => typeof x === 'string' && /^\+[\w-]+$/.test(x))), '无法确认 defaultTools 授权');
  check(codemode === undefined || (object(codemode) && (codemode.mode === undefined || codemode.mode === 'both')), '无法确认 codemode 权限');
  check(extensions === undefined || equal(extensions, []), '无法确认 extensions 过滤或加载顺序');
}

function sourceOf(item) {
  const source = typeof item === 'string' ? item : item?.source;
  check(typeof source === 'string' && source.trim() && source === source.trim(), '未知 packages 条目');
  return source;
}
function packageObject(item, spec) {
  const source = sourceOf(item);
  check([`npm:${spec.name}`, `npm:${spec.name}@${spec.version}`].includes(source), '来源或版本限定不受支持');
  const pkg = typeof item === 'string' ? { source } : item;
  check(!['enabled', 'disabled', 'tools', 'defaultTools', 'permissions'].some(k => Object.hasOwn(pkg, k)), '未知包权限');
  return pkg;
}
function filtered(item, spec) {
  const pkg = packageObject(item, spec);
  const allowed = pkg.extensions === undefined ? spec.extensions : pkg.extensions;
  check(Array.isArray(allowed) && allowed.includes(spec.extensions[0]) && new Set(allowed).size === allowed.length &&
    allowed.every(x => spec.extensions.includes(x)), '原生入口未授权或过滤未知');
  return { ...pkg, extensions: allowed.filter(x => x !== spec.extensions[0]) };
}

function locate(packages, spec, wrapper) {
  const sources = packages.map(sourceOf);
  const matches = sources.flatMap((s, i) => s.includes(spec.name) ? [i] : []);
  check(matches.length === 1, `需要唯一用户来源 ${spec.name}`);
  const index = matches[0];
  const paired = packages[index + 1] === wrapper;
  for (const [i, source] of sources.entries()) {
    if (source.includes('pi-codex-compaction')) check(i > index, '入口必须位于 compaction 之前');
    const path = resolve('/', source).toLowerCase();
    if (path.includes(`/${spec.dir}/`) || path.endsWith('/' + spec.dir) || path.includes(spec.extensions[0]) ||
        (spec === specs.goal && path.endsWith('/goal/index.ts'))) {
      check(paired && i === index + 1, '包装入口重复、非标准或位置冲突');
    }
  }
  return { index, paired };
}

function record(root, key, original, files, guard) {
  const data = { schema: 1, root: hash(root), key, original, files: hashes(files), guard: hash(guard) };
  return { ...data, checksum: hash(JSON.stringify(data)) };
}

// No file names from the rollback record are ever used as paths.
function plan(agentRoot, key, { rollback, adoptFrom } = {}) {
  check(Object.hasOwn(specs, key), '未知模块');
  const spec = specs[key], root = resolve(agentRoot), opt = join(root, 'opt');
  const dir = join(opt, spec.dir), wrapper = `./opt/${spec.dir}/${spec.entry}`;
  const settingsPath = join(root, 'settings.json'), backup = join(root, `.${key}-loadout.rollback.json`);
  const before = read(settingsPath), settings = parse(before, settingsPath);
  checkScope(root, settings, spec);
  checkHost(root, spec, rollback);
  const { packages } = settings, { index, paired } = locate(packages, spec, wrapper);
  const current = packages[index];
  const info = stat(backup);
  check(!info || !(info.mode & 0o077), '回退记录权限不安全');
  const saved = info ? read(backup) : null;
  const hasOpt = stat(opt, true), hasDir = stat(dir, true);
  check(paired === Boolean(hasDir) && (paired || !info), '目录、入口或回退记录冲突');
  const guardPath = join(opt, 'compaction.mjs');
  const guard = stat(guardPath) ? read(guardPath) : null;
  check(!paired || guard !== null, '共享文件缺失');
  const files = paired ? tree(dir) : {};
  const wanted = tree(join(repo, key)), shared = read(join(repo, 'compaction.mjs'));
  check(Object.hasOwn(wanted, spec.entry), '仓库入口缺失');
  const exact = equal(files, wanted) && guard === shared;
  const { original, state } = identify({ root, key, current, paired, saved, files, guard, exact, backup, rollback, adoptFrom });
  if (!rollback && guard !== shared) checkGuard(root, key, packages, guard, info);

  const changes = [];
  function change(path, from, to) { if (from !== to) changes.push({ path, from, to }); }
  const applied = paired ? current : filtered(original, spec);
  if (state === 'install') {
    if (!hasOpt) change(opt, null, true);
    change(dir, null, true);
    packages.splice(index, 1, applied, wrapper);
  }
  if (rollback) packages.splice(index, 2, original);
  if (state === 'install' || state === 'update' || rollback) {
    if (!rollback) change(guardPath, guard, shared);
    const next = rollback ? {} : wanted;
    for (const name of new Set([...Object.keys(files), ...Object.keys(next)])) {
      change(join(dir, name), Object.hasOwn(files, name) ? files[name] : null, Object.hasOwn(next, name) ? next[name] : null);
    }
    if (rollback) change(dir, true, null);
  }
  if (!['current', 'manual'].includes(state)) {
    change(backup, saved, rollback ? null : serialize(record(root, key, original, wanted, shared)));
    if (state === 'install' || rollback) change(settingsPath, before, serialize(settings));
  }
  const summary = { state, version: spec.version, source: sourceOf(current), extensions: applied.extensions, wrapper };
  return { summary, changes };
}

function identify({ root, key, current, paired, saved, files, guard, exact, backup, rollback, adoptFrom }) {
  const spec = specs[key];
  let original = current, state = 'install';
  if (saved !== null) {
    const data = parse(saved, backup);
    original = data?.original;
    check(equal(data, record(root, key, original, files, guard)), '回退记录或已部署文件发生变化');
    check(equal(filtered(original, spec), current), '包条目已修改，请人工合并');
    state = exact ? 'current' : 'update';
  } else if (paired) {
    check(exact, '手工部署与仓库不一致，不自动覆盖');
    // Check that this is a possible output, never treat this as rollback evidence.
    check(object(current) && (equal(current.extensions, []) ||
      (key === 'fusion' && equal(current.extensions, [attribution]))), '手工过滤未知');
    packageObject(current, spec);
    state = 'manual';
  }
  if (adoptFrom) {
    check(state === 'manual' && !rollback, '只能接管完全匹配的手工部署');
    const path = resolve(adoptFrom);
    original = parse(read(path), path);
    check(equal(filtered(original, spec), current), '提供的原条目与现状不匹配');
    state = 'adopt';
  }
  if (rollback) {
    check(saved !== null, '无回退记录，不推断原条目');
    state = 'rollback';
  }
  return { original, state };
}

function checkGuard(root, key, packages, guard, managed) {
  check(guard === null || managed, '共享文件冲突');
  const other = key === 'fusion' ? 'goal' : 'fusion';
  const sibling = specs[other].dir;
  check(!stat(join(root, 'opt', sibling), true) && !stat(join(root, `.${other}-loadout.rollback.json`)) &&
    !packages.some(x => sourceOf(x).includes(`opt/${sibling}`)), '共享文件仍被另一模块使用，请先回退另一模块');
}

// true represents an empty directory, null absence, strings exact file contents.
function replace(path, from, to, mode) {
  if (to === true) return mkdirSync(path, { mode: mode ?? 0o700 });
  if (from === true) return rmdirSync(path);
  const current = () => stat(path) ? read(path) : null;
  if (to === null) {
    check(current() === from, `文件已变化：${path}`);
    return unlinkSync(path);
  }
  const tmp = path + '.' + randomUUID();
  try {
    writeFileSync(tmp, to, { flag: 'wx', mode: mode ?? 0o600 });
    check(current() === from, `文件已变化：${path}`);
    renameSync(tmp, path);
  } finally {
    if (stat(tmp)) unlinkSync(tmp);
  }
}
function commit(changes) {
  const undo = [];
  try {
    for (const { path, from, to } of changes) {
      const mode = stat(path, from === true || to === true)?.mode;
      replace(path, from, to, mode);
      undo.push(() => replace(path, to, from, mode));
    }
  } catch (error) {
    const failures = [];
    for (const revert of undo.reverse()) {
      try { revert(); } catch (e) { failures.push(e.message); }
    }
    if (failures.length) throw Error(`${error.message}；撤销失败，请人工检查：${failures.join('；')}`);
    throw error;
  }
}

export function inspectLoadout(agentRoot, key) {
  return plan(agentRoot, key).summary;
}
export function syncLoadout(agentRoot, key, options) {
  const { summary: { state, version, source, extensions, wrapper }, changes } = plan(agentRoot, key, options);
  console.log(key, version, state, source, 'extensions:', JSON.stringify(extensions), options.rollback ? '-' : '+', wrapper);
  if (state === 'manual') {
    const message = '无回退记录，需 --apply ' + key + ' --adopt-from FILE（单个原包条目 JSON）';
    if (options.write) throw Error(message);
    console.log(message);
  }
  if (options.write && changes.length) {
    commit(changes);
    console.log('已完成，请重启 Pi 并检查加载顺序与权限');
  }
}
