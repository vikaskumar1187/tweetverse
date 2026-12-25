// X timestamps are sent as whole UTC seconds. Never round outside the approved
// interval. End inclusivity is uncertain, so disclose the last-second gap.
const numeric = id => typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id);
const utc = time => new Date(time).toISOString().replace('.000','');

export async function timeline(handle, start, end, get, describe, now = Date.now(), signal) {
  if (!/^[a-z0-9_]{1,15}$/.test(handle) || !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) || start >= end || end > now ||
      end - start > 365 * 86400000 || end < now - 1800000) {
    throw Error('Invalid account or UTC window.');
  }
  const lower = Math.ceil(start / 1000) * 1000;
  const upper = Math.floor(end / 1000) * 1000;
  const posts = [];
  const issues = new Set();
  let pages = 0;
  let received = 0;
  const result = message => {
    if (message) issues.add(message);
    return {handle, posts, pages, received, issue:[...issues].join(' ')};
  };
  if (lower >= upper) return result('Window too short for whole-second bounds.');
  if (lower !== start || upper !== end) issues.add('Fractional boundary seconds omitted.');
  try {
    signal?.throwIfAborted();
    const user = await get('/2/users/by/username/' + handle + '?user.fields=protected');
    signal?.throwIfAborted();
    const account = user.data;
    if (user.errors?.length || !numeric(account?.id) || account.username?.toLowerCase() !== handle)
      return result('Could not verify this handle.');
    if (account.protected) return result('Protected account.');
    const params = new URLSearchParams({
      exclude:'retweets', max_results:'5', 'tweet.fields':'author_id,created_at',
      start_time:utc(lower), end_time:utc(upper)
    });
    const seen = new Set();
    while (pages < 2) {
      signal?.throwIfAborted();
      const page = await get('/2/users/' + account.id + '/tweets?' + params);
      signal?.throwIfAborted();
      const rows = page.data ?? (page.meta?.result_count === 0 ? [] : null);
      if (page.errors?.length) issues.add('X returned partial errors.');
      if (!Array.isArray(rows) || rows.length > 5 || !page.meta)
        return result('Unreadable timeline page.');
      pages++;
      received += rows.length;
      if (page.meta.result_count !== rows.length) issues.add('Result count mismatch.');
      for (const row of rows) {
        const time = Date.parse(row?.created_at);
        if (!numeric(row?.id) || row.author_id !== account.id ||
            typeof row.text !== 'string' || !row.text.trim() ||
            typeof row.created_at !== 'string' || !Number.isFinite(time)) {
          issues.add('Invalid post or author excluded.');
          continue;
        }
        if (seen.has(row.id)) {
          issues.add('Duplicate excluded.');
          continue;
        }
        if (time < start || time > end) {
          issues.add('Out-of-window post excluded.');
          continue;
        }
        seen.add(row.id);
        posts.push({id:row.id, handle, text:row.text, date:new Date(time).toISOString()});
      }
      const next = page.meta.next_token;
      if (next == null) return result();
      if (typeof next !== 'string' || !next || next.length > 2048 || next === params.get('pagination_token'))
        return result('Invalid or repeated page token.');
      params.set('pagination_token', next);
    }
    return result('Page limit reached. More may exist.');
  } catch (error) {
    signal?.throwIfAborted();
    return result(describe(error));
  }
}
