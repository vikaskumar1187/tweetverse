import {environmentNames} from './ai-import.mjs';

export async function checkEnvironment(token, permissions, interactive, fetcher=fetch) {
  if(!token) throw Error('Pair this browser once to check your Mac’s environment.');
  const access={origins:['http://127.0.0.1/*']};
  const allowed=interactive ? await permissions.request(access) : await permissions.contains?.(access);
  if(!allowed) throw Error('Choose Check Mac environment and allow access to the local companion.');
  let response;
  try{
    response=await fetcher('http://127.0.0.1:43127/ai/status',{
      method:'POST',headers:{'X-Tweetverse':'ai-bridge',Authorization:'Bearer '+token},
      redirect:'error',credentials:'omit',signal:AbortSignal.timeout(4000)
    });
  }catch{throw Error('Companion offline. Run node companion/server.mjs from the repo, then check again.');}
  if(response.status===403) throw Error('Pairing failed. Check your pairing token and restart the updated companion.');
  if(!response.ok) throw Error('Restart the updated companion, then check again.');
  const {available}=await response.json();
  if(!Object.keys(environmentNames).every(p=>typeof available?.[p]==='boolean'))
    throw Error('Unexpected status response. Restart the updated companion.');
  return Object.fromEntries(Object.keys(environmentNames).map(p=>[p,available[p]]));
}

// Only called during an explicit provider export. Never persist this temporary copy.
export async function portableProviders({config,keys},status,fetcher=fetch){
  const {keyOptional}=await import('./ai-config.mjs');
  const {credentialFor,validCredential}=await import('./ai-credentials.mjs');
  const providers=new Set();
  for(const t of config.targets){
    if(t.credentialSource==='environment')providers.add(t.provider);
    else if(!keyOptional(t)&&!credentialFor(t,keys))throw Error('No saved key for '+t.displayName+'. Connect it before exporting.');
  }
  if(!providers.size)return {config,keys};
  if(!keys['bridge-token'])throw Error('Pair your Mac in Connections before exporting environment keys.');
  status.textContent='In the companion Terminal, type EXPORT within 60 seconds to include '+[...providers].join(', ')+' keys.';
  let response;
  try{
    response=await fetcher('http://127.0.0.1:43127/ai/backup-keys',{
      method:'POST',headers:{'Content-Type':'application/json','X-Tweetverse':'ai-bridge',Authorization:'Bearer '+keys['bridge-token']},
      body:JSON.stringify({providers:[...providers]}),credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(65000)
    });
  }catch{throw Error('Start the updated companion in Terminal with node companion/server.mjs and retry.');}
  if(response.status===409)throw Error('Missing Mac API key. Check Connections before exporting.');
  if(response.status===412)throw Error('Export cancelled. Run the companion in Terminal and type EXPORT when prompted.');
  if(!response.ok)throw Error('Restart the updated companion and verify pairing in Connections. No backup created.');
  const supplied=(await response.json()).keys;
  const credentials={...keys};
  const targets=config.targets.map(t=>{
    if(t.credentialSource!=='environment')return t;
    if(!validCredential(supplied?.[t.provider]))throw Error('Missing provider key. No backup created.');
    credentials[t.id]=supplied[t.provider];
    const direct={...t};
    delete direct.credentialSource;
    delete direct.verifiedAt;
    return direct;
  });
  return {config:{...config,targets},keys:credentials};
}
