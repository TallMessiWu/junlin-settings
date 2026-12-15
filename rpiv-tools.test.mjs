import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Optional integration seam: public upstream sources, no real Pi installation or TUI.
const fixture = process.env.RPIV_FIXTURE_DIR;
test('RPIV 2.16.0 注册前后 Schema 和暴露不变，直接调用 Todo 与 Ask RPC', { skip: !fixture }, async t => {
  const root = resolve(fixture);
  const manifest = pkg => JSON.parse(readFileSync(join(root, pkg, 'package.json'), 'utf8'));
  for (const pkg of ['rpiv-config', 'rpiv-todo', 'rpiv-ask-user-question']) assert.equal(manifest(pkg).version, '2.16.0');
  const home = mkdtempSync(join(realpathSync('.'), '.rpiv-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, PI_CODING_AGENT_DIR: join(home, 'pi'), XDG_CONFIG_HOME: join(home, 'xdg') };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const ui = `export class Text {} export class Container {} export class Editor {} export class Spacer {}
    export class Markdown {} export class DynamicBorder {} export const CURSOR_MARKER='', Key={},
    matchesKey=null, isKeyRelease=null, isKeyRepeat=null, getMarkdownTheme=null,
    truncateToWidth=null, visibleWidth=null, wrapTextWithAnsi=null;`;
  const { default: ts } = await import(join(root, 'node_modules/typescript/lib/typescript.js'));
  const hooks = registerHooks({ load(url, context, next) {
    if (!url.endsWith('.ts')) return next(url, context);
    const source = ts.transpile(readFileSync(new URL(url), 'utf8'), {
      module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
    });
    return { shortCircuit: true, format: 'module', source };
  }, resolve(id, context, next) {
    if (id === '@earendil-works/pi-tui' || id === '@earendil-works/pi-coding-agent') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(ui) };
    }
    if (id === '@juicesharp/rpiv-config') return next(join(root, 'rpiv-config/index.ts'), context);
    return next(id, context);
  } });
  t.after(() => hooks.deregister());
  const { registerTodoTool } = await import(join(root, 'rpiv-todo/todo.ts'));
  const { registerAskUserQuestionTool } = await import(join(root, 'rpiv-ask-user-question/ask-user-question.ts'));
  const tools = {}, original = {};
  const pi = { registerTool(tool) { tools[tool.name] = tool; }, appendEntry() {}, events: { on() {}, emit() {} } };
  for (const [key, name, register] of [['todo', 'todo', registerTodoTool], ['ask', 'ask_user_question', registerAskUserQuestionTool]]) {
    const pkg = 'rpiv-' + name.replaceAll('_', '-');
    const dir = join(process.env.PI_CODING_AGENT_DIR, 'npm/node_modules/@juicesharp', pkg);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest(pkg)));
    writeFileSync(join(dir, 'index.ts'), readFileSync(join(root, pkg, 'index.ts')));
    register(pi);
    const before = original[name] = tools[name];
    execFileSync(process.execPath, [fileURLToPath(new URL('./sync.mjs', import.meta.url)), '--apply', key], { env, cwd: home });
    register(pi);
    const after = tools[name];
    assert.deepEqual(after.parameters, before.parameters);
    assert.equal(after.exposure, before.exposure);
    const size = tool => tool.description.length + tool.promptGuidelines.join('').length;
    assert.ok(size(after) < size(before));
    t.diagnostic(`${name}: ${size(before)} → ${size(after)} chars`);
  }
  await exercise(original, 'original');
  await exercise(tools, 'stage1');
});

async function exercise(tools, sessionId) {
  const ctx = { sessionManager: { getSessionId: () => sessionId }, mode: 'rpc', hasUI: true,
    ui: { select(title, choices) { assert.match(title, /example/); return choices[0]; }, input: () => '1,2; custom' } };
  const call = (name, params) => tools[name].execute('test', params, undefined, undefined, ctx);
  const todo = args => call('todo', args);
  await todo({ action: 'create', subject: 'Run tests' });
  await todo({ action: 'update', id: 1, status: 'in_progress', activeForm: 'testing' });
  const run = async check => {
    if (await check()) await todo({ action: 'update', id: 1, status: 'completed' });
    else await todo({ action: 'create', subject: 'Fix tests' });
  };
  await run(() => false);
  const list = await todo({ action: 'list' });
  assert.deepEqual(list.details.tasks.map(x => x.status), ['in_progress', 'pending']);
  const options = [{ label: 'A (Recommended)', description: 'Fast' }, { label: 'B', description: 'Small' }];
  const questions = [
    { question: 'Layout?', header: 'Layout', multiSelect: false, options: [{ ...options[0], preview: 'example' }, options[1]] },
    { question: 'Features?', header: 'Features', multiSelect: true, options },
  ];
  const result = await call('ask_user_question', { questions });
  assert.equal(result.details.answers[0].answer, options[0].label);
  assert.match(JSON.stringify(result.details.answers[1]), /custom/);
  for (const invalid of [options.slice(1), [...options, ...options, options[0]], [{ ...options[0], label: 'Other' }, options[1]]]) {
    const rejected = await call('ask_user_question', { questions: [{ ...questions[0], options: invalid }] });
    assert.ok(rejected.details.error);
  }
}
