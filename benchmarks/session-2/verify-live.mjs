import {listModels} from '../../ai-models.mjs';
import {analyzeTweet,testConnection} from '../../ai-analysis.mjs';
const key=process.env.OPENAI_API_KEY;
if(!key) throw Error('Set OPENAI_API_KEY in this terminal.');
const models=await listModels({provider:'openai'},key);
console.log('Available compatible OpenAI models:', models.map(model=>model.id).join(', '));
const model=process.env.OPENAI_MODEL ?? (models.find(item=>item.id==='gpt-6-luna')?.id ?? models[0]?.id);
if(!model) throw Error('No compatible model available.');
const target={provider:'openai',model};
await testConnection({target,key});
console.log('Direct OpenAI streamed JSON connection test passed.');
for(const mode of ['analysis','chat','topic']){
  let chunks=0;
  const started=performance.now();
  const outcome=await analyzeTweet({target,key,mode,tweet:'Go channels coordinate goroutines. A receiver can range over a channel until its sender closes it.',
    question:'Why is the sender responsible for closing the channel?',paths:['go','go → concurrency','go → concurrency → channels'],
    onEvent(event){if(event.type==='text')chunks++;if(event.type==='invalid')console.log(mode,'validation error:',event.error);}});
  if(outcome.resolutionError)throw Error(outcome.resolutionError);
  console.log(mode,'passed:',chunks,'stream chunks,',Math.round(performance.now()-started),'ms,',outcome.resolution.decision);
}
