import {catchupRecord} from './catchup-save.mjs';
import { updateHierarchyPicker, syncHierarchyPicker, showHierarchyPath } from './hierarchy-picker.mjs';
import {createAiWorkspace} from './ai-ui.mjs';
import {extensionApi,protectLocalStorage} from './webextension.mjs';
import {accountHandle, element, external, getCatalogueData, storageSnapshot, matches, mergeRecord, postLink, put, remove, topicsFrom} from './catalog.mjs';

import {changeRecord, datePredicate, dispositionOf, ingest, sortNewest, starterAccountUpdates, threadPosts, withinView, readStoredPost, readStoredAccount, bookmarkMembership, importFollowingAccounts} from './feed.mjs';
import {checkPublicFeed, findAccounts, readPublicPosts, requestPublicAccess, seriesRequest} from './public-feed.mjs';
import {readPage, readVisiblePublicPosts, requestXAccess, safePostUrl, XSignInRequired,readBookmarks,readFollowingAccounts,readXIdentity,readXHome,readFullPost} from './x-reader.mjs';

import {updateXAccount} from './x-account.mjs';
import {categoryChange, childPath, findTopicRecords, inTopic, matchingCategory, maxPathDepth, topicPaths, withParents} from './topics.mjs';
import {deleteLocalDraft, importLocalDrafts, listLocalDrafts, makeSeries, saveLocalDraft, seriesMarkdown} from './series.mjs';

const $ = selector => document.querySelector(selector);
const controls = ['#query', '#person', '#topic'].map($);
const status = $('#status');
let records = [];
let visible = [];
let people = [];
let categories = [];
let postTopics = [];
let visibleExcerpts = new Map();
let editingCategory = '';
let openTopicEditor = '';
let view = 'inbox';
let limit = 30;
let feedDepth=50;
let olderExhausted=false;
let renderedCards=new Map();
let refreshing = false;
let refreshRun;
let inboxCategory = '';
let refreshTimes = {};
let restoredPreferences = false;
let xOwner='';
let following=[];
let selectedFollowing=new Set();
let xAccountBusy=false;
let autoSync=false;
let syncTimer;
const attemptedSync=new Map();
const syncInterval=5*60*1000;
const titles = {topics: 'Find by topic', inbox: 'My accounts', xhome:'X Home', liked: 'My Feed', favorites: 'Favourites', bookmarks: 'X Bookmarks', skipped: 'Skipped', archived: 'Archive'};
const emptyMessages = {
  xhome:'Sign in to X, then refresh to see your personalized X timeline.',
  inbox: 'Your feed is ready. Enable automatic sync or add accounts to start reading.',
  liked: 'Save an inbox post or add an X link to start your feed.',
  favorites: 'Star a post to keep it here for quick reference.',
  bookmarks: 'Refresh bookmarks to review recent items from your X account.',
  skipped: 'Skipped posts appear here so you can recover them.',
  archived: 'Archived posts appear here.'
};

let aiWorkspace;
const ai = () => aiWorkspace ??= createAiWorkspace(() => postTopics);
$('#open-ai-settings').addEventListener('click', () => ai().settings());
$('#open-catchup').addEventListener('click', () => ai().catchup({
  snapshot: () => ({people, categories, records}),
  currentPeople: async () => {
    const data = await storageSnapshot(extensionApi().storage.local, key => key.startsWith('person:'));
    return Object.values(data).map(readStoredAccount).filter(Boolean).sort((a,b) => a.handle.localeCompare(b.handle));
  },
  saved: id => records.some(row => dispositionOf(row) === 'liked' && row.posts.some(post => post.id === id)),
  save: post => navigator.locks.request('tweetverse-catalog', async () => {
    const key = 'post:' + post.id;
    const previous = (await extensionApi().storage.local.get(key))[key];
    const record = catchupRecord(previous, post);
    if (!record) return false;
    await put(key, record);
    return true;
  })
}).catch(report));
$('#open-curator').addEventListener('click',()=>ai().curator(()=>({records,paths:postTopics,owner:xOwner,people,visible,view:titles[view]})));
$('#open-benchmark').addEventListener('click', () => ai().benchmark());

function report(error) {
  status.textContent = error.message;
}

function selectOptions(control, label, values) {
  const previous = control.value;
  control.replaceChildren(new Option(label, ''), ...values.map(value => new Option(value, value)));
  if (values.includes(previous)) control.value = previous;
}

function action(label, callback) {
  const button = element('button', label, 'secondary');
  button.type = 'button';
  button.addEventListener('click', async () => {
    try { await callback(); } catch(error) { report(error); }
  });
  return button;
}

function setDisposition(record, disposition) {
  return changeRecord(record.id, current => ({...current, disposition, archived: disposition === 'archived'}));
}

function postContent(post, originalUrl) {
  const content = element('div', '', 'post-content');
  const body = element('p', '', 'post-text');
  const links = new Map((post?.links ?? []).filter(link => link.label && safePostUrl(link.url)).map(link => [link.label, link.url]));
  let remaining = post?.text || '';
  const used = new Set();
  while (remaining) {
    const raw = /https:\/\/[^\s<>]+/.exec(remaining);
    let index = raw?.index ?? Infinity;
    let label = raw?.[0]?.replace(/[.,!?;:)]+$/, '') ?? '';
    let url = safePostUrl(label);
    for (const [candidate, target] of links) {
      const offset = remaining.indexOf(candidate);
      if (offset >= 0 && (offset < index || (offset === index && candidate.length >= label.length))) {
        index = offset;
        label = candidate;
        url = target;
      }
    }
    if (!label || !Number.isFinite(index)) {
      body.append(document.createTextNode(remaining));
      break;
    }
    body.append(document.createTextNode(remaining.slice(0, index)));
    if (url) {
      body.append(external(label, url));
      used.add(url);
    } else body.append(document.createTextNode(label));
    remaining = remaining.slice(index + label.length);
  }
  if (body.childNodes.length) content.append(body);
  for (const [label, url] of links) {
    if (!used.has(url)) content.append(external(label, url));
  }
  const images = element('div', '', 'post-media');
  for (const attachment of post?.media ?? []) {
    const url = safePostUrl(attachment.url, true);
    if (!url) continue;
    const link = external('', attachment.video ? originalUrl : url);
    const image = element('img');
    image.src = url;
    image.alt = attachment.alt || (attachment.video ? 'Video preview · open on X' : 'Image attached to the post');
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    link.append(image);
    if (attachment.video) link.append(element('span', 'Watch on X', 'media-label'));
    images.append(link);
  }
  if (images.childNodes.length) content.append(images);
  if (!content.childNodes.length) content.append(external('Open original post on X ↗', originalUrl));
  return content;
}

// Reading state belongs to the feed card and survives background refreshes.
const expandedPosts=new Set();
const expandedThreads=new Set();
const pendingPostReads=new Map();
const postReadMessages=new Map();
const continuationCandidates=new Map();

function isLongPost(post){
  return Boolean(post?.truncated||post?.text?.length>600||(post?.text?.match(/\n/g)?.length??0)>7);
}

async function loadPostContent(record,post=record.posts.find(item=>item.id===record.id),includeContinuations=false){
  if(!post)return;
  const key=post.id;
  if(pendingPostReads.has(key))return;
  pendingPostReads.set(key,true);
  postReadMessages.delete(key);
  render();
  try{
    if(!await requestXAccess())throw Error('Allow access to X to load this post.');
    const {root,posts}=await readFullPost(post.url);
    await changeRecord(record.id,current=>mergeRecord(current,{id:current.id,handle:current.handle,url:current.url},[root],[], ''));
    if(includeContinuations){
      const known=new Set(record.posts.map(item=>item.id));
      continuationCandidates.set(record.id,threadPosts(posts,root).filter(item=>!known.has(item.id)));
    }
    if(root.truncated)postReadMessages.set(key,'X still shows an excerpt. Open the original for the full post.');
  }catch(error){
    postReadMessages.set(key,error.message);
  }finally{
    pendingPostReads.delete(key);
    await refresh();
  }
}

function renderInlinePost(record,post){
  const section=element('div','','inline-post');
  const key=post?.id;
  const expanded=expandedPosts.has(key);
  const content=postContent(post,post?.url??record.url);
  const long=isLongPost(post);
  if(long&&!expanded)content.classList?.add('post-preview');
  section.append(content);
  if(!key)return section;
  if(long||expanded){
    const loading=pendingPostReads.has(key);
    const toggle=action(loading?'Loading full post…':expanded?'Show less':'Show more',async()=>{
      if(expanded){expandedPosts.delete(key);render();return;}
      expandedPosts.add(key);
      if(post.truncated)await loadPostContent(record,post);
      else render();
    });
    toggle.className='inline-reading-toggle';
    toggle.disabled=loading;
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.setAttribute('data-reading-key',record.id+'-'+key);
    section.append(toggle);
  }
  const message=postReadMessages.get(key);
  if(expanded&&message){
    const feedback=element('div','','inline-reading-feedback');
    const text=element('span',message);
    text.setAttribute('role','status');
    feedback.append(text,action('Retry',()=>loadPostContent(record,post)),external('Open on X ↗',post.url));
    section.append(feedback);
  }
  return section;
}

