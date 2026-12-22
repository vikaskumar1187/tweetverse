import {createAiWorkspace} from './ai-ui.mjs';
import {extensionApi,protectLocalStorage} from './webextension.mjs';
import {accountHandle, element, external, getCatalogueData, matches, mergeRecord, postLink, put, remove, topicsFrom} from './catalog.mjs';

import {changeRecord, datePredicate, dispositionOf, ingest, sortNewest, starterAccountUpdates, threadPosts, withinView, readStoredPost, readStoredAccount} from './feed.mjs';
import {checkPublicFeed, findAccounts, readPublicPosts, requestPublicAccess, seriesRequest} from './public-feed.mjs';
import {readPage, readVisiblePublicPosts, requestXAccess, safePostUrl, XSignInRequired} from './x-reader.mjs';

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
let refreshing = false;
let refreshRun;
let inboxCategory = '';
let refreshTimes = {};
let restoredPreferences = false;
const titles = {topics: 'Find by topic', inbox: 'Inbox', liked: 'My Feed', favorites: 'Favourites', bookmarks: 'X Bookmarks', skipped: 'Skipped', archived: 'Archive'};
const emptyMessages = {
  inbox: 'Add an account to see its recent posts.',
  liked: 'Save an inbox post or add an X link to start your feed.',
  favorites: 'Star a post to keep it here for quick reference.',
  bookmarks: 'Refresh bookmarks to review recent items from your X account.',
  skipped: 'Skipped posts appear here so you can recover them.',
  archived: 'Archived posts appear here.'
};

let aiWorkspace;
const ai = () => aiWorkspace ??= createAiWorkspace(() => postTopics);
$('#open-ai-settings').addEventListener('click', () => ai().settings());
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

function openReader(record) {
  const dialog = $('#reader');
  const content = $('#reader-content');
  const title = element('h2', 'Thread reader');
  title.id = 'reader-title';
  content.replaceChildren(title, external(`Original post by @${record.handle} ↗`, record.url));
  for (const post of record.posts) {
    const section = element('section', '', 'reader-post');
    section.append(external(`@${post.handle}`, post.url), postContent(post, post.url));
    content.append(section);
  }
  if (record.posts.length === 1 || record.posts.some(post => post.truncated)) {
    const load = action('Load full post and visible replies', async () => {
      load.disabled = true;
      try {
        if (!await requestXAccess()) throw new Error('X access was declined.');
        const {posts} = await readPage(record.url);
        const root = posts.find(post => post.id === record.id);
        if (!root) throw new Error('X did not display the original post.');
        const thread = threadPosts(posts, root);
        await changeRecord(record.id, current => mergeRecord(current, root, [root], [], ''));
        const current = (await extensionApi().storage.local.get(`post:${record.id}`))[`post:${record.id}`];
        if (dialog.open && content.dataset.id === record.id) {
          if(!current)throw Error('This post is no longer in Tweetverse.');
          openReader(current);
          const known=new Set(current.posts.map(post=>post.id));
          const candidates=thread.filter(post=>!known.has(post.id));
          content.append(element('p',root.truncated?'X is still showing an excerpt. Open the original for the rest.':'Latest post content loaded.','muted'));
          if(candidates.length){
            const suggestions=element('details');
            suggestions.open=true;
            suggestions.append(element('summary','Select visible continuations'));
            suggestions.append(element('p','These later posts are by the same author. Select the ones that belong with this post.','muted'));
            const selections=candidates.map(post=>{
              const checkbox=element('input');checkbox.type='checkbox';
              const label=element('label','','choice');
              label.append(checkbox,element('span',post.text||'Saved link'),external('View on X ↗',post.url));
              suggestions.append(label);
              return {post,checkbox};
            });
            const add=action('Save selected continuations',async()=>{
              const selected=selections.filter(item=>item.checkbox.checked).map(item=>item.post);
              if(!selected.length)return;
              await changeRecord(record.id,value=>mergeRecord(value,root,selected,[],''));
              const updated=(await extensionApi().storage.local.get(`post:${record.id}`))[`post:${record.id}`];
              if(updated&&dialog.open&&content.dataset.id===record.id)openReader(updated);
            });
            suggestions.append(add);content.append(suggestions);
          }
        }
      } catch (error) {
        if (dialog.open && content.dataset.id === record.id) {
          content.querySelector('.reader-error')?.remove();
          const message = element('p', error.message, 'reader-error');
          message.setAttribute('role', 'status');
          content.append(message);
        }
      } finally {
        load.disabled = false;
      }
    });
    content.append(load);
  }
  content.dataset.id = record.id;
  if (!dialog.open) dialog.showModal();
}

