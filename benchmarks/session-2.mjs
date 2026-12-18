import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {analyzeTweet} from '../ai-analysis.mjs';
import {summarizeUsage} from '../ai-usage.mjs';
import {createRunTrace,validationCounts} from '../ai-run-trace.mjs';

import {paths, cases} from '../benchmark-fixtures.mjs';

const defaults = {
  openai: ['gpt-6-luna', 'gpt-6.3-astra'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  openrouter: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash'],
  ollama: ['qwen2.5:3b', 'llama3.2:3b']
};
const selection = (process.env.BENCHMARK_PROVIDERS ?? 'openai,openai').split(',').map(value=>value.trim());
if (selection.length !== 2 || selection.some(provider => !Object.hasOwn(defaults,provider))) {
  throw new Error('Choose exactly two providers: openai, gemini, openrouter, ollama. Repeating a provider is supported.');
}
const targets = selection.map((provider,index) => {
  const prefix=provider.toUpperCase();
  const repeated=index===1 && provider===selection[0];
  const model=process.env['BENCHMARK_MODEL_'+(index+1)] ??
    process.env[prefix+(repeated?'_MODEL_2':'_MODEL')] ?? defaults[provider][repeated?1:0];
  return {target:{provider,model,...(provider==='ollama' && process.env.OLLAMA_BASE_URL?{baseUrl:process.env.OLLAMA_BASE_URL}:{})},
    key:process.env[prefix+'_API_KEY']};
});
if(targets[0].target.provider===targets[1].target.provider && targets[0].target.model===targets[1].target.model)
  throw Error('Choose two distinct model IDs.');
for (const config of targets) {
  if (config.target.provider !== 'ollama' && !config.key) throw new Error('Configure '+config.target.provider.toUpperCase()+'_API_KEY privately.');
}
const geminiRate = process.env.GEMINI_USD_PER_MILLION_INPUT;
const outputRate = process.env.GEMINI_USD_PER_MILLION_OUTPUT;

const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return Math.round((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2);
};

const comparisonId=randomUUID();
const startedAt=new Date().toISOString();
const comparisons=[];
const rows=[];
for (const config of targets) {
  const runs = [];
  for (const fixture of cases) {
    const trace=createRunTrace(config.target);
    let result;
    let error;
    try {
      result = await analyzeTweet({...config, tweet: fixture.tweet, paths, onEvent(event) {
        trace.event(event);
      }});
    } catch (failure) { error = failure.message; }
    const resolution = result?.resolution;
    const actual = resolution?.decision === 'create' ? [resolution.parentId, resolution.name.toLowerCase()].filter(Boolean).join(' → ') :
      resolution?.topicId || resolution?.decision;
    const measurement=trace.finish();
    runs.push({fixture, actual, matchesExpectedTopic: actual === fixture.expected && !result?.resolutionError,
      firstMs:measurement.firstMs,totalMs:measurement.totalMs,calls:measurement.attempts,usage:measurement.usage,
      outcome:result,analysis: result?.analysis, error: error ?? result?.resolutionError});
  }

  const calls = runs.flatMap(run => run.calls);
  const counts=validationCounts(runs);
  const usage=summarizeUsage(config.target,calls.map(call=>call.usage));
  const knownCost = config.target.provider === 'gemini' && geminiRate !== undefined && outputRate !== undefined && calls.length && calls.every(call =>
      Number.isFinite(call.usage?.promptTokenCount) && Number.isFinite(call.usage?.totalTokenCount)) && Number.isFinite(Number(geminiRate)) && Number(geminiRate)>=0 && Number.isFinite(Number(outputRate)) && Number(outputRate)>=0
      ? calls.reduce((sum, {usage}) => sum + (usage.promptTokenCount * Number(geminiRate)
        + (usage.totalTokenCount - usage.promptTokenCount) * Number(outputRate)) / 1_000_000, 0) : usage.cost;
  const summary={provider: config.target.provider, model: config.target.model, paths, runs,
    topicMatches: runs.filter(run => run.matchesExpectedTopic).length + '/' + cases.length,
    firstValid: counts.firstValid + '/' + counts.stages, finalValid: counts.finalValid + '/' + counts.stages, attempts:counts.attempts,
    medianFirstOutputMs: median(runs.map(run => run.firstMs)),
    medianTotalMs: median(runs.map(run => run.totalMs)), apiCostUsd: knownCost};
  console.log(JSON.stringify(summary));
  comparisons.push({comparisonId,startedAt,target:config.target,mode:'analysis',cases:runs,plannedCases:cases.length,paths,usage:{...usage,cost:knownCost}});
  rows.push([config.target.provider+' / '+config.target.model,summary.topicMatches,summary.firstValid,summary.finalValid,summary.medianFirstOutputMs??'—',summary.medianTotalMs??'—',knownCost===null?'Unavailable':'$'+knownCost.toFixed(7)]);
}

const output=resolve(process.env.BENCHMARK_OUTPUT_DIR ?? join('benchmark-runs',startedAt.replace(/[:.]/g,'-')+'-'+comparisonId.slice(0,8)));
await mkdir(output,{recursive:true});
const columns=['Model','Expected topic matches','First valid JSON','Final valid JSON','Median first output (ms)','Median total (ms)','Estimated cost (USD)'];
const table=[columns,columns.map(()=> '---'),...rows].map(row=>'| '+row.join(' | ')+' |').join('\n');
await writeFile(join(output,'session-2-evidence.json'),JSON.stringify({version:1,fixtures:cases,topicPaths:paths,comparisons},null,2)+'\n',{flag:'wx'});
await writeFile(join(output,'session-2-results.md'),'# Session 2 — Reproduction run\n\n'+table+'\n\nExpected topic matches are automatically scored against the fixture rubric. Review summaries and practical relevance in the evidence before assigning full task success. Costs are usage-based estimates.\n',{flag:'wx'});
console.error('Saved benchmark artifacts in '+output);
