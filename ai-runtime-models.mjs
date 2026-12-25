import {readCatalogue} from './ai-catalog-cache.mjs';
import {credentialFor} from './ai-credentials.mjs';
import {providerLabel, keyOptional, targetOrigin, validateTarget} from './ai-config.mjs';
import {modelMetadata, sortModels} from './ai-model-rates.mjs';

export const runtimeModelId = target => JSON.stringify([target.id, target.model]);

export async function runtimeModels(storage, config, keys) {
  const sources = config.targets.filter(target => keyOptional(target) || credentialFor(target, keys));
  const options = sources.map(source => ({source, target: source}));
  const scopes = new Map();
  for (const source of sources) {
    const scope = JSON.stringify([source.provider, targetOrigin(source), source.credentialSource, credentialFor(source, keys)]);
    if (!scopes.has(scope)) scopes.set(scope, []);
    scopes.get(scope).push(source);
  }
  for (const group of scopes.values()) {
    const source = group.find(item => item.id === config.defaultId) ?? group[0];
    const catalogue = await readCatalogue(storage, source, credentialFor(source, keys));
    const savedModels = new Set(group.map(item => item.model));
    const models = sortModels((catalogue?.models ?? []).map(item => modelMetadata(source.provider, item)));
    for (const model of models) {
      if (savedModels.has(model.id)) continue;
      try {
        const target = {...source, ...validateTarget({...source, model: model.id, displayName: model.name?.slice(0,80) || model.id.slice(0,80)})};
        options.push({source, target});
        savedModels.add(model.id);
      } catch {
        // Ignore malformed imported catalogue entries.
      }
    }
  }
  return options;
}

export function runtimeModelLabel({target,source}, defaultId, defaultModel) {
  const prefix = target.id === defaultId && target.model === defaultModel ? 'Default · ' : '';
  return prefix + providerLabel(target) + ' · ' + target.model + (source?.displayName && source.displayName!==target.model ? ' · ' + source.displayName : '');
}

export function verifyRuntimeModel(option, config, keys) {
  const source = config.targets.find(item => item.id === option.source.id);
  if (!source || JSON.stringify(source) !== JSON.stringify(option.source)) throw Error('Model configuration changed. Reopen the AI workspace.');
  if (!keyOptional(source) && !credentialFor(source, keys)) throw Error('Configure the provider credential in AI Providers.');
  return credentialFor(source, keys);
}
