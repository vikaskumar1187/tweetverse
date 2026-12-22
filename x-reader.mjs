import {extensionApi} from './webextension.mjs';
import {mergePost, postLink} from './catalog.mjs';

// Chrome serializes this function into the active tab.
export function readRenderedPosts(inspect = false) {
  const articleSelector = '[data-testid="tweet"], [role="article"][data-href], article';
  const articles = [...document.querySelectorAll(articleSelector)];
  const posts = articles.map(article => {
    const own = node => node.closest(articleSelector) === article;
    const timestamp = [...article.querySelectorAll('time')].find(own);
    const body = [...article.querySelectorAll('[data-testid="tweetText"], [lang]')].find(node => {
      const quote=node.closest('[data-testid="quoteTweet"]');
      return own(node) && !quote && node.textContent?.trim();
    });
    const images = body?.querySelectorAll('img[alt]') ?? [];
    const copy = body?.cloneNode(true);
    copy?.querySelectorAll('img[alt]').forEach((image, index) => image.replaceWith(images[index].alt));
    const path = article.getAttribute('data-href');
    const canonicalPath = /^\/[a-z\d_]{1,15}\/status\/\d+$/i;
    const canonical = [...article.querySelectorAll('a[href*="/status/"]')].find(anchor =>
      own(anchor) && canonicalPath.test(anchor.pathname));
    const url = canonicalPath.test(path ?? '') ? new URL(path, 'https://x.com').href
      : timestamp?.closest('a[href*="/status/"]')?.href ?? canonical?.href;
    const bodyLinks = [...(body?.querySelectorAll('a[href]') ?? [])];
    const cardLinks = [...article.querySelectorAll('a[href^="https://"]')].filter(anchor =>
      own(anchor) && !['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(anchor.hostname));
    const links = [...new Map([...bodyLinks, ...cardLinks].map(anchor => [
      anchor.href, {label: anchor.textContent.trim() || anchor.hostname, url: anchor.href}
    ])).values()];
    const media = [...article.querySelectorAll('img, video[poster]')].filter(own).map(node => ({
      url: node.localName === 'video' ? node.poster : node.currentSrc || node.src,
      alt: node.alt || '',
      video: node.localName === 'video'
    }));
    const avatar = media.find(image => /\/profile_images\//.test(image.url ?? ''))?.url;
    const attachments = media.filter(image => /\/(?:media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|card_img)\//.test(image.url ?? ''));
    const text = copy?.textContent?.trim() ?? '';
    const truncated = /(?:^|\s)Show more$/i.test(text);
    return {url, text: truncated ? text.replace(/(?:^|\s)Show more$/i, '').trimEnd() : text,
      date: timestamp?.dateTime, links, media: attachments, avatar, truncated};
  });
  if (!inspect) return posts;
  const path = location.pathname;
  const main = document.querySelector('main');
  const notice = main?.querySelector('[data-testid="emptyState"], [data-testid="error-detail"]');
  return {
    path,
    posts,
    articleCount: articles.length,
    signIn: /^\/(?:login|i\/flow\/(?:login|signup))(?:\/|$)/i.test(path)
      || Boolean(main?.querySelector('input[autocomplete="username"], input[name="password"]')),
    notice: notice?.innerText?.trim().replace(/\s+/g, ' ').slice(0, 220) ?? ''
  };
}

export function safePostUrl(value, media = false) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (media && !['pbs.twimg.com', 'video.twimg.com'].includes(url.host)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function normalizePosts(rendered) {
  const posts = new Map();
  for (const item of Array.isArray(rendered)?rendered:[]) {
    if(!item||typeof item!=='object')continue;
    const link = postLink(item.url ?? '');
    if (!link) continue;
    // X post IDs carry a millisecond timestamp when the page omits a time element.
    const idTime = /^\d{17,19}$/.test(link.id) ? new Date(Number(BigInt(link.id) >> 22n) + 1288834974657) : null;
    const post = {...link, text: typeof item.text==='string'?item.text:'',
      date: typeof item.date==='string'&&Number.isFinite(Date.parse(item.date))?item.date:idTime?.toISOString()||''};
    const links = Array.isArray(item.links) ? item.links.flatMap(entry => {
      const url = safePostUrl(entry?.url);
      return url ? [{url, label: String(entry.label ?? '').slice(0, 300)}] : [];
    }).slice(0, 20) : [];
    const media = Array.isArray(item.media) ? [...new Map(item.media.flatMap(entry => {
      const url = safePostUrl(entry?.url, true);
      return url ? [[url, {url, alt: String(entry.alt ?? '').slice(0, 500), video: Boolean(entry.video)}]] : [];
    })).values()].slice(0, 4) : [];
    const avatar = safePostUrl(item.avatar, true);
    if (links.length) post.links = links;
    if (media.length) post.media = media;
    if (avatar) post.avatar = avatar;
    if (item.truncated || (item.text && 'truncated' in item)) post.truncated = Boolean(item.truncated);
    posts.set(post.id, mergePost(posts.get(post.id), post));
  }
  return [...posts.values()];
}

export function requestXAccess() {
  return extensionApi().permissions.request({origins: ['https://x.com/*']});
}

function pageKey(url) {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== 'https://x.com') return '';
    return parsed.pathname.toLowerCase().replace(/\/$/, '');
  } catch {
    return '';
  }
}

class TimelineUnavailable extends Error {}

export class XSignInRequired extends Error {
  constructor() {
    super('Sign in to X in this browser profile, then refresh Tweetverse.');
  }
}

async function readTimeline(api, tab, wantedPath, timeout) {
  const deadline = Date.now() + timeout;
  let lastSnapshot;
  let navigation;
  do {
    const current = await api.tabs.get(tab.id);
    navigation = current.url;
    const currentPath = pageKey(navigation);
    if (/^\/(?:login|i\/flow\/(?:login|signup))(?:\/|$)/i.test(currentPath)) {
      throw new XSignInRequired();
    }
    // X can already display a timeline while the tab is still loading other resources.
    if (currentPath) {
      let snapshot;
      try {
        const [frame] = await api.scripting.executeScript({
          target: {tabId: tab.id}, func: readRenderedPosts, args: [true], injectImmediately: true
        });
        snapshot = frame?.result;
      } catch {
        // The tab may be navigating while Chrome or Firefox injects the reader.
      }
      if (snapshot?.signIn) throw new XSignInRequired();
      if (snapshot?.path?.toLowerCase().replace(/\/$/, '') === wantedPath) {
        lastSnapshot = snapshot;
        const posts = normalizePosts(snapshot.posts);
        if (posts.length) return {posts, empty: false};
        if (/hasn.t posted|no posts yet|save posts for later|you don.t have any bookmarks/i.test(snapshot.notice)) {
          return {posts: [], empty: true};
        }
      }
    }
    if (Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 550));
  } while (Date.now() < deadline);
  if (lastSnapshot?.notice) throw new Error(`X says: ${lastSnapshot.notice}`);
  if (lastSnapshot?.articleCount) throw new Error('X displayed posts, but Tweetverse could not read their links.');
  if (pageKey(navigation) && pageKey(navigation) !== wantedPath) {
    throw new Error('X redirected away from this source. Check the saved handle and try again.');
  }
  throw new TimelineUnavailable('X did not display a timeline during refresh. Try refreshing again in a moment.');
}

export async function collectTimeline(initial, next, {handle, limit, cutoff}) {
  const posts = new Map();
  let batch = initial;
  let idle = 0;
  for (let step = 0; ; step++) {
    const size = posts.size;
    for (const post of batch) {
      if (post.handle !== handle) continue;
      const date = Date.parse(post.date);
      if (!cutoff || date >= cutoff) {
        posts.set(post.id, mergePost(posts.get(post.id), post));
      }
    }
    idle = posts.size === size ? idle + 1 : 0;
    if (posts.size >= limit || idle >= 6 || step >= 45) break;
    batch = await next(idle);
    if (!batch) break;
  }
  return [...posts.values()];
}

export async function readPage(url, timeout = 30000, collection) {
  const api = extensionApi();
  const wantedPath = pageKey(url);
  if (!wantedPath) throw new Error('Open a valid X source.');
  const existing = (await api.tabs.query({url: 'https://x.com/*', currentWindow: true}))
    .find(tab => pageKey(tab.url) === wantedPath && !tab.incognito);
  if (existing && !collection) {
    try {
      return await readTimeline(api, existing, wantedPath, Math.min(timeout, 4000));
    } catch (error) {
      if (!(error instanceof TimelineUnavailable)) throw error;
    }
  }

  const [origin] = await api.tabs.query({active: true, currentWindow: true});
  const worker = await api.tabs.create({url, active: false});
  try {
    let initial;
    try {
      initial = await readTimeline(api, worker, wantedPath, Math.min(timeout, 6500));
    } catch (error) {
      if (!(error instanceof TimelineUnavailable)) throw error;
      // Some X timelines only render when the tab is visible.
      await api.tabs.update(worker.id, {active: true});
      initial = await readTimeline(api, worker, wantedPath, timeout);
    }
    if (!collection || initial.empty) return initial;
    let activatedForScroll = false;
    const posts = await collectTimeline(initial.posts, async idle => {
      try {
        const current = await api.tabs.get(worker.id);
        if (pageKey(current.url) !== wantedPath) return null;
        // A background timeline can render its first batch but stall on pagination.
        if (idle === 3 && !current.active && !activatedForScroll) {
          await api.tabs.update(worker.id, {active: true});
          activatedForScroll = true;
        }
        await api.scripting.executeScript({
          target: {tabId: worker.id},
          func: path => {
            if (location.pathname.toLowerCase().replace(/\/$/, '') === path) {
              window.scrollBy({top: Math.max(250, window.innerHeight * 0.8), behavior: 'instant'});
            }
          },
          args: [wantedPath]
        });
        await new Promise(resolve => setTimeout(resolve, idle > 0 ? 1400 : 750));
        const [frame] = await api.scripting.executeScript({
          target: {tabId: worker.id}, func: readRenderedPosts, args: [true]
        });
        if (frame?.result?.path?.toLowerCase().replace(/\/$/, '') !== wantedPath || frame.result.signIn) return null;
        return normalizePosts(frame.result.posts);
      } catch {
        return null;
      }
    }, collection);
    return {posts, empty: !posts.length};
  } finally {
    try {
      const current = await api.tabs.get(worker.id).catch(() => null);
      if (current?.active && origin?.id !== undefined) {
        await api.tabs.update(origin.id, {active: true}).catch(() => {});
      }
    } finally {
      await api.tabs.remove(worker.id).catch(() => {});
    }
  }
}

export async function readVisiblePublicPosts(handle, {limit, days = 0}, reader = readPage) {
  if (!/^[a-z0-9_]{1,15}$/.test(handle)) throw new Error('Enter a valid X handle.');
  const cutoff = days ? Date.now() - days * 86_400_000 : 0;
  const {posts} = await reader(`https://x.com/${handle}`, 30000, {handle, limit, cutoff});
  return posts.filter(post => post.handle === handle && (!days || Date.parse(post.date) >= cutoff))
    .sort((left, right) => (Date.parse(right.date) || 0) - (Date.parse(left.date) || 0))
    .slice(0, limit);
}
