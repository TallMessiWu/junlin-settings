import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agent, inspect } from '../rpiv-sync.mjs';
import { specs } from './patches.mjs';

const file = join(agent, '.junlin-piup.json');
const lock = file + '.lock';
const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
const hash = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const version = x => typeof x === 'string' && /^\d+\.\d+(?:\.\d+)?(?:[+-][\w.-]+)?$/.test(x);

export function readState() {
  if (!inspect(file)) return { verified: {} };
  const state = JSON.parse(readFileSync(file, 'utf8'));
  if (!object(state) || Object.keys(state).some(k => !['pending','verified'].includes(k))) throw Error();
  const { pending, verified } = state;
  if (!object(verified) || !Object.values(verified).every(hash)) throw Error();
  if (pending?.updater !== undefined && (!Number.isSafeInteger(pending.updater) || pending.updater <= 0)) throw Error();
  if (pending !== undefined) {
    if (!object(pending) || !version(pending.version) || !object(pending.packages)) throw Error();
    for (const [key, pkg] of Object.entries(pending.packages)) {
      if (!Object.hasOwn(specs, key) || !version(pkg.version) || pkg.package !== specs[key].package ||
          !['patched','original'].includes(pkg.state) || (pkg.writing !== undefined && !hash(pkg.writing))) throw Error();
    }
  }
  return state;
}

export function saveState(state) {
  inspect(file);
  const tmp = file + '.' + randomUUID();
  try {
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx', flush: true });
    renameSync(tmp, file);
  } finally { rmSync(tmp, { force: true }); }
}

export function running(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

export function acquire() {
  if (!inspect(agent, true)) throw Error('找不到用户级 Pi 目录');
  if (inspect(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('更新锁异常');
    if (running(pid)) throw Error('另一个 piup 正在运行');
    rmSync(lock);
  }
  writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  return () => rmSync(lock);
}

// Pi can reset and clean the whole managed checkout, including ignored files.
export function checkGit(dir = join(agent, 'git')) {
  if (!inspect(dir, true)) return;
  if (lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const clean = (...args) => {
      const result = spawnSync('git', ['--no-optional-locks', ...args], { cwd: dir, env, timeout: 10000 });
      return result.status === 0 && result.stdout.length === 0;
    };
    if (!clean('status', '--porcelain', '--untracked-files=all', '--ignored=matching')) {
      throw Error('用户级 Git 插件有本地文件或无法核对，请在插件目录检查 git status --short --ignored');
    }
    if (!clean('rev-list', '-1', 'HEAD', '--not', '--remotes')) throw Error('用户级 Git 插件有未推送提交或远端状态未知');
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw Error('用户级 Git 插件存在链接');
    if (entry.isDirectory()) checkGit(join(dir, entry.name));
  }
}
