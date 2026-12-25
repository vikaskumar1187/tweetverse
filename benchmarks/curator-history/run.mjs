import {createServer} from 'node:http';
import {createAiBridge} from '../../companion/ai-bridge.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import {streamModel} from '../../ai-stream.mjs';
import {schema,runCurator} from '../../curator.mjs';
import {demoLibrary,examples} from './fixtures.mjs';

const target={provider:'openai',model:'gpt-4.1-mini'};
if(!process.env.OPENAI_API_KEY) throw Error('Set OPENAI_API_KEY before running the demo.');
// Reserve at most 30 capped requests. Use bytes as a conservative upper bound on text tokens.
let remaining=30;
async function fetcher(url,options){
  const body={...JSON.parse(options.body),max_completion_tokens:1000};
  const payload=JSON.stringify(body);
  if(--remaining<0||Buffer.byteLength(payload)>25000) throw Error('Demo request budget reached.');
  return fetch(url,{...options,body:payload});
}
const viaBridge=process.argv.includes('--bridge');
let server;
if(viaBridge){
  target.credentialSource='environment';
  const bridge=createAiBridge(process.env,fetcher);
  server=createServer((req,res)=>bridge(req,res,(code,data)=>{res.writeHead(code);res.end(JSON.stringify(data));}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
}
try{
const output=new URL('./run-'+Date.now()+'/',import.meta.url);
await mkdir(output);
console.log('Recording to',output.pathname);
for(const [index,goal] of examples.entries()){
  if(index>0 && process.argv.includes('--research-only')) break;
  const library=demoLibrary(index), log=[];
  const answer=await runCurator({goal,library,signal:AbortSignal.timeout(180000),log,
    model:args=>streamModel({...args,target,key:viaBridge?process.env.TWEETVERSE_AI_BRIDGE_TOKEN:process.env.OPENAI_API_KEY,schemaName:'curator',
      fetcher:viaBridge?(url,opts)=>fetch(url.replace(':43127',':'+server.address().port),opts):fetcher}),
    update:entry=>{if(entry.result) console.log(index,entry.step,entry.call?.name,entry.result.error??'');}});
  console.log(answer.summary);
  await writeFile(new URL('./example-'+(index+1)+'.json',output),
    JSON.stringify({...target,demo:true,goal,scope:library.scope,schema,log},null,2)+'\n',{flag:'wx'});
}
}finally{server?.close();}
