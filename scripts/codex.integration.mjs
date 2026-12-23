// Exercise Pi's real Responses serializers and SSE parser. All HTTP is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';

const fixture = process.env.COMPACT_FIXTURE;
const host = process.env.PI_TEST_HOST;
if (!fixture || !host) throw Error('Run via scripts/test-codex.sh');
const url = path => pathToFileURL(path).href;
const src = url(realpathSync(join(fixture, 'src'))) + '/';
registerHooks({
  resolve(specifier, ctx, next) {
    if (specifier.startsWith('@earendil-works/')) {
      return next(specifier, {...ctx, parentURL:url(join(host,'package.json'))});
    }
    if (ctx.parentURL?.startsWith(src) && specifier.startsWith('./') && specifier.endsWith('.js')) {
      return next(specifier.replace(/\.js$/, '.ts'), ctx);
    }
    return next(specifier, ctx);
  },
});
const { openaiCodexProvider } = await import('@earendil-works/pi-ai/providers/openai-codex');
const { openaiProvider } = await import('@earendil-works/pi-ai/providers/openai');
const { registerAutomaticCompaction } = await import(src + 'automatic-compaction.ts');
const { requestCodexCompaction } = await import(src + 'codex-compaction.ts');
const { normalizeContext } = await import('@earendil-works/pi-ai');

const codex = openaiCodexProvider();
const api = openaiProvider();
const pick = provider => provider.getModels().find(m => m.id === 'gpt-6.3-astra');
const account = { 'https://api.openai.com/auth': {chatgpt_account_id:'test-only'} };
const auth = {ok:true, apiKey:'fixture.' + Buffer.from(JSON.stringify(account)).toString('base64url') + '.test'};
const checkpoint = {type:'compaction', id:'c1', encrypted_content:'fake-checkpoint'};
const usage = {input_tokens:100, output_tokens:4, total_tokens:104, input_tokens_details:{cached_tokens:40}};
const done = {type:'response.output_item.done', output_index:0, item:checkpoint};
const complete = {type:'response.completed', response:{status:'completed', id:'r1', output:[], usage}};
const sse = events => new Response(events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join(''), {
  headers:{'content-type':'text/event-stream'},
});
const messages = model => normalizeContext({systemPrompt:'system',messages:[
  {role:'user',content:'remember the demo', timestamp:1},
  {role:'assistant',content:[{type:'text',text:'final reply', textSignature:'msg_fixture'}],
    api:model.api, provider:model.provider, model:model.id, timestamp:2, stopReason:'stop',
    usage:{input:1,output:1,totalTokens:2,cacheRead:0,cacheWrite:0}},
]}).messages;

function harness(t, provider=codex, respond=()=>sse([done,complete])) {
  const model=pick(provider);
  const hooks={}, flags={}, notices=[], entries=[], calls=[];
  const controller=new AbortController();
  const history=messages(model);
  const projected=history.map((message,i)=>({sourceEntry:{id:String(i),type:'message',message},messages:[message]}));
  let command, finished;
  const pi={
    events:{on:(name,fn)=>{hooks[name]=fn}},
    on:(name,fn)=>{hooks[name]=fn}, registerFlag(){}, registerCommand:(_,def)=>{command=def.handler},
    appendEntry:(customType,data)=>entries.push({type:'custom',customType,data}),
    getSettings:()=>({}), getFlag:name=>flags[name],
  };
  const ctx={
    model,hasUI:true,ui:{notify:text=>notices.push(text)},waitForIdle:async()=>{},
    modelRegistry:{getProvider:id=>id===codex.id?codex:api,getApiKeyAndHeaders:async()=>auth,isUsingOAuth:()=>true},
    sessionManager:{getBranch:()=>entries,getSessionId:()=>'session',getLeafId:()=>'leaf',
      buildSessionProjection:()=>({entries:projected,messages:history})},
    compact({customInstructions,onComplete,onError}) {
      hooks.session_before_compact({reason:'manual',customInstructions,signal:controller.signal,
        branchEntries:projected.map(e=>e.sourceEntry),preparation:{tokensBefore:9000}},ctx).then(result=>{
        finished=result;
        if (result?.compaction) onComplete(); else onError(new Error('cancelled'));
      },onError);
    },
  };
  registerAutomaticCompaction(pi);
  t.mock.method(globalThis,'fetch',async (endpoint,init)=>{
    const headers=new Headers(init.headers);
    const raw=headers.get('content-encoding')==='zstd'?zstdDecompressSync(init.body).toString():init.body;
    calls.push({endpoint:String(endpoint),body:JSON.parse(raw),redirect:init.redirect,account:headers.get('chatgpt-account-id')});
    return respond(ctx,controller);
  });
  function limit(trigger=855616) {
    let result;
    hooks['pi-codex-compaction:automatic:v1:query']({route:ctx.model,trigger,reply:n=>result=n});
    return result;
  }
  return {ctx,hooks,calls,entries,projected,notices,controller,flags,limit,command:action=>command(action,ctx),
    now:async()=>{await command('now',ctx);return finished}};
}

