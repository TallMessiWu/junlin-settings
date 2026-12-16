import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { guidance } from './rpiv-sync.mjs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { specs, trial, probes, root } from './scripts/patches.mjs';

const read = path => readFileSync(path, 'utf8');
function fixture(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'test-piup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (file, data) => {
    mkdirSync(dirname(join(dir, file)), {recursive:true});
    writeFileSync(join(dir, file), data, {mode:0o700});
  };
  write('version', '1.10.0');
  write('bin/pi', `#!/bin/sh
set -e
if [ "$1" = --version ]; then cat version; exit; fi
echo "$@" >> args
if [ "$SCENARIO" = interrupt ]; then mv npm/node_modules/pi-codex-compaction old; fi
if [ -e replacement ]; then cp -R replacement/. npm/node_modules/; fi
if [ -e next ]; then cp -R next/. .; fi
if [ "$SCENARIO" = host ]; then echo 2.0 > version; fi
if [ "$SCENARIO" = fail ]; then exit 9; fi
`);
  const run = (scenario = '', args = [], script = 'piup.mjs') => spawnSync(process.execPath, [
    ...(scenario === 'interrupt' ? ['--import', join(dir,'interrupt.mjs')] : []), join(root, script), ...args], {
    cwd:dir, encoding:'utf8', timeout:15000,
    env:{ PATH:join(dir,'bin') + ':' + process.env.PATH, PI_CODING_AGENT_DIR:dir, SCENARIO:scenario, HOME:dir, XDG_CONFIG_HOME:join(dir,'xdg'), TMPDIR:dir,
      PI_AI_FIXTURE:dir, PIUP_ORIGINALS:dir },
  });
  return {dir, write, run};
}

test('only piup without options updates user packages; failures enter recovery', t => {
  const {dir,run} = fixture(t);
  for (const flag of ['--all','--check','--extensions']) assert.equal(run('',[flag]).status, 1);
  assert(!existsSync(join(dir,'args')));
  assert.equal(run().status, 0);
  assert.equal(read(join(dir,'args')).trim(), 'update --all --no-approve');
  assert.equal(run('fail').status, 9);
  const resume = run();
  assert.match(resume.stdout, /上次更新/);
  assert.equal(read(join(dir,'args')).trim().split('\n').length, 2);
  assert.equal(run('host').status, 2);
});

test('unsafe package, broken journal and modified Git checkout stop before update', t => {
  for (const file of ['npm/node_modules/pi-cc-extensions/package.json', '.junlin-piup.json', 'git/host/org/pkg/.git']) {
    const fx = fixture(t);
    fx.write(file, 'secret-fx');
    const result = fx.run();
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert(!existsSync(join(fx.dir, 'args')));
    assert.doesNotMatch(result.stdout + result.stderr, /secret-fx/);
  }
});

test('a live owner or updater prevents a second launch', t => {
  const fx = fixture(t);
  fx.write('.junlin-piup.json.lock',String(process.pid));
  assert.equal(fx.run().status,2);
  assert.equal(read(join(fx.dir,'.junlin-piup.json.lock')),String(process.pid));
  rmSync(join(fx.dir,'.junlin-piup.json.lock'));
  fx.write('.junlin-piup.json',JSON.stringify({verified:{},pending:{version:'1.10.0',packages:{},updater:process.pid}}));
  assert.equal(fx.run().status,2);
  assert(!existsSync(join(fx.dir,'args')));
});

test('ignored Git files are protected before the official clean', t => {
  const fx = fixture(t);
  const cwd = join(fx.dir,'git/host/org/pkg');
  fx.write('git/host/org/pkg/hidden-fx.local','secret-fx');
  execFileSync('git',['init','-q'],{cwd});
  fx.write('git/host/org/pkg/.git/info/exclude','*.local');
  for (const result of [audit(fx),fx.run()]) {
    assert.equal(result.status,2);
    assert.match(result.stderr,/git status --short --ignored/);
    assert.doesNotMatch(result.stdout + result.stderr, /hidden-fx|secret-fx/);
  }
  assert(!existsSync(join(fx.dir,'args')));
});

function gitPlugin(t, { manifest = true, trackedLock = false } = {}) {
  const fx = fixture(t);
  const base = 'git/host/org/private-plugin/';
  const cwd = join(fx.dir, base);
  const write = (path, data = '{}') => fx.write(base + path, data);
  const git = (...args) => execFileSync('git', args, { cwd, env: { PATH:process.env.PATH, HOME:fx.dir, GIT_CONFIG_NOSYSTEM:'1' } });
  write('index.js');
  if (manifest) write('package.json');
  if (trackedLock) write('package-lock.json');
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'plugin');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { fx, cwd, write, git };
}

