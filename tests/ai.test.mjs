import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzeTweet, equivalentTopics} from '../ai-analysis.mjs';
import {validateTarget} from '../ai-config.mjs';
import {streamModel} from '../ai-stream.mjs';

const paths = ['go', 'go → concurrency', 'javascript', 'javascript → concurrency'];
const existing = {kind: 'existing', topicId: 'go → concurrency', name: '', parentId: ''};
const proposal = {kind: 'new', topicId: '', name: 'Goroutines', parentId: 'go'};
const output = suggestion => JSON.stringify({summary: 'Go concurrency uses goroutines.',
  keyPoints: ['Goroutines execute concurrently.'], practicalRelevance: 'Concurrent tasks.', topicSuggestions: [suggestion]});

function response(chunks) {
  const encoded = new TextEncoder().encode(chunks);
  return new Response(new ReadableStream({
    start(controller) {
      for (let index = 0; index < encoded.length; index += 3) controller.enqueue(encoded.slice(index, index + 3));
      controller.close();
    }
  }));
}

test('all four provider adapters stream split frames and preserve Unicode', async () => {
  const target = {
    openai: 'gpt-4o-mini', gemini: 'gemini-2.5-flash', openrouter: 'openai/gpt-4o-mini', ollama: 'qwen2.5:3b'
  };
  for (const [provider, model] of Object.entries(target)) {
    const deltas = [];
    const data = ['{"text":"', 'go → concurrency"}'].map(text => provider === 'gemini'
      ? {candidates: [{content: {parts: [{text}]}}]}
      : provider === 'ollama' ? {message: {content: text}} : {choices: [{delta: {content: text}}]});
    const frames = data.map(frame => provider === 'ollama' ? JSON.stringify(frame) + '\n' : 'data: ' + JSON.stringify(frame) + '\r\n\r\n').join('');
    const raw = await streamModel({
      target: {provider, model}, key: 'example', prompt: 'test JSON', schema: {type: 'object'}, schemaName: 'analysis',
      onText: delta => deltas.push(delta),
      fetcher: async (url, options) => {
        assert.equal(JSON.parse(options.body).model ?? model, model);
        assert.equal(options.redirect, 'error');
        assert.ok(!url.includes('example'));
        return response(frames);
      }
    });
    assert.deepEqual(deltas, ['{"text":"', 'go → concurrency"}']);
    assert.deepEqual(JSON.parse(raw), {text: 'go → concurrency'});
  }
});

test('validation retries once on the same target with the specific error', async () => {
  const prompts = [];
  const target = {provider: 'ollama'};
  const result = await analyzeTweet({target, tweet: 'Go goroutines', paths, sender: async args => {
    assert.equal(args.target, target);
    prompts.push(args.prompt);
    return prompts.length === 1 ? output({...existing, topicId: 'unknown'}) : output(existing);
  }});
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /Validation error: Reuse needs a listed topicId/);
  assert.equal(result.resolution.topicId, existing.topicId);
});

test('invalid topic comparison retries once and preserves the valid summary', async () => {
  let count = 0;
  const result = await analyzeTweet({tweet: 'Go goroutines', paths, sender: async ({schemaName}) => {
    count++;
    return schemaName === 'analysis' ? output(proposal) : 'broken';
  }});
  assert.equal(count, 3);
  assert.equal(result.resolution.decision, 'review');
  assert.equal(result.analysis.summary, 'Go concurrency uses goroutines.');
});

test('aliases reuse the equivalent full path without another request', async () => {
  assert.deepEqual(equivalentTopics(paths, 'golang → concurrency'), ['go → concurrency']);
  let count = 0;
  const result = await analyzeTweet({tweet: 'Go goroutines', paths, sender: async () => {
    count++;
    return output({...proposal, name: 'Concurrency'});
  }});
  assert.equal(count, 1);
  assert.equal(result.resolution.topicId, 'go → concurrency');
});

