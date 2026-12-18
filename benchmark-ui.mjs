import {credentialFor} from './ai-credentials.mjs';
import {cases, paths} from './benchmark-fixtures.mjs';
import {analyzeTweet} from './ai-analysis.mjs';
import {summarizeUsage} from './ai-usage.mjs';
import {targetOrigin, providers} from './ai-config.mjs';
import {element as el} from './catalog.mjs';

const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b);
  return sorted.length ? Math.round((sorted[Math.floor((sorted.length-1)/2)] + sorted[Math.floor(sorted.length/2)])/2) : null;
};

export function benchmarkSummary(run) {
  const calls = run.cases.flatMap(item => item.calls);
  const first = calls.filter(call => call.attempt === 1);
  const successes = run.cases.filter(item => item.grade === true).length;
  const graded = run.cases.filter(item => typeof item.grade === 'boolean').length;
  const cost = summarizeUsage(run.target, calls.map(call => call.usage)).cost;
  return [run.target.provider + ' / ' + run.target.model + (run.mode&&run.mode!=='analysis'?' · '+run.mode:''),
    graded === run.cases.length ? successes + '/' + cases.length : 'Review ' + graded + '/' + cases.length,
    first.filter(call => call.valid).length + '/' + first.length,
    calls.filter(call => call.valid).length + '/' + first.length,
    median(run.cases.map(item => item.firstMs)) ?? '—',
    median(run.cases.map(item => item.totalMs)) ?? '—',
    cost === null ? 'Unavailable' : '$' + cost.toFixed(6)];
}

