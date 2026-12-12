import {dispositionOf} from './feed.mjs';

function normalize(value = '') {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

export function findTopicRecords(records, query, kind = '', topic = '') {
  const words = normalize(query).split(' ').filter(Boolean);
  const selected = normalize(topic);
  return records.flatMap(record => {
    if (['skipped', 'archived'].includes(dispositionOf(record))) return [];
    const isThread = record.posts.length > 1;
    if ((kind === 'thread' && !isThread) || (kind === 'post' && isThread)) return [];
    const labels = record.topics.map(normalize);
    if (selected && !labels.some(label => label === selected || label.startsWith(`${selected} → `))) return [];
    const metadata = normalize([record.handle, record.note, ...labels].join(' '));
    const sections = record.posts.map(post => normalize(post.text));
    const index = sections.findIndex(section => words.length && words.every(word => section.includes(word)));
    if (words.some(word => !metadata.includes(word) && !sections.some(section => section.includes(word)))) return [];
    const exact = labels.includes(normalize(query));
    return [{record, excerpt: index > 0 ? record.posts[index].text : '', rank: exact ? 2 : index >= 0 ? 1 : 0}];
  }).sort((left, right) => right.rank - left.rank);
}

export function topicPaths(values) {
  return [...new Set(values.map(value => value.trim().replace(/\s*(?:→|>)\s*/gu, ' → ').toLowerCase()).filter(Boolean))];
}

export function inTopic(labels, topic) {
  return !topic || labels.some(label => label === topic || label.startsWith(`${topic} → `));
}

export function withParents(labels) {
  return [...new Set(labels.flatMap(label => label.includes(' → ') ? [label.split(' → ')[0], label] : [label]))].sort((left, right) => {
    const [leftParent, leftChild = ''] = left.split(' → ');
    const [rightParent, rightChild = ''] = right.split(' → ');
    return leftParent.localeCompare(rightParent) || leftChild.localeCompare(rightChild);
  });
}

export function categoryChange(entries, original, replacement) {
  const descendants = label => label === original || label.startsWith(`${original} → `);
  const rewrite = values => [...new Set(values.flatMap(label => descendants(label)
    ? replacement ? [replacement + label.slice(original.length)] : []
    : [label]))];
  const changes = {categories: rewrite(entries.categories ?? [])};
  for (const [key, record] of Object.entries(entries)) {
    if ((key.startsWith('post:') || key.startsWith('person:')) && record.topics?.some(descendants)) {
      changes[key] = {...record, topics: rewrite(record.topics)};
    }
  }
  return changes;
}
