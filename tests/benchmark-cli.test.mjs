import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolveConfig} from '../benchmarks/session-2/config.mjs';

const runner=fileURLToPath(new URL('../benchmarks/session-2/run.mjs',import.meta.url));
const mockSource=`
globalThis.fetch=async(url,options)=>{
  const request=JSON.parse(options.body);
  if(process.env.MOCK_FAIL==='1')return Response.json({error:{code:'invalid_api_key',message:'mock-secret-should-not-appear'}},{status:401});
  const isGemini=url.includes('generativelanguage');
  const isLocal=url.includes('/api/chat');
  const prompt=isGemini?request.contents[0].parts[0].text:request.messages[0].content;
  const schema=request.response_format?.json_schema?.schema??request.generationConfig?.responseJsonSchema??request.format??
    JSON.parse(prompt.split('using this schema: ')[1].split('\\n')[0]);
  const suggestion={kind:'existing',topicId:'go → concurrency',name:'',parentId:''};
  const value=schema.properties.summary
    ?{summary:'Summary',keyPoints:['Point'],practicalRelevance:'Relevant',topicSuggestions:[suggestion]}
    :schema.properties.answer?{answer:'Answer',topicSuggestions:[suggestion]}:{topicSuggestions:[suggestion]};
  const raw=JSON.stringify(value);
  if(isLocal)return new Response(JSON.stringify({message:{content:raw},done:false})+'\\n'+JSON.stringify({done:true,prompt_eval_count:10,eval_count:4})+'\\n');
  if(isGemini)return new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text:raw}]}}],usageMetadata:{promptTokenCount:10,totalTokenCount:14}})+'\\n\\n');
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:raw}}]})+'\\n\\ndata: '+JSON.stringify({choices:[],usage:{prompt_tokens:10,completion_tokens:4}})+'\\n\\ndata: [DONE]\\n\\n');
};
`;

test('CLI supports default and mixed-provider targets, separate keys and rejects malformed config',async t=>{
  const env={OPENAI_API_KEY:'test-key',GEMINI_API_KEY:'test-gemini'};
  const defaults=await resolveConfig([],env);
  assert.deepEqual(defaults.targets.map(item=>item.target.model),['gpt-6-luna','gpt-6.3-astra']);
  const mixed=await resolveConfig([],{...env,BENCHMARK_PROVIDERS:'gemini,ollama'});
  assert.equal(mixed.targets[0].key,'test-gemini');
  assert.equal(mixed.targets[1].target.baseUrl,'http://localhost:11434');
  const dir=await mkdtemp(join(tmpdir(),'tweetverse-config-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'config.json');
  const targets=[{provider:'openai',model:'gpt-6-luna',apiKeyEnv:'ACCOUNT_A'},{provider:'openai',model:'gpt-6.3-astra',apiKeyEnv:'ACCOUNT_B'}];
  await writeFile(file,JSON.stringify({targets}));
  const separate=await resolveConfig(['--config',file,'--mode','topic'],{ACCOUNT_A:'test-a',ACCOUNT_B:'test-b'});
  assert.deepEqual(separate.targets.map(item=>item.key),['test-a','test-b']);
  assert.equal(separate.mode,'topic');
  await assert.rejects(()=>resolveConfig(['--config',file],{ACCOUNT_A:'test-a'}),/ACCOUNT_B/);
  await writeFile(file,JSON.stringify({targets:[{...targets[0],model:42},targets[1]]}));
  await assert.rejects(()=>resolveConfig(['--config',file],env),/model ID string/);
  await assert.rejects(()=>resolveConfig([],{...env,BENCHMARK_MODEL_2:'gpt-6-luna'}),/distinct/);
});

test('CLI writes evidence for all modes and providers, protects output, and reports failures',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tweetverse-cli-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const mock=join(dir,'mock.mjs');
  await writeFile(mock,mockSource);
  const run=(name,providers,mode,extra={})=>spawnSync(process.execPath,['--import',mock,runner,'--mode',mode,'--output',join(dir,name)],{
    env:{OPENAI_API_KEY:'mock-openai',GEMINI_API_KEY:'mock-gemini',OPENROUTER_API_KEY:'mock-router',BENCHMARK_PROVIDERS:providers,...extra},
    encoding:'utf8',timeout:15000
  });
  for(const [name,providers,mode] of [['default','openai,openai','analysis'],['mixed','gemini,ollama','chat'],['router','openrouter,openai','topic']]){
    const result=run(name,providers,mode);
    assert.equal(result.status,0,result.stderr);
    const evidence=JSON.parse(await readFile(join(dir,name,'session-2-evidence.json'),'utf8'));
    assert.equal(evidence.comparisons.length,2);
    for(const item of evidence.comparisons){
      assert.equal(item.mode,mode);
      assert.equal(item.cases.length,6);
      assert.ok(item.cases.every(c=>c.calls.length===1&&c.calls[0].valid));
    }
    assert.match(await readFile(join(dir,name,'session-2-results.md'),'utf8'),/6\/6/);
    assert.ok(!JSON.stringify(evidence).includes('mock-openai'));
  }
  const collision=run('default','openai,openai','analysis');
  assert.equal(collision.status,1);
  assert.match(collision.stderr,/already exists/);
  assert.doesNotMatch(collision.stderr,/Benchmarking/);
  const failed=run('failed','openai,openai','analysis',{MOCK_FAIL:'1'});
  assert.equal(failed.status,1);
  assert.match(failed.stderr,/Some requests failed/);
  const evidence=await readFile(join(dir,'failed','session-2-evidence.json'),'utf8');
  assert.match(evidence,/HTTP 401/);
  assert.doesNotMatch(evidence,/mock-secret-should-not-appear/);
});