for (const ignored of [false, true]) test(`Git plugin npm artifacts pass audit and update, ignored=${ignored}`, t => {
  const { fx, cwd, write } = gitPlugin(t);
  if (ignored) write('.git/info/exclude', '/node_modules/\n/package-lock.json\n');
  write('node_modules/pkg/file\nname.js');
  mkdirSync(join(cwd, 'node_modules/.bin'));
  symlinkSync('../pkg/file\nname.js', join(cwd, 'node_modules/.bin/tool'));
  write('package-lock.json');
  const results = [audit(fx), fx.run()];
  assert.deepEqual(results.map(r => r.status), [0, 0], results.map(r => r.stderr).join('\n'));
  assert.equal(read(join(fx.dir, 'args')).trim(), 'update --all --no-approve');
});

test('Git plugin with only an untracked npm lock passes both checks', t => {
  const { fx, write } = gitPlugin(t);
  write('package-lock.json');
  assert.deepEqual([audit(fx).status, fx.run().status], [0, 0]);
});

for (const [name, change, options] of [
  ['modified tracked lock', ({ write }) => write('package-lock.json', 'secret-fx'), { trackedLock:true }],
  ['deleted tracked lock', ({ cwd }) => rmSync(join(cwd, 'package-lock.json')), { trackedLock:true }],
  ['staged lock', ({ git }) => git('add', 'package-lock.json')],
  ['other untracked file', ({ write }) => write('private-fx\nnode_modules/file')],
  ['other ignored file', ({ write }) => { write('.git/info/exclude', '*.local'); write('private-fx.local'); }],
  ['nested lock', ({ write }) => write('sub/package-lock.json')],
  ['lock without manifest', () => {}, { manifest:false }],
  ['dependencies without manifest', ({ cwd, write }) => {
    rmSync(join(cwd, 'package-lock.json'));
    write('node_modules/pkg/index.js');
  }, { manifest:false }],
  ['unpublished commit', ({ git }) => git('update-ref', '-d', 'refs/remotes/origin/main')],
  ['linked lock', ({ cwd }) => {
    rmSync(join(cwd, 'package-lock.json'));
    symlinkSync('index.js', join(cwd, 'package-lock.json'));
  }],
  ['linked dependencies', ({ cwd }) => symlinkSync('.git', join(cwd, 'node_modules'))],
  ['ignored non-bin link', ({ cwd, write }) => {
    write('.git/info/exclude', '/node_modules/');
    write('node_modules/pkg/index.js');
    symlinkSync('index.js', join(cwd, 'node_modules/pkg/private-fx'));
  }],
  ...['../../index.js', '../missing', 'absolute'].map(target => [`unsafe bin ${target}`, ({ cwd, write }) => {
    write('.git/info/exclude', '/node_modules/');
    mkdirSync(join(cwd, 'node_modules/.bin'), { recursive:true });
    write('node_modules/pkg/index.js');
    symlinkSync(target === 'absolute' ? join(cwd, 'node_modules/pkg/index.js') : target, join(cwd, 'node_modules/.bin/private-fx'));
  }]),
]) test(`Git plugin blocks ${name} before update`, t => {
  const plugin = gitPlugin(t, options);
  const { fx, write } = plugin;
  if (!options?.trackedLock) write('package-lock.json');
  change(plugin);
  for (const result of [audit(fx), fx.run()]) {
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /private-plugin|private-fx|secret-fx|package-lock\.json/);
    assert(!result.stderr.includes(fx.dir));
    assert(!result.stderr.includes(root));
  }
  assert(!existsSync(join(fx.dir, 'args')));
});

test('known wrapper with an edited local copy blocks the updater', t => {
  const fx = loadout(t);
  fx.write('opt/fusion/idle.mjs', 'private');
  assert.equal(fx.run().status, 2);
  assert(!existsSync(join(fx.dir, 'args')));
});

