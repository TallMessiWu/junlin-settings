import { accessSync, constants, statSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

const home = homedir();
const shared = join(home, '.agents/AGENTS.md');
const roots = {
  pi: process.env.PI_CODING_AGENT_DIR || '~/.pi/agent',
  codex: process.env.CODEX_HOME || '~/.codex',
};
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const selected = new Set(args.filter(arg => arg !== '--apply'));
for (const name of selected) {
  if (!Object.hasOwn(roots, name)) throw Error('用法：node instructions.mjs [--apply] [pi] [codex]');
}

function installed(name) {
  return (process.env.PATH || '').split(delimiter).some(dir => {
    if (!isAbsolute(dir)) return false;
    try {
      accessSync(join(dir, name), constants.X_OK);
      return statSync(join(dir, name)).isFile();
    } catch {
      return false;
    }
  });
}

const stat = path => lstatSync(path, { throwIfNoEntry: false });
const source = stat(shared);
if (source && !source.isFile()) throw Error('共享指令不是普通文件，请人工检查');
function linked(path) {
  try {
    return realpathSync(path) === realpathSync(shared);
  } catch {
    return false;
  }
}

let active = false;
const pending = new Set();
for (const [name, root] of Object.entries(roots)) {
  if (selected.size && !selected.has(name)) continue;
  if (!installed(name)) {
    console.log(name, 'PATH 未找到，跳过');
    continue;
  }
  active = true;
  const dir = root.replace(/^~\//, () => home + '/');
  if (!isAbsolute(dir)) throw Error(`${name} 配置根需为绝对路径`);
  const path = join(dir, 'AGENTS.md');
  const entry = stat(path);
  if (path === shared) console.log(name, '直接使用共享文件');
  else if (!entry) {
    pending.add(path);
    console.log(name, '待链接');
  } else if (source && entry.isSymbolicLink() && linked(path)) {
    console.log(name, '已链接');
  } else {
    console.log(name, '已有文件或其他链接，请先人工核对');
    process.exitCode = 2;
  }
}

if (active && !process.exitCode) {
  if (!source) console.log('将用 config/AGENTS.md 初始化共享文件');
  if (apply) {
    if (!source) {
      mkdirSync(dirname(shared), { recursive: true });
      writeFileSync(shared, readFileSync(new URL('./config/AGENTS.md', import.meta.url)), { flag: 'wx', mode: 0o600 });
    }
    for (const path of pending) {
      mkdirSync(dirname(path), { recursive: true });
      symlinkSync(shared, path);
      if (realpathSync(path) !== realpathSync(shared)) throw Error('链接验证失败');
    }
    console.log(`已建立 ${pending.size} 个链接`);
  }
}
