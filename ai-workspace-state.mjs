export const modelSessionId=target=>JSON.stringify([target.id,target.provider,target.model]);

export function openWorkspace(saved,tweet){
  if(saved?.tweet!==tweet)return {version:2,tweet,sessions:{},runs:[]};
  if(saved.version===2)return {...saved,sessions:saved.sessions??{},runs:saved.runs??[]};
  // Historical results without model attribution remain readable but aren't reused as another model's context.
  return {version:2,tweet,sessions:{},runs:[],legacy:saved};
}

export function modelSession(workspace,target){
  const id=modelSessionId(target);
  return workspace.sessions[id]??={history:[]};
}

export function recordRun(workspace,target,run){
  workspace.runs.unshift({...run,target:{id:target.id,provider:target.provider,model:target.model,displayName:target.displayName},at:new Date().toISOString()});
  workspace.runs=workspace.runs.slice(0,100);
}
