import {timingSafeEqual} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {environmentNames, validSecret} from '../ai-import.mjs';
import {validateTarget} from '../ai-config.mjs';
import {requestFor} from '../ai-stream.mjs';
import {listModels} from '../ai-models.mjs';

let confirming=false;
async function confirmExport(origin,names,signal){
  if(confirming||!process.stdin.isTTY||!process.stdout.isTTY)return false;
  confirming=true;
  try{
    const {createInterface}=await import('node:readline/promises');
    const terminal=createInterface({input:process.stdin,output:process.stdout});
    try{
      const answer=await terminal.question(
        'Allow '+origin+' to copy '+names.join(', ')+' into a private provider backup? Only if you requested this, type EXPORT: ',
        {signal:AbortSignal.any([signal,AbortSignal.timeout(60000)])});
      return answer==='EXPORT';
    }catch{return false;}finally{terminal.close();}
  }finally{confirming=false;}
}

export function createAiBridge(env = process.env, fetcher = fetch, approve=confirmExport) {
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
      if(new URL(request.url,'http://127.0.0.1:43127').pathname==='/ai/backup-keys'){
        const {origin}=request.headers;
        if(!/^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(origin))return send(403,{error:'Extension required.'});
        const list=input.providers;
        if(!Array.isArray(list)||!list.length||list.length>3||!list.every(p=>typeof p==='string'&&Object.hasOwn(environmentNames,p)))
          return send(400,{error:'Unsupported backup provider.'});
        const names=list.map(p=>environmentNames[p]);
        if(names.some(name=>!validSecret(env[name])))return send(409,{error:'Missing provider key.'});
        if(!await approve(origin,names,controller.signal))return send(412,{error:'Export not approved.'});
        return send(200,{keys:Object.fromEntries(list.map(p=>[p,env[environmentNames[p]]]))});
      }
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