test('local targets require a loopback origin and never include a credential', () => {
  const values = {id: 'local', provider: 'ollama', displayName: 'Local', model: 'qwen2.5:3b', key: 'secret'};
  assert.throws(() => validateTarget({...values, baseUrl: 'http://localhost.example.com:11434'}), /loopback/);
  assert.deepEqual(validateTarget({...values, baseUrl: 'http://localhost:11434/'}),
    {id: 'local', provider: 'ollama', displayName: 'Local', model: 'qwen2.5:3b', baseUrl: 'http://localhost:11434'});
});

test('chat consumes saved analysis and selected context in one request for an existing topic', async () => {
  let calls = 0;
  const result = await analyzeTweet({mode: 'chat', tweet: 'Go goroutines', paths,
    question: 'How do I wait?', analysisContext: {summary: 'Concurrent work'},
    history: [{question: 'What is Go?', answer: 'A language'}], related: ['Use a WaitGroup'],
    sender: async ({prompt, schemaName}) => {
      calls++;
      assert.equal(schemaName, 'chat');
      assert.match(prompt, /Concurrent work/);
      assert.match(prompt, /Use a WaitGroup/);
      return JSON.stringify({answer: 'Use a WaitGroup.', topicSuggestions: [existing]});
    }});
  assert.equal(calls, 1);
  assert.equal(result.analysis.answer, 'Use a WaitGroup.');
});

test('standalone classification uses a smaller response schema', async () => {
  const result = await analyzeTweet({mode: 'topic', tweet: 'Go goroutines', paths,
    sender: async ({schema}) => {
      assert.deepEqual(schema.required, ['topicSuggestions']);
      return JSON.stringify({topicSuggestions: [existing]});
    }});
  assert.equal(result.resolution.topicId, existing.topicId);
});

test('usage sums retry tokens and discounts reported cached input tokens', async () => {
  const {summarizeUsage} = await import('../ai-usage.mjs');
  const target = {provider: 'openai', model: 'gpt-6-luna'};
  const result = summarizeUsage(target, [{prompt_tokens: 1000, completion_tokens: 200,
    prompt_tokens_details: {cached_tokens: 500}}, {prompt_tokens: 200, completion_tokens: 100}]);
  assert.equal(result.input, 1200);
  assert.equal(result.output, 300);
  assert.ok(Math.abs(result.cost - 0.000225) < 1e-10);
  assert.equal(summarizeUsage(target, [null]).cost, null);
});

test('imports private dotenv keys without evaluating shell syntax or importing unrelated variables', async () => {
  const {parseImport} = await import('../ai-import.mjs');
  const result = parseImport('OPENAI_API_KEY="private-example"\nOTHER_SECRET=ignored\nGEMINI_API_KEY=gemini-example', '.env');
  assert.equal(result.targets.length, 2);
  assert.equal(Object.values(result.keys).includes('private-example'), true);
  assert.equal(JSON.stringify(result.targets).includes('private-example'), false);
  assert.equal(Object.values(result.keys).includes('ignored'), false);
  assert.throws(() => parseImport('OPENAI_API_KEY=example with spaces', '.env'), /Invalid credential/);
});

test('JSON references only approved provider environment keys and never stores the actual key in target config', async () => {
  const {parseImport, applyImport} = await import('../ai-import.mjs');
  const raw = {id: 'example', provider: 'openai', model: 'gpt-6-luna', apiKeyEnv: 'OPENAI_API_KEY'};
  const imported = parseImport(JSON.stringify({targets: [raw], default: 'example'}), 'models.json');
  const config = {targets: [], defaultId: ''}, keys = {};
  applyImport(config, keys, imported, false);
  assert.equal(config.targets[0].credentialSource, 'environment');
  assert.equal(config.defaultId, 'example');
  assert.deepEqual(keys, {});
  assert.throws(() => parseImport(JSON.stringify({...raw, apiKeyEnv: 'HOME'}), 'models.json'), /supported environment/);
  assert.throws(() => parseImport(JSON.stringify({...raw, id: '__proto__'}), 'models.json'), /invalid model ID/);
});