test('automatic threshold follows flags, branch, route, request eligibility and failure pause', async t=>{
  const {ctx,hooks,entries,flags,limit,command,calls}=harness(t);
  flags['server-compaction']=true;
  assert.equal(limit(),513369);
  flags['server-compaction-threshold']='300000';
  assert.equal(limit(),300000);
  assert.equal(limit(300000),null);
  flags['server-compaction-threshold']='999';
  assert.equal(limit(),null);
  await command('on 120000');
  await command('next');
  assert.equal(limit(),120000);
  hooks.turn_start();
  const send=extra=>hooks.before_provider_request({payload:{model:ctx.model.id,input:[],...extra}},ctx);
  await send({conversation:'skip'});
  assert.equal(limit(),null);
  assert.equal((await send()).context_management[0].compact_threshold,1000);
  assert.equal(limit(),120000);
  await hooks.turn_end({outcome:'error'},ctx);
  assert.equal(limit(),null);
  hooks.session_tree({},ctx);
  assert.equal(limit(),120000);
  await command('off');
  await command('next');
  assert.equal(limit(),null);
  entries.length=1;
  hooks.session_tree({},ctx);
  assert.equal(limit(),120000);
  ctx.model={...ctx.model,baseUrl:'https://example.invalid'};
  assert.equal(limit(),null);
  assert.equal(calls.length,0);
});

for (const provider of [api,codex]) {
  test(provider.id + ': next survives reload, skips incompatible requests and fires only once', async t=>{
    const {command,hooks,ctx,entries,calls}=harness(t,provider);
    await command('off'); await command('next');
    hooks.session_tree({},ctx); hooks.turn_start();
    const send=(extra={})=>hooks.before_provider_request({payload:{model:ctx.model.id,input:[],...extra}},ctx);
    await send({previous_response_id:'skip'});
    assert.equal(entries.at(-1).data.pending,true);
    assert.equal((await send()).context_management[0].compact_threshold,1000);
    assert.equal(entries.at(-1).data.pending,false);
    hooks.session_tree({},ctx); hooks.turn_start();
    assert.equal(await send(),undefined);
    assert.equal(calls.length,0);
  });
}

test('OpenAI still uses its standalone endpoint and preserves the complete window',async t=>{
  const output=[{role:'user',content:'text'},checkpoint];
  const h=harness(t,api,()=>Response.json({object:'response.compaction',id:'r1',output,usage}));
  const result=await h.now();
  assert.equal(h.calls.length,1,JSON.stringify(h.notices));
  assert.equal(h.calls[0].endpoint,'https://api.openai.com/v1/responses/compact');
  assert.deepEqual(result.compaction.details.replay,output);
  const {input,cacheRead,totalTokens}=result.compaction.usage;
  assert.deepEqual([input,cacheRead,totalTokens],[60,40,104]);
  await checkContinuation(h,result,api);
});

async function checkContinuation(h,result,provider) {
  const {details}=result.compaction;
  // Recreate the next projected branch and serialize the retained assistant through Pi.
  const summary='The conversation history before this point was compacted into the following summary:\n\n<summary>\n'+details.summary+'\n</summary>';
  h.projected.unshift({sourceEntry:{...result.compaction,type:'compaction'},messages:[{role:'user',content:summary}]});
  const msgs=messages(h.ctx.model);
  msgs[1]={role:'user',content:summary,timestamp:1};
  const controller=new AbortController();
  let wire;
  await provider.streamSimple(h.ctx.model,{messages:msgs},{apiKey:auth.apiKey,transport:'sse',signal:controller.signal,
    onPayload:p=>{wire=p;controller.abort();throw Error('offline')},fetch:async()=>{throw Error('unexpected')}}).result();
  const tools={type:'additional_tools',role:'developer',tools:[{type:'function',name:'read'}]};
  const continuation={type:'function_call_output',call_id:'call_1',output:'result'};
  wire.input.unshift(tools); wire.input.push(continuation);
  const payload=await h.hooks.before_provider_request({payload:wire},h.ctx);
  assert.equal(payload.input.filter(x=>x.type==='compaction').length,1);
  assert.deepEqual(payload.input.at(-1),continuation);
  assert(payload.input.includes(tools));
  assert(!JSON.stringify(payload.input).includes('final reply'));
  assert(!JSON.stringify(payload.input).includes('compaction_trigger'));
  return wire;
}

