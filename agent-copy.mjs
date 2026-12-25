import { button } from './agent-controls.mjs';
import { element as el } from './catalog.mjs';
import { summary, transcriptComplete } from './agent-evidence.mjs';

// Indented code blocks keep Markdown inside tweet content literal.
function literal(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return text.split('\n').map(line => '    ' + line).join('\n');
}

export function markdownLog(run) {
  const tools = new Set(run.log.filter(t => t.toolStarted && t.call.name !== 'finish')
    .map(t => t.call.name));
  const lines = [
    '# Tweetverse agent run', run.startedAt, literal([run.provider, run.model, run.sourceLabel]),
    run.status === 'running' ? 'Unfinished' : run.status, summary(run),
    transcriptComplete(run) ? 'Transcript verified' : 'Transcript incomplete',
    '## Goal', literal(run.goal), '## Distinct tools in first-use order', [...tools].join(', ') || 'None',
  ];
  for (const entry of run.log) {
    const name = entry.call?.name ?? 'Model request';
    let result = name === 'finish' ? 'Final answer' : 'Success';
    if (entry.modelError) result = 'Request failed';
    else if (!entry.result) result = 'Unfinished';
    else if (entry.result.error) result = entry.toolStarted ? 'Tool error' : 'Rejected before execution';
    lines.push('## Turn ' + entry.step + ' · ' + name + ' · ' + result);
    if (entry.purpose) lines.push(literal(entry.purpose));
    lines.push('### Model response', literal(entry.response ?? entry.modelError ?? 'Unavailable'));
    if (entry.call) lines.push('### Action and arguments', literal(entry.call));
    if (entry.result) lines.push('### Result', literal(entry.result));
  }
  if (run.error) lines.push('## Run error', literal(run.error));
  if (run.actions.length) lines.push('## Approved changes', literal(run.actions));
  lines.push('## Full evidence', '<details><summary>Full run JSON including prompts and schemas</summary>',
    literal(run), '</details>');
  return lines.join('\n\n') + '\n';
}

export function copyControls(run) {
  const group = el('div', '', 'record-actions');
  const feedback = el('small');
  feedback.setAttribute('role', 'status');

  async function copy(markdown) {
    if (!window.confirm('Copy the complete run including private post text, URLs and prompts? Review it before publishing.')) return;
    try {
      const text = markdown ? markdownLog(run) : JSON.stringify(run, null, 2);
      await navigator.clipboard.writeText(text);
      feedback.textContent = markdown ? 'Markdown copied' : 'JSON copied';
    } catch {
      feedback.textContent = 'Clipboard unavailable. Use the JSON export button instead.';
    }
  }

  group.append(button('Copy Markdown', () => copy(true)),
    button('Copy JSON', () => copy(false)), feedback);
  return group;
}