test('bridge rejects unauthorized calls and forwards only approved provider credential to fixed endpoint', async () => {
  const {createAiBridge} = await import('../companion/ai-bridge.mjs');
  const {Readable} = await import('node:stream');
  const token = 'a'.repeat(40);
  let forwarded = 0;
  const bridge = createAiBridge({TWEETVERSE_AI_BRIDGE_TOKEN: token, OPENAI_API_KEY: 'private-provider-key'}, async (url, options) => {
    forwarded++;
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer private-provider-key');
    return new Response('', {status: 429});
  });
  async function run(auth, input) {
    const request = Readable.from([Buffer.from(JSON.stringify(input))]);
    request.headers = {authorization: auth, 'x-tweetverse': 'ai-bridge'};
    request.method = 'POST';
    const response = new (await import('node:events')).EventEmitter();
    let result;
    await bridge(request, response, (status, body) => {result = {status, body};});
    return result;
  }
  const payload = {provider:'openai', model:'gpt-6-luna', prompt:'test', schemaName:'analysis', schema:{type:'object'}};
  assert.equal((await run('Bearer wrong', payload)).status, 403);
  assert.equal((await run('Bearer ' + token, {...payload, provider:'arbitrary'})).status, 400);
  assert.equal((await run('Bearer ' + token, payload)).status, 429);
  assert.equal(forwarded, 1);
});

test('benchmark table distinguishes ungraded work and counts a validation retry once', async () => {
  const {benchmarkSummary} = await import('../benchmark-ui.mjs');
  const {cases} = await import('../benchmark-fixtures.mjs');
  const run = {target:{provider:'ollama',model:'local'}, cases:[{fixture:cases[0],grade:null,firstMs:50,totalMs:100,
    calls:[{attempt:1,valid:false,usage:{prompt_tokens:20,completion_tokens:5}},
      {attempt:2,valid:true,usage:{prompt_tokens:25,completion_tokens:10}}]}]};
  assert.deepEqual(benchmarkSummary(run), ['ollama / local','Review 0/6','0/1','1/1',50,100,'$0.000000']);
});

test('model discovery uses fixed provider endpoints and prioritizes economical known models', async () => {
  const {listModels} = await import('../ai-models.mjs');
  const models=await listModels({provider:'openai'},'dummy',async (url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/models');
    assert.equal(options.headers.Authorization,'Bearer dummy');
    return Response.json({data:[{id:'gpt-6.1-terra'},{id:'gpt-6-luna'},{id:'gpt-image-2'},{id:'text-embedding-3-small'}]});
  });
  assert.deepEqual(models.map(item=>item.id),['gpt-6-luna','gpt-6.1-terra']);
});

test('environment model discovery sends pairing token only to the loopback companion', async () => {
  const {listModels}=await import('../ai-models.mjs');
  const models=await listModels({provider:'openai',credentialSource:'environment'},'pairing-token',async(url,options)=>{
    assert.equal(url,'http://127.0.0.1:43127/ai/models');
    assert.equal(options.headers.Authorization,'Bearer pairing-token');
    assert.deepEqual(JSON.parse(options.body),{provider:'openai'});
    return Response.json({models:[{id:'gpt-6-luna',name:'GPT-6 Luna'}]});
  });
  assert.equal(models[0].id,'gpt-6-luna');
});

test('catalogue orders costs and capability in both directions, unknowns last', async () => {
  const {modelMetadata,sortModels} = await import('../ai-model-rates.mjs');
  const entries=['gpt-6.2-sol','unknown','gpt-6-luna'].map(id=>modelMetadata('openai',{id}));
  assert.deepEqual(sortModels(entries,'cost-asc').map(x=>x.id),['gpt-6-luna','gpt-6.2-sol','unknown']);
  assert.deepEqual(sortModels(entries,'cost-desc').map(x=>x.id),['gpt-6.2-sol','gpt-6-luna','unknown']);
  assert.deepEqual(sortModels(entries,'tier-desc').map(x=>x.id),['gpt-6.2-sol','gpt-6-luna','unknown']);
  assert.deepEqual(sortModels(entries,'tier-asc').map(x=>x.id),['gpt-6-luna','gpt-6.2-sol','unknown']);
});

