import test from 'node:test';
import assert from 'node:assert/strict';
import {checkEnvironment} from '../ai-environment.mjs';
import {createAiBridge} from '../companion/ai-bridge.mjs';
import {exportWithCredentials,exportBackup,parseBackup,exportEncryptedBackup,decryptBackup} from '../ai-backup.mjs';

const token='test-only-local-pairing-credential-12345';
const env={TWEETVERSE_AI_BRIDGE_TOKEN:token,OPENAI_API_KEY:'test-provider-secret',OTHER_SECRET:'test-hidden'};
test('status checks authenticate and never call upstream or send back credentials',async()=>{
  const bridge=createAiBridge(env,()=>assert.fail('No upstream calls'));
  const fetcher=async(url,request)=>{
    assert.equal(request.credentials,'omit');
    const headers=Object.fromEntries(new Headers(request.headers));
    return bridge({method:request.method,url,headers},{},(status,data)=>Response.json(data,{status}));
  };
  const result=await checkEnvironment(token,{contains:async()=>true},false,fetcher);
  assert.deepEqual(result,{openai:true,gemini:false,openrouter:false});
  await assert.rejects(checkEnvironment('bad',{request:async()=>true},true,fetcher),/Pairing failed/);
  await assert.rejects(checkEnvironment(token,{contains:async()=>false},false,fetcher),/allow access/);
  await assert.rejects(checkEnvironment('',{},false,fetcher),/Pair this browser/);
});

test('backup choices round-trip with explicit browser secrets only and no environment values',async()=>{
  const storage={get:async()=>({})};
  const config={targets:[
    {id:'direct',provider:'gemini',model:'a',displayName:'Direct'},
    {id:'env',provider:'openai',model:'b',displayName:'Environment',credentialSource:'environment'}
  ],defaultId:'env',enabled:true,autoTag:false};
  const keys={direct:'test-local-secret',env:env.OPENAI_API_KEY,'bridge-token':token};
  const plain=JSON.stringify(await exportBackup(storage,config,keys));
  for(const key of Object.values(keys))assert.ok(!plain.includes(key));
  const sensitive=JSON.stringify(await exportWithCredentials(storage,config,keys));
  assert.ok(!sensitive.includes(env.OPENAI_API_KEY));
  const password='only-for-testing';
  const encrypted=await exportEncryptedBackup(storage,config,keys,password);
  for(const key of Object.values(keys))assert.ok(!JSON.stringify(encrypted).includes(key));
  for(const restored of [parseBackup(sensitive),await decryptBackup(encrypted,password)]){
    assert.equal(restored.bridgeToken,token);
    assert.equal(restored.config.keys.direct,keys.direct);
    assert.equal(restored.config.keys.env,undefined);
    assert.equal(restored.config.targets[1].credentialSource,'environment');
    assert.equal(restored.config.defaultId,'env');
    assert.equal(restored.config.autoTag,false);
  }
});

test('only approved configured environment keys survive a fresh direct restore in both formats',async()=>{
  const {portableProviders}=await import('../ai-environment.mjs');
  const {applyImport}=await import('../ai-import.mjs');
  const {credentialFor}=await import('../ai-credentials.mjs');
  let allow=false;
  const bridge=createAiBridge(env,()=>assert.fail('no upstream'),async(origin,names)=>{
    assert.deepEqual(names,['OPENAI_API_KEY']);
    return allow;
  });
  const fetcher=async(url,options)=>{
    const request={url,method:'POST',headers:{...Object.fromEntries(new Headers(options.headers)),origin:'chrome-extension://test'},
      async *[Symbol.asyncIterator](){yield Buffer.from(options.body);}};
    return bridge(request,{on(){}},(status,data)=>Response.json(data,{status}));
  };
  const state={config:{defaultId:'cloud',targets:[
    {id:'cloud',provider:'openai',displayName:'My OpenAI',model:'gpt-4.1-mini',credentialSource:'environment'},
    {id:'other',provider:'gemini',displayName:'Gemini',model:'gemini-2.5-flash'}
  ]},keys:{'bridge-token':token,other:'sample-direct-key'}};
  await assert.rejects(portableProviders(state,{},fetcher),/cancelled/);
  allow=true;
  const {config,keys}=await portableProviders(state,{},fetcher);
  assert.equal(state.keys.cloud,undefined);
  assert.equal(state.config.targets[0].credentialSource,'environment');
  const storage={get:async()=>({})}, password='test portable password';
  const plain=await exportWithCredentials(storage,config,keys);
  assert.ok(!JSON.stringify(plain).includes(env.OTHER_SECRET));
  const encrypted=await exportEncryptedBackup(storage,config,keys,password);
  assert.ok(!JSON.stringify(encrypted).includes(env.OPENAI_API_KEY));
  for(const backup of [parseBackup(JSON.stringify(plain)),await decryptBackup(encrypted,password)]){
    const restored={targets:[]},credentials={};
    applyImport(restored,credentials,backup.config,true);
    assert.equal(restored.defaultId,'cloud');
    assert.equal(restored.targets[0].credentialSource,undefined);
    assert.equal(credentialFor(restored.targets[0],credentials),env.OPENAI_API_KEY);
    assert.equal(credentialFor(restored.targets[1],credentials),state.keys.other);
  }
});
