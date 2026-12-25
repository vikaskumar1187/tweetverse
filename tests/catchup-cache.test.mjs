import test from 'node:test';
import assert from 'node:assert/strict';
import {readStoredPost} from '../feed.mjs';
import {planCatchup, runCatchup} from '../catchup-agent.mjs';
import {cachedPosts} from '../catchup-cache.mjs';
import {openCatchup} from '../catchup-ui.mjs';

const end = Date.UTC(2026,1,10);
const people = ['fern','pine','reed'].map(handle => ({handle,topics:[handle === 'reed' ? 'Grass' : 'Trees → Labs']}));
const input = {topic:'Seeds last 1 day', days:7, category:'Trees', handles:[]};
const plan = planCatchup(input,people,end);
function row(id, time=end, handle='fern', extra={}) {
  const url = 'https://x.com/' + handle + '/status/' + id;
  return readStoredPost('post:'+id,{url,creators:[handle],disposition:'new',note:'PRIVATE',
    posts:[{url,text:'Seeds sprout in soil '+id,date:new Date(time).toISOString()},
      {url:'https://x.com/fern/status/999',text:'PRIVATE'}], ...extra});
}

test('cached by default, scoped to inbox roots, authors, descendant categories and inclusive prompt window', () => {
  assert.equal(plan.mode,'cached');
  assert.equal(plan.start,end-86400000);
  const records = [row('1',plan.start),row('2'),row('3',plan.start-1,'pine'),row('4',end+1),
    row('5',end,'reed'),row('6',end,'fern',{creators:[],bookmarked:true}),
    row('7',end,'fern',{creators:['pine']}),row('8',end,'fern',{disposition:'skipped'}),
    row('9',end,'fern',{disposition:'archived'}),row('2'),row('10'),row('11'),row('12')];
  records.at(-3).posts[0].date = '';
  records.at(-2).posts[0].handle = 'pine';
  records.at(-1).posts[0].reposted = true;
  const {posts,coverage} = cachedPosts(records,plan);
  assert.deepEqual([...posts.keys()],['2','1']);
  assert.equal(coverage[0].invalid,1);
  assert.equal(coverage[1].count,0);
  assert.equal(coverage[1].newestCachedPost,new Date(plan.start-1).toISOString());
  assert.doesNotMatch(JSON.stringify([...posts]),/PRIVATE/);
  const manual = planCatchup({topic:'Seeds',handles:['pine'],from:'2026-02-08'},people,end);
  assert.deepEqual([...cachedPosts(records,manual).posts.keys()],['3']);
  assert.throws(()=>planCatchup({...input,mode:'other'},people,end),/cached or live/);
  assert.throws(()=>cachedPosts(undefined,plan),/unavailable/);
});

test('newest ten per handle with explicit omissions and unknown recency', () => {
  const rows = Array.from({length:12},(_,i)=>row(String(i+1),end-12+i));
  const {posts,coverage} = cachedPosts(rows,plan);
  assert.deepEqual([...posts.keys()],rows.slice(2).reverse().map(p=>p.id));
  assert.equal(coverage[0].omitted,2);
  assert.equal(coverage[0].matched,12);
  assert.equal(coverage[1].newestCachedPost,null);
});

function scripted(records, choose, log=[]) {
  return runCatchup({plan,records,resolve:()=>plan.handles,read:assert.fail,saved:id=>id==='1',
    signal:new AbortController().signal,log,update:()=>{},
    model:async ({prompt,schema})=>{
      const {history,step,scope} = JSON.parse(prompt);
      assert.equal(scope.mode,'cached');
      assert.doesNotMatch(prompt+JSON.stringify(schema),/fetch_timelines|PRIVATE/);
      assert.deepEqual(history,log.slice(0,-1).map(({callId,response,call,result})=>({callId,response,call,result})));
      const action = step===1 ? {name:'resolve_accounts'} : step===2 ? {name:'read_cached_posts'} : choose(history);
      return JSON.stringify({purpose:'Scripted test',action});
    }});
}

test('scripted branch checks saved IDs, corrects a bad ID, inspects and cites within six calls', async () => {
  const log = [];
  const ideas = await scripted([row('1'),row('2')],history=>{
    const {call,result} = history.at(-1);
    if (call.name === 'read_cached_posts') return {name:'check_saved_posts'};
    if (call.name === 'check_saved_posts') return {name:'inspect_posts',ids:['999']};
    if (result.error) {
      assert.match(result.error,/new IDs/);
      return {name:'inspect_posts',ids:[history.at(-2).result.find(p=>!p.inMyFeed).id]};
    }
    const [{id,text}] = result;
    return {name:'explain_topic',ideas:[{kind:'idea',idea:'Seeds sprout',impact:'Check soil',context:'',sources:[{id,quote:text}]}]};
  },log);
  assert.equal(log.length,6);
  assert.equal(ideas[0].sources[0].id,'2');
  assert.ok(log.every(e=>e.elapsedMs>=0 && e.schema && e.result));
});

