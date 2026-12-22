import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {accountHandle, matches, mergeRecord, postLink, topicsFrom} from '../catalog.mjs';
import {changeRecord, datePredicate, dispositionOf, importPost, ingest, sortNewest, starterAccountUpdates, threadPosts, withinView} from '../feed.mjs';
import {collectTimeline, normalizePosts, readPage, readRenderedPosts, readVisiblePublicPosts, XSignInRequired} from '../x-reader.mjs';

function post(id, date = '2026-12-10T00:00:00Z', handle = 'creator') {
  return {id, handle, date, url: `https://x.com/${handle}/status/${id}`, text: 'Go concurrency'};
}

test('manifest entry points and script references exist', async () => {
  const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  const manifest = JSON.parse(await read('manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  for (const origin of ['https://x.com/*', 'http://127.0.0.1/*', 'http://localhost/*',
    'https://api.openai.com/*', 'https://generativelanguage.googleapis.com/*', 'https://openrouter.ai/*']) {
    assert.ok(manifest.optional_host_permissions.includes(origin), origin);
  }
  for (const page of [manifest.action.default_popup, 'shelf.html']) {
    const html = await read(page);
    for (const [, file] of html.matchAll(/(?:src|href)="([^":]+\.(?:mjs|css|html))"/g)) await read(file);
  }
});

test('post URLs are canonicalized and unrelated or unsafe URLs are rejected', () => {
  assert.deepEqual(postLink('https://twitter.com/Creator/status/22/photo/1?s=20'),
    {id:'22', handle:'creator', url:'https://x.com/Creator/status/22'});
  for (const invalid of ['https://x.com.evil.test/a/status/1','javascript:alert(1)','https://x.com/a','http://x.com/a/status/1']) {
    assert.equal(postLink(invalid), null);
  }
});

test('imports deduplicate and preserve skip, likes, notes and thread content', () => {
  const root = post('1');
  const source = {kind:'profile',handle:'creator',topics:['go']};
  const discovered = importPost(undefined, root, source);
  assert.equal(withinView(discovered, 'inbox'), true);
  for (const disposition of ['liked', 'skipped', 'archived']) {
    const previous = {...discovered, disposition, note:'Worth keeping', posts:[root, post('2')]};
    const bookmarked = importPost(previous, {...root, text:''}, {kind:'bookmarks'});
    const refreshed = importPost(bookmarked, root, source);
    assert.equal(refreshed.disposition, disposition);
    assert.equal(refreshed.note, 'Worth keeping');
    assert.deepEqual(refreshed.creators, ['creator']);
    assert.equal(refreshed.posts.length, 2);
    assert.equal(refreshed.posts[0].text, root.text);
    assert.equal(withinView(refreshed, 'bookmarks'), true);
    assert.equal(withinView(refreshed, 'inbox'), disposition==='liked');
    assert.equal(withinView(refreshed, disposition), true);
  }
});

test('legacy saves remain readable and search filters match all terms', () => {
  const root = post('1');
  const record = mergeRecord(undefined, root, [root, post('2', root.date, 'reply')], topicsFrom(' Go, agents, go '), 'Read scheduler note');
  assert.equal(dispositionOf(record), 'liked');
  assert.equal(dispositionOf({...record, archived:true}), 'archived');
  assert.ok(matches(record, 'go scheduler', 'reply', 'agents'));
  assert.ok(!matches(record, 'go unknown', '', ''));
});

test('newest sort and suggested thread ordering use post dates', () => {
  const first = post('1', '2026-12-09T23:00:00Z');
  const second = post('2');
  assert.deepEqual([first, second].map(value => importPost(undefined, value, {kind:'bookmarks'}))
    .sort(sortNewest).map(record => record.id), ['2','1']);
  assert.deepEqual(threadPosts([second, post('3', second.date, 'another'), first], first).map(value => value.id), ['1','2']);
  assert.deepEqual(threadPosts([first, second], second).map(value => value.id), ['2']);
});

