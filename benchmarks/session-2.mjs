import {analyzeTweet} from '../ai-analysis.mjs';
import {summarizeUsage} from '../ai-usage.mjs';
import {createRunTrace,validationCounts} from '../ai-run-trace.mjs';

import {paths, cases} from '../benchmark-fixtures.mjs';

const available = {
  openai: {target: {provider: 'openai', model: process.env.OPENAI_MODEL ?? 'gpt-6-luna'}, key: process.env.OPENAI_API_KEY},
  gemini: {target: {provider: 'gemini', model: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash'}, key: process.env.GEMINI_API_KEY},
  ollama: {target: {provider: 'ollama', model: process.env.OLLAMA_MODEL ?? 'qwen2.5:3b'}}
};
const selection = (process.env.BENCHMARK_PROVIDERS ?? 'gemini,ollama').split(',');
if (selection.length !== 2 || selection.some(provider => !available[provider])) {
  throw new Error('Choose two provider entries: openai, gemini, ollama; openai,openai is supported.');
}
const targets = selection.map(provider => structuredClone(available[provider]));
if(selection[0]===selection[1]){
  if(selection[0]!=='openai')throw Error('Choose two distinct providers or two OpenAI models.');
  targets[1].target.model=process.env.OPENAI_MODEL_2??'gpt-5.4-nano';
  if(targets[0].target.model===targets[1].target.model)throw Error('Choose distinct OpenAI model IDs.');
}
for (const config of targets) {
  if (config.target.provider !== 'ollama' && !config.key) throw new Error('Configure the selected provider API key privately.');
}
const geminiRate = process.env.GEMINI_USD_PER_MILLION_INPUT;
const outputRate = process.env.GEMINI_USD_PER_MILLION_OUTPUT;

const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return Math.round((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2);
};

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
      resolution?.topicId ?? resolution?.decision;
    const measurement=trace.finish();
    runs.push({fixture, actual, matchesExpectedTopic: actual === fixture.expected && !result?.resolutionError,
      firstOutputMs:measurement.firstMs,totalMs:measurement.totalMs,calls:measurement.attempts,usage:measurement.usage,
      outcome:result,analysis: result?.analysis, error: error ?? result?.resolutionError});
  }

  const calls = runs.flatMap(run => run.calls);
  const counts=validationCounts(runs);
  const knownCost = config.target.provider === 'openai' ? summarizeUsage(config.target, calls.map(call => call.usage)).cost : config.target.provider === 'ollama' ? 0 :
    geminiRate !== undefined && outputRate !== undefined && calls.length && calls.every(call =>
      Number.isFinite(call.usage?.promptTokenCount) && Number.isFinite(call.usage?.totalTokenCount))
      ? calls.reduce((sum, {usage}) => sum + (usage.promptTokenCount * Number(geminiRate)
        + (usage.totalTokenCount - usage.promptTokenCount) * Number(outputRate)) / 1_000_000, 0) : null;
  console.log(JSON.stringify({provider: config.target.provider, model: config.target.model, paths, runs,
    topicMatches: runs.filter(run => run.matchesExpectedTopic).length + '/' + cases.length,
    firstValid: counts.firstValid + '/' + counts.stages, finalValid: counts.finalValid + '/' + counts.stages, attempts:counts.attempts,
    medianFirstOutputMs: median(runs.map(run => run.firstOutputMs)),
    medianTotalMs: median(runs.map(run => run.totalMs)), apiCostUsd: knownCost}));
}
