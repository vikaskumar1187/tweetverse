import {timingSafeEqual} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {environmentNames, validSecret} from '../ai-import.mjs';
import {validateTarget} from '../ai-config.mjs';
import {requestFor} from '../ai-stream.mjs';
import {listModels} from '../ai-models.mjs';

export function createAiBridge(env = process.env, fetcher = fetch) {
  return async (request, response, send) => {
    const token = env.TWEETVERSE_AI_BRIDGE_TOKEN;
    const auth = request.headers.authorization ?? '';
    const expected = 'Bearer ' + token;
    if (!validSecret(token) || token.length < 32 || Buffer.byteLength(auth) !== Buffer.byteLength(expected) ||
        !timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) return send(403, {error: 'Configure the local AI bridge token.'});
    if (request.method !== 'POST' || request.headers['x-tweetverse'] !== 'ai-bridge') return send(405, {error: 'Unsupported AI bridge method.'});
    if (new URL(request.url,'http://127.0.0.1:43127').pathname === '/ai/status') {
      const available = Object.fromEntries(Object.entries(environmentNames)
        .map(([provider, variable]) => [provider, validSecret(env[variable])]));
      return send(200, {available});
    }
    const controller = new AbortController();
    response.on('close', () => controller.abort());
    try {
      let bytes = 0;
      const chunks = [];
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 256 * 1024) return send(413, {error: 'AI request too large.'});
        chunks.push(chunk);
      }
      let input;
      try{input=JSON.parse(Buffer.concat(chunks).toString());}catch{return send(400,{error:'Invalid AI request JSON.'});}
      if(!input||typeof input!=='object'||Array.isArray(input))return send(400,{error:'Invalid AI request object.'});
      if (new URL(request.url,'http://127.0.0.1:43127').pathname === '/ai/models') {
        if (!Object.hasOwn(environmentNames, input.provider)) return send(400,{error:'Unsupported provider.'});
        const key=env[environmentNames[input.provider]];
        if (!validSecret(key)) return send(401,{error:'Configure the provider environment variable.'});
        try { return send(200,{models:await listModels({provider:input.provider},key,fetcher)}); }
        catch(error) { return send([400,401,403,404,429].includes(error.status)?error.status:502,{error:'Provider model discovery failed.'}); }
      }
      if (!Object.hasOwn(environmentNames, input.provider) || typeof input.prompt !== 'string' ||
        input.prompt.length > 100_000 || !['analysis','chat','topic','topic_resolution','connection_test','curator'].includes(input.schemaName) ||
        !input.schema || typeof input.schema !== 'object'||Array.isArray(input.schema)) return send(400, {error: 'Invalid AI request.'});
      let target;
      try{target=validateTarget({provider:input.provider,displayName:'Environment model',model:input.model});}
      catch{return send(400,{error:'Invalid AI model configuration.'});}
      const key = env[environmentNames[target.provider]];
      if (!validSecret(key)) return send(401, {error: 'Set the provider environment variable before starting the companion.'});
      const upstream = requestFor(target, key, input.prompt, input.schema, input.schemaName);
      const result = await fetcher(upstream.url, {method: 'POST', headers: {'Content-Type':'application/json', ...upstream.headers},
        body: JSON.stringify(upstream.body), redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)])});
      if (!result.ok || !result.body) {
        await result.body?.cancel();
        return send(result.ok?502:result.status||502, {error: 'Upstream provider request failed.'});
      }
      response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      response.writeHead(200);
      await pipeline(Readable.fromWeb(result.body), response);
    } catch {
      if (!response.headersSent) send(502, {error: 'AI bridge request failed.'});
      else response.destroy();
    }
  };
}
