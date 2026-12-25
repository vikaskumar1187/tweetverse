import {timeline} from './catchup.mjs';
import {createAiBridge} from './ai-bridge.mjs';
import {createServer} from 'node:http';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createDiscovery, PublicFeedError} from './discovery.mjs';
import {openDatabase} from './database.mjs';
import {makeSeries} from '../series.mjs';

const handlePattern = /^[a-z0-9_]{1,15}$/i;

function apiError(status) {
  if (status === 401 || status === 403 || status === 402) return 'Check the X app credential, API access, and billing.';
  if (status === 429) return 'X rate limit reached. Try again later.';
  if (status === 404) return 'X could not find this public account.';
  return 'X could not complete the request. Try again later.';
}

async function readX(token, fetcher, path, signal) {
  if (!token) throw new PublicFeedError('Set an X app bearer token to use public account search and refresh.');
  const response = await fetcher(new URL(path, 'https://api.x.com'), {
    headers: {Authorization: `Bearer ${token}`}, signal, redirect: 'error'
  });
  if (!response.ok) throw new PublicFeedError(apiError(response.status));
  return response.json();
}

export function createAccountSearch(token, fetcher = fetch) {
  return async query => {
    const params = new URLSearchParams({query, max_results: '12', 'user.fields': 'description,protected'});
    const result = await readX(token, fetcher, `/2/users/search?${params}`, AbortSignal.timeout(12000));
    if (!Array.isArray(result.data) && result.meta?.result_count !== 0) {
      throw new PublicFeedError('X did not return readable account search results.');
    }
    return (result.data ?? []).filter(account => handlePattern.test(account.username ?? '')).slice(0, 12).map(account => ({
      handle: account.username.toLowerCase(),
      name: typeof account.name === 'string' ? account.name : '',
      description: typeof account.description === 'string' ? account.description : '',
      protected: account.protected === true
    }));
  };
}

export function createPublicReader(token, fetcher = fetch, database) {
  const recent = new Map();
  return async function latest(handle, {days = 0, limit = 15} = {}) {
    const key = days || limit !== 15 ? `${handle}:${days}:${limit}` : handle;
    const stored = database?.getTimeline(key);
    if (stored) return stored;
    if (!token) throw new PublicFeedError('Set an X app bearer token to enable public refresh.');
    const cached = recent.get(key);
    if (cached && cached.until > Date.now()) return cached.result;
    if (recent.size >= 1000) recent.delete(recent.keys().next().value);
    const result = (async () => {
      const signal = AbortSignal.timeout(40000);
      const get = path => readX(token, fetcher, path, signal);
      const {data: account} = await get(`/2/users/by/username/${handle}?user.fields=protected`);
      if (!account || !/^\d+$/.test(account.id)) throw new PublicFeedError('X could not find this public account.');
      if (account.protected) throw new PublicFeedError('This account is protected.');
      const params = new URLSearchParams({exclude: 'retweets', 'tweet.fields': 'created_at,conversation_id'});
      if (days) params.set('start_time', new Date(Math.floor(Date.now() / 60000) * 60000 - days * 86400000).toISOString().replace('.000', ''));
      const posts = [];
      const seen = new Set();
      const cursors = new Set();
      do {
        params.set('max_results', String(Math.min(100, Math.max(5, limit - posts.length))));
        const timeline = await get(`/2/users/${account.id}/tweets?${params}`);
        if (!Array.isArray(timeline.data) && timeline.meta?.result_count !== 0) {
          throw new PublicFeedError('X did not return a readable timeline.');
        }
        for (const post of timeline.data ?? []) {
          if (!/^\d+$/.test(post.id ?? '') || typeof post.text !== 'string' || seen.has(post.id)) continue;
          seen.add(post.id);
          posts.push({url: `https://x.com/${handle}/status/${post.id}`, text: post.text, date: post.created_at});
          if (posts.length === limit) break;
        }
        const next = timeline.meta?.next_token;
        if (!next || posts.length >= limit) break;
        if (cursors.has(next) || cursors.size >= 32) throw new PublicFeedError('X timeline paging did not complete. Try a smaller range or limit.');
        cursors.add(next);
        params.set('pagination_token', next);
      } while (true);
      database?.saveTimeline(key, posts);
      return posts;
    })();
    recent.set(key, {result, until: Date.now() + 120000});
    try {
      return await result;
    } catch (error) {
      if (recent.get(key)?.result === result) recent.delete(key);
      throw error;
    }
  };
}

