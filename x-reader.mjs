import {extensionApi} from './webextension.mjs';
import {mergePost, postLink} from './catalog.mjs';

// Chrome serializes this function into the active tab.
export function readRenderedPosts(inspect = false, bookmarks = false) {
  // /i/history is shared with Likes. Verify the active tab in the same DOM
  // snapshot as the articles. Never infer selection from the URL or heading.
  let container = document;
  let bookmarkView;
  let sharedView = false;

  function visible(node) {
    return node.getClientRects().length > 0 &&
      node.checkVisibility({checkOpacity: true, checkVisibilityCSS: true});
  }

  function selectedPanel(main, tab, tabs) {
    // Never scan all of main on a shared route, even if only one timeline looks visible.
    const controls = tab.getAttribute('aria-controls');
    if (tab.id && document.querySelectorAll('#' + CSS.escape(tab.id)).length !== 1) return null;
    const reverse = [...main.querySelectorAll('[role="tabpanel"][aria-labelledby]')]
      .filter(panel => tab.id && panel.getAttribute('aria-labelledby') === tab.id);
    if (controls !== null && !/^\S+$/.test(controls)) return null;
    const linked = controls === null ? reverse : document.querySelectorAll('#' + CSS.escape(controls));
    if (linked.length !== 1 || !main.contains(linked[0]) ||
        reverse.some(panel => panel !== linked[0])) return null;

    const panel = linked[0];
    if (panel.contains(tab) || panel.querySelector('[role="tabpanel"]') ||
        panel.closest('[hidden], [aria-hidden="true"], [inert]') || !visible(panel)) return null;
    if (panel.hasAttribute('aria-labelledby') &&
        (!tab.id || panel.getAttribute('aria-labelledby') !== tab.id)) return null;
    if (panel.id && tabs.some(other => other !== tab &&
        other.getAttribute('aria-controls')?.split(/\s+/).includes(panel.id))) return null;
    return panel;
  }

  if (bookmarks) {
    const main = document.querySelector('main');
    const tabs = [...(main?.querySelectorAll('[role="tab"]') ?? [])]
      .filter(tab => !tab.closest('article, [data-testid="tweet"], [hidden], [aria-hidden="true"]'));
    const selected = tabs.filter(tab => tab.getAttribute('aria-selected') === 'true');
    const tab = selected[0];
    // X duplicates the label in an aria-hidden layout span.
    const label = tab?.cloneNode(true);
    label?.querySelectorAll('[aria-hidden="true"], [hidden]').forEach(node => node.remove());
    const accessibleName = tab?.getAttribute('aria-label')?.trim();
    const selectedBookmarks = selected.length === 1 &&
      /^bookmarks$/i.test(label.textContent.trim()) &&
      (!accessibleName || /^bookmarks$/i.test(accessibleName)) &&
      visible(tab);
    const legacy = /^\/i\/bookmarks\/?$/i.test(location.pathname) && !tabs.length;
    sharedView = !legacy;
    container = legacy ? main : selectedBookmarks ? selectedPanel(main, tab, tabs) : null;
    bookmarkView = location.origin === 'https://x.com' && Boolean(container);
    if (!bookmarkView) container = null;
  }
  const articleSelector = '[data-testid="tweet"], [role="article"][data-href], article';
  const articles = [...(container?.querySelectorAll(articleSelector) ?? [])].filter(article => {
    if (!bookmarks) return true;
    if (article.closest('[hidden], [aria-hidden="true"], [inert]') || !visible(article)) return false;
    if (!sharedView) return true;
    const rect = article.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < innerWidth &&
      rect.bottom > 0 && rect.top < innerHeight;
  });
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
    const showMore=[...article.querySelectorAll('[data-testid="tweet-text-show-more-link"]')].some(own);
    const truncated = showMore || /(?:^|\s)Show more$/i.test(text);
    const social=[...article.querySelectorAll('[data-testid="socialContext"]')].find(own)?.textContent??'';
    return {url, text: truncated ? text.replace(/(?:^|\s)Show more$/i, '').trimEnd() : text,
      date: timestamp?.dateTime, links, media: attachments, avatar, truncated,
      ...( /\breposted\b|\bretweeted\b/i.test(social)?{reposted:true}:{})};
  });
  if (!inspect) return posts;
  const path = location.pathname;
  const main = document.querySelector('main');
  const notice = main?.querySelector('[data-testid="emptyState"], [data-testid="error-detail"]');
  // Injected readers are serialized independently. Accept the navigation link or its wrapper.
  const profileNode=document.querySelector('[data-testid="AppTabBar_Profile_Link"]');
  const profile = profileNode?.pathname ? profileNode :
    profileNode?.closest?.('a[href]') ?? profileNode?.querySelector?.('a[href]');
  const owner = profile?.origin === 'https://x.com'
    ? profile.pathname?.match(/^\/([a-z0-9_]{1,15})\/?$/i)?.[1]?.toLowerCase()
    : undefined;
  return {
    path,
    posts,owner,
    ...(bookmarks ? {bookmarkView} : {}),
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
    if(item.reposted===true)post.reposted=true;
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

function matchesSource(path, wantedPath, collection) {
  return path === wantedPath || (collection?.kind === 'bookmarks' &&
    wantedPath === '/i/bookmarks' && path === '/i/history');
}

function readerArgs(collection) {
  if (collection?.kind === 'bookmarks') return [true, true];
  return [collection?.kind === 'identity' ? 'identity' : true];
}

function verifiedView(snapshot, path, collection) {
  if (snapshot?.path?.toLowerCase().replace(/\/$/, '') !== path) return false;
  if (collection?.kind !== 'bookmarks') return true;
  return path === '/i/history' ? snapshot.bookmarkView === true : snapshot.bookmarkView !== false;
}

class TimelineUnavailable extends Error {}

export class XSignInRequired extends Error {
  constructor() {
    super('Sign in to X in this browser profile, then refresh Tweetverse.');
  }
}

async function readTimeline(api, tab, wantedPath, timeout, collection, detailId) {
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
    if (currentPath && (collection?.kind !== 'bookmarks' || matchesSource(currentPath, wantedPath, collection))) {
      let snapshot;
      try {
        const [frame] = await api.scripting.executeScript({
          target: {tabId: tab.id}, func: collection?.kind==='identity'||collection?.kind==='following'?readRenderedFollowing:readRenderedPosts, args: readerArgs(collection), injectImmediately: true
        });
        snapshot = frame?.result;
      } catch {
        // The tab may be navigating while Chrome or Firefox injects the reader.
      }
      if (snapshot?.signIn) throw new XSignInRequired();
      if (verifiedView(snapshot, collection?.kind === 'bookmarks' ? currentPath : wantedPath, collection)) {
        lastSnapshot = snapshot;
        if(collection?.owner&&snapshot.owner&&snapshot.owner!==collection.owner)throw Error('The signed-in X account changed. Open X and retry.');
        const posts = collection?.kind==='identity'||collection?.kind==='following'?normalizeFollowing(snapshot.posts):normalizePosts(snapshot.posts);
        const ownerReady=!collection?.requireOwner||Boolean(snapshot.owner);
        if (ownerReady&&posts.length&&(!detailId||posts.some(post=>post.id===detailId))) return {posts, empty: false,...(collection?{owner:snapshot.owner}: {})};
        if (ownerReady&&/hasn.t posted|no posts yet|save posts for later|you don.t have any bookmarks|not following anyone/i.test(snapshot.notice??'')) {
          return {posts: [], empty: true,...(collection?{owner:snapshot.owner}: {})};
        }
      }
    }
    if (Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 550));
  } while (Date.now() < deadline);
  if(collection?.requireOwner && lastSnapshot && !lastSnapshot.owner)
    throw new TimelineUnavailable('Cannot verify which X account owns this timeline. Wait for the profile link to load and retry.');
  if (lastSnapshot?.notice) throw new Error(`X says: ${lastSnapshot.notice}`);
  if (lastSnapshot?.articleCount) throw new Error('X displayed posts, but Tweetverse could not read their links.');
  if (collection?.kind === 'bookmarks' && !lastSnapshot &&
      matchesSource(pageKey(navigation), wantedPath, collection)) {
    throw new TimelineUnavailable('Could not verify the selected Bookmarks view. Select Bookmarks, wait for it to load and retry.');
  }
  if (pageKey(navigation) && !matchesSource(pageKey(navigation), wantedPath, collection)) {
    throw new Error('X redirected away from this source. Check the saved handle and try again.');
  }
  throw new TimelineUnavailable('X did not display a timeline during refresh. Try refreshing again in a moment.');
}

