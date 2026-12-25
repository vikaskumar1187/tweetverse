import {moreModels} from './ai-more-models.mjs';
import {element as el,external} from './catalog.mjs';
import {runCurator,rootOf,untaggedBookmarks,schemaFor} from './curator.mjs';
import {agentHistory,agentPrefix,saveEvidence,scorecard,traceRow,now} from './agent-evidence.mjs';
import {withParents} from './topics.mjs';
import {changeRecord,dispositionOf} from './feed.mjs';
import {makeSeries,saveLocalDraft} from './series.mjs';
import {downloadEvidence} from './ai-run-trace.mjs';
import {streamModel} from './ai-stream.mjs';
import {permissionFor} from './ai-config.mjs';
import {verifyRuntimeModel,runtimeModels,runtimeModelId,runtimeModelLabel} from './ai-runtime-models.mjs';
import {extensionApi} from './webextension.mjs';

function button(label,fn,primary=false){
  const b=el('button',label,primary?'':'secondary');
  b.type='button';
  b.onclick=fn;
  return b;
}
function select(values){
  const node=el('select');
  for(const [value,label] of values) node.append(new Option(label,value));
  return node;
}
function review(container,answer,library,snapshot,record){
  container.append(el('h3',answer.draft?.title||'Findings'),el('p',answer.summary));
  const posts=[];
  for(const pick of answer.picks){
    const row=library.records.find(r=>r.id===pick.id);
    const post=rootOf(row);
    posts.push(post);
    const card=el('section','','curator-card');
    card.append(external('@'+row.handle,row.url),
      el('p',post.text),el('small',pick.reason));
    if(row.topics.length)card.append(el('small','Filed under '+row.topics.join(' · ')));
    {
      const topic=select([['','Keep current topics'],...library.paths.map(p=>[p,p])]);
      topic.value=pick.topic;
      topic.setAttribute('aria-label','Topic for '+row.id);
      const actions=el('div','','record-actions');
      const message=el('small');
      async function apply(skip){
        const buttons=actions.querySelectorAll('button');
        buttons.forEach(b=>b.disabled=true);
        try {
          let found=false;
          await changeRecord(row.id,current=>{
            found=true;
            if(library.organize && (snapshot().owner!==library.owner || !current.bookmarkOwners?.includes(library.owner) || !snapshot().paths.includes(topic.value)))
              throw Error('The bookmark or account changed. Run the search again.');
            if(dispositionOf(current)!==dispositionOf(row)||JSON.stringify(current.topics??[])!==JSON.stringify(row.topics))
              throw Error('This post changed. Run the search again.');
            return {...current,...(library.organize?{}:{archived:false,disposition:skip?'skipped':'liked'}),
              topics:skip||!topic.value?row.topics:[...new Set([...row.topics,topic.value])]};
          });
          if(!found) throw Error('Post no longer available.');
          message.textContent=library.organize?'Topic saved locally':skip?'Moved to Skipped':'Saved to My Feed';
          topic.disabled=true;
          await record({action:library.organize?'apply_topic':skip?'skip':'save',id:row.id,topic:skip?'':topic.value});

        }catch(error){message.textContent=error.message;buttons.forEach(b=>b.disabled=false);}
      }
      if(library.organize){
        actions.append(button('Apply topic',()=>{
          if(!topic.value){message.textContent='Choose a topic to apply.';return;}
          return apply(false);
        },true));
      }else actions.append(button('Save to My Feed',()=>apply(false),true));
      if(!library.organize && dispositionOf(row)!=='liked') actions.append(button('Skip',()=>apply(true)));
      card.append(topic,actions,message);
    }
    container.append(card);
  }
  if(answer.draft){
    const save=button('Save list to Series',async()=>{
      save.disabled=true;
      try{
        await saveLocalDraft(makeSeries(answer.draft.title,null,posts));
        save.textContent='Saved · Open Series to read';
        await record({action:'save_reading_list',ids:answer.draft.ids});
      }catch(error){save.disabled=false;save.textContent=error.message+' · Retry';}
    },true);
    container.append(save);
  }

}

