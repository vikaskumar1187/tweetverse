import { pathToFileURL } from 'node:url';
import { analyzeTweet } from '../../ai-analysis.mjs';
import { streamModel } from '../../ai-stream.mjs';

// One synthetic analysis request, with no network retry and a bounded output.
export async function smokeProvider({provider, model, key, fetcher = fetch}) {
  if (['openai', 'gemini'].includes(provider) === false || Boolean(model) === false) throw new Error('Select OpenAI or Gemini and a model.');
  let attempts = 0;
  const sender = async options => {
    if (attempts >= 1) throw new Error('Smoke request limit reached.');
    attempts++;
    return streamModel({...options, fetcher: (url, init) => {
      const body = JSON.parse(init.body);
      if (provider === 'gemini') body.generationConfig.maxOutputTokens = 1000;
      else body.max_completion_tokens = 1000;
      return fetcher(url, {...init, body: JSON.stringify(body)});
    }});
  };
  const result = await analyzeTweet({
    target: {provider, model}, key, sender, signal: new AbortController().signal,
    onEvent: () => {}, tweet: 'Go channels coordinate concurrent goroutines.', paths: []
  });
  if (!result.analysis) throw new Error('Analysis was not validated.');
  return {attempts};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [provider, model] = process.argv.slice(2);
  const variable = provider === 'openai' ? 'OPENAI_API_KEY' : provider === 'gemini' ? 'GEMINI_API_KEY' : '';
  if (!variable || !model) {
    console.error('Usage: node benchmarks/session-2/smoke.mjs <openai|gemini> <model>');
    process.exitCode = 2;
  } else if (!process.env[variable]) {
    console.error(`${variable} is not set in this shell.`);
    process.exitCode = 2;
  } else {
    console.log(`Testing ${provider}/${model}: at most one synthetic request, capped at 1000 output tokens. Provider charges may apply.`);
    try {
      await smokeProvider({provider, model, key: process.env[variable]});
      console.log('Analysis response validated.');
    } catch {
      console.error('Analysis did not validate. No retry was sent; check model access and provider status.');
      process.exitCode = 1;
    }
  }
}
