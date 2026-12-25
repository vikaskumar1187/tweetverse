import {mergeRecord, postLink} from './catalog.mjs';

// Only called by the shelf's explicit save action, inside the catalogue lock.
export function catchupRecord(previous, post) {
  const root = postLink(post.url);
  if (!root || root.id !== post.id || root.handle !== post.handle ||
      typeof post.text !== 'string' || !post.text.trim()) throw Error('Invalid source.');
  if (!previous) return {...mergeRecord(null, root, [post], [], ''), archived:false, disposition:'liked'};
  if (previous.archived || ['skipped','archived'].includes(previous.disposition)) return null;
  if (previous.id !== post.id || !Array.isArray(previous.posts)) throw Error('Review the existing record.');

  // Do not run existing links, media or bookmark metadata through preview caps.
  const posts = [...previous.posts];
  const index = posts.findIndex(p => p.id === post.id);
  if (index < 0) posts.push(post);
  else {
    const old = posts[index];
    const before = old.text ?? '';
    const after = post.text;
    const merged = {...old, date:old.date || post.date};
    const preferIncoming = after.length > before.length;
    merged.text = preferIncoming ? after : before;
    if (before && before !== after && !before.startsWith(after) && !after.startsWith(before)) {
      const alternative = preferIncoming ? before : after;
      merged.catchupAlternatives = [...new Set([...(old.catchupAlternatives ?? []), alternative])];
    }
    posts[index] = merged;
  }
  return {...previous, posts, archived:false, disposition:'liked'};
}
