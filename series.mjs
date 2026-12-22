import {extensionApi} from './webextension.mjs';
import {postLink,storageSnapshot} from './catalog.mjs';

export function makeSeries(title, days, posts, introduction = '') {
  const name = String(title ?? '').trim();
  if (!name || name.length > 140 || /[\r\n]/.test(name)) throw new Error('Enter a series title of up to 140 characters.');
  const count = days == null || days === '' ? null : Number(days);
  if (count !== null && (!Number.isInteger(count) || count < 1 || count > 365)) throw new Error('Enter a series length between 1 and 365 days.');
  if (!Array.isArray(posts) || posts.length < 1 || posts.length > 100) throw new Error('Choose between 1 and 100 posts for the series.');
  const unique = new Map();
  for (const post of posts) {
    const link = postLink(post?.url ?? '');
    if (!link || typeof post.text !== 'string' || post.text.length > 30000) throw new Error('A selected post has an invalid link or text.');
    const day = post.day == null || post.day === '' ? null : Number(post.day);
    if (day !== null && (count === null || !Number.isInteger(day) || day < 1 || day > count)) {
      throw new Error('An entry day must be within the planned series length.');
    }
    if (typeof post.note === 'string' && post.note.length > 5000) throw new Error('Keep each source note under 5,000 characters.');
    if (!unique.has(link.id)) unique.set(link.id, {...link, day, note: typeof post.note === 'string' ? post.note.trim() : '', text: post.text, date: typeof post.date === 'string' ? post.date.slice(0, 32) : ''});
  }
  if (typeof introduction !== 'string' || introduction.length > 10000) throw new Error('Keep the introduction under 10,000 characters.');
  return {title: name, days: count, introduction: introduction.trim(), posts: [...unique.values()]};
}

export function seriesMarkdown(series) {
  const escape = text => text.replace(/[&<>"`*_\[\]~|\\]/g, match =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[match] ?? '\\' + match));
  return [
    '# ' + escape(series.title),
    series.days ? `${series.days}-day series · ${series.posts.length} source posts` : `${series.posts.length} source posts`,
    series.introduction && escape(series.introduction),
    ...series.posts.map(post => [
      post.day && `## Day ${post.day}`,
      post.note && escape(post.note),
      `[@${post.handle}](${post.url})${post.date ? ' · ' + escape(post.date.slice(0, 10)) : ''}`,
      post.text ? post.text.split(/\r?\n/).map(line => '> ' + escape(line)).join('\n') : '*Original link only.*'
    ].filter(Boolean).join('\n\n'))
  ].filter(Boolean).join('\n\n') + '\n';
}

const draftPrefix = 'draft:';

export async function listLocalDrafts(storage = extensionApi().storage.local) {
  return Object.entries(await storageSnapshot(storage,key=>key.startsWith(draftPrefix)))
    .filter(([key]) => key.startsWith(draftPrefix))
    .map(([, draft]) => draft)
    .sort((left, right) => right.updated.localeCompare(left.updated));
}

export function saveLocalDraft(draft, previous = null, storage = extensionApi().storage.local) {
  return navigator.locks.request('tweetverse-drafts', async () => {
    const id = previous?.id ?? crypto.randomUUID();
    const key = draftPrefix + id;
    if (previous) {
      const current = (await storage.get(key))[key];
      if (!current || current.updated !== previous.updated) throw new Error('This draft changed or was deleted elsewhere. Export your edits or reopen the draft.');
    }
    const previousTime = previous ? Date.parse(previous.updated) : 0;
    const updated = new Date(Math.max(Date.now(), previousTime + 1)).toISOString();
    const saved = {...makeSeries(draft.title, draft.days, draft.posts, draft.introduction), id, updated};
    await storage.set({[key]: saved});
    return saved;
  });
}

export function deleteLocalDraft(draft, storage = extensionApi().storage.local) {
  return navigator.locks.request('tweetverse-drafts', async () => {
    const key = draftPrefix + draft.id;
    const current = (await storage.get(key))[key];
    if (!current || current.updated !== draft.updated) throw new Error('This draft changed or was deleted elsewhere. Reload saved drafts.');
    await storage.remove(key);
  });
}

export function importLocalDrafts(drafts, storage = extensionApi().storage.local) {
  return navigator.locks.request('tweetverse-drafts', async () => {
    if (!Array.isArray(drafts)) throw new Error('The companion did not return a draft list.');
    const entries = Object.fromEntries(drafts.map(draft => {
      if (!/^[0-9a-f-]{36}$/i.test(draft.id)) throw new Error('A companion draft has an invalid ID.');
      const value = makeSeries(draft.title, draft.days, draft.posts, draft.introduction);
      const updated = Number.isFinite(Date.parse(draft.updated)) ? new Date(draft.updated).toISOString() : new Date().toISOString();
      return [draftPrefix + draft.id, {...value, id: draft.id, updated}];
    }));
    const keys = Object.keys(entries);
    if (!keys.length) return 0;
    const current = await storage.get(keys);
    for (const key of keys) if (current[key]) delete entries[key];
    if (Object.keys(entries).length) await storage.set(entries);
    return Object.keys(entries).length;
  });
}
