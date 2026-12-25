import { element as el } from './catalog.mjs';
import { button, field } from './agent-controls.mjs';
export function createPrompts(goal, scope) {
  const research = [
    [
      'useful',
      'Find posts worth revisiting',
      'Review the latest search results in this collection. Pick up to three useful posts. Check saved matches, inspect relevant stored threads and explain one practical takeaway from each.',
    ],
    [
      'reading',
      'Build a reading list',
      'Search this collection for posts about AI agents. Try “agents” and “tool calling” separately if needed. Check saved matches and avoid repeated content. Propose a reading list of up to five checked posts, ordered from basics to implementation. Explain the order. If nothing fits, say so.',
    ],
    [
      'links',
      'Find GitHub resources',
      'Search for GitHub links in this collection. Inspect relevant stored thread continuations. Extract links and return up to three checked posts with actual GitHub URLs. Explain each using only stored text. If none are found, say so.',
    ],
    [
      'repeats',
      'Check for possible duplicates',
      'Review up to five recent posts in this selection. Check for matching text or shared URLs against My Feed and the other results. Explain which matches might be duplicates. A shared link alone is not proof. Do not remove anything.',
    ],
    [
      'topics',
      'Suggest topics for collected posts',
      'Review up to five recent posts in this selection. Check saved matches and look up the existing post topics. Suggest the most specific matching path for each, with a reason. Leave uncertain matches untagged.',
    ],
  ];
  const bookmarkPrompts = [
    [
      'classify',
      'Organize untagged bookmarks',
      'Review up to five untagged bookmarks. Check saved matches and look up existing post topics. Suggest the most specific matching topic or subtopic for each bookmark. Give a short reason based on the text. Leave uncertain matches untagged.',
    ],
    [
      'strict',
      'Only suggest clear matches',
      'Check saved matches and the existing topic hierarchy. Recommend up to three untagged bookmarks only when the text clearly supports an existing subtopic. Cite the supporting words. Skip vague or link-only posts and explain any shortage.',
    ],
  ];
  const picker = el('select');
  picker.setAttribute('aria-label', 'Starter prompt');
  const drafts = new Map(),
    selected = new Map();
  let mode = '',
    current = '';
  function changePrompt(next) {
    if (current) drafts.set(current, goal.value);
    current = next;
    selected.set(mode, next);
    picker.value = next;
    goal.value =
      drafts.get(next) ?? [...research, ...bookmarkPrompts].find((p) => p[0] === next)?.[2] ?? '';
  }
  function updatePrompts() {
    const next = scope.value === 'organize' ? 'bookmarks' : 'research';
    if (mode === next) return;
    mode = next;
    const items = mode === 'bookmarks' ? bookmarkPrompts : research;
    picker.replaceChildren(
      ...items.map(([id, label]) => new Option(label, id)),
      new Option('Write my own', mode + '-custom'),
    );
    changePrompt(selected.get(mode) ?? items[0][0]);
  }
  picker.addEventListener('change', () => changePrompt(picker.value));
  const resetPrompt = button('Reset prompt', () => {
    if (!window.confirm('Discard edits to this prompt?')) return;
    drafts.delete(current);
    const id = current;
    current = '';
    changePrompt(id);
  });
  const promptControls = el('div', '', 'record-actions');
  promptControls.append(field('Starter prompt', picker), resetPrompt);
  return { picker, resetPrompt, promptControls, updatePrompts };
}
