import test from 'node:test';
import assert from 'node:assert/strict';
import {categoryChange, childPath, findTopicRecords, inTopic, matchingCategory, topicPaths, withParents} from '../topics.mjs';

const records = [
  {id:'1', handle:'ada', topics:['go → concurrency'], posts:[{text:'Bounded workers'}, {text:'Use backpressure when the queue fills.'}], disposition:'liked'},
  {id:'2', handle:'max', topics:[], note:'Go concurrency example', posts:[{text:'Backpressure'}], disposition:'new'},
  {id:'3', handle:'old', topics:['go → concurrency'], posts:[{text:'Backpressure'}], disposition:'archived'},
  {id:'4', handle:'skip', topics:['go → concurrency'], posts:[{text:'Backpressure'}], disposition:'skipped'}
];
test('topic search finds continuation text and shows the matching excerpt', () => {
  const results = findTopicRecords(records, ' BACKPRESSURE ', 'thread', 'go');
  assert.deepEqual(results.map(hit => [hit.record.id, hit.excerpt]), [['1', 'Use backpressure when the queue fills.']]);
  assert.deepEqual(findTopicRecords(records, 'backpressure', 'post').map(hit => hit.record.id), ['2']);
});

test('exact tags rank above notes and searchable text while omitted posts stay hidden', () => {
  assert.deepEqual(findTopicRecords(records, 'go → concurrency').map(hit => hit.record.id), ['1']);
  assert.deepEqual(findTopicRecords(records, '', '', 'go').map(hit => hit.record.id), ['1']);
});

test('categories normalize input, include children, and distinguish similar names', () => {
  const tags = topicPaths(['GO>Concurrency', 'go → concurrency', 'Go Tools']);
  assert.deepEqual(withParents(tags), ['go', 'go → concurrency', 'go tools']);
  assert.equal(inTopic(tags, 'go'), true);
  assert.equal(inTopic(['go tools'], 'go'), false);
});

test('rename moves links in one write; deletion preserves posts and unrelated links', () => {
  const entries = {
    categories: ['go', 'go → concurrency', 'system design'],
    'post:1': {topics: ['go → concurrency', 'system design'], note: 'Keep'},
    'person:ada': {topics: ['go', 'system design']},
    'post:2': {topics: ['go tools']}
  };
  const renamed = categoryChange(entries, 'go', 'golang');
  assert.deepEqual(renamed['post:1'].topics, ['golang → concurrency', 'system design']);
  assert.deepEqual(renamed['person:ada'].topics, ['golang', 'system design']);
  assert.equal(renamed['post:2'], undefined);
  const removed = categoryChange({...entries, ...renamed}, 'golang', '');
  assert.deepEqual(removed['post:1'], {topics: ['system design'], note: 'Keep'});
  assert.deepEqual(removed.categories, ['system design']);
});

test('nested paths include all ancestors and match descendants without matching siblings', () => {
  const labels = topicPaths(['Lang/Go/Interfaces', 'Lang > Go > Interfaces']);
  assert.deepEqual(withParents(labels), ['lang', 'lang → go', 'lang → go → interfaces']);
  assert.equal(inTopic(labels, 'lang → go'), true);
  assert.equal(inTopic(labels, 'lang → rust'), false);
  assert.throws(() => topicPaths([Array(65).fill('a').join('/')]), /up to 64 levels/);
});

test('post topic edits leave the matching account category alone', () => {
  const entries = {
    categories: ['go'],
    'post-topics': ['go'],
    'person:ada': {topics: ['go']},
    'post:1': {topics: ['go → interfaces']}
  };
  assert.deepEqual(categoryChange(entries, 'go', 'golang', 'post'), {
    'post-topics': ['golang'],
    'post:1': {topics: ['golang → interfaces']}
  });
});

test('inline and sidebar topic names create the same nested path', () => {
  assert.equal(childPath('lang → go', ' Interfaces '), 'lang → go → interfaces');
  assert.equal(childPath('', 'Systems'), 'systems');
  assert.throws(() => childPath('lang', 'Go/Interfaces'), /single name/);
  assert.throws(() => childPath(Array(64).fill('a').join(' → '), 'i'), /up to 64 levels/);
});

test('empty post searches can suggest the intended account category', () => {
  assert.equal(matchingCategory('system deisgn', ['system design', 'go']), 'system design');
  assert.equal(matchingCategory(' SYSTEM DESIGN ', ['system design']), 'system design');
  assert.equal(matchingCategory('system', ['system design']), '');
});

test('normalized separators cannot create unintended nested topic names',()=>{
  assert.throws(()=>childPath('go','Interfaces／Methods'),/single name/);
  assert.throws(()=>childPath('go','Interfaces，Methods'),/single name/);
  assert.throws(()=>childPath('go','Interfaces\u0000Methods'),/single name/);
});
