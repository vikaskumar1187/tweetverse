// Disposable extension and synthetic account. No actual OAuth, grants or HTTP.
const fixture = require('./catchup-fiction.cjs');
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');


(async () => {
  const repo = path.join(__dirname,'..');
  const root = fs.mkdtempSync(path.join(repo,'.catchup-fixture-'));
  const demo = process.argv.includes('--demo');
  let context;
  try {
    for (const name of fs.readdirSync(repo).filter(n => /\.(mjs|css|html)$/.test(n) || n === 'manifest.json')) {
      fs.copyFileSync(path.join(repo,name),path.join(root,name));
    }
    fs.mkdirSync(path.join(root,'benchmarks/session-2'),{recursive:true});
    fs.copyFileSync(path.join(repo,'benchmarks/session-2/fixtures.mjs'),path.join(root,'benchmarks/session-2/fixtures.mjs'));

    const id = crypto.createHash('sha256').update(root).digest('hex').slice(0,32)
      .replace(/./g,n => String.fromCharCode(97 + parseInt(n,16)));
    context = await chromium.launchPersistentContext('',{headless:!demo,channel:'chromium',
      args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND',
        '--disable-extensions-except='+root,'--load-extension='+root]});
    await context.route(/^https?:/,route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(5000); const until = async pred => { for (let i=0; i<100; i++) { if (await page.evaluate(pred)) return; await new Promise(r=>setTimeout(r,50)); } throw Error('Wait timed out'); };
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({accounts, turns}) => {
      if (location.protocol !== 'chrome-extension:') return;
      const records = window.fixture = {
        ...Object.fromEntries(accounts.map(({handle,topics})=>['person:'+handle,{handle,topics}])),
        'ai:config':{defaultId:'test',targets:[{provider:'ollama',id:'test',model:'SIMULATION · scripted responses'}]}
      };
      const local = {
        get:async keys => Object.fromEntries((keys == null ? Object.keys(records) : [keys].flat())
          .filter(key => key in records).map(key => [key,records[key]])),
        set:async changes => Object.assign(records,changes),
        remove:async () => {}
      };
      Object.defineProperty(chrome,'storage',{value:{local,onChanged:{addListener(){}}}});
      window.permissionCalls = []; chrome.permissions.request = async () => { window.permissionCalls.push(navigator.userActivation.isActive); if (!navigator.userActivation.isActive) throw Error('Gesture required'); return true; };
      window.calls = [];
      window.fetch = async (url,options) => {
        const {pathname,searchParams} = new URL(url);
        window.calls.push(pathname);
        if (pathname === '/health') return Response.json({configured:true,catchupVersion:window.version ?? 2});
        if (pathname === '/catchup') {
          if (window.hold) return new Promise((resolve,reject) => {
            window.waiting = true;
            options.signal.addEventListener('abort',() => {
              window.aborted = true;
              reject(options.signal.reason);
            });
          });
          const handle = searchParams.get('handle');
          const account = accounts.find(a => a.handle === handle);
          const {posts,issue = ''} = account;
          return Response.json({handle,received:posts.length,pages:issue ? 0 : 1,issue,posts:posts.map((post,i) =>
            ({...post,handle,date:new Date(Number(searchParams.get('end')) - (i+1)*3600000).toISOString()}))});
        }
        if (pathname !== '/api/chat') throw Error('Unexpected request');
        const {step} = JSON.parse(JSON.parse(options.body).messages[0].content);
        if (step === window.failStep) throw Error('Simulated provider failure');
        const content = JSON.stringify(turns[step-1]);
        return new Response(JSON.stringify({message:{content},done:true})+'\n');
      };
      window.confirm = () => window.approve === true;
    }, fixture);
    await page.goto('chrome-extension://'+id+'/shelf.html');
    await page.locator('#people .person').first().waitFor({state:'attached'});
    await page.click('#open-catchup');
    const dialog = page.locator('.catchup');
    await dialog.locator('h2').evaluate(title => {
      title.textContent += ' · SIMULATION · Fictional X posts and scripted model';
      document.title = title.textContent;
      const header = title.parentElement;
      Object.assign(header.style,{position:'sticky',top:'0',background:'#fff4cd',zIndex:'5'});
      title.closest('dialog').addEventListener('click',event => {
        if (event.target.closest('a')) event.preventDefault();
      });
    });
    await dialog.getByPlaceholder('What do you want to understand?').fill(fixture.topic);
    const source = dialog.getByLabel('Post source');
    assert.equal(await source.inputValue(),'cached');
    await source.selectOption('live'); // Existing simulated timeline walkthrough.
    await dialog.getByLabel('Category including').selectOption(fixture.category);
    const run = dialog.getByRole('button', {name:/^(Review & run|Run reviewed plan)$/});
    await run.click();
    assert.deepEqual(await page.evaluate(()=>window.calls),[]);
    assert.deepEqual(await page.evaluate(()=>window.permissionCalls),[]); await dialog.getByPlaceholder('What do you want to understand?').fill(fixture.topic+' '); assert.equal(await run.textContent(),'Review & run'); await dialog.getByPlaceholder('What do you want to understand?').fill(fixture.topic); await run.click(); assert.deepEqual(await page.evaluate(()=>window.permissionCalls),[]); await page.evaluate(()=>window.approve=true);
    await run.click();
    await dialog.getByText('Your brief').waitFor(); assert.deepEqual(await page.evaluate(()=>window.permissionCalls),[true]);
    const cards = dialog.locator('section').filter({has:page.locator('blockquote')});
    assert.equal(await cards.count(),2);
    for (const [index,idea] of fixture.turns[3].action.ideas.entries()) {
      const card = cards.nth(index);
      assert.equal(await card.locator('p').first().textContent(),index ? 'Difference' : 'Connection');
      assert.ok((await card.innerText()).includes(idea.context));
      assert.deepEqual(await card.locator('blockquote').allTextContents(),idea.sources.map(s => '“'+s.quote+'”'));
      assert.deepEqual(await card.locator('a').evaluateAll(links => links.map(a => a.href)),
        idea.sources.map(({id},i) => 'https://x.com/'+(i ? 'sim_api' : 'sim_client')+'/status/'+id));
    }
    assert.match(await dialog.innerText(),/sim_ops.*Protected account/);
    assert.equal(await dialog.locator('pre').count(),4);
    const all = dialog.getByText('All fetched posts (5)');
    await all.click();
    assert.match(await dialog.innerText(),/A new bicycle/);
    assert.equal(await page.evaluate(()=>Object.keys(window.fixture).some(k=>k.startsWith('post:'))),false);
    assert.deepEqual(errors,[]);
    if (demo) {
      await all.click();
      await dialog.getByText('Your brief').evaluate(node => {
        node.style.scrollMarginTop = '85px';
        node.scrollIntoView();
      });
      console.log('Fictional simulation. Press Enter in this terminal to close.');
      await new Promise(resolve => process.stdin.once('data',resolve));
      return;
    }
    await page.evaluate(() => {
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {
        blob.text().then(text => window.exported = JSON.parse(text));
        return create(blob);
      };
      HTMLAnchorElement.prototype.click = () => {};
    });
    await dialog.getByText('Export run JSON').click();
    await page.evaluate(async()=>{ for (let i=0; i<100 && !window.exported; i++) await new Promise(r=>setTimeout(r,50)); if (!window.exported) throw Error('Export timed out'); });
    const exported = await page.evaluate(()=>window.exported);
    assert.equal(exported.log.length,4);
    assert.equal(JSON.parse(exported.log[3].prompt).history.length,3);
    assert.equal(exported.log[1].result.previews.length,5);
    assert.deepEqual(exported.log[2].result.map(p=>p.id),['1','2','4','5']);
    assert.deepEqual(exported.log[3].result,fixture.turns[3].action.ideas);
    await dialog.locator('section').filter({hasText:'A timeout means'}).getByText('Save to My Feed').click();
    await dialog.getByText('In My Feed').waitFor();
    assert.equal(await page.evaluate(()=>window.fixture['post:1'].disposition),'liked');
    assert.deepEqual(await page.evaluate(()=>window.calls),
      ['/health','/api/chat','/api/chat','/catchup','/catchup','/catchup','/api/chat','/api/chat']);
    assert.deepEqual(errors,[]);
    assert.match(await dialog.innerText(),/do not prove/);
    await page.evaluate(() => {
      window.fixture['post:2'] = {id:'2',disposition:'skipped',note:'Keep'};
    });
    await dialog.locator('section').filter({hasText:'We wait longer'}).getByText('Save to My Feed').click();
    await dialog.getByText(/Unchanged · Restore/).waitFor();
    assert.equal(await page.evaluate(()=>window.fixture['post:2'].disposition),'skipped');

    await page.evaluate(()=>{window.version=1;window.calls=[];});
    await run.click(); await run.click();
    await dialog.getByText(/Restart the updated companion/).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.calls),['/health']);

    await page.evaluate(()=>{window.version=2;window.hold=true;window.calls=[];});
    await run.click(); await run.click();
    await until(()=>window.waiting);
    await dialog.getByText('Stop run').click();
    await until(()=>window.aborted);
    await until(()=>document.querySelector('.catchup .ai-status').textContent.includes('Stopped'));
    assert.deepEqual(await page.evaluate(()=>window.calls),['/health','/api/chat','/api/chat','/catchup']);

    await page.evaluate(()=>{window.hold=false;window.failStep=4;window.exported=null;});
    await run.click(); await run.click();
    await until(()=>document.querySelector('.catchup .ai-status').textContent.includes('Export this trace'));
    await dialog.getByText('All fetched posts (5)').waitFor();
    await dialog.getByRole('button',{name:'Close'}).click();
    await page.click('#open-catchup');
    await dialog.getByText('Export last trace from this tab').click();
    await until(()=>window.exported);
    const failed = await page.evaluate(()=>window.exported);
    assert.equal(failed.status,'failed');
    assert.equal(failed.log[2].result.length,4);
    assert.equal(failed.log[3].error,'Model request failed.');
    assert.deepEqual(errors,[]);
    console.log('PASS version gate, skipped record, abort and failed trace recovery');
    console.log('PASS simulated shelf: confirmation, category, coverage, citations, trace, review and explicit save');
  } catch (error) {
    const page = context?.pages().at(-1);
    console.error(await page?.locator('.catchup .ai-status').allTextContents());
    throw error;
  } finally {
    await context?.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
})().catch(error => {console.error(error);process.exitCode=1;});
