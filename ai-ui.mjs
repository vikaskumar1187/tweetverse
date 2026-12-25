import {moreModels} from './ai-more-models.mjs';
import {checkEnvironment,portableProviders} from './ai-environment.mjs';
import {openCatchup} from './catchup-ui.mjs';
import {openCurator} from './curator-ui.mjs';
import {createRunTrace,downloadEvidence} from './ai-run-trace.mjs';
import {runtimeModels, runtimeModelId, runtimeModelLabel, verifyRuntimeModel} from './ai-runtime-models.mjs';
import {openWorkspace,modelSession,recordRun,conversationFor,startConversation} from './ai-workspace-state.mjs';
import {exportWithCredentials, parseBackup, portableKey, scopeFor, exportEncryptedBackup, encryptedBackupEnvelope, decryptBackup, maxBackupFileBytes} from './ai-backup.mjs';
import {readCatalogue, loadCatalogue} from './ai-catalog-cache.mjs';
import {normalizeCredential, credentialFor, requireCredential} from './ai-credentials.mjs';
import {modelMetadata, sortModels, capabilityNames} from './ai-model-rates.mjs';
import {modelPresets} from './ai-models.mjs';
import {createBenchmark} from './benchmark-ui.mjs';
import {parseImport, applyImport, validSecret, environmentNames} from './ai-import.mjs';
import {element as el,getCatalogueData} from './catalog.mjs';
import {extensionApi} from './webextension.mjs';
import {childPath, withParents} from './topics.mjs';
import {configKey, credentialsKey, providers, targetOrigin, validateTarget, providerLabel, keyOptional, permissionFor} from './ai-config.mjs';
import {analyzeTweet, equivalentTopics, testConnection} from './ai-analysis.mjs';

const api = extensionApi();
const storage = api.storage.local;

