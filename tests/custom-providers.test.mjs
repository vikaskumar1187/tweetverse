import test from 'node:test';
import assert from 'node:assert/strict';
import {customBase,permissionFor,validateTarget} from '../ai-config.mjs';
import {applyImport} from '../ai-import.mjs';
import {listModels} from '../ai-models.mjs';
import {requestFor} from '../ai-stream.mjs';
import {exportWithCredentials,parseBackup,portableKey,scopeFor} from '../ai-backup.mjs';
import {runtimeModels,verifyRuntimeModel} from '../ai-runtime-models.mjs';

const target=validateTarget({id:'local',displayName:'A',model:'a',provider:'custom',providerName:'Desk',baseUrl:'http://127.0.0.1:1234/v1/'});
const remote={...target,id:'remote',baseUrl:'https://example.org/api/v1'};
test('custom model discovery and chat use the configured API base and only its credentials',async()=>{
  assert.equal(customBase('https://example.org'),'https://example.org/v1');
  for(const value of ['http://example.org','https://user:pass@example.org','https://example.org/v1/models','https://example.org/v1?key=secret'])
    assert.throws(()=>customBase(value));
  for(const [source,key] of [[remote,'own-key'],[target,'']]){
    const models=await listModels(source,key,async(url,options)=>{
      assert.equal(url,source.baseUrl+'/models');
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,key?'Bearer own-key':undefined);
      return Response.json({data:[{id:'org/a'},{id:'b'}]});
    });
    assert.equal(models.length,2);
    const chat=requestFor(source,key,'sample',{},'chat');
    assert.equal(chat.url,source.baseUrl+'/chat/completions');
    assert.equal(chat.headers.Authorization,key?'Bearer own-key':undefined);
  }
  await assert.rejects(listModels(remote,''),/API key/);
  assert.equal(permissionFor(remote,{}),null);
  assert.equal(permissionFor(remote,{runtime:{getManifest:()=>({optional_host_permissions:['https://example.org/*']})}}),'https://example.org/*');
});

test('separate custom servers survive backup and catalogue switching without reusing credentials across endpoints',async()=>{
  const storage={get:async()=>({[portableKey]:{[scopeFor(target)]:{models:[{id:'b'}]},[scopeFor(remote)]:{models:[{id:'c'}]}}})};
  const config={targets:[target,remote],defaultId:'local'};
  const backup=await exportWithCredentials(storage,config,{remote:'only-remote'});
  const restored=parseBackup(JSON.stringify(backup));
  const current={targets:[]},keys={};
  applyImport(current,keys,restored.config,false);
  assert.equal(current.targets[0].providerName,'Desk');
  const choices=await runtimeModels(storage,current,keys);
  assert.equal(verifyRuntimeModel(choices.find(o=>o.target.model==='b'),current,keys),'');
  assert.equal(verifyRuntimeModel(choices.find(o=>o.target.model==='c'),current,keys),'only-remote');
  applyImport(current,keys,{targets:[{...remote,baseUrl:'https://other.example/v1'}],keys:{}},false);
  assert.equal(keys.remote,undefined);
});
