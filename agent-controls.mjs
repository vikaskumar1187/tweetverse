import { element as el } from './catalog.mjs';
export function button(label, fn, primary = false) {
  const b = el('button', label, primary ? '' : 'secondary');
  b.type = 'button';
  b.onclick = fn;
  return b;
}
export function select(values) {
  const node = el('select');
  for (const [value, label] of values) node.append(new Option(label, value));
  return node;
}
export function field(label, control) {
  const wrapper = el('label', label);
  wrapper.append(control);
  return wrapper;
}
