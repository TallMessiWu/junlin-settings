import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import inventory from '../inventory.json' with { type:'json' };
import { agent, inspect } from '../rpiv-sync.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const patchDir = join(root, 'patches');
export const specs = json(join(patchDir, 'manifest.json'));
for (const spec of Object.values(specs)) spec.version = inventory.packages['npm:' + spec.package];
const digest = text => text == null ? null : createHash('sha256').update(text).digest('hex');
const same = (a, b) => Object.keys(a).every(k => a[k] === b[k]);
const read = file => existsSync(file) ? readFileSync(file, 'utf8') : null;
const mapFiles = (files, fn) => Object.fromEntries(Object.keys(files).map(path => [path, fn(path)]));
function readPackage(key) {
  const spec = specs[key];
  const dir = join(agent, 'npm/node_modules', spec.package);
  if (!inspect(dir, true)) return null;
  for (const file of ['package.json', ...Object.keys(spec.files)]) inspect(join(dir, file));
  const pkg = json(join(dir, 'package.json'));
  if (pkg.name !== spec.package || !/^\d+\.\d+\.\d+([+-][\w.-]+)?$/.test(pkg.version)) throw Error('unexpected manifest');
  const files = mapFiles(spec.files, path => read(join(dir, path)));
  const hashes = mapFiles(files, path => digest(files[path]));
  const matches = i => Object.entries(spec.files).every(([path, pair]) => hashes[path] === pair[i]);
  const previous = pkg.version === spec.version && spec.previous?.some(row => same(hashes, row));
  const state = matches(0) ? 'original' : matches(1) ? 'patched' : previous ? 'previous' : 'changed';
  return { key, dir, version: pkg.version, files, state };
}

export function snapshot() {
  const version = execFileSync('pi', ['--version'], {encoding:'utf8', timeout:10000}).trim();
  if (!/^\d+\.\d+(?:\.\d+)?(?:[+-][\w.-]+)?$/.test(version)) throw Error('无法确认 Pi 版本');
  const packages = mapFiles(specs, key => {
    try { return readPackage(key); } catch { return { error: '安装包不可读、清单无效或路径不安全' }; }
  });
  return { version, packages };
}

// Each direction starts from a fresh copy. Never reverse a patch on the live install.
export function trial(key, files, reverse = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'piup-diff-'));
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name];
  try {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) continue;
      const file = join(cwd, path);
      mkdirSync(dirname(file), {recursive:true});
      writeFileSync(file, text);
    }
    const args = ['apply', '--no-index', '--whitespace=nowarn', ...(reverse ? ['--reverse'] : []), join(patchDir, key + '.patch')];
    const result = spawnSync('git', args, { cwd, env, timeout:5000 });
    if (result.error) throw result.error;
    if (result.status !== 0) return { conflict: key };
    return { files: mapFiles(files, path => read(join(cwd, path))) };
  } finally { rmSync(cwd, {recursive:true, force:true}); }
}

