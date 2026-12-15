import test from 'node:test';
import assert from 'node:assert/strict';
import { createClaude, ClaudeError } from '../../lib/tracker/claude.mjs';

const TOOL = { name: 'write_story', description: 'x', input_schema: { type: 'object', properties: {} } };
const ok = (over = {}) => new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'write_story', input: { title: 'T' } }], usage: { input_tokens: 10, output_tokens: 5 }, model: 'claude-sonnet-5-5', stop_reason: 'tool_use', ...over }));
const call = (claude, extra = {}) => claude.callTool({ model: 'claude-sonnet-5-5', system: 's', user: 'u', tool: TOOL, ...extra });

test('a forced tool choice is sent by default, an automatic one on request, with effort and room for thinking', async () => {
  const bodies = [];
  const claude = createClaude({ apiKey: 'k', fetchImpl: async (_, init) => { bodies.push(JSON.parse(init.body)); return ok(); } });
  await call(claude);
  await call(claude, { toolChoice: 'auto', effort: 'low', maxTokens: 8000 });
  assert.deepEqual(bodies[0].tool_choice, { type: 'tool', name: 'write_story' });
  assert.equal(bodies[0].output_config, undefined);
  assert.deepEqual(bodies[1].tool_choice, { type: 'auto' });
  assert.deepEqual(bodies[1].output_config, { effort: 'low' });
  assert.equal(bodies[1].max_tokens, 8000);
});

test('a model that rejects forced tool choice is retried once with automatic choice', async () => {
  const bodies = [];
  const fetchImpl = async (_, init) => {
    const body = JSON.parse(init.body); bodies.push(body);
    return body.tool_choice.type === 'tool'
      ? new Response(JSON.stringify({ error: { message: 'tool_choice: type "tool" and "any" are not supported for this model.' } }), { status: 400 })
      : ok();
  };
  const r = await call(createClaude({ apiKey: 'k', fetchImpl }));
  assert.equal(r.input.title, 'T'); assert.equal(bodies.length, 2); assert.equal(bodies[1].tool_choice.type, 'auto');
});

test('other errors are not retried, and an answer without the tool says why', async () => {
  let calls = 0;
  const bad = createClaude({ apiKey: 'k', fetchImpl: async () => { calls++; return new Response(JSON.stringify({ error: { message: 'credit balance is too low' } }), { status: 400 }); } });
  await assert.rejects(() => call(bad), (e) => e instanceof ClaudeError && e.fatal && /credit/.test(e.message));
  assert.equal(calls, 1);
  const refused = createClaude({ apiKey: 'k', fetchImpl: async () => ok({ content: [{ type: 'text', text: 'no' }], stop_reason: 'refusal' }) });
  await assert.rejects(() => call(refused), /declined/);
  const cut = createClaude({ apiKey: 'k', fetchImpl: async () => ok({ content: [], stop_reason: 'max_tokens' }) });
  await assert.rejects(() => call(cut), /ran out of tokens/);
});