function field(label,control){
  const wrapper=el('label',label);
  wrapper.append(control);
  return wrapper;
}
function exportRun(run){
  if(!window.confirm('This file includes tweet text, links, model prompts and replies. Review it before sharing. Download the full log?'))return;
  downloadEvidence('tweetverse-agent-'+run.id.slice(0,8)+'.json',run);
}
export async function openCurator({snapshot,load,panel,setup}){
  const {dialog,body}=panel('curator-title','Curate with AI');
  const storage=extensionApi().storage.local;
  dialog.classList.add('curator');
  const status=el('p','Loading saved models…','ai-status');
  status.setAttribute('role','status');
  const history=el('details','','agent-history');
  const historyBody=el('div');
  history.append(el('summary','Run history & evidence'),historyBody);
  async function showHistory(){
    const runs=await agentHistory(storage);
    historyBody.replaceChildren();
    if(!runs.length)historyBody.append(el('p','Completed and interrupted runs will appear here.'));
    for(const item of runs){
      const row=el('details');
      const state=item.status==='running'?'Unfinished':item.status;
      const heading=el('summary',new Date(item.startedAt).toLocaleString()+' · '+state+' · '+item.model);
      heading.append(el('small',item.goal));
      row.append(heading,el('p',item.sourceLabel),scorecard(item),button('Export full log',()=>exportRun(item)),
        ...item.log.map(traceRow));
      if(item.error)row.append(el('p',item.error));
      if(item.actions.length)row.append(el('h4','Your decisions'),el('pre',JSON.stringify(item.actions,null,2)));
      row.append(button('Delete local log',async()=>{
        if(!window.confirm('Delete just this saved run log? Your posts and tags stay unchanged.'))return;
        await storage.remove(agentPrefix+item.id);
        await showHistory();
      }));
      historyBody.append(row);
    }
  }
  history.addEventListener('toggle',()=>{if(history.open)showHistory().catch(e=>status.textContent=e.message);});
  body.append(status,history);
  let active;
  dialog.onclose=()=>{active?.abort();dialog.remove();};
  dialog.showModal();
  async function prepare(){
    try{
      const {config,keys}=await load();
      if(!config.targets.length||config.enabled===false)throw Error('Enable AI and save a model in AI Providers first.');
      const choices=await runtimeModels(storage,config,keys);
      if(!choices.length)throw Error('Connect a provider or local server in AI Providers first.');
      const preferred=choices.find(o=>o.target.id===config.defaultId)?.target??choices[0].target;
      const models=select(choices.map(o=>[runtimeModelId(o.target),runtimeModelLabel(o,preferred.id,preferred.model)]));
      models.value=runtimeModelId(preferred);
      models.setAttribute('aria-label','AI model');
      const initial=snapshot();
      const sources=[
        ['current',(initial.view||'Current view')+' · '+(initial.visible?.length??0)+' filtered posts'],
        ['feed','Local feed + My Feed'],['saved','My Feed only'],['bookmarks','My X Bookmarks · local copy'],
        ['organize','My untagged bookmarks · local copy']
      ];
      const scope=select(sources);
      scope.value=Array.isArray(initial.visible)?'current':'feed';
      scope.setAttribute('aria-label','Search source');
      const goal=el('textarea');
      goal.rows=3;goal.maxLength=800;
      goal.value='Find up to three useful posts in this collection. Check saved matches, inspect relevant threads and explain what makes each worth revisiting.';
      goal.setAttribute('aria-label','Research goal');
      const paths=withParents(initial.paths);
      const categories=withParents((initial.people??[]).flatMap(p=>p.topics));
      const topic=select([['','All topics'],...paths.map(p=>[p,p])]);
      const category=select([['','All account categories'],...categories.map(p=>[p,p])]);
      const match=select([['branch','Include subtopics'],['exact','Exact paths only']]);
      topic.value=category.value='';match.value='branch';
      const filters=el('details','','agent-filters');
      const filterGrid=el('div','','agent-grid');
      filterGrid.append(field('Account category',category),field('Post topic',topic),field('Match',match));
      filters.append(el('summary','Filter by category or topic'),filterGrid);
      const organizeGoal='Suggest an existing topic for up to five untagged bookmarks. Check saved matches and explain each suggestion. Leave uncertain matches untagged.';
      const originalGoal=goal.value;
      const controls=el('div','','record-actions'),trace=el('div'),output=el('div'),stats=el('div');
      const cancel=button('Cancel',()=>active?.abort());
      const download=button('Export agent log',()=>{});
      cancel.hidden=download.hidden=true;
      const organize=button('Organize my saved bookmarks',()=>{scope.value='organize';scopeChanged();});
      function scopeChanged(){
        trace.replaceChildren();output.replaceChildren();stats.replaceChildren();download.hidden=true;
        if(scope.value==='organize'){
          const library=snapshot(),count=untaggedBookmarks(library).length;
          goal.value=organizeGoal;
          filters.hidden=true;
          status.textContent=!library.owner?'No connected account for local bookmarks.':!count?'No untagged bookmarks stored for this account.':!library.paths.length?'Create a post topic in Organize before classifying bookmarks.':
            count+' untagged bookmark'+(count===1?'':'s')+' stored locally. Review each suggestion before applying it.';
        }else{
          filters.hidden=false;
          if(goal.value===organizeGoal)goal.value=originalGoal;
          status.textContent=scope.value==='current'&&!initial.visible?.length?'This view is empty. Choose another search source.':'Using locally stored posts. No X refresh is needed.';
        }
      }
      scope.addEventListener('change',scopeChanged);
      const run=button('Run agent',async()=>{
        if(active)return;
        const option=choices.find(o=>runtimeModelId(o.target)===models.value);
        const target=option?.target;
        if(!goal.value.trim()||!target){status.textContent='Choose a model and enter a goal.';return;}
        if(scope.value==='current'&&!initial.visible?.length){scopeChanged();return;}
        const organizing=scope.value==='organize';
        const library={...snapshot(),scope:organizing?'bookmarks':scope.value,organize:organizing,
          filters:organizing?{}:{topic:topic.value,category:category.value,match:match.value,source:scope.value==='saved'?'saved':'all'}};
        if(scope.value==='current'){library.visible=initial.visible;library.view=initial.view;}
        if(organizing&&(!untaggedBookmarks(library).length||!library.paths.length)){scopeChanged();return;}
        if(library.scope==='bookmarks'&&!library.owner){status.textContent='Connect your X account to identify your local bookmarks.';return;}
        const locked=[run,scope,goal,models,organize,topic,category,match];
        locked.forEach(n=>n.disabled=true);
        download.hidden=true;cancel.hidden=false;
        history.open=false;history.hidden=true;
        output.replaceChildren();trace.replaceChildren();stats.replaceChildren();
        active=new AbortController();
        const signal=AbortSignal.any([active.signal,AbortSignal.timeout(180000)]);
        const log=[];
        const evidence={id:crypto.randomUUID(),startedAt:now(),status:'running',version:extensionApi().runtime?.getManifest?.().version,
          provider:target.provider,model:target.model,goal:goal.value,scope:scope.value,sourceLabel:sources.find(s=>s[0]===scope.value)[1],
          filters:library.filters,schema:schemaFor(library),log,actions:[]};
        download.onclick=()=>exportRun(evidence);
        const record=async action=>{
          evidence.actions.push({...action,at:now()});
          try{await saveEvidence(storage,evidence);if(history.open)await showHistory();}
          catch{status.textContent='Decision applied, but the local log could not be updated. Export the log to keep a copy.';}
        };
        status.textContent='Connecting…';
        try{
          const pattern=permissionFor(target,extensionApi());
          if(pattern&&!await extensionApi().permissions.request({origins:[pattern]}))throw Error('Allow access to the model provider to run the agent.');
          const fresh=await load();
          if(fresh.config.enabled===false)throw Error('AI is disabled.');
          const key=verifyRuntimeModel(option,fresh.config,fresh.keys);
          const answer=await runCurator({library,goal:goal.value,signal,log,
            model:args=>streamModel({...args,target,key,schemaName:'curator'}),
            update:async entry=>{
              status.textContent='Model turn '+entry.step+' of 10 · '+target.model;
              if(entry.result||entry.modelError){
                trace.append(traceRow(entry));
                stats.replaceChildren(scorecard(evidence));
              }
              await saveEvidence(storage,evidence);
            }});
          evidence.status='Completed';evidence.answer=answer;
          review(output,answer,library,snapshot,record);
          status.textContent='Review the results. Expand any step to see the model and tool logs.';
        }catch(error){
          evidence.status=signal.aborted?'Stopped':'Failed';
          evidence.error=signal.aborted?'Stopped · No changes made.':error.message;
          status.textContent=evidence.error;
        }finally{
          evidence.endedAt=now();
          try{await saveEvidence(storage,evidence);}
          catch{status.textContent+=' Could not save history. Export the log now.';}
          stats.replaceChildren(scorecard(evidence));
          active=null;history.hidden=false;
          cancel.hidden=true;download.hidden=!log.length;
          locked.forEach(n=>n.disabled=false);
        }
      },true);
      controls.append(run,cancel,download);
      const grid=el('div','','agent-grid');
      grid.append(field('Search in',scope),field('AI model',models));
      const activity=el('section','','agent-activity');
      activity.append(el('h3','Agent activity'),stats,trace);
      const resultArea=el('div','','agent-results');
      resultArea.append(output,activity);
      scopeChanged();
      body.replaceChildren(history,grid,moreModels(models,choices),filters,field('What would you like to find?',goal),
        organize,el('small','Run sends matching content and prior turns to the selected model. Up to 10 calls may incur charges. Full logs stay in this browser. Review private content before sharing.'),
        controls,status,resultArea);
    }catch(error){
      status.textContent=error.message;
      if(setup)body.replaceChildren(status,button('Set up AI provider',async()=>{
        try{await setup();if(dialog.open)await prepare();}
        catch(failure){status.textContent=failure.message;}
      },true),history);
    }
  }
  await prepare();
}
