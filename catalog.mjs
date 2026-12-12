import {extensionApi} from './webextension.mjs';
export function postLink(value) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.host)) return null;
    const match = url.pathname.match(/^\/([a-z\d_]{1,15})\/status\/(\d+)(?:\/(?:photo|video)\/\d+)?\/?$/i);
    if (!match) return null;
    const [, handle, id] = match;
    return {id, handle: handle.toLowerCase(), url: `https://x.com/${handle}/status/${id}`};
  } catch {
    return null;
  }
}

export function accountHandle(input) {
  const handle = input.trim().replace(/^@/, '').toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(handle) ? handle : null;
}

export function topicsFrom(value) {
  return [...new Set(value.split(',').map(topic => topic.trim().replace(/\s*(?:→|>)\s*/gu, ' → ').toLowerCase()).filter(Boolean))];
}

export function matches(record, query, person, topic) {
  const haystack = [record.handle, record.note, ...record.topics, ...record.posts.map(post => post.text)].join(' ').toLowerCase();
  return (!person || record.posts.some(post => post.handle === person) || record.handle === person)
    && (!topic || record.topics.includes(topic))
    && query.trim().toLowerCase().split(/\s+/).every(word => haystack.includes(word));
}

export function mergePost(previous, post) {
  if (!previous) return post;
  const keepText = !post.text || (previous.text && (
    post.truncated && !previous.truncated || post.text.length < previous.text.length && previous.text.startsWith(post.text)
  ));
  const merged = {...previous, ...post};
  if (keepText) {
    merged.text = previous.text;
    if ('truncated' in previous) merged.truncated = previous.truncated;
    else delete merged.truncated;
  }
  return merged;
}

export function mergeRecord(previous, root, posts, topics, note) {
  const mergedPosts = new Map((previous?.posts ?? []).map(post => [post.id, post]));
  for (const post of posts) {
    const existing = mergedPosts.get(post.id);
    mergedPosts.set(post.id, mergePost(existing, post));
  }
  return {
    ...previous,
    id: root.id,
    handle: root.handle,
    url: root.url,
    posts: [...mergedPosts.values()],
    topics: [...new Set([...(previous?.topics ?? []), ...topics])],
    note: note || previous?.note || '',
    savedAt: previous?.savedAt ?? new Date().toISOString()
  };
}

export const getAll = () => extensionApi().storage.local.get(null);
export const put = (key, value) => extensionApi().storage.local.set({[key]: value});
export const remove = key => extensionApi().storage.local.remove(key);

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function external(label, url) {
  const link = element('a', label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