test('X DOM fixture keeps valid posts and deduplicates link-only entries', () => {
  const root = post('1');
  const article = {
    getAttribute: () => null,
    querySelectorAll(selector) {
      if (selector.startsWith('a[') || /show-more|socialContext/.test(selector)) return [];
      if (selector === 'time') return [{dateTime:root.date, closest: tag => tag.includes('[data-testid="tweet"]') ? article : {href:root.url}}];
      return [{
        closest: tag => tag.includes('[data-testid="tweet"]') ? article : null,
        textContent: 'Go concurrency',
        querySelectorAll: () => [],
        cloneNode: () => ({textContent:' Go concurrency ', querySelectorAll: () => []})
      }];
    }
  };
  globalThis.document = {querySelectorAll: () => [article]};
  try {
    assert.deepEqual(normalizePosts([{url:root.url, text:''}, ...readRenderedPosts(), {url:'https://example.com/',text:'ignored'}]), [{...root, truncated:false}]);
  } finally {
    delete globalThis.document;
  }
});

test('concurrent ingest and review preserve state across extension pages', async () => {
  const database = new Map();
  let tail = Promise.resolve();
  Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {
    locks: {request: (_name, task) => {
      const next = tail.then(task);
      tail = next.catch(() => {});
      return next;
    }}
  }});
  globalThis.chrome = {storage: {local: {
    get: async keys => Object.fromEntries([keys].flat().filter(key => database.has(key)).map(key => [key, database.get(key)])),
    set: async entries => { for (const [key, value] of Object.entries(entries)) database.set(key, value); }
  }}};
  try {
    const root = post('1');
    const [first, , third] = await Promise.all([
      ingest([root], {kind:'profile', handle:'creator', topics:['go']}),
      changeRecord(root.id, record => ({...record, disposition:'skipped'})),
      ingest([root], {kind:'bookmarks'})
    ]);
    assert.equal(first, 1);
    assert.equal(third, 0);
    assert.equal(database.size, 1);
    assert.equal(database.get('post:1').disposition, 'skipped');
    assert.equal(database.get('post:1').bookmarked, true);
  } finally {
    delete globalThis.navigator;
    delete globalThis.chrome;
  }
});

test('refresh reuses an open profile and reads its timeline during navigation', async () => {
  const url = 'https://x.com/creator';
  const root = post('1');
  const calls = [];
  globalThis.chrome = {
    tabs: {
      query: async () => [{id: 4, url}],
      get: async () => ({url, status: 'loading'})
    },
    scripting: {
      executeScript: async options => {
        calls.push(options);
        return [{result: {path: '/creator', posts: [root]}}];
      }
    }
  };
  try {
    assert.deepEqual(await readPage(url, 0), {posts: [root], empty: false});
    assert.equal(calls[0].target.tabId, 4);
    assert.deepEqual(calls[0].args, [true]);
  } finally {
    delete globalThis.chrome;
  }
});

test('refresh identifies sign-in redirects and closes only the tab it opened', async () => {
  const removed = [];
  globalThis.chrome = {
    tabs: {
      query: async () => [],
      create: async () => ({id: 6}),
      get: async () => ({url: 'https://x.com/i/flow/login', active: false}),
      remove: async id => removed.push(id)
    }
  };
  try {
    await assert.rejects(readPage('https://x.com/creator', 0), XSignInRequired);
    assert.deepEqual(removed, [6]);
  } finally {
    delete globalThis.chrome;
  }
});

test('refresh reports explicit X notices rather than treating them as an empty timeline', async () => {
  globalThis.chrome = {
    tabs: {
      query: async () => [{id: 4, url: 'https://x.com/creator'}],
      get: async () => ({url: 'https://x.com/creator'})
    },
    scripting: {
      executeScript: async () => [{result: {path: '/creator', posts: [], notice: 'This account doesn’t exist'}}]
    }
  };
  try {
    await assert.rejects(readPage('https://x.com/creator', 0), /X says: This account doesn’t exist/);
  } finally {
    delete globalThis.chrome;
  }
});

