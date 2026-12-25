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
