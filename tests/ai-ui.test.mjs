import assert from 'node:assert/strict';
import test from 'node:test';

class Element extends EventTarget {
  constructor(tag) { super(); this.tagName=tag; this.children=[]; this.attributes={}; this.dataset={}; this.value=''; }
  append(...nodes){this.children.push(...nodes);if(this.tagName==='select'&&!this.value&&nodes[0]?.value!==undefined)this.value=nodes[0].value;}
  prepend(...nodes){this.children.unshift(...nodes);}
  replaceChildren(...nodes){this.children=[];if(this.tagName==='select')this.value='';this.append(...nodes);}
  setAttribute(name,value){this.attributes[name]=value;}
  get classList(){return {add: name => {this.className = (this.className || '') + ' ' + name;}, contains: name => (this.className || '').split(' ').includes(name)};}
  show(){this.open=true;this.modal=false;}
  showModal(){this.open=true;}
  close(){this.open=false;this.dispatchEvent(new Event('close'));}
  focus(){}
  click(){this.dispatchEvent(new Event('click'));}
}
const children=node=>[node,...(node.children??[]).filter(item=>typeof item==='object').flatMap(children)];
const find=(node,predicate)=>children(node).find(predicate);
const wait=async predicate=>{for(let i=0;i<30;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('UI operation did not complete');};

test('AI settings and runtime model switching preserve shared chat and independent analysis',async t=>{
  const restore=[];
  function mock(name,value){
    const prior=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    restore.push(()=>prior?Object.defineProperty(globalThis,name,prior):delete globalThis[name]);
  }
  t.after(()=>restore.reverse().forEach(fn=>fn()));
  const body=new Element('body');
  mock('document',{body,createElement:tag=>new Element(tag),createTextNode:text=>text});
  mock('Option',class extends Element{constructor(label,value){super('option');this.textContent=label;this.value=value;}});
  mock('navigator',{locks:{request:async(_name,fn)=>fn()}});
  let config={'ai:config':{targets:[{id:'old',provider:'openai',model:'gpt-6-luna',displayName:'OpenAI'}],defaultId:'old'},'ai:credentials':{old:'wrong-key','bridge-token':'bridge-key'}};
  const requests=[];
  const network=[];
  const modelCalls=[];
  let injectConcurrentBenchmark=false;
  let topicMode='review';
  let blockFetch=false, blockedSignal;
  mock('chrome',{storage:{local:{get:async keys=>structuredClone(keys==null?config:Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(key=>[key,config[key]]))),set:async changes=>{Object.assign(config,structuredClone(changes));}}},permissions:{contains:async()=>false,request:async request=>{requests.push(request);return true;}}});
  mock('fetch',async(url,options)=>{
    network.push(url);
    assert.ok(url==='https://api.openai.com/v1/chat/completions'||url==='https://api.openai.com/v1/models');
    assert.equal(options.headers.Authorization,'Bearer good-key');
    if(url.endsWith('/models'))return Response.json({data:[{id:'gpt-6-luna'},{id:'gpt-5.4-nano'}]});
    if(blockFetch){blockedSignal=options.signal; await new Promise((_,reject)=>blockedSignal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));}
    const request=JSON.parse(options.body);
    if(injectConcurrentBenchmark){
      injectConcurrentBenchmark=false;
      config['ai:benchmark-results']=[{comparisonId:'other-window',target:{provider:'openai',model:'other'},cases:[]}];
    }
    const stage=request.response_format.json_schema.name;
    let value={status:'ok'};
    if(stage!=='connection_test'){
      const input=JSON.parse(request.messages[0].content.split('\nInput: ')[1]);
      modelCalls.push({model:request.model,stage,input});
      const topicSuggestions=topicMode==='existing'?[{kind:'existing',topicId:'go → concurrency',name:'',parentId:''}]:topicMode==='new'?[{kind:'new',topicId:'',name:'channels',parentId:'go'}]:[{kind:'review',topicId:'',name:'',parentId:''}];
      value=stage==='analysis'?{summary:request.model+' insight',keyPoints:['Point'],practicalRelevance:'Relevant',topicSuggestions}:stage==='topic_resolution'?(topicMode==='new'?{decision:'create',topicId:'',name:'channels',parentId:'go',reason:'Specific topic'}:{decision:'review',topicId:'',name:'',parentId:'',reason:'Needs review'}):stage==='topic'?{topicSuggestions}:{answer:request.model+' answer',topicSuggestions};
    }
    return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(value)}}]})+'\n\ndata: '+JSON.stringify({choices:[],usage:{prompt_tokens:10,completion_tokens:5}})+'\n\ndata: [DONE]\n\n');
  });
  const {createAiWorkspace}=await import('../ai-ui.mjs');
  const workspace=createAiWorkspace(()=>topicMode==='review'?[]:config['post-topics']);
  workspace.settings();
  await wait(()=>find(body,node=>node.textContent==='Test & save'));
  const dialog=find(body,node=>node.tagName==='dialog'&&node.open);
  const modelsTab=find(dialog,node=>node.textContent==='Models');
  const backupTab=find(dialog,node=>node.textContent==='Import & export');
  assert.ok(find(dialog,node=>node.textContent==='OPENAI_API_KEY'));
  backupTab.click();
  assert.equal(backupTab.attributes['aria-pressed'],'true');
  const format=find(dialog,node=>node.textContent==='Export as').children[0];
  assert.equal(format.value,'encrypted');
  format.value='plain';
  format.dispatchEvent(new Event('change'));
  assert.ok(find(dialog,node=>node.textContent==='Download plain JSON'));
  assert.ok(find(dialog,node=>node.textContent==='Download encrypted backup'));
  modelsTab.click();
  assert.equal(modelsTab.attributes['aria-pressed'],'true');
  const form=find(dialog,node=>node.tagName==='form');
  const key=find(form,node=>node.type==='password');
  assert.ok(key);
  key.value='"good-key"';
  key.dispatchEvent(new Event('input'));
  find(form,node=>node.textContent==='Test connection').click();
  await wait(()=>find(form,node=>node.textContent==='Save changes'));
  assert.equal(config['ai:credentials'].old,'wrong-key');
  assert.equal(network.length,2);
  form.dispatchEvent(new Event('submit',{cancelable:true}));
  await wait(()=>config['ai:credentials'].old==='good-key');
  assert.equal(config['ai:config'].defaultId,'old');
  assert.equal(config['ai:credentials']['bridge-token'],'bridge-key');
  assert.deepEqual(requests,[{origins:['https://api.openai.com/*']}]);
  await wait(()=>find(dialog,node=>node.textContent==='Refresh models'));
  assert.equal(network.length,2,'save after testing makes no further requests');
  const verifiedAt=config['ai:config'].targets[0].verifiedAt;
  assert.ok(Date.parse(verifiedAt));
  dialog.close();
  workspace.settings();
  await wait(()=>find(dialog,node=>node.textContent==='Refresh models'));
  const savedForm=find(dialog,node=>node.tagName==='form');
  assert.ok(find(savedForm,node=>node.textContent==='Save changes'));
  assert.equal(network.length,2,'reopening reads the saved catalogue locally');
  const display=find(savedForm,node=>node.textContent==='Display name').children[0];
  display.value='My saved model';
  savedForm.dispatchEvent(new Event('submit',{cancelable:true}));
  await wait(()=>config['ai:config'].targets[0].displayName==='My saved model');
  await wait(()=>find(dialog,node=>node.textContent==='Refresh models'));
  assert.equal(network.length,2,'renaming reuses verification');
  assert.equal(config['ai:config'].targets[0].verifiedAt,verifiedAt);
  const nextKey=find(find(dialog,node=>node.tagName==='form'),node=>node.type==='password');
  nextKey.value='changed-key';
  nextKey.dispatchEvent(new Event('input'));
  assert.ok(find(dialog,node=>node.textContent==='Test & save'));
  dialog.close();
  await workspace.open({id:'tweet'},'A sample tweet');
  const analyzer=find(body,node=>node.tagName==='dialog'&&node.open);
  assert.equal(analyzer.modal, false); assert.ok(analyzer.classList.contains('ai-workspace'));
  assert.ok(find(analyzer, node => node.textContent === 'Suggest topic')); assert.ok(find(analyzer, node => node.textContent === 'Chat'));
  const picker=find(analyzer,node=>node.attributes?.['aria-label']==='AI model');
  assert.ok(picker.children.some(option=>option.value.includes('gpt-5.4-nano')));
  find(analyzer,node=>node.textContent==='Analyze tweet').click();
  await wait(()=>config['ai:workspace:tweet']?.runs.length===1);
  find(analyzer,node=>node.textContent==='Chat').click();
  const question=find(analyzer,node=>node.tagName==='textarea');
  question.value='First question';
  find(analyzer,node=>node.textContent==='Send question').click();
  await wait(()=>config['ai:workspace:tweet']?.runs.length===2);
  picker.value=picker.children.find(option=>option.value.includes('gpt-5.4-nano')).value;
  picker.dispatchEvent(new Event('change'));
  question.value='Follow-up';
  find(analyzer,node=>node.textContent==='Send question').click();
  await wait(()=>config['ai:workspace:tweet']?.runs.length===3);
  assert.equal(modelCalls[2].model,'gpt-5.4-nano');
  assert.equal(modelCalls[2].input.analysis.summary,'gpt-6-luna insight');
  assert.equal(modelCalls[2].input.history[0].answer,'gpt-6-luna answer');
  find(analyzer,node=>node.textContent==='Analyze').click();
  find(analyzer,node=>node.textContent==='Analyze tweet').click();
  await wait(()=>config['ai:workspace:tweet']?.runs.length===4);
  assert.equal(modelCalls[3].model,'gpt-5.4-nano');
  assert.equal(modelCalls[3].input.history,undefined);
  assert.equal(config['ai:workspace:tweet'].conversation.history.length,2);
  assert.equal(config['ai:workspace:tweet'].runs[0].trace[0].usageSummary.input,10);
  assert.ok(config['ai:workspace:tweet'].runs[0].trace[0].prompt.includes('A sample tweet'));
  const previousCalls=modelCalls.length;
  config['ai:workspace:tweet']={...config['ai:workspace:tweet'],revision:'other-window-update'};
  find(analyzer,node=>node.textContent==='Analyze tweet').click();
  await wait(()=>find(analyzer,node=>node.textContent?.includes('AI history changed in another window')));
  assert.equal(modelCalls.length,previousCalls);
  analyzer.close();
  await workspace.benchmark();
  const benchmark=find(body,node=>node.tagName==='dialog'&&node.open);
  const modelSelectors=children(benchmark).filter(node=>node.tagName==='select'&&node.children.some(option=>option.value?.includes('gpt-5.4-nano')));
  assert.equal(modelSelectors.length,2);
  modelSelectors[1].value=modelSelectors[1].children.find(option=>option.value.includes('gpt-5.4-nano')).value;
  injectConcurrentBenchmark=true;
  find(benchmark,node=>node.textContent==='Run six tasks on both models').click();
  await wait(()=>config['ai:benchmark-results']?.length===3&&config['ai:benchmark-results'].filter(run=>run.comparisonId!=='other-window').every(run=>run.cases.length===6));
  assert.ok(config['ai:benchmark-results'].some(run=>run.comparisonId==='other-window'));
  const benchmarkRuns=config['ai:benchmark-results'].filter(run=>run.comparisonId!=='other-window');
  assert.deepEqual(new Set(benchmarkRuns.map(run=>run.target.model)),new Set(['gpt-6-luna','gpt-5.4-nano']));
  assert.deepEqual(benchmarkRuns[0].cases.map(item=>item.fixture),benchmarkRuns[1].cases.map(item=>item.fixture));
  assert.ok(benchmarkRuns.every(run=>run.cases.every(item=>!item.error&&item.calls.every(call=>call.valid))));
  assert.ok(benchmarkRuns.every(run=>run.cases.every(item=>item.actual==='review')));
  benchmark.close();
  await wait(()=>!find(benchmark,node=>node.textContent==='Run six tasks on both models').disabled);
  config['post-topics']=['go','go → concurrency'];
  config['post:42']={id:'42',topics:[],posts:[{id:'42',text:'Go concurrency'}]};
  topicMode='existing';
  await workspace.open(config['post:42'],'Go concurrency');
  const tagging=find(body,node=>node.tagName==='dialog'&&node.open);
  find(tagging,node=>node.textContent==='Analyze tweet').click();
  await wait(()=>config['post:42'].topics.includes('go → concurrency'));
  await wait(()=>config['ai:workspace:42']?.runs.length===1);
  find(tagging,node=>node.textContent==='Undo tag').click();
  await wait(()=>config['post:42'].topics.length===0);
  await wait(()=>find(tagging,node=>node.textContent==='Tag removed.')); await wait(()=>!find(tagging,node=>node.textContent==='Analyze tweet').disabled);
  topicMode='new';
  find(tagging,node=>node.textContent==='Analyze tweet').click();
  await wait(()=>config['ai:workspace:42'].runs.length===2);
  await wait(()=>!find(tagging,node=>node.textContent==='Analyze tweet').disabled);
  await wait(()=>config['post:42'].topics.includes('go → channels'));
  assert.ok(config['post-topics'].includes('go → channels'));
  config['post:43']={id:'43',topics:[],posts:[{id:'43',text:'A second tweet'}]};
  await workspace.open(config['post:43'], 'A second tweet', 'chat');
  assert.ok(find(tagging,node=>node.textContent==='A second tweet'));
  assert.ok(find(tagging,node=>node.textContent==='Send question'));
  find(tagging,node=>node.textContent==='Analyze').click();
  const oldRun=find(tagging,node=>node.textContent==='Analyze tweet');
  blockFetch=true; oldRun.click();
  await wait(()=>blockedSignal);
  await workspace.open(config['post:42'], 'Go concurrency');
  assert.ok(blockedSignal.aborted);
  await wait(()=>!oldRun.disabled);
  assert.ok(find(tagging,node=>node.textContent==='Go concurrency'));

});