function button(text, handler, primary = false) {
  const node = el('button', text, primary ? '' : 'secondary');
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

function field(text, control) {
  const label = el('label', text);
  label.append(control);
  return label;
}

function input(type, value = '') {
  const node = el('input');
  node.type = type;
  node.value = value;
  return node;
}

function status() {
  const node = el('p', '', 'ai-status');
  node.setAttribute('role', 'status');
  return node;
}

function panel(id, title) {
  const dialog = el('dialog', '', 'ai-dialog');
  const heading = el('h2', title);
  heading.id = id;
  dialog.setAttribute('aria-labelledby', id);
  const header = el('header', '', 'ai-header');
  header.append(heading, button('Close', () => dialog.close()));
  const body = el('div', '', 'ai-body');
  dialog.append(header, body);
  document.body.append(dialog);
  return {dialog, body};
}

async function load() {
  const saved = await storage.get([configKey, credentialsKey]);
  return {config: saved[configKey] ?? {version: 1, defaultId: '', targets: []}, keys: saved[credentialsKey] ?? {}};
}

function save(update,catalogueUpdate) {
  return navigator.locks.request('tweetverse-ai-config', async () => {
    const {config, keys} = await load();
    update(config, keys);
    const changes={[configKey]:config,[credentialsKey]:keys};
    if(catalogueUpdate)return navigator.locks.request('tweetverse-ai-catalogue',async()=>{
      const existing=(await storage.get(portableKey))[portableKey]??{};
      changes[portableKey]=catalogueUpdate(existing);
      await storage.set(changes);
    });
    await storage.set(changes);
  });
}

function changeTopic(recordId, path, {parent, undo, signal, replace} = {}) {
  return navigator.locks.request('tweetverse-catalog', async () => {
    const data = await getCatalogueData(storage);
    signal?.throwIfAborted();
    const key = 'post:' + recordId;
    const record = data[key];
    if (!record) throw new Error('This tweet is no longer available.');
    const paths = withParents([...(data['post-topics'] ?? []), ...Object.entries(data)
      .filter(([id]) => id.startsWith('post:')).flatMap(([, post]) => post.topics ?? [])]);
    const topics = record.topics ?? [];
    const creating = parent !== undefined;
    if (undo) {
      await storage.set({[key]: {...record, topics: topics.filter(topic => topic !== path)}});
      return {};
    }
    if (creating) {
      const matches = equivalentTopics(paths, path);
      if (matches.length) return {matches};
      if (parent && !paths.includes(parent)) throw new Error('The parent topic changed. Analyze again.');
    } else if (!paths.includes(path)) throw new Error('This topic changed. Analyze again.');
    const added = !topics.includes(path);
    if (!added && !replace) return {};
    const updated = topics.filter(topic => topic !== replace || topic === path);
    if (added) updated.push(path);
    const changes = {[key]: {...record, topics: updated}};
    if (creating) changes['post-topics'] = [...(data['post-topics'] ?? []), path];
    await storage.set(changes);
    return {added};
  });
}

export function createAiWorkspace(getPaths) {
  const settingsPanel = panel('ai-settings-title', 'AI Providers');
  const analyzer = panel('ai-analysis-title', 'Tweet workspace');
  analyzer.dialog.classList.add('ai-workspace');
  const benchmarkPanel = panel('ai-benchmark-title', 'Compare models');
  const benchmark = createBenchmark({...benchmarkPanel, load, api, button, field, status});
  let settingsVersion = 0;
  settingsPanel.dialog.addEventListener('close',()=>{
    if(!settingsPanel.dialog.open){
      settingsVersion++;
      settingsPanel.body.replaceChildren();
      detected={};
    }
  });
  let active;
  let opening=false;
  analyzer.dialog.addEventListener('close', () => {
    if (!analyzer.dialog.open) active?.abort();
  });

  let detected={};
  async function settings(id, page='models', preferredProvider) {
    const {dialog, body} = settingsPanel;
    if (!dialog.open) dialog.showModal();
    const version = ++settingsVersion;
    const {config, keys} = await load();
    if (version !== settingsVersion || !dialog.open) return;
    if(id === undefined) id=config.defaultId || config.targets[0]?.id;
    const selected = config.targets.find(target => target.id === id);
    if(page==='start')page=selected?'models':'environment';
    const layout = el('div', '', 'ai-settings-layout');
    const sidebar = el('div', '', 'ai-sidebar');
    const search = input('search');
    search.placeholder = 'Name, provider, or model ID';
    const list = el('div', '', 'ai-targets');
    function listModels() {
      const query = search.value.trim().toLowerCase();
      const models = config.targets.filter(target => [target.displayName, providerLabel(target), target.model]
        .join(' ').toLowerCase().includes(query));
      list.replaceChildren(...models.map(target => {
        const row = button(target.displayName, () => showSettings(target.id));
        if (target.id === id) row.setAttribute('aria-current', 'true');
        if (config.defaultId === target.id) row.append(el('span', 'Default', 'ai-badge'));
        row.append(el('small', providerLabel(target) + ' · ' + target.model));
        row.append(el('small', keyOptional(target) ? 'Local model' : target.credentialSource === 'environment' ? 'Environment credential' : keys[target.id] ? 'Key configured' : 'Key required'));
        return row;
      }));
      if (!models.length) list.append(el('p', query ? 'No matching models.' : 'No saved models yet.', 'muted'));
    }
    search.addEventListener('input', listModels);
    const pairedProvider=keys['bridge-token'] && (selected?.credentialSource==='environment'?selected.provider:
      config.targets.find(t=>t.credentialSource==='environment')?.provider);
    sidebar.append(button('Add provider',()=>switchPage('environment')),button('Add model', () => settings(null,'models',pairedProvider||Object.keys(detected).find(p=>detected[p])), true), field('Search saved models', search), list);
    listModels();
    const enabled = input('checkbox');
    enabled.checked = config.enabled ?? true;
    enabled.addEventListener('change', async () => {
      try { await save(current => { current.enabled = enabled.checked; }); }
      catch { enabled.checked = !enabled.checked; }
    });
    sidebar.prepend(field('Enable AI features', enabled));
    const freshInstall=!config.targets.length&&!keys['bridge-token'];
    const importer = el('details', '', 'ai-import');
    importer.open=true;
    importer.append(el('summary', 'Restore a backup'));
    function formatPicker(){
      const picker=el('select');
      picker.append(new Option('Encrypted JSON','encrypted'),new Option('Plain JSON','plain'));
      picker.value='encrypted';
      return picker;
    }
    const restoreFormat=formatPicker();
    const restoreChoice=field('Restore from',restoreFormat);
    let configOnly=false;
    const file = input('file');
    file.accept = '.json,.txt,text/plain,application/json';
    const importStatus = status();
    const importPreview = el('div');
    const importPassword=input('password');
    importPassword.autocomplete='new-password';
    const passwordField=field('Backup password (encrypted files only)',importPassword);
    passwordField.hidden=true;
    const unlock=button('Unlock & preview',previewImport);
    unlock.hidden=true;
    let importVersion=0;
    function resetImport(){
      importVersion++;
      importPassword.value=file.value='';
      importStatus.textContent='';
      passwordField.hidden=unlock.hidden=true;
      importPreview.replaceChildren();
    }
    async function previewImport() {
      const request=++importVersion;
      importPreview.replaceChildren();
      importStatus.textContent = '';
      const chosen = file.files?.[0];
      if (!chosen) return;
      try {
        if(chosen.size>maxBackupFileBytes)throw Error('Backup must be under 6 MB.');
        const text=await chosen.text();
        if(request!==importVersion)return;
        const encrypted=encryptedBackupEnvelope(text);
        if(configOnly && encrypted)throw Error('Select Restore a backup to open encrypted JSON.');
        if(!configOnly && Boolean(encrypted)!==(restoreFormat.value==='encrypted')){
          throw Error(encrypted?'This file is encrypted. Choose Encrypted JSON.':'Expected encrypted JSON. For an unencrypted backup, choose Plain JSON.');
        }
        passwordField.hidden=unlock.hidden=!encrypted;
        if(encrypted&&!importPassword.value){importStatus.textContent='Enter the backup password and choose Unlock & preview.';return;}
        const backup=encrypted?await decryptBackup(encrypted,importPassword.value):parseBackup(text);
        if(request!==importVersion||version!==settingsVersion||!dialog.open)return;
        importPassword.value='';
        if(!configOnly && !backup)throw Error('Choose a Tweetverse AI backup. For a model configuration, use Import configuration.');
        if(configOnly && backup)throw Error('Choose Restore a backup to open this file.');
        const imported=backup?.config??parseImport(text,chosen.name);
        passwordField.hidden=unlock.hidden=true;
        if(backup){
          const selectedModel=imported.targets.find(item=>item.id===imported.defaultId);
          const envCount=imported.targets.filter(t=>t.credentialSource==='environment').length;
          const missing=imported.targets.filter(t=>!keyOptional(t)&&!t.credentialSource&&!imported.keys[t.id]&&!keys[t.id]).length;
          importPreview.append(el('p','Backup verified · No changes made yet.','ai-applied'),
            el('p',imported.targets.length+' models · '+Object.keys(backup.catalogues).length+' catalogues · '+Object.keys(imported.keys).length+' browser keys'),
            el('p','Default model · '+(selectedModel?.displayName??'None selected')));
          if(envCount)importPreview.append(el('p',envCount+' environment models reference your Mac. Their API keys are absent from this older backup. '+(backup.bridgeToken?'Pairing token included.':keys['bridge-token']?'Your current companion pairing will be used.':'Pair the companion after restoring.')));
          if(missing)importPreview.append(el('p',missing+' models will need an API key on this installation.'));
          if(!backup.encrypted && (backup.bridgeToken||Object.keys(imported.keys).length))importPreview.append(el('p','This file contains unencrypted credentials. Keep it private.'));
        }
        const list = el('ul');
        for (const target of imported.targets) {
          const row = el('li');
          if(backup){
            row.append(el('strong',target.displayName),el('small',' · '+providerLabel(target)+' · '+target.model+
              (target.credentialSource==='environment'?' · Mac reference only · '+environmentNames[target.provider]:imported.keys[target.id]?' · API key included':keyOptional(target)?' · No key required':' · API key missing')));
            list.append(row);
            continue;
          }
          const choice = el('select');
          const presets = modelPresets[target.provider];
          const options = [...presets, ...(!presets.some(item => item.id === target.model) ? [{id:target.model,name:target.model}] : [])];
          choice.append(...options.map(item => new Option(item.name + ' · ' + item.id,item.id)));
          choice.value = target.model;
          choice.addEventListener('change', () => {
            const option = options.find(item => item.id === choice.value);
            target.model = option.id;
            target.displayName = option.name;
          });
          row.append(el('p', providerLabel(target) + ' · ' +
            (target.credentialSource === 'environment' ? 'Environment variable' : imported.keys[target.id] ? 'Credential included' : 'No credential included')),
            field('Choose model', choice));
          list.append(row);
        }
        const mode = el('select');
        mode.append(new Option('Merge with saved models', 'merge'), new Option('Replace all saved models and keys', 'replace'));
        const confirm = button(backup?'Restore AI settings':'Import models', async event => {
          const control = event.currentTarget;
          control.disabled = true;
          try {
            if (mode.value === 'replace' && !window.confirm('Replace all configured models and their stored keys?')) return;
            const replace=mode.value==='replace';
            if(request!==importVersion||version!==settingsVersion||!dialog.open)return;
            await save((current,credentials)=>{
              applyImport(current,credentials,imported,replace);
              if(backup?.bridgeToken){
                if(credentials['bridge-token']!==backup.bridgeToken)
                  for(const t of current.targets)if(t.credentialSource==='environment')delete t.verifiedAt;
                credentials['bridge-token']=backup.bridgeToken;
              }
            },backup?existing=>replace?backup.catalogues:{...existing,...backup.catalogues}:undefined);
            file.value = '';
            importPreview.replaceChildren();
            await settings(imported.defaultId ?? imported.targets[0]?.id);
            if(version+1===settingsVersion && dialog.open)
              settingsPanel.body.prepend(el('p','Restored '+imported.targets.length+' models. '+(imported.targets.some(t=>t.credentialSource==='environment')?'Open Connections to confirm local access.':'Select a model to test its connection.'),'ai-applied'));
          } catch (error) { importStatus.textContent = error.message; }
          finally { control.disabled = false; }
        }, true);
        if(backup?.bridgeToken && keys['bridge-token'] && backup.bridgeToken!==keys['bridge-token'])
          importPreview.append(el('p','This restore will replace the current pairing token.'));
        importPreview.append(list);
        if(!freshInstall)importPreview.append(field('Import mode',mode));
        importPreview.append(confirm,button('Cancel',resetImport));
      } catch (error) { if(request===importVersion){importStatus.textContent = error.message; importPassword.value='';} }
    }
    file.addEventListener('change',()=>{importPassword.value='';passwordField.hidden=unlock.hidden=true;previewImport();});
    restoreFormat.addEventListener('change',()=>{
      importPassword.value='';
      passwordField.hidden=unlock.hidden=true;
      previewImport();
    });
    const toggleImport=button('Import configuration (.env or model JSON)',()=>{
      resetImport();
      configOnly=!configOnly;
      restoreChoice.hidden=configOnly;
      file.accept=configOnly?'.json,.env,text/plain,application/json':'.json,.txt,text/plain,application/json';
      toggleImport.textContent=configOnly?'Restore a backup':'Import configuration (.env or model JSON)';
    });
    importer.append(restoreChoice,file,passwordField,unlock,importPreview,importStatus,toggleImport);
    const backups=el('section','','provider-backups');
    const exportStatus=status();
    const formats=el('section','','provider-box');
    const exportFormat=formatPicker();
    const plain=el('section','','provider-box');
    plain.append(el('h3','Plain JSON'),el('p','No password. Anyone with this file can read the API keys and pairing token. Keep it private.'),
      button('Download plain JSON',async()=>{
        try{
          if(!window.confirm('Export all configured API keys and the pairing token in readable plain text?'))return;
          const current=await portableProviders(await load(),exportStatus);
          const backup=await exportWithCredentials(storage,current.config,current.keys);
          downloadEvidence('tweetverse-ai-plain-PRIVATE.json',backup);
          exportStatus.textContent='Plain JSON exported. Store this file privately.';
        }catch(error){exportStatus.textContent=error.message;}
      },true),exportStatus);
    const protectedBackup=el('section','','provider-box');
    protectedBackup.append(el('h3','Encrypted JSON · Recommended'));
    const backupPassword=input('password');
    const confirmPassword=input('password');
    backupPassword.autocomplete=confirmPassword.autocomplete='new-password';
    const backupStatus=status();
    protectedBackup.append(el('p','Includes settings, models, catalogues, API keys and pairing token. Keep the password to restore it.','muted'),
      field('Backup password (12+ characters)',backupPassword),field('Confirm password',confirmPassword),
      button('Download encrypted backup',async event=>{
        const control=event.currentTarget;
        control.disabled=true;
        try{
          if(backupPassword.value!==confirmPassword.value)throw Error('Passwords do not match.');
          const {config,keys}=await portableProviders(await load(),backupStatus);
          const backup=await exportEncryptedBackup(storage,config,keys,backupPassword.value);
          const url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
          const link=el('a');link.href=url;link.download='tweetverse-ai-encrypted-backup.json';link.click();
          setTimeout(()=>URL.revokeObjectURL(url),1000);
          backupStatus.textContent='Encrypted backup exported.';
        }catch(error){backupStatus.textContent=error.message;}
        finally{backupPassword.value=confirmPassword.value='';control.disabled=false;}
      },true),backupStatus);
    function selectExport(){
      plain.hidden=exportFormat.value!=='plain';
      protectedBackup.hidden=!plain.hidden;
      backupPassword.value=confirmPassword.value='';
      exportStatus.textContent=backupStatus.textContent='';
    }
    exportFormat.addEventListener('change',selectExport);
    selectExport();
    formats.append(el('h3','Create a backup'),field('Export as',exportFormat),protectedBackup,plain);
    backups.append(el('h3',freshInstall?'Restore AI settings':'Before uninstalling Tweetverse'),
      el('p',freshInstall?'Select your backup, review the preview and restore your saved providers.':'Choose a format and download your backup. Preview the file under Restore AI settings before uninstalling. Cancel the preview to leave your settings unchanged.'));
    if(freshInstall)backups.append(importer);
    backups.append(el('p','Both formats include saved API keys. For Mac environment keys, approve once in the companion Terminal. Restored keys are stored in this browser for direct use. Only AI Providers are backed up.','muted'),formats);
    if(!freshInstall)backups.append(importer);
    const bridge = el('details', '', 'ai-import');
    bridge.append(el('summary', keys['bridge-token']?'Manage pairing':'Pair this browser'));
    const bridgeToken = input('password');
    bridgeToken.autocomplete = 'new-password';
    bridgeToken.placeholder = keys['bridge-token'] ? 'Bridge token saved · enter replacement' : 'Enter local bridge token';
    const bridgeStatus = status();
    bridge.open = !keys['bridge-token'];
    const unpair=button('Unpair this browser', async () => {
      await save((current,credentials)=>{
        for(const t of current.targets)if(t.credentialSource==='environment')delete t.verifiedAt;
        delete credentials['bridge-token'];
      });
      detected={};await settings(id,'environment');
    });
    unpair.hidden=!keys['bridge-token'];
    bridge.append(el('p', 'Run node companion/server.mjs from the repo. Paste TWEETVERSE_AI_BRIDGE_TOKEN once below. Use the pairing token, never your OpenAI key.', 'muted'),
      el('p','On macOS, copy the pairing token in Terminal with this command.','muted'),
      el('code','printf %s "$TWEETVERSE_AI_BRIDGE_TOKEN" | pbcopy'),
      button('Copy Terminal command',async event=>{
        const control=event.currentTarget;
        try{await navigator.clipboard.writeText('printf %s "$TWEETVERSE_AI_BRIDGE_TOKEN" | pbcopy');control.textContent='Command copied';}
        catch{bridgeStatus.textContent='Select the command above and copy it into Terminal.';}
      }),
      field('Local bridge token', bridgeToken), button('Pair & check', async () => {
        try {
          if (!validSecret(bridgeToken.value) || bridgeToken.value.length < 32) throw new Error('Enter a random token of at least 32 characters.');
          const token=bridgeToken.value;
          await checkEnvironment(token,api.permissions,true);
          if(version!==settingsVersion||!dialog.open||token!==bridgeToken.value)return;
          await save((current, credentials) => { for(const t of current.targets)if(t.credentialSource==='environment')delete t.verifiedAt; credentials['bridge-token'] = token; });
          bridgeToken.value = ''; await settings(id,'environment');
        } catch (error) { bridgeStatus.textContent = error.message; }
      }),unpair,bridgeStatus);
    const environment=el('section');
    if(!keys['bridge-token'])bridgeStatus.textContent='After pairing, you can reuse every detected provider without entering its key.';
    const connection=status();
    const rows=el('div','','provider-rows');
    let checkVersion=0;
    function renderRows(){
      rows.replaceChildren();
      for(const [slug,variable] of Object.entries(environmentNames)){
        const row=el('div','','provider-row');
        const label=el('div');
        label.append(el('strong',providers[slug].label),el('code',variable));
        const found=detected[slug];
        const badge=el('span',found===true?'Key detected':found===false?'Not set':'Unchecked',found?'provider-ready':'muted');
        row.append(label,badge);
        if(found) row.append(button('Use '+providers[slug].label,()=>{
          const existing=config.targets.find(t=>t.provider===slug && t.credentialSource==='environment');
          settings(existing?.id??null,'models',slug);
        },true));
        rows.append(row);
      }
    }
    async function inspect(interactive){
      const attempt=++checkVersion;
      connection.textContent='Checking local companion…';
      try{
        const available=await checkEnvironment(keys['bridge-token'],api.permissions,interactive);
        if(version!==settingsVersion||attempt!==checkVersion)return;
        detected=available;
        connection.textContent='Paired · '+Object.values(available).filter(Boolean).length+' of 3 keys detected. Test & save verifies a model.';
      }catch(error){
        if(version!==settingsVersion||attempt!==checkVersion)return;
        detected={};connection.textContent=error.message;
      }
      renderRows();

    }
    const starts=el('div','','provider-starts');
    for(const [label,description,slug] of [
      ['Local server','Ollama on this computer. No API key or pairing needed.','ollama'],
      ['Custom provider','LM Studio or another OpenAI-compatible server, local or remote.','custom'],
      ['Direct API key','OpenAI, Gemini or OpenRouter. No companion needed.','direct']
    ]){
      const card=el('section','','provider-box');
      card.append(button(label,()=>settings(null,'models',slug)),el('small',description));
      starts.append(card);
    }
    environment.append(el('h3','Choose a connection'),starts,
      el('h3','Use keys from your Mac'),
      el('p','Only for keys set in the Terminal that starts the Tweetverse companion. Pairing saves a separate token in this Chrome profile so it can ask the companion to make AI requests.','muted'),
      bridge,connection,button('Check Mac environment',()=>inspect(true)),
      el('p','Checks which of these three keys the running companion can see. Chrome receives yes or no for each key. The check is free. Restart the companion after changing a key.','muted'),rows);
    renderRows();
    const editor = el('section','','provider-editor');
    const form = el('form');
    const provider = el('select');
    provider.append(...Object.entries(providers).map(([value, preset]) => new Option(preset.label, value)));
    provider.value = selected?.provider ?? (preferredProvider==='direct'?'openai':preferredProvider) ?? 'openai';
    const name = input('text', selected?.displayName);
    const model = input('text', selected?.model ?? providers[provider.value].model);
    const listStatus=el('small','','muted');
    const connectionState=el('p','','provider-state');
    const modelChoice = el('select');
    const modelField = field('Custom model ID', model);
    const modelSearch = input('search');
    const order = el('select');
    order.append(...[
      ['cost-asc','Estimated cost · lowest first'],
      ['cost-desc','Estimated cost · highest first'],
      ['input-asc','Input price · lowest first'],
      ['input-desc','Input price · highest first'],
      ['output-asc','Output price · lowest first'],
      ['output-desc','Output price · highest first'],
      ['tier-desc','Capability · advanced first'],
      ['tier-asc','Capability · focused first'],
      ['success-desc','Measured task success · highest first'],
      ['success-asc','Measured task success · lowest first'],
      ['latency-asc','Measured latency · fastest first'],
      ['latency-desc','Measured latency · slowest first'],
      ['size-asc','Local model size · smallest first'],
      ['size-desc','Local model size · largest first']
    ].map(([value,label])=>new Option(label,value)));
    const catalogInfo = el('p','','muted');
    const modelDetails = el('p','','ai-model-details');
    const catalog = el('div','','ai-model-catalog');
    let availableModels = [];
    let catalogLive = false;
    let discoveryVersion = 0;
    let modelExplicit=Boolean(selected);
    const benchmarks = (await storage.get('ai:benchmark-results'))['ai:benchmark-results'] ?? [];
    if(version!==settingsVersion||!dialog.open)return;
    const dollars = value=>Number.isFinite(value)?'$'+value.toLocaleString('en-US',{maximumFractionDigits:6}):'Unknown';
    function showModelDetails() {
      const item=availableModels.find(item=>item.id===model.value);
      if(!item){modelDetails.textContent='Custom model · pricing and capability unknown.';return;}
      modelDetails.textContent=(capabilityNames[item.tier]??'Capability not classified')+' · '+item.rateSource+
        ' · input '+dollars(item.inputRate)+'/1M · output '+dollars(item.outputRate)+'/1M'+
        (Number.isFinite(item.estimate)?' · '+dollars(item.estimate)+' estimated per example request':'')+
        (Number.isFinite(item.sizeBytes)?' · '+(item.sizeBytes/1e9).toFixed(2)+' GB on disk':'');
      const measured=benchmarks.find(run=>run.target.provider===provider.value&&run.target.model===item.id);
      if(measured?.cases?.length){
        const reviewed=measured.cases.filter(test=>typeof test.grade==='boolean');
        const passes=reviewed.filter(test=>test.grade).length;
        const times=measured.cases.map(test=>test.totalMs).filter(Number.isFinite).sort((a,b)=>a-b);
        const latency=times.length?(times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/2:null;
        modelDetails.textContent+=' · benchmark '+passes+'/'+reviewed.length+' reviewed successes'+(latency===null?'':' · '+Math.round(latency)+' ms median');
      }
    }
    function renderCatalog(current=model.value) {
      const query=modelSearch.value.trim().toLowerCase();
      const matching=availableModels.filter(item=>(item.name+' '+item.id).toLowerCase().includes(query));
      const ordered=sortModels(matching,order.value,benchmarks.filter(run=>run.target.provider===provider.value));
      const options=ordered.map(item=>new Option(item.name===item.id?item.id:item.name+' · '+item.id,item.id));
      if(current&&!ordered.some(item=>item.id===current)&&availableModels.some(item=>item.id===current))
        options.unshift(new Option('Selected · '+current,current));
      modelChoice.replaceChildren(...options,new Option('Custom model ID…','__custom__'));
      modelChoice.value=options.some(item=>item.value===current)?current:'__custom__';
      modelField.hidden=modelChoice.value!=='__custom__';
      catalogInfo.textContent=(catalogLive?'Provider catalogue · ':'Sample presets · ')+matching.length+' shown of '+availableModels.length+
        ' · estimated request uses 1,000 input + 300 output tokens. Unpriced and unmeasured models sort last.';
      showModelDetails();
    }
    function populateModels(options,current=model.value,live=false) {
      availableModels=[...new Map(options.map(item=>[item.id,modelMetadata(provider.value,item)])).values()];
      catalogLive=live;
      renderCatalog(current);
    }
    function chooseModel() {
      if(modelChoice.value==='__custom__'){
        modelField.hidden=false;
        model.focus();
      } else {
        modelField.hidden=true;
        model.value=modelChoice.value;
        const item=availableModels.find(item=>item.id===model.value);
        name.value=item?.name.split(' · ')[0]??model.value;
      }
      showModelDetails();
    }
    modelSearch.addEventListener('input',()=>renderCatalog());
    order.addEventListener('change',()=>renderCatalog());
    model.addEventListener('input',()=>{modelExplicit=true;showModelDetails();});
    modelChoice.addEventListener('change',()=>{modelExplicit=true;chooseModel();});
    if(!selected)name.value=providers[provider.value].name;
    populateModels(modelPresets[provider.value]);
    const modelOptions=el('details','','provider-options');
    modelOptions.append(el('summary','Sorting, prices and benchmark results'),field('Sort models by',order),catalogInfo,modelDetails);
    modelSearch.placeholder='Search by name or model ID';
    catalog.append(field('Find a model',modelSearch),field('Model',modelChoice),modelField,modelOptions);
    const key = input('password');
    key.autocomplete = 'new-password';
    key.maxLength = 4096;
    const server = input('url', selected?.baseUrl ?? providers[provider.value].origin);
    const customName=input('text',selected?.providerName??'');
    customName.placeholder='Example: My local server';
    customName.maxLength=60;
    const customNameField=field('Provider name (optional)',customName);
    const defaultModel = input('checkbox');
    defaultModel.checked = !config.targets.length || id === config.defaultId;
    const defaultLabel = field('Use as default', defaultModel);
    defaultLabel.className = 'inline';
    name.required = model.required = true;
    name.maxLength = 80;
    model.maxLength = 160;
    const credentialSource = el('select');
    credentialSource.append(new Option('Direct API key · no companion required', 'stored'), new Option('Environment · local companion', 'environment'));
    credentialSource.value = selected?.credentialSource ?? (!selected && preferredProvider!=='direct' && environmentNames[provider.value] && (preferredProvider || detected[provider.value]) ? 'environment' : 'stored');
    const sourceField = field('Credential source', credentialSource);
    const keyField = field('API key', key);
    const reuseKey = el('select');
    const reuseField = field('Use an existing credential', reuseKey);
    function existingCredentials() {
      return config.targets.filter(item=>item.id!==id && item.provider===provider.value && keys[item.id] &&
        (provider.value!=='custom'||item.baseUrl===server.value));
    }
    function refreshCredentialChoices() {
      const existing = existingCredentials();
      reuseKey.replaceChildren(new Option('Enter a new key',''),...existing.map(item=>new Option(item.displayName + ' · saved key',item.id)));
      reuseField.hidden = !existing.length || provider.value==='ollama' || credentialSource.value==='environment';
      if (!selected && existing.length) reuseKey.value=existing[0].id;
    }
    function currentCredential() {
      if(provider.value==='custom'){
        const previous=selected?.provider==='custom' && selected.baseUrl===server.value?keys[id]:'';
        const reusable=existingCredentials().find(t=>t.id===reuseKey.value);
        return normalizeCredential(key.value.trim() || (reusable && keys[reusable.id]) || previous);
      }
      return normalizeCredential(credentialSource.value === 'environment' ? keys['bridge-token'] :
        key.value.trim() || keys[reuseKey.value] || (selected?.provider===provider.value ? keys[id] : ''));
    }
    const serverField = field('Server / API base URL', server);
    const hint = el('small', '', 'muted');
    function updateProvider() {
      const local = provider.value === 'ollama';
      const custom=provider.value==='custom';
      customNameField.hidden=!custom;
      if(local||custom)credentialSource.value='stored';
      refreshCredentialChoices();
      const hasKey = currentCredential();
      const environment = credentialSource.value === 'environment';
      sourceField.hidden = local||custom;
      keyField.hidden = key.disabled = local || environment;
      serverField.hidden = server.disabled = !(local||custom);
      key.required = !local && !custom && !environment && !hasKey;
      server.required = local||custom;
      key.placeholder = hasKey ? 'Key saved · enter a replacement' : 'Enter your provider API key';
      if(custom && !hasKey)key.placeholder='Optional for local servers';
      hint.textContent = local?'Start Ollama, then load your installed models. For LM Studio choose Custom · OpenAI compatible above.':
        custom?'Use the API base URL, for example http://127.0.0.1:1234/v1. Remote servers need HTTPS and their own key. Only use a server you trust.':environment && !local ? 'Uses ' + environmentNames[provider.value] + ' through the local companion. Check pairing in Connections.' : 'Choose a recommended model or load available models using your credential.';
    }
    provider.addEventListener('change', () => {
      discoveryVersion++;
      modelExplicit=false;
      discover.disabled=false;
      discover.textContent='Load models';
      key.value = '';
      credentialSource.value=detected[provider.value]||keys['bridge-token']&&config.targets.some(t=>t.provider===provider.value&&t.credentialSource==='environment')?'environment':'stored';
      modelSearch.value='';
      server.value=selected?.provider===provider.value && selected.baseUrl || providers[provider.value].origin;
      customName.value=selected?.provider===provider.value?selected.providerName??'':'';
      model.value=providers[provider.value].model;
      name.value=providers[provider.value].name;
      populateModels(modelPresets[provider.value]);
      updateProvider();
    });
    reuseKey.addEventListener('change', () => {
      discoveryVersion++;discover.disabled=false;
      key.required=!['custom','ollama'].includes(provider.value) && credentialSource.value!=='environment' && !currentCredential();

    });
    credentialSource.addEventListener('change', () => { discoveryVersion++; discover.disabled=false; key.value = ''; updateProvider(); populateModels(modelPresets[provider.value]); });
    updateProvider();
    const feedback = status();
    function targetDraft() {
      const target=validateTarget({id:id??crypto.randomUUID(),displayName:name.value,provider:provider.value,model:model.value,baseUrl:server.value,providerName:customName.value});
      if (environmentNames[provider.value] && credentialSource.value==='environment') target.credentialSource='environment';
      return target;
    }
    async function grant(target) {
      const pattern=permissionFor(target,api);
      if (pattern && !await api.permissions.request({origins:[pattern]})) throw Error('Allow the selected provider to connect.');
    }
    async function discoverModels(interactive, refresh = false, localOnly=false) {
      const request=++discoveryVersion;
      discover.disabled=true;
      if(!localOnly){feedback.textContent='Loading models…';listStatus.textContent='Loading models…';}
      try {
        const target=targetDraft();
        const credential=currentCredential();
        if(interactive)await grant(target);
        const cached = !refresh && await readCatalogue(storage,target,credential);
        if(request!==discoveryVersion||version!==settingsVersion||!dialog.open)return;
        if(!cached && localOnly)return;
        if(!cached && !interactive) {
          const origin=new URL(target.credentialSource==='environment'?'http://127.0.0.1:43127':targetOrigin(target));
          if(!api.permissions.contains||!await api.permissions.contains({origins:[origin.protocol+'//'+origin.hostname+'/*']})){
            listStatus.textContent='Select Load models to allow access.';feedback.textContent='';
            return;
          }
        }
        const entry=cached ? {...cached,cached:true} : await loadCatalogue(storage,target,credential,{refresh});
        const models=entry.models;
        if(request!==discoveryVersion||version!==settingsVersion||!dialog.open)return;
        if(!models.length)throw Error('No compatible models returned. Choose another provider or enter a custom model ID.');
        modelSearch.value='';
        populateModels(models,model.value,true);
        if(!modelExplicit&&!models.some(item=>item.id===model.value)){
          modelChoice.value=sortModels(availableModels,'cost-asc')[0].id;
          chooseModel();
        }
        listStatus.textContent=models.length+(entry.imported?' imported models':' saved models')+(entry.savedAt?' · '+new Date(entry.savedAt).toLocaleString():'');
        discover.textContent='Refresh models';
        if(!localOnly)feedback.textContent='Choose a model, then Test & save.';
        updateState();
      }catch(error){
        if(request===discoveryVersion){
          listStatus.textContent=catalogLive?'Refresh failed. Your previous model list is still available.':error instanceof TypeError?
            (provider.value==='ollama'?'Cannot reach Ollama. Start the server and allow this extension in OLLAMA_ORIGINS.':
              provider.value==='custom'?'Check the API base URL, server and browser access. Use a custom model ID if listing is unavailable.':'Check your network and provider access.'):error.message;
          if(error instanceof TypeError && provider.value==='custom'){
            try{
              const candidate=targetDraft();
              const url=new URL(candidate.baseUrl);
              if(url.protocol==='https:' && !permissionFor(candidate,api))
                listStatus.textContent+=' If browser access is blocked, run node allow-provider.mjs '+url.origin+' in the unpacked extension folder, reload it and retry.';
            }catch{ /* The form shows invalid URLs separately. */ }
          }
          feedback.textContent=listStatus.textContent;
        }
      }finally{if(request===discoveryVersion)discover.disabled=false;}
    }
    const discover=button('Load models',()=>discoverModels(true,catalogLive));
    function resetCatalogue(){
      discoveryVersion++;
      discover.disabled=false;
      discover.textContent='Load models';
      listStatus.textContent='Suggested models · Load models to see provider availability.';
      feedback.textContent='';
      modelSearch.value='';
      populateModels(modelPresets[provider.value]);
    }
    let loadedModel=false;
    function loadSelected(){
      if(loadedModel)return;
      loadedModel=true;
      if(currentCredential()||provider.value==='ollama'||provider.value==='custom'){
        discoverModels(false,false,Boolean(selected)||!environmentNames[preferredProvider]);
      }else if(selected){
        storage.get(portableKey).then(data=>{
          const entry=data[portableKey]?.[scopeFor(selected)];
          if(entry?.models?.length&&version===settingsVersion&&dialog.open&&!currentCredential()){
            populateModels(entry.models,model.value,true);
            listStatus.textContent='Imported catalogue · Verify your connection to use this model.';
          }
        });
      }
    }
    async function verifyDraft(target, credential, granted = false) {
      if(!granted) await grant(target);
      feedback.textContent='Testing connection · '+(target.credentialSource==='environment'?'local companion':providerLabel(target)+' direct');
      await testConnection({target,key:credential,onEvent(event){
        if(event.type==='text') feedback.textContent='Connected · receiving streamed JSON…';
        if(event.type==='start'&&event.attempt===2) feedback.textContent='Retrying validation · '+event.error;
      }});
    }
    async function persistTarget(target, credential, makeDefault) {
      await save((current, credentials) => {
        const previous=current.targets.find(item=>item.id===target.id);
        if(id&&!previous)throw Error('This model was removed elsewhere.');
        if(id && (JSON.stringify(previous)!==JSON.stringify(selected)||credentials[id]!==keys[id]))
          throw Error('This model changed in another window. Reopen it before saving.');
        if(target.credentialSource==='environment'&&credentials['bridge-token']!==credential)
          throw Error('Pairing changed. Reopen the model and test again.');
        if(!credential||target.provider==='ollama'||target.credentialSource==='environment')delete credentials[target.id];
        else credentials[target.id]=credential;
        current.targets=previous?current.targets.map(item=>item.id===target.id?target:item):[...current.targets,target];
        if(makeDefault||!current.defaultId)current.defaultId=target.id;
        else if(current.defaultId===target.id)current.defaultId=current.targets.find(item=>item.id!==target.id)?.id??target.id;
      });
    }
    // A verification belongs to the connection, not its display name or default preference.
    const sameConnection=(a,b)=>a && b && ['provider','model','credentialSource','baseUrl'].every(k=>a[k]===b[k]);
    let verified=selected?.verifiedAt?{target:selected,credential:credentialFor(selected,keys),at:selected.verifiedAt}:null;
    const matchesTest=(target,credential)=>verified && verified.credential===credential && sameConnection(verified.target,target);
    const submit=el('button','Test & save');
    const test=button('Test connection',()=>runSetup(false));
    const actions=el('div','','ai-actions');
    actions.append(submit,test);
    function updateState(){
      let ready=false;
      try{
        const target=targetDraft();
        ready=matchesTest(target,requireCredential(target,currentCredential()));
      }catch{ /* Incomplete inputs remain editable. */ }
      submit.textContent=ready?'Save changes':'Test & save';
      test.textContent=ready?'Test again':'Test connection';
      connectionState.textContent=ready?
        (verified.at===selected?.verifiedAt?'Saved · Last tested ':'Test passed · Save to keep this model · ')+new Date(verified.at).toLocaleString():
        selected?'Saved settings · Test this connection to verify it.':'Select a model to test and save.';
    }
    for(const control of [provider,credentialSource,reuseKey,key,server,modelChoice,model]){
      control.addEventListener(control===key||control===server||control===model?'input':'change',()=>{
        feedback.textContent='';
        if(control===server){
          key.value='';
          updateProvider();
        }
        if(control!==model && control!==modelChoice){
          resetCatalogue();
          if(control!==key && control!==server && (currentCredential()||provider.value==='ollama'))discoverModels(false,false,true);
        }
        updateState();
      });
    }
    let busy=false;
    async function runSetup(shouldSave){
      if(busy)return;
      busy=true;
      discoveryVersion++;
      const fields=[submit,test,discover,customName,modelChoice,model,modelSearch,order,name,defaultModel,provider,credentialSource,reuseKey,key,server];
      const disabled=fields.map(field=>field.disabled);
      fields.forEach(field=>field.disabled=true);
      try{
        const target=targetDraft();
        const credential=requireCredential(target,currentCredential());
        const makeDefault=defaultModel.checked;
        if(!shouldSave||!matchesTest(target,credential)){
          verified=null;
          connectionState.textContent='Checking connection…';
          await grant(target);
          if(version!==settingsVersion||!dialog.open)return;
          if(!catalogLive && !modelExplicit){
            feedback.textContent='Loading available models…';
            const entry=await loadCatalogue(storage,target,credential);
            if(version!==settingsVersion||!dialog.open)return;
            populateModels(entry.models,model.value,true);
            listStatus.textContent=entry.models.length+' saved models';
            discover.textContent='Refresh models';
            if(!entry.models.some(item=>item.id===target.model)){
              modelChoice.value=sortModels(availableModels,'cost-asc')[0].id;
              chooseModel();
              feedback.textContent='The original model was unavailable. Review the suggested model before testing.';
              return;
            }
          }
          // Explicit model IDs may be usable even if the provider disallows listing models.
          if(!catalogLive && modelExplicit && !selected?.verifiedAt){
            try{await loadCatalogue(storage,target,credential);}catch{ /* Test the selected ID directly. */ }
          }
          if(version!==settingsVersion||!dialog.open)return;
          await verifyDraft(target,credential,true);
          if(version!==settingsVersion||!dialog.open)return;
          verified={target,credential,at:new Date().toISOString()};
        }
        if(!shouldSave){
          feedback.textContent='Connection successful. Saving these settings will not run another test.';
          return;
        }
        await persistTarget({...target,verifiedAt:verified.at},credential,makeDefault);
        key.value='';
        if(version!==settingsVersion||!dialog.open)return;
        await settings(target.id);
        if(version+1===settingsVersion)settingsPanel.body.prepend(el('p','Saved · '+target.displayName,'ai-applied'));
      }catch(error){
        feedback.textContent=error instanceof TypeError?'Could not connect. Check the provider or local companion and try again.':error.message;
      }finally{
        busy=false;
        fields.forEach((field,i)=>field.disabled=field===discover?false:disabled[i]);
        updateState();
      }
    }
    form.addEventListener('submit',event=>{event.preventDefault();runSetup(true);});
    listStatus.textContent='Suggested models · Load models to see provider availability.';
    updateState();
    const management=el('details','','provider-options');
    if (selected) {
      management.append(el('summary','Remove model or credential'));
      const remove = button('Remove model', () => {
        management.replaceChildren(el('summary','Remove model'), el('span', 'Remove this model and its saved credential?'), button('Remove', async event => {
          const confirm = event.currentTarget;
          confirm.disabled = true;
          try {
            await save((current, credentials) => {
              delete credentials[id];
              current.targets = current.targets.filter(item => item.id !== id);
              if (current.defaultId === id) current.defaultId = current.targets[0]?.id ?? '';
            });
            await settings();
          } catch (error) { feedback.textContent = error.message; confirm.disabled = false; }
        }), button('Keep model', () => settings(id)));
      });
      management.append(remove);
      if (keys[id] || selected.credentialSource === 'environment') management.append(button('Remove credential', async () => {
        if (!window.confirm('Remove the credential for this model?')) return;
        try {
          await save((current, credentials) => {
            delete credentials[id];
            const model = current.targets.find(item => item.id === id);
            if (model) {delete model.credentialSource;delete model.verifiedAt;}
          });
          await settings(id);
        } catch (error) { feedback.textContent = error.message; }
      }));
    }
    const connectionStep=el('section','','setup-step');
    const modelStep=el('section','','setup-step');
    const saveStep=el('section','','setup-step');
    connectionStep.append(el('h4','1 · Connect a provider'),field('Provider',provider),customNameField,serverField,sourceField,reuseField,keyField,hint);
    modelStep.append(el('h4','2 · Choose a model'),discover,listStatus,catalog);
    const extras=el('details','','provider-options');
    extras.append(el('summary','Edit display name'),field('Display name',name));
    saveStep.append(el('h4','3 · Test and save'),defaultLabel,extras,
      el('small','Testing sends a short request that may incur a charge. Saved models are reused automatically.','muted'),actions);
    form.append(connectionState,connectionStep,modelStep,saveStep,feedback);
    if(selected)form.append(management);
    const json = el('div');
    const raw = selected && JSON.stringify({...selected, default: config.defaultId === id, ...(selected.credentialSource==='environment'?{apiKeyEnv:environmentNames[selected.provider]}:{credentialConfigured:Boolean(keys[id])})}, null, 2);
    if (raw) json.append(el('pre', raw, 'ai-stream'), button('Copy JSON', async event => {
      const copy = event.currentTarget;
      try { await navigator.clipboard.writeText(raw); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Select the JSON to copy'; }
    }));
    else json.append(el('p', 'Save a model to view its JSON.'));
    function view(showJson) {
      form.hidden = showJson;
      json.hidden = !showJson;
      formTab.setAttribute('aria-pressed', String(!showJson));
      jsonTab.setAttribute('aria-pressed', String(showJson));
    }
    const tabs = el('div', '', 'ai-actions');
    const formTab = button('Setup', () => view(false));
    const jsonTab = button('JSON', () => view(true));
    tabs.append(formTab, jsonTab);
    view(false);
    editor.append(el('h3', selected?.displayName ?? 'Add a model'), tabs, form, json);
    const preference = input('checkbox');
    preference.checked = config.autoTag ?? true;
    preference.addEventListener('change', async () => {
      try { await save(current => { current.autoTag = preference.checked; }); }
      catch (error) { feedback.textContent = error.message; }
    });
    sidebar.append(field('Automatically apply suggested topics', preference));

    layout.append(sidebar, editor);
    const nav=el('div','','ai-actions provider-nav');
    const environmentTab=button('Connections',()=>switchPage('environment'));
    const modelsTab=button('Models',()=>switchPage('models'));
    const backupTab=button('Import & export',()=>switchPage('backup'));
    nav.append(environmentTab,modelsTab,backupTab);
    if(freshInstall)environment.prepend(button('Restore AI settings from a backup',()=>switchPage('backup')));
    function switchPage(next){
      dialog.scrollTop=0;
      for(const [value,tab,section] of [['models',modelsTab,layout],['environment',environmentTab,environment],['backup',backupTab,backups]]){
        section.hidden=value!==next;
        tab.setAttribute('aria-pressed',String(value===next));
      }
      if(next==='environment')inspect(false);
      if(next==='models')loadSelected();
      if(next!=='backup'){
        if(configOnly)toggleImport.click();
        exportFormat.value=restoreFormat.value='encrypted';
        selectExport();
        resetImport();
        backupPassword.value=confirmPassword.value=importPassword.value='';
      }
      if(next!=='environment')bridgeToken.value='';
    }
    body.replaceChildren(nav,layout,environment,backups);
    dialog.scrollTop=0;
    switchPage(page);

  }

  function showSettings(id) {
    settings(id,id===undefined?'start':'models').catch(error => settingsPanel.body.replaceChildren(el('p', error.message)));
  }

  async function open(record, tweet, initialMode = 'analysis') {
    if(opening)return; active?.abort();
    opening=true;
    try {
    const {config, keys} = await load();
    const defaultTarget = config.targets.find(target => target.id === config.defaultId) ?? config.targets[0];
    if (config.enabled === false || !defaultTarget) { showSettings(defaultTarget?.id); return; }
    const choices = await runtimeModels(storage, config, keys);
    if (!choices.length) { showSettings(defaultTarget.id); return; }
    let selectedOption = choices.find(item => item.target.id === defaultTarget.id && item.target.model === defaultTarget.model) ?? choices[0];
    let target = selectedOption.target;
    const menu = el('select');
    menu.className = 'ai-runtime-model';
    menu.setAttribute('aria-label', 'AI model');
    menu.append(...choices.map(option => new Option(
      runtimeModelLabel(option, defaultTarget.id, defaultTarget.model), runtimeModelId(option.target))));
    menu.value = runtimeModelId(target);
    let onTargetChange=()=>{};
    menu.addEventListener('change', () => {
      const option = choices.find(option => runtimeModelId(option.target) === menu.value);
      if(!option)return;
      selectedOption=option;
      target = selectedOption.target;
      onTargetChange();
    });
    const modelPicker = field('AI model', menu);
    const auto = input('checkbox');
    auto.checked = config.autoTag ?? true;
    const toggle = field('Auto-tag', auto);
    toggle.className = 'ai-toggle';
    const feedback = status();
    const metrics = el('p', '', 'ai-metrics');
    const preview = el('pre', '', 'ai-stream');
    preview.hidden = true;
    const result = el('section');
    const topic = el('section', '', 'ai-topic');
    const applied = el('div', '', 'ai-applied');
    const cacheKey = 'ai:workspace:' + record.id;
    const previous = (await storage.get(cacheKey))[cacheKey];
    let workspace=openWorkspace(previous,tweet);
    let expectedRevision=previous?.revision;
    let busy=false;
    async function saveWorkspace(){
      const revision=crypto.randomUUID();
      await storage.set({[cacheKey]:{...workspace,revision}});
      workspace.revision=expectedRevision=revision;
    }
    async function withWorkspaceLock(task){
      if(busy)return;
      busy=true;
      try{
        await navigator.locks.request('tweetverse-ai-workspace:'+record.id,async()=>{
          if(!analyzer.dialog.open)return;
          const current=(await storage.get(cacheKey))[cacheKey];
          if(current?.revision!==expectedRevision)throw Error('This tweet’s AI history changed in another window. Close and reopen it.');
          await task();
        });
      }catch(error){feedback.textContent=error.message;}finally{busy=false;}
    }
    let session=modelSession(workspace,target);
    let chat=conversationFor(workspace,target);
    let mode = 'analysis';
    const conversation = el('section', '', 'ai-conversation');
    const question = el('textarea');
    question.placeholder = 'Ask about this tweet…';
    question.rows = 3;
    question.maxLength = 2000;
    const composer = el('div', '', 'ai-composer');
    const related = el('details');
    related.append(el('summary', 'Add related tweets (optional)'));
    const saved = await getCatalogueData(storage);
    const recordTopics = record.topics ?? [];
    const relatedRecords = Object.entries(saved).filter(([id, item]) => id.startsWith('post:') && item.id !== record.id
      && item.topics?.some(path => recordTopics.some(current => path === current || path.startsWith(current + ' → ') || current.startsWith(path + ' → '))))
      .slice(0, 30);
    const relatedInputs = [];
    for (const [, item] of relatedRecords) {
      const text = item.posts?.find(post => post.id === item.id)?.text;
      if (!text) continue;
      const checkbox = input('checkbox');
      relatedInputs.push({checkbox, text});
      related.append(field(text.slice(0, 140), checkbox));
    }
    if (!relatedInputs.length) related.append(el('p', 'No related tagged tweets yet.', 'muted'));
    composer.append(question, related);
    function renderHistory() {
      conversation.replaceChildren(...chat.history.flatMap(turn => [
        el('p', turn.question, 'ai-question'), el('small',[turn.provider,turn.model].filter(Boolean).join(' · '),'muted'), el('p', turn.answer, 'ai-answer')
      ]));
    }
    renderHistory();
    const historyPanel=el('details','','ai-run-history');
    const historyBody=el('div');
    const historyTitle=el('summary','AI results & measurements');
    historyPanel.append(historyTitle,button('Export tweet AI evidence',()=>downloadEvidence('tweetverse-ai-evidence.json',{tweet,workspace})),historyBody);
    const cancel = button('Cancel', () => active?.abort());
    cancel.hidden = true;

    function offer(paths) {
      if (!paths?.length) return;
      const select = el('select');
      select.append(...[...new Set(paths)].map(path => new Option(path, path)));
      topic.append(field('Choose an existing topic', select), button('Apply topic', () => apply(select.value)));
    }

    let appliedPath;
    async function apply(path, options) {
      topic.inert = true;
      try {
        const change = await changeTopic(record.id, path, {...options, replace: appliedPath && appliedPath !== path ? appliedPath : undefined});
        if (change.matches) {
          topic.replaceChildren(el('p', 'An equivalent topic already exists.'));
          offer(change.matches);
          return;
        }
        if (change.added) appliedPath = path;
        else if (appliedPath !== path) appliedPath = undefined;
        applied.replaceChildren(el('p', (change.added ? 'Applied · ' : 'Already tagged · ') + path));
        if (change.added) applied.append(button('Undo tag', async event => {
          const undo = event.currentTarget;
          undo.disabled = true;
          try {
            await changeTopic(record.id, path, {undo: true});
            appliedPath = undefined;
            applied.replaceChildren(el('p', 'Tag removed.'));
          } catch (error) { feedback.textContent = error.message; undo.disabled = false; }
        }));
      } catch (error) { feedback.textContent = error.message; }
      finally { topic.inert = false; }
    }

    function showResult(analysis) {
      const points = el('ul');
      points.append(...analysis.keyPoints.map(point => el('li', point)));
      const suggestions = el('details');
      const ranked = el('ol');
      ranked.append(...analysis.topicSuggestions.map(item =>
        el('li', item.kind === 'existing' ? item.topicId : item.kind === 'new' ? childPath(item.parentId, item.name) : 'Needs your choice')));
      suggestions.append(el('summary', 'Ranked topic suggestions'), ranked);
      result.replaceChildren(el('h3', 'Summary'), el('p', analysis.summary), el('h3', 'Key points'), points, el('h3', 'Practical relevance'), el('p', analysis.practicalRelevance), suggestions);
    }

    function showTopics(outcome) {
      const choices = [];
      const {resolution} = outcome;
      if (resolution.decision === 'reuse') choices.push({path: resolution.topicId});
      if (resolution.decision === 'create') choices.push({path: childPath(resolution.parentId, resolution.name), parent: resolution.parentId});
      for (const item of outcome.analysis.topicSuggestions) {
        if (item.kind === 'existing') choices.push({path: item.topicId});
        if (item.kind === 'new') choices.push({path: childPath(item.parentId, item.name), parent: item.parentId});
      }
      topic.replaceChildren(el('h3', 'Suggested topics'));
      if(resolution.reason)topic.append(el('p',resolution.reason,'muted'));
      const unique = [];
      for (const choice of choices) {
        const match = equivalentTopics(getPaths(), choice.path);
        const candidate = match.length === 1 ? {path: match[0]} : choice;
        if (!unique.some(item => item.path === candidate.path)) unique.push(candidate);
      }
      unique.forEach((choice, index) => {
        const row = el('div', '', 'ai-topic-choice');
        row.append(el('span', (index === 0 && resolution.decision!=='review' ? 'Recommended · ' : '') + choice.path),
          button(choice.parent !== undefined ? 'Create & apply' : 'Accept', () => apply(choice.path, {parent: choice.parent})));
        topic.append(row);
      });
      const edit = el('details');
      edit.append(el('summary', 'Modify topic or choose another'));
      const parent = el('select');
      parent.append(new Option('Root topic', ''), ...getPaths().map(path => new Option(path, path)));
      const name = input('text');
      name.placeholder = 'Topic name';
      name.maxLength = 60;
      if (unique[0]) {
        const parts = unique[0].path.split(' → ');
        name.value = parts.pop();
        parent.value = parts.join(' → ');
      }
      edit.append(field('Parent topic', parent), field('Topic name', name), button('Apply modified topic', () => {
        try {
          const path = childPath(parent.value, name.value);
          const matches = equivalentTopics(getPaths(), path);
          apply(matches[0] ?? path, matches.length ? {} : {parent: parent.value});
        } catch (error) { feedback.textContent = error.message; }
      }));
      topic.append(edit);
      offer(getPaths());
      topic.append(button('Reject suggestions', async () => {
        try {
          if (appliedPath) await changeTopic(record.id, appliedPath, {undo: true});
          appliedPath = undefined;
          applied.replaceChildren();
          topic.replaceChildren(el('p', 'Suggestions rejected.'));
        } catch (error) { feedback.textContent = error.message; }
      }));
    }

    function renderRunHistory() {
      historyTitle.textContent='AI results & measurements · '+workspace.runs.length;
      historyBody.replaceChildren();
      if(workspace.runs.length){
        const table=el('table','','benchmark-table');
        const head=el('tr');
        head.append(...['Model','Task','First output','Total','Valid replies','Input / output','Cost'].map(label=>el('th',label)));
        const thead=el('thead');thead.append(head);
        const tbody=el('tbody');
        for(const entry of workspace.runs){
          const row=el('tr');
          row.append(...[entry.target.model,entry.mode,entry.firstMs==null?'—':Math.round(entry.firstMs)+' ms',
            Math.round(entry.totalMs)+' ms',entry.valid+'/'+entry.attempts,
            entry.usageComplete===false?'Incomplete':(entry.inputTokens??'—')+' / '+(entry.outputTokens??'—'),
            entry.cost==null?'Unavailable':'$'+entry.cost.toFixed(6)].map(value=>el('td',String(value))));
          tbody.append(row);
        }
        table.append(thead,tbody);
        const scroll=el('div','','ai-evidence-table');scroll.append(table);historyBody.append(scroll);
      }
      for(const entry of workspace.runs){
        const detail=el('details');
        const heading=entry.target.model+' · '+entry.mode+' · '+new Date(entry.at).toLocaleString();
        detail.append(el('summary',heading),el('p',
          Math.round(entry.totalMs)+' ms total · '+(entry.firstMs==null?'No first output':Math.round(entry.firstMs)+' ms first output')+
          ' · '+entry.calls+' calls · '+entry.valid+'/'+entry.attempts+' valid replies · '+
          (entry.cost==null?'Cost unavailable':'$'+entry.cost.toFixed(6)),'muted'));
        if(entry.trace){
          detail.append(el('p','Input '+entry.inputTokens+' tokens · output '+entry.outputTokens+' tokens' + (entry.usageComplete?'':' · incomplete usage'),'muted'));
          for(const call of entry.trace){
            const evidence=el('details');
            evidence.append(el('summary',call.stage+' · attempt '+call.attempt+' · '+call.status+' · '+Math.round(call.totalMs)+' ms'),
              el('p',call.retryReason??call.error??''),el('h4','Exact prompt'),el('pre',call.prompt??'','ai-stream'),
              el('h4','Raw output'),el('pre',call.raw??'','ai-stream'),
              el('h4','Usage'),el('pre',JSON.stringify(call.usageSummary,null,2),'ai-stream'));
            detail.append(evidence);
          }
        }
        if(entry.question)detail.append(el('p','Question · '+entry.question));
        if(entry.error)detail.append(el('p',entry.error));
        const answer=entry.outcome?.analysis;
        if(answer){
          if(answer.summary)detail.append(el('p',answer.summary));
          if(answer.answer)detail.append(el('p',answer.answer));
          for(const point of answer.keyPoints??[])detail.append(el('p','• '+point));
          if(answer.practicalRelevance)detail.append(el('p',answer.practicalRelevance));
          const resolution=entry.outcome.resolution;
          const path=resolution.decision==='create'?childPath(resolution.parentId,resolution.name):resolution.topicId||resolution.decision;
          detail.append(el('p','Topic · '+path));
        }
        historyBody.append(detail);
      }
      if(workspace.legacy){
        const legacy=el('details');
        legacy.append(el('summary','Previous results · model unknown'),el('p',workspace.legacy.analysis?.summary??''));
        for(const turn of workspace.legacy.history??[])legacy.append(el('p',turn.question),el('p',turn.answer));
        historyBody.append(legacy);
      }
      if(!workspace.runs.length&&!workspace.legacy)historyBody.append(el('p','Run an AI action to see its result and measurements here.','muted'));
    }
    function refreshSession() {
      session=modelSession(workspace,target);
      result.replaceChildren();
      topic.replaceChildren();
      metrics.textContent='';
      applied.replaceChildren();
      appliedPath=undefined;
      renderHistory();
      const context=mode==='chat'?chat:session;
      if(context.analysis)showResult(context.analysis);
      if(context.outcome)showTopics(context.outcome);
      feedback.textContent='Selected '+target.displayName+(mode==='chat'?' · continuing this tweet’s conversation':' · ready for a new request');
    }
    onTargetChange=refreshSession;
    renderRunHistory();
    const run = button('Analyze', () => withWorkspaceLock(async () => {
      const requestMode = mode;
      const asked = question.value.trim();
      if (requestMode === 'chat' && !asked) { feedback.textContent = 'Enter a question about this tweet.'; question.focus(); return; }
      if (requestMode === 'topic' && session.outcome) {
        showTopics(session.outcome);
        feedback.textContent = 'Saved suggestions · no model call';
        return;
      }
      const selected = target;
      const trace=createRunTrace(selected);
      let completedOutcome;
      let runError;

      metrics.textContent = '';
      const autoTag = auto.checked;
      const controller = new AbortController();
      const {signal} = controller;
      active = controller;
      run.disabled = auto.disabled = menu.disabled = true;
      cancel.hidden = false;
      if (requestMode === 'analysis') result.replaceChildren();
      topic.replaceChildren();
      preview.hidden = true;
      feedback.textContent = 'Connecting to ' + selected.displayName + '…';
      try {
        const pattern=permissionFor(selected,api);
        const granted=!pattern||await api.permissions.request({origins:[pattern]});
        signal.throwIfAborted();
        if (!granted) throw new Error('Allow access to this provider to analyze the tweet.');
        const fresh = await load();
        if (fresh.config.enabled === false) throw new Error('Enable AI features in Settings first.');
        const credential = verifyRuntimeModel(selectedOption, fresh.config, fresh.keys);
        const outcome = await analyzeTweet({
          target: selected, key: credential, tweet, paths: getPaths(), signal,
          mode: requestMode, question: asked, analysisContext: chat.analysis, history: chat.history,
          related: relatedInputs.filter(item => item.checkbox.checked).slice(0, 6).map(item => item.text.slice(0, 1500)),
          onEvent(event) {
            trace.event(event);
            if (event.type === 'start') {
              preview.textContent = '';
              preview.hidden = true;
              const phase = ({analysis: 'Analyzing tweet', chat: 'Answering question', topic: 'Suggesting topics'})[event.stage] ?? 'Checking similar topics';
              feedback.textContent = phase + (event.attempt === 2 ? ' · retrying: ' + event.error : '…');
            } else if (event.type === 'text') {
              preview.hidden = false;
              preview.textContent += event.delta;
              preview.scrollTop = preview.scrollHeight;
            } else if (event.type === 'analysis') {
              preview.hidden = true;
              if (requestMode === 'analysis') showResult(event.analysis);
            }
          }
        });
        signal.throwIfAborted();
        completedOutcome=outcome;
        const {resolution} = outcome;
        if (requestMode === 'analysis') {
          session.analysis = outcome.analysis;
          if (!chat.history.length) { chat.analysis=outcome.analysis; chat.outcome=outcome; }
        }
        if (requestMode === 'chat') {
          chat.history.push({question: asked, answer: outcome.analysis.answer, provider:selected.provider, model:selected.model});
          chat.outcome=outcome;
          question.value = '';
          renderHistory();
        }
        if(requestMode!=='chat') session.outcome = outcome;

        feedback.textContent = outcome.resolutionError ? 'Topic check needs your review · ' + outcome.resolutionError : 'Complete · ' + selected.displayName;
        showTopics(outcome);
        if (autoTag && resolution.decision === 'reuse') await apply(resolution.topicId, {signal});
        else if (autoTag && resolution.decision === 'create') await apply(childPath(resolution.parentId, resolution.name), {parent: resolution.parentId, signal});

      } catch (error) {
        runError=signal.aborted?'Canceled':error.message;
        feedback.textContent = signal.aborted ? 'Analysis canceled.' :
          error.name === 'TimeoutError' ? 'Provider timed out. Try again.' :
          error instanceof TypeError ? 'Could not reach the selected endpoint. Check connectivity.' : error.message;
        if ([401,403].includes(error.status)) {
          feedback.append(document.createTextNode(' '),button('Fix credential',()=>{analyzer.dialog.close();showSettings(selected.id);}));
        }
      } finally {
        const measurement=trace.finish();
        const usage=measurement.usage;
        const firstOutput=measurement.firstMs;
        const calls=measurement.attempts;
        const duration = (measurement.totalMs / 1000).toFixed(2);
        metrics.textContent = duration + ' s total · ' +
          (firstOutput === null ? 'no output' : (firstOutput / 1000).toFixed(2) + ' s first output') +
          ' · ' + calls.length + ' calls · ' +
          (usage.complete ? (usage.input + usage.output) + ' tokens' : 'token count incomplete') +
          ' · ' + (usage.cost === null ? 'cost unavailable' : '$' + usage.cost.toFixed(6) + ' estimated');
        if(calls.length){
          recordRun(workspace,selected,{mode:requestMode,question:requestMode==='chat'?asked:undefined,outcome:completedOutcome,
            error:runError??completedOutcome?.resolutionError,totalMs:measurement.totalMs,firstMs:firstOutput,
            calls:calls.length,attempts:calls.length,valid:calls.filter(call=>call.valid).length,inputTokens:usage.input,outputTokens:usage.output,cost:usage.cost,usageComplete:usage.complete,trace:calls});
          try{await saveWorkspace();}catch{feedback.textContent+=' · Could not save local AI history.';}
          renderRunHistory();
        }
        preview.hidden = cancel.hidden = true;
        run.disabled = auto.disabled = menu.disabled = false;
        if (active === controller) active = undefined;
      }
    }), true);
    const toolbar = el('div', '', 'ai-actions');
    const tabs = el('div', '', 'ai-actions ai-workspace-tabs');
    const labels = {analysis: 'Analyze', chat: 'Chat', topic: 'Suggest topic'};
    function setMode(next) {
      if (run.disabled) return;
      mode = next;
      composer.hidden = conversation.hidden = next !== 'chat';
      result.hidden = next === 'topic';
      run.textContent = next === 'chat' ? 'Send question' : next === 'topic' ? 'Find suggested topics' : 'Analyze tweet';
      for (const node of tabs.children) node.setAttribute('aria-pressed', String(node.dataset.mode === next));
      refreshSession();
      if (next === 'chat') question.focus();
      feedback.textContent = next === 'chat' ? 'Switch models to continue the same conversation. Recent six turns and the saved analysis are sent as context.' : next === 'topic' ? 'Choose Find suggested topics to classify this tweet.' : 'Analyze tweet generates a fresh result with the selected model.';
    }
    for (const [value, label] of Object.entries(labels)) {
      const tab = button(label, () => setMode(value));
      tab.dataset.mode = value;
      tabs.append(tab);
    }
    if (session.analysis) showResult(session.analysis);
    if (session.outcome) showTopics(session.outcome);
    setMode(initialMode);
    const freshTopic=button('Regenerate topic', () => {
      if (run.disabled||busy) return;
      if (mode !== 'topic') return;
      delete session.outcome;
      run.click();
    });
    const chatActions=el('details','','ai-chat-actions');
    chatActions.append(el('summary','Conversation options'),button('Start fresh chat',()=>withWorkspaceLock(async()=>{
      if(run.disabled||!window.confirm('Start a fresh conversation using only the tweet? Previous measurements will be kept.'))return;
      chat=startConversation(workspace);
      question.value='';
      await saveWorkspace();
      setMode('chat');
      updateActions();
    })),button('Chat from selected analysis',()=>withWorkspaceLock(async()=>{
      if(run.disabled||!session.analysis)return;
      if(chat.history.length&&!window.confirm('Start a new conversation from this analysis? Previous measurements will be kept.'))return;
      chat=startConversation(workspace,session.analysis);
      if(session.outcome?.analysis===session.analysis)chat.outcome=session.outcome;
      question.value='';
      await saveWorkspace();
      setMode('chat');
      updateActions();
    })),button('Clear this tweet’s AI history',()=>withWorkspaceLock(async()=>{
      if(run.disabled||!window.confirm('Clear saved AI results and chats for this tweet across all models?'))return;
      workspace=openWorkspace(null,tweet);
      chat=conversationFor(workspace,target);
      await saveWorkspace();
      refreshSession();renderRunHistory();
    })));
    toolbar.append(modelPicker,moreModels(menu,choices),toggle,run,cancel,freshTopic,chatActions);
    function updateActions(){freshTopic.hidden=mode!=='topic';}
    for(const tab of tabs.children)tab.addEventListener('click',updateActions);
    updateActions();
    analyzer.body.replaceChildren(el('p', tweet, 'ai-tweet'), tabs, toolbar,
      el('small', 'Analyze sends this tweet and relevant topic paths to your selected provider.', 'muted'),
      feedback, metrics, preview, result, conversation, composer, topic, applied, historyPanel);
    analyzer.dialog.show();
    } finally {opening=false;}
  }
  return {settings: showSettings, open, catchup:options=>openCatchup({...options,panel,load}), curator:snapshot=>openCurator({snapshot,load,panel,setup:async()=>{
    await settings(undefined,'start');
    if(settingsPanel.dialog.open)await new Promise(resolve=>settingsPanel.dialog.addEventListener('close',resolve,{once:true}));
  }}), benchmark: () => benchmark().catch(error => { benchmarkPanel.body.replaceChildren(el('p', error.message)); if (!benchmarkPanel.dialog.open) benchmarkPanel.dialog.showModal(); })};
}
