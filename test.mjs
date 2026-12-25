import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const agent = mkdtempSync(join(realpathSync(tmpdir()), 'test-junlin-'));
const cc = join(agent, 'npm/node_modules/pi-cc-extensions');
const shell = join(cc, 'extensions/feature/shell');
const footer = join(shell, 'footer.ts');
const tokenRate = join(shell, 'token-rate.ts');
const settings = join(agent, 'settings.json');
const read = file => readFileSync(file, 'utf8');
const save = (file, value) => writeFileSync(file, JSON.stringify(value));
mkdirSync(shell, { recursive: true });
save(join(cc, 'package.json'), { name: 'pi-cc-extensions', version: '1.0.27' });
test.after(() => rmSync(agent, { recursive: true, force: true }));

function run(...args) {
  const script = fileURLToPath(new URL('./sync.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8', env: { ...process.env, PI_CODING_AGENT_DIR: agent, CONFIRM_SAME_WORKSPACE: '' },
  });
  return result;
}

test('Pi discovers all three maintenance commands without advertising them to the model',
  { skip: !process.env.FUSION_PI_FIXTURE }, async () => {
    const sdk = pathToFileURL(join(process.env.FUSION_PI_FIXTURE, 'dist/core/skills.js'));
    const { loadSkillsFromDir, formatSkillsForPrompt } = await import(sdk);
    const dir = fileURLToPath(new URL('./.agents/skills/', import.meta.url));
    const { skills, diagnostics } = loadSkillsFromDir({ dir, source: 'project' });
    assert.deepEqual(diagnostics, []);
    const manual = skills.filter(s => s.name.startsWith('junlin-'));
    assert.deepEqual(manual.map(s => s.name).sort(), [
      'junlin-check-patches', 'junlin-sync-settings', 'junlin-update-settings',
    ]);
    assert.equal(formatSkillsForPrompt(manual), '');
  });

test('inventory separates private package sources and uses the selected Pi root', () => {
  const original = { packages: ['npm:pi-web-access', 'git:private-source'] };
  save(settings, original);
  const web = join(agent, 'npm/node_modules/pi-web-access');
  mkdirSync(web, { recursive: true });
  save(join(web, 'package.json'), { version: 'private-value' });
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./check.mjs', import.meta.url))], {
    encoding: 'utf8', env: { ...process.env, HOME: agent, PI_CODING_AGENT_DIR: '~' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pi-web-access 版本未知/);
  assert.match(result.stdout, /其他来源数（保留）： 1/);
  assert.doesNotMatch(result.stdout + result.stderr, /private-/);
  assert.equal(read(settings), JSON.stringify(original));
});

test('invalid settings never echo private input or get overwritten', () => {
  const broken = '{"packages":[private-X]}';
  writeFileSync(settings, broken);
  for (const args of [['check.mjs'], ['sync.mjs', 'model'], ['sync.mjs', '--apply', 'model']]) {
    const result = spawnSync(process.execPath, args, {
      cwd: new URL('.', import.meta.url), encoding: 'utf8', env: { HOME: agent, PI_CODING_AGENT_DIR: agent },
    });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stdout + result.stderr, /private-/);
    assert.match(result.stderr, /无效 JSON.*settings\.json/);
    assert.equal(read(settings), broken);
  }
});

test('refuse to replace a multiply linked settings file', t => {
  const alias = join(agent, 'alias.json');
  save(settings, { theme: 'local' });
  linkSync(settings, alias);
  t.after(() => rmSync(alias));
  const result = run('--apply', 'model');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /链接/);
  assert.equal(read(settings), read(alias));
});

test('preview, merge and repeat without changing unrelated settings', () => {
  const original = { packages: ['local-tool'], defaultTools: ['+grep'], theme: 'work' };
  save(settings, original);
  assert.equal(run('codemode').status, 0);
  assert.equal(read(settings), JSON.stringify(original));
  for (let i = 0; i < 2; i++) assert.equal(run('--apply', 'codemode').status, 0);
  assert.deepEqual(JSON.parse(read(settings)), { ...original, defaultTools: ['+grep', '+codemode'] });
  save(settings, { defaultTools: ['read', 'bash'] });
  assert.equal(run('--apply', 'codemode').status, 0);
  assert.deepEqual(JSON.parse(read(settings)).defaultTools, ['read', 'bash', 'codemode']);
});

