import {providers,targetOrigin,validateTarget} from './ai-config.mjs';
import {environmentNames,parseImport} from './ai-import.mjs';
import {credentialFor} from './ai-credentials.mjs';
import {readCatalogue} from './ai-catalog-cache.mjs';

export const portableKey='ai:portable-catalogues';
export const maxBackupFileBytes=6*1024*1024;
const maxPlaintextBytes=4*1024*1024-16;
const maxTargets=1000;
export const scopeFor=target=>JSON.stringify([target.provider,targetOrigin(target)]);

function safeCatalogue(entry) {
  if(!Array.isArray(entry?.models)||entry.models.length>10000)throw Error('Invalid model catalogue.');
  const models=entry.models.map(item=>{
    if(typeof item?.id!=='string'||!/^[\w][\w./:@-]{0,159}$/u.test(item.id))throw Error('Invalid catalogue model ID.');
    const safe={id:item.id,name:typeof item.name==='string'?item.name.slice(0,200):item.id};
    for(const field of ['inputRate','outputRate','sizeBytes','tier'])if(Number.isFinite(item[field])&&item[field]>=0)safe[field]=item[field];
    return safe;
  });
  return {models,savedAt:typeof entry.savedAt==='string'&&Number.isFinite(Date.parse(entry.savedAt))?entry.savedAt:new Date().toISOString()};
}

export async function exportBackup(storage,config,keys){
  const saved=(await storage.get(portableKey))[portableKey]??{};
  const catalogues={};
  function addCatalogue(scope,entry){
    const incoming=safeCatalogue(entry);
    const previous=catalogues[scope];
    if(!previous){catalogues[scope]=incoming;return;}
    const [older,newer]=previous.savedAt<=incoming.savedAt?[previous,incoming]:[incoming,previous];
    catalogues[scope]=safeCatalogue({savedAt:newer.savedAt,models:[...new Map([...older.models,...newer.models].map(model=>[model.id,model])).values()]});
  }
  for(const [scope,entry] of Object.entries(saved))addCatalogue(scope,entry);
  const cache=(await storage.get('ai:model-catalogues'))['ai:model-catalogues']??{};
  for(const entry of Object.values(cache)){
    if(typeof entry.scope==='string')addCatalogue(entry.scope,entry);
  }
  const targets=config.targets.map(target=>{
    const result=validateTarget(target);
    if(target.credentialSource==='environment')result.apiKeyEnv=environmentNames[target.provider];
    return result;
  });
  for(const target of config.targets){
    const credential=credentialFor(target,keys);
    if(!credential&&target.provider!=='ollama')continue;
    const entry=await readCatalogue(storage,target,credential);
    if(entry)addCatalogue(scopeFor(target),entry);
  }
  const backup={format:'tweetverse-ai-backup',version:1,targets,defaultId:config.defaultId||undefined,autoTag:config.autoTag,enabled:config.enabled,
    catalogues:Object.entries(catalogues).map(([scope,entry])=>({scope,...safeCatalogue(entry)}))};
  if(targets.length>maxTargets||backup.catalogues.length>maxTargets||new TextEncoder().encode(JSON.stringify(backup,null,2)).length>maxBackupFileBytes)throw Error('Backup exceeds the supported export size. Remove unused model catalogues before exporting.');
  return backup;
}

