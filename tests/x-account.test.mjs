import assert from 'node:assert/strict';
import test from 'node:test';
import {collectTimelineResult, readBookmarks, readFollowingAccounts} from '../x-reader.mjs';
import {bookmarkMembership, withinView} from '../feed.mjs';
import {inspectXAction, updateXAccount} from '../x-account.mjs';

test('collector progresses past 45 batches and reports requested coverage',async()=>{
  let n=1;
  const post=()=>({id:String(n++),handle:'author',text:'post'});
  const result=await collectTimelineResult([post()],async()=>[post()],{limit:60});
  assert.equal(result.posts.length,60);
  assert.equal(result.coverage.reason,'requested-limit');
});
test('collector retains partial results on account change',async()=>{
  const result=await collectTimelineResult([{id:'1',handle:'author'}],async()=>({reason:'account-changed'}),{limit:50});
  assert.equal(result.coverage.retrieved,1);
  assert.equal(result.coverage.reason,'account-changed');
});
test('signed-in collection requests correct paths and owner',async()=>{
  const calls=[];
  const reader=async(url,timeout,options)=>{
    calls.push({url,options});
    return {owner:'reader',posts:[{id:'1',handle:'author'}]};
  };
  await readBookmarks(20,undefined,reader);
  await readFollowingAccounts(30,undefined,reader);
  assert.equal(calls[0].url,'https://x.com/i/bookmarks');
  assert.equal(calls[0].options.requireOwner,true);
  assert.equal(calls[2].url,'https://x.com/reader/following');
  assert.equal(calls[2].options.owner,'reader');
});
test('bookmark removal preserves other account membership and topics',()=>{
  const item={id:'1',topics:['Go'],bookmarked:true,bookmarkOwners:['one','two']};
  const result=bookmarkMembership(item,'one',false);
  assert.deepEqual(result.topics,['Go']);
  assert.equal(withinView(result,'bookmarks','one'),false);
  assert.equal(withinView(result,'bookmarks','two'),true);
});
test('account action refuses mismatched identity before any click',()=>{
  globalThis.location={pathname:'/author'};
  globalThis.document={querySelector:()=>({pathname:'/other'})};
  try{
    assert.equal(inspectXAction({kind:'following',handle:'author',owner:'reader',desired:false,phase:'click'}).state,'wrong-account');
  }finally{delete globalThis.location;delete globalThis.document;}
});
test('account action verifies requested state after reload and closes worker',async()=>{
  const phases=[],removed=[];
  let reloaded=false;
  const api={tabs:{query:async()=>[{id:1}],create:async()=>({id:2}),get:async()=>({active:false}),reload:async()=>{reloaded=true;},remove:async id=>removed.push(id)},scripting:{executeScript:async({args})=>{
    const phase=args[0].phase;
    phases.push(phase);
    return [{result:{state:phase==='inspect'?'ready':phase==='click'?'clicked':'done'}}];
  }}};
  assert.deepEqual(await updateXAccount({kind:'bookmark',handle:'author',id:'1',owner:'reader',desired:false},api),{changed:true,verified:true});
  assert.equal(reloaded,true);
  assert.deepEqual(phases,['inspect','click','verify','verify']);
  assert.deepEqual(removed,[2]);
});

test('incremental collection waits for two newly encountered known batches',async()=>{
  const knownIds=['1','2','3'];
  const batches=[[{id:'3'}],[{id:'4'}],[{id:'2'}],[{id:'1'}]];
  const result=await collectTimelineResult([{id:'9'}],async()=>batches.shift(),{limit:50,knownIds,stopAtKnown:true});
  assert.equal(result.coverage.reason,'already-collected');
  assert.deepEqual(result.posts.map(post=>post.id),['9','3','4','2','1']);
});
test('X Home reads the personalized timeline with signed-in owner and background options',async()=>{
  const {readXHome}=await import('../x-reader.mjs');
  const result=await readXHome(50,undefined,async(url,timeout,options)=>{
    assert.equal(url,'https://x.com/home');
    assert.equal(options.requireOwner,true);
    assert.equal(options.backgroundOnly,true);
    return {owner:'reader',posts:[{id:'1'}]};
  },{backgroundOnly:true});
  assert.equal(result.owner,'reader');
});
test('personalized cached feed is scoped to the account and preserves topics',async()=>{
  const {importPost}=await import('../feed.mjs');
  const item=importPost(undefined,{id:'1',handle:'author',url:'https://x.com/author/status/1',text:'post'},{kind:'home',owner:'reader',topics:['Go']});
  assert.equal(withinView(item,'xhome','reader'),true);
  assert.equal(withinView(item,'xhome','other'),false);
  assert.equal(withinView({...item,disposition:'liked'},'xhome','reader'),true);
  assert.equal(withinView({...item,disposition:'skipped'},'xhome','reader'),false);
  assert.deepEqual(item.topics,['Go']);
});

test('full-post retrieval requests the exact post and rejects unrelated replies',async()=>{
  const {readFullPost}=await import('../x-reader.mjs');
  const url='https://x.com/author/status/123';
  const root={id:'123',text:'Full content'};
  const result=await readFullPost(url,async(actual,timeout,collection,id)=>{
    assert.equal(actual,url);
    assert.equal(id,'123');
    assert.equal(collection,undefined);
    return {posts:[{id:'456'},root]};
  });
  assert.equal(result.root,root);
  await assert.rejects(readFullPost(url,async()=>({posts:[{id:'456'}]})),/original post/);
});
test('expansion clicks only the exact post control on its detail page',async()=>{
  const {expandRenderedPost}=await import('../x-reader.mjs');
  const path='/author/status/123';
  let clicks=0;
  const target={getAttribute:()=>path,querySelectorAll:()=>[button]};
  const button={closest:()=>target,getAttribute:()=>null,click:()=>clicks++};
  const other={getAttribute:()=>'/other/status/456',querySelectorAll:()=>[]};
  globalThis.location={pathname:path};
  globalThis.document={querySelectorAll:()=>[target,other]};
  try{
    assert.equal(expandRenderedPost(path),true);
    assert.equal(clicks,1);
    assert.equal(expandRenderedPost('/author/status/999'),false);
    assert.equal(clicks,1);
  }finally{delete globalThis.location;delete globalThis.document;}
});