test('refresh opens the profile itself and activates its worker only when needed', async () => {
  const url = 'https://x.com/creator';
  const root = post('1');
  const operations = [];
  let active = false;
  globalThis.chrome = {
    tabs: {
      query: async options => options.active ? [{id: 3}] : [],
      create: async options => {
        operations.push(['create', options]);
        return {id: 7};
      },
      get: async () => ({url, active}),
      update: async (id, options) => {
        active = id === 7;
        operations.push(['activate', id, options]);
        if (id === 3) throw new Error('Original tab was closed');
      },
      remove: async id => operations.push(['remove', id])
    },
    scripting: {
      executeScript: async () => [{result: {path: '/creator', posts: active ? [root] : []}}]
    }
  };
  try {
    assert.deepEqual(await readPage(url, 0), {posts: [root], empty: false});
    assert.deepEqual(operations, [
      ['create', {url, active: false}],
      ['activate', 7, {active: true}],
      ['activate', 3, {active: true}],
      ['remove', 7]
    ]);
  } finally {
    delete globalThis.chrome;
  }
});

test('setup-free profile refresh keeps only the selected author and orders newest first', async () => {
  const reader = async url => {
    assert.equal(url, 'https://x.com/karpathy');
    return {posts: [
      post('1', '2026-10-10T00:00:00Z', 'karpathy'),
      post('2', '2026-12-11T00:00:00Z', 'other'),
      post('3', '2026-12-01T00:00:00Z', 'karpathy'),
      post('4', '2026-11-01T00:00:00Z', 'karpathy')
    ]};
  };
  assert.deepEqual((await readVisiblePublicPosts('karpathy', {limit: 2}, reader)).map(post => post.id), ['3', '4']);
  await assert.rejects(readVisiblePublicPosts('a/../i/bookmarks', {limit: 2}, reader), /valid X handle/);
});

test('starter accounts are added once without overwriting existing account categories', () => {
  const existing = {'ui:starter-account-added': true, categories: ['databases'],
    'person:alexxubyte': {handle: 'alexxubyte', topics: ['databases']}};
  const changes = starterAccountUpdates(existing);
  assert.deepEqual(changes.categories, ['databases', 'system design', 'go']);
  assert.equal(changes['person:alexxubyte'], undefined);
  assert.equal(changes['person:karpathy'], undefined);
  assert.deepEqual(changes['person:arpit_bhayani'].topics, ['system design']);
  assert.deepEqual(changes['person:golang'].topics, ['go']);
  assert.deepEqual(starterAccountUpdates({...existing, ...changes}), {});
  assert.deepEqual(starterAccountUpdates({})['person:karpathy'].topics, ['ai']);
});

test('reads current X articles without test IDs or time elements', async () => {
  const id = '2125779541952246039';
  const text = 'I asked Claude to populate a Civilization-style game map with real data from the US.';
  const article = {
    getAttribute: name => name === 'data-href' ? `/karpathy/status/${id}` : null,
    querySelectorAll(selector) {
      if (!selector.includes('[lang]')) return [];
      return [{
        closest: query => query.includes('[role="article"]') ? article : null,
        textContent: text,
        querySelectorAll: () => [],
        cloneNode: () => ({textContent: text, querySelectorAll: () => []})
      }];
    }
  };
  globalThis.document = {querySelectorAll: selector => selector.includes('[role="article"]') ? [article] : []};
  try {
    const posts = await readVisiblePublicPosts('karpathy', {limit: 15}, async () => ({posts: normalizePosts(readRenderedPosts())}));
    assert.equal(posts.length, 1);
    assert.equal(posts[0].id, id);
    assert.equal(posts[0].text, text);
    assert.ok(Number.isFinite(Date.parse(posts[0].date)));
    assert.equal(withinView(importPost(undefined, posts[0], {kind:'profile', handle:'karpathy'}), 'inbox'), true);
  } finally {
    delete globalThis.document;
  }
});

