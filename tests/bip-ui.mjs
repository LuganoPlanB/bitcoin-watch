import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { ChromeProtocol } from './browser-protocol.mjs';
import { createPreviewServer } from '../scripts/preview.mjs';
import { validateBipCatalog } from '../scripts/lib/bip-pages.mjs';

test('BIP lookup and detail work under a deployment subpath across widths, enlarged text and appearances', { timeout: 180000 }, async (t) => {
  assert.ok(process.env.UI_EVIDENCE_DIR, 'Set UI_EVIDENCE_DIR to an authorized evidence directory.');
  const evidence = resolve(process.env.UI_EVIDENCE_DIR);
  const siteRoot = resolve(process.env.UI_SITE_ROOT ?? '_site');
  const catalogPath = resolve(process.env.UI_BIP_CATALOG ?? 'data/bips.json');
  const catalog = validateBipCatalog(JSON.parse(await readFile(catalogPath, 'utf8')));
  const selected = [...catalog.proposals].filter((proposal) => proposal.history.some((event) => event.diffs.length)).sort((a, b) => (b.metadata.title?.length ?? 0) - (a.metadata.title?.length ?? 0))[0];
  assert.ok(selected, 'The browser fixture must contain a revision with a changed-file link.');
  const lastChange = [...selected.history].reverse().find((event) => event.diffs.length);
  const diff = lastChange.diffs[0];
  const expectedDiff = `${lastChange.commitUrl}#diff-${createHash('sha256').update(diff.path).digest('hex')}`;
  const prefix = '/bitcoin-watch';
  await mkdir(evidence, { recursive: true });
  const profile = await mkdtemp(join(evidence, 'chrome-profile-'));
  const server = createPreviewServer(siteRoot);
  const serve = server.listeners('request')[0];
  server.removeAllListeners('request');
  server.on('request', (request, response) => {
    if (!request.url.startsWith(`${prefix}/`)) { response.writeHead(404).end('Outside deployment subpath'); return; }
    request.url = request.url.slice(prefix.length);
    void serve(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = `${origin}${prefix}`;
  const args = ['--headless', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', `--user-data-dir=${profile}`, 'about:blank'];
  const browser = process.env.BROWSER_EXECUTABLE ?? '/usr/bin/google-chrome';
  const chrome = spawn(browser, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const stderr = createWriteStream(join(evidence, 'chrome.log'));
  chrome.stderr.pipe(stderr);
  let protocol;
  t.after(async () => {
    try {
      if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) {
        const exited = once(chrome, 'exit');
        const wait = async () => {
          let timer;
          try { return await Promise.race([exited.then(() => true), new Promise((resolve) => { timer = setTimeout(() => resolve(false), 2000); })]); }
          finally { clearTimeout(timer); }
        };
        if (protocol) void protocol.send('Browser.close').catch(() => {});
        if (!protocol || !await wait()) { chrome.kill('SIGTERM'); if (!await wait()) { chrome.kill('SIGKILL'); assert.ok(await wait(), 'Browser did not exit after bounded shutdown'); } }
      }
    } finally {
      await new Promise((resolve) => server.close(resolve)); stderr.end();
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      await writeFile(join(evidence, 'cleanup.json'), `${JSON.stringify({ browserPid: chrome.pid ?? null, exitCode: chrome.exitCode, signalCode: chrome.signalCode, profileRemoved: true, serverClosed: true, sandboxDisabled: false })}\n`);
    }
  });
  await once(chrome, 'spawn');
  protocol = new ChromeProtocol(chrome);
  const { targetId } = await protocol.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await protocol.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => protocol.send(method, params, sessionId);
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const navigate = async (url) => {
    const loaded = protocol.wait('Page.loadEventFired', sessionId);
    await send('Page.navigate', { url }); await loaded;
    await evaluate('document.fonts.ready');
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  const key = async (key, code, windowsVirtualKeyCode) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
  };
  const focus = () => evaluate(`(()=>{const e=document.activeElement,s=getComputedStyle(e),r=e.getBoundingClientRect();return {id:e.id,tag:e.tagName,text:e.textContent.trim(),href:e.getAttribute('href'),visible:e.matches(':focus-visible'),outline:s.outlineStyle,width:s.outlineWidth,inside:r.left>=0&&r.right<=innerWidth+1}})()`);
  const capture = async (name, firstViewport = false) => {
    await evaluate('scrollTo(0,0)');
    const { cssContentSize, cssVisualViewport } = await send('Page.getLayoutMetrics');
    const width = cssContentSize.width;
    const height = firstViewport ? cssVisualViewport.clientHeight : cssContentSize.height;
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    const bytes = Buffer.from(data, 'base64');
    await writeFile(join(evidence, name), bytes);
    return { file: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), width, height, firstViewport };
  };
  const approved = new Set([selected.sourceUrl, lastChange.compareUrl, lastChange.commitUrl]);
  const activations = [], errors = [], cells = [];
  await send('Page.enable'); await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });
  protocol.on('Runtime.exceptionThrown', (event, session) => { if (session === sessionId) errors.push(event.exceptionDetails.text); });
  protocol.on('Fetch.requestPaused', (event, session) => {
    if (session !== sessionId) return;
    void (async () => {
      if (event.request.url.startsWith(`${base}/`)) await send('Fetch.continueRequest', { requestId: event.requestId });
      else if (event.resourceType === 'Document' && approved.has(event.request.url.split('#')[0])) {
        activations.push({ url: event.request.url, observedAt: new Date().toISOString(), response: 'offline destination fixture; no real upstream response or fragment scrolling verified' });
        await send('Fetch.fulfillRequest', { requestId: event.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: Buffer.from('<!doctype html><title>Offline evidence destination</title><p>Evidence link activated.</p>').toString('base64') });
      } else await send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' });
    })().catch((error) => errors.push(error.message));
  });
  const layout = () => evaluate(`(()=>{const rect=e=>{const r=e.getBoundingClientRect();return {width:r.width,height:r.height,clipped:e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1}};const splitHeadingWords=[];for(const heading of document.querySelectorAll('h1,h2,h3')){const walker=document.createTreeWalker(heading,NodeFilter.SHOW_TEXT);let node;while(node=walker.nextNode())for(const word of node.textContent.matchAll(/[A-Za-z]{4,}/g)){const range=document.createRange();range.setStart(node,word.index);range.setEnd(node,word.index+word[0].length);if(range.getClientRects().length>1)splitHeadingWords.push(word[0]);}}return {title:document.querySelector('h1').textContent.trim(),rootFont:getComputedStyle(document.documentElement).fontSize,width:innerWidth,dark:matchMedia('(prefers-color-scheme: dark)').matches,fontLoaded:document.fonts.check('16px Inter'),horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,titles:[...document.querySelectorAll('h1,h2,h3,.bip-row-title')].map(rect),splitHeadingWords,synthetic:!!document.querySelector('.observation-provenance'),stylesheet:!!document.querySelector('link[rel=stylesheet]').sheet,body:document.body.innerText}})()`);
  const query = async (value) => {
    await evaluate(`(()=>{const e=document.querySelector('#bip-query');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    return evaluate(`[...document.querySelectorAll('.bip-row:not([hidden])')].map(e=>Number(e.dataset.number))`);
  };
  try {
    for (const route of ['index', 'detail']) for (const width of [390, 1440]) for (const textScale of [1, 2]) for (const theme of ['light', 'dark']) {
      const name = `${route}-${width}-${textScale * 100}-${theme}`;
      await t.test(name, async () => {
        const height = width === 390 ? 844 : 900;
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
        await navigate(`${base}/bips/${route === 'detail' ? `${selected.number}/` : ''}`);
        await evaluate(`document.documentElement.style.fontSize='${textScale * 100}%'`);
        const observed = await layout();
        assert.equal(observed.width, width); assert.equal(observed.rootFont, `${16 * textScale}px`);
        assert.equal(observed.dark, theme === 'dark'); assert.equal(observed.fontLoaded, true);
        assert.equal(observed.stylesheet, true); assert.equal(observed.horizontalOverflow, false);
        assert.ok(observed.titles.every((item) => item.height > 0 && !item.clipped));
        assert.deepEqual(observed.splitHeadingWords, [], 'BIP heading words must wrap intact at the actual text scale');
        assert.equal(observed.synthetic, catalog.source.provenance === 'synthetic');
        const keyboard = {};
        await key('Tab', 'Tab', 9); keyboard.skip = await focus();
        assert.equal(keyboard.skip.href, '#_main'); assert.equal(keyboard.skip.visible, true); assert.equal(keyboard.skip.inside, true);
        await key('Enter', 'Enter', 13); assert.equal((await focus()).id, '_main');
        let screenshot, firstViewport;
        if (route === 'index') {
          assert.equal(await evaluate('document.querySelectorAll(".bip-row").length'), catalog.proposals.length);
          const statuses = await evaluate(`[...document.querySelectorAll('.bip-row')].map(e=>[Number(e.dataset.number),e.querySelector('.bip-row-status').innerText])`);
          for (const [number, value] of statuses) assert.ok(value.includes(catalog.proposals.find((proposal) => proposal.number === number).metadata.status ?? 'Not supplied in header'));
          await key('Tab', 'Tab', 9); keyboard.search = await focus();
          assert.equal(keyboard.search.id, 'bip-query'); assert.equal(keyboard.search.visible, true); assert.equal(keyboard.search.outline, 'solid'); assert.equal(keyboard.search.width, '3px'); assert.equal(keyboard.search.inside, true);
          firstViewport = await capture(`${name}-full-index-first-viewport.png`, true);
          const lookups = catalog.proposals.length <= 10 ? catalog.proposals : [catalog.proposals[0], selected, catalog.proposals.at(-1)];
          for (const proposal of lookups) {
            assert.deepEqual(await query(`BIP-${String(proposal.number).padStart(4, '0')}`), [proposal.number]);
            assert.ok((await query(proposal.metadata.title)).includes(proposal.number));
          }
          if (catalog.source.provenance === 'synthetic') assert.deepEqual(await query('Synthetic renamed proposal'), [42], 'Historical title lookup follows the same stable identity');
          assert.deepEqual(await query('no-such-proposal-zzzz'), []);
          assert.equal(await evaluate('document.querySelector(".bip-empty").hidden'), false);
          await key('Tab', 'Tab', 9); keyboard.reset = await focus();
          assert.equal(keyboard.reset.tag, 'BUTTON'); assert.equal(keyboard.reset.text, 'Clear search');
          await key('Enter', 'Enter', 13);
          assert.equal((await focus()).id, 'bip-query');
          assert.equal(await evaluate('document.querySelectorAll(".bip-row:not([hidden])").length'), catalog.proposals.length);
          await query(String(selected.number));
          const accessible = await send('Accessibility.getFullAXTree');
          keyboard.statusLabelInAccessibilityTree = accessible.nodes.some((node) => node.role?.value === 'StaticText' && node.name?.value === 'Upstream status');
          assert.equal(keyboard.statusLabelInAccessibilityTree, true);
          screenshot = await capture(`${name}-number-${selected.number}.png`);
          assert.equal((await layout()).horizontalOverflow, false);
          await key('Tab', 'Tab', 9); await key('Tab', 'Tab', 9);
          if (await evaluate('Boolean(document.querySelector(".contributions summary"))')) {
            await key('Tab', 'Tab', 9);
            assert.match((await focus()).text, /BIP revision authors/);
          }
          await key('Tab', 'Tab', 9);
          keyboard.proposal = await focus(); assert.equal(keyboard.proposal.href, `./${selected.number}/`); assert.equal(keyboard.proposal.visible, true);
          const loaded = protocol.wait('Page.loadEventFired', sessionId); await key('Enter', 'Enter', 13); await loaded;
          assert.equal(await evaluate('location.pathname'), `${prefix}/bips/${selected.number}/`);
        } else {
          assert.ok(observed.body.includes(selected.metadata.title)); assert.ok(observed.body.includes(selected.metadata.status));
          assert.ok(observed.body.includes('Upstream status')); assert.ok(observed.body.includes('Last observed change'));
          const hash = `#revision-${lastChange.commit}`;
          await navigate('about:blank');
          await navigate(`${base}/bips/${selected.number}/${hash}`);
          assert.equal(await evaluate('location.hash'), hash);
          assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(hash)})`), true);
          await evaluate(`document.documentElement.style.fontSize='${textScale * 100}%'`);
          screenshot = await capture(`${name}.png`);
          firstViewport = await capture(`${name}-first-viewport.png`, true);
          for (const [selector, expected] of [['.bip-source-action a', selected.sourceUrl], [`a[href="${lastChange.compareUrl}"]`, lastChange.compareUrl], [`a.bip-file-diff[href="${expectedDiff}"]`, expectedDiff]]) {
            await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
            const loaded = protocol.wait('Page.loadEventFired', sessionId); await key('Enter', 'Enter', 13); await loaded;
            assert.equal(await evaluate('location.href'), expected);
            await navigate(`${base}/bips/${selected.number}/`);
          }
        }
        assert.deepEqual(errors, []);
        const { body, ...metrics } = observed;
        cells.push({ route, width, height, textScale, theme, observedAt: new Date().toISOString(), observed: metrics, keyboard, screenshot, firstViewport, indexCaptureState: route === 'index' ? `Full-index first viewport plus full-page number-${selected.number} lookup; unfiltered layout checked for all rows` : null });
      });
    }
  } finally {
    const servedFiles = [];
    for (const file of ['bips/index.html', `bips/${selected.number}/index.html`, 'assets/research.css', 'assets/bip-search.js', 'assets/fonts/inter-latin.woff2']) servedFiles.push({ file, sha256: createHash('sha256').update(await readFile(join(siteRoot, file))).digest('hex') });
    await writeFile(join(evidence, 'matrix.json'), `${JSON.stringify({ browser, browserVersion: await protocol.send('Browser.getVersion'), arguments: args.map((arg) => arg.startsWith('--user-data-dir=') ? '--user-data-dir=<fresh owned profile>' : arg), sandboxDisabled: false, deploymentSubpath: prefix, textMethod: 'root font-size 100%/200%, computed 16px/32px; fixed CSS viewport and device scale', catalog: { path: catalogPath, sha256: createHash('sha256').update(await readFile(catalogPath)).digest('hex'), pin: catalog.source.pin, provenance: catalog.source.provenance ?? 'pinned upstream', proposals: catalog.proposals.length }, selectedNumber: selected.number, externalLinks: 'Keyboard activation uses offline destination fixtures. No upstream response, scroll behavior or availability is verified here.', servedFiles, cells, activations, errors }, null, 2)}\n`);
  }
  assert.equal(cells.length, 16); assert.equal(activations.length, 24);
});
