import {postLink} from './catalog.mjs';

export function makeSeries(title, days, posts, introduction = '') {
  const name = String(title ?? '').trim();
  if (!name || name.length > 140 || /[\r\n]/.test(name)) throw new Error('Enter a series title of up to 140 characters.');
  const count = days == null || days === '' ? null : Number(days);
  if (count !== null && (!Number.isInteger(count) || count < 1 || count > 365)) throw new Error('Enter a series length between 1 and 365 days.');
  if (!Array.isArray(posts) || posts.length < 1 || posts.length > 100) throw new Error('Choose between 1 and 100 posts for the series.');
  const unique = new Map();
  for (const post of posts) {
    const link = postLink(post?.url ?? '');
    if (!link || typeof post.text !== 'string' || post.text.length > 30000) throw new Error('A selected post has an invalid link or text.');
    const day = post.day == null || post.day === '' ? null : Number(post.day);
    if (day !== null && (count === null || !Number.isInteger(day) || day < 1 || day > count)) {
      throw new Error('An entry day must be within the planned series length.');
    }
    if (typeof post.note === 'string' && post.note.length > 5000) throw new Error('Keep each source note under 5,000 characters.');
    if (!unique.has(link.id)) unique.set(link.id, {...link, day, note: typeof post.note === 'string' ? post.note.trim() : '', text: post.text, date: typeof post.date === 'string' ? post.date.slice(0, 32) : ''});
  }
  if (typeof introduction !== 'string' || introduction.length > 10000) throw new Error('Keep the introduction under 10,000 characters.');
  return {title: name, days: count, introduction: introduction.trim(), posts: [...unique.values()]};
}

export function seriesMarkdown(series) {
  const escape = text => text.replace(/[&<>"`*_\[\]~|\\]/g, match =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[match] ?? '\\' + match));
  return [
    '# ' + escape(series.title),
    series.days ? `${series.days}-day series · ${series.posts.length} source posts` : `${series.posts.length} source posts`,
    series.introduction && escape(series.introduction),
    ...series.posts.map(post => [
      post.day && `## Day ${post.day}`,
      post.note && escape(post.note),
      `[@${post.handle}](${post.url})${post.date ? ' · ' + escape(post.date.slice(0, 10)) : ''}`,
      post.text ? post.text.split(/\r?\n/).map(line => '> ' + escape(line)).join('\n') : '*Original link only.*'
    ].filter(Boolean).join('\n\n'))
  ].filter(Boolean).join('\n\n') + '\n';
}
