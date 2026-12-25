import {element as el, external} from './catalog.mjs';
import {cacheLimits} from './catchup-cache.mjs';
import {planCatchup, runCatchup} from './catchup-agent.mjs';
import {checkCatchup, readCatchup} from './public-feed.mjs';
import {downloadEvidence} from './ai-run-trace.mjs';
import {streamModel} from './ai-stream.mjs';
import {permissionFor, providerLabel} from './ai-config.mjs';
import {verifyRuntimeModel} from './ai-runtime-models.mjs';
import {extensionApi} from './webextension.mjs';

async function prepare(option, load, signal, mode) {
  const api = extensionApi();
  const origins = new Set([permissionFor(option.target, api)].filter(Boolean));
  if (mode === 'live') origins.add('http://127.0.0.1/*');
  if (origins.size && !await api.permissions.request({origins:[...origins]}))
    throw Error(mode === 'live' ? 'Allow companion and provider access to continue.' : 'Allow model provider access to continue.');
  const {config, keys} = await load();
  if (config.enabled === false) throw Error('Enable AI in AI Providers.');
  const key = verifyRuntimeModel(option, config, keys);
  if (mode === 'live') await checkCatchup(signal);
  return args => streamModel({...args, key, target:option.target, schemaName:'curator'});
}

// One recoverable trace per shelf tab. No background storage of post text.
let lastTrace;
function exportTrace(trace) {
  if (trace && confirm('Includes post text, prompts and responses. Review before sharing. Export locally?'))
    downloadEvidence('account-catchup.json', trace);
}

function field(title, control) {
  const label = el('label', title);
  label.append(control);
  return label;
}

function source(post) {
  return external('@' + post.handle + ' · ' + post.date.slice(0,16).replace('T',' ') + ' UTC ↗', post.url);
}

function renderBrief(node, ideas, posts) {
  node.replaceChildren(el('h3', 'Your brief'));
  if (!ideas.length) node.append(el('p','Insufficient relevant evidence. Check coverage and the posts below.'));
  for (const item of ideas) {
    const card = el('section');
    if (item.kind !== 'idea') card.append(el('p',item.kind === 'connection' ? 'Connection' : 'Difference','muted'));
    card.append(el('strong',item.idea), el('p','Why it matters · ' + item.impact));
    for (const citation of item.sources) {
      const post = posts.find(p => p.id === citation.id);
      card.append(el('blockquote','“' + citation.quote + '”'), source(post));
    }
    card.append(el('p','Missing context · ' + (item.context.trim() || 'No details supplied. The original post may be incomplete.'),'muted'));
    node.append(card);
  }
}

function renderPosts(node, posts, saved, save, cached) {
  node.replaceChildren(el('summary',(cached ? 'Cached posts returned (' : 'All fetched posts (') + posts.length + ')'));
  for (const post of posts) {
    const card = el('section');
    const button = el('button', 'Save to My Feed','secondary');
    if (saved(post.id)) {
      button.textContent = 'In My Feed · Merge text';
    }
    button.onclick = async () => {
      button.disabled = true;
      try {
        const written = await save(post);
        button.textContent = written === false ? 'Unchanged · Restore from Skipped or Archive first' : 'In My Feed';
      } catch {
        button.textContent = 'Save failed · Retry';
        button.disabled = false;
      }
    };
    card.append(source(post), el('p',post.text), button);
    node.append(card);
  }
}