function upstreamMessage(error) {
  if (error.name === 'TimeoutError') return 'X took too long to respond.';
  if (error instanceof PublicFeedError) return error.message;
  return 'The X request failed. Try again later.';
}

export function createCompanion(latest, database, searchAccounts, discovery, {configured = false, catchup, aiBridge = createAiBridge()} = {}) {
  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    const send = (status, body) => {
      response.writeHead(status);
      response.end(JSON.stringify(body));
    };
    if (request.headers.host !== '127.0.0.1:43127' ||
        (origin && !/^(?:chrome-extension|moz-extension):\/\/[a-z0-9-]+$/i.test(origin))) {
      return send(403, {error: 'Tweetverse accepts requests from browser extensions on this machine.'});
    }
    if (origin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
      response.setHeader('Access-Control-Allow-Headers', 'X-Tweetverse, Content-Type, Authorization');
      response.writeHead(204).end();
      return;
    }
    let url;
    try {
      url = new URL(request.url, 'http://127.0.0.1:43127');
    } catch {
      return send(400, {error: 'Invalid request target.'});
    }
    if (['/ai/stream','/ai/models','/ai/status','/ai/backup-keys'].includes(url.pathname)) return aiBridge(request, response, send);
    if (request.headers['x-tweetverse'] !== 'public-feed') {
      return send(403, {error: 'Open Tweetverse to refresh.'});
    }
    const draftId = url.pathname.match(/^\/series\/([a-f\d-]{36})$/i)?.[1];
    if (database && (url.pathname === '/series' || draftId)) {
      if (!draftId && request.method === 'GET') {
        try {
          return send(200, {series: database.listSeries()});
        } catch {
          return send(500, {error: 'Could not read saved drafts.'});
        }
      }
      if (draftId && request.method === 'DELETE') {
        try {
          return database.deleteSeries(draftId) ? send(200, {deleted: true}) : send(404, {error: 'Draft not found.'});
        } catch {
          return send(500, {error: 'Could not delete the draft.'});
        }
      }
      if (request.method !== (draftId ? 'PUT' : 'POST')) return send(405, {error: 'Unsupported method.'});
      try {
        const chunks = [];
        let bytes = 0;
        for await (const chunk of request) {
          bytes += chunk.length;
          if (bytes > 4 * 1024 * 1024) {
            send(413, {error: 'This draft is too large.'});
            return;
          }
          chunks.push(chunk);
        }
        const payload = JSON.parse(Buffer.concat(chunks).toString());
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          return send(400, {error: 'Provide a draft object.'});
        }
        const {title, days, posts, introduction, updated} = payload;
        let draft;
        try {
          draft = makeSeries(title, days, posts, introduction);
        } catch (error) {
          return send(400, {error: error.message});
        }
        if (!draftId) return send(201, {draft: database.saveSeries(draft)});
        if (typeof updated !== 'string' || !Number.isFinite(Date.parse(updated))) return send(400, {error: 'Reload this draft before saving.'});
        const saved = database.updateSeries(draftId, updated, draft);
        return saved ? send(200, {draft: saved}) : send(409, {error: 'This draft changed elsewhere. Export your edits or reopen the saved draft.'});
      } catch (error) {
        return error instanceof SyntaxError
          ? send(400, {error: 'The draft request was not valid JSON.'})
          : send(500, {error: 'Could not save the draft.'});
      }
    }
    if (request.method !== 'GET') return send(405, {error: 'Unsupported method.'});
    if (url.pathname === '/accounts/search' && searchAccounts) {
      const query = url.searchParams.get('q')?.trim() ?? '';
      if (!/^[\p{L}\p{M}\p{N}\p{Zs}_'’.@&"-]{1,50}$/u.test(query)) {
        return send(400, {error: 'Enter a name or @handle of up to 50 characters.'});
      }
      try {
        return send(200, {accounts: await searchAccounts(query)});
      } catch (error) {
        return send(502, {error: upstreamMessage(error)});
      }
    }
    if (discovery && ['/posts/search', '/posts/conversation'].includes(url.pathname)) {
      const search = url.pathname === '/posts/search';
      const value = url.searchParams.get(search ? 'q' : 'id')?.trim() ?? '';
      if (search ? !value || value.length > 100 : !/^\d{1,25}$/.test(value)) {
        return send(400, {error: search ? 'Enter a topic of up to 100 characters.' : 'Enter a valid post ID.'});
      }
      try {
        return send(200, await (search ? discovery.search(value) : discovery.conversation(value)));
      } catch (error) {
        return send(502, {error: upstreamMessage(error)});
      }
    }
    if (url.pathname === '/health') return send(200, {configured, catchupVersion: typeof catchup === 'function' ? 2 : 0});
    const handle = url.searchParams.get('handle')?.toLowerCase();
    if (url.pathname === '/catchup' && catchup && handle && configured) {
      const client = new AbortController();
      const disconnected = () => client.abort();
      response.once?.('close', disconnected);
      try {
        const page = await catchup(handle, Number(url.searchParams.get('start')),
          Number(url.searchParams.get('end')), client.signal);
        if (!client.signal.aborted) return send(200, page);
      } catch {
        if (!client.signal.aborted) return send(400, {error:'Check the account and date range, then start a new run.'});
      } finally {
        response.off?.('close', disconnected);
      }
      return;
    }
    if (url.pathname !== '/latest' || !handlePattern.test(handle ?? '')) {
      return send(400, {error: 'Provide a valid public X handle.'});
    }
    const days = Number(url.searchParams.get('days') ?? '0');
    const limit = Number(url.searchParams.get('limit') ?? '15');
    if (!Number.isInteger(days) || days < 0 || days > 365 || !Number.isInteger(limit) || limit < 1 || limit > 500) {
      return send(400, {error: 'Use a range of up to 365 days and a limit of 1–500 posts per account.'});
    }
    try {
      send(200, {posts: await latest(handle, {days, limit})});
    } catch (error) {
      send(502, {error: upstreamMessage(error)});
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.X_APP_BEARER_TOKEN?.trim();
  const path = process.env.TWEETVERSE_DB || fileURLToPath(new URL('./tweetverse.sqlite', import.meta.url));
  process.umask(0o077);
  const database = openDatabase(path);
  const server=createCompanion(createPublicReader(token, fetch, database), database, createAccountSearch(token),
    createDiscovery((path, signal) => readX(token, fetch, path, signal)), {configured: Boolean(token), catchup: (handle, start, end, client) => {
      const signal = AbortSignal.any([client, AbortSignal.timeout(40000)]);
      return timeline(handle, start, end, path => readX(token, fetch, path, signal), upstreamMessage, Date.now(), client);
    }});
  server.on('error',error=>{
    console.error(error.code==='EADDRINUSE'?'Tweetverse companion port 43127 is already in use. Stop the existing service before starting another.':'Tweetverse companion could not start. Check the local port and database configuration.');
    database.close();process.exitCode=1;
  });
  server.listen(43127, '127.0.0.1', () => {
    console.log('Tweetverse is ready at 127.0.0.1:43127.');
    if (!token) console.log('Series drafts are available. Set X_APP_BEARER_TOKEN for live public refresh.');
  });
}
