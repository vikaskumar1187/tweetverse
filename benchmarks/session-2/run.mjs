import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {stopBenchmarkAfter} from '../../ai-errors.mjs';
import {analyzeTweet} from '../../ai-analysis.mjs';
import {summarizeUsage} from '../../ai-usage.mjs';
import {createRunTrace,validationCounts} from '../../ai-run-trace.mjs';

import {paths, cases} from './fixtures.mjs';

import {resolveConfig} from './config.mjs';
async function main(){
  const config=await resolveConfig();
  if(!config)return;
  const {targets,mode,outputDirectory}=config;
  const question='Explain the key technical concept and one practical application.';
  const geminiRate = process.env.GEMINI_USD_PER_MILLION_INPUT;
  const outputRate = process.env.GEMINI_USD_PER_MILLION_OUTPUT;

  const median = values => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return null;
    return Math.round((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2);
  };

  const comparisonId=randomUUID();
  const startedAt=new Date().toISOString();
  const output=resolve(outputDirectory ?? join('benchmark-runs','session-2',startedAt.replace(/[:.]/g,'-')+'-'+comparisonId.slice(0,8)));
  await mkdir(dirname(output),{recursive:true});
  try{await mkdir(output);}catch(error){if(error.code==='EEXIST')throw Error('Output directory already exists. Choose a new directory with --output.');throw error;}
  const comparisons=[];
  const rows=[];
  for (const config of targets) {
    console.error('Benchmarking '+config.target.provider+' / '+config.target.model);
    const runs = [];
    let unavailable;
    for (const fixture of cases) {
      console.error('  '+fixture.id);
      const trace=createRunTrace(config.target);
      let result;
      let error;
      try {
        if(unavailable)throw Error('Skipped remaining tasks after provider failure: '+unavailable);
        result = await analyzeTweet({...config, tweet: fixture.tweet, paths, mode, question, onEvent(event) {
          trace.event(event);
        }});
      } catch (failure) { error = failure.message;if(stopBenchmarkAfter(failure))unavailable=error; }
      const resolution = result?.resolution;
      const actual = resolution?.decision === 'create' ? [resolution.parentId, resolution.name.toLowerCase()].filter(Boolean).join(' → ') :
        resolution?.topicId || resolution?.decision;
      const measurement=trace.finish();
      runs.push({fixture, actual, matchesExpectedTopic: actual === fixture.expected && !result?.resolutionError,
        firstMs:measurement.firstMs,totalMs:measurement.attempts.length?measurement.totalMs:null,calls:measurement.attempts,usage:measurement.usage,
        outcome:result,analysis: result?.analysis, error: error ?? result?.resolutionError});
    }

    const calls = runs.flatMap(run => run.calls);
    const counts=validationCounts(runs);
    const usage=summarizeUsage(config.target,calls.map(call=>call.usage));
    const knownCost = config.target.provider === 'gemini' && geminiRate !== undefined && outputRate !== undefined && calls.length && usage.complete && calls.every(call =>
        Number.isFinite(call.usage?.promptTokenCount) && Number.isFinite(call.usage?.totalTokenCount) && (call.usage.cachedContentTokenCount??0)===0) && Number.isFinite(Number(geminiRate)) && Number(geminiRate)>=0 && Number.isFinite(Number(outputRate)) && Number(outputRate)>=0
        ? calls.reduce((sum, {usage}) => sum + (usage.promptTokenCount * Number(geminiRate)
          + (usage.totalTokenCount - usage.promptTokenCount) * Number(outputRate)) / 1_000_000, 0) : usage.cost;
    const summary={provider: config.target.provider, model: config.target.model, paths, runs,
      topicMatches: runs.filter(run => run.matchesExpectedTopic).length + '/' + cases.length,
      firstValid: counts.firstValid + '/' + counts.stages, finalValid: counts.finalValid + '/' + counts.stages, attempts:counts.attempts,
      medianFirstOutputMs: median(runs.map(run => run.firstMs)),
      medianTotalMs: median(runs.map(run => run.totalMs)), apiCostUsd: knownCost};
    console.log(JSON.stringify(summary));
    comparisons.push({comparisonId,startedAt,target:{provider:config.target.provider,model:config.target.model},mode,question:mode==='chat'?question:undefined,cases:runs,plannedCases:cases.length,paths,usage:{...usage,cost:knownCost}});
    rows.push([config.target.provider+' / '+config.target.model,summary.topicMatches,summary.firstValid,summary.finalValid,summary.medianFirstOutputMs??'—',summary.medianTotalMs??'—',knownCost===null?'Unavailable':'$'+knownCost.toFixed(7)]);
  }

  const columns=['Model','Expected topic matches','First valid JSON','Final valid JSON','Median first output (ms)','Median total (ms)','Estimated cost (USD)'];
  const table=[columns,columns.map(()=> '---'),...rows].map(row=>'| '+row.join(' | ')+' |').join('\n');
  await writeFile(join(output,'session-2-evidence.json'),JSON.stringify({version:1,fixtures:cases,topicPaths:paths,comparisons},null,2)+'\n',{flag:'wx'});
  await writeFile(join(output,'session-2-results.md'),'# Session 2 — Reproduction run\n\n'+table+'\n\nExpected topic matches are automatically scored against the fixture rubric. Review summaries and practical relevance in the evidence before assigning full task success. Costs are usage-based estimates.\n',{flag:'wx'});
  console.error('Saved benchmark artifacts in '+output);
  if(comparisons.some(run=>run.cases.some(item=>item.error))){
    console.error('Some requests failed. Review the saved evidence for details.');
    process.exitCode=1;
  }
}
try{await main();}catch(error){console.error('Benchmark failed: '+error.message);process.exitCode=1;}
