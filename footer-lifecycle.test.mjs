import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { specs, trial } from './scripts/patches.mjs';

const host = process.env.FUSION_PI_FIXTURE;
const originals = process.env.PIUP_ORIGINALS;

test('CC footer renders only against its own live Pi runtime, including late frames after reload',
  { skip: !host || !originals }, async () => {
    const { createExtensionRuntime, loadExtensionFromFactory } = await import(
      pathToFileURL(join(host, 'dist/core/extensions/loader.js')));
    const [path] = Object.keys(specs.footer.files);
    const files = Object.fromEntries(Object.keys(specs.footer.files).map(
      file => [file, readFileSync(join(originals, specs.footer.package, file), 'utf8')]));
    const source = trial('footer', files).files[path];
    const layout = stripTypeScriptTypes(readFileSync(join(originals, specs.footer.package,
      'extensions/feature/shell/footer-layout.ts'), 'utf8')).replace(/^export /gm, '');
    const code = stripTypeScriptTypes(source).replace(/^import\s+[^;]+;|^export \{[^;]+;/gm, '')
      .replace(/^export default function /m, 'return function ').replace(/^export /gm, '');
    const ticks = new Set();
    const register = Function('setInterval','clearInterval', `
      ${layout}
      const config = {...DEFAULT_FOOTER_CHIP_LAYOUT,enableCustomFooter:true,footerContextLimit:'window'}, stripAnsi = s => s,
        formatTokenCount = String, truncateToWidth = s => s, inputTextIndent = () => 0,
        buildMcpChip = () => '', MCP_STATUS_KEY = 'mcp', existsSync = () => false,
        createGitStatsRefresher = () => ({ refresh(){}, dispose(){} }),
        setTimeout = () => ({}), clearTimeout = () => {};
      getPiUsage = async () => null;
      ${code}
    `)(fn => { ticks.add(fn); return fn; }, fn => ticks.delete(fn));

    async function load() {
      const runtime = createExtensionRuntime();
      const queries = [];
      const bus = { emit(channel, data) { queries.push(channel); data.reply(50000); } };
      const extension = await loadExtensionFromFactory(register, process.cwd(), bus, runtime);
      runtime.getCommands = () => [];
      runtime.getSettings = () => ({});
      let footer;
      const ctx = {
        hasUI:true, cwd:'fixture', model:{provider:'test',id:'demo',contextWindow:100000},
        modelRegistry:{isUsingOAuth:()=>false,getProvider:()=>undefined},
        sessionManager:{getLeafId:()=>1,getBranch:()=>[],getEntries:()=>[],getSessionName:()=>''},
        getContextUsage:()=>({tokens:100,contextWindow:100000,percent:0.1}),
        ui:{notify(message){assert.fail(message);},setFooter(factory){
          footer = factory({requestRender(){}}, {fg:(_,s)=>s,getThinkingBorderColor:()=>s=>s},
            {onBranchChange:()=>()=>{},getGitBranch:()=>'',getExtensionStatuses:()=>new Map()});
        }},
      };
      const emit = async type => {
        for (const handler of extension.handlers.get(type) ?? []) await handler({type,reason:'reload'},ctx);
      };
      return {
        async start() { await emit('session_start'); return footer; },
        async stop() { await emit('session_shutdown'); runtime.invalidate(); },
        queries,
      };
    }

    const first = await load();
    const old = await first.start();
    assert.ok(old.render(120).length);
    assert.deepEqual(first.queries, ['pi-codex-compaction:automatic:v1:query']);
    const queued = [...ticks];
    await first.stop();
    assert.deepEqual(old.render(120), []);
    for (const tick of queued) tick();
    assert.equal(ticks.size, 0);
    const next = await load();
    const live = await next.start();
    old.dispose();
    const unused = await load();
    await unused.stop();
    assert.ok(live.render(120).length);
    assert.equal(next.queries.length, 1);
    assert.deepEqual(old.render(120), []);
    await next.stop();
    assert.equal(ticks.size, 0);
  });