test('model changes only the default provider and model, not the thinking level or tools', () => {
  const original = { defaultProvider: 'openai', defaultModel: 'other', defaultThinkingLevel: 'high', defaultTools: ['+codemode'] };
  save(settings, original);
  assert.equal(run('model').status, 0);
  assert.deepEqual(JSON.parse(read(settings)), original);
  assert.equal(run('--apply', 'model').status, 0);
  assert.deepEqual(JSON.parse(read(settings)), {
    ...original, defaultProvider: 'openai-codex', defaultModel: 'gpt-6.3-astra',
  });
  assert.match(run('model').stdout, /已一致/);
});

test('refuse conflicts, bulk writes, unconfirmed usage and unknown footer edits', () => {
  save(settings, { defaultTools: ['-codemode'] });
  assert.equal(run('--apply', 'codemode').status, 1);
  assert.equal(run('--apply', 'style', 'theme').status, 2);
  assert.equal(run('--apply', 'usage').status, 1);
  writeFileSync(footer, 'local change');
  assert.equal(run('--apply', 'footer').status, 1);
  assert.equal(read(footer), 'local change');
});

test('replay and check the patched footer', { skip: !process.env.CC_ORIGINAL }, async () => {
  const tokenRateOriginal = join(dirname(process.env.CC_ORIGINAL), 'token-rate.ts');
  copyFileSync(process.env.CC_ORIGINAL, footer);
  copyFileSync(tokenRateOriginal, tokenRate);
  const preview = run('footer');
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(read(footer), read(process.env.CC_ORIGINAL));
  assert.equal(read(tokenRate), read(tokenRateOriginal));
  const apply = run('--apply', 'footer');
  assert.equal(apply.status, 0, apply.stderr);
  assert.match(run('--apply', 'footer').stdout, /已一致/);

  // 验证 token-rate：剔除首字前等待与工具执行时间，支持多轮与中途手动停止
  const { stripTypeScriptTypes } = await import('node:module');
  const trSrc = stripTypeScriptTypes(read(tokenRate)).replace(/^export (?=function )/gm, '');
  const tr = Function(trSrc + ';return {resetTokenRate,startMessageSegment,markFirstToken,sampleTokenDelta,recordProviderUsage,pauseTokenRate,resumeTokenRate,carryTokenRate,displayTokenRate,currentTtftMs};')();
  tr.resetTokenRate(1000);
  tr.startMessageSegment(1000);
  tr.markFirstToken(3000);
  tr.sampleTokenDelta('abcd'.repeat(50), 4000);
  tr.recordProviderUsage(200, 5000, true);
  assert.equal(Math.round(tr.displayTokenRate('average')), 100);
  assert.equal(tr.currentTtftMs(), 2000);
  tr.pauseTokenRate(5000);
  tr.resumeTokenRate();
  tr.carryTokenRate();
  // 工具跑 60 小时，下一轮 prefill 等 3 秒
  tr.startMessageSegment(216_005_000);
  tr.markFirstToken(216_008_000);
  tr.sampleTokenDelta('abcd'.repeat(100), 216_009_000);
  tr.recordProviderUsage(400, 216_010_000, true);
  tr.carryTokenRate();
  assert.equal(Math.round(tr.displayTokenRate('average')), 150);
  // 下一轮生成一半手动停止（不触发 final，且停前卡住 10 秒）
  tr.startMessageSegment(216_011_000);
  tr.markFirstToken(216_012_000);
  tr.sampleTokenDelta('abcd'.repeat(100), 216_013_000);
  tr.carryTokenRate();
  assert.equal(Math.round(tr.displayTokenRate('average')), 140);
  // 下一轮还没开始思考就手动停止，不影响已有 avg
  tr.startMessageSegment(216_025_000);
  tr.carryTokenRate();
  assert.equal(Math.round(tr.displayTokenRate('average')), 140);

  // 只测试哈希校验后的纯函数，不启动模型或连接账号
  const src = stripTypeScriptTypes(read(footer));
  const part = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const events = {};
  const rate = Function('pi', 'config', 'currentTui', 'displayTokenRate', 'formatTokenRate', 'currentTtftMs',
    'let agentRunning = false;' + part('pi.on("agent_start"', 'pi.on("model_select"') +
    'return () => {' + part('const rateMode =', 'const costLabel =') + 'return rateLabel;}')(
      { on: (key, fn) => { events[key] = fn; } },
      { footerTokenRateMode: 'live', footerTokenRate: true }, null,
      mode => mode === 'live' ? 100 : 10, (n, ms, mode) => [mode, n, ms], () => 500);
  events.agent_start();
  assert.deepEqual(rate(), ['live', 100, 500]);
  events.agent_end();
  assert.deepEqual(rate(), ['average', 10, 500]);
  const [color, limits, serverConfig, figures, plugin] = Function('stripAnsi', 'formatTokenCount',
    part('const PI_DEFAULT_COMPACTION_RESERVE_TOKENS', 'function isUsingSubscription').replaceAll('export ', '') +
    part('function contextBarColor', 'let currentTui') +
    ';return [contextBarColor, contextLimits, serverConfig, contextChipFigures, colorPluginChip]')(s => s, String);
  assert.doesNotMatch(src, /apiTierHint|API [→>]/);
  const tiers = [{inputTokensAbove:272000}];
  const bar = (n, c=513369, last=null) => color(tiers, last, n, c, 872000);
  for (const [n, expected] of [[200000,'accent'],[244799,'accent'],[244800,'warning'],[272000,'warning'],
    [272001,'orange'],[400000,'orange'],[436363,'orange'],[436364,'error'],[500000,'error']]) {
    assert.equal(bar(n), expected, String(n));
  }
  assert.equal(bar(10000,513369,272000),'accent');
  assert.equal(bar(10000,513369,272001),'orange');
  assert.equal(bar(436364,513369,272001),'error');
  for (const [limit,red] of [[855616,727274],[300000,255000],[183616,156074]]) {
    assert.notEqual(bar(red-1,limit),'error');
    assert.equal(bar(red,limit),'error');
  }
  const invalid = [null,{},...[-1,0,Infinity,NaN,'1000'].map(inputTokensAbove=>({inputTokensAbove}))];
  assert.equal(color([...invalid,...tiers,{inputTokensAbove:10000}],0,10001,200000,220000),'orange');
  for (const empty of [undefined, [], invalid]) {
    for (const [n,expected] of [[7499,'accent'],[7500,'warning'],[8499,'warning'],[8500,'error']])
      assert.equal(color(empty,999999,n,10000,11000),expected);
    assert.equal(color(empty,null,8999,undefined,10000),'accent');
    assert.equal(color(empty,null,9000,undefined,10000),'error');
    assert.equal(color(empty,null,null,undefined,0),'accent');
  }

  const route = {id:'gpt-5',provider:'openai',api:'openai-responses',baseUrl:'https://api.openai.com/v1'};
  const on = {enabled:true}, off = {enabled:false};
  const get = (cfg,settings={},model=route,window=872000) => limits(window,settings,model,undefined,()=>cfg);
  assert.deepEqual(get(on),{local:855616,limit:513369});
  assert.equal(get(off).limit,855616);
  assert.equal(get(undefined).limit,855616);
  assert.equal(get(on,off).limit,513369);
  assert.deepEqual(get(off,off),{local:undefined,limit:undefined});
  assert.equal(get(on,{},route,200000).limit,110169);
  for (const change of [{id:'other'},{provider:'other'},{api:'other'},{baseUrl:'https://example.invalid'}])
    assert.equal(get(on,{}, {...route,...change},200000).limit,183616);
  const settings = {reserveTokens:30000, modelOverrides:{'openai/gpt-5':{reserveTokens:0}}};
  assert.equal(get(on,settings).local,872000);
  assert.equal(get(on,settings,{...route,id:'gpt-6'}).local,842000);
  assert.equal(get(on,{reserveTokens:-1}).local,855616);
  assert.equal(get(on,{},route,Infinity).limit,undefined);
  for (const threshold of [999,1000.1,855616,Infinity,NaN])
    assert.equal(get({...on,threshold}).limit,855616);
  for (const threshold of [1000,300000,855615]) assert.equal(get({...on,threshold}).limit,threshold);
  const custom = data => ({type:'custom',customType:'pi-codex-compaction:automatic:v1:config',data});
  const cli = ['--server-compaction','--server-compaction-threshold','300000'];
  assert.equal(get(serverConfig([],cli)).limit,300000);
  assert.equal(get(serverConfig([custom(off)],cli)).limit,855616);
  assert.equal(get(serverConfig([custom(off),custom(on)],cli)).limit,300000);
  assert.equal(get(serverConfig([custom({...on,threshold:200000})],cli)).limit,200000);
  assert.equal(get(serverConfig([],['--server-compaction-threshold=oops'])).limit,855616);
  const bridge = value => ({events:{emit:(key,q)=>{
    assert.equal(key,'pi-codex-compaction:automatic:v1:query');
    assert.equal(q.trigger,855616);
    q.reply(value);
  }}});
  for (const reply of [null,300000])
    assert.equal(limits(872000,{},route,bridge(reply),()=>assert.fail()).limit,reply??855616);

  const sample = {tokens:300000,contextWindow:872000,percent:34.4};
  for (const mode of ['window','both','compaction']) {
    const result = figures(sample,855616,mode);
    assert.equal(result.percent,mode==='window'?34.4:30000000/855616);
    assert.equal(result.limitLabel,{window:'872000',both:'855616 (872000)',compaction:'855616'}[mode]);
    assert.equal(figures(sample,undefined,mode).percent,34.4);
  }
  const usage = Function('ctx', part('const lastUsage =', 'const SESSION_STATS_TTL_MS') + 'return lastUsage()');
  const model = { provider: 'test', id: 'm' };
  const entry = { type: 'message', message: { role: 'assistant', provider: 'test', model: 'm',
    usage: { input: 1000, cacheRead: 270000, cacheWrite: 1001, output: 500 } } };
  const ctx = { model, sessionManager: { getBranch: () => [entry] } };
  assert.equal(usage(ctx).lastInput, 272001);
  ctx.sessionManager.getBranch = () => [entry, { type: 'compaction' }];
  assert.equal(usage(ctx).lastInput, null);
  assert.equal(bar(5000,513369,usage(ctx).lastInput),'accent');
  ctx.sessionManager.getBranch = () => [entry];
  ctx.model = {...model,id:'new'};
  assert.equal(usage(ctx).lastInput,null);
  ctx.model = model;
  ctx.sessionManager.getBranch = () => [entry,{type:'model_change'}];
  assert.equal(usage(ctx).lastInput,null);
  const theme = { fg: (key, value) => `<${key}>${value}`, getFgAnsi: key => `<${key}>` };
  const gauge = Function('theme','rgbColor','styleText',part('const BAR_WIDTH =','const lastUsage =') +
    'return barGauge')({...theme,getColorMode:()=> '256color'},(...v)=>v,
      (s,{fg},mode)=>'<'+mode+':'+fg.join(',')+'>'+s+'<reset>');
  assert.equal(gauge(31,'orange'),'<256color:255,140,0>███<reset><dim>░░░░░░░');
  assert.equal(gauge(31,'warning'),'<warning>███<dim>░░░░░░░');
  assert.match(src,/barGauge\(percent \?\? 0, color\) \+ theme.fg\("dim", ` \$\{pctLabel\}\/\$\{contextFigures.limitLabel\}`\),/);
  assert.match(plugin(theme, 'chatgpt plan 20% 50% 51%'), /<error>20%.*<warning>50%.*<success>51%/);
  const cache = Function('theme', 'cachePct', 'glyphs', part('const cacheLabel =', 'const rateMode =') +
    'return ' + src.match(/\[FOOTER_CACHE_KEY, (.+)\],/)[1]);
  for (const n of [0, 79, 80]) assert.equal(cache(theme, n, {}), `<${n < 80 ? 'error' : 'dim'}>${n}%`);
  assert.equal(cache(theme, null, {}), '');
});
