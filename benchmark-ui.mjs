import {moreModels} from './ai-more-models.mjs';
import {stopBenchmarkAfter} from './ai-errors.mjs';
import {createRunTrace,validationCounts,downloadEvidence} from './ai-run-trace.mjs';
import {runtimeModels, runtimeModelId, runtimeModelLabel, verifyRuntimeModel} from './ai-runtime-models.mjs';
import {cases, paths} from './benchmarks/session-2/fixtures.mjs';
import {analyzeTweet} from './ai-analysis.mjs';
import {summarizeUsage} from './ai-usage.mjs';
import {targetOrigin,permissionFor} from './ai-config.mjs';
import {element as el} from './catalog.mjs';

const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b);
  return sorted.length ? Math.round((sorted[Math.floor((sorted.length-1)/2)] + sorted[Math.floor(sorted.length/2)])/2) : null;
};

export function benchmarkSummary(run) {
  const calls = run.cases.flatMap(item => item.calls);
  const counts = validationCounts(run.cases);
  const successes = run.cases.filter(item => item.grade === true).length;
  const graded = run.cases.filter(item => typeof item.grade === 'boolean').length;
  const cost = run.usage ? run.usage.cost : summarizeUsage(run.target, calls.map(call => call.usage)).cost;
  return [run.target.provider + ' / ' + run.target.model + (run.mode&&run.mode!=='analysis'?' · '+run.mode:''),
    graded === cases.length ? successes + '/' + cases.length : 'Review ' + graded + '/' + cases.length,
    counts.firstValid + '/' + counts.stages,
    counts.finalValid + '/' + counts.stages,
    median(run.cases.map(item => item.firstMs)) ?? '—',
    median(run.cases.map(item => item.totalMs)) ?? '—',
    !Number.isFinite(cost) ? 'Unavailable' : '$' + cost.toFixed(6)];
}

