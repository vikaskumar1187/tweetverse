// Local recording aid. Only archived fictional examples are loaded, never a provider.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const repo = path.resolve(__dirname, '../..');
const check = process.argv.includes('--check');
const label = 'HISTORICAL TRACE · v1.31.0 · Fictional posts · No live model';

async function replay() {
  const { transcriptComplete, agentPrefix } = await import('../../agent-evidence.mjs');
  const records = {};
  for (const example of ['organize', 'retrieve']) {
    const run = require('./chrome-' + example + '.json');
    assert.equal(run.version, '1.31.0');
    assert.ok(transcriptComplete(run));
    records[agentPrefix + run.id] = run;
  }

  const root = fs.mkdtempSync(path.join(repo, '.trace-preview-'));
  let context;
  try {
    // Copy only tracked extension sources and the shelf's required fixture module.
    const files = execFileSync('git', ['ls-files', '-z', '--', '*.mjs', '*.html', '*.css', 'manifest.json'],
      { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean);
    for (const file of files) {
      if (file.includes('/') && file !== 'benchmarks/session-2/fixtures.mjs') continue;
      const dest = path.join(root, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(repo, file), dest);
    }
    const id = createHash('sha256').update(root).digest('hex').slice(0, 32)
      .replace(/./g, digit => String.fromCharCode(97 + parseInt(digit, 16)));
    context = await chromium.launchPersistentContext('', {
      channel: 'chromium', headless: check, offline: true, acceptDownloads: false,
      args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND',
        '--disable-extensions-except=' + root, '--load-extension=' + root],
    });
    await context.route(/^https?:/, route => route.abort());
    const page = context.pages()[0] ?? await context.newPage();
    page.setDefaultTimeout(7000);
    await page.goto('chrome-extension://' + id + '/shelf.html');
    await page.evaluate(data => chrome.storage.local.set(data), records);
    await page.getByRole('button', { name: 'Curate with AI', exact: true }).click();
    const dialog = page.locator('dialog.curator[open]');
    await dialog.getByText('Run history & evidence', { exact: true }).click();
    const runs = dialog.locator('.agent-history > div > details');
    await runs.first().waitFor();
    assert.equal(await runs.count(), 2);

    // Annotate the temporary window only. Do not edit the extension or archived traces.
    await dialog.evaluate((node, text) => {
      const banner = document.createElement('strong');
      banner.textContent = text;
      banner.style.cssText = 'display:block;position:sticky;top:0;z-index:9;background:#163d36;color:white;padding:12px;text-align:center';
      node.querySelector('.ai-header').append(banner);
    }, label);
    await dialog.getByText(label).waitFor();
    for (const [index, count] of [8, 4].entries()) {
      const row = runs.nth(index);
      const toggle = row.locator('summary').first();
      await toggle.click();
      await row.getByText(/Transcript verified/).waitFor();
      assert.equal(await row.locator('.agent-step').count(), count);
      if (check && index === 0) {
        const retry = row.locator('.agent-step').nth(4);
        await retry.locator('summary').first().click();
        await retry.getByText('Result', { exact: true }).waitFor();
        await retry.getByText('Full prompt with prior turns').click();
        await dialog.getByText(label).waitFor();
        assert.match(await retry.innerText(), /702/);
      }
      await toggle.click();
    }
    await dialog.evaluate(node => { node.scrollTop = 0; });
    console.log('Verified both historical traces in offline extension history. No live inference.');
    if (!check) {
      console.log('Close this Chromium window to end the preview.');
      await page.waitForEvent('close', { timeout: 0 });
    }
  } finally {
    await context?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

replay().catch(error => { console.error(error.message); process.exitCode = 1; });
