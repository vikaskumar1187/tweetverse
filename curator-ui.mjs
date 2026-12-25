import { checkRunLimit } from './agent-budget.mjs';
import { copyControls } from './agent-copy.mjs';
import { moreModels } from './ai-more-models.mjs';
import { element as el } from './catalog.mjs';
import { runCurator, untaggedBookmarks, schemaFor } from './curator.mjs';
import { agentHistory, agentPrefix, saveEvidence, now } from './agent-evidence.mjs';
import { withParents } from './topics.mjs';
import { downloadEvidence } from './ai-run-trace.mjs';
import { streamModel } from './ai-stream.mjs';
import { permissionFor } from './ai-config.mjs';
import {
  verifyRuntimeModel,
  runtimeModels,
  runtimeModelId,
  runtimeModelLabel,
} from './ai-runtime-models.mjs';
import { extensionApi } from './webextension.mjs';

import { review } from './agent-review.mjs';
import { button, select, field } from './agent-controls.mjs';
import { scorecard, traceRow } from './agent-trace.mjs';
import { createPrompts } from './agent-prompts.mjs';
function exportRun(run) {
  if (
    !window.confirm(
      'This file includes tweet text, links, model prompts and replies. Review it before sharing. Download the full log?',
    )
  )
    return;
  downloadEvidence('tweetverse-agent-' + run.id.slice(0, 8) + '.json', run);
}
export async function openCurator({ snapshot, load, panel, setup }) {
  const { dialog, body } = panel('curator-title', 'Curate with AI');
  const storage = extensionApi().storage.local;
  dialog.classList.add('curator');
  const status = el('p', 'Loading saved models…', 'ai-status');
  status.setAttribute('role', 'status');
  const history = el('details', '', 'agent-history');
  const historyBody = el('div');
  history.append(el('summary', 'Run history & evidence'), historyBody);
  async function showHistory() {
    const runs = await agentHistory(storage);
    historyBody.replaceChildren();
    if (!runs.length)
      historyBody.append(el('p', 'Completed and interrupted runs will appear here.'));
    for (const item of runs) {
      const row = el('details');
      const state = item.status === 'running' ? 'Unfinished' : item.status;
      const heading = el(
        'summary',
        new Date(item.startedAt).toLocaleString() + ' · ' + state + ' · ' + item.model,
      );
      heading.append(el('small', item.goal));
      row.append(
        heading,
        el('p', item.sourceLabel),
        scorecard(item),
        button('Export full log', () => exportRun(item)),
        copyControls(item),
        ...item.log.map(traceRow),
      );
      if (item.error) row.append(el('p', item.error));
      if (item.actions.length)
        row.append(el('h4', 'Your decisions'), el('pre', JSON.stringify(item.actions, null, 2)));
      row.append(
        button('Delete local log', async () => {
          if (
            !window.confirm('Delete just this saved run log? Your posts and tags stay unchanged.')
          )
            return;
          await storage.remove(agentPrefix + item.id);
          await showHistory();
        }),
      );
      historyBody.append(row);
    }
  }
  history.addEventListener('toggle', () => {
    if (history.open) showHistory().catch((e) => (status.textContent = e.message));
  });
  body.append(status, history);
  let active;
  dialog.onclose = () => {
    active?.abort();
    dialog.remove();
  };
  dialog.showModal();
  async function prepare() {
    try {
      const { config, keys } = await load();
      if (!config.targets.length || config.enabled === false)
        throw Error('Enable AI and save a model in AI Providers first.');
      const choices = await runtimeModels(storage, config, keys);
      if (!choices.length) throw Error('Connect a provider or local server in AI Providers first.');
      const preferred =
        choices.find((o) => o.target.id === config.defaultId)?.target ?? choices[0].target;
      const models = select(
        choices.map((o) => [
          runtimeModelId(o.target),
          runtimeModelLabel(o, preferred.id, preferred.model),
        ]),
      );
      models.value = runtimeModelId(preferred);
      models.setAttribute('aria-label', 'AI model');
      const initial = snapshot();
      const sources = [
        [
          'current',
          (initial.view || 'Current view') +
            ' · ' +
            (initial.visible?.length ?? 0) +
            ' filtered posts',
        ],
        ['feed', 'Local feed + My Feed'],
        ['saved', 'My Feed only'],
        ['bookmarks', 'My X Bookmarks · local copy'],
        ['organize', 'My untagged bookmarks · local copy'],
      ];
      const scope = select(sources);
      scope.value = Array.isArray(initial.visible) ? 'current' : 'feed';
      scope.setAttribute('aria-label', 'Search source');
      const goal = el('textarea');
      goal.rows = 5;
      goal.maxLength = 800;
      goal.placeholder = 'Describe what to look for in the selected posts and what to return.';
      goal.setAttribute('aria-label', 'Research goal');
      const paths = withParents(initial.paths);
      const categories = withParents((initial.people ?? []).flatMap((p) => p.topics));
      const topic = select([['', 'All topics'], ...paths.map((p) => [p, p])]);
      const category = select([['', 'All account categories'], ...categories.map((p) => [p, p])]);
      const match = select([
        ['branch', 'Include subtopics'],
        ['exact', 'Exact paths only'],
      ]);
      topic.value = category.value = '';
      match.value = 'branch';
      const filters = el('details', '', 'agent-filters');
      const filterGrid = el('div', '', 'agent-grid');
      filterGrid.append(
        field('Account category', category),
        field('Post topic', topic),
        field('Match', match),
      );
      filters.append(el('summary', 'Filter by category or topic'), filterGrid);
      const { picker, resetPrompt, promptControls, updatePrompts } = createPrompts(goal, scope);
      const controls = el('div', '', 'record-actions'),
        trace = el('div'),
        output = el('div'),
        stats = el('div');
      const limit = el('input');
      limit.type = 'text';
      limit.inputMode = 'decimal';
      limit.placeholder = 'Blank = no limit';
      limit.setAttribute('aria-label', 'Required spending cap in USD');
      const follow = el('input');
      follow.type = 'checkbox';
      const progress = el('p', '', 'agent-progress');
      progress.setAttribute('role', 'status');
      let latest;
      const cancel = button('Cancel', () => active?.abort());
      const download = button('Export agent log', () => {});
      const copyArea = el('div');
      cancel.hidden = download.hidden = true;
      const organize = button('Organize my saved bookmarks', () => {
        scope.value = 'organize';
        scopeChanged();
      });
      function scopeChanged() {
        progress.textContent = '';
        trace.replaceChildren();
        output.replaceChildren();
        stats.replaceChildren();
        download.hidden = true;
        copyArea.replaceChildren();
        if (scope.value === 'organize') {
          const library = snapshot(),
            count = untaggedBookmarks(library).length;
          updatePrompts();
          filters.hidden = true;
          status.textContent = !library.owner
            ? 'No connected account for local bookmarks.'
            : !count
              ? 'No untagged bookmarks stored for this account.'
              : !library.paths.length
                ? 'Create a post topic in Organize before classifying bookmarks.'
                : count +
                  ' untagged bookmark' +
                  (count === 1 ? '' : 's') +
                  ' stored locally. Review each suggestion before applying it.';
        } else {
          filters.hidden = false;
          updatePrompts();
          status.textContent =
            scope.value === 'current' && !initial.visible?.length
              ? 'This view is empty. Choose another search source.'
              : 'Using locally stored posts. No X refresh is needed.';
        }
      }
      scope.addEventListener('change', scopeChanged);
      const run = button(
        'Run agent',
        async () => {
          if (active) return;
          const option = choices.find((o) => runtimeModelId(o.target) === models.value);
          const target = option?.target;
          if (!goal.value.trim() || !target) {
            status.textContent = 'Choose a model and enter a goal.';
            return;
          }
          if (scope.value === 'current' && !initial.visible?.length) {
            scopeChanged();
            return;
          }
          const organizing = scope.value === 'organize';
          const library = {
            ...snapshot(),
            scope: organizing ? 'bookmarks' : scope.value,
            organize: organizing,
            filters: organizing
              ? {}
              : {
                  topic: topic.value,
                  category: category.value,
                  match: match.value,
                  source: scope.value === 'saved' ? 'saved' : 'all',
                },
          };
          if (scope.value === 'current') {
            library.visible = initial.visible;
            library.view = initial.view;
          }
          if (organizing && (!untaggedBookmarks(library).length || !library.paths.length)) {
            scopeChanged();
            return;
          }
          if (library.scope === 'bookmarks' && !library.owner) {
            status.textContent = 'Connect your X account to identify your local bookmarks.';
            return;
          }
          try {
            checkRunLimit(limit.value);
          } catch (error) {
            status.textContent = error.message;
            return;
          }
          const locked = [
            limit,
            run,
            scope,
            picker,
            resetPrompt,
            goal,
            models,
            organize,
            topic,
            category,
            match,
          ];
          locked.forEach((n) => (n.disabled = true));
          download.hidden = true;
          copyArea.replaceChildren();
          cancel.hidden = false;
          history.open = false;
          history.hidden = true;
          output.replaceChildren();
          trace.replaceChildren();
          stats.replaceChildren();
          latest = null;
          progress.textContent = 'Connecting to ' + target.model;
          active = new AbortController();
          const signal = AbortSignal.any([active.signal, AbortSignal.timeout(180000)]);
          const log = [];
          const evidence = {
            id: crypto.randomUUID(),
            startedAt: now(),
            status: 'running',
            version: extensionApi().runtime?.getManifest?.().version,
            provider: target.provider,
            model: target.model,
            goal: goal.value,
            scope: scope.value,
            sourceLabel: sources.find((s) => s[0] === scope.value)[1],
            filters: library.filters,
            schema: schemaFor(library),
            log,
            actions: [],
          };
          download.onclick = () => exportRun(evidence);
          const record = async (action) => {
            evidence.actions.push({ ...action, at: now() });
            try {
              await saveEvidence(storage, evidence);
              if (history.open) await showHistory();
            } catch {
              status.textContent =
                'Decision applied, but the local log could not be updated. Export the log to keep a copy.';
            }
          };
          status.textContent = 'Connecting…';
          try {
            const pattern = permissionFor(target, extensionApi());
            if (pattern && !(await extensionApi().permissions.request({ origins: [pattern] })))
              throw Error('Allow access to the model provider to run the agent.');
            const fresh = await load();
            if (fresh.config.enabled === false) throw Error('AI is disabled.');
            const key = verifyRuntimeModel(option, fresh.config, fresh.keys);
            const answer = await runCurator({
              library,
              goal: goal.value,
              signal,
              log,
              model: (args) => streamModel({ ...args, target, key, schemaName: 'curator' }),
              update: async (entry) => {
                status.textContent = 'Model turn ' + entry.step + ' of 10 · ' + target.model;
                if (entry.result || entry.modelError) {
                  if (follow.checked && latest) latest.open = false;
                  latest = traceRow(entry);
                  latest.open = Boolean(follow.checked);
                  trace.append(latest);
                  progress.textContent = entry.modelError
                    ? 'Model request failed'
                    : entry.result.error
                      ? 'Action rejected · ' + entry.result.error
                      : 'Turn ' + entry.step + ' complete';

                  stats.replaceChildren(scorecard(evidence));
                } else
                  progress.textContent =
                    'Turn ' +
                    entry.step +
                    ' of 10 · Waiting for ' +
                    target.model +
                    ' · ' +
                    (entry.step - 1) +
                    ' prior turns included';
                if (follow.checked) {
                  (latest ?? progress).scrollIntoView?.({ block: 'nearest' });
                }
                await saveEvidence(storage, evidence);
              },
            });
            evidence.status = 'Completed';
            evidence.answer = answer;
            review(output, answer, library, snapshot, record);
            status.textContent =
              'Review the results. Expand any step to see the model and tool logs.';
          } catch (error) {
            evidence.status = signal.aborted ? 'Stopped' : 'Failed';
            evidence.error = signal.aborted ? 'Stopped · No changes made.' : error.message;
            status.textContent = evidence.error;
          } finally {
            progress.textContent = evidence.status + ' · ' + log.length + ' model requests';
            evidence.endedAt = now();
            try {
              await saveEvidence(storage, evidence);
            } catch {
              status.textContent += ' Could not save history. Export the log now.';
            }
            stats.replaceChildren(scorecard(evidence));
            active = null;
            history.hidden = false;
            cancel.hidden = true;
            download.hidden = !log.length;
            if (log.length) copyArea.append(copyControls(evidence));
            locked.forEach((n) => (n.disabled = false));
          }
        },
        true,
      );
      controls.append(run, cancel, download, field('Follow live steps', follow));
      const grid = el('div', '', 'agent-grid');
      grid.append(field('Search in', scope), field('AI model', models));
      const activity = el('section', '', 'agent-activity');
      activity.append(el('h3', 'Agent activity'), progress, stats, trace);
      const resultArea = el('div', '', 'agent-results');
      resultArea.append(output, activity);
      scopeChanged();
      body.replaceChildren(
        history,
        grid,
        moreModels(models, choices),
        filters,
        organize,
        promptControls,
        el(
          'small',
          'Edit any prompt or choose Write my own. Drafts stay here until you close this window. Only Run agent sends your request.',
        ),
        field('What would you like to find?', goal),
        field('Required spending cap in USD', limit),
        el('small', 'No verified billing cap is available. Entering any limit blocks the run before sending data. Blank allows uncapped spending. Token costs shown after a run are estimates.'),
        el(
          'small',
          'Run sends matching content and prior turns to the selected model. Up to 10 calls may incur charges. Full logs stay in this browser. Review private content before sharing.',
        ),
        controls,
        copyArea,
        status,
        resultArea,
      );
    } catch (error) {
      status.textContent = error.message;
      if (setup)
        body.replaceChildren(
          status,
          button(
            'Set up AI provider',
            async () => {
              try {
                await setup();
                if (dialog.open) await prepare();
              } catch (failure) {
                status.textContent = failure.message;
              }
            },
            true,
          ),
          history,
        );
    }
  }
  await prepare();
}