function renderInlineThread(record){
  const section=element('section','','inline-thread');
  const root=record.posts.find(post=>post.id===record.id);
  if(record.posts.length>1){
    const expanded=expandedThreads.has(record.id);
    const toggle=action(expanded?'Hide thread':`Show thread · ${record.posts.length} posts`,async()=>{
      if(expanded)expandedThreads.delete(record.id);else expandedThreads.add(record.id);
      render();
    });
    toggle.className='inline-reading-toggle';
    toggle.setAttribute('aria-expanded',String(expanded));
    section.append(toggle);
    if(!expanded)return section;
    for(const post of record.posts.filter(item=>item.id!==record.id)){
      const continuation=element('div','','inline-continuation');
      continuation.append(external('@'+post.handle,post.url),renderInlinePost(record,post));
      section.append(continuation);
    }
  }
  const load=action(pendingPostReads.has(record.id)?'Loading conversation…':'Find visible continuations',async()=>{
    expandedThreads.add(record.id);
    expandedPosts.add(record.id);
    await loadPostContent(record,root,true);
  });
  load.disabled=pendingPostReads.has(record.id);
  load.className='inline-reading-toggle';
  const options=continuationCandidates.get(record.id);
  // Keep reply retrieval explicit and avoid automatically associating unrelated posts.
  const details=element('details','','inline-conversation');
  details.append(element('summary','Conversation'),load);
  details.open=expandedThreads.has(record.id);
  if(options){
    details.open=true;
    if(!options.length)details.append(element('p','No additional same-author posts were found.','muted'));
    else{
      details.append(element('p','Select the visible same-author posts that belong to this thread.','muted'));
      const known=new Set(record.posts.map(post=>post.id));
      const choices=options.filter(post=>!known.has(post.id)).map(post=>{
        const checkbox=element('input');checkbox.type='checkbox';
        const label=element('label','','choice');
        label.append(checkbox,element('span',post.text||'Saved link'),external('View on X ↗',post.url));
        details.append(label);return {post,checkbox};
      });
      if(choices.length)details.append(action('Add selected to thread',async()=>{
        const selected=choices.filter(choice=>choice.checkbox.checked).map(choice=>choice.post);
        if(!selected.length)return;
        await changeRecord(record.id,current=>mergeRecord(current,{id:current.id,handle:current.handle,url:current.url},selected,[], ''));
        await refresh();
      }));
    }
  }
  section.append(details);
  return section;
}