export function createBenchmark({dialog, body, load, api, button, field, status}) {
  const storage = api.storage.local;
  const key = 'ai:benchmark-results';
  let active;
  let opening=false;
  dialog.addEventListener('close', () => active?.abort());
  return async function open() {
    if (dialog.open || active || opening) return;
    opening=true;
    try{
    const {config, keys} = await load();
    const usable = await runtimeModels(storage, config, keys);
    const selectors = [el('select'), el('select')];
    for (const select of selectors) select.append(...usable.map(option =>
      new Option(runtimeModelLabel(option, config.defaultId, config.targets.find(target => target.id === config.defaultId)?.model), runtimeModelId(option.target))));
    const primary=usable.find(o=>o.target.id===config.defaultId)??usable[0];
    if(primary)selectors[0].value=runtimeModelId(primary.target);
    if(usable.length>1)selectors[1].value=runtimeModelId(usable.find(o=>o!==primary).target);
    const taskMode=el('select');
    taskMode.append(new Option('Analyze · assignment baseline','analysis'),new Option('Chat · same question','chat'),new Option('Suggest topic','topic'));
    const feedback = status();
    const result = el('div');
    const preview = el('pre', '', 'ai-stream');
    preview.hidden = true;
    const runs = (await storage.get(key))[key] ?? [];
    // Chrome may reorder object keys on storage round trips. Keep the conflict
    // check independent of property order and of serialization of undefined.
    const signature=record=>record.revision??JSON.stringify(record);
    const persisted=new WeakMap(runs.map(run=>[run,signature(run)]));
    let pendingSave = Promise.resolve();
    function persist(run) {
      run.revision=crypto.randomUUID();
      const snapshot=structuredClone(run);
      pendingSave=pendingSave.catch(()=>{}).then(()=>navigator.locks.request('tweetverse-benchmark-results',async()=>{
        const stored=(await storage.get(key))[key]??[];
        const expected=persisted.get(run);
        const index=expected===undefined?-1:stored.findIndex(item=>signature(item)===expected);
        if(expected!==undefined&&index===-1)throw Error('This benchmark changed elsewhere. Reopen Compare models before editing.');
        if(index<0)stored.unshift(snapshot);
        else stored[index]=snapshot;
        await storage.set({[key]:stored});
        persisted.set(run,signature(snapshot));
      }));
      return pendingSave;
    }
    const columns = ['Comparison','Model','Task success','First valid JSON','Final valid JSON','Median first output (ms)','Median total (ms)','Estimated cost','Input tokens','Output tokens','Attempts'];
    function rowValues(run) {
      const usage=run.usage??summarizeUsage(run.target,run.cases.flatMap(item=>item.calls).map(call=>call.usage));
      return [run.startedAt??'Previous run',...benchmarkSummary(run),usage.complete?usage.input:'Incomplete',usage.complete?usage.output:'Incomplete',validationCounts(run.cases).attempts];
    }
    function render() {
      const table = el('table', '', 'benchmark-table');
      const header = el('tr');
      header.append(...columns.map(column => el('th', column)));
      const head = el('thead');
      head.append(header);
      const rows = el('tbody');
      for (const run of runs) {
        const row = el('tr');
        row.append(...rowValues(run).map(value => el('td', String(value))));
        rows.append(row);
      }
      table.append(head, rows);
      result.replaceChildren(table);
      for (const run of runs) {
        const details = el('details');
        details.append(el('summary', run.target.model + ' · '+(run.startedAt??'Previous run')+' · review task accuracy'));
        for (const item of run.cases) {
          const card = el('section', '', 'benchmark-case');
          card.append(el('strong', item.fixture.id), el('p', item.fixture.tweet),
            el('p', 'Expected topic · ' + item.fixture.expected), el('p', 'Actual topic · ' + (item.actual ?? 'Unavailable')),
            el('p', item.analysis?.summary ?? item.analysis?.answer ?? (item.analysis?.topicSuggestions?'Topic suggestions validated':item.error??'No result')));
          for (const point of item.analysis?.keyPoints ?? []) card.append(el('p', '• ' + point));
          const evidence=el('details');
          evidence.append(el('summary','Evidence · '+(item.totalMs==null?'No request':Math.round(item.totalMs)+' ms total')+' · '+(item.firstMs==null?'No output':Math.round(item.firstMs)+' ms first output')+' · '+item.calls.length+' attempts'),
            el('h4','Validated result'),el('pre',JSON.stringify(item.outcome??item.analysis??null,null,2),'ai-stream'));
          for(const call of item.calls){
            const attempt=el('details');
            attempt.append(el('summary',call.stage+' · attempt '+call.attempt+' · '+(call.status??(call.valid?'valid':'invalid'))),
              el('h4','Exact prompt'),el('pre',call.prompt??'Unavailable for previous runs','ai-stream'),
              el('h4','Raw response'),el('pre',call.raw??'Unavailable for previous runs','ai-stream'),
              el('p',call.error??''),el('pre',JSON.stringify({firstMs:call.firstMs,totalMs:call.totalMs,usage:call.usageSummary??call.usage},null,2),'ai-stream'));
            evidence.append(attempt);
          }
          card.append(evidence);
          const choice = el('select');
          choice.append(new Option('Awaiting review',''),new Option('Pass','pass'),new Option('Fail','fail'));
          choice.value = item.grade === true ? 'pass' : item.grade === false ? 'fail' : '';
          choice.disabled=Boolean(item.error);
          choice.addEventListener('change', async () => {
            item.grade = choice.value === '' ? null : choice.value === 'pass';
            try { await persist(run); render(); } catch { feedback.textContent = 'Could not save review.'; }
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
      const selected = selectors.map(select => usable.find(option => runtimeModelId(option.target) === select.value));
      const chosen = selected.map(option => option?.target);
      if (chosen.some(target => !target)) return;
      if(chosen[0].provider===chosen[1].provider&&targetOrigin(chosen[0])===targetOrigin(chosen[1])&&chosen[0].model===chosen[1].model){feedback.textContent='Choose two different model IDs.';return;}
      const mode=taskMode.value;
      const controller = new AbortController();
      active = controller;
      runButton.disabled = true;
      cancel.hidden = false;
      selectors.forEach(select => select.disabled = true);
      taskMode.disabled=true;
      try {
        const origins=[...new Set(chosen.map(t=>permissionFor(t,api)).filter(Boolean))];
        if (origins.length && !await api.permissions.request({origins})) throw Error('Allow model access before testing.');
        const fresh = await load();
        if (fresh.config.enabled === false) throw Error('Enable AI features first.');
        const credentials = selected.map(option => verifyRuntimeModel(option, fresh.config, fresh.keys));
        const comparisonId=crypto.randomUUID();
        const startedAt=new Date().toISOString();
        const comparisonQuestion='Explain the key technical concept and one practical application.';
        for (const [index, target] of chosen.entries()) {
          const record = {comparisonId,startedAt,target: {provider: target.provider, model: target.model}, mode, cases: [], plannedCases:cases.length, paths:[...paths], question:mode==='chat'?comparisonQuestion:undefined};
          runs.unshift(record);
          const credential = credentials[index];
          let unavailable;
          for (const fixture of cases) {
            controller.signal.throwIfAborted();
            feedback.textContent = target.model + ' · ' + fixture.id;
            const item = {fixture, calls: [], grade: null};
            const trace=createRunTrace(target);
            try {
              if(unavailable)throw Error('Skipped remaining tasks after provider failure: '+unavailable);
              const outcome = await analyzeTweet({target, key: credential, tweet: fixture.tweet, paths, mode, question:comparisonQuestion,
                signal: controller.signal, onEvent(event) {
                  trace.event(event);
                  if (event.type === 'start') preview.textContent = '';
                  if (event.type === 'text') { preview.hidden = false; preview.textContent += event.delta; }
                }});
              item.outcome=outcome;
              item.analysis = outcome.analysis;
              item.error = outcome.resolutionError;
              const resolution = outcome.resolution;
              item.actual = resolution.decision === 'create' ? [resolution.parentId,resolution.name.toLowerCase()].filter(Boolean).join(' → ') : resolution.topicId || resolution.decision;
              if (item.error) item.grade = false;
            } catch(error) { item.error = error.message; item.grade = false; if(stopBenchmarkAfter(error))unavailable=error.message; }
            const measurement=trace.finish();
            item.totalMs=measurement.attempts.length?measurement.totalMs:null;
            item.firstMs=measurement.firstMs;
            item.calls=measurement.attempts;
            item.usage=measurement.usage;
            record.cases.push(item);
            record.usage=summarizeUsage(record.target,record.cases.flatMap(item=>item.calls.map(call=>call.usage)));
            await persist(record);
            render();
          }
        }
        feedback.textContent = 'Run finished. Review each result and export the table.';
      } catch (error) { feedback.textContent = controller.signal.aborted ? 'Benchmark canceled. Completed cases are saved.' : error.message; }
      finally { preview.hidden = cancel.hidden = true; runButton.disabled = false; selectors.forEach(select => select.disabled = false); taskMode.disabled=false; if (active === controller) active = undefined; }
    }, true);
    runButton.disabled = usable.length < 2;
    const download = button('Export Markdown table', () => {
      const lines = [columns, columns.map(() => '---'), ...runs.map(rowValues)]
        .map(row => '| ' + row.map(value => String(value).replace(/\|/g,'\\|')).join(' | ') + ' |');
      const fixtures=cases.map(item=>'- **'+item.id+'** — '+item.tweet+' (Expected topic: '+item.expected+')').join('\n');
      downloadEvidence('session-2-results.md','# Session 2 model benchmark\n\n'+lines.join('\n')+'\n\n## Fixed baseline inputs\n\n'+fixtures+
        '\n\nSuccess is manually reviewed across six identical tasks. First and final JSON validity are per request stage against its schema; final includes one validation retry. Latencies are medians across completed cases. Costs are estimated from reported usage, including retries and topic resolution. Incomplete runs and unknown costs remain visible. See session-2-evidence.json for exact prompts, raw responses, validated outcomes, timings and usage.\n','text/markdown');
    });
    const exportJson=button('Export detailed evidence (JSON)',()=>downloadEvidence('session-2-evidence.json',{version:1,fixtures:cases,topicPaths:paths,comparisons:runs}));
    body.replaceChildren(el('p','Six identical tasks per model. Review whether each response is accurate and follows the expected topic decision. Failed requests remain failures. Measurements include validation retries and topic comparisons.'),
      field('First model',selectors[0]),moreModels(selectors[0],usable),field('Second model',selectors[1]),moreModels(selectors[1],usable),field('Task',taskMode),runButton,cancel,feedback,preview,result,download,exportJson);
    if (usable.length < 2) feedback.textContent = 'Load a provider model catalogue or configure two usable models in AI Providers first.';
    render();
    dialog.showModal();
    }finally{opening=false;}
  };
}
