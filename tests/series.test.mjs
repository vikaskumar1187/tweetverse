import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {openDatabase} from '../companion/database.mjs';
import {createPublicReader, createCompanion, createAccountSearch} from '../companion/server.mjs';
import {accountsInCategory} from '../feed.mjs';
import {findAccounts} from '../public-feed.mjs';
import {deleteLocalDraft, importLocalDrafts, listLocalDrafts, makeSeries, saveLocalDraft, seriesMarkdown} from '../series.mjs';

const post = {url:'https://x.com/creator/status/10', text:'Original text\nSecond line', date:'2026-12-11T00:00:00Z'};

test('series preserves source text, removes duplicates, and includes original links', () => {
  const draft = makeSeries('30 days of Go', 30, [post, post]);
  assert.equal(draft.posts.length, 1);
  assert.equal(draft.posts[0].text, post.text);
  assert.match(seriesMarkdown(draft), /https:\/\/x.com\/creator\/status\/10/);
  assert.match(seriesMarkdown(draft), /> Original text\n> Second line/);
  assert.throws(() => makeSeries('Go', 0, [post]), /between 1 and 365/);
});

test('SQLite drafts survive a restart and timeline caches expire', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tweetverse-test-'));
  const path = join(directory, 'test.sqlite');
  const db = openDatabase(path);
  const saved = db.saveSeries(makeSeries('Go', 3, [post]));
  db.saveTimeline('creator', [post], 10);
  db.close();
  const reopened = openDatabase(path);
  try {
    assert.deepEqual(reopened.listSeries(), [saved]);
    assert.deepEqual(reopened.getTimeline('creator', 100), [post]);
    assert.equal(reopened.getTimeline('creator', 120011), undefined);
  } finally {
    reopened.close();
    rmSync(directory, {recursive:true, force:true});
  }
});

test('public timeline uses app authentication and coalesces duplicate refreshes', async () => {
  const database = openDatabase(':memory:');
  const requests = [];
  const latest = createPublicReader('fixture-token', async (url, options) => {
    requests.push(url.pathname);
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    return Response.json(url.pathname.includes('/username/')
      ? {data:{id:'9', protected:false}}
      : {data:[{id:'10',text:post.text,created_at:post.date}]});
  }, database);
  try {
    const [first, duplicate] = await Promise.all([latest('creator'), latest('creator')]);
    assert.deepEqual(first, [post]);
    assert.deepEqual(duplicate, first);
    assert.deepEqual(await latest('creator'), first);
    assert.equal(requests.length, 2);
  } finally {
    database.close();
  }
});

test('a website cannot use the local companion to trigger X API reads', async () => {
  const handler = createCompanion(async () => assert.fail('Unexpected API request')).listeners('request')[0];
  let status;
  await handler({headers:{host:'127.0.0.1:43127', origin:'https://example.com'},method:'GET'}, {
    setHeader() {}, writeHead(value) {status=value;}, end() {}
  });
  assert.equal(status, 403);
});

test('account search passes a display name to X and returns public profile details without changing the saved list', async () => {
  const search = createAccountSearch('fixture-token', async (url, options) => {
    assert.equal(url.pathname, '/2/users/search');
    assert.equal(url.searchParams.get('query'), 'Andrej Karpathy');
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    return Response.json({data:[
      {username:'Karpathy', name:'Andrej Karpathy', description:'Researcher'},
      {username:'private_account', name:'Private', protected:true}
    ]});
  });
  const accounts = await findAccounts('Andrej Karpathy', async (url, options) => {
    assert.equal(url.pathname, '/accounts/search');
    assert.equal(options.credentials, 'omit');
    return Response.json({accounts: await search(url.searchParams.get('q'))});
  });
  assert.deepEqual(accounts.map(account => [account.handle, account.protected]), [['karpathy',false],['private_account',true]]);
});

test('category scope includes only assigned accounts and allows accounts without a category', () => {
  const people = [
    {handle:'arpit_bhayani', topics:['system design','go']},
    {handle:'karpathy', topics:['ai']},
    {handle:'other', topics:[]}
  ];
  assert.deepEqual(accountsInCategory(people,'go').map(account => account.handle), ['arpit_bhayani']);
  assert.deepEqual(accountsInCategory(people,'ai').map(account => account.handle), ['karpathy']);
  assert.deepEqual(accountsInCategory(people,''), people);
});