function renderTopicEditor(record) {
  const edit = element('details', '', 'topic-editor');
  edit.open = openTopicEditor === record.id;
  edit.append(element('summary', 'Topics and note'));

  const form = element('form');
  const picker = element('select');
  const pickerLabel = element('label', 'Add existing topic');
  pickerLabel.append(picker);
  updateHierarchyPicker(picker, 'Choose a topic or subtopic', postTopics.filter(topic => !record.topics.includes(topic)));
  const create = element('details');
  create.append(element('summary', 'Create a topic or subtopic'));
  const name = element('input');
  name.maxLength = 60;
  const nameLabel = element('label', 'Name');
  nameLabel.append(name);
  const parent = element('select');
  const parentLabel = element('label', 'Parent topic');
  parentLabel.append(parent);
  updateHierarchyPicker(parent, 'No parent', postTopics.filter(topic => topic.split(' → ').length < maxPathDepth));

  const note = element('textarea');
  note.value = record.note ?? '';
  const noteLabel = element('label', 'Note');
  noteLabel.append(note);
  const feedback = element('p');
  feedback.setAttribute('role', 'status');
  const save = async (add, remove, noteValue) => {
    await navigator.locks.request('tweetverse-catalog', async () => {
      const key = `post:${record.id}`;
      const storage = extensionApi().storage.local;
      const values = await storage.get([key, 'post-topics']);
      const current = values[key];
      if (!current) throw new Error('This post is no longer in Tweetverse.');
      const topics = [...new Set([...(current.topics??[]).filter(topic => topic !== remove), ...(add ? [add] : [])])];
      openTopicEditor = record.id;
      const changes = {[key]: {...current, topics, note: noteValue ?? current.note}};
      if (add || remove) {
        changes['post-topics'] = [...new Set([...(values['post-topics'] ?? []), add || remove])];
      }
      await storage.set(changes);
    });
  };
  const saveAction = (label, update) => {
    const button = action(label, async () => {
      button.disabled = true;
      try {
        await update();
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
    return button;
  };
  const assigned = element('div', '', 'tags');
  for (const topic of record.topics) {
    const button = saveAction(`${topic} ×`, () => save('', topic, note.value.trim()));
    showHierarchyPath(button, topic, ' \u00d7');
    button.setAttribute('aria-label', `Remove topic ${topic.split(' \u2192 ').join(', ')}`);
    assigned.append(button);
  }
  const add = saveAction('Add topic', async () => {
    if (picker.value) await save(picker.value, '', note.value.trim());
  });
  add.disabled = true;
  picker.addEventListener('change', () => { add.disabled = !picker.value; });
  create.append(nameLabel, parentLabel, saveAction('Create and add', () => save(childPath(parent.value, name.value), '', note.value.trim())));
  form.append(assigned, pickerLabel, add, create, noteLabel, element('button', 'Save note'), feedback);
  form.addEventListener('submit', event => {
    event.preventDefault();
    save('', '', note.value.trim()).catch(error => { feedback.textContent = error.message; });
  });
  edit.append(form);
  return edit;
}

function renderRecord(record, excerpt = '') {
  const card = element('article', '', 'record');
  const header = element('div', '', 'record-header');
  const rootPost = record.posts.find(post => post.id === record.id);
  const identity = element('div', '', 'identity');
  const avatar = element('span', record.handle.slice(0, 1).toUpperCase(), 'avatar');
  avatar.setAttribute('aria-hidden', 'true');
  const avatarUrl = safePostUrl(rootPost?.avatar, true);
  if (avatarUrl) {
    const image = element('img');
    image.src = avatarUrl;
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    avatar.replaceChildren(image);
  }
  identity.append(avatar, external(`@${record.handle}`, record.url));
  const date = rootPost?.date && new Date(rootPost.date);
  header.append(identity);
  if (date && Number.isFinite(date.getTime())) header.append(element('span', date.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}), 'muted'));
  card.append(header, renderInlinePost(record,rootPost),renderInlineThread(record));
  if (excerpt) {
    const match = element('div', '', 'topic-match');
    match.append(element('strong', 'Match inside thread'), element('p', excerpt, 'post-text'));
    card.append(match);
  }
  const tags = element('div', '', 'tags');
  for (const topic of record.topics) {
    const button = action(topic, async () => {
      $('#views').querySelector('[data-view=topics]').click();
      $('#topic').value = topic;
      render();
    });
    showHierarchyPath(button, topic);
    button.setAttribute('aria-label', `Find topic ${topic.split(' \u2192 ').join(', ')}`);
    tags.append(button);
  }
  if (record.topics.length) card.append(tags);
  if (record.note) card.append(element('p', record.note, 'note'));
  const edit = renderTopicEditor(record);
  const disposition = dispositionOf(record);
  const buttons = element('div', '', 'record-actions');
  if (disposition === 'new' || disposition === 'skipped') {
    buttons.append(action('Save', () => setDisposition(record, 'liked')));
  }
  if (disposition === 'new') buttons.append(action('Ignore', async () => {
    await setDisposition(record, 'skipped');
    status.replaceChildren(document.createTextNode('Post ignored. '), action('Undo', async () => {
      await changeRecord(record.id, current => dispositionOf(current) === 'skipped'
        ? {...current, disposition: 'new', archived: false} : current);
      status.textContent = 'Ignore undone.';
    }));
  }));
  if (disposition === 'skipped') buttons.append(action('Undo skip', () => setDisposition(record, 'new')));
  if (disposition === 'liked') buttons.append(action('Archive', () => setDisposition(record, 'archived')));
  if (disposition === 'archived') buttons.append(action('Restore', () => setDisposition(record, 'liked')));
  const favorite = action(record.favorite ? '★ Favourited' : '☆ Favourite', () =>
    changeRecord(record.id, current => ({...current, favorite: !current.favorite})));
  favorite.setAttribute('aria-pressed', String(Boolean(record.favorite)));
  buttons.append(favorite);
  buttons.append(action('Add to series', async () => {
    addSeriesRecords([record]);
    openSeries();
  }));
  if (rootPost?.text?.trim()) {
    const aiActions = element('div', '', 'ai-card-actions');
    for (const [mode,label] of [['analysis','✦ Analyze'],['chat','Chat'],['topic','Suggest topic']]) {
      const control = action(label, () => ai().open(record, rootPost.text, mode));
      control.className = 'ai-launch';
      aiActions.append(control);
    }
    buttons.append(aiActions);
  }
  if(xOwner){
    const bookmarked=withinView(record,'bookmarks',xOwner);
    buttons.append(action(bookmarked?'Bookmarked · Remove':'Bookmark on X',()=>changeXBookmark(record,!bookmarked)));
  }
  buttons.append(external('View on X ↗', record.url));
  card.append(buttons, edit);
  return card;
}

function render() {
  $('#topic-title').textContent = view === 'inbox' ? 'Category' : 'Topic';
  const options = view === 'inbox' ? categories : postTopics;
  updateHierarchyPicker($('#topic'), view === 'inbox' ? 'All categories' : 'All topics', [...new Set(options)].sort());
  if (view === 'inbox' && [...$('#topic').options].some(option => option.value === inboxCategory)) {
    $('#topic').value = inboxCategory;
    syncHierarchyPicker($('#topic'));
  }
  const topic = $('#topic').value;
  const scoped = view === 'inbox' ? accountsForCategory(topic) : people;
  const handles = view === 'inbox' ? scoped.map(account => account.handle)
    : [...new Set([...people.map(account => account.handle), ...records.flatMap(record => [record.handle, ...record.posts.map(post => post.handle)])])].sort();
  selectOptions($('#person'), 'All people', handles);
  const [query, person] = controls.map(control => control.value);
  const from = $('#date-from').value;
  const through = $('#date-to').value;
  const days = view === 'inbox' ? refreshScope().days : 0;
  const hasDateRange = days || from || through;
  const dated = datePredicate({days, from, through});
  const followed = new Set(scoped.map(account => account.handle));
  const byTopic = view === 'topics';
  const hits = byTopic ? findTopicRecords(records.filter(record => matches(record, '', person, '')), query, $('#result-kind').value, topic) : [];
  visibleExcerpts = new Map(hits.map(hit => [hit.record.id, hit.excerpt]));
  const showReviewed = $('#show-reviewed').checked;
  visible = byTopic ? hits.map(hit => hit.record) : records.filter(record => withinView(record, view,xOwner)
    && (view !== 'bookmarks' || showReviewed || !['skipped', 'archived'].includes(dispositionOf(record)))
    && (view !== 'inbox' || followed.has(record.handle))
    && (view === 'inbox' || inTopic(record.topics, topic))
    && matches(record, query, person, ''));
  visible = visible.filter(dated);
  const refreshKey = view === 'xhome' ? 'xhome:'+xOwner : view === 'bookmarks' ? 'bookmarks:'+xOwner : view === 'inbox' ? `inbox:${topic}` : '';
  const last = refreshTimes[refreshKey];
  $('#last-refresh').hidden = !last;
  $('#last-refresh').textContent = last ? `Last refreshed ${new Date(last).toLocaleString()}` : '';
  $('#count').textContent = `${visible.length} ${visible.length === 1 ? 'post' : 'posts'}${days ? ` · last ${days} days` : ''}`;
  $('#heading').textContent = titles[view];
  $('#topic-scope').hidden = !byTopic;
  const publicQuery = query.trim() || topic.replace(' → ', ' ');
  const publicLink = $('#search-on-x');
  publicLink.hidden = !byTopic || !publicQuery;
  if (publicQuery) {
    const url = new URL('https://x.com/search');
    url.searchParams.set('q', publicQuery);
    publicLink.href = url.href;
  }
  $('#result-kind-label').hidden = !byTopic;
  $('#refresh').hidden = !['inbox', 'bookmarks','xhome'].includes(view);
  $('#sync-indicator').parentElement && ($('#sync-indicator').parentElement.hidden=$('#refresh').hidden);
  $('#fetch-options').hidden = view !== 'inbox';
  $('#feed-settings').hidden=!['inbox','bookmarks'].includes(view);
  $('#bookmark-options').hidden=view!=='bookmarks';
  $('#bookmark-owner').textContent=xOwner?'Connected X account · @'+xOwner:'Sign in to X and refresh to identify your account.';
  $('#refresh-report').hidden = !refreshRun || refreshRun.view !== view ||
    (view === 'inbox' && (refreshRun.category !== topic || refreshRun.person !== person));
  $('#open-bookmarks').hidden = view !== 'bookmarks';
  $('#show-reviewed-label').hidden = view !== 'bookmarks';
  $('#series-from-view').hidden = !visible.length || !['topics', 'inbox', 'liked'].includes(view);
  $('#add-filtered').disabled = !visible.length;
  $('#export').hidden = view !== 'liked' || !visible.length;
  $('#more').textContent=limit>=visible.length?'Load older posts':'Show more';
  $('#more').hidden = limit >= visible.length && !(view==='xhome'&&autoSync&&visible.length&&!olderExhausted&&feedDepth<500);
  $('#refresh').textContent = refreshing ? 'Refreshing…' : view === 'bookmarks' ? 'Refresh bookmarks' : view==='xhome'?'Refresh X Home'
    : view === 'inbox' && topic ? `Refresh ${topic}` : 'Refresh feed';
  const list = $('#records');
  const focused=document.activeElement;
  const readingKey=focused?.getAttribute?.('data-reading-key');
  if (visible.length) {
    const nextCards=new Map();
    const cards=visible.slice(0,limit).map(record=>{
      const excerpt=visibleExcerpts.get(record.id);
      const signature=JSON.stringify([record,excerpt,view,xOwner,openTopicEditor,postTopics,expandedThreads.has(record.id),continuationCandidates.get(record.id),record.posts.map(post=>[expandedPosts.has(post.id),pendingPostReads.has(post.id),postReadMessages.get(post.id)])]);
      const cached=renderedCards.get(record.id);
      const entry=cached?.signature===signature?cached:{signature,node:renderRecord(record,excerpt)};
      nextCards.set(record.id,entry);return entry.node;
    });
    renderedCards=nextCards;
    if(typeof list.insertBefore==='function'){
      const keep=new Set(cards);
      for(const child of [...list.children])if(!keep.has(child))child.remove();
      cards.forEach((card,index)=>{if(list.children[index]!==card)list.insertBefore(card,list.children[index]??null);});
    }else if(cards.length!==list.children.length||cards.some((card,index)=>card!==list.children[index]))list.replaceChildren(...cards);
    if(readingKey&&!focused.isConnected&&/^[0-9]+-[0-9]+$/.test(readingKey))list.querySelector?.('[data-reading-key="'+readingKey+'"]')?.focus({preventScroll:true});
    return;
  }
  renderedCards.clear();
  if (query.trim()) {
    const empty = element('div', '', 'empty');
    empty.append(element('p', 'No collected posts match this search.'));
    const suggestion = view === 'inbox' ? matchingCategory(query, categories) : '';
    if (suggestion) empty.append(action(`Browse category: ${suggestion}`, async () => {
      $('#query').value = '';
      $('#person').value = '';
      $('#topic').value = suggestion;
      $('#topic').dispatchEvent(new Event('input'));
    }));
    empty.append(action('Clear search', async () => {
      $('#query').value = '';
      $('#query').dispatchEvent(new Event('input'));
      $('#query').focus();
    }));
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(element('p', person || topic || hasDateRange ? 'No collected posts match these filters.'
    : view === 'inbox' && people.length ? 'Refresh the inbox to load recent posts from your accounts.' : emptyMessages[view], 'empty'));

}

function accountsForCategory(topic) {
  return people.filter(account => inTopic(account.topics, topic));
}

function resetCategoryForm() {
  editingCategory = '';
  $('#category-form').reset();
  syncHierarchyPicker($('#category-form').elements.parent);
  $('#category-submit').textContent = $('#taxonomy').value === 'post' ? 'Add topic' : 'Add category';
  $('#category-cancel').hidden = true;
}

const expandedBranches = new Set();
$('#category-search').addEventListener('input', renderCategories);

function renderCategories() {
  const form = $('#category-form');
  const kind = $('#taxonomy').value;
  for (const button of $('#taxonomy-switch').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.value === kind));
  }
  const labels = kind === 'post' ? postTopics : categories;
  const noun = kind === 'post' ? 'topic' : 'category';
  updateHierarchyPicker(form.elements.parent, 'No parent', labels.filter(label => !editingCategory || !inTopic([label], editingCategory)));
  const query = $('#category-search').value.trim().toLowerCase();
  const shown = labels.filter(path => !query || path.includes(query) ||
    labels.some(other => other.includes(query) && inTopic([other], path)));
  const children = new Map();
  const source = kind === 'post' ? records : people;
  const counts = new Map();
  for (const entry of source) for (const path of withParents(entry.topics ?? [])) {
    counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  for (const path of shown) {
    const parent = path.split(' → ').slice(0, -1).join(' → ');
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(path);
  }
  function branch(category) {
    const item = element('li', '', 'tree-node');
    const row = element('div', '', 'tree-row');
    const nested = children.get(category) ?? [];
    const key = kind + ':' + category;
    const subtree = element('ul', '', 'tree-children');
    const expanded = query || expandedBranches.has(key) || (!category.includes(' → ') && !expandedBranches.has('closed:' + key));
    subtree.hidden = !expanded;
    if (nested.length) {
      const disclosure = action(expanded ? '▾' : '▸', async () => {
        if (expanded) { expandedBranches.delete(key); expandedBranches.add('closed:' + key); }
        else { expandedBranches.add(key); expandedBranches.delete('closed:' + key); }
        renderCategories();
      });
      disclosure.className = 'tree-disclosure';
      disclosure.setAttribute('aria-expanded', String(Boolean(expanded)));
      disclosure.setAttribute('aria-label', 'Toggle ' + category);
      row.append(disclosure);
    }
    const label = action(category.split(' → ').at(-1), async () => {
      if (view !== (kind === 'post' ? 'topics' : 'inbox')) {
        $('#views').querySelector('[data-view=' + (kind === 'post' ? 'topics' : 'inbox') + ']').click();
      }
      if (kind === 'person') inboxCategory = category;
      $('#topic').value = category;
      render();
    });
    label.className = 'tree-label';
    row.append(label, element('span', String(counts.get(category) ?? 0), 'tree-count'));
    const menu = element('details', '', 'tree-menu');
    const summary = element('summary', '⋯');
    summary.setAttribute('aria-label', 'Manage ' + category);
    menu.append(summary, action('Add child', async () => {
      editingCategory = '';
      expandedBranches.add(key);
      renderCategories();
      form.elements.name.value = '';
      form.elements.parent.value = category;
      syncHierarchyPicker(form.elements.parent);
      $('#category-submit').textContent = 'Add ' + noun;
      $('#category-cancel').hidden = false;
      form.elements.name.focus();
    }), action('Rename / move', async () => {
      editingCategory = category;
      renderCategories();
      const parts = category.split(' → ');
      form.elements.name.value = parts.at(-1);
      form.elements.parent.value = parts.slice(0, -1).join(' → ');
      syncHierarchyPicker(form.elements.parent);
      $('#category-submit').textContent = 'Save ' + noun;
      $('#category-cancel').hidden = false;
      form.elements.name.focus();
    }), action('Delete branch', async () => {
      if (!window.confirm('Delete “' + category + '” and its descendants? Assignments will be removed.')) return;
      await navigator.locks.request('tweetverse-catalog', async () => {
        await extensionApi().storage.local.set(categoryChange(await getCatalogueData(), category, '', kind));
      });
      resetCategoryForm();
      renderCategories();
      $('#category-status').textContent = 'Deleted ' + noun + '.';
    }));
    row.append(menu);
    item.append(row);
    if (nested.length) {
      subtree.append(...nested.map(branch));
      item.append(subtree);
    }
    return item;
  }
  const roots = children.get('') ?? [];
  $('#category-list').replaceChildren(...(roots.length ? roots.map(branch) :
    [element('li', query ? 'No matches' : 'No categories yet', 'muted')]));

}

$('#taxonomy-switch').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.value === $('#taxonomy').value) return;
  $('#taxonomy').value = button.value;
  resetCategoryForm();
  $('#category-status').textContent = '';
  renderCategories();
});
$('#category-cancel').addEventListener('click', () => {
  resetCategoryForm();
  renderCategories();
});
$('#category-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const name = form.elements.name.value.trim().toLowerCase();
  const parent = form.elements.parent.value;
  const original = editingCategory;
  const kind = $('#taxonomy').value;
  const tree = kind === 'post' ? 'post-topics' : 'categories';
  const status = $('#category-status');
  const button = $('#category-submit');
  button.disabled = true;
  try {
    const destination = childPath(parent, name);
    await navigator.locks.request('tweetverse-catalog', async () => {
      const entries = await getCatalogueData();
      const all = withParents([...(entries[tree] ?? []), ...Object.entries(entries)
        .filter(([key]) => key.startsWith(kind + ':')).flatMap(([, record]) => record.topics ?? [])]);
      if (parent && (!all.includes(parent) || (original && inTopic([parent], original)))) {
        throw new Error('Choose a parent outside this branch.');
      }
      if ([destination, ...all.filter(label => original && inTopic([label], original))
        .map(label => destination + label.slice(original.length))].some(label => label.split(' → ').length > maxPathDepth)) {
        throw new Error(`Use up to ${maxPathDepth} levels.`);
      }
      if (destination !== original && all.includes(destination)) throw new Error('That name already exists here.');
      const changes = original ? categoryChange(entries, original, destination, kind) : {[tree]: entries[tree] ?? []};
      changes[tree] = [...new Set([...changes[tree], destination])];
      await extensionApi().storage.local.set(changes);
    });
    resetCategoryForm();
    renderCategories();
    status.textContent = original ? 'Changes saved.' : 'Added.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

let refreshVersion = 0;
async function refresh() {
  const version = ++refreshVersion;
  const entries = Object.entries(await getCatalogueData());
  if (version !== refreshVersion) return;
  records = entries.filter(([key]) => key.startsWith('post:')).map(([key, value]) => readStoredPost(key,value)).filter(Boolean)
    .sort(sortNewest);
  people = entries.filter(([key]) => key.startsWith('person:')).map(([, value]) => readStoredAccount(value)).filter(Boolean)
    .sort((a, b) => a.handle.localeCompare(b.handle));
  const settings = Object.fromEntries(entries);
  refreshTimes = settings['ui:refresh-times'] ?? {};
  if(restoredPreferences&&autoSync!==(settings['ui:auto-sync']===true)){autoSync=settings['ui:auto-sync']===true;scheduleSync();}
  const owner=settings['ui:x-account']??'';
  if(owner!==xOwner){xOwner=owner;selectedFollowing.clear();}
  following=xOwner?(settings['ui:x-following:'+xOwner]??[]):[];
  renderXFollowing();
  if (!restoredPreferences) {
    inboxCategory = settings['ui:inbox-category'] ?? '';
    if(Object.hasOwn(titles,settings['ui:active-view'])){view=settings['ui:active-view'];for(const tab of $('#views').querySelectorAll('button'))tab.setAttribute('aria-pressed',String(tab.dataset.view===view));}
    autoSync=settings['ui:auto-sync']===true;
    restoredPreferences = true;
    scheduleSync();
  }
  categories = withParents([...(settings.categories ?? []), ...people.flatMap(account => account.topics)]);
  postTopics = withParents([...(settings['post-topics'] ?? []), ...records.flatMap(record => record.topics)]);
  renderCategories();
  $('#people').replaceChildren(...people.map(person => {
    const row = element('div', '', 'person');
    const details = element('div');
    details.append(external(`@${person.handle}`, `https://x.com/${person.handle}`));
    if (person.topics.length) {
      const paths = element('div', '', 'account-paths muted');
      for (const topic of person.topics) {
        const path = showHierarchyPath(element('p', '', 'account-path'), topic);
        path.setAttribute('aria-label', topic.split(' \u2192 ').join(', '));
        paths.append(path);
      }
      details.append(paths);
    }
    const button = action('Remove', () => navigator.locks.request('tweetverse-catalog',()=>remove(`person:${person.handle}`)));
    button.setAttribute('aria-label', `Remove @${person.handle}`);
    const edit = action('Edit', async () => {
      useAccount(person.handle);
    });
    const actions = element('div', '', 'account-actions');
    actions.append(edit, button);
    if(xOwner)actions.append(action(person.xFollowingOwners?.includes(xOwner)||following.some(account=>account.handle===person.handle)?'Unfollow on X':'Follow on X',()=>changeXFollowing(person.handle,!(person.xFollowingOwners?.includes(xOwner)||following.some(account=>account.handle===person.handle)))));
    row.append(details, actions);
    return row;
  }));
  $('#account-categories').replaceChildren(...categories.map(category => new Option(category, category)));
  renderAccountCategories();
  render();
}

function filteredFollowing(){
  const query=($('#following-search').value??'').trim().toLowerCase().replace(/^@/,'');
  return following.filter(account=>!query||account.handle.includes(query)||(account.name??'').toLowerCase().includes(query));
}

function renderXFollowing(){
  $('#x-identity').textContent=xOwner?'Last verified X account · @'+xOwner:'X connection not checked.';
  const displayed=filteredFollowing();
  $('#following-list').replaceChildren(...displayed.map(account=>{
    const row=element('div','','person');
    const checkbox=element('input');checkbox.type='checkbox';checkbox.checked=selectedFollowing.has(account.handle);
    checkbox.setAttribute('aria-label','Select @'+account.handle);
    checkbox.addEventListener('change',()=>{
      if(checkbox.checked)selectedFollowing.add(account.handle);else selectedFollowing.delete(account.handle);
      $('#import-following').disabled=xAccountBusy||!selectedFollowing.size;
    });
    const identity=element('div');
    identity.append(external('@'+account.handle,'https://x.com/'+account.handle));
    if(account.name&&account.name!==account.handle)identity.append(element('p',account.name,'muted'));
    if(people.some(person=>person.handle===account.handle))identity.append(element('small','In Tweetverse','muted'));
    const unfollow=action('Unfollow on X',()=>changeXFollowing(account.handle,false));
    row.append(checkbox,identity,unfollow);return row;
  }));
  $('#select-following').disabled=xAccountBusy||!displayed.length;
  $('#import-following').disabled=xAccountBusy||!selectedFollowing.size;
}

async function withXAccountOperation(task){
  if(xAccountBusy)return;
  xAccountBusy=true;
  for(const id of ['#connect-x','#load-following','#import-following','#select-following'])$(id).disabled=true;
  const feedback=$('#x-account-status');
  try{await task(feedback);}catch(error){feedback.textContent=error.message;status.textContent=error.message;}
  finally{xAccountBusy=false;$('#connect-x').disabled=$('#load-following').disabled=false;renderXFollowing();maybeSync().catch(report);}
}

$('#following-search').addEventListener('input',renderXFollowing);
$('#select-following').addEventListener('click',()=>{
  for(const account of filteredFollowing())selectedFollowing.add(account.handle);
  renderXFollowing();
});
$('#connect-x').addEventListener('click',()=>withXAccountOperation(async feedback=>{
  if(!await requestXAccess())throw Error('Allow X access first.');
  feedback.textContent='Checking the signed-in X account…';
  const owner=await readXIdentity();
  xOwner=owner;selectedFollowing.clear();
  autoSync=true;
  await extensionApi().storage.local.set({'ui:x-account':owner,'ui:auto-sync':true});
  scheduleSync();
  await refresh();
  feedback.textContent='Connected as @'+owner+'. X Home and X Bookmarks are ready.';
  $('#views').querySelector('[data-view=xhome]')?.click();
}));
$('#load-following').addEventListener('click',()=>withXAccountOperation(async feedback=>{
  const requested=Number($('#following-limit').value);
  if(!Number.isInteger(requested)||requested<1||requested>2000)throw Error('Enter a following limit from 1 to 2,000.');
  if(!await requestXAccess())throw Error('Allow X access first.');
  feedback.textContent='Reading your signed-in X following list…';
  const result=await readFollowingAccounts(requested,progress=>{feedback.textContent='Following · '+progress.retrieved+'/'+progress.limit+' collected';});
  xOwner=result.owner;selectedFollowing.clear();
  await navigator.locks.request('tweetverse-catalog',async()=>{
    const storage=extensionApi().storage.local;
    const key='ui:x-following:'+xOwner;
    const previous=(await storage.get(key))[key]??[];
    const merged=result.coverage?.reason==='empty'?[]:[...new Map([...previous,...result.accounts].map(account=>[account.handle,account])).values()];
    await storage.set({'ui:x-account':xOwner,[key]:merged});
  });
  await refresh();
  feedback.textContent=result.accounts.length+' following accounts retrieved'+coverageText(result.coverage)+'. Previously cached accounts are retained unless unfollowing is verified.';
}));
$('#import-following').addEventListener('click',()=>withXAccountOperation(async feedback=>{
  if(!xOwner)throw Error('Connect to X first.');
  const chosen=following.filter(account=>selectedFollowing.has(account.handle));
  if(!chosen.length)return;
  const added=await importFollowingAccounts(xOwner,chosen);
  selectedFollowing.clear();await refresh();
  feedback.textContent=added+' new accounts added to Tweetverse. Existing categories were preserved.';
}));

async function changeXBookmark(record,desired){
  return withXAccountOperation(async feedback=>{
    const owner=xOwner;
    if(!owner)throw Error('Connect to X first.');
    if(!window.confirm((desired?'Bookmark':'Remove bookmark for')+' this post on X as @'+owner+'? Your local post, topics and notes will be retained.'))return;
    if(!await requestXAccess())throw Error('Allow X access first.');
    feedback.textContent=status.textContent='Verifying X bookmark…';
    await updateXAccount({kind:'bookmark',handle:record.handle,id:record.id,owner,desired});
    await changeRecord(record.id,current=>bookmarkMembership(current,owner,desired));
    feedback.textContent=status.textContent=desired?'Bookmark verified on X.':'Bookmark removed from X. Local post retained.';
  });
}

async function changeXFollowing(handle,desired){
  return withXAccountOperation(async feedback=>{
    const owner=xOwner;
    if(!owner)throw Error('Connect to X first.');
    if(!window.confirm((desired?'Follow':'Unfollow')+' @'+handle+' on X as @'+owner+'? Local Tweetverse accounts and posts will be retained.'))return;
    if(!await requestXAccess())throw Error('Allow X access first.');
    feedback.textContent='Verifying X following state…';
    await updateXAccount({kind:'following',handle,owner,desired});
    await navigator.locks.request('tweetverse-catalog',async()=>{
      const storage=extensionApi().storage.local;
      const listKey='ui:x-following:'+owner,personKey='person:'+handle;
      const values=await storage.get([listKey,personKey]);
      const cached=(values[listKey]??[]).filter(account=>account.handle!==handle);
      if(desired)cached.push({handle,name:handle,id:handle});
      const changes={[listKey]:cached};
      if(values[personKey]){
        const memberships=new Set(values[personKey].xFollowingOwners??[]);
        if(desired)memberships.add(owner);else memberships.delete(owner);
        changes[personKey]={...values[personKey],xFollowingOwners:[...memberships]};
      }
      await storage.set(changes);
    });
    selectedFollowing.delete(handle);
    await refresh();
    feedback.textContent=(desired?'Now following ':'Unfollowed ')+'@'+handle+' on X. Local collection retained.';
  });
}

function renderAccountCategories() {
  const input = $('#follow').elements?.topics;
  if (!input) return;
  let selected = topicsFrom(input.value);
  try { selected = topicPaths(selected); } catch { /* Manual input may be incomplete. */ }
  const list = $('#account-selected-categories');
  list.replaceChildren(...selected.map(topic => {
    const button = action('', () => {
      input.value = selected.filter(value => value !== topic).join(', ');
      renderAccountCategories();
    });
    showHierarchyPath(button, topic, ' \u00d7');
    button.setAttribute('aria-label', `Remove category ${topic.split(' \u2192 ').join(', ')}`);
    return button;
  }));
  const picker = $('#account-category-picker');
  updateHierarchyPicker(picker, 'Choose a category', categories.filter(value => !selected.includes(value)));
  $('#add-account-category').disabled = !picker.value;
}
$('#account-category-picker').addEventListener('change', () => {
  $('#add-account-category').disabled = !$('#account-category-picker').value;
});
$('#add-account-category').addEventListener('click', () => {
  const input = $('#follow').elements.topics, picker = $('#account-category-picker');
  if (!picker.value) return;
  input.value = [...topicsFrom(input.value), picker.value].join(', ');
  picker.value = '';
  renderAccountCategories();
});
$('#follow').elements?.topics?.addEventListener('input', renderAccountCategories);
function useAccount(handle) {
  const form = $('#follow');
  const existing = people.find(account => account.handle === handle);
  form.elements.handle.value = handle;
  form.elements.topics.value = existing?.topics.join(', ') ?? ($('#topic').value && view === 'inbox' ? $('#topic').value : '');
  const panel = form.closest?.('details');
  if (panel) panel.open = true;
  renderAccountCategories();
  form.querySelector?.('.hierarchy-summary')?.focus();
}

$('#account-search').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const query = new FormData(form).get('query').trim();
  const buttons = [...form.querySelectorAll('button')];
  const status = $('#account-search-status');
  const results = $('#account-results');
  results.hidden = true;
  results.replaceChildren();
  for (const button of buttons) button.disabled = true;
  status.textContent = 'Looking up account…';
  try {
    if (!query) throw new Error('Enter a name or @handle.');
    const mode = event.submitter?.value;
    if (mode !== 'name' && mode !== 'api') {
      const handle = accountHandle(query);
      if (!handle) throw new Error('Enter an exact X handle, or search your saved accounts.');
      useAccount(handle);
      status.textContent = `Ready to add @${handle}. Choose categories if needed, then click Save account.`;
      return;
    }
    let accounts;
    if (mode === 'api') {
      await publicFeedReady();
      accounts = await findAccounts(query);
    } else {
      const term = query.toLowerCase().replace(/^@/, '').replace(/[^a-z0-9]/g, '');
      accounts = term ? people.filter(account => account.handle.replace(/_/g, '').includes(term)) : [];
    }
    status.textContent = accounts.length ? `${accounts.length} results` : mode === 'api'
      ? 'No matching accounts found.'
      : 'No saved handles match. Use an exact @handle to add someone, or choose Search X API for name discovery.';
    results.hidden = !accounts.length;
    results.replaceChildren(...accounts.map(account => {
      const item = element('li');
      const profile = external(`${account.name || account.handle} · @${account.handle}`, `https://x.com/${account.handle}`);
      item.append(profile);
      if (account.description) item.append(element('p', account.description, 'muted'));
      if (account.protected) {
        item.append(element('p', 'Protected account', 'muted'));
      } else {
        const saved = people.some(person => person.handle === account.handle);
        item.append(action(saved ? 'Edit categories' : 'Select account', async () => useAccount(account.handle)));
      }
      return item;
    }));
  } catch (error) {
    status.textContent = error.message;
  } finally {
    for (const button of buttons) button.disabled = false;
  }
});

