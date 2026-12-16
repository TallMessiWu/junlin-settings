import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { agent } from './rpiv-sync.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const patches = join(root, 'patches/plugins');
const manifest = JSON.parse(readFileSync(join(patches, 'manifest.json'), 'utf8'));
const args = process.argv.slice(2);
const apply = args[0] === '--apply';
const keys = apply ? args.slice(1) : args;
if ((apply && !keys.length) || keys.some(k => !Object.hasOwn(manifest, k))) {
  console.error('node plugins.mjs [--apply] [name todo compact]');
  process.exit(2);
}

function hash(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw Error(`不是普通文件：${file}`);
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function patchPlugin(key) {
  const spec = manifest[key];
  const dir = join(agent, 'npm/node_modules', spec.package);
  const pkg = join(dir, 'package.json');
  if (!existsSync(pkg)) {
    if (keys.length) throw Error('没有安装 npm 原版');
    return '未安装，跳过';
  }
  const { name, version } = JSON.parse(readFileSync(pkg, 'utf8'));
  if (name !== spec.package || version !== spec.version) throw Error(`${name}@${version} 需审查新版差异`);
  const current = Object.entries(spec.files).map(([path, pair]) => [path, hash(join(dir, path)), pair]);
  if (current.every(([, hash, pair]) => hash === pair[1])) return '已应用';
  const original = current.every(([, hash, pair]) => hash === pair[0]);
  const upgrades = spec.upgrades ?? [];
  const index = upgrades.findIndex(step => current.every(([path, hash]) => hash === step.from[path]));
  const prior = index >= 0;
  if (!original && !prior) throw Error('有未知或不完整改动，不覆盖');
  const files = current.map(([path, hash, pair]) => [path, [hash, pair[1]]]);
  const series = original ? [key] : [];
  series.push(...upgrades.slice(original ? 0 : index).map(step => step.patch));

  const cwd = mkdtempSync(join(tmpdir(), 'pi-patch-'));
  try {
    for (const [path, [before]] of files) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      if (before) writeFileSync(join(cwd, path), readFileSync(join(dir, path)));
    }
    for (const name of series) {
      execFileSync('git', ['apply', '--no-index', join(patches, `${name}.patch`)], { cwd });
    }
    for (const [path, [, after]] of files) {
      if (hash(join(cwd, path)) !== after) throw Error(`校验失败：${path}`);
    }
    if (!apply) return prior ? '可从旧补丁升级' : '可应用';
    // 先落辅助文件，最后切换入口。失败时还原已改的文件。
    const written = [];
    try {
      for (const [path, [before, after]] of files.reverse()) {
        if (before === after) continue;
        const file = join(dir, path);
        const tmp = `${file}.${randomUUID()}`;
        const original = before ? readFileSync(file) : null;
        try {
          writeFileSync(tmp, readFileSync(join(cwd, path)), { flag: 'wx' });
          if (hash(file) !== before) throw Error(`来源已变化：${path}`);
          renameSync(tmp, file);
          written.push({ file, original, after });
        } finally { rmSync(tmp, { force: true }); }
      }
    } catch (error) {
      for (const { file, original, after } of written.reverse()) {
        if (hash(file) !== after) continue;
        if (original) writeFileSync(file, original);
        else rmSync(file);
      }
      throw error;
    }
    return '已更新';
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

for (const key of keys.length ? keys : Object.keys(manifest)) {
  try { console.log(key, manifest[key].package, patchPlugin(key)); }
  catch (error) { console.error(key, error.message); process.exitCode = 1; }
}
