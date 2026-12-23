import { pathToFileURL } from 'node:url';
import { listModels } from '../../ai-models.mjs';
import { smokeProvider } from './smoke.mjs';

export async function discoverAndSmoke(key, fetcher = fetch) {
    const models = await listModels({ provider: 'openai' }, key, fetcher);
    const cheapest = models.find(model => Number.isFinite(model.inputRate) && Number.isFinite(model.outputRate));
    if (cheapest?.id !== 'gpt-6-luna') throw new Error('Verified economical model unavailable.');
    await smokeProvider({ provider: 'openai', model: cheapest.id, key, fetcher });
    return { model: cheapest.id, inputRate: cheapest.inputRate, outputRate: cheapest.outputRate, count: models.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (!process.env.OPENAI_API_KEY) {
        console.error('OPENAI_API_KEY is not set.');
        process.exitCode = 2;
    } else {
        console.log('Discovering models, then at most one synthetic analysis on gpt-6-luna (1000 output tokens). Charges may apply.');
        try {
            const result = await discoverAndSmoke(process.env.OPENAI_API_KEY);
            console.log(`Validated ${result.model}; ${result.count} compatible models; snapshot rates $${result.inputRate}/$${result.outputRate} per 1M input/output tokens.`);
        } catch {
            console.error('Discovery or analysis failed; no retry. Check provider status and model access.');
            process.exitCode = 1;
        }
    }
}