import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  write('version', '1.11.0');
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
const audit = fx => fx.run('', [], 'audit.mjs');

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
  fx.write('.junlin-piup.json',JSON.stringify({verified:{},pending:{version:'1.11.0',packages:{},updater:process.pid}}));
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

test('cold audit is read-only and flags unverified Pi host version', t => {
  const fx = fixture(t);
  assert.equal(audit(fx).status, 0);
  assert(!existsSync(join(fx.dir,'args')));
  assert(!existsSync(join(fx.dir,'settings.json')));
  fx.write('version','1.12.0');
  assert.equal(audit(fx).status, 2);
});

// An opt-in clean npm fixture set. Never use or update the actual installed packages.
const originals = process.env.PIUP_ORIGINALS;
const integration = (name, fn) => test(name, {skip:!originals}, fn);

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

function upgrade(t, key, change, {active=true, version='9.9.9', cached=true, npm12=false, allPatched=false} = {}) {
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
  const packedFiles = [];
  for (const [path,text] of Object.entries(files)) {
    const body = path === entry ? replacement : (allPatched ? patched[path] : text);
    if (body === null) continue;
    write('replacement/'+spec.package+'/'+path, body);
    if (cached) write('package/'+path, body);
    packedFiles.push({path});
  }
  if (cached) {
    execFileSync('tar',['-czf','clean.tgz','package'],{cwd:dir});
  }
  const meta = {name:spec.package,version,filename:'clean.tgz',integrity:'fixture',files:packedFiles};
  write('bin/npm', `#!/bin/sh
set -e
[ "$1" = pack ] && [ "$3" = --offline ] && [ "$4" = --ignore-scripts ] || exit 1
cp "$HOME/clean.tgz" .
echo '${JSON.stringify(npm12 ? { [spec.package]: meta } : [meta])}'
`);
  return {...fx,replacement,installed:()=>read(join(dir,base+entry)),patched:patched[entry]};
}

integration('unknown edits preempt the updater even if the replacement would be clean', t => {
  const fx = upgrade(t,'footer',s=>s);
  const entry = Object.keys(specs.footer.files)[0];
  fx.write('npm/node_modules/pi-cc-extensions/' + entry, fx.patched + '// private');
  const result = fx.run();
  assert.equal(result.status,2);
  assert(!existsSync(join(fx.dir,'args')));
  assert.equal(fx.installed(),fx.patched + '// private');
  assert.doesNotMatch(result.stdout + result.stderr,/private/);
});

integration('partial update retains opt-in, reconciles once, and remembers a verified version offline', t => {
  const fx = upgrade(t,'footer',s=>s,{cached:false});
  assert.equal(fx.run('fail').status,9);
  assert.equal(fx.installed(),fx.replacement);
  const state = join(fx.dir,'.junlin-piup.json');
  assert.doesNotMatch(read(state),/function colorPluginChip|\.ts":\s*"import/);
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

integration('version-only update restores identical original and stays idempotent', t => {
  const fx=upgrade(t,'footer',s=>s);
  const result=fx.run();
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.equal(fx.installed(),fx.patched);
  assert.equal(fx.run('',[],'audit.mjs').status,0);
});
for (const npm12 of [false, true]) integration(`compatible upstream edit survives patch recovery, npm12=${npm12}`, t => {
  const fx=upgrade(t,'footer',s=>'// unrelated change\n'+s,{npm12});
  const result=fx.run();
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.equal(fx.installed(),'// unrelated change\n'+fx.patched);
  assert.equal(fx.run('',[],'audit.mjs').status,0);
});
integration('upstream behavior without identical diff is flagged for retirement', t => {
  const fx=upgrade(t,'footer',(_,patched)=>patched.replace('let agentRunning = false;', 'let agentRunning = false; /* upstream */'),{allPatched:true});
  const result=fx.run();
  assert.equal(result.status,2);
  assert.match(result.stdout,/上游原版已通过/);
  assert.equal(fx.installed(),fx.replacement);
});
integration('release notes can flag replacement outside the patched file', t => {
  const fx=upgrade(t,'footer',s=>s);
  fx.write('replacement/'+specs.footer.package+'/CHANGELOG.md','## [9.9.9]\nAdded live token rate and cache hit colors.');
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
  ['conflicting source','',()=> 'export function registerFooter() {}',{},2],
  ['behavior broken after clean apply','',s=>s+'\ninvalid syntax }',{},2],
]) integration(`do not write on ${name}`,t=>{
  const fx=upgrade(t,'footer',change,options);
  const result=fx.run(scenario);
  assert.equal(result.status,code,result.stdout+result.stderr);
  assert.match(result.stdout+result.stderr,/skill:junlin-check-patches/);
  assert.equal(fx.installed(),fx.replacement);
});
