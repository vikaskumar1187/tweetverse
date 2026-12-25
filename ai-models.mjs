import {requireCredential} from './ai-credentials.mjs';
import {providerError} from './ai-errors.mjs';
import {modelMetadata, sortModels} from './ai-model-rates.mjs';
import {providers, targetOrigin} from './ai-config.mjs';

export const modelPresets = {
  openai: [
    {id:'gpt-6-luna', name:'GPT-6 Luna · economical'},
    {id:'gpt-5.4-nano', name:'GPT-5.4 Nano · economical'},
    {id:'gpt-5.4-mini', name:'GPT-5.4 Mini'},
    {id:'gpt-6.1-terra', name:'GPT-6.1 Terra'}
  ],
  gemini: [
    {id:'gemini-2.5-flash', name:'Gemini 2.5 Flash'},
    {id:'gemini-2.5-flash-lite', name:'Gemini 2.5 Flash Lite'}
  ],
  openrouter: [
    {id:'openrouter/free', name:'OpenRouter free router'},
    {id:'google/gemini-2.5-flash-lite', name:'Gemini 2.5 Flash Lite'},
    {id:'openai/gpt-5.4-nano', name:'GPT-5.4 Nano'}
  ],
  custom: [],
  ollama: [
    {id:'qwen2.5:3b', name:'Qwen 2.5 3B'},
    {id:'llama3.2:3b', name:'Llama 3.2 3B'},
    {id:'gemma3:4b', name:'Gemma 3 4B'}
  ]
};

export function modelListRequest(target, key) {
  if (target.credentialSource === 'environment') return {
    url:'http://127.0.0.1:43127/ai/models', method:'POST',
    headers:{'X-Tweetverse':'ai-bridge', Authorization:'Bearer ' + key,'Content-Type':'application/json'},
    body:JSON.stringify({provider:target.provider})
  };
  const origin = targetOrigin(target);
  if(target.provider==='custom')return {url:origin+'/models',headers:key?{Authorization:'Bearer '+key}:{}};
  if (target.provider === 'ollama') return {url:origin+'/api/tags'};
  if (target.provider === 'gemini') return {url:origin+'/v1beta/models?pageSize=100',headers:{'x-goog-api-key':key}};
  return {url:origin+(target.provider === 'openrouter'?'/api/v1/models':'/v1/models'),
    headers:{Authorization:'Bearer '+key}};
}

export function normalizeModels(provider, payload) {
  const data = provider === 'gemini' ? payload.models : provider === 'ollama' ? payload.models : payload.data;
  if (!Array.isArray(data)) throw Error('The provider did not return a model list.');
  const selected = data.filter(item => {
    if (provider === 'gemini') return item.supportedGenerationMethods?.includes('generateContent') && /gemini/i.test(item.name) && !/image|audio|tts|live|embedding/i.test(item.name);
    if (provider === 'openai') return /^gpt-(?:[456](?:[-.]|$)|o)/i.test(item.id ?? '') && !/audio|realtime|image|transcribe|search|embedding|moderation|instruct|cyber/i.test(item.id);
    if (provider === 'openrouter') return item.supported_parameters?.some(value => ['response_format','structured_outputs'].includes(value)) && (!item.architecture?.output_modalities || item.architecture.output_modalities.includes('text'));
    return true;
  }).map(item => {
    const id = provider === 'gemini' ? item.name.replace(/^models\//,'') : provider === 'ollama' ? item.model ?? item.name : item.id;
    const parseRate=value=>value!==undefined&&value!==null&&value!==''&&Number.isFinite(Number(value))&&Number(value)>=0?Number(value)*1_000_000:null;
    return modelMetadata(provider,{id,name:provider==='gemini'?item.displayName??id:item.name??id,
      inputRate:provider==='openrouter'?parseRate(item.pricing?.prompt):null,
      outputRate:provider==='openrouter'?parseRate(item.pricing?.completion):null,
      sizeBytes:provider==='ollama'&&Number.isFinite(item.size)?item.size:null});

  }).filter(item => typeof item.id === 'string' && /^[\w][\w./:@-]{0,159}$/u.test(item.id));
  return sortModels([...new Map(selected.map(item=>[item.id,item])).values()]);
}

export async function listModels(target,key,fetcher=fetch) {
  if (!Object.hasOwn(providers,target.provider)) throw Error('Choose a provider.');
  key=requireCredential(target,key);
  const request=modelListRequest(target,key);
  const response=await fetcher(request.url,{method:request.method??'GET',headers:request.headers,body:request.body,
    signal:AbortSignal.timeout(15000),redirect:'error',credentials:'omit'});
  if(!response.ok) throw await providerError(response,target,'model discovery');
  const payload=await response.json();
  if(target.credentialSource==='environment') {
    if(!Array.isArray(payload.models))throw Error('The companion returned no model list.');
    return sortModels(payload.models.map(model=>modelMetadata(target.provider,model)));
  }
  if(target.provider==='gemini'){
    const seen=new Set();
    let next=payload.nextPageToken;
    while(next&&!seen.has(next)&&seen.size<50){
      seen.add(next);
      const url=new URL(request.url);
      url.searchParams.set('pageToken',next);
      const page=await fetcher(url.href,{headers:request.headers,signal:AbortSignal.timeout(15000),redirect:'error',credentials:'omit'});
      if(!page.ok)throw Error('Could not retrieve all Gemini models (HTTP '+page.status+').');
      const data=await page.json();
      if(!Array.isArray(data.models))throw Error('Invalid Gemini model page.');
      payload.models.push(...data.models);
      next=data.nextPageToken;
    }
  }
  return normalizeModels(target.provider,payload);
}