test('curator logs every turn but edits the library only after approval',async t=>{
  const {openCurator}=await import('../curator-ui.mjs');
  const {demoLibrary}=await import('../benchmarks/curator-history/fixtures.mjs');
  const library=demoLibrary();
  const body=new Element('div'),dialog=new Element('dialog');
  const target={provider:'openai',model:'gpt-4.1-mini',id:'env',displayName:'Environment',credentialSource:'environment'};
  const writes=[],requests=[];
  const data={'post:103':library.records[2]};
  function mock(name,value){
    const prior=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    t.after(()=>prior?Object.defineProperty(globalThis,name,prior):delete globalThis[name]);
  }
  mock('document',{createElement:tag=>new Element(tag)});
  mock('Option',class extends Element{constructor(label,value){super('option');this.textContent=label;this.value=value;}});
  mock('navigator',{locks:{request:async(_,fn)=>fn()}});
  mock('chrome',{permissions:{request:async()=>true},storage:{local:{get:async()=>data,set:async changes=>writes.push(changes)}}});
  const actions=[{name:'search_tweets',query:'AI',author:'',since:'',through:''},
    {name:'check_saved_tweets',ids:['103']},
    {name:'finish',summary:'One result',picks:[{id:'103',reason:'Tools',topic:''}]}];
  mock('fetch',async(url,options)=>{
    assert.equal(url,'http://127.0.0.1:43127/ai/stream');
    assert.equal(options.headers.Authorization,'Bearer paired-test');
    requests.push(JSON.parse(options.body));
    const content=JSON.stringify({purpose:'Inspect',action:actions.shift()});
    return new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\ndata: [DONE]\n\n');
  });
  await openCurator({panel:()=>({body,dialog}),load:async()=>({config:{targets:[target],defaultId:'env'},keys:{'bridge-token':'paired-test'}}),snapshot:()=>library});
  find(body,n=>n.attributes?.['aria-label']==='Search source').value='feed';
  await find(body,n=>n.textContent==='Run agent').onclick();
  assert.equal(requests.length,3);
  assert.equal(JSON.parse(requests[2].prompt).history.length,2);
  assert.ok(writes.length>0);
  assert.ok(writes.every(change=>Object.keys(change).every(key=>key.startsWith('ai:agent-run:'))));
  const evidence=Object.values(writes.at(-1))[0];
  assert.equal(evidence.log.length,3);
  assert.equal(evidence.metrics.successful,2);
  assert.equal(evidence.log[2].prompt,requests[2].prompt);
  assert.ok(!JSON.stringify(evidence).includes('paired-test'));
  const save=find(body,n=>n.textContent==='Save to My Feed');
  const actionsBar=find(body,n=>n.children?.includes(save));
  actionsBar.querySelectorAll=()=>actionsBar.children;
  await save.onclick();
  assert.equal(writes.find(item=>item['post:103'])['post:103'].disposition,'liked');
  assert.equal(Object.values(writes.at(-1))[0].actions[0].action,'save');
  assert.equal(save.disabled,true);
});

