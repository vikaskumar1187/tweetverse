import test from 'node:test';
import assert from 'node:assert/strict';
import {categoryChange, findTopicRecords, inTopic, topicPaths, withParents} from '../topics.mjs';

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
