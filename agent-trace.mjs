import { element as el } from './catalog.mjs';
import { metrics, summary, transcriptComplete } from './agent-evidence.mjs';
export function describe(entry) {
  const r = entry.result;
  if (!r) return entry.modelError || 'Waiting for the model…';
  if (r.error) return r.error;
  switch (entry.call.name) {
    case 'search_tweets':
      return (
        (entry.call.query ? '“' + entry.call.query + '” · ' : '') +
        r.count +
        ' matches · ' +
        r.returned +
        ' returned'
      );
    case 'find_by_topic':
      return [entry.call.category, entry.call.topic, r.count + ' matches']
        .filter(Boolean)
        .join(' · ');
    case 'get_topic_hierarchy':
      return (
        (r.topics ?? r).length +
        ' topics · ' +
        (r.accountCategories?.length ?? 0) +
        ' account categories'
      );
    case 'check_saved_tweets':
      return (
        r.length +
        ' checked · ' +
        r.reduce((n, x) => n + x.possibleRepeats.length, 0) +
        ' possible repeats'
      );
    case 'get_tweet_thread':
      return r.parts.length + ' stored posts in thread';
    case 'extract_resources':
      return (
        r.flatMap((x) => x.links.map((l) => l.kind + ' · ' + l.host)).join(', ') ||
        'No stored links'
      );
    case 'create_reading_list':
      return r.ids.length + ' proposed · ' + r.title;
    case 'finish':
      return r.picks.length + ' recommendations';
    default:
      return '';
  }
}
export function traceRow(entry) {
  const details = el('details', '', 'agent-step');
  const label = el(
    'summary',
    String(entry.step).padStart(2, '0') + '   ' + (entry.call?.name ?? 'Model response'),
  );
  label.append(el('small', entry.purpose || 'Check returned format'), el('small', describe(entry)));
  const { prompt, ...rest } = entry;
  details.append(label);
  const prior = entry.step - 1;
  let outcome = 'Model → tool';
  if (entry.modelError) outcome = 'Request failed';
  else if (entry.result?.error) outcome = entry.toolStarted ? 'Tool error' : 'Rejected before execution';
  else if (entry.call?.name === 'finish') outcome = 'Final answer';
  else if (!entry.result) outcome = 'Unfinished';
  details.append(
    el(
      'small',
      `Turn ${entry.step} · ${prior} prior ${prior === 1 ? 'turn' : 'turns'} · ${outcome}`,
    ),
  );
  if (entry.call)
    details.append(
      el('h4', 'Action and arguments'),
      el('pre', JSON.stringify(entry.call, null, 2)),
    );
  if (entry.result)
    details.append(el('h4', 'Result'), el('pre', JSON.stringify(entry.result, null, 2)));
  details.append(
    el('h4', 'Model response'),
    el('pre', rest.response ?? rest.modelError ?? 'Pending'),
  );
  if (entry.responseSchema) {
    const schema = el('details');
    schema.append(
      el('summary', 'Available tools and schemas'),
      el('pre', JSON.stringify(entry.responseSchema, null, 2)),
    );
    details.append(schema);
  }
  if (prompt) {
    const request = el('details');
    request.append(
      el('summary', 'Full prompt with prior turns'),
      el('pre', JSON.stringify(JSON.parse(prompt), null, 2)),
    );
    details.append(request);
  }
  details.append(
    el(
      'small',
      entry.callId +
        ' · ' +
        (entry.turnMs ?? 0) +
        ' ms · ' +
        (entry.usage ? JSON.stringify(entry.usage) : 'Usage unavailable'),
    ),
  );
  return details;
}

export function scorecard(run) {
  const card = el('div', '', 'agent-score');
  card.append(el('strong', summary(run)));
  if (run.status === 'Completed')
    card.append(
      el(
        'p',
        transcriptComplete(run)
          ? 'Transcript verified · Prior turns, tool results and final answer match.'
          : 'Transcript incomplete · Review the log before sharing.',
      ),
    );
  const counts = Object.entries(metrics(run).perTool);
  if (counts.length) {
    const scores = el('details');
    scores.append(
      el('summary', 'Tool scores'),
      el(
        'small',
        'Successful executions / attempts. An empty result can be valid. These scores do not measure recommendation quality.',
      ),
    );
    for (const [name, row] of counts)
      scores.append(el('p', name + ' · ' + row.successful + '/' + row.attempts));
    card.append(scores);
  }
  return card;
}