const audit = fx => fx.run('', [], 'audit.mjs');
const packages = [
  { source: 'npm:pi-background-tasks@2.6.10', extensions: ['dist/extensions/anthropic-attribution.js'] },
  './opt/fusion/entry.ts', { source: 'npm:pi-goal-x', extensions: [] }, './opt/junlin-goal/index.ts', 'npm:pi-codex-compaction',
];
function loadout(t) {
  const fx = fixture(t);
  for (const [src, dest] of [['fusion','fusion'], ['goal','junlin-goal'], ['compaction.mjs','compaction.mjs']]) {
    cpSync(join(root,'extensions',src), join(fx.dir,'opt',dest), {recursive:true});
  }
  fx.write('settings.json', JSON.stringify({packages}));
  fx.write('npm/node_modules/pi-goal-x/package.json',JSON.stringify({
    name:'pi-goal-x',version:'0.36.4',pi:{extensions:['extensions/goal.ts']},
  }));
  fx.write('npm/node_modules/pi-goal-x/extensions/goal.ts', `throw Error('installed code must never run')`);
  return fx;
}

test('cold audit and intentional opt-outs are read-only and do not require optional packs', t => {
  const fx = fixture(t);
  assert.equal(audit(fx).status, 0);
  assert(!existsSync(join(fx.dir,'args')));
  assert(!existsSync(join(fx.dir,'settings.json')));
  fx.write('settings.json', JSON.stringify({packages:['npm:pi-background-tasks', 'npm:pi-goal-x']}));
  const optOut = JSON.stringify({toolDescriptionMode:'custom',workflowToolExposure:'deferred'});
  fx.write('subagents.json',optOut);
  fx.write('xdg/rpiv-todo/config.json', JSON.stringify({guidance:{description:'private',promptSnippet:'private'}}));
  const result = fx.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /deferred/);
  assert.doesNotMatch(result.stdout, /private|仓库合成前缀/);
  assert.equal(read(join(fx.dir,'subagents.json')), optOut);
  fx.write('version','1.11.0');
  assert.equal(audit(fx).status, 2);
});

test('effective project settings, Workflow Skill and read are assessed independently', t => {
  const fx = fixture(t);
  fx.write('subagents.json',JSON.stringify({toolDescriptionMode:'compact',workflowToolExposure:'skill'}));
  fx.write('.pi/subagents.json',JSON.stringify({toolDescriptionMode:'full'}));
  fx.write('.pi/settings.json',JSON.stringify({defaultTools:['-read']}));
  const result = audit(fx);
  assert.equal(result.status, 2);
  assert.match(result.stdout,/Agent.*full.*项目覆盖.*compact/);
  assert.match(result.stdout,/Workflow.*skill.*read=未确认.*workflow-authoring/);
  fx.write('.pi/settings.json',JSON.stringify({defaultTools:['-read','+read']}));
  assert.match(audit(fx).stdout,/Workflow.*read=可用/);
  fx.write('.pi/settings.json',JSON.stringify({codemode:{mode:'only'}}));
  assert.match(audit(fx).stdout,/read=未确认/);
});

test('XDG and legacy select only repository guidance fields; drift is reported without private text', t => {
  const fx = fixture(t);
  const ask = 'rpiv-ask-user-question/config.json';
  fx.write('.config/'+ask,JSON.stringify({guidance:{...guidance.ask,promptSnippet:'private'}}));
  fx.write('xdg/rpiv-todo/config.json',JSON.stringify({guidance:{...guidance.todo,description:'private'}}));
  const result = audit(fx);
  assert.equal(result.status,2);
  assert.match(result.stdout,/Ask.*旧 .*description=一致.*promptGuidelines=一致/);
  assert.match(result.stdout,/Todo.*promptGuidelines=一致/);
  fx.write('xdg/'+ask,JSON.stringify({guidance:{description:'private'}}));
  fx.write('next/xdg/'+ask,JSON.stringify({guidance:{description:'private2'}}));
  const changed = fx.run();
  assert.match(changed.stdout,/Ask.*description=自定义.*promptGuidelines=未选.*更新前后.*上游 guidance/);
  assert.doesNotMatch(result.stdout + changed.stdout, /private/);
  fx.write('xdg/'+ask,'{private');
  assert.match(audit(fx).stdout,/Ask.*无效/);
});

