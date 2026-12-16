import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { agent } from '../rpiv-sync.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const patchDir = join(root, 'patches');
const footer = json(join(patchDir, 'footer.json'));
export const specs = json(join(patchDir, 'plugins/manifest.json'));
specs.footer = { ...footer, files: { [footer.file]: [footer.hashes[0], footer.hashes.at(-1)] } };
const digest = text => text == null ? null : createHash('sha256').update(text).digest('hex');
const same = (a, b) => Object.keys(a).every(k => a[k] === b[k]);
const read = file => existsSync(file) ? readFileSync(file, 'utf8') : null;
const mapFiles = (files, fn) => Object.fromEntries(Object.keys(files).map(path => [path, fn(path)]));
const localName = (key, path) => key === 'footer' ? 'footer.ts' : path;

function readPackage(key) {
  const spec = specs[key];
  const base = join(agent, 'npm/node_modules');
  const dir = join(base, spec.package);
  if (!existsSync(dir)) return null;
  const paths = new Set(['package.json', ...Object.keys(spec.files)]);
  for (const file of paths) {
    let cursor = base;
    for (const segment of `${spec.package}/${file}`.split('/')) {
      cursor = join(cursor, segment);
      if (lstatSync(cursor, {throwIfNoEntry:false})?.isSymbolicLink()) throw Error('linked package/file');
    }
  }
  const pkg = json(join(dir, 'package.json'));
  if (pkg.name !== spec.package || !/^\d+\.\d+\.\d+([+-][\w.-]+)?$/.test(pkg.version)) throw Error('unexpected manifest');
  const files = mapFiles(spec.files, path => read(join(dir, path)));
  const matches = i => Object.entries(spec.files).every(([path, pair]) => digest(files[path]) === pair[i]);
  const state = matches(0) ? 'original' : matches(1) ? 'patched' : 'changed';
  return { key, dir, version: pkg.version, files, state };
}

export function snapshot() {
  const version = execFileSync('pi', ['--version'], {encoding:'utf8'}).trim();
  const packages = mapFiles(specs, key => {
    try { return readPackage(key); } catch (err) { return { error: err.message }; }
  });
  return { version, packages };
}

// Each direction starts from a fresh copy. Never reverse a patch on the live install.
export function trial(key, files, reverse = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'piup-diff-'));
  const series = key === 'footer' ? [...footer.patches] : [`plugins/${key}`];
  for (const step of specs[key].upgrades ?? []) series.push(`plugins/${step.patch}`);
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name];
  try {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) continue;
      const file = join(cwd, localName(key, path));
      mkdirSync(dirname(file), {recursive:true});
      writeFileSync(file, text);
    }
    for (const name of reverse ? series.reverse() : series) {
      const args = ['apply', '--no-index', '--whitespace=nowarn', ...(reverse ? ['--reverse'] : []), join(patchDir, name + '.patch')];
      const result = spawnSync('git', args, { cwd, env, timeout:5000 });
      if (result.error) throw result.error;
      if (result.status !== 0) return { conflict: name };
    }
    return { files: mapFiles(files, path => read(join(cwd, localName(key, path)))) };
  } finally { rmSync(cwd, {recursive:true, force:true}); }
}

