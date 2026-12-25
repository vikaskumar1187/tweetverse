// Standard published USD per million text tokens at short context.
// Snapshot: 2026-12-19. Actual bills depend on account, caching and service tier.
export const rateSources = {
  openai: 'https://developers.openai.com/api/docs/pricing',
  gemini: 'https://ai.google.dev/gemini-api/docs/pricing'
};

const published = {
  openai: {
    'gpt-4.1-mini': {input:0.40,output:1.60,cached:0.10,tier:1},
    'gpt-6-luna': {input:0.10, output:0.50, cached:0.01, tier:1},
    'gpt-5.4-nano': {input:0.20, output:1.25, cached:0.02, tier:1},
    'gpt-5.4-mini': {input:0.75, output:4.50, cached:0.075, tier:2},
    'gpt-6.1-terra': {input:1, output:5, cached:0.05, tier:2},
    'gpt-6.2-sol': {input:2, output:10, cached:0.10, tier:3},
    'gpt-6.3-astra': {input:8, output:40, cached:0.40, tier:4}
  },
  gemini: {
    'gemini-2.5-flash-lite': {input:0.10, output:0.40, tier:1}
  }
};

export function publishedRate(provider, model) {
  return published[provider]?.[model] ?? null;
}

export const capabilityNames = {1:'Focused / economical',2:'General purpose',3:'Advanced reasoning',4:'Flagship reasoning'};

export function modelMetadata(provider, model) {
  const rate=publishedRate(provider,model.id);
  const input=provider==='ollama'?0:rate?.input??model.inputRate??null;
  const output=provider==='ollama'?0:rate?.output??model.outputRate??null;
  const tier=rate?.tier??model.tier??null;
  return {...model,inputRate:input,outputRate:output,tier,
    estimate:input===null||output===null?null:(input*1000+output*300)/1_000_000,
    rateSource:provider==='ollama'?'Local compute':rate?'Published standard rates':provider==='openrouter'&&input!==null&&output!==null?'Live provider rates':'Unknown'};
}

export function sortModels(models, order='cost-asc', benchmarks=[]) {
  const [metric,direction]=order.split('-');
  const sign=direction==='desc'?-1:1;
  const score=model=>{
    if(metric==='cost')return model.estimate;
    if(metric==='input')return model.inputRate;
    if(metric==='output')return model.outputRate;
    if(metric==='tier')return model.tier;
    if(metric==='size')return model.sizeBytes;
    if(metric==='success'||metric==='latency'){
      const run=benchmarks.find(run=>run.target.model===model.id);
      if (!run?.cases?.length) return null;
      if(metric==='success'){
        if(run.cases.some(item=>typeof item.grade!=='boolean'))return null;
        return run.cases.filter(item=>item.grade).length/run.cases.length;
      }
      const values=run.cases.map(item=>item.totalMs).filter(Number.isFinite).sort((a,b)=>a-b);
      return values.length?(values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2:null;
    }
    return null;
  };
  return [...models].sort((a,b)=>{
    const left=score(a),right=score(b);
    const knownLeft=Number.isFinite(left),knownRight=Number.isFinite(right);
    if(knownLeft!==knownRight)return knownLeft?-1:1;
    return (knownLeft?sign*(left-right):0)||a.id.localeCompare(b.id);
  });
}