test('persistent order, version and original fingerprints are separate from isolated synthetic evidence', t => {
  const fx = loadout(t);
  fx.write('replacement/pi-goal-x/package.json', JSON.stringify({name:'pi-goal-x',version:'0.37.0'}));
  const result = fx.run();
  assert.equal(result.status,2,result.stdout+result.stderr);
  assert.match(result.stdout,/Goal.*0\.36\.4 → 0\.37\.0.*原包功能源码指纹/);
  assert.match(result.stdout,/仓库合成前缀.*通过.*非安装副本/);
  assert.doesNotMatch(result.stdout,/过滤冲突|顺序应为|副本缺失|副本指纹冲突|installed code/);
  assert.equal(read(join(fx.dir,'settings.json')),JSON.stringify({packages}));
  fx.write('replacement/pi-goal-x/extensions/goal.ts','// changed at the same version');
  assert.match(fx.run().stdout,/Goal.*更新前后配置或功能指纹变化/);
});

test('missing persistent entry is not inferred from an opt copy or repaired on update', t => {
  const fx = loadout(t);
  const settings = JSON.stringify({packages:[packages[0], 'npm:pi-goal-x']});
  fx.write('next/settings.json', settings);
  const result = fx.run();
  assert.equal(result.status,2);
  assert.match(result.stdout,/Fusion.*未启用.*持久入口缺失/);
  assert.match(result.stdout,/Goal.*未引用副本/);
  assert.equal(read(join(fx.dir,'settings.json')),settings);
});

test('duplicate paths, filters, shared cache fix, linked and missing copies require review, never repair', t => {
  const fx = loadout(t);
  fx.write('settings.json',JSON.stringify({packages:[packages[4],'npm:pi-background-tasks',...packages.slice(1,4)]}));
  fx.write('.pi/settings.json',JSON.stringify({extensions:[packages[3]]}));
  fx.write('opt/compaction.mjs','// stale');
  fx.write('opt/fusion/idle.mjs','// stale');
  rmSync(join(fx.dir,'opt/junlin-goal/profile.mjs'));
  const result = audit(fx);
  assert.equal(result.status,2);
  assert.match(result.stdout,/Fusion.*过滤冲突.*顺序应为.*idle.mjs.*副本指纹冲突.*缓存修复漂移/);
  assert.match(result.stdout,/Goal.*重复.*profile.mjs 副本缺失/);
  assert.equal(read(join(fx.dir,'opt/compaction.mjs')),'// stale');
  symlinkSync(join(root,'extensions/goal/profile.mjs'),join(fx.dir,'opt/junlin-goal/profile.mjs'));
  assert.match(audit(fx).stdout,/Goal.*不安全链接/);
});

// An opt-in clean npm fixture set. Never use or update the actual installed packages.
const originals = process.env.PIUP_ORIGINALS;
const integration = (name, fn) => test(name, {skip:!originals}, fn);

// Optional expanded set of unpacked public releases, including the shared RPIV reader.
test('pinned full loadout passes; upstream guidance drift does not block independent patch recovery',
  {skip: !originals || !existsSync(join(originals,'pi-goal-x'))}, t => {
    const fx = loadout(t);
    const extra = ['@juicesharp/rpiv-todo','@juicesharp/rpiv-ask-user-question','@tintinweb/pi-subagents'];
    fx.write('settings.json', JSON.stringify({packages:[...extra.map(name => 'npm:'+name), ...packages]}));
    fx.write('subagents.json', JSON.stringify({toolDescriptionMode:'compact',workflowToolExposure:'skill'}));
    for (const [i, key] of ['todo','ask'].entries()) {
      fx.write(`xdg/${extra[i].split('/')[1]}/config.json`, JSON.stringify({guidance:guidance[key]}));
    }
    for (const name of [...extra, '@juicesharp/rpiv-config', 'pi-background-tasks', 'pi-goal-x', 'pi-codex-compaction']) {
      cpSync(join(originals,name), join(fx.dir,'npm/node_modules',name), {recursive:true});
    }
    for (const key of ['compact','todo']) {
      for (const [path,data] of Object.entries(trial(key,source(key)).files)) fx.write(`npm/node_modules/${specs[key].package}/${path}`,data);
    }
    const clean = audit(fx);
    assert.equal(clean.status,0,clean.stdout+clean.stderr);
    assert.match(clean.stdout,/Fusion.*共享压缩修复、过滤及顺序一致/);
    fx.write(`next/xdg/rpiv-todo/config.json`, JSON.stringify({guidance:{...guidance.todo,promptSnippet:'custom'}}));
    const unrelated = fx.run();
    assert.equal(unrelated.status,0,unrelated.stdout+unrelated.stderr);
    fx.write(`replacement/${extra[1]}/config.ts`,'// guidance removed');
    fx.write(`replacement/${extra[0]}/todo-overlay.ts`,source('todo')['todo-overlay.ts']);
    const changed = fx.run();
    assert.equal(changed.status,2,changed.stdout+changed.stderr);
    assert.match(changed.stdout,/Ask.*上游 guidance源码指纹变化/);
    assert.match(changed.stdout,/rpiv-todo.*已恢复/);
  });