function renderTopicEditor(record) {
  const edit = element('details', '', 'topic-editor');
  edit.open = openTopicEditor === record.id;
  edit.append(element('summary', 'Topics and note'));

  const form = element('form');
  const picker = element('select');
  selectOptions(picker, 'Choose a topic or subtopic', postTopics.filter(topic => !record.topics.includes(topic)));
  const pickerLabel = element('label', 'Add existing topic');
  pickerLabel.append(picker);
  const create = element('details');
  create.append(element('summary', 'Create a topic or subtopic'));
  const name = element('input');
  name.maxLength = 60;
  const nameLabel = element('label', 'Name');
  nameLabel.append(name);
  const parent = element('select');
  selectOptions(parent, 'No parent', postTopics.filter(topic => topic.split(' → ').length < maxPathDepth));
  const parentLabel = element('label', 'Parent topic');
  parentLabel.append(parent);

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
    button.setAttribute('aria-label', `Remove topic ${topic}`);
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
  card.append(header, postContent(rootPost, record.url));
  if (rootPost?.truncated) card.append(action('Show more', async () => {
    openReader(record);
    $('#reader-content').querySelector('button')?.click();
  }));
  if (excerpt) {
    const match = element('div', '', 'topic-match');
    match.append(element('strong', 'Match inside thread'), element('p', excerpt, 'post-text'));
    card.append(match);
  }
  const tags = element('div', '', 'tags');
  for (const topic of record.topics) {
    tags.append(action(topic, async () => {
      $('#views').querySelector('[data-view=topics]').click();
      $('#topic').value = topic;
      render();
    }));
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
  buttons.append(action(record.posts.length > 1 ? `Read thread · ${record.posts.length}` : 'Read', async () => openReader(record)));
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
  buttons.append(external('View on X ↗', record.url));
  card.append(buttons, edit);
  return card;
}

function render() {
  $('#topic-title').textContent = view === 'inbox' ? 'Category' : 'Topic';
  const options = view === 'inbox' ? categories : postTopics;
  selectOptions($('#topic'), view === 'inbox' ? 'All categories' : 'All topics', [...new Set(options)].sort());
  if (view === 'inbox' && [...$('#topic').options].some(option => option.value === inboxCategory)) {
    $('#topic').value = inboxCategory;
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
  visible = byTopic ? hits.map(hit => hit.record) : records.filter(record => withinView(record, view)
    && (view !== 'bookmarks' || showReviewed || !['skipped', 'archived'].includes(dispositionOf(record)))
    && (view !== 'inbox' || record.creators.some(handle => followed.has(handle)))
    && (view === 'inbox' || inTopic(record.topics, topic))
    && matches(record, query, person, ''));
  visible = visible.filter(dated);
  const refreshKey = view === 'bookmarks' ? 'bookmarks' : view === 'inbox' ? `inbox:${topic}` : '';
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
  $('#refresh').hidden = !['inbox', 'bookmarks'].includes(view);
  $('#fetch-options').hidden = view !== 'inbox';
  $('#refresh-report').hidden = !refreshRun || refreshRun.view !== view ||
    (view === 'inbox' && (refreshRun.category !== topic || refreshRun.person !== person));
  $('#open-bookmarks').hidden = view !== 'bookmarks';
  $('#show-reviewed-label').hidden = view !== 'bookmarks';
  $('#series-from-view').hidden = !visible.length || !['topics', 'inbox', 'liked'].includes(view);
  $('#add-filtered').disabled = !visible.length;
  $('#export').hidden = view !== 'liked' || !visible.length;
  $('#more').hidden = limit >= visible.length;
  $('#refresh').textContent = refreshing ? 'Refreshing…' : view === 'bookmarks' ? 'Refresh bookmarks'
    : view === 'inbox' && topic ? `Refresh ${topic}` : 'Refresh inbox';
  const list = $('#records');
  if (visible.length) {
    list.replaceChildren(...visible.slice(0, limit).map(record => renderRecord(record, visibleExcerpts.get(record.id))));
    return;
  }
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
  selectOptions(form.elements.parent, 'No parent', labels.filter(label => !editingCategory || !inTopic([label], editingCategory)));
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
      $('#category-submit').textContent = 'Add ' + noun;
      $('#category-cancel').hidden = false;
      form.elements.name.focus();
    }), action('Rename / move', async () => {
      editingCategory = category;
      renderCategories();
      const parts = category.split(' → ');
      form.elements.name.value = parts.at(-1);
      form.elements.parent.value = parts.slice(0, -1).join(' → ');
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
  if (!restoredPreferences) {
    inboxCategory = settings['ui:inbox-category'] ?? '';
    restoredPreferences = true;
  }
  categories = withParents([...(settings.categories ?? []), ...people.flatMap(account => account.topics)]);
  postTopics = withParents([...(settings['post-topics'] ?? []), ...records.flatMap(record => record.topics)]);
  renderCategories();
  $('#people').replaceChildren(...people.map(person => {
    const row = element('div', '', 'person');
    const details = element('div');
    details.append(external(`@${person.handle}`, `https://x.com/${person.handle}`));
    if (person.topics.length) details.append(element('p', person.topics.join(', '), 'muted'));
    const button = action('Remove', () => navigator.locks.request('tweetverse-catalog',()=>remove(`person:${person.handle}`)));
    button.setAttribute('aria-label', `Remove @${person.handle}`);
    const edit = action('Edit', async () => {
      useAccount(person.handle);
    });
    const actions = element('div', '', 'account-actions');
    actions.append(edit, button);
    row.append(details, actions);
    return row;
  }));
  $('#account-categories').replaceChildren(...categories.map(category => new Option(category, category)));
  render();
}

function useAccount(handle) {
  const form = $('#follow');
  const existing = people.find(account => account.handle === handle);
  form.elements.handle.value = handle;
  form.elements.topics.value = existing?.topics.join(', ') ?? ($('#topic').value && view === 'inbox' ? $('#topic').value : '');
  form.elements.topics.focus();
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
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const message = await submit(new FormData(form));
      form.reset();
      status.textContent = message || 'Saved.';
    } catch (error) {
      report(error);
    } finally {
      button.disabled = false;
    }
  });
}