export function probes(key, files) {
  const script = join(root, 'scripts/probe.mjs');
  const data = key === 'footer' ? { 'footer.ts': files[footer.file] } : files;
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
    const name = `${specs[pkg.key].package}@${pkg.version}`;
    const opts = {cwd, encoding:'utf8', timeout:12000, stdio:['ignore','pipe','pipe']};
    const [meta] = JSON.parse(execFileSync('npm', ['pack', name, '--offline', '--ignore-scripts', '--json'], opts));
    if (meta.name !== specs[pkg.key].package || meta.version !== pkg.version || !meta.integrity) return null;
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

export function evaluate(before, after, { hostChanged = false, apply = false } = {}) {
  if (before?.error || after?.error) return review(before?.error || after.error);
  if (!after) return review('更新后找不到安装包');
  const { key, files, state } = after;
  const changedVersion = before?.version !== after.version;
  if (key === 'footer' && after.version === footer.version &&
      footer.hashes.slice(1, -1).includes(digest(files[footer.file]))) {
    return review('已识别旧补丁，可用 node sync.mjs --apply footer 升级');
  }
  if (after.version === specs[key].version && specs[key].upgrades?.some(step =>
      Object.entries(step.from).every(([path, sha]) => digest(files[path]) === sha))) {
    return review(`已识别旧补丁，可用 node plugins.mjs --apply ${key} 升级`);
  }
  const behavior = probes(key, files);
  const passed = behavior.passed.join(', ');
  const missing = behavior.failed.join(', ');
  if (changedVersion && releaseOverlap(after, before?.version)) {
    return review(`新版 CHANGELOG 提到相关功能，可能已原生替代。通过：${passed || '无'}；待确认：${missing || '无'}`);
  }
  if (state === 'patched' && !changedVersion && after.version === specs[key].version) {
    return behavior.ok ? intact(`指纹一致，行为通过：${passed}`) : review(`补丁仍在但测试未通过：${missing}`);
  }
  const reverse = trial(key, files, true);
  const clean = state === 'original' ? files : cachedOriginal(after);
  const native = clean && same(files, clean);
  if (behavior.ok) {
    if (native) return review(`上游原版已通过：${passed}，可能可以退役，不重复写入`);
    if (reverse.files && clean && same(reverse.files, clean)) return intact(`反向校验还原为上游，行为通过：${passed}`);
    return review(`现有行为已通过：${passed}，可能已有等价实现，不重复写入`);
  }
  if (behavior.passed.length) return review(`部分行为已存在：${passed}；待确认：${missing}。不叠加整包补丁`);
  if (reverse.files) return review(`反向检查通过但行为未通过：${missing}`);
  const forward = trial(key, files);
  if (forward.conflict) return review(`正反向均无法完整应用，冲突：${forward.conflict}`);
  if (!native) return review('正向可应用，但与 npm 缓存原版不一致或无干净基准');
  const candidate = forward.files;
  const check = probes(key, candidate);
  if (!check.ok) return review(`试打后行为未通过：${check.failed.join(', ')}`);
  const undo = trial(key, candidate, true);
  if (!undo.files || !same(undo.files, files)) return review('补丁无法无损回退');
  if (state === 'original' && !Object.entries(specs[key].files).every(([p,pair]) => digest(candidate[p]) === pair[1])) {
    return review('基准补丁目标哈希异常');
  }
  const verified = `正反向和试打测试通过：${check.passed.join(', ')}`;
  if (!apply || hostChanged) return review(`${verified}；${hostChanged ? 'Pi 已升级，先核对宿主功能' : '仅预览'}`);
  if (!before || before.state === 'original') return review(`${verified}；更新前未启用，不自动安装`);
  if (before.state !== 'patched' || before.version !== specs[key].version) {
    const prior = trial(key, before.files, true);
    const oldBase = cachedOriginal(before);
    if (!prior.files || !oldBase || !probes(key, before.files).ok || !same(prior.files, oldBase)) {
      return review(`${verified}；更新前状态未知`);
    }
  }
  if (key === 'compact' && state !== 'original') return review(`${verified}；压缩协议涉及会话和认证，源码有变动时人工确认`);
  install(after, candidate);
  return {restored:true, reason:`已恢复，${verified}`};
}

export function report(before, after, apply = false) {
  const hostChanged = before.version !== after.version;
  console.log(`Pi ${before.version} → ${after.version}`);
  let needsReview = hostChanged;
  if (hostChanged) console.log('Pi 本体已更新，需核对原生功能是否替代补丁。');
  for (const [key, spec] of Object.entries(specs)) {
    const from = before.packages[key], to = after.packages[key];
    if (!from && !to) continue;
    const line = `${spec.package} ${from?.version ?? '-'} → ${to?.version ?? '-'}`;
    try {
      const result = evaluate(from, to, {hostChanged, apply});
      console.log(`${result.review ? '⚠' : '✓'} ${line}：${result.reason}`);
      if (result.review) needsReview = true;
    } catch (error) {
      console.error(`⚠ ${line}：${error.message}`);
      needsReview = true;
    }
  }
  if (needsReview) console.log(`请在 ${root} 启动 Pi，运行 /skill:junlin-check-patches，先检查原生替代。`);
  if (apply) console.log(hostChanged ? '请重启 Pi。' : '运行中的 Pi 请 /reload 以加载更新。');
  return needsReview ? 2 : 0;
}