function source(key) {
  const spec = specs[key];
  return Object.fromEntries(Object.keys(spec.files).map(path => {
    const file = join(originals,spec.package,path);
    return [path,existsSync(file) ? read(file) : null];
  }));
}
for (const key of Object.keys(specs)) {
  integration(`${key}: original fails, patched behavior passes, reverse recovers original`, () => {
    const files = source(key);
    assert.deepEqual(probes(key,files).passed, []);
    const applied = trial(key,files);
    assert(!applied.conflict);
    assert.deepEqual(probes(key,applied.files).failed, []);
    assert.deepEqual(trial(key,applied.files,true).files,files);
  });
}

function upgrade(t, key, change, {active=true, version='9.9.9', cached=true, npm12=false} = {}) {
  const fx = fixture(t);
  const {dir,write} = fx;
  const spec = specs[key];
  const files = source(key);
  const patched = trial(key,files).files;
  const entry = Object.keys(files)[0];
  const replacement = change(files[entry],patched[entry]);
  const base = 'npm/node_modules/'+spec.package+'/';
  write(base+'package.json',JSON.stringify({name:spec.package,version:spec.version}));
  for (const [path,text] of Object.entries(active ? patched : files)) if(text !== null) write(base+path,text);
  write('replacement/'+spec.package+'/package.json',JSON.stringify({name:spec.package,version}));
  write('replacement/'+spec.package+'/'+entry,replacement);
  if (cached) {
    write('package/'+entry,replacement);
    execFileSync('tar',['-czf','clean.tgz','package'],{cwd:dir});
  }
  const meta = {name:spec.package,version,filename:'clean.tgz',integrity:'fixture',files:[{path:entry}]};
  write('bin/npm', `#!/bin/sh
set -e
[ "$1" = pack ] && [ "$3" = --offline ] && [ "$4" = --ignore-scripts ] || exit 1
cp "$HOME/clean.tgz" .
echo '${JSON.stringify(npm12 ? { [spec.package]: meta } : [meta])}'
`);
  return {...fx,replacement,installed:()=>read(join(dir,base+entry)),patched:patched[entry]};
}
integration('unknown edits preempt the updater even if the replacement would be clean', t => {
  const fx = upgrade(t,'todo',s=>s);
  fx.write('npm/node_modules/@juicesharp/rpiv-todo/todo-overlay.ts',fx.patched + '// private');
  const result = fx.run();
  assert.equal(result.status,2);
  assert(!existsSync(join(fx.dir,'args')));
  assert.equal(fx.installed(),fx.patched + '// private');
  assert.doesNotMatch(result.stdout + result.stderr,/private/);
});

integration('partial update retains opt-in, reconciles once, and remembers a verified version offline', t => {
  const fx = upgrade(t,'todo',s=>s,{cached:false});
  assert.equal(fx.run('fail').status,9);
  assert.equal(fx.installed(),fx.replacement);
  const state = join(fx.dir,'.junlin-piup.json');
  assert.doesNotMatch(read(state),/class TodoOverlay|\.ts":\s*"import/);
  assert.match(audit(fx).stdout,/上次更新/);
  const recovered = fx.run();
  assert.equal(recovered.status,0,recovered.stdout+recovered.stderr);
  assert.equal(fx.installed(),fx.patched);
  assert.equal(read(join(fx.dir,'args')).trim().split('\n').length,1);
  assert.equal(audit(fx).status,0);
  rmSync(join(fx.dir,'replacement'),{recursive:true});
  assert.equal(fx.run().status,0);
  assert.equal(fx.installed(),fx.patched);
});

