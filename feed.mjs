import {extensionApi} from './webextension.mjs';
import {mergeRecord, put, postLink, accountHandle} from './catalog.mjs';
import {normalizePosts} from './x-reader.mjs';

export const dispositionOf = record => record.disposition ?? (record.archived ? 'archived' : 'liked');

export function datePredicate({days = 0, from = '', through = ''}, now = Date.now()) {
  if (!days && !from && !through) return () => true;
  const cutoff = now - days * 86_400_000;
  return record => record.posts.some(post => {
    const date = typeof post.date==='string'?post.date.slice(0,10):'';
    return /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      (!days || Date.parse(post.date) >= cutoff) && (!from || date >= from) && (!through || date <= through);
  });
}

export function withinView(record, view, owner) {
  const disposition = dispositionOf(record);
  switch (view) {
    case 'inbox': return !['skipped','archived'].includes(disposition) && Boolean(record.creators?.length);
    case 'xhome': return Boolean(owner&&record.homeOwners?.includes(owner))&&!['skipped','archived'].includes(disposition);
    case 'bookmarks': return owner&&Array.isArray(record.bookmarkOwners)?record.bookmarkOwners.includes(owner):Boolean(record.bookmarked);
    case 'liked': return disposition === 'liked';
    case 'favorites': return Boolean(record.favorite);
    case 'skipped': return disposition === 'skipped';
    case 'archived': return disposition === 'archived';
    default: return false;
  }
}

export function importPost(previous, post, source) {
  const record = mergeRecord(previous, post, [post], source.topics ?? [], '');
  return {
    ...record,
    ...(source.kind==='home'&&source.owner?{homeOwners:[...new Set([...(previous?.homeOwners??[]),source.owner])]}:{}),
    bookmarked: source.kind === 'bookmarks' || Boolean(previous?.bookmarked),
    ...(source.kind==='bookmarks'&&source.owner?{bookmarkOwners:[...new Set([...(previous?.bookmarkOwners??[]),source.owner])],bookmarkSeenAt:new Date().toISOString()}:{}),
    creators: [...new Set([...(previous?.creators ?? []), ...(source.handle ? [source.handle] : [])])],
    disposition: previous ? dispositionOf(previous) : 'new'
  };
}

export function sortNewest(a, b) {
  const timestamp = record => Date.parse(record.posts?.find(post => post.id === record.id)?.date) || Date.parse(record.savedAt) || 0;
  return timestamp(b)-timestamp(a) || (Date.parse(b.savedAt)||0)-(Date.parse(a.savedAt)||0);
}

export async function ingest(posts, source) {
  return navigator.locks.request('tweetverse-catalog', async () => {
    const keys = [...new Set(posts.map(post => `post:${post.id}`))];
    const previous = await extensionApi().storage.local.get(keys);
    const changes={};
    for(const post of posts){
      const key=`post:${post.id}`;
      changes[key]=importPost(changes[key]??previous[key],post,source);
    }
    if (keys.length) await extensionApi().storage.local.set(changes);
    return keys.filter(key => !previous[key]).length;
  });
}

export async function changeRecord(id, transform) {
  await navigator.locks.request('tweetverse-catalog', async () => {
    const key = `post:${id}`;
    const record = (await extensionApi().storage.local.get(key))[key];
    if (record) await put(key, transform(record));
  });
}

export function threadPosts(posts, root) {
  const rootTime=Date.parse(root.date);
  const later=posts.filter(post=>post.id!==root.id&&post.handle===root.handle&&Date.parse(post.date)>=rootTime)
    .sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
  return [posts.find(post=>post.id===root.id)??root,...later];
}

export function accountsInCategory(accounts, category) {
  return category ? accounts.filter(account => account.topics.includes(category)) : accounts;
}

export function starterAccountUpdates(values) {
  if (values['ui:starter-accounts-v2']) return {};
  const defaults = [
    {handle: 'alexxubyte', topics: ['system design']},
    {handle: 'arpit_bhayani', topics: ['system design']},
    {handle: 'golang', topics: ['go']}
  ];
  if (!values['ui:starter-account-added']) defaults.push({handle: 'karpathy', topics: ['ai']});
  const changes = {
    'ui:starter-accounts-v2': true,
    'ui:starter-account-added': true,
    categories: [...new Set([...(values.categories ?? []), 'system design', 'go'])]
  };
  for (const account of defaults) {
    const key = `person:${account.handle}`;
    if (!values[key]) changes[key] = account;
  }
  return changes;
}

// Tolerate link-only legacy saves and malformed fields without making the entire feed unreadable.
export function readStoredPost(key,value){
  if(!value||typeof value!=='object')return null;
  const id=key.slice(5);
  const root=postLink(value.url??'')??(typeof value.handle==='string'?postLink('https://x.com/'+value.handle+'/status/'+id):null);
  if(!root||root.id!==id)return null;
  const posts=normalizePosts(Array.isArray(value.posts)?value.posts.map(post=>{
    if(!post||post.url)return post;
    const handle=typeof post.handle==='string'?accountHandle(post.handle):root.handle;
    return handle&&/^\d+$/.test(post.id??'')?{...post,url:`https://x.com/${handle}/status/${post.id}`}:null;
  }):[]);
  if(!posts.some(post=>post.id===id))posts.unshift({...root,text:typeof value.text==='string'?value.text:'',date:typeof value.date==='string'?value.date:''});
  return {...value,...root,posts,topics:Array.isArray(value.topics)?value.topics.filter(topic=>typeof topic==='string'&&topic.trim()):[],
    note:typeof value.note==='string'?value.note:'',savedAt:typeof value.savedAt==='string'?value.savedAt:'',
    creators:Array.isArray(value.creators)?value.creators.filter(handle=>typeof handle==='string'):[]};
}

export function readStoredAccount(value){
  const handle=typeof value?.handle==='string'?accountHandle(value.handle):null;
  if(!handle)return null;
  return {...value,handle,topics:Array.isArray(value.topics)?value.topics.filter(topic=>typeof topic==='string'&&topic.trim()):[]};
}

// Update only the verified signed-in account's membership; keep the saved post and its topics.
export function bookmarkMembership(record,owner,desired){
  const owners=new Set(Array.isArray(record.bookmarkOwners)?record.bookmarkOwners:[]);
  if(desired)owners.add(owner);else owners.delete(owner);
  return {...record,bookmarkOwners:[...owners],bookmarked:owners.size>0};
}

export async function importFollowingAccounts(owner,accounts){
  return navigator.locks.request('tweetverse-catalog',async()=>{
    const storage=extensionApi().storage.local;
    const handles=[...new Set(accounts.map(account=>typeof account?.handle==='string'?accountHandle(account.handle):null).filter(Boolean))];
    const keys=handles.map(handle=>'person:'+handle);
    const current=await storage.get(keys);
    const changes=Object.fromEntries(handles.map(handle=>{
      const key='person:'+handle,previous=current[key]??{handle,topics:[]};
      return [key,{...previous,handle,xFollowingOwners:[...new Set([...(previous.xFollowingOwners??[]),owner])]}];
    }));
    if(keys.length)await storage.set(changes);
    return keys.filter(key=>!current[key]).length;
  });
}