export async function collectTimelineResult(initial, next, {handle,limit=500,cutoff=0,maxSteps=Math.max(80,Math.min(400,limit*2)),maxIdle=10,timeoutMs=300000,onProgress,includeReposts=false,knownIds=[],stopAtKnown=false}={}) {
  const posts=new Map(),seen=new Set(),known=new Set(knownIds);
  let knownBatches=0;
  const deadline=Date.now()+timeoutMs;
  let batch=initial,idle=0,oldBatches=0,reason='scroll-limit',steps=0;
  for(;steps<=maxSteps;steps++){
    let discovered=0,older=0,relevant=0,newRelevant=0,unknown=0;
    for(const post of batch){
      if(!post?.id)continue;
      const fresh=!seen.has(post.id);
      if(fresh){seen.add(post.id);discovered++;}
      if(handle&&post.handle!==handle&&!(includeReposts&&post.reposted))continue;
      if(fresh){newRelevant++;if(!known.has(post.id))unknown++;}
      const date=Date.parse(post.date);
      if(cutoff&&Number.isFinite(date)&&date<cutoff){older++;relevant++;continue;}
      relevant++;
      if(!cutoff||Number.isFinite(date)&&date>=cutoff)posts.set(post.id,mergePost(posts.get(post.id),post));
    }
    idle=discovered?0:idle+1;
    oldBatches=cutoff&&relevant&&older===relevant&&discovered?oldBatches+1:discovered?0:oldBatches;
    onProgress?.({retrieved:Math.min(posts.size,limit),scanned:seen.size,limit,steps});
    if(newRelevant)knownBatches=unknown?0:knownBatches+1;
    if(stopAtKnown&&knownBatches>=2){reason='already-collected';break;}
    if(posts.size>=limit){reason='requested-limit';break;}
    if(oldBatches>=3){reason='date-boundary';break;}
    if(idle>=maxIdle){reason='no-new-posts';break;}
    if(Date.now()>=deadline){reason='time-limit';break;}
    if(steps===maxSteps)break;
    try{
      const result=await next(idle);
      if(!result){reason='timeline-unavailable';break;}
      if(!Array.isArray(result)){reason=result.reason??'timeline-unavailable';break;}
      batch=result;
    }catch(error){reason=error instanceof XSignInRequired?'sign-in-required':error.message;break;}
  }
  return {posts:[...posts.values()],coverage:{requested:limit,retrieved:Math.min(posts.size,limit),scanned:seen.size,steps,reason}};
}