for (const edited of [false,true]) integration(`interrupted multi-file restoration, later local edit=${edited}`, t => {
  const fx = fixture(t);
  const base = 'npm/node_modules/pi-codex-compaction/';
  const files = source('compact');
  const patched = trial('compact',files).files;
  const manifest = JSON.stringify({name:specs.compact.package, version:specs.compact.version});
  fx.write(base+'package.json',manifest);
  fx.write('replacement/pi-codex-compaction/package.json',manifest);
  for (const [path, data] of Object.entries(patched)) {
    fx.write(base+path,data);
    if (files[path] !== null) fx.write('replacement/pi-codex-compaction/'+path,files[path]);
  }
  fx.write('interrupt.mjs', `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const rename = fs.renameSync;
    fs.renameSync = (src,dest) => {
      rename(src,dest);
      if (dest.endsWith('/src/codex-compaction.ts')) process.kill(process.pid, 'SIGKILL');
    };
    syncBuiltinESMExports();
  `);
  const first = fx.run('interrupt');
  assert.equal(first.signal,'SIGKILL',first.stdout+first.stderr);
  const helper = 'src/codex-compaction.ts';
  assert.equal(read(join(fx.dir,base+helper)),patched[helper]);
  if (edited) fx.write(base+helper,'local');
  const resumed = fx.run();
  assert.equal(resumed.status,edited ? 2 : 0,resumed.stdout+resumed.stderr);
  assert.equal(read(join(fx.dir,'args')).trim().split('\n').length,1);
  if (edited) {
    assert.equal(read(join(fx.dir,base+helper)),'local');
    assert.equal(read(join(fx.dir,base+'src/automatic-compaction.ts')),files['src/automatic-compaction.ts']);
  } else for (const [path,data] of Object.entries(patched)) assert.equal(read(join(fx.dir,base+path)),data);
});

integration('a missing widget blocks restoration even when the diff applies', t => {
  const fx = upgrade(t,'todo',s=>s.replace('if (!this.uiCtx) return;', 'if (!this.uiCtx || !this.uiCtx.widgetsEnabled) return;'));
  const result = fx.run();
  assert.equal(result.status,2);
  assert.match(result.stdout,/试打后行为未通过.*scroll-hide/);
  assert.match(result.stdout,/patches\/todo.patch/);
  assert.equal(fx.installed(),fx.replacement);
});

integration('version-only update restores identical original and stays idempotent', t => {
  const fx=upgrade(t,'todo',s=>s);
  const result=fx.run();
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.equal(fx.installed(),fx.patched);
  assert.equal(fx.run('',[],'audit.mjs').status,0);
});
for (const npm12 of [false, true]) integration(`compatible upstream edit survives patch recovery, npm12=${npm12}`, t => {
  const fx=upgrade(t,'todo',s=>'// unrelated change\n'+s,{npm12});
  const result=fx.run();
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.equal(fx.installed(),'// unrelated change\n'+fx.patched);
  assert.equal(fx.run('',[],'audit.mjs').status,0);
});
integration('upstream behavior without identical diff is flagged for retirement', t => {
  const fx=upgrade(t,'todo',(_,patched)=>patched.replace('const threshold =','const threshold = /* upstream */'));
  const result=fx.run();
  assert.equal(result.status,2);
  assert.match(result.stdout,/上游原版已通过.*scroll-hide/);
  assert.equal(fx.installed(),fx.replacement);
});
integration('release notes can flag replacement outside the patched file', t => {
  const fx=upgrade(t,'todo',s=>s);
  fx.write('replacement/'+specs.todo.package+'/CHANGELOG.md','## [9.9.9]\nHide todo overlay on scroll.');
  const result=fx.run();
  assert.equal(result.status,2);
  assert.match(result.stdout,/CHANGELOG.*原生替代/);
  assert.equal(fx.installed(),fx.replacement);
});
integration('partially adopted footer stops the entire patch chain', t => {
  const fx=upgrade(t,'footer',(_,patched)=>patched.replace('function contextBarColor(', 'function anotherHint('));
  const result=fx.run();
  assert.equal(result.status,2);
  assert.match(result.stdout,/部分行为已存在.*live-average.*context-tier/);
  assert.equal(fx.installed(),fx.replacement);
});
for (const [name, scenario, change, options, code] of [
  ['update failure','fail',s=>s,{},9],
  ['host change','host',s=>s,{},2],
  ['inactive patch','',s=>s,{active:false},2],
  ['missing npm baseline','',s=>'// changed\n'+s,{cached:false},2],
  ['conflicting source','',()=> 'export class TodoOverlay {}',{},2],
  ['behavior broken after clean apply','',s=>s+'\ninvalid syntax }',{},2],
]) integration(`do not write on ${name}`,t=>{
  const fx=upgrade(t,'todo',change,options);
  const result=fx.run(scenario);
  assert.equal(result.status,code,result.stdout+result.stderr);
  assert.match(result.stdout+result.stderr,/skill:junlin-check-patches/);
  assert.equal(fx.installed(),fx.replacement);
});