export function probes(key, files) {
  const script = join(root, 'scripts/probe.mjs');
  const data = key === 'footer' ? { 'footer.ts': files[Object.keys(specs.footer.files)[0]] } : files;
  const result = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${script}`, script], {
    input: JSON.stringify({key, files:data}), env:{}, encoding:'utf8', timeout:4500, maxBuffer:65536,
  });
  if (result.status !== 0) throw Error('行为探针无法运行，请检查 Node 版本及文件结构');
  const results = JSON.parse(result.stdout);
  const passed = Object.keys(results).filter(name => results[name]);
  const failed = Object.keys(results).filter(name => !results[name]);
  return {passed, failed, ok: passed.length > 0 && !failed.length};
}

// A cleanly applying diff alone is not proof that we are editing upstream files.
function cachedOriginal(pkg) {
  const cwd = mkdtempSync(join(tmpdir(), 'piup-original-'));
  try {
    const packageName = specs[pkg.key].package;
    const name = `${packageName}@${pkg.version}`;
    const opts = {cwd, encoding:'utf8', timeout:12000, stdio:['ignore','pipe','pipe']};
    const packed = JSON.parse(execFileSync('npm', ['pack', name, '--offline', '--ignore-scripts', '--json'], opts));
    const meta = Array.isArray(packed) ? packed[0] : packed[packageName];
    if (meta?.name !== packageName || meta.version !== pkg.version || !meta.integrity) return null;
    return mapFiles(pkg.files, path => meta.files.some(f => f.path === path)
      ? execFileSync('tar', ['-xOf', meta.filename, `package/${path}`], opts) : null);
  } catch { return null; }
  finally { rmSync(cwd, {recursive:true, force:true}); }
}

function install(pkg, candidate) {
  const { key, files, dir } = pkg;
  const current = readPackage(key);
  if (current?.version !== pkg.version || !same(files, current.files)) throw Error('检查期间安装发生变化');
  const written = [];
  try {
    // New helper files first; switch the plugin entry last.
    for (const path of Object.keys(files).reverse()) {
      if (files[path] === candidate[path]) continue;
      const file = join(dir, path);
      const tmp = file + '.' + randomUUID();
      try {
        writeFileSync(tmp, candidate[path], {flag:'wx', mode:lstatSync(file,{throwIfNoEntry:false})?.mode ?? 0o644});
        if (read(file) !== files[path]) throw Error('目标已变化');
        renameSync(tmp, file);
        written.push(path);
      } finally { rmSync(tmp, {force:true}); }
    }
    if (!same(candidate, readPackage(key).files)) throw Error('写入后校验失败');
  } catch (error) {
    for (const path of written.reverse()) {
      const file = join(dir, path);
      if (read(file) !== candidate[path]) continue;
      if (files[path] === null) rmSync(file); else writeFileSync(file, files[path]);
    }
    throw error;
  }
}

// A release note is a reason to stop, never proof of equivalence.
const signals = {
  name: /terminal title|early nam|before_agent_start|skill expan|终端标题|后台命名/i,
  todo: /scroll.{0,65}(overlay|todo|hid)|(?:overlay|todo).{0,65}scroll/i,
  compact: /standalone compaction|one.shot compaction|server-compaction (now|next)/i,
  footer: /token rate|TTFT|live.{0,20}(avg|average)|cache hit|context pric|footer.{0,40}(color|colour)|速率|命中率|阶梯计价|状态栏.{0,16}配色/i,
};
function releaseOverlap(pkg, previous) {
  const file = join(pkg.dir, 'CHANGELOG.md');
  const stat = lstatSync(file, {throwIfNoEntry:false});
  if (!stat?.isFile() || stat.size > 2000000) return false;
  const sections = read(file).split(/^##\s+/m);
  const version = section => section.match(/^\[?v?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/)?.[1];
  const start = sections.findIndex(s => version(s) === pkg.version);
  if (start < 0) return false;
  const stop = sections.findIndex(s => version(s) === previous);
  return sections.slice(start, stop > start ? stop : start + 1).some(s => signals[pkg.key].test(s));
}

const review = reason => ({ review:true, reason });
const intact = reason => ({ reason });

function proof(pkg, files = pkg.files) {
  const patch = readFileSync(join(patchDir, pkg.key + '.patch'));
  return digest(JSON.stringify([specs[pkg.key].package, pkg.version, digest(patch), files]));
}

function known(pkg, verified) {
  return (pkg.state === 'patched' && pkg.version === specs[pkg.key].version) ||
    (verified && verified === proof(pkg));
}

function identify(pkg, verified) {
  if (pkg.state === 'original') return 'original';
  if (known(pkg, verified)) return 'patched';
  const clean = cachedOriginal(pkg);
  if (!clean) return 'unknown';
  if (same(pkg.files, clean)) return 'original';
  const reverse = trial(pkg.key, pkg.files, true);
  return reverse.files && same(reverse.files, clean) ? 'patched' : 'unknown';
}

export function prepare(current, verified) {
  const packages = {};
  for (const [key, pkg] of Object.entries(current.packages)) {
    if (!pkg) continue;
    const name = specs[key].package;
    if (pkg.error) throw Error(`${name}：${pkg.error}`);
    if (pkg.state === 'previous') throw Error(`${name}：先升级已识别的旧补丁`);
    const state = identify(pkg, verified[key]);
    if (state === 'unknown') throw Error(`${name}@${pkg.version}：无法排除本地修改，请核对原版和 patches/${key}.patch`);
    if (state === 'patched' && !probes(key, pkg.files).ok) throw Error(`${name}：现有补丁未通过行为验证`);
    packages[key] = { package:name, version:pkg.version, state };
  }
  return { version:current.version, packages };
}

function plan(pkg, previousVersion, verified) {
  const { key, files, state, version } = pkg;
  const behavior = probes(key, files);
  const passed = behavior.passed.join(', ');
  const missing = behavior.failed.join(', ');
  if (version !== previousVersion && releaseOverlap(pkg, previousVersion)) {
    return review(`新版 CHANGELOG 提到相关功能，可能已原生替代。通过：${passed || '无'}；待确认：${missing || '无'}`);
  }
  const origin = identify(pkg, verified);
  if (origin === 'patched') {
    return behavior.ok ? intact(`补丁来源一致，行为通过：${passed}`) : review(`补丁仍在但测试未通过：${missing}`);
  }
  if (behavior.ok) {
    return origin === 'original' ? review(`上游原版已通过：${passed}，可能可以退役，不重复写入`)
      : review(`现有行为已通过：${passed}，无法确认来源，不重复写入`);
  }
  if (behavior.passed.length) return review(`部分行为已存在：${passed}；待确认：${missing}。不叠加整包补丁`);
  if (origin !== 'original') return review('未知改动或无干净的 npm 缓存原版');
  if (key === 'compact' && state !== 'original') return review('压缩协议源码有变动，需人工确认');
  const { files: candidate } = trial(key, files);
  if (!candidate) return review(`补丁冲突：${key}`);
  const check = probes(key, candidate);
  if (!check.ok) return review(`试打后行为未通过：${check.failed.join(', ')}`);
  const undo = trial(key, candidate, true);
  if (!undo.files || !same(undo.files, files)) return review('补丁无法无损回退');
  if (state === 'original' && !Object.entries(specs[key].files).every(([p,pair]) => digest(candidate[p]) === pair[1])) {
    return review('基准补丁目标哈希异常');
  }
  return { candidate, reason: `正反向和试打测试通过：${check.passed.join(', ')}` };
}

export function syncPatch(key, apply, optional = false) {
  const pkg = readPackage(key);
  if (!pkg) {
    if (optional) return '未安装，跳过';
    throw Error('没有安装 npm 原版');
  }
  const spec = specs[key];
  if (pkg.version !== spec.version) throw Error(`${spec.package}@${pkg.version} 需审查新版差异`);
  if (pkg.state === 'changed') throw Error('有未知或不完整改动，不覆盖');
  let base = pkg;
  if (pkg.state === 'previous') {
    const files = cachedOriginal(pkg);
    if (!files || !Object.entries(spec.files).every(([p, pair]) => digest(files[p]) === pair[0])) {
      throw Error('旧补丁升级需要与基准一致的 npm 离线缓存原版');
    }
    base = { ...pkg, files, state: 'original' };
  }
  const result = plan(base, pkg.version);
  if (result.review) throw Error(result.reason);
  if (!result.candidate) return '已一致';
  if (!apply) return pkg.state === 'previous' ? '可从旧补丁升级' : '可应用';
  install(pkg, result.candidate);
  return '已更新';
}

function evaluate(before, after, hostChanged, update, verified) {
  if (before?.error || after?.error) return review(before?.error || after.error);
  if (!after) return review('更新后找不到安装包');
  const { key, files } = after;
  if (after.state === 'previous') return review('已识别旧补丁，请从缓存原版升级');
  let base = after;
  if (before?.writing && proof(after) !== before.writing && !known(after, verified[key])) {
    const original = mapFiles(files, path => specs[key].files[path][0] === null ? null : files[path]);
    const pinned = Object.entries(specs[key].files).every(([path, pair]) => digest(original[path]) === pair[0]);
    base = { ...after, files:original, state:pinned ? 'original' : 'changed' };
  }
  const baseline = after.state === 'patched' && after.version === specs[key].version;
  const result = plan(base, baseline ? after.version : before?.version, before?.writing || verified[key]);
  if (!result.candidate) return result;
  if (before?.state === 'original' && before.version === after.version && after.state === 'original') return intact('原版，未启用');
  if (!update || hostChanged) return review(`${result.reason}；${hostChanged ? '宿主未验证，先核对原生功能' : '仅预览'}`);
  if (before?.state !== 'patched') return review('更新前未启用，不自动安装');
  const target = proof(after, result.candidate);
  if (before.writing && (before.writing !== target || Object.keys(files).some(path =>
      files[path] !== base.files[path] && files[path] !== result.candidate[path]))) return review('中断后文件或补丁已变化');
  before.writing = target;
  update();
  install(after, result.candidate);
  return { reason:`已恢复，${result.reason}`, restored:target };
}

export function report(before, after, { verified = {}, update } = {}) {
  const hostChanged = before.version !== after.version;
  console.log(`Pi ${before.version} → ${after.version}`);
  let needsReview = hostChanged;
  let unresolved = false;
  if (hostChanged) console.log('Pi 本体已更新，需核对原生功能是否替代补丁。');
  for (const [key, spec] of Object.entries(specs)) {
    const from = before.packages[key], to = after.packages[key];
    if (!from && !to) continue;
    const line = `${spec.package} ${from?.version ?? '-'} → ${to?.version ?? '-'}`;
    try {
      const result = evaluate(from, to, hostChanged || after.version !== inventory.pi, update, verified);
      if (update && !result.review && from?.state === 'patched') {
        verified[key] = result.restored ?? proof(to);
        delete from.writing;
      }
      console.log(`${result.review ? '⚠' : '✓'} ${line}：${result.reason}`);
      if (!result.review) continue;
      needsReview = true;
    } catch (error) {
      console.error(`⚠ ${line}：${error.message}`);
      needsReview = true;
    }
    if (from?.state === 'patched') unresolved = true;
    const test = key === 'todo' ? 'todo-overlay.test.mjs' : 'piup.test.mjs';
    console.log(`  ${key} · 基准 ${spec.package}@${spec.version} · patches/manifest.json · patches/${key}.patch · scripts/probe.mjs · ${test}`);
  }
  if (needsReview) console.log(`请在 ${root} 启动 Pi，运行 /skill:junlin-check-patches，先检查原生替代。`);
  if (update) console.log(hostChanged ? '请重启 Pi。' : '运行中的 Pi 请 /reload 以加载更新。');
  return { status: needsReview ? 2 : 0, unresolved };
}
