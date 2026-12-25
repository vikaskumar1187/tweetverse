// Run with Playwright installed, using an isolated Chromium profile and simulated servers.
const {chromium}=require('playwright');
const http=require('node:http'),crypto=require('node:crypto'),path=require('node:path'),assert=require('node:assert/strict');
const fs=require('node:fs');
const memoryOnly=process.argv.includes('--memory-only');
const offline=memoryOnly||process.argv.includes('--offline');
const repo=path.resolve(__dirname,'..');
const build=process.argv.find(arg=>arg.startsWith('--extracted='));
if(build&&!offline)throw Error('Use --offline with an extracted build.');
const root=build ? path.resolve(build.slice('--extracted='.length)) :
  fs.mkdtempSync(path.join(repo,'.provider-browser-'));
if(!build){
  process.on('exit',()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const name of fs.readdirSync(repo).filter(n=>/\.(mjs|css|html)$/.test(n))){
    fs.copyFileSync(path.join(repo,name),path.join(root,name));
  }
  fs.mkdirSync(path.join(root,'benchmarks/session-2'),{recursive:true});
  fs.copyFileSync(path.join(repo,'benchmarks/session-2/fixtures.mjs'),path.join(root,'benchmarks/session-2/fixtures.mjs'));
  const manifest=require('../manifest.json');
  manifest.host_permissions=['http://127.0.0.1/*'];
  manifest.optional_host_permissions=manifest.optional_host_permissions.filter(item=>!manifest.host_permissions.includes(item));
  fs.writeFileSync(path.join(root,'manifest.json'),JSON.stringify(manifest));
}
const id=crypto.createHash('sha256').update(root).digest('hex').slice(0,32).replace(/./g,n=>String.fromCharCode(97+parseInt(n,16)));
const calls=[];
const threadExchanges=[];
let releaseSecondTurn;
const secondTurn=new Promise(resolve=>{releaseSecondTurn=resolve;});
const server=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=JSON.parse(raw||'{}');
  calls.push([req.url,body.model]);
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
  if(req.method==='OPTIONS')return res.end();
  if(req.url==='/api/tags')return res.end(JSON.stringify({models:[{name:'local:a'},{name:'local:b'}]}));
  if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'custom-a'},{id:'custom-b'}]}));
  const text=body.messages?.[0]?.content||'';
  const topicSuggestions=[{kind:'review',topicId:'',name:'',parentId:''}];
  const answer=text.includes('Answer the question using')?{answer:'Simulated chat response',topicSuggestions}:
    text.includes('Classify the tweet only')?{topicSuggestions}:
    text.includes('Reuse an existing topic')?{decision:'review',topicId:'',name:'',parentId:'',reason:'Sample'}:text.includes('status equal to ok')?{status:'ok'}:text.includes('You curate local posts')?
    {purpose:'Search',action:text.includes('"step":2')?{name:'finish',summary:'No sample results',picks:[]}:
    {name:'search_tweets',query:'no results',author:'',since:'',through:''}}:
    {summary:'Sample',keyPoints:['Sample'],practicalRelevance:'Sample',topicSuggestions:[{kind:'review',topicId:'',name:'',parentId:''}]};
  let content=JSON.stringify(answer);
  if(text.includes('classify untagged bookmarks only')){
    const input=JSON.parse(text.split('\nReturn only JSON matching this schema:')[0]);
    if(input.step===2)await secondTurn;
    const steps=[
      {name:'search_tweets',query:'',author:'',since:'',through:''},
      {name:'check_saved_tweets',ids:['400']},
      {name:'get_topic_hierarchy',query:''},
      {name:'finish',summary:'One relevant bookmark',picks:[{id:'400',topic:'ai',reason:'About AI agents'}]}
    ];
    content=JSON.stringify({purpose:'Review bookmarks',action:steps[input.step-1]});
  }
  if(text.includes('Review the captured thread')){
    const input=JSON.parse(text.split('\nReturn only JSON matching this schema:')[0]);
    const steps=[
      {name:'search_tweets',query:'weather',author:'',since:'',through:''},
      {name:'get_tweet_thread',id:'300'},
      {name:'check_saved_tweets',ids:['300']},
      {name:'finish',summary:'Captured thread verified',picks:[{id:'300',topic:'',reason:'Stored continuation'}]}
    ];
    content=JSON.stringify({purpose:'Inspect saved thread',action:steps[input.step-1]});
    const [prompt,inlineSchema]=text.split('\nReturn only JSON matching this schema: ');
    threadExchanges.push({prompt,schema:body.format??JSON.parse(inlineSchema),content});
  }
  if(req.url==='/api/chat')return res.end(JSON.stringify({message:{content},done:true})+'\n');
  res.end('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\ndata: [DONE]\n\n');
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const local='http://127.0.0.1:'+server.address().port;
  const ctx=await chromium.launchPersistentContext('',{headless:true,channel:'chromium',args:[...(offline?['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']:[]),'--disable-extensions-except='+root,'--load-extension='+root]});
  if(build){
    // Keep the packaged manifest byte-identical. Mock the loopback permission UI only.
    await ctx.addInitScript(()=>{
      if(location.protocol!=='chrome-extension:')return;
      const loopback=async ({origins})=>origins.length===1&&origins[0]==='http://127.0.0.1/*';
      chrome.permissions.contains=loopback;
      chrome.permissions.request=loopback;
    });
    console.log('Testing extracted package with simulated loopback permission');
  }
  if(memoryOnly){
    const records=new Map();
    await ctx.exposeBinding('fixtureRecords',({page},operation,value)=>{
      if(!page.url().startsWith('chrome-extension://'+id+'/'))throw Error('Unexpected origin');
      if(operation==='get'){
        const keys=value==null?[...records.keys()]:[value].flat();
        return Object.fromEntries(keys.filter(k=>records.has(k)).map(k=>[k,records.get(k)]));
      }
      if(operation==='set')for(const [k,v] of Object.entries(value))records.set(k,v);
      if(operation==='remove')for(const k of [value].flat())records.delete(k);
    });
    await ctx.addInitScript(()=>{
      if(location.protocol!=='chrome-extension:')return;
      const local={
        get:keys=>window.fixtureRecords('get',keys),
        set:values=>window.fixtureRecords('set',values),
        remove:keys=>window.fixtureRecords('remove',keys)
      };
      Object.defineProperty(chrome,'storage',{value:{local,onChanged:{addListener(){}}}});
    });
  }
  if(offline){
    await ctx.route(/^https?:/,route=>new URL(route.request().url()).origin===local
      ?route.continue():route.abort());
  }
  const page=await ctx.newPage();
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  try{
    const pairing='simulated-pairing-token-for-tests-only';
    await page.route('http://127.0.0.1:43127/ai/**',route=>{
      const request=route.request();
      if(request.headers().authorization!=='Bearer '+pairing)return route.fulfill({status:403,json:{}});
      if(request.url().endsWith('/backup-keys'))return route.fulfill({json:{keys:{openai:'fake-portable-key'}}});
      if(request.url().endsWith('/status'))return route.fulfill({json:{available:{openai:true,gemini:false,openrouter:false}}});
      if(request.url().endsWith('/models'))return route.fulfill({json:{models:[{id:'gpt-4.1-mini',name:'Demo OpenAI'}]}});
      return route.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify({status:'ok'})}}]})+'\n\n'});
    });
    // Emulate the active tab boundary only. Run the actual reader on rendered markup.
    const popup=await ctx.newPage();
    popup.setDefaultTimeout(5000);
    await popup.addInitScript(()=>{
      chrome.tabs.query=async()=>[{id:1,url:'https://x.com/sample/status/300'}];
      chrome.scripting.executeScript=async({func})=>{
        const fixture=document.createElement('section');
        fixture.innerHTML=['Weather tools','Stored continuation'].map((body,index)=>
          '<article data-href="/sample/status/'+(300+index)+'"><div data-testid="tweetText">'+body+'</div></article>').join('');
        document.body.append(fixture);
        try{return [{result:func()}];}finally{fixture.remove();}
      };
    });
    await popup.goto('chrome-extension://'+id+'/capture.html');
    await popup.locator('#choices input').nth(1).check();
    await popup.locator('[name=topics]').fill('weather');
    await popup.locator('[name=note]').fill('Keep this note');
    await popup.getByText('Save to shelf').click();
    await popup.getByText('Saved 2 posts.').waitFor();
    await popup.close();
    await page.goto('chrome-extension://'+id+'/shelf.html');
    await click('My Feed');
    await page.locator('#query').fill('weather');
    await page.getByText('✦ Analyze',{exact:true}).first().waitFor();
    await page.reload();
    await click('My Feed');
    const stored=await page.evaluate(async()=>(await chrome.storage.local.get('post:300'))['post:300']);
    assert.equal(stored.note,'Keep this note');
    assert.deepEqual(stored.topics,['weather']);
    assert.deepEqual(stored.posts.map(p=>p.id),['300','301']);
    console.log('PASS popup reader, thread capture, My Feed, search, notes and reload');
    await click('Curate with AI');
    await click('Set up AI provider');
    const dialog=page.locator('dialog[open]').first();
    const inside=name=>dialog.getByRole('button',{name,exact:true}).click();
    await dialog.getByPlaceholder('Enter local bridge token').fill('invalid'.repeat(6));
    await inside('Pair & check');
    await dialog.getByText(/Pairing failed/).waitFor();
    await dialog.getByPlaceholder('Enter local bridge token').fill(pairing);
    await inside('Pair & check');
    await inside('Use OpenAI');
    await dialog.getByText('Refresh models',{exact:true}).waitFor();
    await inside('Test & save');
    await dialog.getByText(/Saved · Last tested/).waitFor();
    console.log('PASS rejected bad pairing, paired with simulated companion and saved cloud model');
    await inside('Import & export');
    await dialog.getByLabel('Export as').selectOption('plain');
    page.once('dialog',d=>d.accept());
    const [privateFile]=await Promise.all([page.waitForEvent('download'),inside('Download plain JSON')]);
    const backup=JSON.parse(fs.readFileSync(await privateFile.path(),'utf8'));
    assert.equal(backup.targets[0].apiKey,'fake-portable-key');
    assert.equal(backup.targets[0].apiKeyEnv,undefined);
    await dialog.getByLabel('Restore from').selectOption('plain');
    await dialog.locator('input[type=file]').setInputFiles({name:'private.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
    await dialog.getByText(/API key included/).first().waitFor();
    assert.ok(!(await dialog.innerText()).includes('fake-portable-key'));
    console.log('PASS approved portable API key export and masked preview');
    await inside('Connections');
    for(const [start,url,model] of [['Local server',local,'local:a'],['Custom provider',local+'/v1','custom-a']]){
      await inside(start);
      await dialog.locator('input[type=url]').fill(url);
      await inside('Load models');
      await dialog.getByText('Refresh models',{exact:true}).waitFor();
      await dialog.locator('.ai-model-catalog select').first().selectOption(model);
      await dialog.getByText('Use as default',{exact:true}).locator('input').check();
      await inside('Test connection');
      await dialog.getByText('Save changes',{exact:true}).waitFor();
      await inside('Save changes');
      await dialog.getByText(/Saved · Last tested/).waitFor();
      console.log('Verified and saved',model);
      await inside('Connections');
    }
    await inside('Close');
    await dialog.getByText('Run agent',{exact:true}).waitFor();
    await inside('Close');
    await page.reload();
    await click('Curate with AI');
    assert.match(await dialog.locator('select[aria-label="AI model"]').inputValue(),/custom-a/);
    await dialog.getByText('More models',{exact:true}).click();
    await dialog.getByPlaceholder('Search providers and models').fill('local:b');
    await dialog.locator('.model-results button').first().click();
    await dialog.getByLabel('Search source').selectOption('feed');
    const limit=dialog.getByLabel('Required spending cap in USD');
    const beforeCap=calls.length;
    await limit.fill('0.10');
    await inside('Run agent');
    await dialog.getByText(/Run blocked/).waitFor();
    assert.equal(calls.length,beforeCap);
    console.log('PASS required cap blocks before simulated dispatch');
    await limit.fill('');
    await inside('Run agent');
    await dialog.getByText('No sample results',{exact:true}).waitFor();
    await inside('Close');
    await page.evaluate(async()=>{
      const bookmark=(id,owner)=>({id,handle:'sample',url:'https://x.com/sample/status/'+id,text:'How AI agents use tools',
        date:new Date().toISOString(),bookmarkOwners:[owner],topics:[],disposition:'new',note:'Keep my notes'});
      await chrome.storage.local.set({'ui:x-account':'reader','post-topics':['ai'],'post:400':bookmark('400','reader'),'post:401':bookmark('401','other')});
    });
    await page.reload();
    const pagesBefore=ctx.pages().length;
    await click('Curate with AI');
    const picker=dialog.getByLabel('Starter prompt'),goal=dialog.getByLabel('Research goal');
    const beforeDraft=calls.length;
    for(const name of ['useful','reading','links','repeats','topics']){
      await picker.selectOption(name);
      assert.ok((await goal.inputValue()).length>60);
    }
    await picker.selectOption('research-custom');
    assert.equal(await goal.inputValue(),'');
    await goal.fill('Personal draft');
    await picker.selectOption('reading');
    await goal.fill('Edited reading list');
    await inside('Organize my saved bookmarks');
    assert.equal(await picker.inputValue(),'classify');
    await picker.selectOption('strict');
    assert.match(await goal.inputValue(),/subtopic/);
    await dialog.getByLabel('Search source').selectOption('feed');
    assert.equal(await goal.inputValue(),'Edited reading list');
    await picker.selectOption('research-custom');
    assert.equal(await goal.inputValue(),'Personal draft');
    await inside('Organize my saved bookmarks');
    await picker.selectOption('classify');
    assert.equal(calls.length,beforeDraft);
    console.log('PASS editable starter prompts, custom drafts and no automatic AI calls');
    await dialog.getByLabel('Follow live steps').check();
    await dialog.getByText(/1 untagged bookmark stored/).waitFor();
    await inside('Run agent');
    try{
      await dialog.locator('.agent-progress').filter({hasText:'Turn 2 of 10'}).waitFor();
      const first=dialog.locator('.agent-activity .agent-step[open]');
      await first.getByText('Result',{exact:true}).waitFor();
      assert.match(await first.innerText(),/search_tweets/);
      assert.match(await first.innerText(),/400/);
    }finally{ releaseSecondTurn(); }
    await dialog.getByText('One relevant bookmark',{exact:true}).waitFor();
    assert.equal(await dialog.locator('.agent-activity .agent-step').count(),4);
    const steps=dialog.locator('.agent-activity .agent-step');
    assert.equal(await steps.last().getAttribute('open'),'');
    await steps.nth(1).locator('summary').first().click();
    await steps.nth(1).getByText('Action and arguments',{exact:true}).waitFor();
    await steps.nth(1).getByText('Result',{exact:true}).waitFor();
    await steps.nth(1).getByText('Available tools and schemas').click();
    await steps.nth(1).getByText('Full prompt with prior turns').click();
    assert.match(await steps.nth(1).innerText(),/search_tweets/);
    console.log('PASS follow live steps, action arguments, results, schema and prior turns');
    const readBookmarks=()=>page.evaluate(()=>chrome.storage.local.get(['post:400','post:401']));
    const beforeApply=await readBookmarks();
    assert.deepEqual(beforeApply['post:400'].topics,[]);
    if(memoryOnly){
      await dialog.getByRole('button',{name:'Apply topic'}).waitFor();
      assert.deepEqual(await readBookmarks(),beforeApply);
    }else{
      await inside('Apply topic');
      await dialog.getByText('Topic saved locally').waitFor();
      const afterApply=await readBookmarks();
      assert.deepEqual(afterApply['post:400'],{...beforeApply['post:400'],topics:['ai']});
      assert.deepEqual(afterApply['post:401'],beforeApply['post:401']);
    }
    assert.equal(ctx.pages().length,pagesBefore);
    await inside('Close');
    await page.reload();
    await click('Curate with AI');
    await dialog.getByText('Run history & evidence',{exact:true}).click();
    const history=dialog.locator('.agent-history');
    await history.getByText('Export full log',{exact:true}).first().waitFor({state:'attached'});
    await history.locator('div > details').first().locator('summary').first().click();
    await history.getByText(/Transcript verified/).first().waitFor();
    if(!memoryOnly)await history.getByText('Your decisions',{exact:true}).waitFor();
    page.once('dialog',d=>d.accept());
    const [download]=await Promise.all([page.waitForEvent('download'),history.getByText('Export full log',{exact:true}).first().click()]);
    const raw=fs.readFileSync(await download.path(),'utf8');
    const evidence=JSON.parse(raw);
    // Intercept writes in the disposable profile without touching the OS clipboard.
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{
      value:{writeText:async text=>{window.copiedLog=text;}}
    }));
    for(const format of ['Markdown','JSON']){
      page.once('dialog',d=>d.accept());
      await history.getByText('Copy '+format,{exact:true}).first().click();
      await history.getByText(format+' copied',{exact:true}).first().waitFor();
      const copied=await page.evaluate(()=>window.copiedLog);
      if(format==='JSON')assert.deepEqual(JSON.parse(copied),evidence);
      else {
        assert.ok(copied.includes('Turn 4 · finish · Final answer'));
        assert.equal(copied.includes('Approved changes'),!memoryOnly);
        assert.ok(copied.includes(JSON.stringify(evidence,null,2).split('\n').map(line=>'    '+line).join('\n')));
      }
    }
    console.log('PASS copied Markdown and JSON match downloaded history');
    if(memoryOnly)assert.deepEqual(evidence.actions,[]);
    else assert.equal(evidence.actions[0].topic,'ai');
    assert.equal(evidence.metrics.successful,3);
    assert.equal(evidence.log.length,4);
    assert.equal(JSON.parse(evidence.log[3].prompt).history.length,3);
    assert.ok(!raw.includes(pairing));
    await inside('Close');
    console.log('PASS provider setup, four-turn bookmark review, reload, score and JSON export',memoryOnly?'(in-memory only, no approvals)':'(explicit approval)');
    await click('Compare models');
    await dialog.getByText('More models',{exact:true}).nth(1).waitFor();
    assert.equal(await dialog.getByText('More models',{exact:true}).count(),2);
    await dialog.getByText('More models',{exact:true}).nth(1).click();
    await dialog.locator('.more-models[open] .model-results button').filter({hasText:'local:a'}).first().click();
    await inside('Run six tasks on both models');
    await dialog.getByText(/Run finished/).waitFor({timeout:15000});
    const records=await page.evaluate(async()=>(await chrome.storage.local.get('ai:benchmark-results'))['ai:benchmark-results']);
    assert.equal(records.length,2);
    assert.ok(records.every(record=>record.cases.length===6 && record.cases.every(item=>!item.error)));
    await inside('Close');
    await click('My Feed');
    await click('Curate with AI');
    await dialog.getByLabel('Research goal').fill('Review the captured thread');
    await inside('Run agent');
    await dialog.getByText('Captured thread verified',{exact:true}).first().waitFor();
    page.once('dialog',d=>d.accept());
    await dialog.getByText(/Transcript verified/).first().waitFor();
    await dialog.getByRole('button',{name:'Copy Markdown',exact:true}).waitFor();
    const [file]=await Promise.all([page.waitForEvent('download'),inside('Export agent log')]);
    const saved=JSON.parse(fs.readFileSync(await file.path(),'utf8'));
    assert.equal(saved.log[1].result.parts[1].text,'Stored continuation');
    assert.equal(saved.metrics.successful,3);
    assert.deepEqual(saved.answer,saved.log.at(-1).result);
    assert.equal(threadExchanges.length,4);
    assert.equal(saved.log.length,threadExchanges.length);
    for(const [index,step] of saved.log.entries()){
      const exchange=threadExchanges[index];
      assert.equal(step.prompt,exchange.prompt);
      assert.deepEqual(step.responseSchema,exchange.schema);
      assert.equal(step.response,exchange.content);
      const prompt=JSON.parse(step.prompt);
      assert.equal(prompt.goal,saved.goal);
      assert.equal(prompt.history.length,index);
      prompt.history.forEach((prev,j)=>{
        assert.equal(prev.step,j+1);
        assert.equal(prev.callId,saved.log[j].callId);
        assert.equal(prev.purpose,saved.log[j].purpose);
        assert.equal(prev.response,saved.log[j].response);
        assert.deepEqual(prev.call,saved.log[j].call);
        assert.deepEqual(prev.result,saved.log[j].result);
      });
    }
    console.log('PASS captured thread → agent → complete downloaded transcript');
    await inside('Close');
    await click('✦ Analyze');
    for(const [tab,action,model] of [['Analyze','Analyze tweet','local:b'],['Chat','Send question','custom-b'],['Suggest topic','Find suggested topics','local:a']]){
      await inside(tab);
      await dialog.getByText('More models',{exact:true}).click();
      await dialog.getByPlaceholder('Search providers and models').fill(model);
      await dialog.locator('.model-results button').filter({hasText:new RegExp('^'+model+'( |$)')}).first().click();
      if(tab==='Chat')await dialog.locator('textarea:visible').fill('What is this?');
      const before=calls.length;
      await inside(action);
      const expected=['Analyze','Chat','Suggest topic'].indexOf(tab)+1;
      await dialog.getByText('AI results & measurements · '+expected,{exact:true}).waitFor();
      assert.ok(calls.length>before);
      assert.equal(calls[before][1],model);
      const run=await page.evaluate(async()=>(await chrome.storage.local.get('ai:workspace:300'))['ai:workspace:300'].runs[0]);
      assert.equal(run.error,undefined);
      console.log('PASS',tab,model);
    }
    assert.deepEqual(errors,[]);
    assert.ok(calls.some(([route,model])=>route==='/api/chat'&&model==='local:b'));
    console.log('PASS persistence, switching, curation, comparison',calls.length,'local requests');
  }catch(error){
    console.log(errors,calls.slice(-5),(await page.locator('dialog[open]').innerText({timeout:1000}).catch(()=>'' )).slice(-850));
    throw error;
  }finally{await ctx.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>server.close());
