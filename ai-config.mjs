export const providers = {
  openai: {label: 'OpenAI', origin: 'https://api.openai.com', name: 'GPT-6 Luna', model: 'gpt-6-luna'},
  gemini: {label: 'Google Gemini', origin: 'https://generativelanguage.googleapis.com', name: 'Gemini Flash', model: 'gemini-2.5-flash'},
  openrouter: {label: 'OpenRouter', origin: 'https://openrouter.ai', name: 'GPT-4o mini via OpenRouter', model: 'openai/gpt-4o-mini'},
  ollama: {label: 'Ollama', origin: 'http://localhost:11434', name: 'Qwen 2.5 via Ollama', model: 'qwen2.5:3b'}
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