for(const format of ['encrypted','plain'])test('fresh install previews and restores '+format+' AI settings without provider requests',async t=>{
  function mock(name,value){
    const prior=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    t.after(()=>prior?Object.defineProperty(globalThis,name,prior):delete globalThis[name]);
  }
  const body=new Element('body');
  mock('document',{body,createElement:tag=>new Element(tag)});
  mock('Option',class extends Element{constructor(label,value){super('option');this.textContent=label;this.value=value;}});
  mock('navigator',{locks:{request:async(_,fn)=>fn()}});
  const state={'post:42':{note:'Leave untouched'}};
  const local={get:async()=>structuredClone(state),set:async data=>Object.assign(state,structuredClone(data))};
  mock('chrome',{storage:{local},permissions:{contains:async()=>false}});
  let requests=0;
  mock('fetch',async()=>{requests++; throw Error('Offline');});
  const {createAiWorkspace}=await import('../ai-ui.mjs?restore-test='+format);
  const {exportEncryptedBackup,exportWithCredentials,scopeFor,portableKey}=await import('../ai-backup.mjs');
  const target={id:'one',displayName:'Saved OpenAI',provider:'openai',model:'gpt-4.1-mini',credentialSource:'environment'};
  const direct={id:'two',displayName:'Other model',provider:'gemini',model:'gemini-2.5-flash'};
  const catalogue={[scopeFor(target)]:{models:[{id:target.model,name:'Mini'}]}};
  const keys={'bridge-token':'t'.repeat(40),two:'fake-direct-key'};
  const password='temporary test password';
  const backup=await (format==='encrypted'?exportEncryptedBackup:exportWithCredentials)({get:async()=>({[portableKey]:catalogue})},
    {targets:[target,direct],defaultId:'one',enabled:true,autoTag:false},keys,password);
  const workspace=createAiWorkspace(()=>[]);
  workspace.settings();
  const lookup=text=>find(body,n=>n.textContent===text);
  await wait(()=>lookup('Restore AI settings from a backup'));
  lookup('Restore AI settings from a backup').click();
  const file=find(body,n=>n.type==='file');
  const source=lookup('Restore from').children[0];
  source.value=format==='encrypted'?'plain':'encrypted';
  file.files=[{name:'backup.json',text:async()=>JSON.stringify(backup)}];
  file.dispatchEvent(new Event('change'));
  await wait(()=>lookup(format==='encrypted'?'This file is encrypted. Choose Encrypted JSON.':'Expected encrypted JSON. For an unencrypted backup, choose Plain JSON.'));
  assert.equal(state['ai:config'],undefined);
  source.value=format;
  source.dispatchEvent(new Event('change'));
  if(format==='encrypted'){
  await wait(()=>!lookup('Unlock & preview').hidden);
  lookup('Backup password (encrypted files only)').children[0].value=password;
  lookup('Unlock & preview').click();
  }else assert.equal(lookup('Unlock & preview').hidden,true);
  for(let i=0;i<200&&!lookup('Backup verified · No changes made yet.');i++)await new Promise(r=>setTimeout(r,10));
  assert.ok(lookup('Backup verified · No changes made yet.'));
  assert.deepEqual(Object.keys(state),['post:42']);
  assert.ok(lookup('Default model · Saved OpenAI'));
  find(body,n=>n.tagName==='button'&&n.textContent==='Restore AI settings').click();
  await wait(()=>state['ai:config']);
  assert.equal(state['ai:config'].defaultId,'one');
  assert.equal(state['ai:config'].autoTag,false);
  assert.deepEqual(state['ai:config'].targets,[target,direct]);
  assert.deepEqual(state['ai:credentials'],keys);
  assert.equal(state[portableKey][scopeFor(target)].models[0].id,target.model);
  assert.equal(state['post:42'].note,'Leave untouched');
  assert.equal(requests,0);
});