test('OpenRouter token prices are normalized to USD per million and zero stays free', async () => {
  const {normalizeModels} = await import('../ai-models.mjs');
  const data=[{id:'a/free',supported_parameters:['response_format'],pricing:{prompt:'0',completion:'0'}},
    {id:'b/paid',supported_parameters:['structured_outputs'],pricing:{prompt:'0.000001',completion:'0.000002'}},
    {id:'c/unknown',supported_parameters:['response_format'],pricing:{prompt:null}}];
  const result=normalizeModels('openrouter',{data});
  assert.deepEqual(result.map(item=>item.inputRate),[0,1,null]);
  assert.deepEqual(result.map(item=>item.outputRate),[0,2,null]);
});

test('task quality and latency sorting uses measured benchmark evidence', async () => {
  const {sortModels}=await import('../ai-model-rates.mjs');
  const models=[{id:'a'},{id:'b'},{id:'c'}];
  const runs=[{target:{model:'a'},cases:[{grade:false,totalMs:100}]},{target:{model:'b'},cases:[{grade:true,totalMs:500}]}];
  assert.deepEqual(sortModels(models,'success-desc',runs).map(x=>x.id),['b','a','c']);
  assert.deepEqual(sortModels(models,'latency-asc',runs).map(x=>x.id),['a','b','c']);
});

test('manual OpenAI credential stays on direct provider through discovery, connection test and all AI modes', async () => {
  const {credentialFor} = await import('../ai-credentials.mjs');
  const {listModels} = await import('../ai-models.mjs');
  const {testConnection} = await import('../ai-analysis.mjs');
  const target={id:'manual',provider:'openai',model:'gpt-6-luna'};
  const key=credentialFor(target,{manual:' "sk-private-test" ','bridge-token':'never-send-this'});
  let calls=0;
  const fetcher=async(url,options)=>{
    calls++;
    assert.ok(url.startsWith('https://api.openai.com/v1/'));
    assert.equal(options.headers.Authorization,'Bearer sk-private-test');
    assert.ok(!JSON.stringify(options).includes('never-send-this'));
    if(url.endsWith('/models'))return Response.json({data:[{id:'gpt-6-luna'}]});
    const body=JSON.parse(options.body);
    const mode=body.response_format.json_schema.name;
    const data=mode==='connection_test'?{status:'ok'}:mode==='analysis'?JSON.parse(output(existing)):
      mode==='chat'?{answer:'Use a WaitGroup.',topicSuggestions:[existing]}:{topicSuggestions:[existing]};
    const text=JSON.stringify(data);
    return response('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: [DONE]\n\n');
  };
  assert.equal((await listModels(target,key,fetcher))[0].id,target.model);
  const sender=args=>streamModel({...args,fetcher});
  assert.deepEqual(await testConnection({target,key,sender}),{status:'ok'});
  for(const mode of ['analysis','chat','topic']){
    const result=await analyzeTweet({target,key,mode,paths,tweet:'Go goroutines',question:'How do they work?',sender});
    assert.equal(result.resolution.topicId,existing.topicId);
  }
  assert.equal(calls,5);
});

test('401 identifies the direct provider and never echoes key material',async()=>{
  const target={id:'direct',provider:'openai',model:'gpt-6-luna'};
  await assert.rejects(()=>streamModel({target,key:'sk-private-test',prompt:'test',schema:{type:'object'},schemaName:'analysis',
    fetcher:async()=>Response.json({error:{code:'invalid_api_key',message:'Invalid key sk-private-test'}},{status:401})}),
    error=>error.status===401&&/OpenAI stream failed/.test(error.message)&&!/sk-private-test|companion/.test(error.message));
});

