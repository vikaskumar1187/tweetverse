// Standard USD per million tokens. Unknown models are deliberately unpriced.
import {publishedRate} from './ai-model-rates.mjs';

export function summarizeUsage(target, calls) {
  let input = 0;
  let output = 0;
  let cost = 0;
  let complete = calls.length > 0;
  let priced = true;
  for (const usage of calls) {
    const prompt = usage?.prompt_tokens ?? usage?.promptTokenCount;
    const completion = usage?.completion_tokens ?? (usage?.totalTokenCount - prompt);
    if (!Number.isFinite(prompt) || !Number.isFinite(completion)) {
      complete = false;
      continue;
    }
    input += prompt;
    output += completion;
    const rate = publishedRate(target.provider,target.model);
    if (target.provider === 'openai' && rate) {
      const cached = Math.min(prompt, usage.prompt_tokens_details?.cached_tokens ?? 0);
      cost += ((prompt - cached) * rate.input + cached * rate.cached + completion * rate.output) / 1_000_000;
    } else if (target.provider !== 'ollama' && Number.isFinite(usage.cost)) {
      cost += usage.cost;
    } else if (target.provider !== 'ollama') priced = false;
  }
  return {input, output, complete, cost: complete && priced ? cost : null};
}