function onSubmit(selector, submit) {
  $(selector).addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type=submit], button:not([type])');
    const feedback = selector === '#manual' ? $('#manual-status') : status;
    button.disabled = true;
    feedback.textContent = '';
    try {
      const message = await submit(new FormData(form));
      form.reset();
      if (selector === '#follow') renderAccountCategories();
      feedback.textContent = message || (selector === '#manual' ? 'Saved to My Feed.' : 'Saved.');
    } catch (error) {
      report(error);
      if (feedback !== status) feedback.textContent = error.message || String(error);
    } finally {
      button.disabled = false;
    }
  });
}

onSubmit('#follow', async data => {
  const handle = accountHandle(data.get('handle'));
  if (!handle) throw new Error('Enter an X handle with up to 15 letters, numbers, or underscores.');
  await navigator.locks.request('tweetverse-catalog', async()=>{
    const key='person:'+handle;const previous=(await extensionApi().storage.local.get(key))[key];
    await put(key,{...previous,handle,topics:topicPaths(topicsFrom(data.get('topics')))});
  });
  await refresh();
  return `Added @${handle}. Choose the account in My accounts to view its posts.`;
});

onSubmit('#manual', async data => {
  const root = postLink(data.get('url'));
  if (!root) throw new Error('Enter an individual post URL from x.com or twitter.com.');
  await navigator.locks.request('tweetverse-catalog', async () => {
    const key = `post:${root.id}`;
    const previous = (await extensionApi().storage.local.get(key))[key];
    await put(key, {...mergeRecord(previous, root, [{...root, text: ''}], topicPaths(topicsFrom(data.get('topics'))), data.get('note').trim()), archived: false, disposition: 'liked'});
  });
});