test('invalid placeholder is rejected before any network request',async()=>{
  await assert.rejects(()=>streamModel({target:{provider:'openai',model:'gpt-6-luna'},key:'YOUR_API_KEY',
    fetcher:async()=>{throw Error('Unexpected network request');}}),/Enter a valid provider API key/);
});

test('provider catalogues survive reopening, share same account across models, and refresh only explicitly', async t=>{
  const {loadCatalogue,readCatalogue}=await import('../ai-catalog-cache.mjs');
  const prior=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,fn)=>fn()}}});
  t.after(()=>prior?Object.defineProperty(globalThis,'navigator',prior):delete globalThis.navigator);
  const data={};
  const storage={get:async key=>structuredClone({[key]:data[key]}),set:async changes=>Object.assign(data,structuredClone(changes))};
  const target={provider:'openai',model:'gpt-6-luna'};
  let requests=0;
  const fetchModels=async()=>{requests++;return [{id:'gpt-6-luna',name:'Luna'}];};
  assert.equal((await loadCatalogue(storage,target,'private-key',{fetchModels})).cached,false);
  assert.equal((await loadCatalogue(storage,{...target,model:'gpt-5.4-nano'},'private-key',{fetchModels})).cached,true);
  assert.equal(requests,1);
  assert.equal(await readCatalogue(storage,target,'different-key'),null);
  assert.equal(await readCatalogue(storage,{...target,credentialSource:'environment'},'private-key'),null);
  assert.equal((await loadCatalogue(storage,target,'private-key',{fetchModels,refresh:true})).cached,false);
  assert.equal(requests,2);
  assert.ok(!JSON.stringify(data).includes('private-key'));
});

test('portable model backup excludes credentials and restores catalogue on a fresh installation', async t=>{
  const {exportBackup,parseBackup,portableKey,scopeFor}=await import('../ai-backup.mjs');
  const {loadCatalogue}=await import('../ai-catalog-cache.mjs');
  const prior=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,fn)=>fn()}}});
  t.after(()=>prior?Object.defineProperty(globalThis,'navigator',prior):delete globalThis.navigator);
  const data={};
  const storage={get:async key=>structuredClone({[key]:data[key]}),set:async changes=>Object.assign(data,structuredClone(changes))};
  const target={id:'one',provider:'openai',model:'gpt-6-luna',displayName:'Luna'};
  await loadCatalogue(storage,target,'sk-test-secret',{fetchModels:async()=>[{id:'gpt-6-luna',name:'Luna',inputRate:0.1,outputRate:0.5}]});
  const exported=await exportBackup(storage,{targets:[target],defaultId:'one',autoTag:false},{one:'sk-test-secret','bridge-token':'bridge-secret'});
  const text=JSON.stringify(exported);
  assert.ok(!text.includes('sk-test-secret')&&!text.includes('bridge-secret'));
  const restored=parseBackup(text);
  assert.equal(restored.config.defaultId,'one');
  assert.equal(restored.catalogues[scopeFor(target)].models[0].id,'gpt-6-luna');
  const blank={[portableKey]:restored.catalogues};
  const restoredStorage={get:async key=>({[key]:blank[key]})};
  const result=await loadCatalogue(restoredStorage,target,'new-key',{fetchModels:async()=>{throw Error('Unexpected provider request');}});
  assert.equal(result.imported,true);
  assert.equal(result.models.length,1);
});