test('provider and draft parser failures do not expose raw messages in API responses', async () => {
  const {Readable} = await import('node:stream');
  const {createCompanion} = await import('../companion/server.mjs');
  const database = openDatabase(':memory:');
  const privateFixture = 'synthetic sensitive message';
  const handler = createCompanion(async () => { throw new Error(privateFixture); }, database).listeners('request')[0];
  async function request(url, method, body = '') {
    const input = Readable.from([Buffer.from(body)]);
    Object.assign(input, {url, method, headers: {host:'127.0.0.1:43127', 'x-tweetverse':'public-feed'}});
    let code;
    let output;
    await handler(input, {setHeader() {}, writeHead(status) { code = status; }, end(text) { output = text; }});
    assert.ok(!output.includes(privateFixture));
    return [code, JSON.parse(output).error];
  }
  try {
    assert.deepEqual(await request('/latest?handle=sample', 'GET'), [502, 'The X request failed. Try again later.']);
    assert.deepEqual(await request('/series', 'POST', privateFixture), [400, 'The draft request was not valid JSON.']);
  } finally {
    database.close();
  }
});

test('draft updates preserve identity and reject stale edits before deletion', () => {
  const database = openDatabase(':memory:');
  try {
    const original = database.saveSeries(makeSeries('Draft', '', [{...post, note:'My note'}]));
    const updated = database.updateSeries(original.id, original.updated, makeSeries('Revised', '2', [{...post, day:2}]));
    assert.equal(updated.id, original.id);
    assert.notEqual(updated.updated, original.updated);
    assert.equal(updated.posts[0].day, 2);
    assert.equal(database.updateSeries(original.id, original.updated, original), null);
    assert.equal(database.listSeries()[0].title, 'Revised');
    assert.equal(database.deleteSeries(original.id), true);
    assert.equal(database.listSeries().length, 0);
  } finally {
    database.close();
  }
});

test('file-backed drafts have owner-only permissions on POSIX', async () => {
  const {chmodSync, statSync} = await import('node:fs');
  const directory = mkdtempSync(join(tmpdir(), 'tweetverse-mode-'));
  const path = join(directory, 'drafts.sqlite');
  try {
    openDatabase(path).close();
    if (process.platform !== 'win32') {
      chmodSync(path, 0o644);
      openDatabase(path).close();
      assert.equal(statSync(path).mode & 0o777, 0o600);
    }
  } finally {
    rmSync(directory, {recursive:true, force:true});
  }
});

test('historical refresh forwards a one-year window, paginates and isolates latest from history', async () => {
  const database = openDatabase(':memory:');
  const requests = [];
  const latest = createPublicReader('fixture', async url => {
    if (url.pathname.includes('/username/')) return Response.json({data: {id: '9'}});
    requests.push(url);
    const ids = url.searchParams.has('pagination_token') ? ['2', '1'] : ['3', '2'];
    return Response.json({
      data: ids.map(id => ({id, text: 'Example', created_at: '2026-01-01T00:00:00Z'})),
      meta: url.searchParams.has('pagination_token') ? {} : {next_token: 'page2'}
    });
  }, database);
  try {
    assert.equal((await latest('example', {limit: 1})).length, 1);
    assert.equal(requests[0].searchParams.has('start_time'), false);
    const history = await latest('example', {days: 365, limit: 3});
    assert.deepEqual(history.map(post => post.url.split('/').at(-1)), ['3', '2', '1']);
    const elapsed = Date.now() - Date.parse(requests[1].searchParams.get('start_time'));
    assert.ok(elapsed >= 365 * 86400000 && elapsed < 365 * 86400000 + 61000);
    assert.equal(requests[2].searchParams.get('pagination_token'), 'page2');
    assert.equal((await latest('example', {days: 365, limit: 3})).length, 3);
    assert.equal(requests.length, 3);
  } finally {
    database.close();
  }
});

test('browser drafts save, reopen, update, delete and import without a companion', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {locks: {request: (_name, work) => work()}}});
  const entries = {'post:sample': {id:'sample'}};
  const storage = {
    get: async keys => keys == null ? structuredClone(entries) :
      Object.fromEntries([keys].flat().filter(key => key in entries).map(key => [key, structuredClone(entries[key])])),
    set: async changes => Object.assign(entries, structuredClone(changes)),
    remove: async key => { delete entries[key]; }
  };
  try {
    const first = await saveLocalDraft({title:'First', days:1, posts:[post]}, null, storage);
    assert.deepEqual(await listLocalDrafts(storage), [first]);
    const edited = await saveLocalDraft({...first, title:'Edited'}, first, storage);
    assert.equal(edited.id, first.id);
    await assert.rejects(saveLocalDraft(first, first, storage), /changed or was deleted/);
    assert.equal(await importLocalDrafts([first], storage), 0);
    assert.equal((await listLocalDrafts(storage))[0].title, 'Edited');
    const legacy = {...first, id: crypto.randomUUID()};
    assert.equal(await importLocalDrafts([legacy], storage), 1);
    assert.equal(await importLocalDrafts([legacy], storage), 0);
    await deleteLocalDraft(edited, storage);
    assert.deepEqual((await listLocalDrafts(storage)).map(draft => draft.id), [legacy.id]);
    assert.deepEqual(entries['post:sample'], {id:'sample'});
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
});
