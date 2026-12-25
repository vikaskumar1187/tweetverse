import { maxAgentOutput } from './agent-budget.mjs';
import {requireCredential} from './ai-credentials.mjs';
import {providerError} from './ai-errors.mjs';
import {targetOrigin} from './ai-config.mjs';

export function requestFor(target, key, prompt, schema, schemaName) {
  const origin = targetOrigin(target);
  const messages = [{role:'user',content:target.provider==='openrouter' && schemaName==='curator'?
    prompt+'\nReturn only JSON matching this schema: '+JSON.stringify(schema):prompt}];
  if(target.provider==='custom')return {
    url:origin+'/chat/completions',headers:key?{Authorization:'Bearer '+key}:{},
    body:{model:target.model,stream:true,messages:[{role:'user',content:prompt+'\nReturn only JSON matching this schema: '+JSON.stringify(schema)}]}
  };
  if (target.provider === 'ollama') return {
    url: origin + '/api/chat', headers: {}, ndjson: true,
    body: {model: target.model, messages, stream: true, format: schema}
  };
  if (target.provider === 'gemini') return {
    url: origin + '/v1beta/models/' + encodeURIComponent(target.model) + ':streamGenerateContent?alt=sse',
    headers: {'x-goog-api-key': key},
    body: {contents: [{role: 'user', parts: [{text: prompt}]}],
      generationConfig: {responseMimeType: 'application/json', responseJsonSchema: schema}}
  };
  const luna = target.provider === 'openai' && /^gpt-6-luna(?:$|-)/.test(target.model);
  const limitOutput = target.provider === 'openai' && (schemaName === 'curator' || luna);
  return {
    url: origin + (target.provider === 'openrouter' ? '/api/v1' : '/v1') + '/chat/completions',
    headers: {Authorization: 'Bearer ' + key},
    body: {
      model: target.model, messages, stream: true,
      ...(limitOutput ? {max_completion_tokens: maxAgentOutput} : {}),
      ...(luna ? {reasoning_effort: 'none'} : {}),
      stream_options: {include_usage: true},
      response_format: target.provider === 'openrouter' ? {type: 'json_object'} :
        {type: 'json_schema', json_schema: {name: schemaName, strict: true, schema}}}
  };
}

export async function* streamEvents(body, ndjson) {
  if (!body) throw new Error('The provider returned no stream.');
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let event = [];
  function consume(line) {
    if (ndjson) return line.trim() ? line : undefined;
    if (line.startsWith('data:')) event.push(line.slice(5).replace(/^ /u, ''));
    if (line === '' && event.length) {
      const payload = event.join('\n');
      event = [];
      return payload;
    }
  }
  try {
    while (true) {
      const {value, done} = await reader.read();
      pending += decoder.decode(value, {stream: !done});
      const lines = pending.split(/\r?\n/u);
      pending = lines.pop();
      if (done && pending) lines.push(pending);
      if (done) lines.push('');
      for (const line of lines) {
        const payload = consume(line);
        if (payload === '[DONE]') return;
        if (payload !== undefined) {
          let frame;
          try { frame=JSON.parse(payload); } catch { throw Error('The provider returned an invalid streaming frame.'); }
          yield frame;
        }
      }
      if (pending.length > 1_000_000 || event.join('').length > 1_000_000) throw new Error('Provider stream frame is too large.');
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function streamModel({target, key, prompt, schema, schemaName, signal, onText, onUsage, fetcher = fetch}) {
  key = requireCredential(target,key);
  const environment = target.credentialSource === 'environment';
  const request = environment ? {url: 'http://127.0.0.1:43127/ai/stream',
    headers: {'X-Tweetverse': 'ai-bridge', Authorization: 'Bearer ' + key},
    body: {provider: target.provider, model: target.model, prompt, schema, schemaName}} :
    requestFor(target, key, prompt, schema, schemaName);
  const {url, headers, body, ndjson} = request;
  const requestSignal = AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]);
  const response = await fetcher(url, {
    method: 'POST', headers: {'Content-Type': 'application/json', ...headers},
    body: JSON.stringify(body), signal: requestSignal, redirect: 'error', credentials: 'omit'
  });
  if (!response.ok) throw await providerError(response,target,'stream');
  let raw = '';
  for await (const frame of streamEvents(response.body, ndjson)) {
    if (frame.error) throw new Error('The provider reported an error during streaming.');
    if (frame.choices?.[0]?.delta?.refusal) throw new Error('The selected model refused the request.');
    const gemini = frame.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
    const delta = frame.message?.content ?? frame.choices?.[0]?.delta?.content ?? gemini;
    const usage = frame.usage ?? frame.usageMetadata ?? (frame.done ? {
      prompt_tokens: frame.prompt_eval_count, completion_tokens: frame.eval_count
    } : undefined);
    if (usage) onUsage?.(usage);
    if (typeof delta !== 'string' || !delta) continue;
    raw += delta;
    if (raw.length > 40_000) throw new Error('The model response exceeded the analysis limit.');
    onText?.(delta);
  }
  return raw;
}