[...controls, $('#date-from'), $('#date-to')].forEach(control => control.addEventListener('input', () => {
  if (control === $('#topic') && view === 'inbox') {
    inboxCategory = control.value;
    put('ui:inbox-category', inboxCategory).catch(report);
  }
  limit = 30;
  render();
  if(control===$('#topic')||control===$('#person'))maybeSync().catch(report);
}));
$('#views').addEventListener('click', event => {
  const button = event.target.closest('button[data-view]');
  if (!button) return;
  view = button.dataset.view;
  put('ui:active-view',view).catch(report);
  for (const tab of $('#views').querySelectorAll('button')) tab.setAttribute('aria-pressed', String(tab === button));
  for (const control of [...controls, $('#date-from'), $('#date-to')]) control.value = '';
  limit = 30;feedDepth=50;olderExhausted=false;
  render();
  maybeSync().catch(report);
});
$('#show-reviewed').addEventListener('change', render);
$('#result-kind').addEventListener('change', () => { limit = 30; render(); });
function appendMore(focus = false) {
  const list = $('#records');
  const start = limit;
  if (start >= visible.length) {
    if(view==='xhome'&&autoSync&&!refreshing&&!olderExhausted&&feedDepth<500){
      feedDepth=Math.min(500,feedDepth+50);
      startRefresh(true,true).catch(report);
    }
    return;
  }
  limit += 30;
  render();
  if (focus) list.children[start]?.querySelector('a')?.focus();
}

