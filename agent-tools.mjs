import { withParents } from './topics.mjs';
import { dispositionOf, withinView } from './feed.mjs';

import { validate, demand, schema } from './agent-schema.mjs';

export const rootOf = (row) => row.posts.find((p) => p.id === row.id);
const normalize = (text) => text.toLowerCase().replace(/\s+/g, ' ').trim();
function links(row) {
  const result = new Set();
  for (const post of row.posts)
    for (const raw of [
      ...(post.links ?? []).map((item) => item.url),
      ...(post.text.match(/https?:\/\/[^\s<>"']+/gi) ?? []),
    ]) {
      try {
        const url = new URL(raw.replace(/[.,;)\]]+$/, ''));
        if (
          !/^https?:$/.test(url.protocol) ||
          url.username ||
          url.password ||
          url.href.length > 500
        )
          continue;
        for (const key of [...url.searchParams.keys()])
          if (/^utm_|^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
        result.add(url.href);
      } catch {
        /* Ignore malformed URLs. */
      }
    }
  return [...result];
}
export function untaggedBookmarks({ records, owner }) {
  return records.filter(
    (row) =>
      owner &&
      row.bookmarkOwners?.includes(owner) &&
      !row.topics.length &&
      !['skipped', 'archived'].includes(dispositionOf(row)),
  );
}

// Each run owns its evidence sets. Never reuse a tool session across accounts or runs.
export function libraryTools({
  records,
  paths,
  owner,
  scope,
  organize = false,
  people = [],
  filters = {},
  visible = [],
}) {
  const accounts = new Map(people.map((p) => [normalize(p.handle), p.topics ?? []]));
  const categories = withParents(people.flatMap((p) => p.topics ?? []));
  const topics = withParents(paths);
  function resolve(value, options) {
    if (!value.trim()) return '';
    const term = normalize(value).replace(/\s*[>/→]\s*/g, ' → ');
    const exact = options.find((p) => normalize(p) === term);
    if (exact) return exact;
    const matches = options.filter((p) => normalize(p).split(' → ').at(-1) === term);
    demand(
      matches.length === 1,
      matches.length
        ? 'Ambiguous path. Ask which path to use: ' + matches.join(', ')
        : 'Unknown path. Use get_topic_hierarchy to check the spelling.',
    );
    return matches[0];
  }
  function restrict(rows, { topic = '', category = '', match = 'branch', source = 'all' }) {
    const branch = resolve(topic, topics),
      group = resolve(category, categories);
    const matches = (values, path) =>
      !path ||
      values.some(
        (v) =>
          normalize(v) === normalize(path) ||
          (match === 'branch' && normalize(v).startsWith(normalize(path) + ' → ')),
      );
    return rows.filter(
      (r) =>
        matches(r.topics, branch) &&
        matches(accounts.get(normalize(r.handle)) ?? [], group) &&
        (source === 'all' ||
          (source === 'saved'
            ? dispositionOf(r) === 'liked'
            : owner && r.bookmarkOwners?.includes(owner))),
    );
  }
  const parts = new Map(),
    seen = new Map(),
    checked = new Set(),
    offered = new Set();
  const saved = records.filter((r) => dispositionOf(r) === 'liked');
  const inScope = organize
    ? untaggedBookmarks({ records, owner })
    : scope === 'current'
      ? visible.filter((r) => !['skipped', 'archived'].includes(dispositionOf(r)))
      : records.filter(
          (r) =>
            !['skipped', 'archived'].includes(dispositionOf(r)) &&
            (scope === 'bookmarks'
              ? Boolean(owner && withinView(r, 'bookmarks', owner))
              : withinView(r, 'inbox', owner) ||
                withinView(r, 'xhome', owner) ||
                dispositionOf(r) === 'liked'),
        );
  const eligible = restrict(inScope, filters);
  let draft = null,
    searched = false,
    lookedUpTopics = false;
  function find_by_topic({ topic, category, match, source }) {
    demand(topic.trim() || category.trim(), 'Supply a topic or account category.');
    return searchResults(restrict(eligible, { topic, category, match, source }));
  }

  function search_tweets({ query, author, since, through }) {
    for (const date of [since, through])
      if (date)
        demand(
          /^\d{4}-\d\d-\d\d$/.test(date) &&
            Number.isFinite(Date.parse(date)) &&
            new Date(date).toISOString().startsWith(date),
          'Use a valid YYYY-MM-DD date or empty string.',
        );
    demand(!since || !through || since <= through, 'Start date must precede end date.');
    const candidates = eligible
      .filter((row) => {
        const post = rootOf(row),
          day = post.date?.slice(0, 10);
        return (
          (!author || row.handle.toLowerCase() === author.replace(/^@/, '').toLowerCase()) &&
          (!(since || through) || (day && (!since || day >= since) && (!through || day <= through)))
        );
      });
    const phrase = normalize(query);
    let found = candidates.filter((row) =>
      row.posts.some((p) => normalize(p.text).includes(phrase)),
    );
    const fallback = !found.length && phrase.includes(' ');
    if (fallback) {
      const terms = phrase.split(' ');
      found = candidates.filter((row) => {
        const text = normalize(row.posts.map((p) => p.text).join(' '));
        return terms.every((term) => text.includes(term));
      });
    }
    return searchResults(found, fallback);
  }

  function searchResults(found, fallback = false) {
    found.sort((a, b) => (rootOf(b).date || '').localeCompare(rootOf(a).date || ''));
    return {
      ...(fallback ? { match: 'All words across stored thread' } : {}),
      count: found.length,
      returned: Math.min(found.length, 20),
      results: found.slice(0, 20).map((row) => {
        seen.set(row.id, row);
        const { id, handle, date, text } = rootOf(row);
        return {
          id,
          handle,
          date,
          text: text.slice(0, 400),
          clipped: text.length > 400,
          topics: row.topics.slice(0, 5),
          categories: (accounts.get(normalize(handle)) ?? []).slice(0, 5),
          saved: dispositionOf(row) === 'liked',
          parts: row.posts.length,
        };
      }),
    };
  }
  function get_tweet_thread({ id }) {
    const { posts } = seen.get(id);
    for (const part of posts.slice(0, 10)) parts.set(part.id, part);
    return {
      rootId: id,
      coverage: 'Stored parts only',
      total: posts.length,
      parts: posts
        .slice(0, 10)
        .map((p) => ({ id: p.id, text: p.text.slice(0, 400), clipped: p.text.length > 400 })),
    };
  }
  function check_saved_tweets({ ids }) {
    return ids.map((id) => {
      const row = seen.get(id),
        urls = new Set(links(row)),
        body = normalize(rootOf(row).text);
      const matches = [];
      for (const other of new Set([...saved, ...seen.values()])) {
        if (other.id === id) continue;
        const sameText = body && body === normalize(rootOf(other).text);
        const sharedLink = urls.size && links(other).some((link) => urls.has(link));
        if (sameText || sharedLink)
          matches.push({
            id: other.id,
            match: sameText ? 'same text' : 'shared URL',
            saved: dispositionOf(other) === 'liked',
          });
        if (matches.length === 5) break;
      }
      checked.add(id);
      return { id, saved: dispositionOf(row) === 'liked', possibleRepeats: matches };
    });
  }
  function extract_resources({ ids }) {
    return ids.map((id) => ({
      id,
      links: links(seen.get(id) ?? { posts: [parts.get(id)] })
        .slice(0, 8)
        .map((url) => {
          const host = new URL(url).hostname.replace(/^www\./, '');
          const kind =
            host === 'github.com'
              ? 'Repository'
              : host === 'arxiv.org'
                ? 'Paper'
                : ['youtube.com', 'youtu.be', 'vimeo.com'].includes(host)
                  ? 'Video'
                  : 'Web';
          return { url, host, kind };
        }),
    }));
  }
  function get_topic_hierarchy({ query }) {
    lookedUpTopics = true;
    const results = topics.filter((p) => normalize(p).includes(normalize(query))).slice(0, 30);
    results.forEach((p) => offered.add(p));
    return categories.length
      ? {
          topics: results,
          accountCategories: categories
            .filter((p) => normalize(p).includes(normalize(query)))
            .slice(0, 30),
        }
      : results;
  }
  function create_reading_list({ title, ids }) {
    demand(!organize, 'This task only organizes bookmarks. Use get_topic_hierarchy.');
    demand(
      title.trim() && title.length <= 140 && !/[\r\n]/.test(title) && ids.length <= 5,
      'Use a short single-line title and 1–5 IDs.',
    );
    demand(
      ids.every((id) => checked.has(id)),
      'Call check_saved_tweets on these IDs first.',
    );
    draft = { title, ids };
    return { ...draft, status: 'Awaiting approval' };
  }
  function finish({ summary, picks }) {
    demand(
      !organize || !seen.size || lookedUpTopics,
      'Look up the available topics with get_topic_hierarchy before finishing.',
    );
    demand(
      summary.trim() && picks.length <= 5 && new Set(picks.map((p) => p.id)).size === picks.length,
      'Supply a summary and at most five unique picks.',
    );
    for (const p of picks) {
      demand(
        checked.has(p.id) && p.reason.trim(),
        'Use checked IDs with evidence. Call check_saved_tweets first.',
      );
      demand(
        !p.topic || offered.has(p.topic),
        'Call get_topic_hierarchy and use an exact path or empty string.',
      );
    }
    demand(
      !draft || JSON.stringify(draft.ids) === JSON.stringify(picks.map((p) => p.id)),
      'Match the proposed draft IDs in order.',
    );
    return { summary, picks, draft };
  }
  const handlers = {
    search_tweets,
    find_by_topic,
    get_tweet_thread,
    check_saved_tweets,
    extract_resources,
    get_topic_hierarchy,
    create_reading_list,
    finish,
  };
  return (turn) => {
    validate(turn, schema);
    const a = turn.action;
    demand(
      ['search_tweets', 'get_topic_hierarchy', 'find_by_topic'].includes(a.name) ||
        seen.size ||
        (a.name === 'finish' && searched),
      'Start with a search or hierarchy lookup.',
    );
    const refs = a.ids ?? (a.id !== undefined ? [a.id] : null);
    if (refs)
      demand(
        refs.length &&
          new Set(refs).size === refs.length &&
          refs.every((id) => seen.has(id) || (a.name === 'extract_resources' && parts.has(id))),
        'Use unique search result IDs from: ' + [...seen.keys()].join(', '),
      );
    const result = handlers[a.name](a);
    if (['search_tweets', 'find_by_topic'].includes(a.name)) searched = true;
    return result;
  };
}