test('encrypted backup restores keys and selected default, wrong password and tampering fail',async()=>{
  const {exportEncryptedBackup,decryptBackup}=await import('../ai-backup.mjs');
  const targets=[{id:'budget',provider:'openai',model:'gpt-6-luna',displayName:'Luna'},
    {id:'other',provider:'openai',model:'gpt-5.4-nano',displayName:'Nano'}];
  const storage={get:async()=>({})};
  const keys={budget:'sk-example-private',other:'sk-different-private','bridge-token':'a'.repeat(40)};
  const password='correct-horse-example';
  const envelope=await exportEncryptedBackup(storage,{targets,defaultId:'other',autoTag:true},keys,password);
  const serialized=JSON.stringify(envelope);
  assert.ok(!serialized.includes('sk-example-private')&&!serialized.includes(keys['bridge-token'])&&!serialized.includes(password));
  const restored=await decryptBackup(envelope,password);
  assert.equal(restored.config.defaultId,'other');
  assert.equal(restored.config.keys.budget,keys.budget);
  assert.equal(restored.config.keys.other,keys.other);
  assert.equal(restored.bridgeToken,keys['bridge-token']);
  await assert.rejects(()=>decryptBackup(envelope,'incorrect-password'),/Could not unlock/);
  const bytes=Uint8Array.from(atob(envelope.ciphertext),c=>c.charCodeAt(0));
  bytes[0]^=1;
  const tampered={...envelope,ciphertext:btoa(Array.from(bytes,c=>String.fromCharCode(c)).join(''))};
  await assert.rejects(()=>decryptBackup(tampered,password),/Could not unlock/);
});

test('each tweet workspace isolates saved analyses by model and retains run provenance',async()=>{
  const {openWorkspace,modelSession,recordRun}=await import('../ai-workspace-state.mjs');
  const a={id:'a',provider:'openai',model:'gpt-6-luna'},b={id:'b',provider:'openai',model:'gpt-5.4-nano'};
  const workspace=openWorkspace(null,'tweet');
  modelSession(workspace,a).analysis={summary:'Luna answer'};
  assert.equal(modelSession(workspace,b).analysis,undefined);
  recordRun(workspace,a,{mode:'analysis',totalMs:100,cost:0.001});
  recordRun(workspace,b,{mode:'analysis',totalMs:200,cost:0.002});
  const restored=openWorkspace(JSON.parse(JSON.stringify(workspace)),'tweet');
  assert.equal(modelSession(restored,a).analysis.summary,'Luna answer');
  assert.equal(restored.runs[0].target.model,b.model);
  assert.equal(openWorkspace(restored,'changed tweet').runs.length,0);
  assert.equal(openWorkspace({tweet:'tweet',analysis:{summary:'legacy'}},'tweet').legacy.analysis.summary,'legacy');
});

test('runtime model choices include cached models across configured providers without duplicating credentials', async () => {
  const {runtimeModels, runtimeModelId, verifyRuntimeModel} = await import('../ai-runtime-models.mjs');
  const {catalogueId} = await import('../ai-catalog-cache.mjs');
  const openai = {id:'openai',provider:'openai',model:'gpt-6-luna',displayName:'Default'};
  const gemini = {id:'gemini',provider:'gemini',model:'gemini-2.5-flash',displayName:'Flash'};
  const inactive = {id:'inactive',provider:'openrouter',model:'openrouter/free',displayName:'Inactive'};
  const config = {defaultId:openai.id,targets:[openai,gemini,inactive]};
  const keys = {openai:'example-openai',gemini:'example-gemini'};
  const catalogues = {
    [await catalogueId(openai,keys.openai)]:{models:[{id:openai.model},{id:'gpt-5.4-nano'}]},
    [await catalogueId(gemini,keys.gemini)]:{models:[{id:gemini.model},{id:'gemini-2.5-flash-lite'}]}
  };
  const storage = {get:async key => key==='ai:model-catalogues'?{[key]:catalogues}:{}};
  const options = await runtimeModels(storage,config,keys);
  assert.deepEqual(options.map(item=>item.target.model),[openai.model,gemini.model,'gpt-5.4-nano','gemini-2.5-flash-lite']);
  assert.equal(new Set(options.map(item=>runtimeModelId(item.target))).size,4);
  assert.equal(verifyRuntimeModel(options[2],config,keys),keys.openai);
  assert.equal(verifyRuntimeModel(options[3],config,keys),keys.gemini);
  assert.throws(()=>verifyRuntimeModel(options[2],{targets:[gemini]},keys),/configuration changed/);
  assert.throws(()=>verifyRuntimeModel(options[2],config,{}),/credential/);
  assert.deepEqual(config.targets,[openai,gemini,inactive]);
});