$('#more').addEventListener('click', () => appendMore(true));
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting&&!refreshing) appendMore();
  }, {rootMargin: '250px'}).observe($('#more'));
}

async function publicFeedReady() {
  if (!await requestPublicAccess()) throw new Error('Allow access to the local companion to refresh public posts.');
  try {
    await checkPublicFeed();
    $('#companion-status').textContent = 'Companion connected. An X app credential is configured.';
  } catch (error) {
    $('#public-setup').hidden = false;
    $('#public-setup').open = true;
    $('#companion-status').textContent = error.message;
    throw error;
  }
}

$('#check-companion').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await publicFeedReady();
  } catch (error) {
    $('#companion-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

function refreshScope() {
  const days = Number($('#fetch-days').value);
  const preset = $('#fetch-limit-preset').value;
  const limit = Number(preset === 'custom' ? $('#fetch-limit').value : preset);
  return {days,limit,useBrowser:$('#fetch-source').value==='browser',replies:$('#fetch-timeline').value==='replies',includeReposts:$('#fetch-reposts').checked};
}

function showRefreshSource() {
  const {days, limit, useBrowser} = refreshScope();
  const deeper = days > 0 || limit > 15;
  $('#fetch-timeline').disabled=!useBrowser;
  $('#fetch-reposts').disabled=!useBrowser;
  $('#custom-fetch-limit').hidden = $('#fetch-limit-preset').value !== 'custom';
  $('#api-setup-link').hidden = !deeper && useBrowser;
  $('#public-setup').hidden = useBrowser && !$('#advanced-search').open;
  if (!useBrowser) {
    $('#fetch-source-note').textContent = 'X API refresh requires the local companion and an X app token with timeline access. Check API access and billing. Charges may apply.';
    return;
  }
  const range = days ? `My accounts shows collected posts from the last ${days} days. ` : '';
  $('#fetch-source-note').textContent = `${range}Browser refresh collects up to ${limit} posts per account from what X renders; it may miss posts. Sign in if X asks. ${deeper ? 'For deeper retrieval, X API requires the companion and an X app token.' : ''}`;
}

$('#fetch-source').addEventListener('change', showRefreshSource);
$('#fetch-limit-preset').addEventListener('change', showRefreshSource);
$('#fetch-limit').addEventListener('input', showRefreshSource);
$('#fetch-days').addEventListener('change', () => {
  limit = 30;
  showRefreshSource();
  render();
});
$('#api-setup-link').addEventListener('click', () => {
  const setup = $('#public-setup');
  setup.hidden = false;
  setup.open = true;
  setup.querySelector('summary').focus();
});
$('#advanced-search').addEventListener('toggle', showRefreshSource);
showRefreshSource();

const coverageReasons={
  'requested-limit':'Requested count reached','date-boundary':'Older date boundary reached','no-new-posts':'X stopped supplying new items',
  'already-collected':'Reached previously collected posts','scroll-limit':'Scroll budget reached','time-limit':'Time budget reached','timeline-unavailable':'Timeline became unavailable',
  'account-unverified':'Account could not be verified. Wait for the profile link and retry.', 'timeline-read-failed':'Timeline read interrupted','timeline-redirected':'X redirected the timeline','sign-in-required':'X sign-in required',
  'account-changed':'Signed-in account changed','empty':'X displayed an empty timeline'
};
function coverageText(coverage){
  if(!coverage)return '';
  return ' · '+coverage.retrieved+'/'+coverage.requested+' requested · '+(coverageReasons[coverage.reason]??coverage.reason);
}

function renderRefreshResults(run) {
  $('#refresh-results').replaceChildren(...run.sources.flatMap(source => {
    const result = run.results.get(source.url);
    if (!result) return [];
    const row = element('li');
    row.append(element('strong', source.label), document.createTextNode(` · ${result.message}`));
    if (result.signIn) row.append(document.createTextNode(' '), external('Sign in to X ↗', 'https://x.com/i/flow/login'));
    return [row];
  }));
  $('#retry-refresh').hidden = ![...run.results.values()].some(result => result.failed);
  $('#retry-refresh').disabled = refreshing;
}

async function runRefresh(run, sources) {
  if (refreshing) return;
  refreshing = true;
  $('#refresh').disabled = true;
  updateSyncControls();
  $('#refresh').textContent = 'Refreshing…';
  if(!run.automatic)$('#refresh-report').open = true;
  renderRefreshResults(run);
  status.textContent = 'Connecting to X…';
  const {scope, isBookmarks, category} = run;
  const isHome=run.view==='xhome';
  try {
    if (isBookmarks || isHome || scope.useBrowser) {
      if (run.automatic ? !await extensionApi().permissions.contains({origins:['https://x.com/*']}) : !await requestXAccess()) throw new Error('Allow access to X to read posts in this browser.');
    } else {
      await publicFeedReady();
    }
    for (const [index, source] of sources.entries()) {
      if(run.automatic&&!autoSync)break;
      status.textContent = `Refreshing ${source.label} · ${index + 1} of ${sources.length}…`;
      try {
        let posts,coverage;
        const onProgress=progress=>{status.textContent='Refreshing '+source.label+' · '+progress.retrieved+'/'+progress.limit+' collected';};
        if (isBookmarks||isHome){
          const knownIds=records.filter(record=>(isHome?record.homeOwners:record.bookmarkOwners)?.includes(xOwner)).map(record=>record.id);
          const options=run.automatic?{backgroundOnly:true,...(xOwner?{owner:xOwner}:{}),knownIds,stopAtKnown:!run.older,maxSteps:run.older?100:20,maxIdle:4,timeoutMs:run.older?90000:25000}:{};
          const result=await (isHome?readXHome:readBookmarks)(scope.limit,onProgress,readPage,options);
          if(!result.owner)throw Error('Could not verify the X account. Wait for the profile link and retry.');
          xOwner=result.owner;
          await put('ui:x-account',xOwner);
          source.owner=xOwner;
          posts=result.posts;coverage=result.coverage;
          if(isHome&&run.older&&coverage?.reason!=='requested-limit')olderExhausted=true;
        }else if (scope.useBrowser) posts = await readVisiblePublicPosts(source.handle,{...scope,onProgress,onCoverage:value=>coverage=value,backgroundOnly:run.automatic===true,stopAtKnown:run.automatic===true,knownIds:records.filter(record=>record.creators?.includes(source.handle)).map(record=>record.id)});
        else posts = await readPublicPosts(source.handle, fetch, scope);
        const added = await ingest(posts, source);
        if(isHome&&run.older&&!added)olderExhausted=true;
        let message = `${posts.length} found · ${added} new`+coverageText(coverage);
        if (!isBookmarks && !isHome && scope.useBrowser && posts.length < scope.limit && coverage?.reason!=='already-collected') {
          message += scope.days ? ' · Browser coverage depends on X. For deeper history, see X API setup.'
            : ' · X returned fewer posts than your limit.';
        }
        const interrupted=['sign-in-required','account-unverified','account-changed','timeline-read-failed','timeline-redirected','timeline-unavailable'].includes(coverage?.reason);
        run.results.set(source.url,{message,added,failed:interrupted,signIn:coverage?.reason==='sign-in-required'});
      } catch (error) {
        const signIn = error instanceof XSignInRequired;
        run.results.set(source.url, {failed: true, signIn,
          message: signIn ? 'X sign-in needed. Sign in, then retry failed sources.' : error.message});
      }
      renderRefreshResults(run);
      render();
    }
    const completed = [...run.results.values()].filter(result => !result.failed);
    const added=[...run.results.values()].reduce((total,result)=>total+(result.added??0),0);
    status.textContent = `${completed.length} of ${run.sources.length} sources refreshed · ${added} new posts.`;
    if (completed.length === run.sources.length) {
      await navigator.locks.request('tweetverse-catalog', async () => {
        const key = 'ui:refresh-times';
        const previous = (await extensionApi().storage.local.get(key))[key] ?? {};
        await put(key, {...previous, [isHome?'xhome:'+xOwner:isBookmarks ? 'bookmarks:'+xOwner : `inbox:${category}`]: new Date().toISOString()});
      });
    }
  } catch (error) {
    for (const source of sources) {
      if (!run.results.has(source.url)) run.results.set(source.url, {failed: true, message: 'Refresh could not start.'});
    }
    report(error);
  } finally {
    refreshing = false;
    updateSyncControls();
    $('#refresh').disabled = false;
    renderRefreshResults(run);
    render();
  }
}

$('#retry-refresh').addEventListener('click', () => {
  if (!refreshRun || refreshing || $('#refresh-report').hidden) return;
  runRefresh(refreshRun, refreshRun.sources.filter(source => refreshRun.results.get(source.url)?.failed));
});

async function startRefresh(automatic=false,older=false) {
  if (refreshing || xAccountBusy || !['inbox','bookmarks','xhome'].includes(view)) return;
  const isBookmarks = view === 'bookmarks';
  const category = view === 'inbox' ? $('#topic').value : '';
  const person = $('#person').value;
  const scope=isBookmarks?{limit:Number($('#bookmark-limit').value),useBrowser:true,days:0}:view==='xhome'?{limit:older?feedDepth:50,useBrowser:true,days:0}:refreshScope();
  if (!Number.isInteger(scope.limit)||scope.limit<1||scope.limit>(isBookmarks?2000:500)) {
    status.textContent=isBookmarks?'Enter a maximum of 1–2,000 bookmarks.':'Enter a maximum of 1–500 posts per account.';
    return;
  }
  const sources = view==='xhome'?[{kind:'home',label:'X Home',url:'https://x.com/home'}]:isBookmarks
    ? [{kind: 'bookmarks', label: 'X Bookmarks', url: 'https://x.com/i/bookmarks'}]
    : accountsForCategory(category).filter(account => !person || account.handle === person).map(({handle}) => ({kind: 'profile', handle, label: `@${handle}`, url: `https://x.com/${handle}`}));
  if (!sources.length) {
    status.textContent = category ? 'Add an account to this category before refreshing.' : 'Add an account before refreshing the inbox.';
    return;
  }
  if(automatic&&!scope.useBrowser)return;
  if(automatic&&!older)scope.limit=Math.min(scope.limit,50);
  refreshRun = {view, category, person, isBookmarks, scope, sources, automatic, older, results: new Map()};
  return runRefresh(refreshRun, sources);
}
$('#refresh').addEventListener('click',()=>{olderExhausted=false;feedDepth=50;startRefresh().catch(report);});

function updateSyncControls(){
  $('#enable-sync').hidden=autoSync;
  $('#pause-sync').hidden=!autoSync;
  $('#sync-indicator').textContent=refreshing?'Syncing…':autoSync?'Automatic sync on':'Automatic sync paused';
}
async function maybeSync(force=false){
  if(!autoSync||refreshing||xAccountBusy||document.hidden||!['inbox','bookmarks','xhome'].includes(view))return;
  if(view==='inbox'&&!refreshScope().useBrowser)return;
  if(!await extensionApi().permissions.contains({origins:['https://x.com/*']}))return;
  if(refreshing||xAccountBusy)return;
  const key=view==='xhome'?'xhome:'+xOwner:view==='bookmarks'?'bookmarks:'+xOwner:'home:'+$('#topic').value+':'+$('#person').value;
  if(!force&&Date.now()-(attemptedSync.get(key)??0)<syncInterval)return;
  attemptedSync.set(key,Date.now());
  await navigator.locks.request('tweetverse-auto-sync',{ifAvailable:true},async lock=>{if(lock&&autoSync&&!document.hidden)await startRefresh(true);});
}
function scheduleSync(){
  clearInterval(syncTimer);
  if(autoSync)syncTimer=setInterval(()=>maybeSync().catch(report),syncInterval);
  updateSyncControls();
}
$('#enable-sync').addEventListener('click',async()=>{
  try{
    if(!await requestXAccess())throw Error('Allow X access to enable automatic sync.');
    autoSync=true;await put('ui:auto-sync',true);scheduleSync();await maybeSync(true);
  }catch(error){report(error);}
});
$('#pause-sync').addEventListener('click',async()=>{
  autoSync=false;scheduleSync();await put('ui:auto-sync',false);
});
window.addEventListener('focus',()=>maybeSync().catch(report));
$('#export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({version: 1, records: visible}, null, 2)], {type: 'application/json'}));
  const link = element('a');
  link.href = url;
  link.download = 'tweetverse-collection.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
extensionApi().storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.keys(changes).some(key => !key.startsWith('draft:') && !key.startsWith('ai:'))) refresh().catch(report);
});
protectLocalStorage().then(()=>navigator.locks.request('tweetverse-catalog', async () => {
  const values = await extensionApi().storage.local.get([
    'categories', 'ui:starter-accounts-v2', 'ui:starter-account-added',
    'person:karpathy', 'person:alexxubyte', 'person:arpit_bhayani', 'person:golang'
  ]);
  const changes = starterAccountUpdates(values);
  if (Object.keys(changes).length) await extensionApi().storage.local.set(changes);
})).then(refresh).then(()=>maybeSync()).catch(report);