export async function openCatchup({panel, load, snapshot, currentPeople, saved, save, connect = prepare, read = (handle, plan, signal) => readCatchup(handle, plan, fetch, signal)}) {
  const {dialog, body} = panel('catchup-title','Account Catch-up');
  dialog.classList.add('catchup');
  const status = el('p','Loading accounts and saved models…','ai-status');
  status.setAttribute('role','status');
  const recover = el('button','Export last trace from this tab','secondary');
  recover.hidden = !lastTrace;
  recover.onclick = () => exportTrace(lastTrace);
  body.append(status,recover);
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  dialog.showModal();
  const {people, categories} = snapshot();
  if (!people.length) {
    status.textContent = 'Add an account in My accounts first.';
    return;
  }
  const {config} = await load();
  if (!config.targets.length || config.enabled === false) {
    status.textContent = 'Enable AI and save a model in AI Providers first.';
    return;
  }
  const topic = el('input');
  topic.placeholder = 'What do you want to understand?';
  topic.maxLength = 120;
  const category = el('select');
  category.add(new Option('Choose individual accounts',''));
  categories.forEach(c => category.add(new Option(c,c)));
  const accounts = el('div','','catchup-accounts');
  const boxes = people.map(({handle}) => {
    const box = el('input');
    box.type = 'checkbox';
    box.value = handle;
    const label = el('label','@' + handle);
    label.prepend(box);
    accounts.append(label);
    return box;
  });
  const range = el('select');
  range.add(new Option('Last X days · rolling','days'));
  range.add(new Option('From midnight UTC','from'));
  const value = el('input');
  range.onchange = () => {
    value.type = range.value === 'from' ? 'date' : 'number';
    value.min = value.type === 'date' ? '' : '1';
    value.max = value.type === 'date' ? new Date().toISOString().slice(0,10) : '365';
    value.value = value.type === 'date' ? '' : '7';
  };
  range.onchange();
  const models = el('select');
  for (const target of config.targets) models.add(new Option(providerLabel(target) + ' · ' + target.model,target.id));
  models.value = config.defaultId || config.targets[0].id;
  const mode = el('select');
  mode.add(new Option('Cached only · My accounts','cached'));
  mode.add(new Option('Live X · may incur charges','live'));
  const inputs = el('fieldset');
  const windowRow = el('div','','catchup-range');
  windowRow.append(field('Window', range), field('Days or start date',value));
  inputs.append(field('Post source',mode),field('Topic',topic),field('Category including subcategories · or select 1–3 accounts',category),
    accounts,windowRow,field('Saved model',models));
  category.onchange = () => accounts.hidden = Boolean(category.value);

  const run = el('button','Review & run');
  const stopButton = el('button','Stop run','secondary');
  stopButton.hidden = true;
  const output = el('div');
  const info = el('p','','muted');
  mode.onchange = () => {
    info.textContent = (mode.value === 'cached'
      ? cacheLimits + ' No X refresh. The selected model still receives data and may charge.'
      : 'Through the whole UTC second shown at confirmation · 365 days max. X may omit the boundary second. Public posts and replies only. No reposts or bookmarks. Requires the local X API companion.') + ' Prompt windows such as “last 2 weeks” override the form. No automatic saves.';
  };
  mode.onchange();
  body.replaceChildren(inputs,info,run,stopButton,status,recover,output);
  status.textContent = 'Review the exact accounts, UTC dates and request limits before starting.';
  topic.focus();
  let reviewedPlan = null;
  const resetReview = () => { reviewedPlan = null; run.textContent = 'Review & run'; status.textContent = 'Review the exact accounts, UTC dates and request limits before starting.'; };
  inputs.addEventListener('input', resetReview);
  inputs.addEventListener('change', resetReview);
  run.onclick = async () => {
    const controller = new AbortController();
    const stop = () => controller.abort();
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(180000)]);
    let traceData;
    try {
      const selection = {mode:mode.value, topic:topic.value, category:category.value,
        handles:category.value ? [] : boxes.filter(b => b.checked).map(b => b.value),
        [range.value]:range.value === 'days' ? Number(value.value) : value.value};
      const plan = reviewedPlan || planCatchup(selection,snapshot().people);
      const target = config.targets.find(t => t.id === models.value);
      const cached = plan.mode === 'cached';
      const description = (cached ? 'Cached only · My accounts · ' : 'Live X · ') +
        (plan.category ? plan.category + ' · ' : '') + plan.topic + ' · @' + plan.handles.join(', @') + '\n' +
        new Date(plan.start).toISOString() + ' through ' + new Date(plan.end).toISOString();
      if (!reviewedPlan) {
        reviewedPlan = plan;
        run.textContent = 'Run reviewed plan';
        status.textContent = description + (cached
          ? ' · No X request. Up to 10 cached posts per account.'
          : ' · X may charge for one user lookup and up to 2 pages of 5 posts per account.') + ' Up to 6 model calls to ' + models.selectedOptions[0].text + ' include topic, accounts, previews, selected texts and My Feed matches. Charges possible. No guaranteed spending cap. Running replaces previous results and log.';
        return;
      }
      resetReview();

      run.disabled = inputs.disabled = true;
      dialog.addEventListener('close',stop);
      stopButton.hidden = false;
      stopButton.onclick = stop;
      recover.hidden = true;
      const coverage = el('div');
      const brief = el('div');
      const list = el('details');
      const trace = el('details');
      trace.append(el('summary','Agent activity · calls and results'));
      trace.open = true;
      const download = el('button','Export run JSON','secondary');
      const log = [];
      traceData = {plan, provider:target.provider, model:target.model, status:'running', log};
      lastTrace = traceData;
      download.onclick = () => exportTrace(traceData);
      output.replaceChildren(el('p',description),coverage,brief,list,trace,download);
      status.textContent = cached ? 'Checking the saved model…' : 'Checking the companion and saved model…';
      const model = await connect({source:target,target},load,signal,plan.mode);
      let posts = [];
      const ideas = await runCatchup({
        plan, read, records:cached ? snapshot().records : undefined, model, saved, log, signal,
        resolve:async () => {
          const latest = await currentPeople();
          return planCatchup(selection,latest,plan.end).handles;
        },
        update(event) {
          if (event.coverage) {
            posts = event.posts;
            coverage.replaceChildren(el('h3',cached ? 'Cache coverage' : 'Coverage · X may omit older posts or the final second'));
            if (cached) {
              coverage.append(el('p',cacheLimits));
              for (const row of event.coverage) coverage.append(el('p','@' + row.handle +
                ' · newest cached post through cutoff: ' + (row.newestCachedPost ?? 'unknown') +
                ' · ' + row.matched + ' in window · ' + row.count + ' returned · ' + row.omitted +
                ' over limit · ' + row.invalid + ' unusable records'));
            } else for (const row of event.coverage) coverage.append(el('p','@' + row.handle + ' · ' +
              (row.received ?? '?') + ' received · ' + row.count + ' accepted · ' + (row.pages ?? '?') + ' pages · ' + (row.issue || 'No next page returned')));
            renderPosts(list,posts,saved,save,cached);
          } else {
            const entry = event.entry;
            const name = entry.call?.name || entry.schema.properties.action.properties?.name?.enum[0] || 'Choose next action';
            status.textContent = 'Turn ' + log.length + ' of 6 · ' + name;
            if (trace.children.length <= log.length) trace.append(el('details'));
            trace.lastChild.replaceChildren(el('summary',log.length + ' · ' + name +
              (entry.error ? ' · Failed' : entry.result?.error ? ' · Tool error' : entry.result ? ' · Complete' : entry.call ? ' · Running' : ' · Waiting for model')),
              el('p',entry.purpose),
              ...(entry.result?.error ? [el('p',entry.result.error)] : []),
              el('pre',JSON.stringify({callId:entry.callId,elapsedMs:entry.elapsedMs,usage:entry.usage,call:entry.call,result:entry.result,partial:entry.partial,error:entry.error,
                response:entry.response,schema:entry.schema,prompt:JSON.parse(entry.prompt)},null,2)));
          }
        }
      });
      traceData.status = 'complete';
      renderBrief(brief,ideas,posts);
      const inspected = log.filter(entry => entry.call?.name === 'inspect_posts').flatMap(entry => Array.isArray(entry.result) ? entry.result : []);
      coverage.append(el('p',inspected.length + ' inspected of ' + posts.length + ' accepted · ' +
        inspected.filter(p => p.clipped).length + ' clipped during inspection.'));
      const corrected = log.some(entry => entry.call?.name === 'explain_topic' && entry.result?.error);
      if (corrected) coverage.append(el('p','An earlier brief failed validation. See Agent activity for the errors and revised response.'));
      trace.open = !ideas.length || corrected;
      status.textContent = 'AI interpretation · Matching quotes and IDs do not prove the explanation. Source text may already be truncated. Selection uses 400 characters, inspection up to 3,000. Threads, media and linked pages were not opened.';
    } catch (error) {
      const message = signal.aborted ? 'Stopped or timed out. In-flight charges may still apply.' :
        error instanceof SyntaxError ? 'Invalid model response. Review the activity log.' : error.message;
      if (traceData) {
        traceData.status = signal.aborted ? 'stopped' : 'failed';
        traceData.failure = message || 'Preflight or agent step failed';
      }
      status.textContent = message + (traceData ? ' Export this trace before replacing it or reloading the shelf.' : '');
    } finally {
      stopButton.hidden = true;
      dialog.removeEventListener('close',stop);
      run.disabled = inputs.disabled = false;
    }
  };
}
