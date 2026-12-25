import { metrics } from '../agent-evidence.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRunLimit, maxAgentOutput } from '../agent-budget.mjs';
import { requestFor } from '../ai-stream.mjs';
import { readPage, readRenderedPosts, XSignInRequired } from '../x-reader.mjs';

test('an unverified spending ceiling always fails closed, even for zero or invalid input', () => {
  for (const value of ['0', '0.10', '9999.99', '-1', 'NaN', '1e2']) {
    assert.throws(() => checkRunLimit(value), /No model request sent/);
  }
  assert.doesNotThrow(() => checkRunLimit(''));
});

test('OpenAI curator output is bounded independently of billing assumptions', () => {
  for (const model of ['gpt-6-luna', 'gpt-4.1-mini']) {
    const request = requestFor({provider:'openai', model}, 'fixture', 'goal', {}, 'curator');
    assert.equal(request.body.max_completion_tokens, maxAgentOutput);
  }
});

const path = '/i/bookmarks';
const url = 'https://x.com' + path;

test('profile marker nested in the navigation link identifies the account without guessing from authors', t => {
  t.after(() => { delete globalThis.document; delete globalThis.location; });
  globalThis.location = {pathname:path};
  globalThis.document = {
    querySelectorAll: () => [],
    querySelector: selector => selector.includes('AppTabBar_Profile_Link')
      ? { closest: () => ({origin:'https://x.com',pathname:'/Sample_Reader'}) } : null,
  };
  assert.equal(readRenderedPosts(true).owner, 'sample_reader');
});

for (const [label, snapshot, expected] of [
  ['signed in but timeline stalled', {owner:'reader'}, /did not display a timeline/],
  ['owner marker missing', {articleCount:1}, /Cannot verify/],
  ['explicit login screen', {signIn:true}, XSignInRequired],
  ['different account', {owner:'other'}, /account changed/],
]) {
  test('one-time bookmark refresh distinguishes ' + label, async t => {
    const actions = [];
    t.after(() => { delete globalThis.browser; });
    globalThis.browser = {
      tabs: {
        query: async () => [],
        create: async () => ({id:7}),
        get: async () => ({url}),
        update: async () => actions.push('visible'),
        remove: async () => actions.push('closed'),
      },
      scripting: {executeScript:async () => [{result:{path, posts:[], ...snapshot}}]},
    };
    await assert.rejects(readPage(url, 0, {kind:'bookmarks',requireOwner:true,owner:'reader'}), expected);
    assert.equal(actions.at(-1), 'closed');
    assert.equal(actions.includes('visible'), !snapshot.signIn && snapshot.owner !== 'other');
  });
}

test('a failed retry without usage invalidates the whole cost estimate', () => {
  const run = {provider:'openai', model:'gpt-6-luna', log:[
    { response:'{}', usage:{prompt_tokens:50, completion_tokens:10} },
    { modelError:'Interrupted' },
  ]};
  const result = metrics(run);
  assert.equal(result.modelCalls, 2);
  assert.equal(result.complete, false);
  assert.equal(result.cost, null);
});

test('foreground retry can recover a verified bookmark without reconnecting', async t => {
  t.after(() => { delete globalThis.browser; });
  let active = false;
  const post = {url:'https://x.com/fictional/status/123',text:'Fixture'};
  globalThis.browser = {
    tabs: {
      query: async () => [],
      create: async () => ({id:7}),
      get: async () => ({url,active}),
      update: async () => {active = true;},
      remove: async () => {},
    },
    scripting: {executeScript: async () => [{result:{
      path, owner:active ? 'reader' : undefined, posts:[post],
    }}]},
  };
  const result = await readPage(url, 0, {kind:'bookmarks',requireOwner:true,limit:1});
  assert.equal(result.owner, 'reader');
  assert.equal(result.posts[0].id, '123');
});