const seriesSelection = new Map();
const includedReplies = new Set();
const seriesForm = $('#series-form');
const seriesStatus = $('#series-status');
let savedDraft = null;
let draftDirty = false;

function addSeriesRecords(items) {
  for (const record of items) {
    if (seriesSelection.size >= 100) break;
    if (!seriesSelection.has(record.id)) {
      seriesSelection.set(record.id, record);
      draftDirty = true;
    }
  }
  renderSeriesSelection();
}

function renderSeriesSelection() {
  $('#series-preview').hidden = true;
  const list = $('#series-selection');
  const records = [...seriesSelection.values()];
  list.replaceChildren(...records.map((record, index) => {
    const item = element('li');
    const root = record.posts.find(post => post.id === record.id);
    const actions = element('div', '', 'record-actions');
    const move = offset => async () => {
      const copy = [...seriesSelection];
      const [entry] = copy.splice(index, 1);
      copy.splice(index + offset, 0, entry);
      seriesSelection.clear();
      for (const [id, value] of copy) seriesSelection.set(id, value);
      draftDirty = true;
      renderSeriesSelection();
      [...list.children[index + offset].querySelectorAll('button')].find(button => !button.disabled)?.focus();
    };
    const up = action('Move up', move(-1));
    const down = action('Move down', move(1));
    up.disabled = index === 0;
    down.disabled = index === records.length - 1;
    actions.append(up, down, action('Remove', async () => {
      seriesSelection.delete(record.id);
      for(const key of includedReplies)if(key.startsWith(record.id+':'))includedReplies.delete(key);
      draftDirty = true;
      renderSeriesSelection();
    }));
    const note = element('textarea');
    note.maxLength = 5000;
    note.rows = 2;
    note.value = record.entryNote ?? '';
    const noteLabel = element('label', 'Your note');
    noteLabel.append(note);
    const day = element('input');
    day.type = 'number';
    day.min = '1';
    day.max = '365';
    day.value = record.entryDay ?? '';
    const dayLabel = element('label', 'Day (optional)');
    dayLabel.append(day);
    note.addEventListener('input', () => { record.entryNote = note.value; });
    day.addEventListener('input', () => { record.entryDay = day.value; });
    item.append(element('strong', `@${record.handle}`), element('p', root?.text?.slice(0, 150) || 'Saved link'), actions, dayLabel, noteLabel);
    const replies = record.posts.filter(post => post.id !== record.id);
    if (replies.length) {
      const details = element('details');
      details.append(element('summary', `${replies.length} collected replies or related posts`));
      for (const post of replies) {
        const label = element('label', '', 'inline');
        const checkbox = element('input');
        const key = `${record.id}:${post.id}`;
        checkbox.type = 'checkbox';
        checkbox.checked = includedReplies.has(key);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) includedReplies.add(key);
          else includedReplies.delete(key);
          draftDirty = true;
        });
        label.append(checkbox, element('span', `@${post.handle} · ${post.text || 'Saved link'}`));
        details.append(label);
      }
      item.append(details);
    }
    return item;
  }));
  seriesStatus.textContent = records.length ? `${records.length} selected` : 'Add posts from the feed or the current filter.';
}

