import {withinView} from './feed.mjs';

export const cacheLimits = 'My accounts cache only · newest 10 matching roots per account. Post dates may be inferred from IDs. Last successful sync unknown. Missing or truncated posts are possible. No matches does not mean no activity.';

// Input is the shelf's normalized catalogue, never the filtered/paginated UI.
export function cachedPosts(records, plan) {
  if (!Array.isArray(records)) throw Error('My accounts cache unavailable. Reopen the shelf and try again.');
  const coverage = [], posts = new Map();
  for (const handle of plan.handles) {
    const matches = new Map();
    let newest = null, invalid = 0;
    for (const row of records) {
      if (row.handle !== handle || !withinView(row,'inbox') || !row.creators.includes(handle) || row.archived) continue;
      const root = row.posts.find(p => p.id === row.id);
      if (!root || root.handle !== handle || root.reposted) continue;
      const {id, text, date} = root;
      const time = typeof date === 'string' ? Date.parse(date) : NaN;
      if (!Number.isFinite(time) || typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id) ||
          typeof text !== 'string' || !text.trim()) {
        invalid++;
        continue;
      }
      if (time > plan.end) continue;
      newest = Math.max(newest ?? time, time);
      if (time < plan.start || posts.has(id)) continue;
      matches.set(id, {id, handle, text, date:new Date(time).toISOString(), url:'https://x.com/' + handle + '/status/' + id});
    }
    const batch = [...matches.values()].sort((a,b) => b.date.localeCompare(a.date)).slice(0,10);
    batch.forEach(post => posts.set(post.id,post));
    coverage.push({handle, newestCachedPost:newest === null ? null : new Date(newest).toISOString(),
      invalid, matched:matches.size, count:batch.length, omitted:matches.size - batch.length});
  }
  return {posts, coverage};
}
