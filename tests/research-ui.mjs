import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import test from 'node:test';
import { createPreviewServer } from '../scripts/preview.mjs';

// Optional native browser gate: no package install, managed browser, credentials,
// external page content, or disabled Chrome sandbox. Run after the offline build.
class ChromeProtocol extends EventEmitter {
  constructor(process) {
    super();
    this.process = process;
    this.nextId = 0;
    this.pending = new Map();
    let buffer = '';
    const decoder = new StringDecoder('utf8');
    process.stdio[4].on('data', (chunk) => {
      buffer += decoder.write(chunk);
      let end;
      while ((end = buffer.indexOf('\0')) >= 0) {
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (message.id) {
          const waiting = this.pending.get(message.id);
          if (waiting) {
            clearTimeout(waiting.timer);
            this.pending.delete(message.id);
            if (message.error) waiting.reject(new Error(JSON.stringify(message.error)));
            else waiting.resolve(message.result);
          }
        } else this.emit(message.method, message.params, message.sessionId);
      }
    });
    process.on('exit', (code) => {
      for (const waiting of this.pending.values()) { clearTimeout(waiting.timer); waiting.reject(new Error(`Chrome exited: ${code}`)); }
      this.pending.clear();
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Chrome command timed out: ${method}`)); }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      this.process.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }
  wait(method, sessionId) {
    return new Promise((resolve, reject) => {
      const handler = (params, session) => {
        if (session !== sessionId) return;
        clearTimeout(timer); this.off(method, handler); resolve(params);
      };
      const timer = setTimeout(() => { this.off(method, handler); reject(new Error(`Chrome event timed out: ${method}`)); }, 20000);
      this.on(method, handler);
    });
  }
}

test('research routes preserve reading order, wrap, focus and direct links across the 16-cell matrix', { timeout: 180000 }, async (t) => {
  assert.ok(process.env.UI_EVIDENCE_DIR, 'Set UI_EVIDENCE_DIR to an authorized evidence directory.');
  const evidence = resolve(process.env.UI_EVIDENCE_DIR);
  const siteRoot = resolve(process.env.UI_SITE_ROOT ?? '_site');
  await mkdir(evidence, { recursive: true });
  const profile = await mkdtemp(join(evidence, 'chrome-profile-'));
  const server = createPreviewServer(siteRoot);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const args = ['--headless', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', `--user-data-dir=${profile}`, 'about:blank'];
  const browser = process.env.BROWSER_EXECUTABLE ?? '/usr/bin/google-chrome';
  const chrome = spawn(browser, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  let protocol;
  const stderr = createWriteStream(join(evidence, 'chrome.log'));
  chrome.stderr.pipe(stderr);
  t.after(async () => {
    try {
      if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) {
        const exited = once(chrome, 'exit');
        const waitForExit = async () => {
          let timer;
          try {
            return await Promise.race([exited.then(() => true), new Promise((resolve) => { timer = setTimeout(() => resolve(false), 2000); })]);
          } finally { clearTimeout(timer); }
        };
        // Ask Chrome to finish profile writes before falling back to bounded signals.
        if (protocol) void protocol.send('Browser.close').catch(() => {});
        if (!protocol || !await waitForExit()) {
          chrome.kill('SIGTERM');
          if (!await waitForExit()) {
            chrome.kill('SIGKILL');
            assert.ok(await waitForExit(), `Chrome process ${chrome.pid} did not exit after bounded shutdown.`);
          }
        }
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
      stderr.end();
      // Chrome utility processes can finish a final profile write just after main exit.
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      await writeFile(join(evidence, 'cleanup.json'), `${JSON.stringify({ browserPid: chrome.pid ?? null, exitCode: chrome.exitCode, signalCode: chrome.signalCode, profileRemoved: true, profile, removalMaxRetries: 5, removalRetryDelayMs: 100 })}\n`);
    }
  });
  try { await once(chrome, 'spawn'); }
  catch (error) { throw new Error(`Could not start browser executable "${browser}": ${error.message}. Set BROWSER_EXECUTABLE to a preinstalled sandbox-capable Chrome/Chromium.`, { cause: error }); }
  protocol = new ChromeProtocol(chrome);
  const { targetId } = await protocol.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await protocol.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => protocol.send(method, params, sessionId);
  await send('Page.enable');
  await send('Network.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });
  const approvedUrls = [
    'https://delvingbitcoin.org/t/design-for-a-bitcoin-cryptography-upgrade/3338',
    'https://delvingbitcoin.org/t/commit-reveal-for-pq-migration/2419',
    'https://groups.google.com/g/bitcoindev/c/252W5Cz6B6o/m/cl8Ng_3SCAAJ',
    'https://x.com/tdryja/status/2128487425580105850',
  ];
  const activations = [];
  const activityUrls = new Set();
  const errors = [];
  protocol.on('Fetch.requestPaused', (event, session) => {
    if (session !== sessionId) return;
    const handle = async () => {
      if (event.request.url.startsWith(`${origin}/`)) await send('Fetch.continueRequest', { requestId: event.requestId });
      else if (event.resourceType === 'Document' && (approvedUrls.includes(event.request.url) || activityUrls.has(event.request.url))) {
        activations.push({ url: event.request.url, observedAt: new Date().toISOString(), response: 'offline navigation fixture; upstream content not requested' });
        await send('Fetch.fulfillRequest', { requestId: event.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: Buffer.from('<!doctype html><title>Offline source destination fixture</title><p>Approved URL activated.</p>').toString('base64') });
      } else await send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' });
    };
    handle().catch((error) => errors.push(error.message));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const navigate = async (url) => {
    const loaded = protocol.wait('Page.loadEventFired', sessionId);
    await send('Page.navigate', { url });
    await loaded;
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  };
  const key = async (key, code, windowsVirtualKeyCode) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
  };
  const tab = () => key('Tab', 'Tab', 9);
  const enter = () => key('Enter', 'Enter', 13);
  const active = () => evaluate(`(() => { const e=document.activeElement,s=getComputedStyle(e),r=e.getBoundingClientRect();return {text:e.textContent.trim(),id:e.id,href:e.getAttribute('href'),visible:e.matches(':focus-visible'),outline:s.outlineStyle,width:s.outlineWidth,inside:r.left>=0&&r.right<=innerWidth+1}; })()`);
  const capture = async (name) => {
    await evaluate('scrollTo(0,0)');
    const metrics = await send('Page.getLayoutMetrics');
    const { width, height } = metrics.cssContentSize;
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    const bytes = Buffer.from(data, 'base64');
    await writeFile(join(evidence, name), bytes);
    return { file: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), imageWidth: width, imageHeight: height };
  };
  const cells = [];
  const expectedOrder = ['cryptography-upgrade', 'commit-reveal', 'commit-delay-reveal', 'tadge-dryja-post'];
  try {
    for (const [route, path] of [['home', '/'], ['dossier', '/topics/post-quantum-security/']]) {
      for (const width of [390, 1440]) for (const textScale of [1, 2]) for (const theme of ['light', 'dark']) {
        const name = `${route}-${width}-${textScale * 100}-${theme}`;
        await t.test(name, async () => {
          const height = width === 390 ? 844 : 900;
          await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
          await navigate(`${origin}${path}`);
          await evaluate(`document.documentElement.style.fontSize='${textScale * 100}%'`);
          await evaluate('document.fonts.ready');
          const observed = await evaluate(`(() => {
            const rect=e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,width:r.width,height:r.height,clipped:e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1}};
            const splitWords=[];
            for(const a of document.querySelectorAll('.sources h3 a')) for(const word of a.textContent.matchAll(/[A-Za-z]{4,}/g)){const range=document.createRange();range.setStart(a.firstChild,word.index);range.setEnd(a.firstChild,word.index+word[0].length);if(range.getClientRects().length>1)splitWords.push(word[0]);}
            return {title:document.querySelector('h1').textContent.trim(),width:innerWidth,rootFont:getComputedStyle(document.documentElement).fontSize,dark:matchMedia('(prefers-color-scheme: dark)').matches,fontLoaded:document.fonts.check('16px Inter'),horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,order:[...document.querySelectorAll('.sources > li')].map(e=>e.id),links:[...document.querySelectorAll('.sources h3 a')].map(e=>e.href),titles:[...document.querySelectorAll('h1,h3')].map(rect),sourceStates:[...document.querySelectorAll('.source-status')].map(e=>({state:e.dataset.sourceState,text:e.textContent.trim(),rect:rect(e)})),activity:[...document.querySelectorAll('.activity-events li')].map(e=>({href:e.querySelector('a').href,date:e.querySelector('time').dateTime,rect:rect(e)})),syntheticLabel:!!document.querySelector('.observation-provenance'),splitWords,draftExposed:document.documentElement.outerHTML.includes('2128649777311064065'),background:getComputedStyle(document.documentElement).backgroundColor,action:rect(document.querySelector('.primary-link'))};
          })()`);
          assert.equal(observed.title, 'Post Quantum Security');
          assert.equal(observed.width, width);
          assert.equal(observed.rootFont, `${16 * textScale}px`);
          assert.equal(observed.dark, theme === 'dark');
          assert.equal(observed.fontLoaded, true);
          assert.equal(observed.horizontalOverflow, false);
          assert.equal(observed.draftExposed, false);
          assert.deepEqual(observed.splitWords, [], 'Ordinary source-title words wrap as complete words.');
          assert.ok(observed.titles.every((title) => title.height > 0 && !title.clipped));
          if (route === 'dossier') {
            assert.deepEqual(observed.order, expectedOrder); assert.deepEqual(observed.links, approvedUrls);
            assert.ok(observed.sourceStates.every((source) => !source.rect.clipped));
            assert.ok(observed.activity.every((event) => !event.rect.clipped && Number.isFinite(Date.parse(event.date))));
            for (const event of observed.activity) activityUrls.add(event.href);
            if (process.env.UI_SOURCE_STATES) {
              assert.deepEqual(observed.sourceStates.map((source) => source.state), process.env.UI_SOURCE_STATES.split(','));
              assert.equal(observed.syntheticLabel, true, 'Synthetic observations must be visibly labeled.');
              assert.ok(observed.activity.length > 0);
            }
          }
          else assert.ok(observed.action.top < height, 'Homepage primary action begins in the opening viewport.');
          const screenshot = await capture(`${name}.png`);
          await tab();
          const skip = await active();
          assert.equal(skip.text, 'Skip to content');
          assert.equal(skip.visible, true);
          assert.equal(skip.outline, 'solid');
          assert.equal(skip.width, '3px');
          assert.equal(skip.inside, true);
          const focusScreenshot = width === 390 && textScale === 2 ? await capture(`${name}-focus.png`) : null;
          await enter();
          assert.equal((await active()).id, '_main');
          await tab();
          if (route === 'home') await tab();
          const action = await active();
          assert.equal(action.visible, true);
          assert.match(action.href, /#_reading-list$/);
          if (route === 'home') {
            const loaded = protocol.wait('Page.loadEventFired', sessionId);
            await enter(); await loaded;
            await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          } else await enter();
          assert.equal(await evaluate('location.hash'), '#_reading-list');
          assert.equal((await active()).id, '_reading-list');
          if (route === 'dossier') {
            for (let index = 0; index < approvedUrls.length; index++) {
              await navigate(`${origin}${path}`);
              await evaluate(`document.querySelectorAll('.sources h3 a')[${index}].focus()`);
              const loaded = protocol.wait('Page.loadEventFired', sessionId);
              await enter(); await loaded;
              assert.equal(await evaluate('location.href'), approvedUrls[index]);
            }
            if (observed.activity.length) {
              await navigate(`${origin}${path}`);
              await evaluate(`document.querySelector('.activity-events a').focus()`);
              const loaded = protocol.wait('Page.loadEventFired', sessionId);
              await enter(); await loaded;
              assert.equal(await evaluate('location.href'), observed.activity[0].href);
            }
          }
          assert.deepEqual(errors, []);
          cells.push({ route, path, viewport: { width, height }, textScale, theme, observedAt: new Date().toISOString(), observed, keyboard: { skip, action, readingTarget: '_reading-list' }, screenshot, focusScreenshot });
        });
      }
    }
  } finally {
    const servedFiles = [];
    for (const file of ['index.html', 'topics/post-quantum-security/index.html', 'assets/research.css', 'assets/fonts/inter-latin.woff2']) servedFiles.push({ file, sha256: createHash('sha256').update(await readFile(join(siteRoot, file))).digest('hex') });
    await writeFile(join(evidence, 'matrix.json'), `${JSON.stringify({ browser, browserVersion: await protocol.send('Browser.getVersion'), arguments: args.map((arg) => arg.startsWith('--user-data-dir=') ? '--user-data-dir=<fresh owned profile>' : arg), sandboxDisabled: false, textMethod: 'root font-size 100%/200%, computed 16px/32px; viewport and device scale unchanged', externalLinks: 'Keyboard activation intercepted at request boundary with offline destination fixtures; no upstream content verification', servedFiles, cells, activations, errors }, null, 2)}\n`);
  }
  assert.equal(cells.length, 16);
  assert.equal(activations.length, 32 + cells.filter((cell) => cell.route === 'dossier' && cell.observed.activity.length).length);
});
