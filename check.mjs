import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { agent } from './rpiv-sync.mjs';
import { parseConfig } from './subagents-sync.mjs';
import baseline from './inventory.json' with { type: 'json' };

const read = path => parseConfig(readFileSync(path, 'utf8'), path);
const settings = join(agent, 'settings.json');
const configured = existsSync(settings) ? read(settings).packages ?? [] : [];
const sources = configured.map(entry => typeof entry === 'string' ? entry : entry?.source);
const wrappers = new Map([['./opt/fusion/entry.ts', 'fusion'], ['./opt/junlin-goal/index.ts', 'goal']]);
const root = source => join(agent, source.startsWith('npm:') ? 'npm/node_modules' : 'git', source.slice(4));

// 不打印其他来源，私有 Git URL 可能包含用户名甚至凭据
for (const [source, expected] of Object.entries(baseline.packages)) {
  const file = join(root(source), 'package.json');
  const version = existsSync(file) ? read(file).version : undefined;
  const status = !sources.includes(source) ? '未按该来源配置' : !version ? '未找到安装包' :
    version === expected ? '一致' : typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ?
      `${version}（参考 ${expected}）` : '版本未知';
  console.log(source, status);
}
console.log('包装入口（已配置）：', sources.filter(s => wrappers.has(s)).map(s => wrappers.get(s)).join(', ') || '无');
console.log('其他来源数（保留）：', sources.filter(s => !wrappers.has(s) && !Object.hasOwn(baseline.packages, s)).length);
for (const file of Object.keys(baseline.localExtensions)) {
  console.log(file, existsSync(join(agent, 'extensions', file)) ? '存在' : '未找到');
}
for (const [source, skills] of Object.entries({ ...baseline.globalSkills, ...baseline.packageSkills })) {
  const dir = source.startsWith('npm:') ? join(root(source), 'skills') : join(homedir(), '.agents/skills');
  const missing = skills.filter(name => !existsSync(join(dir, name, 'SKILL.md')));
  console.log(source, missing.length ? `未找到：${missing.join(', ')}` : `${skills.length} 项存在`);
}
