import test from 'node:test';
import assert from 'node:assert/strict';
import { smokeProvider } from '../benchmarks/session-2/smoke.mjs';

const answer = JSON.stringify({
  summary: 'Channels coordinate work.', keyPoints: ['Communication'], practicalRelevance: 'Coordinate goroutines.',
  topicSuggestions: [{ kind: 'new', topicId: '', name: 'go', parentId: '' }]
});
function response(provider, content) {
  const frame = provider === 'openai' ? { choices: [{ delta: { content } }] } : { candidates: [{ content: { parts: [{ text: content }] } }] };
  return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { status: 200 });
}
for (const provider of ['openai', 'gemini']) {
  test(`${provider} smoke sends one capped synthetic request`, async () => {
    let calls = 0;
    const fetcher = async (url, init) => {
      calls++;
      const body = JSON.parse(init.body);
      assert.equal(provider === 'openai' ? body.max_completion_tokens : body.generationConfig.maxOutputTokens, 1000);
      assert.match(url, provider === 'openai' ? /^https:\/\/api\.openai\.com\// : /^https:\/\/generativelanguage\.googleapis\.com\//);
      return response(provider, answer);
    };
    assert.deepEqual(await smokeProvider({ provider, model: 'fixture-model', key: 'fixture-key', fetcher }), { attempts: 1 });
    assert.equal(calls, 1);
  });
}
test('invalid analysis does not cause a second network request', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return response('openai', '{}'); };
  await assert.rejects(smokeProvider({ provider: 'openai', model: 'fixture-model', key: 'fixture-key', fetcher }));
  assert.equal(calls, 1);
});

test('discovery sorts priced models before one capped analysis', async () => {
  const { discoverAndSmoke } = await import('../benchmarks/session-2/discover-smoke.mjs');
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push(url);
    if (calls.length === 1) return Response.json({ data: [{ id: 'gpt-6.1-terra' }, { id: 'gpt-6-luna' }] });
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'gpt-6-luna');
    assert.equal(body.max_completion_tokens, 1000);
    return response('openai', answer);
  };
  const result = await discoverAndSmoke('fixture-key', fetcher);
  assert.equal(result.model, 'gpt-6-luna');
  assert.equal(calls.length, 2);
});

test('discovery stops before analysis when the verified model is unavailable', async () => {
  const { discoverAndSmoke } = await import('../benchmarks/session-2/discover-smoke.mjs');
  let calls = 0;
  const fetcher = async () => { calls++; return Response.json({ data: [{ id: 'gpt-6.1-terra' }] }); };
  await assert.rejects(discoverAndSmoke('fixture-key', fetcher), /unavailable/);
  assert.equal(calls, 1);
});