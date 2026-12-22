import {dispositionOf} from './feed.mjs';

function normalize(value = '') {
  return String(value??'').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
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

export const maxPathDepth = 64;

export function topicPaths(values) {
  const paths = values.map(value => normalize(value).split(/\s*[→>/]\s*/u));
  if (paths.some(parts => parts.length > maxPathDepth || parts.some(part => !part))) {
    throw new Error(`Use up to ${maxPathDepth} levels with a name at every level.`);
  }
  return [...new Set(paths.map(parts => parts.join(' → ')))];
}

export function matchingCategory(query, categories) {
  const term = normalize(query);
  if (!term) return '';
  const exact = categories.find(category => normalize(category) === term);
  if (exact) return exact;
  const suggestions = categories.filter(category => {
    const label = normalize(category);
    if (label.length !== term.length) return false;
    const index = term.split('').findIndex((character, position) => character !== label[position]);
    return index >= 0 && term.slice(index + 2) === label.slice(index + 2)
      && term[index] === label[index + 1] && term[index + 1] === label[index];
  });
  return suggestions.length === 1 ? suggestions[0] : '';
}

export function childPath(parent, name) {
  const normalizedName=name.normalize('NFKC');
  if (!normalizedName.trim() || /[,→>/\u0000-\u001f]/u.test(normalizedName)) {
    throw new Error('Enter a single name without commas or path separators.');
  }
  return topicPaths([parent ? `${parent} → ${normalizedName}` : normalizedName])[0];
}

export function inTopic(labels, topic) {
  return !topic || labels.some(label => label === topic || label.startsWith(`${topic} → `));
}

export function withParents(labels) {
  return [...new Set(labels.filter(label=>typeof label==='string'&&label.trim()).flatMap(label => {
    const parts = label.split(' → ');
    return parts.map((_, index) => parts.slice(0, index + 1).join(' → '));
  }))].sort((left, right) => left.localeCompare(right));
}

export function categoryChange(entries, original, replacement, kind) {
  const descendants = label => label === original || label.startsWith(`${original} → `);
  const rewrite = values => [...new Set(values.flatMap(label => descendants(label)
    ? replacement ? [replacement + label.slice(original.length)] : []
    : [label]))];
  const tree = kind === 'post' ? 'post-topics' : 'categories';
  const changes = {[tree]: rewrite(entries[tree] ?? [])};
  for (const [key, record] of Object.entries(entries)) {
    if ((kind ? key.startsWith(kind + ':') : /^(?:post|person):/.test(key)) && record.topics?.some(descendants)) {
      changes[key] = {...record, topics: rewrite(record.topics)};
    }
  }
  return changes;
}
