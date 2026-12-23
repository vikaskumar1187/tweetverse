import assert from 'node:assert/strict';
import test from 'node:test';
import { updateHierarchyPicker, showHierarchyPath } from '../hierarchy-picker.mjs';
class Element extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.style = {}; this.attributes = {}; this.value = ''; this.textContent = ''; }
  append(...nodes) { for (const node of nodes) { this.children.push(node); node.parentElement = this; } }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); if (this.tag === 'select') this.value = nodes[0]?.value ?? ''; }
  after(node) { const siblings = this.parentElement.children; siblings.splice(siblings.indexOf(this) + 1, 0, node); node.parentElement = this.parentElement; }
  setAttribute(key, value) { this.attributes[key] = value; }
  focus() {}
}
const walk = node => [node, ...node.children.flatMap(walk)];
const find = (node, cls, label) => walk(node).find(n => n.className?.split(' ').includes(cls) && (label === undefined || n.textContent === label));
test('hierarchy picker searches large trees and emits native selection events', t => {
  globalThis.document = { createElement: tag => new Element(tag) };
  t.after(() => { delete globalThis.document; delete globalThis.Option; });
  globalThis.Option = class { constructor(label, value) { this.textContent = label; this.value = value; } };
  const parent = new Element('div'), select = new Element('select'); parent.append(select);
  const values = Array.from({ length: 200 }, (_, i) => `Go → Topic ${i}`);
  values.push('Go → Topic 123 → Deep');
  updateHierarchyPicker(select, 'All topics', values);
  const picker = parent.children[1];
  assert.ok(find(picker, 'hierarchy-choice', 'Go'));
  assert.equal(find(picker, 'hierarchy-choice', 'Topic 123'), undefined);
  find(picker, 'hierarchy-toggle').dispatchEvent(new Event('click'));
  assert.ok(find(picker, 'hierarchy-choice', 'Topic 123'));
  const search = find(picker, 'hierarchy-search'); search.value = 'Deep'; search.dispatchEvent(new Event('input'));
  assert.ok(find(picker, 'hierarchy-choice', 'Deep'));
  assert.equal(find(picker, 'hierarchy-choice', 'Topic 124'), undefined);
  const events = []; select.addEventListener('input', () => events.push('input')); select.addEventListener('change', () => events.push('change'));
  find(picker, 'hierarchy-choice', 'Deep').dispatchEvent(new Event('click'));
  assert.equal(select.value, 'Go → Topic 123 → Deep');
  assert.deepEqual(events, ['input', 'change']);
  assert.deepEqual(find(picker, 'hierarchy-summary').children.map(n => n.textContent), ['Go', 'Topic 123', 'Deep']);
  const label = new Element('button'); label.className = 'secondary';
  showHierarchyPath(label, 'Go \u2192 Topic 123 \u2192 Deep', ' \u00d7');
  assert.deepEqual(label.children.map(n => n.textContent), ['Go', 'Topic 123', 'Deep \u00d7']);
  assert.equal(label.children[2].attributes.style, 'padding-inline-start: 20px');

});