test('empty, early finish, repeated inspection and rejected live dispatch', async () => {
  const log = [];
  assert.deepEqual(await scripted([],assert.fail,log),[]);
  assert.equal(log.length,2);
  assert.deepEqual(await scripted([row('1')],()=>({name:'explain_topic',ideas:[]})),[]);
  const calls = [];
  await scripted([row('1'),row('2')],history=>history.length<4 ?
    {name:'inspect_posts',ids:[history[1].result.previews[history.length-2].id]} :
    {name:'explain_topic',ideas:[]},calls);
  assert.deepEqual(calls.slice(2,4).map(e=>e.result[0].id),['1','2']);
  await assert.rejects(scripted([row('1')],()=>({name:'fetch_timelines'})),/listed tool/);
  await assert.rejects(scripted([row('1')],()=>({name:'inspect_posts',ids:['999']})),/Repeated inspection/);
});

const brief = sources => ({kind:'idea',idea:'Seeds sprout',impact:'Check soil',context:'',sources});
const explain = (...ideas) => ({name:'explain_topic',ideas});

// Tiny DOM stand-in exercises both review clicks and the production provider preflight.
test('cached UI requests only model access on confirmation, exports activity and waits for Save', async t => {
  const elements=[], requests=[], writes=[];
  let exported;
  function element(tag) {
    const children=[];
    const node={tag,children,classList:{add(){}},setAttribute(){},addEventListener(){},removeEventListener(){},
      showModal(){},focus(){},append(...items){children.push(...items)},prepend(item){children.unshift(item)},
      replaceChildren(...items){children.splice(0,children.length,...items)},get lastChild(){return children.at(-1)},
      add(item){children.push(item); this.value ??= item.value},get selectedOptions(){return children.filter(c=>c.value===this.value)},
      click(){exported=this.href}};
    elements.push(node);
    return node;
  }
  const actions=[{name:'resolve_accounts'},{name:'read_cached_posts'},{name:'inspect_posts',ids:['1']},
    explain(brief([{id:'1',quote:'Invented text'}])),explain(brief([{id:'1',quote:'Seeds sprout in soil 1'}]))];
  const mocks = {document:{createElement:element}, Option:class {constructor(text,value){Object.assign(this,{text,value})}},
    browser:{permissions:{request:async opts=>{requests.push(opts.origins);return true}}},
    confirm:()=>true,fetch:async (url,options)=>{
      requests.push(String(url));
      const {step}=JSON.parse(JSON.parse(options.body).messages[0].content);
      const content=JSON.stringify({purpose:'Fictional test',action:actions[step-1]});
      return new Response(JSON.stringify({message:{content},done:true})+'\n');
    }};
  for (const [name,value] of Object.entries(mocks)) {
    const previous=globalThis[name];
    t.after(()=>{if(previous===undefined) delete globalThis[name]; else globalThis[name]=previous});
    globalThis[name]=value;
  }
  t.mock.method(URL,'createObjectURL',blob=>{exported=blob;return blob});
  t.mock.method(URL,'revokeObjectURL',()=>{});
  const target={provider:'ollama',id:'mock',model:'Scripted'};
  await openCatchup({panel:()=>({body:element(),dialog:element()}),load:async()=>({config:{targets:[target]},keys:{}}),
    snapshot:()=>({people,categories:['Trees'],records:[row('1',Date.now()-60000)]}),
    currentPeople:()=>people,saved:()=>false,save:post=>writes.push(post.id)});
  const find=text=>elements.find(e=>e.textContent===text);
  elements.find(e=>e.placeholder).value='Seeds';
  elements.find(e=>e.type==='checkbox').checked=true;
  const run=find('Review & run');
  await run.onclick();
  assert.deepEqual(requests,[]);
  assert.match(elements.find(e=>e.className==='ai-status').textContent,/Cached only.*No X request/s);
  const pending=run.onclick();
  assert.deepEqual(requests,[['http://localhost/*']]);
  await pending;
  assert.deepEqual(requests.slice(1),Array(5).fill('http://localhost:11434/api/chat'));
  assert.ok(find('Cache coverage'));
  assert.deepEqual(writes,[]);
  find('Export run JSON').onclick();
  const trace=JSON.parse(await exported.text());
  assert.equal(trace.status,'complete');
  assert.equal(trace.plan.mode,'cached');
  assert.equal(trace.log[1].result.coverage[0].count,1);
  assert.equal(JSON.parse(trace.log[3].prompt).history.length,3);
  assert.ok(find(trace.log[3].result.error));
  assert.deepEqual(JSON.parse(trace.log[4].prompt).history[3].result,trace.log[3].result);
  assert.ok(find('“Seeds sprout in soil 1”'));
  assert.equal(find('“Invented text”'),undefined);
  await find('Save to My Feed').onclick();
  assert.deepEqual(writes,['1']);
});

