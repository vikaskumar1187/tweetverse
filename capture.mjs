import {topicPaths} from './topics.mjs';
import {extensionApi,protectLocalStorage} from './webextension.mjs';
import {element, mergeRecord, postLink, topicsFrom} from './catalog.mjs';

import {readRenderedPosts, normalizePosts} from './x-reader.mjs';

async function initialize() {
  await protectLocalStorage();
  const status = document.querySelector('#status');
  const form = document.querySelector('#capture');
  const choices = document.querySelector('#choices');
  const [tab] = await extensionApi().tabs.query({active: true, currentWindow: true});
  const root = postLink(tab?.url ?? '');
  const page = tab?.url && new URL(tab.url);
  const listing = page?.protocol === 'https:' && ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(page.hostname)
    && (/^\/[a-z0-9_]{1,15}\/?$/i.test(page.pathname) || /^\/i\/bookmarks\/?$/.test(page.pathname));
  if (!root && !listing) {
    status.textContent = 'Open an X post, profile, or Bookmarks page to review posts.';
    return;
  }
  status.textContent = 'Reading posts on this page…';
  let rendered = [];
  try {
    const [{result}] = await extensionApi().scripting.executeScript({target: {tabId: tab.id}, func: readRenderedPosts});
    rendered = result ?? [];
  } catch {
    status.textContent = 'The page could not be read. You can still save its link.';
  }
  const posts = new Map(normalizePosts(rendered).map(post => [post.id, post]));
  const rootPost = root && (posts.get(root.id) ?? {...root, text: ''});
  const candidates = root
    ? [rootPost, ...[...posts.values()].filter(post => posts.has(root.id) && post.id !== root.id)]
    : [...posts.values()].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  status.textContent = root
    ? (rootPost.text
      ? 'Choose any rendered replies or continuations to save with this post.'
      : 'Post text is unavailable. Save the link or reopen after the page loads.')
    : (candidates.length
      ? 'Select the posts worth keeping. Scroll the X page and reopen to review more.'
      : 'No posts are loaded. Open a profile or Bookmarks and wait for posts to appear.');
  if (!candidates.length) return;
  const selections = candidates.map(post => {
    const label = element('label', '', 'choice');
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    checkbox.checked = post.id === root?.id;
    checkbox.disabled = checkbox.checked;
    const metadata = [`@${post.handle}`, post.date?.slice(0, 10), post.text || 'Link only'];
    label.append(checkbox, element('span', metadata.filter(Boolean).join(' · ')));
    choices.append(label);
    return {post, checkbox, label};
  });
  document.querySelector('#filter').addEventListener('input', event => {
    const query = event.target.value.trim().toLowerCase();
    for (const {post, checkbox, label} of selections) {
      label.hidden = !checkbox.checked && !`@${post.handle} ${post.text}`.toLowerCase().includes(query);
    }
  });
  form.hidden = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    const data = new FormData(form);
    button.disabled = true;
    try {
      const selected = selections.filter(({checkbox}) => checkbox.checked).map(({post}) => post);
      if (!selected.length) {
        status.textContent = 'Choose at least one post.';
        return;
      }
      await navigator.locks.request('tweetverse-catalog', async () => {
        const changes = {};
        const existing = await extensionApi().storage.local.get((root ? [root] : selected).map(post => `post:${post.id}`));
        for (const entry of root ? [root] : selected) {
          const key = `post:${entry.id}`;
          const previous = existing[key];
          const record = mergeRecord(previous, entry, root ? selected : [entry], topicPaths(topicsFrom(data.get('topics'))), data.get('note').trim());
          changes[key] = {...record, archived: false, disposition: 'liked'};
        }
        await extensionApi().storage.local.set(changes);
      });
      status.textContent = `Saved ${selected.length} ${selected.length === 1 ? 'post' : 'posts'}.`;
    } catch (error) {
      status.textContent = `Could not save. ${error.message}`;
    } finally {
      button.disabled = false;
    }
  });
}

if (typeof document !== 'undefined') initialize().catch(error => {
  const feedback=document.querySelector('#status');
  if(feedback)feedback.textContent = `Could not open capture. ${error.message}`;
});
