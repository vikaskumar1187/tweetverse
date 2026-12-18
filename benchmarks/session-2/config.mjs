import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {validateTarget,providers} from '../../ai-config.mjs';
import {requireCredential} from '../../ai-credentials.mjs';
import {listModels} from '../../ai-models.mjs';

const defaults = {
  openai: ['gpt-6-luna', 'gpt-6.3-astra'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  openrouter: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash-lite'],
  ollama: ['qwen2.5:3b', 'llama3.2:3b']
};

const help = `Tweetverse Session 2 benchmark (Node.js 22+)

  node benchmarks/session-2/run.mjs
  node benchmarks/session-2/run.mjs --config benchmarks/session-2/config.example.json
  node benchmarks/session-2/run.mjs --list-models openai
  node benchmarks/session-2/run.mjs --mode chat --output ./my-run

Options:
  --config FILE        JSON configuration, see config.schema.json
  --list-models NAME   Discover compatible model IDs; no benchmark requests
  --mode MODE          analysis, chat, or topic
  --output DIR         New output directory
  --help               Show usage

Environment:
  OPENAI_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY
  OLLAMA_BASE_URL (default http://localhost:11434; no API key)
  BENCHMARK_PROVIDERS=openai,openai
  BENCHMARK_MODEL_1=gpt-6-luna
  BENCHMARK_MODEL_2=gpt-6.3-astra
  BENCHMARK_MODE=analysis
  BENCHMARK_OUTPUT_DIR=./my-run

Credentials are read from environment variables. Do not put secrets in JSON.
Two distinct model IDs are required; the providers may be the same.
`;

function targetFor(item, env) {
  const {provider,model,apiKeyEnv,baseUrl}=item;
  if (typeof provider!=='string'||!Object.hasOwn(defaults,provider)) throw Error('Choose a supported provider: openai, gemini, openrouter or ollama.');
  if(typeof model!=='string'||!model.trim())throw Error('Each target needs an exact model ID string.');
  if (apiKeyEnv!==undefined && (typeof apiKeyEnv!=='string'||!/^[A-Z_][A-Z0-9_]*$/.test(apiKeyEnv))) throw Error('apiKeyEnv must be an environment variable name.');
  if(baseUrl!==undefined&&typeof baseUrl!=='string')throw Error('baseUrl must be a string.');
  if (baseUrl!==undefined && provider!=='ollama') throw Error('baseUrl is only supported for Ollama.');
  if (apiKeyEnv!==undefined && provider==='ollama') throw Error('Ollama uses no API key.');
  const target=validateTarget({id:provider+':'+model,provider,model,displayName:model?.slice(0,80),baseUrl:baseUrl??env.OLLAMA_BASE_URL??providers.ollama.origin});
  const keyName=apiKeyEnv??provider.toUpperCase()+'_API_KEY';
  if(provider!=='ollama'&&!env[keyName])throw Error('Set '+keyName+' in your environment for '+provider+'.');
  let key;
  try{key=requireCredential(target,env[keyName]);}
  catch{throw Error('Set a valid '+keyName+' credential in your environment.');}
  return {target,key};
}

function assertKeys(value, allowed, label) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(key=>!allowed.includes(key))) {
    throw Error('Invalid '+label+' fields. See config.schema.json; credentials must stay in environment variables.');
  }
}

export async function resolveConfig(args=process.argv.slice(2),env=process.env) {
  const {values}=parseArgs({args,options:{help:{type:'boolean'},config:{type:'string'},'list-models':{type:'string'},mode:{type:'string'},output:{type:'string'}}});
  if(values.help){console.log(help);return null;}
  if(values['list-models']){
    const provider=values['list-models'];
    if(!Object.hasOwn(defaults,provider))throw Error('Choose openai, gemini, openrouter or ollama.');
    const {target,key}=targetFor({provider,model:defaults[provider][0]},env);
    console.log(JSON.stringify(await listModels(target,key),null,2));
    return null;
  }
  let config;
  if(values.config){
    const content=await readFile(values.config,'utf8');
    try{config=JSON.parse(content);}catch{throw Error('Configuration file is not valid JSON. See config.example.json.');}
    assertKeys(config,['$schema','targets','mode','outputDirectory'],'config');
    if(!Array.isArray(config.targets)||config.targets.length!==2)throw Error('Configure exactly two targets.');
    for(const item of config.targets)assertKeys(item,['provider','model','apiKeyEnv','baseUrl'],'target');
  }else{
    const selection=(env.BENCHMARK_PROVIDERS??'openai,openai').split(',').map(value=>value.trim());
    if(selection.length!==2||selection.some(provider=>!Object.hasOwn(defaults,provider)))throw Error('Choose exactly two supported providers.');
    config={targets:selection.map((provider,index)=>{
      const prefix=provider.toUpperCase();
      const repeat=index===1&&provider===selection[0];
      return {provider,model:env['BENCHMARK_MODEL_'+(index+1)]??env[prefix+(repeat?'_MODEL_2':'_MODEL')]??defaults[provider][repeat?1:0]};
    })};
  }
  const mode=values.mode??env.BENCHMARK_MODE??config.mode??'analysis';
  if(!['analysis','chat','topic'].includes(mode))throw Error('Choose analysis, chat or topic.');
  const outputDirectory=values.output??env.BENCHMARK_OUTPUT_DIR??config.outputDirectory;
  if(outputDirectory!==undefined&&(typeof outputDirectory!=='string'||!outputDirectory.trim()))throw Error('Choose a nonempty output directory.');
  const targets=config.targets.map(item=>targetFor(item,env));
  if(targets[0].target.provider===targets[1].target.provider&&targets[0].target.model===targets[1].target.model)throw Error('Choose two distinct model IDs.');
  return {targets,mode,outputDirectory};
}
