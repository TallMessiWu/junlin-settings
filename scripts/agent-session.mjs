// Run only in the disposable HOME created by agent.test.mjs.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';

assert.equal(process.env.PI_CODING_AGENT_DIR, join(process.cwd(), 'user'));
globalThis.fetch = () => { throw Error('offline test'); };
const entry = pathToFileURL(join(process.argv[2], 'dist/index.js'));
const sdk = name => import(import.meta.resolve(`@earendil-works/${name}`, entry));
const { ModelRuntime, ModelRegistry, SessionManager } = await sdk('pi-coding-agent');
const { createAssistantMessageEventStream } = await sdk('pi-ai');
const { default: extension } = await import(entry);
const tools = new Map();
const noop = () => {};
extension({
  events: new EventEmitter(), on: noop, appendEntry: noop, registerMessageRenderer: noop, registerEntryRenderer: noop,
  registerFlag: noop, registerCommand: noop, getThinkingLevel: () => 'off',
  registerTool: tool => tools.set(tool.name, tool),
});
const agent = tools.get('Agent');
assert.ok(agent && tools.has('get_subagent_result'));
const modelRegistry = new ModelRegistry(await ModelRuntime.create({ refreshOnCreate: false }));
let calls = 0;
modelRegistry.registerProvider('offline', {
  api: 'offline', baseUrl: 'https://example.invalid', apiKey: 'offline',
  models: [{ id: 'fixture', name: 'fixture', input: ['text'], reasoning: false, contextWindow: 64000, maxTokens: 512,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  streamSimple(model) {
    calls++;
    const stream = createAssistantMessageEventStream();
    const message = { role: 'assistant', api: model.api, model: model.id, provider: model.provider,
      content: [{ type: 'text', text: 'offline-result' }], timestamp: Date.now(), stopReason: 'stop',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { ...model.cost, total: 0 } } };
    stream.push({ type: 'done', reason: 'stop', message });
    stream.end();
    return stream;
  },
});
const ctx = { cwd: process.cwd(), getSystemPrompt: () => 'offline', isProjectTrusted: () => false, sessionManager: SessionManager.inMemory(), modelRegistry,
  model: modelRegistry.find('offline', 'fixture'), hasUI: false, ui: { notify: noop, setWidget: noop } };
assert.ok(ctx.model);
if (process.argv[3]) {
  const { workflowSession } = await import('./workflow-session.mjs');
  const summary = await workflowSession(sdk, ctx.model, tools.get('SubagentWorkflow'), process.argv[3]);
  await new Promise(resolve => process.stdout.write(JSON.stringify(summary), resolve));
  process.exit(0);
}
const { scriptedSession } = await import('./workflow-session.mjs');
const delegate = { ...agent, execute: (id, args, signal) => agent.execute(id, args, signal, noop, ctx) };
const probe = await scriptedSession(sdk, ctx.model, [delegate]);
assert.ok(probe.visible.some(tool => tool.name === 'Agent'));
for (const [index, prompt] of ['Use Agent to inspect the project.', 'Compare two independent subsystems.'].entries()) {
  probe.responses.push({ type: 'toolCall', id: `delegate-${index}`, name: 'Agent', arguments: {
    description: 'offline', prompt, subagent_type: 'Explore', run_in_background: false } });
  await probe.session.prompt(prompt);
  assert.match(JSON.stringify(probe.requests.at(-1).at(-1).content), /offline-result/);
  assert.equal(calls, index + 1);
}
// The extension keeps background timers alive after returning a result.
process.stdout.write(JSON.stringify({ parameters: agent.parameters, length: agent.description.length, calls: probe.calls }), () => process.exit(0));
