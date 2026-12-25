export const providers = {
  openai: {label: 'OpenAI', origin: 'https://api.openai.com', name: 'GPT-6 Luna', model: 'gpt-6-luna'},
  gemini: {label: 'Google Gemini', origin: 'https://generativelanguage.googleapis.com', name: 'Gemini Flash', model: 'gemini-2.5-flash'},
  openrouter: {label: 'OpenRouter', origin: 'https://openrouter.ai', name: 'GPT-4o mini via OpenRouter', model: 'openai/gpt-4o-mini'},
  custom: {label:'Custom · OpenAI compatible',origin:'http://127.0.0.1:1234/v1',name:'Custom model',model:'local-model'},
  ollama: {label: 'Ollama · local', origin: 'http://localhost:11434', name: 'Qwen 2.5 via Ollama', model: 'qwen2.5:3b'}
};

export const configKey = 'ai:config';
export const credentialsKey = 'ai:credentials';

export function validateTarget(values) {
  const provider = values.provider;
  if (!Object.hasOwn(providers, provider)) throw new Error('Choose a provider.');
  if (typeof values.displayName !== 'string' || typeof values.model !== 'string') throw new Error('Enter the model name and ID.');
  const displayName = values.displayName.trim();
  const model = values.model.trim();
  if (!displayName || displayName.length > 80) throw new Error('Enter a display name of 1–80 characters.');
  if (!/^[\w][\w./:@-]{0,159}$/u.test(model) || (provider === 'gemini' && !/^[\w.-]+$/u.test(model))) {
    throw new Error('Enter the provider’s model ID.');
  }
  const target = {id: values.id, displayName, provider, model};
  if(provider==='custom'){
    target.baseUrl=customBase(values.baseUrl);
    if(typeof values.providerName==='string'&&values.providerName.trim())
      target.providerName=values.providerName.trim().slice(0,60);
  }
  if (provider === 'ollama') {
    let url;
    try { url = new URL(values.baseUrl); } catch { throw new Error('Enter an Ollama server URL.'); }
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Use a loopback HTTP origin such as http://localhost:11434.');
    }
    target.baseUrl = url.origin;
  }
  return target;
}

export function targetOrigin(target) {
  return target.baseUrl ?? providers[target.provider].origin;
}

export function customBase(value){
  let url;
  try{url=new URL(value);}catch{throw Error('Enter an API base URL, including the API version path.');}
  const local=['localhost','127.0.0.1'].includes(url.hostname);
  if((url.protocol!=='https:' && !(local&&url.protocol==='http:')) ||
     url.username || url.password || url.search || url.hash || /[*]/.test(url.hostname))
    throw Error('Use HTTPS or local HTTP, without credentials, query strings or fragments.');
  if(/\/(models|chat\/completions)\/?$/.test(url.pathname))
    throw Error('Use the API base URL, without /models or /chat/completions.');
  return url.origin+(url.pathname==='/'?'/v1':url.pathname.replace(/\/+$/,''));
}

export function keyOptional(target){
  if(target.provider==='ollama')return true;
  return target.provider==='custom' && ['localhost','127.0.0.1'].includes(new URL(customBase(target.baseUrl)).hostname);
}

export function providerLabel(target){
  if(target.provider!=='custom')return providers[target.provider].label;
  return [target.providerName,new URL(target.baseUrl).host].filter(Boolean).join(' · ');
}

export function permissionFor(target,api){
  const origin=new URL(target.credentialSource==='environment'?'http://127.0.0.1:43127':targetOrigin(target));
  const pattern=origin.protocol+'//'+origin.hostname+'/*';
  if(target.provider==='custom' && !api.runtime?.getManifest?.().optional_host_permissions?.includes(pattern))return null;
  return pattern;
}
