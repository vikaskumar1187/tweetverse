// Everything, including the document navigation, is fulfilled in memory.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const {readRenderedPosts} = await import('../x-reader.mjs');
  const browser = await chromium.launch({channel:'chromium', headless:true,
    args:['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    const url = 'https://x.com/i/history';
    await page.route('**/*', route => route.request().url() === url
      ? route.fulfill({contentType:'text/html', body:'<main></main>'}) : route.abort());
    await page.goto(url);
    const article = id => '<article data-href="/fiction/status/'+id+'"><div lang="en">Fixture</div></article>';
    const markup = `
      <a data-testid="AppTabBar_Profile_Link" href="/reader">Profile</a>
      <main><h1>Bookmarks</h1><div role="tablist">
        <button role="tab" aria-selected="true">Bookmarks<span aria-hidden="true" style="opacity:0">Bookmarks</span></button>
        <a href="/i/history" role="tab" aria-selected="false">Likes</a>
      </div><section id="saved">${article(1)}</section>
      <section hidden>${article(2)}</section><section aria-hidden="true">${article(3)}</section>
      </main><aside>${article(4)}</aside>`;
    // Serialize the actual self-contained injected function, without extension or account data.
    const read = () => page.evaluate('(' + readRenderedPosts.toString() + ')(true,true)');
    const mounted = markup.replace('</main>', `
      <section style="opacity:0"><div>${article(5)}</div></section>
      <section style="position:absolute;left:-10000px"><div>${article(6)}</div></section>
      </main>`);
    await page.setContent(mounted);
    const ambiguous = await read();
    assert.deepEqual(ambiguous.posts.map(p => p.url), []);
    assert.equal(ambiguous.bookmarkView, false);
    const linked = mounted.replace('<button ', '<button aria-controls="saved" ');
    const reverse = mounted.replace('<button ', '<button id="saved-tab" ')
      .replace('id="saved"', 'id="saved" role="tabpanel" aria-labelledby="saved-tab"');
    for (const valid of [
      linked, reverse,
      linked.replace(article(1), article(1) +
        '<div style="opacity:0"><div>'+article(7)+'</div></div>' +
        '<div style="transform:translateX(-200vw)">'+article(8)+'</div>' +
        '<div style="position:absolute;top:200vh">'+article(9)+'</div>'),
    ]) {
      await page.setContent(valid);
      const result = await read();
      assert.equal(result.owner, 'reader');
      assert.equal(result.bookmarkView, true);
      assert.deepEqual(result.posts.map(p => p.url), ['https://x.com/fiction/status/1']);
    }
    for (const variant of [
      linked.replace('true','false').replace('role="tab" aria-selected="false">Likes','role="tab" aria-selected="true">Likes'),
      linked.replace('aria-selected="false"', 'aria-selected="true"'),
      linked.replace('aria-selected="true"', 'aria-selected="false"'),
      linked.replace('>Bookmarks<span', '>Likes<span'),
      linked.replace('<button ', '<button aria-label="Likes" '),
      linked.replace('<button ', '<button hidden '),
      linked.replace('aria-controls="saved"', 'aria-controls="missing"'),
      linked.replace('role="tablist"', 'role="tablist" aria-hidden="true"'),
      markup,
      linked.replace('<a href=', '<a aria-controls="saved" href='),
      linked.replace('id="saved"', 'id="saved" aria-labelledby="likes"'),
      linked.replace('id="saved"', 'id="saved" style="opacity:0"'),
      linked.replace('</main>', '<section id="saved"></section></main>'),
      reverse.replace('<a href=', '<a id="saved-tab" href='),
      reverse.replace('</main>', '<section role="tabpanel" aria-labelledby="saved-tab"></section></main>'),
    ]) {
      await page.setContent(variant);
      const rejected = await read();
      assert.equal(rejected.bookmarkView, false);
      assert.deepEqual(rejected.posts, []);
    }
    console.log('PASS fictional history DOM, linked panels, hidden and offscreen posts, ambiguous views rejected');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode=1;});
