import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

// Script only the provider's choice. Use the real Pi loop and check the returned tool results.
export async function scriptedSession(sdk, model, tools) {
  const { Agent } = await sdk('pi-agent-core');
  const { createAssistantMessageEventStream } = await sdk('pi-ai');
  const calls = [];
  const requests = [];
  const session = new Agent({
    initialState: { model, tools },
    async beforeToolCall({ toolCall }) { calls.push(toolCall.name); },
    streamFn(model, context) {
      requests.push(context.messages.slice());
      const stream = createAssistantMessageEventStream();
      const next = responses.shift();
      const message = { role: 'assistant', api: model.api, model: model.id, provider: model.provider,
        content: [next ?? { type: 'text', text: 'done' }], timestamp: Date.now(), stopReason: next ? 'toolUse' : 'stop',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { ...model.cost, total: 0 } } };
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end();
      return stream;
    },
  });
  const responses = [];
  await session.prompt('What is 2 + 2?');
  assert.equal(requests.length, 1);
  assert.deepEqual(calls, []);
  const visible = requests[0][0].toolsAdded;
  return { session, responses, visible, requests, calls };
}

// Never install the real workflow executor.
export async function workflowSession(sdk, model, workflow, mode) {
  const { createReadTool } = await sdk('pi-coding-agent');
  const tool = { ...workflow, async execute() {
    return { content: [{ type: 'text', text: 'mock-result' }] };
  } };
  const { session, responses, visible, requests, calls } = await scriptedSession(sdk, model, [createReadTool(process.cwd()), tool]);
  const { description, parameters } = visible.find(t => t.name === 'SubagentWorkflow');
  assert.ok(/user.*explicit/i.test(description) && /do not call/i.test(description));
  assert.ok(/slash command/i.test(description) && /saved workflow/i.test(description));
  const path = join(process.argv[2], 'skills/workflow-authoring/SKILL.md');
  const reference = readFileSync(path, 'utf8').trim();
  const tail = reference.slice(-100);
  assert.equal(description.includes(tail), mode === 'inline');
  if (mode === 'skill') {
    assert.ok(visible.some(t => t.name === 'read'));
    assert.ok(description.includes(path) && /before writing.*read/i.test(description));
    assert.ok(!JSON.stringify(requests[0]).includes(JSON.stringify(tail).slice(1, -1)));
    responses.push({ type: 'toolCall', id: 'first', name: 'read', arguments: { path } });
  }
  responses.push({ type: 'toolCall', id: 'second', name: 'SubagentWorkflow', arguments: { script: 'export const meta = {name:"demo",description:"test"};' } });
  await session.prompt('Write and run a workflow with multiple agents.');
  if (mode === 'skill') {
    const result = requests[2].at(-1);
    assert.equal(result.toolName, 'read');
    assert.ok(result.content[0].text.includes(reference));
  }
  assert.equal(requests.at(-1).at(-1).content[0].text, 'mock-result');
  return { parameters, length: description.length, calls };
}