test('turn five identifies every bad source and turn six corrects only from inspected evidence', async () => {
  const log = [];
  const records = [row('1'),row('2'),row('3')];
  const ideas = await scripted(records,history=>{
    if (history.length === 2) return {name:'check_saved_posts'};
    if (history.length === 3) return {name:'inspect_posts',ids:['1','2']};
    const [a,b] = history[3].result.map(({id,text})=>({id,quote:text}));
    const pair = {...brief([a,b]),kind:'connection'};
    if (history.length === 4) return explain(brief([a]),
      {...pair,sources:[a,{id:b.id,quote:a.quote}]},brief([{id:'3',quote:'Seeds sprout in soil 3'}]));
    const failure = history.at(-1).result;
    assert.match(failure.error,/Idea 2, source 2 \(ID 2\).*exact substring/);
    assert.match(failure.error,/Idea 3, source 1 \(ID 3\).*inspected ID/);
    assert.doesNotMatch(failure.error,/Idea 1/);
    assert.deepEqual(failure.inspectedIds,['1','2']);
    assert.equal(failure.remainingCorrections,1);
    assert.match(failure.correction,/inspect_posts/);
    return explain(brief([a]),pair);
  },log);
  assert.equal(log.length,6);
  assert.deepEqual(log[5].schema.properties.action.properties.name.enum,['explain_topic']);
  assert.equal(log[4].call.ideas[1].sources[1].quote,'Seeds sprout in soil 1');
  assert.equal(ideas[1].sources[1].quote,'Seeds sprout in soil 2');
  assert.equal(ideas.length,2);
});

test('persistent invalid evidence fails closed at six with no partial brief or invented quote', async () => {
  const log = [];
  const source = row('1');
  source.posts[0].text = 'Seedlings grow.\n' + 'a'.repeat(3000) + 'Hidden beyond inspection';
  const badQuotes = ['Seedlings grow. ', 'seedlings grow.', 'Hidden beyond inspection'];
  await assert.rejects(scripted([source],history=>{
    if (history.length === 2) return {name:'inspect_posts',ids:['1']};
    return explain(brief([{id:'1',quote:'Seedlings grow.'}]),
      brief([{id:'1',quote:badQuotes[history.length-3]}]));
  },log),/Idea 2, source 1 \(ID 1\).*clipped/);
  assert.equal(log.length,6);
  assert.deepEqual(log.slice(3).map(e=>e.result.remainingCorrections),[2,1,0]);
  assert.ok(log.slice(3).every(e=>e.result.error.includes('exact substring')));
  assert.equal(log[5].error,log[5].result.error);
});

test('length, URL, duplicate ID, comparison and numeric errors can be resolved by abstaining', async () => {
  const log = [];
  const ideas = await scripted([row('1')],history=>{
    if (history.length === 2) return {name:'inspect_posts',ids:['1']};
    if (history.length === 3) return explain(
      brief([{id:'1',quote:'https://fiction.invalid'},{id:'1',quote:'abc'}]),
      {...brief([{id:'1',quote:'x'.repeat(221)}]),kind:'difference',impact:'Costs 99'});
    const {error} = history.at(-1).result;
    for (const pattern of [/at least 8/,/repeats an ID/,/220-character/,/both sides/,/numbers/])
      assert.match(error,pattern);
    return explain();
  },log);
  assert.deepEqual(ideas,[]);
  assert.equal(log.length,5);
});

test('a correction cannot reopen inspection, even with spare turns and more previews', async () => {
  const log = [];
  await assert.rejects(scripted([row('1'),row('2')],history=>{
    if (history.length===2) return {name:'inspect_posts',ids:['1']};
    if (history.length===3) return explain(brief([{id:'1',quote:'Invented excerpt'}]));
    return {name:'inspect_posts',ids:['2']};
  },log),/explain_topic|exactly these fields/);
  assert.equal(log.length,5);
  assert.equal(log[4].call,undefined);
});
