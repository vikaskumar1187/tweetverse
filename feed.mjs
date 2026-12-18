import {extensionApi} from './webextension.mjs';
import {mergeRecord, put} from './catalog.mjs';

export const dispositionOf = record => record.disposition ?? (record.archived ? 'archived' : 'liked');

export function datePredicate({days = 0, from = '', through = ''}, now = Date.now()) {
  if (!days && !from && !through) return () => true;
  const cutoff = now - days * 86_400_000;
  return record => record.posts.some(post => {
    const date = post.date?.slice(0, 10) ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      (!days || Date.parse(post.date) >= cutoff) && (!from || date >= from) && (!through || date <= through);
  });
}

export function withinView(record, view) {
  const disposition = dispositionOf(record);
  switch (view) {
    case 'inbox': return disposition === 'new' && Boolean(record.creators?.length);
    case 'bookmarks': return Boolean(record.bookmarked);
    case 'liked': return disposition === 'liked';
    case 'favorites': return Boolean(record.favorite);
    case 'skipped': return disposition === 'skipped';
    case 'archived': return disposition === 'archived';
    default: return false;
  }
}

export function importPost(previous, post, source) {
  const record = mergeRecord(previous, post, [post], source.topics ?? [], '');
  return {
    ...record,
    bookmarked: source.kind === 'bookmarks' || Boolean(previous?.bookmarked),
    creators: [...new Set([...(previous?.creators ?? []), ...(source.handle ? [source.handle] : [])])],
    disposition: previous ? dispositionOf(previous) : 'new'
  };
}

export function sortNewest(a, b) {
  const timestamp = record => record.posts.find(post => post.id === record.id)?.date || record.savedAt;
  return timestamp(b).localeCompare(timestamp(a)) || b.savedAt.localeCompare(a.savedAt);
}

export async function ingest(posts, source) {
  return navigator.locks.request('tweetverse-catalog', async () => {
    const keys = posts.map(post => `post:${post.id}`);
    const previous = await extensionApi().storage.local.get(keys);
    const changes = Object.fromEntries(posts.map((post, index) => {
      const key = keys[index];
      return [key, importPost(previous[key], post, source)];
    }));
    if (keys.length) await extensionApi().storage.local.set(changes);
    return keys.filter(key => !previous[key]).length;
  });
}

export async function changeRecord(id, transform) {
  await navigator.locks.request('tweetverse-catalog', async () => {
    const key = `post:${id}`;
    const record = (await extensionApi().storage.local.get(key))[key];
    if (record) await put(key, transform(record));
  });
}

export function threadPosts(posts, root) {
  return posts.filter(post => post.id === root.id || (
    post.handle === root.handle && post.date && root.date && post.date >= root.date
  )).sort((a, b) => a.date.localeCompare(b.date));
}

export function accountsInCategory(accounts, category) {
  return category ? accounts.filter(account => account.topics.includes(category)) : accounts;
}

export function starterAccountUpdates(values) {
  if (values['ui:starter-accounts-v2']) return {};
  const defaults = [
    {handle: 'alexxubyte', topics: ['system design']},
    {handle: 'arpit_bhayani', topics: ['system design']},
    {handle: 'golang', topics: ['go']}
  ];
  if (!values['ui:starter-account-added']) defaults.push({handle: 'karpathy', topics: ['ai']});
  const changes = {
    'ui:starter-accounts-v2': true,
    'ui:starter-account-added': true,
    categories: [...new Set([...(values.categories ?? []), 'system design', 'go'])]
  };
  for (const account of defaults) {
    const key = `person:${account.handle}`;
    if (!values[key]) changes[key] = account;
  }
  return changes;
}
