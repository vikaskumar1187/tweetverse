import {targetOrigin} from './ai-config.mjs';
import {requireCredential} from './ai-credentials.mjs';
import {listModels} from './ai-models.mjs';

const storageKey = 'ai:model-catalogues';
const pending = new Map();

export async function catalogueId(target, credential) {
  const key = requireCredential(target, credential);
  const scope = JSON.stringify([target.provider,targetOrigin(target),target.credentialSource??'stored',key]);
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export async function readCatalogue(storage,target,credential) {
  const id=await catalogueId(target,credential);
  const saved=(await storage.get(storageKey))[storageKey]??{};
  const entry=saved[id];
  if(Array.isArray(entry?.models)&&entry.models.length)return entry;
  const portable=(await storage.get('ai:portable-catalogues'))['ai:portable-catalogues']??{};
  const imported=portable[JSON.stringify([target.provider,targetOrigin(target)])];
  return Array.isArray(imported?.models)&&imported.models.length?{...imported,imported:true}:null;
}

export async function loadCatalogue(storage,target,credential,{refresh=false,fetchModels=listModels}={}) {
  const id=await catalogueId(target,credential);
  if(!refresh){
    const saved=await readCatalogue(storage,target,credential);
    if(saved)return {...saved,cached:true};
  }
  if(pending.has(id))return pending.get(id);
  const result=(async()=>{
    const models=await fetchModels(target,credential);
    if(!models.length)throw Error('No compatible models returned. Choose a custom model ID or check provider access.');
    const entry={models,savedAt:new Date().toISOString(),scope:JSON.stringify([target.provider,targetOrigin(target)])};
    await navigator.locks.request('tweetverse-ai-catalogue',async()=>{
      const current=(await storage.get(storageKey))[storageKey]??{};
      const entries=Object.entries({...current,[id]:entry})
        .sort((a,b)=>b[1].savedAt.localeCompare(a[1].savedAt)).slice(0,20);
      await storage.set({[storageKey]:Object.fromEntries(entries)});
    });
    return {...entry,cached:false};
  })();
  pending.set(id,result);
  try{return await result;}finally{pending.delete(id);}
}
