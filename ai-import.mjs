import {normalizeCredential, validCredential} from './ai-credentials.mjs';
import {providers, validateTarget} from './ai-config.mjs';

export const environmentNames = {
  openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY'
};

export function validSecret(value) {
  return validCredential(value);
}

export function parseImport(text, filename, {maxBytes=256*1024,maxTargets=100}={}) {
  if (new TextEncoder().encode(text).length>maxBytes) throw new Error('Configuration exceeds the supported size.');
  let data;
  if (/\.env(?:\.[^/]+)?$/i.test(filename) || filename === '.env') {
    const values = new Map();
    for (const line of text.split(/\r?\n/u)) {
      const match = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/u);
      if (!match || !Object.values(environmentNames).includes(match[1])) continue;
      const value = match[2].replace(/^(['"])(.*)\1$/u, '$2');
      if (values.has(match[1])) throw new Error('A provider key appears more than once in the file.');
      values.set(match[1], value);
    }
    data = {targets: Object.entries(environmentNames).filter(([, name]) => values.has(name))
      .map(([provider, name]) => ({provider, model: providers[provider].model, displayName: providers[provider].name, apiKey: values.get(name)}))};
  } else {
    try { data = JSON.parse(text); } catch { throw new Error('The configuration is not valid JSON.'); }
    if (data && !Array.isArray(data.targets) && data.provider) data = {targets: [data]};
    if (data && !Array.isArray(data.targets) && !data.provider && typeof data === 'object') {
      const keys = data;
      data = {targets: Object.entries(environmentNames).filter(([,name])=>Object.hasOwn(keys,name))
        .map(([provider,name])=>({provider,model:providers[provider].model,displayName:providers[provider].name,apiKey:keys[name]}))};
    }
  }
  if (!Array.isArray(data?.targets) || !data.targets.length || data.targets.length > maxTargets) throw new Error('Import 1–'+maxTargets+' model targets.');
  const ids = new Set();
  const identities = new Set();
  const targets = [];
  const keys = Object.create(null);
  for (const [index, raw] of data.targets.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid target at row ' + (index + 1) + '.');
    const id = raw.id ?? crypto.randomUUID();
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/u.test(id) || ['constructor','prototype','__proto__','bridge-token'].includes(id) || ids.has(id)) throw new Error('Duplicate or invalid model ID.');
    ids.add(id);
    const target = validateTarget({id, provider: raw.provider, model: raw.model,
      displayName: raw.displayName ?? raw.model, baseUrl: raw.baseUrl,providerName:raw.providerName});
    const identity = [target.provider, target.model, target.baseUrl ?? '', target.displayName.toLowerCase()].join('|');
    if (identities.has(identity)) throw new Error('Duplicate model configuration in import.');
    identities.add(identity);
    if (raw.apiKeyEnv !== undefined) {
      if (!environmentNames[target.provider] || raw.apiKeyEnv !== environmentNames[target.provider] || raw.apiKey !== undefined) throw new Error('Use the supported environment variable for this provider.');
      target.credentialSource = 'environment';
    } else if (raw.apiKey !== undefined) {
      if (target.provider === 'ollama' || !validSecret(normalizeCredential(raw.apiKey))) throw new Error('Invalid credential at row ' + (index + 1) + '.');
      keys[id] = normalizeCredential(raw.apiKey);
    }
    targets.push(target);
  }
  const defaultId = data.defaultId ?? data.default;
  if (defaultId !== undefined && !ids.has(defaultId)) throw new Error('The default target is not in this import.');
  return {targets, keys, defaultId, autoTag: typeof data.autoTag === 'boolean' ? data.autoTag : undefined,
    ...(typeof data.enabled==='boolean'?{enabled:data.enabled}:{})};
}

export function applyImport(config, credentials, imported, replace) {
  if (replace) {
    config.targets = [];
    for (const id of Object.keys(credentials)) if (id !== 'bridge-token') delete credentials[id];
    config.defaultId = '';
  }
  for (const target of imported.targets) {
    const existing = config.targets.find(item => item.id === target.id ||
      (item.provider === target.provider && item.model === target.model && item.baseUrl === target.baseUrl && item.displayName === target.displayName));
    if (existing && existing.id !== target.id) throw new Error('A matching target already exists. Edit it or import with its existing ID.');
    if (existing && (existing.provider !== target.provider || existing.baseUrl!==target.baseUrl)) delete credentials[target.id];
    if (target.credentialSource === 'environment' || target.provider === 'ollama') delete credentials[target.id];
    else if (Object.hasOwn(imported.keys, target.id)) credentials[target.id] = imported.keys[target.id];
    config.targets = existing ? config.targets.map(item => item.id === target.id ? target : item) : [...config.targets, target];
  }
  config.defaultId = imported.defaultId ?? (config.defaultId || config.targets[0]?.id || '');
  if (imported.autoTag !== undefined) config.autoTag = imported.autoTag;
  if (imported.enabled !== undefined) config.enabled = imported.enabled;
}
