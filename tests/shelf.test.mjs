import assert from 'node:assert/strict';
import test from 'node:test';

class Control extends EventTarget {
  value = '';
  children = [];
  elements = {parent: new EventTarget()};
  replaceChildren(...nodes) {
    this.children = nodes;
    this.value = nodes[0]?.value ?? '';
  }
  get options() { return this.children; }
  get childNodes() { return this.children; }
  append(...nodes) { this.children.push(...nodes); }
  querySelectorAll() { return []; }
  setAttribute() {}
}

test('Inbox renders on startup and refresh completes after a range change', async t => {
  const mock = (target, key, value) => {
    const original = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, {value, configurable: true, writable: true});
    t.after(() => {
      if (original) Object.defineProperty(target, key, original);
      else delete target[key];
    });
  };
  const elements = new Map();
  const control = selector => {
    if (!elements.has(selector)) elements.set(selector, new Control());
    return elements.get(selector);
  };
  control('#fetch-days').value = '0';
  control('#fetch-source').value = 'browser';
  control('#fetch-limit-preset').value = '15';
  control('#taxonomy').value = 'person';
  control('#category-form').elements.parent = new Control();
  const values = {};
  let onChanged;
  let tabCreates=0;
  mock(globalThis, 'document', {querySelector: control, createElement: () => new Control(), createTextNode: text => text});
  mock(globalThis, 'window', new EventTarget());
  mock(globalThis, 'Option', class {
    constructor(label, value) { Object.assign(this, {label, value}); }
  });
  mock(globalThis, 'navigator', {locks: {request: async (_, callback) => callback()}});
  mock(globalThis, 'chrome', {
    permissions: {request: async () => true},
    storage: {
      onChanged: {addListener: callback => { onChanged = callback; }},
      local: {
        get: async keys => keys == null ? {...values}
          : Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, values[key]])),
        set: async changes => {
          Object.assign(values, changes);
          onChanged(changes, 'local');
        }
      }
    },
    tabs: {
      query: async () => [],
      create: async () => {tabCreates++;return {id:1};},
      get: async () => ({url: 'https://x.com/alexxubyte'}),
      remove: async () => {}
    },
    scripting: {executeScript: async () => [{result: {
      path: '/alexxubyte',
      posts: [{url: 'https://x.com/alexxubyte/status/1', text: 'Timeline fixture '.repeat(60), date: new Date().toISOString()}]
    }}]}
  });
  await import('../shelf.mjs');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(control('#count').textContent, '0 posts', control('#status').textContent);
  assert.equal(control('#custom-fetch-limit').hidden, true);
  assert.match(control('#fetch-source-note').textContent, /up to 15 posts per account.*may miss posts/);
  control('#fetch-limit-preset').value = '50';
  control('#fetch-limit-preset').dispatchEvent(new Event('change'));
  assert.equal(control('#api-setup-link').hidden, false);
  assert.match(control('#fetch-source-note').textContent, /companion and an X app token/);
  assert.match(control('#fetch-source-note').textContent, /up to 50 posts per account.*may miss posts/);
  control('#fetch-limit-preset').value = 'custom';
  control('#fetch-limit-preset').dispatchEvent(new Event('change'));
  assert.equal(control('#custom-fetch-limit').hidden, false);
  control('#fetch-limit').value = '501';
  control('#refresh').dispatchEvent(new Event('click'));
  assert.match(control('#status').textContent, /1–500/);
  control('#fetch-limit').value = '1';
  control('#person').value = 'alexxubyte';
  control('#fetch-days').value = '7';
  control('#fetch-days').dispatchEvent(new Event('change'));
  assert.equal(control('#count').textContent, '0 posts · last 7 days');
  control('#refresh').dispatchEvent(new Event('click'));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(control('#status').textContent, /1 of 1 sources refreshed · 1 new posts/);
  assert.equal(control('#count').textContent, '1 post · last 7 days');
  assert.equal(control('#refresh').disabled, false);
  const find=(node,label)=>node?.textContent===label?node:node?.children?.map(child=>find(child,label)).find(Boolean);
  const requests=tabCreates;
  const more=find(control('#records'),'Show more');
  assert.ok(more,'Long post has an inline expansion button');
  more.dispatchEvent(new Event('click'));
  const less=find(control('#records'),'Show less');
  assert.ok(less,'Expanded post stays in feed');
  assert.equal(tabCreates,requests,'Cached full text needs no X request');
  less.dispatchEvent(new Event('click'));
  assert.ok(find(control('#records'),'Show more'));
  assert.equal(tabCreates,requests);
  control('#person').value = '';
  await chrome.storage.local.set({'post:2': {url:'https://x.com/other/status/2', creators:['alexxubyte'], posts:[{id:'2', handle:'other', text:'Unselected', date:new Date().toISOString()}]}});
  await new Promise(resolve => setTimeout(resolve,20));
  assert.equal(control('#count').textContent, '1 post · last 7 days', 'Inbox excludes an unselected author even with selected-account provenance');
  const manual = control('#manual');
  const button = new Control();
  let resets = 0;
  manual.querySelector = () => button;
  manual.reset = () => { resets++; };
  manual.fields = {url:'https://x.com/example/status/123456789', topics:'test', note:'Local test'};
  mock(globalThis, 'FormData', class {
    constructor(form) { this.fields = form.fields; }
    get(key) { return this.fields[key] || ''; }
  });
  manual.dispatchEvent(new Event('submit', {cancelable:true}));
  await new Promise(resolve => setTimeout(resolve,20));
  assert.equal(control('#manual-status').textContent, 'Saved to My Feed.');
  assert.equal(values['post:123456789'].disposition, 'liked');
  assert.equal(resets, 1);
  assert.equal(button.disabled, false);
  manual.fields.url = "https://example.com/not-a-post";
  manual.dispatchEvent(new Event('submit', {cancelable:true}));
  await new Promise(resolve => setTimeout(resolve,20));
  assert.match(control('#manual-status').textContent, /Enter an individual post URL/);
  assert.equal(resets, 1);
  assert.equal(button.disabled, false);
});
