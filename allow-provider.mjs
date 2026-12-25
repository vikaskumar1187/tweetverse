// Optional, for an unpacked extension when a particular HTTPS provider blocks browser requests.
import {readFile,writeFile} from 'node:fs/promises';
import {customBase} from './ai-config.mjs';
const value=process.argv[2];
if(!value||process.argv.length!==3)throw Error('Supply exactly one HTTPS API base URL.');
const url=new URL(customBase(value));
if(url.protocol!=='https:' || !/^[a-z0-9.-]+$/.test(url.hostname))throw Error('Use a single HTTPS hostname.');
const pattern='https://'+url.hostname+'/*';
const path=new URL('./manifest.json',import.meta.url);
const manifest=JSON.parse(await readFile(path,'utf8'));
if(!manifest.optional_host_permissions.includes(pattern)){
  manifest.optional_host_permissions.push(pattern);
  await writeFile(path,JSON.stringify(manifest,null,2)+'\n');
}
console.log('Optional host added for '+url.hostname+'. Reload this unpacked extension and select Load models to request access.');
