export class PublicFeedError extends Error {}

const fields = {'tweet.fields': 'created_at,author_id,conversation_id', expansions: 'author_id', 'user.fields': 'username'};

function postsFrom(result, rows = result.data ?? []) {
  const users = new Map((result.includes?.users ?? []).map(user => [user.id, user.username]));
  return rows.flatMap(post => {
    const handle = users.get(post.author_id);
    if (!/^[a-z0-9_]{1,15}$/i.test(handle ?? '') || !/^\d+$/.test(post.id) || typeof post.text !== 'string') return [];
    return [{url: `https://x.com/${handle}/status/${post.id}`, text: post.text, date: post.created_at}];
  });
}

export function createDiscovery(get) {
  async function recent(query, signal) {
    const result = await get(`/2/tweets/search/recent?${new URLSearchParams({...fields, query, max_results: '25'})}`, signal);
    if (!Array.isArray(result.data) && result.meta?.result_count !== 0) throw new PublicFeedError('X returned unreadable search results.');
    return result;
  }
  async function lookup(id, signal) {
    const result = await get(`/2/tweets/${id}?${new URLSearchParams(fields)}`, signal);
    if (!result.data) throw new PublicFeedError('X could not retrieve this public post.');
    return result;
  }
  return {
    async search(topic) {
      const phrase = topic.replace(/["\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!phrase) return {posts: [], more: false};
      const result = await recent(`"${phrase}" -is:retweet`, AbortSignal.timeout(12000));
      return {posts: postsFrom(result), more: Boolean(result.meta?.next_token)};
    },
    async conversation(id) {
      const signal = AbortSignal.timeout(12000);
      const selected = await lookup(id, signal);
      const rootId = selected.data.conversation_id;
      if (!/^\d+$/.test(rootId ?? '')) throw new PublicFeedError('X did not identify this conversation.');
      const root = rootId === id ? selected : await lookup(rootId, signal);
      const result = await recent(`conversation_id:${rootId} -is:retweet`, signal);
      const replies = postsFrom(result, (result.data ?? []).filter(post => post.conversation_id === rootId))
        .sort((left, right) => (left.date ?? '').localeCompare(right.date ?? ''));
      const all = [...postsFrom(root, [root.data]), ...replies, ...postsFrom(selected, [selected.data])];
      const distinct = [...new Map(all.map(post => [post.url.split('/').at(-1), post])).values()];
      return {posts: distinct, more: Boolean(result.meta?.next_token)};
    }
  };
}