function openSeries() {
  renderSeriesSelection();
  if (!$('#series').open) $('#series').showModal();
}

function currentSeries() {
  const data = new FormData(seriesForm);
  const posts = [...seriesSelection.values()].flatMap(record => record.posts.flatMap(post => {
    if (post.id === record.id) return [{...post, day: record.entryDay, note: record.entryNote}];
    return includedReplies.has(`${record.id}:${post.id}`) ? [post] : [];
  }));
  return makeSeries(data.get('title'), data.get('days'), posts, data.get('introduction'));
}

function previewSeries(draft) {
  const preview = $('#series-preview');
  const count = `${draft.posts.length} source posts`;
  preview.replaceChildren(element('h2', draft.title), element('p', draft.days ? `${draft.days} planned days · ${count}` : count, 'muted'));
  if (draft.introduction) preview.append(element('p', draft.introduction, 'post-text'));
  for (const post of draft.posts) {
    const section = element('section', '', 'reader-post');
    if (post.day) section.append(element('h3', `Day ${post.day}`));
    if (post.note) section.append(element('p', post.note, 'note'));
    section.append(external(`@${post.handle} · Original & comments ↗`, post.url),
      element('blockquote', post.text || 'Original link only.', 'post-text'));
    preview.append(section);
  }
  preview.hidden = false;
}

function handleSeriesAction(callback) {
  return async event => {
    event.preventDefault();
    const button = event.currentTarget;
    if (button instanceof HTMLButtonElement) button.disabled = true;
    try {
      await callback();
    } catch (error) {
      seriesStatus.textContent = error.message;
    } finally {
      if (button instanceof HTMLButtonElement) button.disabled = false;
    }
  };
}

function canReplaceDraft() {
  return !draftDirty || window.confirm('Replace the current unsaved edits?');
}

function loadDraft(draft = null) {
  if (!canReplaceDraft()) return;
  savedDraft = draft;
  seriesForm.elements.title.value = draft?.title ?? '';
  seriesForm.elements.days.value = draft?.days ?? '';
  seriesForm.elements.introduction.value = draft?.introduction ?? '';
  seriesSelection.clear();
  includedReplies.clear();
  for (const post of draft?.posts ?? []) {
    seriesSelection.set(post.id, {...post, posts: [post], entryDay: post.day, entryNote: post.note});
  }
  draftDirty = false;
  renderSeriesSelection();
}

seriesForm.addEventListener('input', () => {
  draftDirty = true;
  $('#series-preview').hidden = true;
});
$('#series').addEventListener('cancel', event => {
  if (draftDirty && !window.confirm('Close the editor? Unsaved edits remain available until you reload Tweetverse.')) event.preventDefault();
});
$('#series-close').addEventListener('click', event => {
  if (draftDirty && !window.confirm('Close the editor? Unsaved edits remain available until you reload Tweetverse.')) event.preventDefault();
});
window.addEventListener('beforeunload', event => {
  if (draftDirty) event.preventDefault();
});

$('#open-series').addEventListener('click', () => {
  openSeries();
  refreshDraftList().catch(error => { seriesStatus.textContent = error.message; });
});
$('#series-from-view').addEventListener('click', () => {
  const label = $('#topic').value || $('#query').value.trim() || $('#person').value;
  if (!seriesForm.elements.title.value && label) seriesForm.elements.title.value = label.replaceAll(' → ', ' / ');
  addSeriesRecords([...visible].reverse());
  openSeries();
});
$('#add-filtered').addEventListener('click', () => {
  addSeriesRecords(visible);
  if (seriesSelection.size === 100) seriesStatus.textContent = 'Up to 100 posts can be selected. Remove a post to make room.';
});
$('#series-clear').addEventListener('click', () => loadDraft());
seriesForm.addEventListener('submit', handleSeriesAction(() => previewSeries(currentSeries())));
$('#series-save').addEventListener('click', handleSeriesAction(async () => {
  const draft = currentSeries();
  savedDraft = await saveLocalDraft(draft, savedDraft);
  draftDirty = false;
  seriesStatus.textContent = 'Draft saved locally.';
  await refreshDraftList();
}));

function downloadSeries(draft) {
  const url = URL.createObjectURL(new Blob([seriesMarkdown(draft)], {type: 'text/markdown;charset=utf-8'}));
  const link = element('a');
  link.href = url;
  link.download = 'tweetverse-series.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function refreshDraftList() {
  const series = await listLocalDrafts();
  $('#series-saved').replaceChildren(...series.map(draft => {
    const item = element('div', '', 'saved-series');
    item.append(element('span', draft.title),
      action('Edit', async () => loadDraft(draft)),
      action('Export', async () => downloadSeries(draft)),
      action('Delete', async () => {
        if (!window.confirm(`Delete “${draft.title}”? Its source posts remain in Tweetverse.`)) return;
        try {
          await deleteLocalDraft(draft);
          if (savedDraft?.id === draft.id) {
            savedDraft = null;
            draftDirty = true;
          }
          await refreshDraftList();
        } catch (error) {
          seriesStatus.textContent = error.message;
        }
      }));
    return item;
  }));
  return series.length;
}

$('#series-export').addEventListener('click', handleSeriesAction(() => downloadSeries(currentSeries())));
$('#series-load').addEventListener('click', handleSeriesAction(async () => {
  const count = await refreshDraftList();
  seriesStatus.textContent = count ? `${count} saved drafts.` : 'No saved drafts yet.';
}));

$('#series-import').addEventListener('click', handleSeriesAction(async () => {
  if (!await requestPublicAccess()) throw new Error('Allow access to the local companion to import its drafts.');
  const {series} = await seriesRequest();
  const imported = await importLocalDrafts(series);
  await refreshDraftList();
  seriesStatus.textContent = imported ? `Imported ${imported} drafts into this browser.` : 'No new companion drafts to import.';
}));
