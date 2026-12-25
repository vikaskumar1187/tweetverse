import {extensionApi} from './webextension.mjs';
import {normalizePosts} from './x-reader.mjs';

const origin = 'http://127.0.0.1:43127';

export function requestPublicAccess() {
  return extensionApi().permissions.request({origins: ['http://127.0.0.1/*']});
}

async function publicRequest(path, params, fetcher, signal) {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(path === '/latest' || path === '/catchup' ? 45000 : 15000);
  const url = new URL(path, origin);
  url.search = new URLSearchParams(params);
  let response;
  try {
    response = await fetcher(url, {
      headers: {'X-Tweetverse': 'public-feed'},
      credentials: 'omit',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error'
    });
  } catch (error) {
    throw new Error(error.name === 'TimeoutError' ? 'The public feed timed out.' :
      'Start the Tweetverse companion to search accounts or refresh public posts.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.error || 'The public feed returned an unreadable response.');
  }
  return data;
}

export async function checkPublicFeed(fetcher = fetch) {
  const {configured} = await publicRequest('/health', {}, fetcher);
  if (configured !== true) throw new Error('The companion is running. Set X_APP_BEARER_TOKEN in its environment and restart it to refresh public posts.');
}

export async function readPublicPosts(handle, fetcher = fetch, {days = 0, limit = 15} = {}) {
  const {posts} = await publicRequest('/latest', {handle, days, limit}, fetcher);
  if (!Array.isArray(posts)) throw new Error('The public feed returned an unreadable timeline.');
  return normalizePosts(posts).filter(post => post.handle === handle);
}

export async function findAccounts(query, fetcher = fetch) {
  const {accounts} = await publicRequest('/accounts/search', {q: query}, fetcher);
  if (!Array.isArray(accounts)) throw new Error('The public feed returned unreadable account results.');
  return accounts.filter(account => /^[a-z0-9_]{1,15}$/.test(account.handle ?? ''));
}

async function discover(path, params, fetcher) {
  const {posts, more} = await publicRequest(path, params, fetcher);
  if (!Array.isArray(posts)) throw new Error('X returned unreadable posts.');
  return {posts: normalizePosts(posts), more: Boolean(more)};
}

export const searchPublicPosts = (query, fetcher = fetch) => discover('/posts/search', {q: query}, fetcher);
export const readPublicConversation = (id, fetcher = fetch) => discover('/posts/conversation', {id}, fetcher);

export async function seriesRequest(draft, {id, method = draft ? (id ? 'PUT' : 'POST') : 'GET'} = {}) {
  let response;
  try {
    response = await fetch(new URL(id ? `/series/${encodeURIComponent(id)}` : '/series', origin), {
      method,
      headers: draft ? {'X-Tweetverse': 'public-feed', 'Content-Type': 'application/json'} : {'X-Tweetverse': 'public-feed'},
      body: draft ? JSON.stringify(draft) : undefined,
      credentials: 'omit',
      signal: AbortSignal.timeout(10000),
      redirect: 'error'
    });
  } catch {
    throw new Error('Start the Tweetverse companion to open or save SQLite drafts.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || 'The companion returned an unreadable response.');
  return data;
}

export async function checkCatchup(signal, fetcher = fetch) {
  const health = await publicRequest('/health', {}, fetcher, signal);
  if (health.catchupVersion !== 2) throw Error('Restart the updated companion with Account Catch-up support.');
  if (health.configured !== true) throw Error('Configure the companion for the public X API and restart it.');
}

export function readCatchup(handle, {start, end}, fetcher = fetch, signal) {
  return publicRequest('/catchup', {handle, start, end}, fetcher, signal);
}