export function parseBackup(text){
  let raw;
  try{raw=JSON.parse(text);}catch{return null;}
  if(raw?.format!=='tweetverse-ai-backup')return null;
  if(raw.version!==1||!Array.isArray(raw.targets)||raw.targets.length>maxTargets||!Array.isArray(raw.catalogues)||raw.catalogues.length>maxTargets)throw Error('Unsupported backup format.');
  const config=raw.targets.length?parseImport(JSON.stringify({targets:raw.targets,defaultId:raw.defaultId,autoTag:raw.autoTag,enabled:raw.enabled}),'backup.json',{maxBytes:maxBackupFileBytes,maxTargets}):{targets:[],keys:{},autoTag:typeof raw.autoTag==='boolean'?raw.autoTag:undefined,enabled:typeof raw.enabled==='boolean'?raw.enabled:undefined};
  const catalogues={};
  for(const entry of raw.catalogues){
    let provider,origin;
    try{[provider,origin]=JSON.parse(entry.scope);}catch{throw Error('Invalid catalogue scope.');}
    if(!Object.hasOwn(providers,provider))throw Error('Unknown backup provider.');
    const target=validateTarget({id:'backup',provider,model:providers[provider].model,displayName:providers[provider].name,baseUrl:origin});
    if(scopeFor(target)!==entry.scope)throw Error('Invalid backup endpoint.');
    catalogues[entry.scope]=safeCatalogue(entry);
  }
  const restored={config,catalogues};
  if(raw.bridgeToken!==undefined){
    if(typeof raw.bridgeToken!=='string'||raw.bridgeToken.length<32||raw.bridgeToken.length>4096||/[^\x21-\x7e]/u.test(raw.bridgeToken))throw Error('Invalid bridge credential.');
    restored.bridgeToken=raw.bridgeToken;
  }
  return restored;
}

const encryptedFormat='tweetverse-ai-encrypted-backup';
const iterations=600000;
const encode=bytes=>btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(''));
const decode=value=>Uint8Array.from(atob(value),character=>character.charCodeAt(0));

async function passwordKey(password,salt,usage){
  if(typeof password!=='string'||password.length<12||password.length>1024)throw Error('Use a backup password of at least 12 characters.');
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations,hash:'SHA-256'},material,
    {name:'AES-GCM',length:256},false,[usage]);
}

export async function exportWithCredentials(storage,config,keys){
  const backup=await exportBackup(storage,config,keys);
  for(const target of backup.targets){
    const original=config.targets.find(item=>item.id===target.id);
    if(original?.credentialSource==='environment'||target.provider==='ollama')continue;
    const secret=credentialFor(original,keys);
    if(secret)target.apiKey=secret;
  }
  if(typeof keys['bridge-token']==='string'&&keys['bridge-token'])backup.bridgeToken=keys['bridge-token'];
  if(new TextEncoder().encode(JSON.stringify(backup,null,2)).length>maxBackupFileBytes)throw Error('Backup exceeds the supported file size.');
  return backup;
}

export async function exportEncryptedBackup(storage,config,keys,password){
  const backup=await exportWithCredentials(storage,config,keys);
  const plaintext=new TextEncoder().encode(JSON.stringify(backup));
  if(plaintext.length>maxPlaintextBytes)throw Error('Encrypted backup exceeds the supported export size. Remove unused model catalogues before exporting.');
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await passwordKey(password,salt,'encrypt');
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plaintext);
  return {format:encryptedFormat,version:1,kdf:'PBKDF2-SHA256',iterations,cipher:'AES-256-GCM',salt:encode(salt),iv:encode(iv),ciphertext:encode(new Uint8Array(ciphertext))};
}

export function encryptedBackupEnvelope(text){
  try{const raw=JSON.parse(text);return raw?.format===encryptedFormat?raw:null;}catch{return null;}
}

export async function decryptBackup(envelope,password){
  if(envelope.version!==1||envelope.iterations!==iterations||envelope.kdf!=='PBKDF2-SHA256'||envelope.cipher!=='AES-256-GCM')throw Error('Unsupported encrypted backup.');
  let raw;
  try{
    const salt=decode(envelope.salt),iv=decode(envelope.iv),ciphertext=decode(envelope.ciphertext);
    if(salt.length!==16||iv.length!==12||ciphertext.length<16||ciphertext.length>4*1024*1024)throw Error('Invalid encrypted backup.');
    const key=await passwordKey(password,salt,'decrypt');
    raw=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},key,ciphertext)));
  }catch{throw Error('Could not unlock backup. Check the password or file integrity.');}
  const restored=parseBackup(JSON.stringify(raw));
  if(!restored)throw Error('Invalid backup contents.');
  restored.encrypted=true;
  return restored;
}