onSubmit('#follow', async data => {
  const handle = accountHandle(data.get('handle'));
  if (!handle) throw new Error('Enter an X handle with up to 15 letters, numbers, or underscores.');
  await navigator.locks.request('tweetverse-catalog', () => put(`person:${handle}`, {handle, topics: topicPaths(topicsFrom(data.get('topics')))}));
  await refresh();
  return `Added @${handle}. Choose the account in Inbox to view its posts.`;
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
}));
$('#views').addEventListener('click', event => {
  const button = event.target.closest('button[data-view]');
  if (!button) return;
  view = button.dataset.view;
  for (const tab of $('#views').querySelectorAll('button')) tab.setAttribute('aria-pressed', String(tab === button));
  for (const control of [...controls, $('#date-from'), $('#date-to')]) control.value = '';
  limit = 30;
  render();
});
$('#show-reviewed').addEventListener('change', render);
$('#result-kind').addEventListener('change', () => { limit = 30; render(); });
function appendMore(focus = false) {
  const list = $('#records');
  const start = limit;
  if (start >= visible.length) return;
  limit += 30;
  list.append(...visible.slice(start, limit).map(record => renderRecord(record, visibleExcerpts.get(record.id))));
  $('#more').hidden = limit >= visible.length;
  if (focus) list.children[start]?.querySelector('a')?.focus();
}

$('#more').addEventListener('click', () => appendMore(true));
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) appendMore();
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
  return {days, limit, useBrowser: $('#fetch-source').value === 'browser'};
}