test('visible X metadata keeps safe links and media while incomplete refreshes preserve rich content', () => {
  const root = post('123');
  const [rich] = normalizePosts([{...root, links: [
    {label:'example', url:'https://example.com/path'}, {label:'bad', url:'javascript:alert(1)'}
  ], media: [
    {url:'https://pbs.twimg.com/media/sample.jpg', alt:'Deployment diagram'},
    {url:'https://example.com/tracker.jpg'}, {url:'https://pbs.twimg.com/media/sample.jpg'}
  ], avatar:'https://pbs.twimg.com/profile_images/sample.jpg', truncated:false}]);
  assert.deepEqual(rich.links.map(link => link.url), ['https://example.com/path']);
  assert.deepEqual(rich.media.map(image => image.url), ['https://pbs.twimg.com/media/sample.jpg']);
  const refreshed = mergeRecord({posts:[rich]}, root, [{...root, text:'Go', truncated:true}], [], '');
  assert.equal(refreshed.posts[0].text, root.text);
  assert.equal(refreshed.posts[0].truncated, false);
  assert.deepEqual(refreshed.posts[0].media, rich.media);
});

test('exact account handles are normalized locally', () => {
  assert.equal(accountHandle(' @Arpit_Bhayani '), 'arpit_bhayani');
  assert.equal(accountHandle('Karpathy'), 'karpathy');
  for (const invalid of ['Alex Xu', '@', '@@karpathy', 'x.com/karpathy', 'a/../b', 'longer_than_fifteen']) {
    assert.equal(accountHandle(invalid), null);
  }
});

test('visible refresh applies the date range before the limit', async () => {
  const ago = days => new Date(Date.now() - days * 86_400_000).toISOString();
  const reader = async () => ({posts: [post('1', ago(400)), post('2', ago(60)), post('3', ago(1)), post('4', null)]});
  const recent = await readVisiblePublicPosts('creator', {limit: 500, days: 30}, reader);
  assert.deepEqual(recent.map(item => item.id), ['3']);
  const yearly = await readVisiblePublicPosts('creator', {limit: 2, days: 365}, reader);
  assert.deepEqual(yearly.map(item => item.id), ['3', '2']);
});

test('scroll collection retains posts across virtualized timeline batches and stops at the limit', async () => {
  const batches = [[post('1'), post('2'), post('3', undefined, 'other')], [post('2'), post('4')]];
  let reads = 0;
  const result = await collectTimeline(batches[0], async () => batches[++reads], {handle: 'creator', limit: 3, cutoff: 0});
  assert.deepEqual(result.map(item => item.id), ['1', '2', '4']);
  assert.equal(reads, 1);
});

test('scroll collection stops on repeated snapshots and preserves the available posts', async () => {
  const batch = [post('1')];
  let reads = 0;
  const result = await collectTimeline(batch, async () => {
    reads++;
    return batch;
  }, {handle: 'creator', limit: 500, cutoff: 0});
  assert.equal(reads, 10);
  assert.deepEqual(result.map(item => item.id), ['1']);
});

test('Inbox range filters cached posts and intersects explicit date filters', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  const record = date => ({posts: [{date}]});
  assert.equal(datePredicate({days: 7}, now)(record('2026-12-05T11:59:00Z')), false);
  assert.equal(datePredicate({days: 30}, now)(record('2026-12-05T11:59:00Z')), true);
  assert.equal(datePredicate({days: 30, through: '2026-12-04'}, now)(record('2026-12-05T11:59:00Z')), false);
  assert.equal(datePredicate({days: 7}, now)(record('')), false);
  assert.equal(datePredicate({}, now)(record('')), true);
});

test('older pinned or out-of-order posts do not prevent discovering recent posts', async () => {
  const cutoff = Date.parse('2026-12-01T00:00:00Z');
  const older = ['1', '2', '3'].map(id => post(id, '2026-11-01T00:00:00Z'));
  const newer = post('4');
  let reads = 0;
  const result = await collectTimeline(older, async () => ++reads === 5 ? [newer] : older,
    {handle: 'creator', limit: 1, cutoff});
  assert.equal(reads, 5);
  assert.deepEqual(result.map(item => item.id), ['4']);
});

