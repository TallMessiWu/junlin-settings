import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const home = homedir();
const expand = s => s === '~' || s.startsWith('~/') ? join(home, s.slice(1)) : s;
export const agent = resolve(expand(process.env.PI_CODING_AGENT_DIR || join(home, '.pi/agent')));

// Check every component before reading, including dangling links.
export function inspect(path, directory = false) {
  if (dirname(path) !== path && !inspect(dirname(path), true)) return;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)) {
    throw Error('不安全链接或文件类型，请人工检查');
  }
  return stat;
}

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);

export function parseConfig(raw, path) {
  let data;
  try { data = JSON.parse(raw); } catch { throw Error(`无效 JSON：${path}`); }
  if (!object(data)) throw Error(`需要 JSON 对象：${path}`);
  return data;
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
