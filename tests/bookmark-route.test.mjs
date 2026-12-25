import test from 'node:test';
import assert from 'node:assert/strict';
import { readPage, XSignInRequired } from '../x-reader.mjs';

const url = 'https://x.com/i/bookmarks';
const history = '/i/history';
const collection = { kind: 'bookmarks', requireOwner: true, owner: 'reader', limit: 1 };
const post = id => ({ url: 'https://x.com/fiction/status/' + id, text: 'Fixture' });

function fixture(t, { path = history, owner = 'reader', bookmarkView = true,
                      origin = 'https://x.com', next, signIn = false } = {}) {
  let reads = 0;
  const scrolls = [];
  t.after(() => { delete globalThis.browser; });
  globalThis.browser = {
    tabs: {
      query: async () => [],
      create: async () => ({ id: 1 }),
      get: async () => ({ url: origin + path + '?fixture=1' }),
      update: async () => {},
      remove: async () => {},
    },
    scripting: {
      executeScript: async ({args}) => {
        if (typeof args[0] === 'string') {
          scrolls.push(args[0]);
          return [];
        }
        if (bookmarkView === true) assert.deepEqual(args, [true, true]);
        reads++;
        return [{result: {path, owner, bookmarkView, signIn, posts:[post(reads)],
          ...(reads > 1 ? next : {})}}];
      },
    },
  };
  return scrolls;
}

test('bookmark refresh follows the verified history route through scrolling', async t => {
  const scrolls = fixture(t);
  const result = await readPage(url, 0, {...collection, limit:2});
  assert.deepEqual(result.posts.map(p => p.id), ['1','2']);
  assert.equal(result.owner, 'reader');
  assert.deepEqual(scrolls, [history]);
});

for (const [name, options, error] of [
  ['Likes', {bookmarkView:false}, /verify the selected Bookmarks/],
  ['unknown selection', {bookmarkView:null}, /verify the selected Bookmarks/],
  ['unrelated route', {path:'/home'}, /redirected/],
  ['history subpath', {path:'/i/history/likes'}, /redirected/],
  ['different origin', {origin:'https://fixture.invalid'}, /did not display/],
  ['login redirect', {path:'/i/flow/login'}, XSignInRequired],
  ['login form', {signIn:true}, XSignInRequired],
  ['missing owner', {owner:null}, /Cannot verify/],
  ['other owner', {owner:'other'}, /account changed/],
]) {
  test('history rejects ' + name, async t => {
    fixture(t, options);
    await assert.rejects(readPage(url, 0, collection), error);
  });
}

test('history is not an alias for a home timeline', async t => {
  fixture(t, {bookmarkView: null});
  await assert.rejects(readPage('https://x.com/home', 0, {...collection, kind:'home'}), /redirected/);
});

for (const [next, reason] of [
  [{bookmarkView:false}, 'timeline-redirected'],
  [{owner:'other'}, 'account-changed'],
  [{owner:null}, 'account-unverified'],
  [{signIn:true}, 'sign-in-required'],
]) {
  test('pagination rejects a second batch after ' + reason, async t => {
    fixture(t, {next});
    const result = await readPage(url, 0, {...collection, limit:2});
    assert.deepEqual(result.posts.map(p => p.id), ['1']);
    assert.equal(result.coverage.reason, reason);
  });
}