test('feed preserves dates and media through partial refresh and handles invalid rendered rows',()=>{
  const root=post('1');
  const image={url:'https://pbs.twimg.com/media/example.jpg',alt:'Image',video:false};
  const [merged]=normalizePosts([null,{url:root.url,text:root.text,date:root.date,media:[image]},
    {url:root.url,text:null,date:'not a date'}, {url:'https://example.com/',text:'ignored'}]);
  assert.equal(merged.text,root.text);
  assert.equal(merged.date,root.date);
  assert.deepEqual(merged.media,[image]);
  assert.deepEqual(normalizePosts(null),[]);
  assert.deepEqual(threadPosts([{...root,date:undefined}],{...root,date:undefined}).map(x=>x.id),['1']);
  assert.equal(postLink('https://example:password@x.com/creator/status/1'),null);
});

test('duplicate IDs in one refresh are counted once and merge partial data',async t=>{
  const db={};
  const originalChrome=globalThis.chrome;
  const originalNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  globalThis.chrome={storage:{local:{get:async keys=>Object.fromEntries(keys.map(key=>[key,db[key]])),set:async changes=>Object.assign(db,changes)}}};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async (_name,fn)=>fn()}}});
  t.after(()=>{if(originalChrome)globalThis.chrome=originalChrome;else delete globalThis.chrome;if(originalNavigator)Object.defineProperty(globalThis,'navigator',originalNavigator);else delete globalThis.navigator;});
  const root=post('1');
  assert.equal(await ingest([root,{...root,text:'',date:''}],{kind:'profile',handle:root.handle}),1);
  assert.equal(db['post:1'].posts[0].text,root.text);
  assert.equal(db['post:1'].posts[0].date,root.date);
});

test('legacy records with missing metadata remain readable and invalid records are isolated',async()=>{
  const {readStoredPost,readStoredAccount}=await import('../feed.mjs');
  const legacy=readStoredPost('post:1',{handle:'Creator',text:'Older post',posts:[{id:'2',handle:'Creator',text:'Older reply'}]});
  assert.equal(legacy.handle,'creator');
  assert.deepEqual(legacy.posts.map(item=>item.id),['1','2']);
  assert.equal(legacy.posts[0].text,'Older post');
  assert.deepEqual(legacy.topics,[]);
  assert.equal(readStoredPost('post:1',null),null);
  assert.equal(readStoredAccount({handle:'@Creator'}).handle,'creator');
});

test('capture initialization reports a browser API failure without an unhandled rejection',async t=>{
  const oldChrome=globalThis.chrome;
  const oldDocument=globalThis.document;
  const feedback={textContent:''};
  globalThis.chrome={tabs:{query:async()=>{throw Error('Test tab unavailable');}}};
  globalThis.document={querySelector:()=>feedback};
  t.after(()=>{if(oldChrome)globalThis.chrome=oldChrome;else delete globalThis.chrome;if(oldDocument)globalThis.document=oldDocument;else delete globalThis.document;});
  await import('../capture.mjs');
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(feedback.textContent,/Could not open capture.*Test tab unavailable/);
});

test('catalogue snapshots exclude AI credentials and history when listing stored keys is supported',async()=>{
  const {getCatalogueData}=await import('../catalog.mjs');
  const values={'post:1':{id:'1'},'person:creator':{handle:'creator'},'ai:credentials':{test:'private'},'ai:benchmark-results':[], 'post-topics':['go']};
  const filtered=await getCatalogueData({
    getKeys:async()=>Object.keys(values),
    get:async keys=>{assert.ok(keys.every(key=>!key.startsWith('ai:')));return Object.fromEntries(keys.map(key=>[key,values[key]]));}
  });
  assert.deepEqual(Object.keys(filtered),['post:1','person:creator','post-topics']);
});
