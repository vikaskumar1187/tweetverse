import {keyOptional} from './ai-config.mjs';
// Credential normalization is deliberately local; never log the original value.
export function normalizeCredential(value) {
  if (typeof value !== 'string') return '';
  let secret = value.trim();
  const quoted = secret.match(/^(['"])(.*)\1$/u);
  if (quoted) secret = quoted[2].trim();
  secret = secret.replace(/^Bearer\s+/iu, '');
  return secret.trim();
}

export function validCredential(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 &&
    !/[^\x21-\x7e]/u.test(value) && !/^(['"]|<|\$|YOUR_|REPLACE_|PASTE_)/iu.test(value);
}

export function credentialFor(target, keys) {
  if (target.provider === 'ollama') return '';
  const bridge = target.credentialSource === 'environment';
  const value = normalizeCredential(keys?.[bridge ? 'bridge-token' : target.id]);
  if (!validCredential(value)) return '';
  return value;
}

export function requireCredential(target, value) {
  if (target.provider === 'ollama') return '';
  const normalized = normalizeCredential(value);
  if (!normalized && keyOptional(target))return '';
  if (!validCredential(normalized)) throw Error(target.credentialSource === 'environment' ?
    'Configure the local bridge pairing token in AI Providers.' : 'Enter a valid provider API key in AI Providers.');
  return normalized;
}
