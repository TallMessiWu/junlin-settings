import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { agent, guidance, inspect, legacy, names, validate, xdg } from '../rpiv-sync.mjs';
import inventory from '../inventory.json' with { type:'json' };
import { root } from './patches.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const read = path => inspect(path) ? readFileSync(path) : null;
const hash = path => {
  const bytes = read(path);
  return bytes && sha(bytes);
};
function json(path) {
  const bytes = read(path);
  if (!bytes) return {};
  const value = JSON.parse(bytes);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
  return value;
}
const modules = join(agent, 'npm/node_modules');
const subagents = '@tintinweb/pi-subagents';
const compactor = 'pi-codex-compaction';
const attribution = 'dist/extensions/anthropic-attribution.js';

// Published npm versions in inventory.json. SHA256 of the ordered concatenation
// of lowercase SHA256 hex strings. Only feature-related files, not package integrity.
const native = {
  name: subagents, files: ['src/index.ts', 'src/agent-types.ts', 'src/settings.ts'],
  pin: '33619670bf632e6e62a5cb062a59b0c96060d1fba179728522d60e9d723289ae',
};
const upstream = {
  todo: { name: '@juicesharp/' + names.todo, files: ['index.ts', 'config.ts', 'todo.ts'],
    pin: '7d617da60037e97b1d925790cf942992bed84e54876f4440ac845a7b3b6e36fc' },
  ask: { name: '@juicesharp/' + names.ask, files: ['index.ts', 'config.ts', 'ask-user-question.ts'],
    pin: '655371fc8b13553a7204d705fd83aef55caf8c284331ab6aeca06343bddb6b7e' },
};
const wrappers = {
  Fusion: {
    name: 'pi-background-tasks', repo: 'fusion', dir: 'fusion', entry: 'entry.ts', filter: [attribution],
    originalEntry: 'dist/extensions/background-tasks.js',
    files: [attribution, 'dist/extensions/background-tasks.js', 'dist/src/extension.js',
      'dist/src/fusion-extension.js', 'dist/src/delegate-extension.js'],
    pin: '79f4adde321ee7b31594779d9bf2aaa67f0ce1507070ab9433f269630a5f755e',
  },
  Goal: {
    name: 'pi-goal-x', repo: 'goal', dir: 'junlin-goal', entry: 'index.ts', filter: [],
    originalEntry: 'extensions/goal.ts',
    files: ['goal', 'goal-runtime', 'goal-core-tools', 'goal-drafting-tools', 'goal-task-tools',
      'goal-tool-defs', 'goal-events', 'goal-compaction', 'goal-shell', 'goal-startup',
      'goal-session-state', 'goal-drafting'].map(file => `extensions/${file}.ts`),
    pin: 'b5d6e3d19a19aa51295541265b67de3f7bf62c61b091084385fc213ae7ea9866',
  },
};

function sources(settings, project) {
  const entries = [];
  for (const [layer, data] of [settings, project].entries()) {
    for (const field of ['packages', 'extensions']) {
      if (!(field in data)) continue;
      if (!Array.isArray(data[field])) throw Error();
      for (const [index, item] of data[field].entries()) {
        const source = typeof item === 'string' ? item : item?.source;
        if (typeof source !== 'string') throw Error();
        entries.push({ source, item, index, personal: !layer && field === 'packages' });
      }
    }
  }
  return name => entries.filter(({ source }) => source === 'npm:' + name || source.startsWith(`npm:${name}@`) ||
    source === name || source.endsWith('/' + name));
}

