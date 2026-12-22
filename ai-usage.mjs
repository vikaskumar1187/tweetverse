// Standard USD per million tokens. Unknown models are deliberately unpriced.
import {publishedRate} from './ai-model-rates.mjs';

export function summarizeUsage(target, calls) {
  let input = 0;
  let output = 0;
  let cost = 0;
  let complete = calls.length > 0;
  let priced = true;
  const validCount=value=>Number.isSafeInteger(value)&&value>=0;
  const rate=publishedRate(target.provider,target.model);
  for (const usage of calls) {
    const prompt = usage?.prompt_tokens ?? usage?.promptTokenCount;
    const completion = usage?.completion_tokens ?? (usage?.totalTokenCount - prompt);
    if (!validCount(prompt) || !validCount(completion)) {
      complete = false;
      continue;
    }
    input += prompt;
    output += completion;
    if (target.provider === 'openai' && rate) {
      const cached=usage.prompt_tokens_details?.cached_tokens??0;
      if(!validCount(cached)||cached>prompt)priced=false;
      else cost+=((prompt-cached)*rate.input+cached*rate.cached+completion*rate.output)/1_000_000;
    } else if(target.provider==='gemini'&&rate&&(usage.cachedContentTokenCount??0)===0){
      cost+=(prompt*rate.input+completion*rate.output)/1_000_000;
    } else if (target.provider !== 'ollama' && Number.isFinite(usage.cost)&&usage.cost>=0) {
      cost += usage.cost;
    } else if (target.provider !== 'ollama') priced = false;
  }
  return {input, output, complete, cost: target.provider==='ollama'?0:complete&&priced&&Number.isFinite(cost)?cost:null};
}