export async function collectTimeline(initial,next,options){return (await collectTimelineResult(initial,next,options)).posts;}

// Functions injected into the X tab must be self-contained.
export function readRenderedFollowing(mode=false){
  // Injected readers are serialized independently. Accept the navigation link or its wrapper.
  const profileNode=document.querySelector('[data-testid="AppTabBar_Profile_Link"]');
  const profile = profileNode?.pathname ? profileNode :
    profileNode?.closest?.('a[href]') ?? profileNode?.querySelector?.('a[href]');
  const owner = profile?.origin === 'https://x.com'
    ? profile.pathname?.match(/^\/([a-z0-9_]{1,15})\/?$/i)?.[1]?.toLowerCase()
    : undefined;
  const path=location.pathname;
  const main=document.querySelector('main');
  const signIn=/^\/(?:login|i\/flow\/(?:login|signup))(?:\/|$)/i.test(path)||Boolean(main?.querySelector('input[autocomplete="username"], input[name="password"]'));
  const posts=mode==='identity'?(owner?[{id:owner,handle:owner}]:[]):[...document.querySelectorAll('[data-testid="UserCell"]')].flatMap(cell=>{
    const anchors=[...cell.querySelectorAll('a[href]')];
    const anchor=anchors.find(a=>/^\/[a-z0-9_]{1,15}\/?$/i.test(a.pathname)&&a.origin==='https://x.com');
    const handle=anchor?.pathname?.split('/')[1]?.toLowerCase();
    if(!handle)return [];
    return [{id:handle,handle,name:cell.querySelector('[data-testid="UserName"]')?.textContent?.trim()??handle}];
  });
  return {path,owner,signIn,posts,articleCount:posts.length,notice:main?.querySelector('[data-testid="emptyState"],[data-testid="error-detail"]')?.innerText?.trim()??''};
}