function original(row, spec, entries) {
  const { name, files, pin } = spec;
  const dir = join(modules, name);
  const pkg = json(join(dir, 'package.json'));
  const expected = inventory.packages['npm:' + name];
  row.version = typeof pkg.version === 'string' && /^\d+\.\d+\.\d+([+-][\w.-]+)?$/.test(pkg.version) ? pkg.version : '-';
  if (pkg.name !== name || row.version !== expected) row.issues.push(`${name} 缺失或版本不符，基准 ${expected}`);
  if (!entries.length) row.issues.push('未找到持久原包声明');
  for (const { source } of entries) {
    const requested = source.slice(`npm:${name}@`.length);
    if (/^\d+\.\d+\.\d+$/.test(requested) && requested !== row.version) row.issues.push('原包固定版本与安装不符');
  }
  if (entries.length > 1 || entries.some(e => !e.personal || !e.source.startsWith('npm:'))) row.issues.push('原包来源重复或项目冲突');
  const extensions = spec.originalEntry ? [...spec.filter, spec.originalEntry] : [files[0]];
  const declared = pkg.pi?.extensions;
  // Fusion's runtime pin also requires the literal './' on its original entry.
  if (!Array.isArray(declared) || !equal(declared.map(x => x.replace(/^\.\//, '')), extensions) ||
      (spec === wrappers.Fusion && !declared.includes('./' + spec.originalEntry))) {
    row.issues.push('原包入口声明变化');
  }
  if (!spec.originalEntry && entries.some(e => e.item.extensions !== undefined && !equal(e.item.extensions, extensions))) {
    row.issues.push('原包扩展过滤需复核');
  }
  const hashes = files.map(file => hash(join(dir, file)));
  row.upstream = sha(hashes.join(''));
  if (pkg.name === name && row.version === expected && !hashes.includes(null) && row.upstream !== pin) row.drift = true;
  const feature = name.startsWith('@juicesharp/') ? '上游 guidance' : '原包功能';
  if (hashes.includes(null) || row.upstream !== pin) row.issues.push(`${feature}源码指纹变化或缺失`);
  row.selection = sha(JSON.stringify(entries.map(({ source, item }) => [source, item.extensions, item.skills])));
  return pkg;
}

function readEnabled(layers) {
  let enabled = true;
  for (const { defaultTools: tools, codemode } of layers) {
    if (codemode?.mode === 'only') return false;
    if (tools === undefined) continue;
    if (!Array.isArray(tools) || tools.some(x => typeof x !== 'string' || !x.trim())) return false;
    if (!tools.some(x => /^[+-]/.test(x))) enabled = tools.includes('read');
    else for (const x of tools) {
      if (!/^[+-][^*]+$/.test(x)) return false;
      if (x === '+read' || x === '-read') enabled = x === '+read';
    }
  }
  return enabled;
}

function checkNative(row, workflow, layers, find) {
  const user = json(join(agent, 'subagents.json'));
  const local = json(resolve('.pi/subagents.json'));
  const key = workflow ? 'workflowToolExposure' : 'toolDescriptionMode';
  const [target, fallback, other] = workflow ? ['skill', 'inline', 'deferred'] : ['compact', 'full', 'custom'];
  const mode = key in local ? local[key] : key in user ? user[key] : fallback;
  const valid = value => [target, fallback, other].includes(value);
  const known = valid(mode);
  row.summary = `${key}=${known ? mode : '未知'}${key in local ? '（项目覆盖）' : ''}，仓库 ${target}`;
  if (!known || (key in user && !valid(user[key])) || (user[key] === target && mode !== target)) row.issues.push('配置无效或项目遮蔽');
  row.config = sha(JSON.stringify([user[key], local[key]]));
  if (mode !== target && user[key] !== target) return;
  const entries = find(subagents);
  const pkg = original(row, native, entries);
  if (!workflow) return;
  const dir = join(modules, subagents);
  row.skill = hash(join(dir, 'skills/workflow-authoring/SKILL.md'));
  row.description = hash(join(dir, 'src/workflow/tool-description.ts'));
  if (row.skill !== '2e949767c1656a6b054f160ce032a0ac2f5086ee2c07f396f34c69d1d61106af' ||
      row.description !== 'd8ed88090eebd167131bcf0528a107ba6232b717ca3adc610206fbf1f8da45b0') row.issues.push('workflow-authoring Skill 或工具描述缺失/变化');
  if (!equal(pkg.pi?.skills, ['./skills']) || entries.some(e => e.item.skills !== undefined) ||
      layers.some(s => s.skills?.some(x => typeof x === 'string' && /^[-!].*workflow-authoring/.test(x))) ||
      [user, local].some(s => 'workflowsEnabled' in s && s.workflowsEnabled !== true)) {
    row.issues.push('工作流禁用或 Skill 过滤需复核');
  }
  const available = readEnabled(layers);
  row.summary += `，read=${available ? '可用' : '未确认'}`;
  if (!available || !readEnabled(layers.slice(0, 1))) row.issues.push('用户或项目 defaultTools / codemode 无法确认直接 read');
}

function checkGuidance(row, key, find) {
  const path = join(xdg, names[key], 'config.json');
  const fallback = xdg !== legacy && !inspect(path) && inspect(join(legacy, names[key], 'config.json'));
  const data = json(fallback ? join(legacy, names[key], 'config.json') : path);
  const current = 'guidance' in data ? data.guidance : {};
  validate(current);
  const keys = Object.keys(guidance[key]);
  const selected = keys.filter(k => k in current);
  const matches = keys.filter(k => equal(current[k], guidance[key][k]));
  const status = k => matches.includes(k) ? '一致' : k in current ? '自定义' : '未选';
  row.summary = (fallback ? '旧 ~/.config 回读；' : '') + keys.map(k => `guidance.${k}=${status(k)}`).join('，');
  row.config = sha(JSON.stringify(keys.map(k => current[k])));
  if (!selected.length) return;
  if (matches.length !== keys.length) row.issues.push('所选键与仓库不同，保留自定义');
  const spec = upstream[key];
  original(row, spec, find(spec.name));
  // npm may hoist the shared guidance reader or keep a nested dependency.
  const reader = '@juicesharp/rpiv-config';
  const nested = join(modules, spec.name, 'node_modules', reader);
  const dir = inspect(nested, true) ? nested : join(modules, reader);
  const pkg = json(join(dir, 'package.json'));
  row.reader = hash(join(dir, 'config.ts'));
  if (pkg.name !== reader || pkg.version !== '2.16.0' || row.reader !== 'fdd8de5c565c1c06c51f71276f3675aac7717abc2e124e4edf732487f688a75f') {
    row.issues.push('上游 guidance 读取器 rpiv-config 缺失或漂移');
  }
}

function checkWrapper(row, spec, find) {
  const { dir, entry, repo, filter, name } = spec;
  const local = `opt/${dir}/${entry}`;
  const originals = find(name);
  const copies = find(local);
  const filtered = originals.some(e => Array.isArray(e.item.extensions) &&
    !e.item.extensions.some(x => typeof x === 'string' && x.replace(/^\.\//, '') === spec.originalEntry));
  const aliases = [dir, `${dir}/${entry}`, `${repo}/${entry}`, spec.originalEntry].flatMap(find);
  const auto = [agent, resolve('.pi')].some(base => [dir, repo].some(folder =>
    inspect(join(base, 'extensions', folder), true) || inspect(join(base, 'extensions', folder + '.ts'))));
  if (auto || aliases.some(e => !copies.includes(e))) row.issues.push('发现其他加载路径，可能重复注册');
  row.enabled = copies.length > 0;
  row.summary = row.enabled ? local : '未启用';
  if (!row.enabled && !filtered) {
    if (inspect(join(agent, 'opt', dir), true)) row.summary += '（存在未引用副本）';
    return;
  }
  original(row, spec, originals);
  const [source] = originals;
  const [copy] = copies;
  // A background-only installation intentionally leaves attribution disabled.
  const withoutAttribution = spec === wrappers.Fusion && equal(source?.item.extensions, []);
  if (!withoutAttribution && !equal(source?.item.extensions, filter)) row.issues.push('原包缺失或 extensions 过滤冲突');
  if (spec === wrappers.Goal && hash(join(modules, name, 'dist/shell.js')) !==
      'c80a6ded6f87c7e62191cce7c8909a304df88f207cc65334032032697490521c') row.issues.push('Goal 运行入口缺失或变化');
  if (copies.length !== 1 || !copy.personal || copy.item !== './' + local) row.issues.push('持久入口缺失、重复或来源冲突');
  const adapters = find(compactor);
  if (copy && (!source || copy.index !== source.index + 1 || adapters.some(e => !e.personal || e.index <= copy.index))) {
    row.issues.push('顺序应为原包、包装入口，再到 compactor');
  }
  if (adapters.length > 1) row.issues.push('compactor 重复');
  row.order = [source?.index, copy?.index, ...adapters.map(e => e.index)];
  if (adapters.length) {
    const adapter = json(join(modules, compactor, 'package.json'));
    if (adapter.name !== compactor || adapter.version !== inventory.packages['npm:' + compactor]) row.issues.push('compactor 缺失或版本未验证');
  }
  const expected = join(root, 'extensions', repo);
  const installed = join(agent, 'opt', dir);
  const files = readdirSync(expected);
  if (inspect(installed, true) && readdirSync(installed).some(file => !files.includes(file) && /\.[cm]?[jt]s$/.test(file))) {
    row.drift = true;
    row.issues.push('包装目录存在额外代码副本');
  }
  row.files = {};
  for (const file of files) {
    const actual = hash(join(installed, file));
    row.files[file] = actual;
    if (!actual || actual !== hash(join(expected, file))) {
      row.drift = true;
      row.issues.push(`${file} ${actual ? '副本指纹冲突' : '副本缺失'}`);
    }
  }
  row.shared = hash(join(agent, 'opt/compaction.mjs'));
  if (!row.shared || row.shared !== hash(join(root, 'extensions/compaction.mjs'))) {
    row.drift = true;
    row.issues.push('共享 compaction.mjs 缺失或缓存修复漂移');
  }
  if (!row.issues.length) row.summary += '，原包与副本指纹、共享压缩修复、过滤及顺序一致';
}

export function compatibilitySnapshot(version) {
  const rows = {};
  function check(label, fn) {
    const row = rows[label] = { issues: [] };
    try { fn(row); } catch { row.drift = true; row.issues.push('配置或源码不可读、无效或不安全链接'); }
  }
  check('Pi', row => {
    row.version = version;
    if (version !== inventory.pi) row.issues.push(`未验证宿主，基准 ${inventory.pi}`);
  });
  let layers, find;
  check('加载设置', () => {
    layers = [json(join(agent, 'settings.json')), json(resolve('.pi/settings.json'))];
    find = sources(...layers);
  });
  for (const workflow of [false, true]) check(workflow ? 'Workflow' : 'Agent', row => checkNative(row, workflow, layers, find));
  for (const key of Object.keys(upstream)) check(key === 'todo' ? 'Todo' : 'Ask', row => checkGuidance(row, key, find));
  for (const [label, spec] of Object.entries(wrappers)) check(label, row => checkWrapper(row, spec, find));
  return rows;
}

function prefixProbe() {
  const result = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${root}`, '--test-reporter=tap',
    '--test-name-pattern=^(combined transcript:|idle checks|Codex caches)', 'combined.test.mjs'],
  { cwd: root, env: {}, encoding: 'utf8', timeout: 8000, maxBuffer: 65536 });
  return result.status === 0 && /^# pass 5$/m.test(result.stdout);
}

export function reportCompatibility(before, after) {
  let review = false;
  for (const [label, row] of Object.entries(after)) {
    const prior = before[label];
    const changed = !equal(prior, row);
    if (!changed && !row.issues.length && !row.summary && !row.version) continue;
    const versions = prior.version !== row.version ? `${prior.version ?? '-'} → ${row.version ?? '-'}` : row.version;
    const description = prior.summary && prior.summary !== row.summary ? `${prior.summary} → ${row.summary}` : row.summary;
    const details = [versions, description, changed && '更新前后配置或功能指纹变化', ...row.issues];
    review ||= changed || !!row.issues.length;
    console.log(`${changed || row.issues.length ? '⚠' : '·'} ${label}：${details.filter(Boolean).join('；')}`);
  }
  if ([before, after].some(rows => rows.Fusion.enabled || rows.Goal.enabled)) {
    const passed = prefixProbe();
    console.log(`仓库合成前缀与压缩缓存回归：${passed ? '通过' : '失败或无法运行'}（非安装副本）`);
    review ||= !passed;
  }
  console.log('仅静态核对选定字段和关键源码；未执行已安装插件，未验证运行时加载、CLI 覆盖、真实请求或缓存命中。不自动启用或改写配置。');
  if (review) console.log('请在配置仓运行 /skill:junlin-check-patches，复核兼容性和上游原生替代。');
  return review ? 2 : 0;
}
