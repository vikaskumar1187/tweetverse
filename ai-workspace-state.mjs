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
}

// One active conversation per tweet. Analyses remain independent per model.
export function conversationFor(workspace, target) {
  if (!workspace.conversation) {
    const session=modelSession(workspace,target);
    workspace.conversation={
      analysis: session.analysis,
      history: (session.history ?? []).map(turn=>({...turn,model:target.model,provider:target.provider})),
      outcome: session.outcome
    };
  }
  return workspace.conversation;
}

export function startConversation(workspace, analysis) {
  workspace.conversation={analysis,history:[]};
  return workspace.conversation;
}