export function normalizeFollowing(items){
  return [...new Map((Array.isArray(items)?items:[]).filter(item=>/^[a-z0-9_]{1,15}$/.test(item?.handle??'')).map(item=>[item.handle,{id:item.handle,handle:item.handle,name:typeof item.name==='string'?item.name.slice(0,200):item.handle}])).values()];
}

export async function readPage(url, timeout = 30000, collection, detailId) {
  const api = extensionApi();
  const wantedPath = pageKey(url);
  if (!wantedPath) throw new Error('Open a valid X source.');
  const existing = (await api.tabs.query({url: 'https://x.com/*', currentWindow: true}))
    .find(tab => pageKey(tab.url) === wantedPath && !tab.incognito);
  if (existing && !collection && !detailId) {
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
      initial = await readTimeline(api, worker, wantedPath, Math.min(timeout, 6500),collection,detailId);
    } catch (error) {
      if (!(error instanceof TimelineUnavailable)||collection?.backgroundOnly) throw error;
      // Some X timelines only render when the tab is visible.
      await api.tabs.update(worker.id, {active: true});
      // A slow timeline or missing account marker is not evidence of a login redirect.
      initial = await readTimeline(api, worker, wantedPath, timeout, collection, detailId);
    }
    if(detailId){
      const root=initial.posts.find(post=>post.id===detailId);
      if(!root?.truncated)return initial;
      const [frame]=await api.scripting.executeScript({target:{tabId:worker.id},func:expandRenderedPost,args:[wantedPath]});
      if(frame?.result!==true)return initial;
      const merged=new Map(initial.posts.map(post=>[post.id,post]));
      const deadline=Date.now()+5000;
      while(Date.now()<deadline){
        await new Promise(resolve=>setTimeout(resolve,350));
        if(pageKey((await api.tabs.get(worker.id)).url)!==wantedPath)break;
        const [snapshot]=await api.scripting.executeScript({target:{tabId:worker.id},func:readRenderedPosts,args:[true]});
        if(snapshot?.result?.path?.toLowerCase().replace(/\/$/,'')!==wantedPath)break;
        for(const post of normalizePosts(snapshot.result.posts))merged.set(post.id,mergePost(merged.get(post.id),post));
        if(!merged.get(detailId)?.truncated)break;
      }
      return {...initial,posts:[...merged.values()]};
    }
    if (!collection) return initial;
    if(initial.empty)return {...initial,coverage:{requested:collection.limit,retrieved:0,scanned:0,steps:0,reason:'empty'}};
    let activatedForScroll = false;
    const result = await collectTimelineResult(initial.posts, async idle => {
      try {
        const current = await api.tabs.get(worker.id);
        const path = pageKey(current.url);
        if (/^\/(?:login|i\/flow\/(?:login|signup))(?:\/|$)/i.test(path)) return {reason:'sign-in-required'};
        if (!matchesSource(path, wantedPath, collection)) return {reason:'timeline-redirected'};
        // A background timeline can render its first batch but stall on pagination.
        if (idle === 3 && !current.active && !activatedForScroll && !collection.backgroundOnly) {
          await api.tabs.update(worker.id, {active: true});
          activatedForScroll = true;
        }
        await api.scripting.executeScript({
          target: {tabId: worker.id},
          func: path => {
            if (location.pathname.toLowerCase().replace(/\/$/, '') === path) {
              window.scrollBy({top: Math.max(250, window.innerHeight * 0.72), behavior: 'instant'});
            }
          },
          args: [path]
        });
        await new Promise(resolve => setTimeout(resolve, idle > 0 ? Math.min(3200,1000+idle*300) : 850));
        const [frame] = await api.scripting.executeScript({
          target: {tabId: worker.id}, func: collection.kind==='following'||collection.kind==='identity'?readRenderedFollowing:readRenderedPosts, args: readerArgs(collection)
        });
        if(frame?.result?.signIn)return {reason:'sign-in-required'};
        if(!verifiedView(frame?.result, path, collection))return {reason:'timeline-redirected'};
        if(initial.owner&&frame.result.owner&&frame.result.owner!==initial.owner)return {reason:'account-changed'};
        if(collection.requireOwner&&!frame.result.owner)return {reason:'account-unverified'};
        return collection.kind==='following'||collection.kind==='identity'?normalizeFollowing(frame.result.posts):normalizePosts(frame.result.posts);
      } catch {
        return {reason:'timeline-read-failed'};
      }
    }, collection);
    return {...result,owner:initial.owner,empty:!result.posts.length};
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

export async function readVisiblePublicPosts(handle, {limit,days=0,replies=false,includeReposts=false,onProgress,onCoverage,backgroundOnly=false,knownIds=[],stopAtKnown=false}, reader=readPage) {
  if (!/^[a-z0-9_]{1,15}$/.test(handle)) throw new Error('Enter a valid X handle.');
  const cutoff = days ? Date.now() - days * 86_400_000 : 0;
  const {posts,coverage}=await reader(`https://x.com/${handle}${replies?'/with_replies':''}`,30000,{handle,limit,cutoff,includeReposts,onProgress,backgroundOnly,knownIds,stopAtKnown,...(backgroundOnly?{maxSteps:20,timeoutMs:25000,maxIdle:4}:{})});
  onCoverage?.(coverage);
  return posts.filter(post => (post.handle===handle||(includeReposts&&post.reposted)) && (!days || Date.parse(post.date) >= cutoff))
    .sort((left, right) => (Date.parse(right.date) || 0) - (Date.parse(left.date) || 0))
    .slice(0, limit);
}


export async function readBookmarks(limit,onProgress,reader=readPage,options={}){
  const result=await reader('https://x.com/i/bookmarks',30000,{kind:'bookmarks',limit,requireOwner:true,onProgress,...options});
  return {...result,posts:result.posts.slice(0,limit)};
}

export async function readXIdentity(reader=readPage){
  const identity=await reader('https://x.com/home',30000,{kind:'identity',limit:1,requireOwner:true});
  if(!identity.owner)throw new TimelineUnavailable('Could not verify the X account. Wait for the profile link and retry.');
  return identity.owner;
}

export async function readFollowingAccounts(limit,onProgress,reader=readPage){
  const owner=await readXIdentity(reader);
  const result=await reader('https://x.com/'+owner+'/following',30000,{kind:'following',limit,owner,requireOwner:true,onProgress});
  return {...result,owner,accounts:result.posts.slice(0,limit)};
}

export async function readXHome(limit,onProgress,reader=readPage,options={}){
  const result=await reader('https://x.com/home',30000,{kind:'home',limit,requireOwner:true,onProgress,...options});
  return {...result,posts:result.posts.slice(0,limit)};
}

// Only the exact requested post can be expanded, on a temporary detail tab.
export function expandRenderedPost(path){
  if(location.pathname.toLowerCase().replace(/\/$/,'')!==path)return false;
  const selector='[data-testid="tweet"], [role="article"][data-href], article';
  const matches=[...document.querySelectorAll(selector)].filter(article=>{
    if(article.getAttribute('data-href')?.toLowerCase()===path)return true;
    const time=[...article.querySelectorAll('time')].find(node=>node.closest(selector)===article);
    return time?.closest('a[href]')?.pathname?.toLowerCase().replace(/\/$/,'')===path;
  });
  if(matches.length!==1)return false;
  const controls=[...matches[0].querySelectorAll('[data-testid="tweet-text-show-more-link"]')].filter(node=>node.closest(selector)===matches[0]);
  if(controls.length!==1||controls[0].getAttribute('aria-disabled')==='true')return false;
  controls[0].click();
  return true;
}

export async function readFullPost(url,reader=readPage){
  const link=postLink(url);
  if(!link)throw Error('Open a valid X post.');
  const {posts}=await reader(link.url,30000,undefined,link.id);
  const root=posts.find(post=>post.id===link.id);
  if(!root)throw Error('X did not display the original post.');
  return {root,posts};
}
