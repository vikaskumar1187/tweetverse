import { element as el, external } from './catalog.mjs';
import { changeRecord, dispositionOf } from './feed.mjs';
import { makeSeries, saveLocalDraft } from './series.mjs';
import { button, select } from './agent-controls.mjs';
import { rootOf } from './agent-tools.mjs';
export function review(container, answer, library, snapshot, record) {
  container.append(el('h3', answer.draft?.title || 'Findings'), el('p', answer.summary));
  const posts = [];
  for (const pick of answer.picks) {
    const row = library.records.find((r) => r.id === pick.id);
    const post = rootOf(row);
    posts.push(post);
    const card = el('section', '', 'curator-card');
    card.append(external('@' + row.handle, row.url), el('p', post.text), el('small', pick.reason));
    if (row.topics.length) card.append(el('small', 'Filed under ' + row.topics.join(' · ')));
    {
      const topic = select([['', 'Keep current topics'], ...library.paths.map((p) => [p, p])]);
      topic.value = pick.topic;
      topic.setAttribute('aria-label', 'Topic for ' + row.id);
      const actions = el('div', '', 'record-actions');
      const message = el('small');
      async function apply(skip) {
        const buttons = actions.querySelectorAll('button');
        buttons.forEach((b) => (b.disabled = true));
        try {
          let found = false;
          await changeRecord(row.id, (current) => {
            found = true;
            if (
              library.organize &&
              (snapshot().owner !== library.owner ||
                !current.bookmarkOwners?.includes(library.owner) ||
                !snapshot().paths.includes(topic.value))
            )
              throw Error('The bookmark or account changed. Run the search again.');
            if (
              dispositionOf(current) !== dispositionOf(row) ||
              JSON.stringify(current.topics ?? []) !== JSON.stringify(row.topics)
            )
              throw Error('This post changed. Run the search again.');
            return {
              ...current,
              ...(library.organize
                ? {}
                : { archived: false, disposition: skip ? 'skipped' : 'liked' }),
              topics:
                skip || !topic.value ? row.topics : [...new Set([...row.topics, topic.value])],
            };
          });
          if (!found) throw Error('Post no longer available.');
          message.textContent = library.organize
            ? 'Topic saved locally'
            : skip
              ? 'Moved to Skipped'
              : 'Saved to My Feed';
          topic.disabled = true;
          await record({
            action: library.organize ? 'apply_topic' : skip ? 'skip' : 'save',
            id: row.id,
            topic: skip ? '' : topic.value,
          });
        } catch (error) {
          message.textContent = error.message;
          buttons.forEach((b) => (b.disabled = false));
        }
      }
      if (library.organize) {
        actions.append(
          button(
            'Apply topic',
            () => {
              if (!topic.value) {
                message.textContent = 'Choose a topic to apply.';
                return;
              }
              return apply(false);
            },
            true,
          ),
        );
      } else actions.append(button('Save to My Feed', () => apply(false), true));
      if (!library.organize && dispositionOf(row) !== 'liked')
        actions.append(button('Skip', () => apply(true)));
      card.append(topic, actions, message);
    }
    container.append(card);
  }
  if (answer.draft) {
    const save = button(
      'Save list to Series',
      async () => {
        save.disabled = true;
        try {
          await saveLocalDraft(makeSeries(answer.draft.title, null, posts));
          save.textContent = 'Saved · Open Series to read';
          await record({ action: 'save_reading_list', ids: answer.draft.ids });
        } catch (error) {
          save.disabled = false;
          save.textContent = error.message + ' · Retry';
        }
      },
      true,
    );
    container.append(save);
  }
}