for (const provider of [api,codex]) {
  test(provider.id+': HTTP failure uses the checked credential once, without retry',async t=>{
    const h=harness(t,provider,()=>new Response('',{status:401}));
    let reads=0;
    h.ctx.modelRegistry.getApiKeyAndHeaders=async()=>++reads===1?auth:{...auth,apiKey:'different'};
    assert.equal((await h.now()).cancel,true);
    assert.equal(reads,1);
    assert.equal(h.calls.length,1);
    assert.equal(h.entries.length,0);
  });
}

test('Codex now serializes a single SSE trigger; no synthetic user turn or token double counting',async t=>{
  const h=harness(t);
  const result=await h.now();
  assert.equal(h.calls.length,1,JSON.stringify(h.notices));
  const {endpoint,body,redirect,account}=h.calls[0];
  assert.equal(endpoint,'https://chatgpt.com/backend-api/codex/responses');
  assert.equal(account,'test-only');
  assert.equal(redirect,'error');
  assert.deepEqual(body.input.at(-1),{type:'compaction_trigger'});
  assert.equal(body.input.filter(x=>x.type==='compaction_trigger').length,1);
  assert.equal(body.context_management,undefined);
  assert.equal(body.store,false);
  assert.equal(body.stream,true);
  assert(result?.compaction,JSON.stringify(h.notices));
  const {details,usage:u}=result.compaction;
  assert.equal(u.totalTokens,104);
  assert.equal(u.cacheRead,40);
  assert.equal(u.input,60);
  assert.equal(h.entries.length,0);
  assert.deepEqual(details.replay.at(-1),checkpoint);
  assert.equal(details.replay[0].role,'user');
  assert(!JSON.stringify(details).includes(auth.apiKey));

  const wire=await checkContinuation(h,result,codex);
  h.ctx.model=pick(api);
  const switched=await h.hooks.before_provider_request({payload:wire},h.ctx);
  assert(!JSON.stringify(switched??wire).includes('fake-checkpoint'));
});

test('SSE terminal alias with a complete checkpoint',async t=>{
  const h=harness(t,codex,()=>sse([{...complete,type:'response.done',response:{...complete.response,output:[checkpoint]}}]));
  assert.deepEqual((await h.now()).compaction.details.replay.at(-1),checkpoint);
});

for (const [name,respond] of Object.entries({
  'HTTP failure':()=>new Response('private-error-text',{status:500}),
  'oversized response':()=>new Response(new Uint8Array(4*1024*1024+1)),
  'account changed':ctx=>{ctx.modelRegistry.getApiKeyAndHeaders=async()=>({...auth,apiKey:'changed'});return sse([done,complete])},
  'leaf moved':ctx=>{ctx.sessionManager.getLeafId=()=>'different';return sse([done,complete])},
  'mixed response IDs':()=>sse([{type:'response.created',response:{id:'other'}},done,complete]),
  'invalid usage':()=>sse([done,{...complete,response:{...complete.response,usage:{...usage,total_tokens:500}}}]),
  'aborted':(_,controller)=>{controller.abort();return sse([done,complete])},
  'model switch':ctx=>{ctx.model=pick(api);return sse([done,complete])},
  'no checkpoint':()=>sse([complete]),
  'only added':()=>sse([{...done,type:'response.output_item.added'},complete]),
  'truncated stream':()=>sse([done]),
  'duplicate checkpoint':()=>sse([done,done,complete]),
  'different terminal checkpoint':()=>sse([done,{...complete,response:{...complete.response,output:[{...checkpoint,id:'other'}]}}]),
  'missing usage':()=>sse([done,{...complete,response:{...complete.response,usage:undefined}}]),
  'upstream returns assistant text':()=>sse([{...done,item:{type:'message',role:'assistant'}},complete]),
})) test('Codex cancels without fallback or retry: '+name,async t=>{
  const h=harness(t,codex,respond);
  assert.deepEqual(await h.now(),{cancel:true});
  assert.equal(h.calls.length,1);
  assert(!h.notices.join(' ').includes('private-error-text'));
  assert(!h.notices.join(' ').includes(auth.apiKey));
});

test('unsupported auth, base URL or pre-cancellation sends nothing',async t=>{
  const h=harness(t);
  const payload={model:h.ctx.model.id,input:[]};
  const send=()=>requestCodexCompaction(h.ctx,h.ctx.model,auth,payload,h.controller.signal);
  h.ctx.modelRegistry.isUsingOAuth=()=>false;
  await assert.rejects(send);
  h.ctx.modelRegistry.isUsingOAuth=()=>true;
  h.ctx.model={...h.ctx.model,baseUrl:'https://example.invalid'};
  await assert.rejects(send);
  h.ctx.model=pick(codex); h.controller.abort();
  await assert.rejects(send);
  assert.equal(h.calls.length,0);
});
