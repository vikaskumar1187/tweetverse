import {summarizeUsage} from './ai-usage.mjs';
import {element as el,storageSnapshot} from './catalog.mjs';
export const agentPrefix='ai:agent-run:';
export const now=()=>new Date().toISOString();
export function metrics(run){
  const completed=run.log.filter(e=>e.response!==undefined);
  const usage=summarizeUsage(run,completed.map(e=>e.usage));
  const tools=run.log.filter(e=>e.toolStarted&&e.call.name!=='finish');
  const successful=tools.filter(e=>e.result&&!e.result.error).length;
  const perTool={};
  for(const t of tools){
    const row=perTool[t.call.name]??={attempts:0,successful:0};
    row.attempts++;
    if(t.result&&!t.result.error)row.successful++;
  }
  return {modelCalls:run.log.length,toolCalls:tools.length,successful,perTool,
    elapsedMs:run.log.at(-1)?.elapsedMs??0,...usage};
}
export function summary(run){
  const m=metrics(run);
  return [m.modelCalls+' model calls',m.successful+'/'+m.toolCalls+' tools succeeded',(m.elapsedMs/1000).toFixed(1)+' s',
    m.complete?(m.input+m.output).toLocaleString('en-US')+' tokens':'Tokens unavailable',
    m.cost==null?'Cost unavailable':'~$'+m.cost.toFixed(4)].join(' · ');
}
export function describe(entry){
  const r=entry.result;
  if(!r)return entry.modelError||'Waiting for the model…';
  if(r.error)return r.error;
  switch(entry.call.name){
    case 'search_tweets':return (entry.call.query?'“'+entry.call.query+'” · ':'')+r.count+' matches · '+r.returned+' returned';
    case 'find_by_topic':return [entry.call.category,entry.call.topic,r.count+' matches'].filter(Boolean).join(' · ');
    case 'get_topic_hierarchy':return (r.topics??r).length+' topics · '+(r.accountCategories?.length??0)+' account categories';
    case 'check_saved_tweets':return r.length+' checked · '+r.reduce((n,x)=>n+x.possibleRepeats.length,0)+' possible repeats';
    case 'get_tweet_thread':return r.parts.length+' stored posts in thread';
    case 'extract_resources':return r.flatMap(x=>x.links.map(l=>l.kind+' · '+l.host)).join(', ')||'No stored links';
    case 'create_reading_list':return r.ids.length+' proposed · '+r.title;
    case 'finish':return r.picks.length+' recommendations';
    default:return '';
  }
}
export function traceRow(entry){
  const details=el('details','','agent-step');
  const label=el('summary',String(entry.step).padStart(2,'0')+'   '+(entry.call?.name??'Model response'));
  label.append(el('small',entry.purpose||'Check returned format'),el('small',describe(entry)));
  const {prompt,...rest}=entry;
  details.append(label);
  if(entry.call)details.append(el('h4','Action and arguments'),el('pre',JSON.stringify(entry.call,null,2)));
  if(entry.result)details.append(el('h4','Result'),el('pre',JSON.stringify(entry.result,null,2)));
  details.append(el('h4','Model response'),el('pre',rest.response??rest.modelError??'Pending'));
  if(prompt){
    const request=el('details');
    request.append(el('summary','Full prompt with prior turns'),el('pre',JSON.stringify(JSON.parse(prompt),null,2)));
    details.append(request);
  }
  details.append(el('small',entry.callId+' · '+(entry.turnMs??0)+' ms · '+(entry.usage?JSON.stringify(entry.usage):'Usage unavailable')));
  return details;
}

export async function saveEvidence(storage,run){
  run.metrics=metrics(run);
  await storage.set({[agentPrefix+run.id]:structuredClone(run)});
}
export async function agentHistory(storage){
  const entries=await storageSnapshot(storage,key=>key.startsWith(agentPrefix));
  return Object.values(entries).sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
}
// Check transcript continuity independently of tool success or recommendation quality.
export function transcriptComplete(run){
  const {log,answer,goal}=run;
  if(run.status!=='Completed'||!goal||!answer||!Array.isArray(log)||log.length<2)return false;
  // Chrome storage may return object properties in a different order.
  const same=(a,b)=>a===b||Boolean(a&&b&&typeof a==='object'&&typeof b==='object'&&
    Array.isArray(a)===Array.isArray(b)&&Object.keys(a).length===Object.keys(b).length&&
    Object.keys(a).every(key=>Object.hasOwn(b,key)&&same(a[key],b[key])));
  try{
    return log.at(-1).call.name==='finish'&&same(answer,log.at(-1).result)&&
      log.some(e=>e.toolStarted&&e.call.name!=='finish'&&!e.result.error)&&
      log.every((entry,i)=>{
        const {history,step,goal:requestGoal}=JSON.parse(entry.prompt);
        return entry.step===i+1&&step===entry.step&&requestGoal===goal&&
          entry.response!==undefined&&entry.result&&entry.callId&&entry.responseSchema&&
          (entry.result.error||same(JSON.parse(entry.response).action,entry.call))&&
          Array.isArray(history)&&history.length===i&&history.every((previous,j)=>
            previous.callId===log[j].callId&&previous.response===log[j].response&&
            same(previous.call,log[j].call)&&same(previous.result,log[j].result));
      });
  }catch{return false;}
}
export function scorecard(run){
  const card=el('div','','agent-score');
  card.append(el('strong',summary(run)));
  if(run.status==='Completed')card.append(el('p',transcriptComplete(run)?
    'Transcript verified · Prior turns, tool results and final answer match.':
    'Transcript incomplete · Review the log before sharing.'));
  const counts=Object.entries(metrics(run).perTool);
  if(counts.length){
    const scores=el('details');
    scores.append(el('summary','Tool scores'),el('small','Successful executions / attempts. An empty result can be valid. These scores do not measure recommendation quality.'));
    for(const [name,row] of counts)scores.append(el('p',name+' · '+row.successful+'/'+row.attempts));
    card.append(scores);
  }
  return card;
}