test('chat continues across runtime models while model analyses remain independent', async () => {
  const {openWorkspace,modelSession,conversationFor,startConversation}=await import('../ai-workspace-state.mjs');
  const a={id:'key',provider:'openai',model:'first'}, b={...a,model:'second'};
  const workspace=openWorkspace(null,'tweet');
  const analysis={summary:'First model insight'};
  modelSession(workspace,a).analysis=analysis;
  const conversation=conversationFor(workspace,a);
  conversation.history.push({question:'Explain',answer:'First answer',model:a.model});
  assert.equal(conversationFor(workspace,b),conversation);
  assert.equal(conversationFor(workspace,b).analysis,analysis);
  assert.equal(modelSession(workspace,b).analysis,undefined);
  modelSession(workspace,b).analysis={summary:'Independent analysis'};
  assert.equal(conversationFor(workspace,b).analysis,analysis);
  const restored=openWorkspace(JSON.parse(JSON.stringify(workspace)),'tweet');
  assert.equal(conversationFor(restored,b).history[0].model,a.model);
  assert.equal(startConversation(restored).analysis,undefined);
  assert.deepEqual(conversationFor(restored,b).history,[]);
  assert.equal(modelSession(restored,a).analysis.summary,'First model insight');
});

test('evidence preserves exact prompts, raw invalid replies, retry errors, timing and usage', async () => {
  const {requestValidated}=await import('../ai-analysis.mjs');
  const {createRunTrace,validationCounts}=await import('../ai-run-trace.mjs');
  let clock=0;
  const trace=createRunTrace({provider:'ollama',model:'local'},()=>clock);
  const schema={type:'object',properties:{answer:{type:'string'}}};
  let attempt=0;
  const prompts=[];
  const result=await requestValidated({stage:'chat',instructions:'Answer',input:{tweet:'sample',question:'why'},schema,verify:()=>{},
    onEvent:trace.event,send:async ({prompt,onText,onUsage})=>{
      prompts.push(prompt);
      clock+=5;
      const raw=++attempt===1?'broken':'{"answer":"valid"}';
      onText(raw);
      clock+=10;
      onUsage({prompt_tokens:12,completion_tokens:3});
      return raw;
    }});
  const evidence=trace.finish();
  assert.equal(result.answer,'valid');
  assert.equal(evidence.firstMs,5);
  assert.equal(evidence.totalMs,30);
  assert.equal(evidence.usage.input,24);
  assert.equal(evidence.attempts[0].raw,'broken');
  assert.equal(evidence.attempts[0].status,'invalid');
  assert.equal(evidence.attempts[1].prompt,prompts[1]);
  assert.match(evidence.attempts[1].prompt,/Validation error/);
  assert.equal(evidence.attempts[1].raw,'{"answer":"valid"}');
  assert.deepEqual(validationCounts([{calls:evidence.attempts}]),{stages:1,firstValid:0,finalValid:1,attempts:2,validAttempts:1});
});


test('malformed provider stream frames fail without echoing upstream content', async () => {
  const {streamEvents}=await import('../ai-stream.mjs');
  const frames=streamEvents(response('data: invalid-secret-text\n\n').body,false);
  await assert.rejects(()=>frames.next(),error=>error.message==='The provider returned an invalid streaming frame.');
});

