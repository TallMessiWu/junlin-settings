// Only selected snippets run, with synthetic Pi events and no real provider or UI.
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

let input = '';
for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
const { key, files } = JSON.parse(input);
const results = {};
const strip = source => stripTypeScriptTypes(source).replace(/^export (?=(class|async |function |const ))/gm, '');
function tail(src, from) {
  const start = src.indexOf(from);
  if (start < 0) throw Error('snippet unavailable');
  return src.slice(start);
}
function part(src, from, to) {
  const start = src.indexOf(from);
  const end = src.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw Error('snippet unavailable');
  return src.slice(start, end);
}
function probe(label, build) {
  try {
    const source = build();
    const state = Object.create(null);
    runInNewContext(`"use strict"; (async () => { ${source} })().then(ok => globalThis.passed = ok === true, () => globalThis.passed = false)`, state,
      { timeout: 500, microtaskMode: 'afterEvaluate', contextCodeGeneration: { strings: false, wasm: false } });
    results[label] = state.passed === true;
  } catch { results[label] = false; }
}

const events = `const handlers = {}; const pi = { on: (k, fn) => handlers[k] = fn };`;
const theme = `const theme = {fg: (k,v) => '<'+k+'>'+v, getFgAnsi: k => '<'+k+'>'};`;
if (key === 'footer') {
  const f = strip(files['footer.ts']);
  probe('live-average', () => `${events}
    let agentRunning = false, currentTui = null;
    ${part(f, 'pi.on("agent_start"', 'pi.on("model_select"')}
    const config = {footerTokenRate:true, footerTokenRateMode:'live', footerTokenRateTtft:true};
    const formatTokenRate = (n,ttft,mode,show) => [n,show && ttft,mode].join('/');
    const currentTtftMs = () => 500, displayTokenRate = m => m === 'live' ? 100 : 10;
    function rate(){ ${part(f, 'const rateMode =', 'const costLabel =')} return rateLabel; }
    handlers.agent_start(); if(rate() !== '100/500/live') return false;
    handlers.agent_end(); if(rate() !== '10/500/average') return false;
    handlers.agent_start(); config.footerTokenRateMode = 'average'; return rate() === '10/500/average';`);
  probe('colors', () => `${theme}
    const stripAnsi = s => s.replace(/\\x1b\\[[0-9;]*m/g,'');
    ${part(f, 'function colorPluginChip', 'let currentTui')}
    const glyphs = {};
    function cache(cachePct) { ${part(f,'const cacheLabel =','const rateMode =')}
      return ${f.match(/\[FOOTER_CACHE_KEY, (.+)\],/)[1]}; }
    const plan = colorPluginChip(theme, 'chatgpt plan 20% 50% 51%');
    const speed = colorTokenRate(theme, 'live 128 tok/s (TTFT: 500ms)');
    const green = '\\x1b[38;2;7;193;96m▶';
    return cache(0)==='<error>0%' && cache(79.9)==='<error>79%' && cache(80)==='<dim>80%' && cache(null)===''
      && /<error>20%.*<warning>50%.*<success>51%/.test(plan) && colorPluginChip(theme,green).includes(green)
      && speed.includes('<thinkingXhigh>128 tok/s<dim> (TTFT: 500ms)');`);
  probe('context-tier', () => `
    ${part(f,'function contextBarColor','function colorPluginChip')}
    const msg = {type:'message',message:{role:'assistant',provider:'test',model:'m',usage:{input:1,cacheRead:190000,cacheWrite:10000,output:99}}};
    const branch = [msg], ctx = {model:{id:'m',provider:'test'},sessionManager:{getBranch:()=>branch}};
    ${part(f,'const lastUsage =','const SESSION_STATS_TTL_MS')}
    if(lastUsage().lastInput !== 200001) return false;
    branch.push({type:'compaction'}); if(lastUsage().lastInput !== null) return false;
    if (!${JSON.stringify(f.includes('barGauge(percent ?? 0, color)') && !f.includes('apiTierHint'))}) return false;
    return [100000,200000,272000].every(n=>{
      const color = (tokens, last=0) => contextBarColor([{inputTokensAbove:n}], last, tokens, 2*n, 3*n);
      return color(n*.9-1)==='accent' && color(n*.9)==='warning' && color(n)==='warning'
        && color(n+1)==='orange' && color(0,n+1)==='orange' && color(1.7*n)==='error'; });`);
} else if (key === 'todo') {
  probe('scroll-hide', () => `${theme}
    const t = (_, fallback) => fallback, truncateToWidth = line => line;
    const getRenderState = () => ({tasks:[{id:1, status:'pending', subject:'fixture task'}], nextId:2});
    const selectTodoCounts = () => ({completed:0, total:1}), selectHasActive = () => true,
      selectShowTaskIds = () => false, formatOverlayTaskLine = task => task.subject,
      selectOverlayLayout = state => ({visible:state.tasks, hiddenCompleted:0, truncatedTail:0});
    function check(mode, limit) {
      const getMaxWidgetLines = () => limit;
      ${strip(files['todo-overlay.ts']).replace(/^import\s+[^;]+;/gm, '')}
      let widget, redraw;
      const view = {mode, isFollowingOutput:true, viewportTop:100,
        requestRender(){ redraw = true; }, requestViewRender(){} };
      const original = view.requestViewRender;
      const overlay = new TodoOverlay();
      overlay.setUICtx({setWidget(_, factory){ widget = factory?.(view, theme); }});
      overlay.update();
      function rendered(visible) {
        const lines = widget ? widget.render(80) : [];
        if (!Array.isArray(lines)) return false;
        return visible ? lines.some(line => line.includes('fixture task')) : lines.length === 0;
      }
      const enabled = limit > 0, fullscreen = mode === 'fullscreen';
      if (!rendered(enabled)) return false;
      if (!fullscreen && view.requestViewRender !== original) return false;
      for (const following of [false, true]) {
        view.isFollowingOutput = following;
        view.viewportTop = following ? 100 : 30;
        redraw = false;
        view.requestViewRender();
        // Scroll-only frames reuse cached rows. Rendering by hand alone would mask a missing listener.
        if (fullscreen && enabled && !redraw) return false;
        if (!rendered(enabled && (!fullscreen || following))) return false;
      }
      overlay.dispose();
      return !widget && view.requestViewRender === original;
    }
    return check('fullscreen', 12) && check('inline', 12) && check('fullscreen', 0);`);
} else if (key === 'name') {
  probe('early-skill-name', () => `${events}
    const AbortController = class {signal = {aborted:false};}, crypto = {randomUUID:()=> 'id'};
    const TITLE_PROMPT='title', loadSessionNameConfig=()=>({}), resolveModel=()=>null,
      resolveTitleReasoning=()=> 'off', clampThinkingLevel=()=> 'off', diag=()=>{}, describeError=()=>'';
    ${part(strip(files['src/index.ts']),'function formatUserPromptForNaming','export default')}
    let input, name; pi.getSessionName=()=>name; pi.setSessionName=v=>name=v;
    const ctx={sessionManager:{getSessionFile:()=>true,getSessionId:()=>1,getBranch:()=>[]},model:{},
      modelRegistry:{getAll:()=>[],hasConfiguredAuth:()=>true,streamSimple:(_,p)=>{
        input=JSON.parse(p.messages[0].content).originalUserInput;
        return {result:async()=>({content:[{type:'text',text:'ok'}]})}; }}};
    registerSessionName(pi);
    const ret=handlers.before_agent_start({messageType:'user',prompt:'<skill name="demo">body</skill> args'},ctx);
    await Promise.resolve(); await Promise.resolve();
    return ret === undefined && input.includes('demo') && input.includes('args') && name==='ok';`);
  probe('title-restore', () => `
    const writes=[], writeSync=(_,s)=>writes.push(s), process={stdin:{isTTY:true},stdout:{isTTY:true},env:{},once:(_,fn)=>process.exit=fn};
    ${tail(strip(files['src/terminal-title.ts']), 'const PUSH_TITLE')}
    preserveTerminalTitle(); preserveTerminalTitle(); process.exit();
    if(writes.join('')!=='\\x1b[22;0t\\x1b[23;0t') return false;
    delete process[TITLE_SAVED]; process.env.WT_SESSION='test'; preserveTerminalTitle(); process.exit();
    return writes.length===3 && writes[2]==='\\x1b]0;\\x07';`);
} else if (key === 'compact') {
  for (const codex of [false, true]) probe(codex ? 'codex-now-next' : 'now-next', () => {
    const src = strip(files['src/automatic-compaction.ts']);
    return `${events}
      const KIND='test', CONFIG='config', ONE_SHOT='once', MIN_THRESHOLD=1000, randomUUID=()=> 'nonce';
      const performance={now:()=>1}, hybridTools=p=>p, activeCheckpoint=()=>null, identity=async()=> 'test',
        record=x=>!!x && typeof x==='object', hoistEffort=p=>p;
      ${part(src,'function supports(', 'async function identity(')}
      ${part(src,'function persistent(', 'function fallbackSummary(')}
      ${tail(src, 'function registerAutomaticCompaction(')}
      let cmd, count=0; const entries=[];
      Object.assign(pi,{events:{on:(k,fn)=>handlers.query=fn},registerFlag(){},registerCommand:(_,c)=>cmd=c.handler,getSettings:()=>({}),getFlag:()=>undefined,
        appendEntry:(_,v)=>entries.push(v.pending)});
      registerAutomaticCompaction(pi);
      const ctx={model:{provider:'openai',api:'openai-responses',baseUrl:'https://api.openai.com/v1',id:'gpt-6',contextWindow:200000},
        sessionManager:{getSessionId:()=>1,getLeafId:()=>1},waitForIdle:async()=>{},compact:o=>{count++;o.onComplete()}};
      if (${codex}) Object.assign(ctx.model,{provider:'openai-codex',api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api'});
      await cmd('now',ctx); await cmd('on 5000',ctx);
      let limit;
      const query = () => handlers.query({route:ctx.model,trigger:10000,reply:n=>limit=n});
      query(); if(limit!==5000) return false;
      await cmd('off',ctx); query(); if(limit!==null) return false;
      entries.length=0; await cmd('next',ctx); handlers.turn_start();
      const request=()=>handlers.before_provider_request({payload:{model:'gpt-6',input:[]}},ctx);
      const first=await request(), second=await request();
      return count===1 && entries.join(',')==='true,false' && first.context_management[0].compact_threshold===1000 && !second;`;
  });
  probe('codex-retention', () => `
    const Buffer={byteLength:s=>s.length}, record=x=>!!x && typeof x==='object';
    ${part(strip(files['src/codex-compaction.ts']),'function retainedText','async function requestCodexCompaction')}
    const user = {role:'user',content:'hello'};
    const kept=retainedText([user,{role:'assistant',content:'old'},{type:'function_call_output'},
      {role:'user',content:[{type:'input_image',image_url:'fixture'}]}]);
    return kept.length===1 && kept[0].content==='hello';`);
  probe('window-validation', () => `
    const MAX_BYTES=4000000, Buffer={byteLength:s=>s.length}, record=x=>!!x && typeof x==='object';
    ${part(strip(files['src/standalone-compaction.ts']),'function validCompactedWindow','function parseUsage')}
    const item={type:'compaction',id:'one',encrypted_content:'sample'};
    return validCompactedWindow([item]) && !validCompactedWindow([]) && !validCompactedWindow([{...item,encrypted_content:''}]);`);
}
process.stdout.write(JSON.stringify(results));
