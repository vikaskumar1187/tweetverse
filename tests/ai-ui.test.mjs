import assert from 'node:assert/strict';
import test from 'node:test';

class Element extends EventTarget {
  constructor(tag) { super(); this.tagName=tag; this.children=[]; this.attributes={}; this.value=''; }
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

test('AI settings Test & save persists only the verified direct credential and opens by default',async t=>{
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
  mock('chrome',{storage:{local:{get:async keys=>structuredClone(Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(key=>[key,config[key]]))),set:async changes=>{Object.assign(config,structuredClone(changes));}}},permissions:{contains:async()=>false,request:async request=>{requests.push(request);return true;}}});
  mock('fetch',async(url,options)=>{
    assert.ok(url==='https://api.openai.com/v1/chat/completions'||url==='https://api.openai.com/v1/models');
    assert.equal(options.headers.Authorization,'Bearer good-key');
    if(url.endsWith('/models'))return Response.json({data:[{id:'gpt-6-luna'}]});
    return new Response('data: '+JSON.stringify({choices:[{delta:{content:'{"status":"ok"}'}}]})+'\n\ndata: [DONE]\n\n');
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
});
