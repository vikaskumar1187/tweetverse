import assert from 'node:assert/strict';
import test from 'node:test';

class Element extends EventTarget {
  constructor(tag) { super(); this.tagName=tag; this.children=[]; this.attributes={}; this.dataset={}; this.value=''; }
  append(...nodes){this.children.push(...nodes);if(this.tagName==='select'&&!this.value&&nodes[0]?.value!==undefined)this.value=nodes[0].value;}
  prepend(...nodes){this.children.unshift(...nodes);}
  replaceChildren(...nodes){this.children=[];if(this.tagName==='select')this.value='';this.append(...nodes);}
  setAttribute(name,value){this.attributes[name]=value;}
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
  const modelCalls=[];
  mock('chrome',{storage:{local:{get:async keys=>structuredClone(Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(key=>[key,config[key]]))),set:async changes=>{Object.assign(config,structuredClone(changes));}}},permissions:{contains:async()=>false,request:async request=>{requests.push(request);return true;}}});
  mock('fetch',async(url,options)=>{
    assert.ok(url==='https://api.openai.com/v1/chat/completions'||url==='https://api.openai.com/v1/models');
    assert.equal(options.headers.Authorization,'Bearer good-key');
    if(url.endsWith('/models'))return Response.json({data:[{id:'gpt-6-luna'},{id:'gpt-5.4-nano'}]});
    const request=JSON.parse(options.body);
    const stage=request.response_format.json_schema.name;
    let value={status:'ok'};
    if(stage!=='connection_test'){
      const input=JSON.parse(request.messages[0].content.split('\nInput: ')[1]);
      modelCalls.push({model:request.model,stage,input});
      const topicSuggestions=[{kind:'review',topicId:'',name:'',parentId:''}];
      value=stage==='analysis'?{summary:request.model+' insight',keyPoints:['Point'],practicalRelevance:'Relevant',topicSuggestions}:stage==='topic_resolution'?{decision:'review',topicId:'',name:'',parentId:'',reason:'Needs review'}:stage==='topic'?{topicSuggestions}:{answer:request.model+' answer',topicSuggestions};
    }
    return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(value)}}]})+'\n\ndata: '+JSON.stringify({choices:[],usage:{prompt_tokens:10,completion_tokens:5}})+'\n\ndata: [DONE]\n\n');
  });
  const {createAiWorkspace}=await import('../ai-ui.mjs');
  const workspace=createAiWorkspace(()=>[]);
  workspace.settings();
  await wait(()=>find(body,node=>node.textContent==='Test & save'));
  const dialog=find(body,node=>node.tagName==='dialog'&&node.open);
  const form=find(dialog,node=>node.tagName==='form');
  const key=find(form,node=>node.type==='password');
  assert.ok(key);
  key.value='"good-key"';
  form.dispatchEvent(new Event('submit',{cancelable:true}));
  await wait(()=>config['ai:credentials'].old==='good-key');
  assert.equal(config['ai:config'].defaultId,'old');
  assert.equal(config['ai:credentials']['bridge-token'],'bridge-key');
  assert.deepEqual(requests,[{origins:['https://api.openai.com/*']}]);
  dialog.close();
  await workspace.open({id:'tweet'},'A sample tweet');
  const analyzer=find(body,node=>node.tagName==='dialog'&&node.open);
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
  analyzer.close();
  await workspace.benchmark();
  const benchmark=find(body,node=>node.tagName==='dialog'&&node.open);
  const modelSelectors=children(benchmark).filter(node=>node.tagName==='select'&&node.children.some(option=>option.value?.includes('gpt-5.4-nano')));
  assert.equal(modelSelectors.length,2);
  modelSelectors[1].value=modelSelectors[1].children.find(option=>option.value.includes('gpt-5.4-nano')).value;
  find(benchmark,node=>node.textContent==='Run six tasks on both models').click();
  await wait(()=>config['ai:benchmark-results']?.length===2&&config['ai:benchmark-results'].every(run=>run.cases.length===6));
  const benchmarkRuns=config['ai:benchmark-results'];
  assert.deepEqual(new Set(benchmarkRuns.map(run=>run.target.model)),new Set(['gpt-6-luna','gpt-5.4-nano']));
  assert.deepEqual(benchmarkRuns[0].cases.map(item=>item.fixture),benchmarkRuns[1].cases.map(item=>item.fixture));
  assert.ok(benchmarkRuns.every(run=>run.cases.every(item=>!item.error&&item.calls.every(call=>call.valid))));
  assert.ok(benchmarkRuns.every(run=>run.cases.every(item=>item.actual==='review')));

});
