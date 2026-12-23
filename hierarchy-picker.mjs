import { withParents } from './topics.mjs';
const pickers = new WeakMap();
const make = (tag, className = '') => {
  const node = document.createElement(tag);
  node.className = className;
  return node;
};
const leaf = path => path.split(' → ').at(-1);
const parent = path => path.split(' → ').slice(0, -1).join(' → ');

function updateSummary(state) {
  const parts = state.control.value ? state.control.value.split(' → ') : [];
  state.summary.replaceChildren();
  if (!parts.length) state.summary.textContent = state.placeholder;
  else parts.forEach((part, index) => {
    const line = make('span', 'hierarchy-selected-level');
    line.textContent = part;
    line.style.paddingInlineStart = `${Math.min(index, 8) * 12}px`;
    state.summary.append(line);
  });
  state.summary.setAttribute('aria-label', parts.length ? `${state.placeholder}: ${parts.join(', ')}` : state.placeholder);
}

function drawTree(state) {
  const query = state.search.value.trim().toLocaleLowerCase();
  const all = withParents(state.values);
  const visible = query ? withParents(all.filter(path => path.toLocaleLowerCase().includes(query))) : all;
  const allowed = new Set(state.values);
  const children = new Map();
  for (const path of visible) {
    const key = parent(path);
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(path);
  }
  const choose = value => {
    state.control.value = value;
    syncHierarchyPicker(state.control);
    state.details.open = false;
    state.control.dispatchEvent(new Event('input', { bubbles: true }));
    state.control.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const branch = path => {
    const item = make('li', 'hierarchy-node');
    const row = make('div', 'hierarchy-row');
    const nested = children.get(path) || [];
    if (nested.length) {
      const toggle = make('button', 'hierarchy-toggle');
      toggle.type = 'button';
      toggle.disabled = Boolean(query);
      const expanded = Boolean(query) || state.expanded.has(path);
      toggle.textContent = expanded ? '−' : '+';
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.setAttribute('aria-label', `${expanded ? 'Collapse' : 'Expand'} ${leaf(path)}`);
      toggle.addEventListener('click', () => {
        if (state.expanded.has(path)) state.expanded.delete(path); else state.expanded.add(path);
        drawTree(state);
      });
      row.append(toggle);
    } else row.append(make('span', 'hierarchy-spacer'));
    const button = make('button', 'hierarchy-choice');
    button.type = 'button';
    button.textContent = leaf(path);
    button.disabled = !allowed.has(path);
    button.setAttribute('aria-pressed', String(state.control.value === path));
    button.addEventListener('click', () => choose(path));
    row.append(button);
    item.append(row);
    if (nested.length && (query || state.expanded.has(path))) {
      const list = make('ul', 'hierarchy-children');
      list.append(...nested.map(branch));
      item.append(list);
    }
    return item;
  };
  const reset = make('button', 'hierarchy-choice hierarchy-reset');
  reset.type = 'button';
  reset.textContent = state.placeholder;
  reset.addEventListener('click', () => choose(''));
  const list = make('ul', 'hierarchy-children hierarchy-roots');
  list.append(...(children.get('') || []).map(branch));
  state.list.replaceChildren(reset, list);
  if (!visible.length && query) {
    const empty = make('p', 'muted');
    empty.textContent = 'No matching branches';
    state.list.append(empty);
  }
}

export function syncHierarchyPicker(control) {
  const state = pickers.get(control);
  if (!state) return;
  if (control.value !== state.lastValue) {
    const parts = control.value ? control.value.split(' → ') : [];
    parts.slice(0, -1).forEach((_, index) => state.expanded.add(parts.slice(0, index + 1).join(' → ')));
    state.lastValue = control.value;
  }
  updateSummary(state);
  drawTree(state);
}

export function updateHierarchyPicker(control, placeholder, values) {
  const previous = control.value;
  const unique = [...new Set(values)];
  control.replaceChildren(new Option(placeholder, ''), ...unique.map(value => new Option(value, value)));
  if (unique.includes(previous)) control.value = previous;
  if (!control.parentElement) return;
  let state = pickers.get(control);
  if (!state) {
    const details = make('details', 'hierarchy-picker');
    const summary = make('summary', 'hierarchy-summary');
    const panel = make('div', 'hierarchy-panel');
    const search = make('input', 'hierarchy-search');
    search.type = 'search';
    search.placeholder = 'Search branches';
    search.setAttribute('aria-label', 'Search branches');
    const list = make('div', 'hierarchy-list');
    panel.append(search, list);
    details.append(summary, panel);
    control.hidden = true;
    control.after(details);
    state = { control, details, summary, search, list, expanded: new Set(), lastValue: null };
    pickers.set(control, state);
    search.addEventListener('input', () => drawTree(state));
    search.addEventListener('keydown', event => {
      if (event.key === 'Enter') event.preventDefault();
      if (event.key === 'Escape') { event.preventDefault(); details.open = false; summary.focus(); }
    });
  }
  state.placeholder = placeholder;
  state.values = unique;
  syncHierarchyPicker(control);
}
export function showHierarchyPath(node, path, suffix = '') {
  const parts = path.split(' \u2192 ');
  node.className += ' hierarchy-path';
  node.replaceChildren(...parts.map((part, index) => {
    const level = make('span', 'hierarchy-path-level');
    level.textContent = part + (index === parts.length - 1 ? suffix : '');
    level.setAttribute('style', `padding-inline-start: ${Math.min(index, 8) * 10}px`);
    return level;
  }));
  return node;
}