test('topic equivalence distinguishes programming languages with meaningful punctuation',()=>{
  assert.deepEqual(equivalentTopics(['c','c++','c#','f#','.net','net'],'C++'),['c++']);
  assert.deepEqual(equivalentTopics(['c','c++','c#'],'C#'),['c#']);
  assert.deepEqual(equivalentTopics(['.net','net'],'.NET'),['.net']);
});

test('backup round-trips AI enabled and auto-tag preferences even with no configured models',async()=>{
  const {exportBackup,parseBackup}=await import('../ai-backup.mjs');
  const {applyImport}=await import('../ai-import.mjs');
  const storage={get:async()=>({})};
  const backup=await exportBackup(storage,{targets:[],defaultId:'',enabled:false,autoTag:false},{});
  const imported=parseBackup(JSON.stringify(backup)).config;
  const config={targets:[{id:'old'}],defaultId:'old',enabled:true,autoTag:true};
  const keys={old:'test-secret'};
  applyImport(config,keys,imported,true);
  assert.deepEqual(config.targets,[]);
  assert.deepEqual(keys,{});
  assert.equal(config.enabled,false);
  assert.equal(config.autoTag,false);
  assert.throws(()=>parseBackup(JSON.stringify({...backup,targets:{}})),/Unsupported backup format/);
});

test('usage handles invalid token counts and cached usage without fabricated cost',async()=>{
  const {summarizeUsage}=await import('../ai-usage.mjs');
  assert.equal(summarizeUsage({provider:'openai',model:'gpt-6-luna'},[{prompt_tokens:-1,completion_tokens:10}]).cost,null);
  assert.equal(summarizeUsage({provider:'openai',model:'gpt-6-luna'},[{prompt_tokens:10,completion_tokens:3,prompt_tokens_details:{cached_tokens:20}}]).cost,null);
  assert.equal(summarizeUsage({provider:'ollama',model:'local'},[null]).cost,0);
  assert.equal(summarizeUsage({provider:'gemini',model:'gemini-2.5-flash-lite'},[{promptTokenCount:1000,totalTokenCount:2000}]).cost,0.0005);
});

test('portable backup retains catalogue models from separate API accounts',async()=>{
  const {exportBackup,parseBackup,scopeFor}=await import('../ai-backup.mjs');
  const scope=scopeFor({provider:'openai'});
  const storage={get:async key=>key==='ai:model-catalogues'?{[key]:{
    first:{scope,savedAt:'2026-01-01T00:00:00Z',models:[{id:'gpt-first'}]},
    second:{scope,savedAt:'2026-01-02T00:00:00Z',models:[{id:'gpt-second'}]}
  }}:{}};
  const backup=await exportBackup(storage,{targets:[],defaultId:''},{});
  assert.deepEqual(parseBackup(JSON.stringify(backup)).catalogues[scope].models.map(item=>item.id).sort(),['gpt-first','gpt-second']);
});
test('topic matching sees all existing paths and can reuse a low-ranked one', async () => {
  const many = ['go', ...Array.from({length: 40}, (_, i) => `Topic ${i}`)];
  const seen = [];
  const result = await analyzeTweet({tweet: 'Go goroutines', paths: many, sender: async ({schemaName, prompt}) => {
    seen.push(schemaName);
    assert.ok(prompt.includes('Topic 39'));
    return schemaName === 'analysis' ? output(proposal) : JSON.stringify({decision: 'reuse', topicId: 'Topic 39', name: '', parentId: '', reason: 'Matches'});
    }});
    assert.deepEqual(seen, ['analysis', 'topic_resolution']);
    assert.equal(result.resolution.topicId, 'Topic 39');
    });
test('new topic resolution preserves the parent', async () => { const result = await analyzeTweet({tweet: 'Go goroutines', paths, sender: async ({schemaName}) => schemaName === 'analysis' ? output(proposal) : JSON.stringify({decision: 'create', topicId: '', name: 'Goroutines', parentId: 'go', reason: 'New'})}); assert.equal(result.resolution.decision, 'create'); assert.equal(result.resolution.parentId, 'go'); });