function showRefreshSource() {
  const {days, limit, useBrowser} = refreshScope();
  const deeper = days > 0 || limit > 15;
  $('#custom-fetch-limit').hidden = $('#fetch-limit-preset').value !== 'custom';
  $('#api-setup-link').hidden = !deeper && useBrowser;
  $('#public-setup').hidden = useBrowser && !$('#advanced-search').open;
  if (!useBrowser) {
    $('#fetch-source-note').textContent = 'X API refresh requires the local companion and an X app token with timeline access. Check API access and billing. Charges may apply.';
    return;
  }
  const range = days ? `The Inbox shows collected posts from the last ${days} days. ` : '';
  const coverage = deeper
    ? 'X may load fewer posts than requested. For deeper retrieval, X API requires the companion and an X app token. '
    : '';
  $('#fetch-source-note').textContent = `${range}${coverage}Browser refresh uses no API setup. Sign in only if X asks.`;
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
  $('#refresh').textContent = 'Refreshing…';
  $('#refresh-report').open = true;
  renderRefreshResults(run);
  status.textContent = 'Connecting to X…';
  const {scope, isBookmarks, category} = run;
  try {
    if (isBookmarks || scope.useBrowser) {
      if (!await requestXAccess()) throw new Error('Allow access to X to read posts in this browser.');
    } else {
      await publicFeedReady();
    }
    for (const [index, source] of sources.entries()) {
      status.textContent = `Refreshing ${source.label} · ${index + 1} of ${sources.length}…`;
      try {
        let posts;
        if (isBookmarks) posts = (await readPage(source.url)).posts;
        else if (scope.useBrowser) posts = await readVisiblePublicPosts(source.handle, scope);
        else posts = await readPublicPosts(source.handle, fetch, scope);
        const added = await ingest(posts, source);
        let message = `${posts.length} found · ${added} new`;
        if (!isBookmarks && scope.useBrowser && posts.length < scope.limit) {
          message += scope.days ? ' · Partial browser coverage. For deeper history, see X API setup.'
            : ' · X returned fewer posts than your limit.';
        }
        run.results.set(source.url, {message, added});
      } catch (error) {
        const signIn = error instanceof XSignInRequired;
        run.results.set(source.url, {failed: true, signIn,
          message: signIn ? 'X sign-in needed. Sign in, then retry failed sources.' : error.message});
      }
      renderRefreshResults(run);
      render();
    }
    const completed = [...run.results.values()].filter(result => !result.failed);
    const added = completed.reduce((total, result) => total + result.added, 0);
    status.textContent = `${completed.length} of ${run.sources.length} sources refreshed · ${added} new posts.`;
    if (completed.length === run.sources.length) {
      await navigator.locks.request('tweetverse-catalog', async () => {
        const key = 'ui:refresh-times';
        const previous = (await extensionApi().storage.local.get(key))[key] ?? {};
        await put(key, {...previous, [isBookmarks ? 'bookmarks' : `inbox:${category}`]: new Date().toISOString()});
      });
    }
  } catch (error) {
    for (const source of sources) {
      if (!run.results.has(source.url)) run.results.set(source.url, {failed: true, message: 'Refresh could not start.'});
    }
    report(error);
  } finally {
    refreshing = false;
    $('#refresh').disabled = false;
    renderRefreshResults(run);
    render();
  }
}

$('#retry-refresh').addEventListener('click', () => {
  if (!refreshRun || refreshing || $('#refresh-report').hidden) return;
  runRefresh(refreshRun, refreshRun.sources.filter(source => refreshRun.results.get(source.url)?.failed));
});

$('#refresh').addEventListener('click', () => {
  if (refreshing) return;
  const isBookmarks = view === 'bookmarks';
  const category = view === 'inbox' ? $('#topic').value : '';
  const person = $('#person').value;
  const scope = refreshScope();
  if (!isBookmarks && (!Number.isInteger(scope.limit) || scope.limit < 1 || scope.limit > 500)) {
    status.textContent = 'Enter a maximum of 1–500 posts per account.';
    return;
  }
  const sources = isBookmarks
    ? [{kind: 'bookmarks', label: 'X Bookmarks', url: 'https://x.com/i/bookmarks'}]
    : accountsForCategory(category).filter(account => !person || account.handle === person).map(({handle}) => ({kind: 'profile', handle, label: `@${handle}`, url: `https://x.com/${handle}`}));
  if (!sources.length) {
    status.textContent = category ? 'Add an account to this category before refreshing.' : 'Add an account before refreshing the inbox.';
    return;
  }
  refreshRun = {view, category, person, isBookmarks, scope, sources, results: new Map()};
  runRefresh(refreshRun, sources);
});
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
})).then(refresh).catch(report);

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
