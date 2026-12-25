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