export function createBenchmark({dialog, body, load, api, button, field, status}) {
  const storage = api.storage.local;
  const key = 'ai:benchmark-results';
  let active;
  dialog.addEventListener('close', () => active?.abort());
  return async function open() {
    if (dialog.open) return;
    const {config, keys} = await load();
    const usable = config.targets.filter(target => target.provider === 'ollama' ||
      credentialFor(target,keys));
    const selectors = [el('select'), el('select')];
    for (const select of selectors) select.append(...usable.map(target =>
      new Option(target.displayName + ' · ' + providers[target.provider].label + ' · ' + target.model, target.id)));
    if (usable.length > 1) selectors[1].selectedIndex = 1;
    const taskMode=el('select');
    taskMode.append(new Option('Analyze · assignment baseline','analysis'),new Option('Chat · same question','chat'),new Option('Suggest topic','topic'));
    const feedback = status();
    const result = el('div');
    const preview = el('pre', '', 'ai-stream');
    preview.hidden = true;
    let runs = (await storage.get(key))[key] ?? [];
    let pendingSave = Promise.resolve();
    function persist() {
      const snapshot = structuredClone(runs);
      pendingSave = pendingSave.catch(() => {}).then(() => storage.set({[key]: snapshot}));
      return pendingSave;
    }
    const columns = ['Model','Task success','First valid JSON','Final valid JSON','First output (ms)','Total (ms)','Estimated cost'];
    function render() {
      const table = el('table', '', 'benchmark-table');
      const header = el('tr');
      header.append(...columns.map(column => el('th', column)));
      const head = el('thead');
      head.append(header);
      const rows = el('tbody');
      for (const run of runs) {
        const row = el('tr');
        row.append(...benchmarkSummary(run).map(value => el('td', String(value))));
        rows.append(row);
      }
      table.append(head, rows);
      result.replaceChildren(table);
      for (const run of runs) {
        const details = el('details');
        details.append(el('summary', run.target.model + ' · review task accuracy'));
        for (const item of run.cases) {
          const card = el('section', '', 'benchmark-case');
          card.append(el('strong', item.fixture.id), el('p', item.fixture.tweet),
            el('p', 'Expected topic · ' + item.fixture.expected), el('p', 'Actual topic · ' + (item.actual ?? 'Unavailable')),
            el('p', item.analysis?.summary ?? item.analysis?.answer ?? (item.analysis?.topicSuggestions?'Topic suggestions validated':item.error??'No result')));
          for (const point of item.analysis?.keyPoints ?? []) card.append(el('p', '• ' + point));
          const choice = el('select');
          choice.append(new Option('Awaiting review',''),new Option('Pass','pass'),new Option('Fail','fail'));
          choice.value = item.grade === true ? 'pass' : item.grade === false ? 'fail' : '';
          choice.addEventListener('change', async () => {
            item.grade = choice.value === '' ? null : choice.value === 'pass';
            try { await persist(); render(); } catch { feedback.textContent = 'Could not save review.'; }
          });
          card.append(field('Accuracy and topic decision', choice));
          details.append(card);
        }
        result.append(details);
      }
    }
    const cancel = button('Cancel', () => active?.abort());
    cancel.hidden = true;
    const runButton = button('Run six tasks on both models', async () => {
      if (selectors[0].value === selectors[1].value) { feedback.textContent = 'Choose two distinct model configurations.'; return; }
      const chosen = selectors.map(select => usable.find(target => target.id === select.value));
      if (chosen.some(target => !target)) return;
      if(chosen[0].provider===chosen[1].provider&&chosen[0].model===chosen[1].model){feedback.textContent='Choose two different model IDs.';return;}
      const mode=taskMode.value;
      const controller = new AbortController();
      active = controller;
      runButton.disabled = true;
      cancel.hidden = false;
      selectors.forEach(select => select.disabled = true);
      taskMode.disabled=true;
      try {
        const origins = [...new Set(chosen.map(target => {
          const origin = new URL(target.credentialSource === 'environment' ? 'http://127.0.0.1:43127' : targetOrigin(target));
          return origin.protocol + '//' + origin.hostname + '/*';
        }))];
        if (!await api.permissions.request({origins})) throw Error('Allow model access before testing.');
        const fresh = await load();
        if (fresh.config.enabled === false) throw Error('Enable AI features first.');
        for (const target of chosen) {
          if (!fresh.config.targets.some(item => JSON.stringify(item) === JSON.stringify(target))) throw Error('Model configuration changed. Reopen benchmark.');
        }
        runs = [];
        for (const target of chosen) {
          const record = {target: {provider: target.provider, model: target.model}, mode, cases: []};
          runs.push(record);
          const credential = credentialFor(target,fresh.keys);
          for (const fixture of cases) {
            controller.signal.throwIfAborted();
            feedback.textContent = target.model + ' · ' + fixture.id;
            const item = {fixture, calls: [], grade: null};
            const started = performance.now();
            const calls = new Map();
            try {
              const outcome = await analyzeTweet({target, key: credential, tweet: fixture.tweet, paths, mode, question:'Explain the key technical concept and one practical application.',
                signal: controller.signal, onEvent(event) {
                  const id = event.stage + ':' + event.attempt;
                  if (event.type === 'start') { calls.set(id,{attempt:event.attempt, stage:event.stage}); preview.textContent = ''; }
                  if (event.type === 'text') { item.firstMs ??= performance.now()-started; preview.hidden = false; preview.textContent += event.delta; }
                  if (event.type === 'valid' || event.type === 'invalid') calls.get(id).valid = event.type === 'valid';
                  if (event.type === 'usage') calls.get(id).usage = event.usage;
                }});
              item.analysis = outcome.analysis;
              item.error = outcome.resolutionError;
              const resolution = outcome.resolution;
              item.actual = resolution.decision === 'create' ? [resolution.parentId,resolution.name.toLowerCase()].filter(Boolean).join(' → ') : resolution.topicId ?? resolution.decision;
              if (item.error) item.grade = false;
            } catch { item.error = 'Provider or validation failure.'; item.grade = false; }
            item.totalMs = performance.now()-started;
            item.calls = [...calls.values()];
            record.cases.push(item);
            await persist();
            render();
          }
        }
        feedback.textContent = 'Run finished. Review each result and export the table.';
      } catch (error) { feedback.textContent = controller.signal.aborted ? 'Benchmark canceled. Completed cases are saved.' : error.message; }
      finally { preview.hidden = cancel.hidden = true; runButton.disabled = false; selectors.forEach(select => select.disabled = false); taskMode.disabled=false; if (active === controller) active = undefined; }
    }, true);
    runButton.disabled = usable.length < 2;
    const download = button('Export Markdown table', () => {
      const lines = [columns, columns.map(() => '---'), ...runs.map(benchmarkSummary)]
        .map(row => '| ' + row.map(value => String(value).replace(/\|/g,'\\|')).join(' | ') + ' |');
      const blob = new Blob(['# Session 2 model benchmark\n\n',lines.join('\n'),'\n'],{type:'text/markdown'});
      const url = URL.createObjectURL(blob);
      const anchor = el('a');
      anchor.href = url; anchor.download = 'session-2-results.md'; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url),1000);
    });
    body.replaceChildren(el('p','Six fixed tasks per model. Requests use configured provider credentials and may incur charges. Results include retries and topic comparisons.'),
      field('First model',selectors[0]),field('Second model',selectors[1]),field('Task',taskMode),runButton,cancel,feedback,preview,result,download);
    if (usable.length < 2) feedback.textContent = 'Configure two usable models in AI Providers first.';
    render();
    dialog.showModal();
  };
}
