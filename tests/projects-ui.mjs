import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { ChromeProtocol } from './browser-protocol.mjs';
import { createPreviewServer } from '../scripts/preview.mjs';
import { buildProjectPages } from '../scripts/lib/project-pages.mjs';
import { PROJECT_URL, loadProjectSnapshot } from '../scripts/lib/projects.mjs';
import { projectFixtures, overlongProjectToken } from './project-fixtures.mjs';

test('Projects direct entry, public links and coverage states remain readable under the deployment prefix', { timeout: 180000 }, async (t) => {
  assert.ok(process.env.UI_EVIDENCE_DIR, 'Set UI_EVIDENCE_DIR to an authorized evidence directory.');
  const evidence = resolve(process.env.UI_EVIDENCE_DIR);
  const built = resolve(process.env.UI_SITE_ROOT ?? '_site');
  await mkdir(evidence, { recursive: true });
  const site = await mkdtemp(join(evidence, 'projects-site-'));
  const profile = await mkdtemp(join(evidence, 'chrome-profile-'));
  await cp(join(built, 'assets'), join(site, 'assets'), { recursive: true });
  await mkdir(join(site, 'projects'));
  await cp(join(built, 'projects/index.html'), join(site, 'projects/index.html'));
  const fixtures = await projectFixtures();
  const live = await loadProjectSnapshot();
  const routes = [{ name: 'live', path: 'projects/', snapshot: live }];
  for (const [name,snapshot] of Object.entries(fixtures)) {
    const path = `fixtures/${name}/`;
    await mkdir(join(site,path), { recursive: true });
    // Fixture routes sit one level deeper; production rendering stays unchanged.
    await writeFile(join(site,path,'index.html'), buildProjectPages(snapshot)['projects/index.html'].replaceAll('href="../', 'href="../../'));
    routes.push({ name, path, snapshot });
  }
  const prefix = '/bitcoin-watch';
  const server = createPreviewServer(site);
  const serve = server.listeners('request')[0]; server.removeAllListeners('request');
  server.on('request',(request,response) => {
    if (!request.url.startsWith(`${prefix}/`)) { response.writeHead(404).end(); return; }
    request.url = request.url.slice(prefix.length); void serve(request,response);
  });
  await new Promise((resolve) => server.listen(0,'127.0.0.1',resolve));
  const base = `http://127.0.0.1:${server.address().port}${prefix}`;
  const args = ['--headless','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-pipe',`--user-data-dir=${profile}`,'about:blank'];
  const browser = process.env.BROWSER_EXECUTABLE ?? '/usr/bin/google-chrome';
  const chrome = spawn(browser,args,{ stdio:['ignore','ignore','pipe','pipe','pipe'] });
  let stderrBytes = 0;
  chrome.stderr.on('data',(chunk) => { stderrBytes += chunk.length; });
  let protocol;
  t.after(async () => {
    try {
      if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) {
        const exited = once(chrome,'exit');
        const wait = async () => { let timer; try { return await Promise.race([exited.then(()=>true),new Promise(resolve=>{ timer=setTimeout(()=>resolve(false),2000); })]); } finally { clearTimeout(timer); } };
        if (protocol) void protocol.send('Browser.close').catch(()=>{});
        if (!protocol || !await wait()) { chrome.kill('SIGTERM'); if (!await wait()) { chrome.kill('SIGKILL'); assert.ok(await wait()); } }
      }
    } finally {
      await new Promise(resolve=>server.close(resolve));
      await rm(profile,{ recursive:true,force:true,maxRetries:5,retryDelay:100 });
      await rm(site,{ recursive:true,force:true });
      await writeFile(join(evidence,'cleanup.json'),JSON.stringify({ browserPid:chrome.pid,exitCode:chrome.exitCode,signalCode:chrome.signalCode,profileRemoved:true,serverClosed:true,fixtureSiteRemoved:true,sandboxDisabled:false,stderrBytes })+'\n');
    }
  });
  await once(chrome,'spawn'); protocol = new ChromeProtocol(chrome);
  const { targetId } = await protocol.send('Target.createTarget',{ url:'about:blank' });
  const { sessionId } = await protocol.send('Target.attachToTarget',{ targetId,flatten:true });
  const send = (method,params) => protocol.send(method,params,sessionId);
  const evaluate = async (expression) => { const result=await send('Runtime.evaluate',{ expression,returnByValue:true,awaitPromise:true }); if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  const navigate = async (url) => { const loaded=protocol.wait('Page.loadEventFired',sessionId); await send('Page.navigate',{url}); await loaded; await evaluate('document.fonts.ready'); await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))'); };
  const key = async (key,code,value) => { await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:value,...(key==='Enter'?{text:'\r'}:{})}); await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:value}); };
  const errors=[],activations=[],cells=[];
  const approved=new Set([PROJECT_URL,...routes.flatMap(route=>route.snapshot?.items.map(item=>item.url)??[])]);
  await send('Page.enable'); await send('Runtime.enable');
  protocol.on('Runtime.exceptionThrown',(event,session)=>{if(session===sessionId)errors.push(event.exceptionDetails.text);});
  await send('Fetch.enable',{patterns:[{urlPattern:'http*'}]});
  protocol.on('Fetch.requestPaused',(event,session)=>{
    if(session!==sessionId)return;
    void(async()=>{
      if(event.request.url.startsWith(`${base}/`))await send('Fetch.continueRequest',{requestId:event.requestId});
      else if(event.resourceType==='Document'&&approved.has(event.request.url)){
        activations.push({url:event.request.url,observedAt:new Date().toISOString(),response:'offline destination fixture; no real upstream response verified'});
        await send('Fetch.fulfillRequest',{requestId:event.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html'}],body:Buffer.from('<!doctype html><title>Offline evidence destination</title><p>Source link activated.</p>').toString('base64')});
      }else await send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'});
    })().catch(error=>errors.push(error.message));
  });
  try {
    for(const route of routes)for(const width of [390,1440])for(const scale of [1,2])for(const theme of ['light','dark']){
      const name=`${route.name}-${width}-${scale*100}-${theme}`;
      await t.test(name,async()=>{
        await send('Emulation.setDeviceMetricsOverride',{width,height:width===390?844:900,deviceScaleFactor:1,mobile:false});
        await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme}]});
        await navigate(`${base}/${route.path}`); await evaluate(`document.documentElement.style.fontSize='${scale*100}%'`);
        const observed=await evaluate(`(()=>{const headings=[...document.querySelectorAll('h1,h2,h3')],split=[],context=document.createElement('canvas').getContext('2d');for(const h of headings){const style=getComputedStyle(h);context.font=[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');const walker=document.createTreeWalker(h,NodeFilter.SHOW_TEXT);let n;while(n=walker.nextNode())for(const w of n.textContent.matchAll(/[A-Za-z]{4,}/g)){const r=document.createRange();r.setStart(n,w.index);r.setEnd(n,w.index+w[0].length);if(r.getClientRects().length>1)split.push({word:w[0],unbrokenWidth:context.measureText(w[0]).width,availableWidth:h.clientWidth});}}return {rootFont:getComputedStyle(document.documentElement).fontSize,dark:matchMedia('(prefers-color-scheme: dark)').matches,horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,clippedHeadings:headings.filter(h=>h.scrollWidth>h.clientWidth+1||h.scrollHeight>h.clientHeight+1).length,splitWords:split.map(value=>value.word),splitMeasurements:split,fontLoaded:document.fonts.check('16px Inter'),stylesheet:!!document.querySelector('link[rel=stylesheet]').sheet,body:document.body.innerText,items:document.querySelectorAll('.project-item-list>li').length,h1s:document.querySelectorAll('h1').length,coreNav:document.querySelector('header a[href$="projects/"]').getAttribute('href')}})()`);
        assert.equal(observed.rootFont,`${scale*16}px`); assert.equal(observed.dark,theme==='dark');
        if(observed.horizontalOverflow)assert.fail(JSON.stringify(await evaluate(`[...document.querySelectorAll('main *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).map(e=>({tag:e.tagName,text:e.textContent.slice(0,180),width:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right}))`)));
        if(observed.clippedHeadings)assert.fail(JSON.stringify(await evaluate(`[...document.querySelectorAll('h1,h2,h3')].filter(e=>e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1).map(e=>({text:e.textContent,width:e.clientWidth,scrollWidth:e.scrollWidth,height:e.clientHeight,scrollHeight:e.scrollHeight}))`)));
        assert.ok(observed.splitMeasurements.every(word=>word.unbrokenWidth>word.availableWidth),'A heading word may split only when its unbroken width physically exceeds its measure');
        if(route.name==='current'||route.name==='stale'){
          assert.ok(observed.splitWords.includes(overlongProjectToken),'Intentionally overlong token must wrap instead of overflowing');
        }
        assert.equal(observed.fontLoaded,true); assert.equal(observed.stylesheet,true); assert.equal(observed.h1s,1);
        assert.equal(observed.items,route.snapshot?.items.length??0);
        const knownSynthetic={current:'Partial coverage',empty:'Verified empty window',unavailable:'Observation unavailable',stale:'showing last successful observation'};
        const value=route.snapshot;
        const liveExpected=!value?'Not yet observed':value.state==='unavailable'?'Observation unavailable':value.state==='stale'?'showing last successful observation':value.coverage.hasNextPage?'Partial coverage':value.items.length?'Observed window':'Verified empty window';
        const expected=route.name==='live'?liveExpected:knownSynthetic[route.name];
        assert.ok(observed.body.includes(expected)); assert.ok(observed.body.includes('This is not a progress measure'));
        assert.equal(observed.body.includes('Synthetic project fixtures'),route.snapshot?.provenance==='synthetic');
        if(route.snapshot?.lastGoodAt)assert.ok(observed.body.includes(route.snapshot.lastGoodAt.replace('T',' ').replace('.000Z',' UTC')));
        await key('Tab','Tab',9);
        const focus=await evaluate(`(()=>{const e=document.activeElement,s=getComputedStyle(e),r=e.getBoundingClientRect();return {href:e.getAttribute('href'),visible:e.matches(':focus-visible'),outline:s.outlineStyle,width:s.outlineWidth,inside:r.left>=0&&r.right<=innerWidth+1}})()`);
        assert.equal(focus.href,'#_main'); assert.equal(focus.visible,true); assert.equal(focus.inside,true); assert.equal(focus.outline,'solid'); assert.equal(focus.width,'3px');
        await key('Enter','Enter',13); assert.equal(await evaluate('document.activeElement.id'),'_main');
        await key('Tab','Tab',9); assert.equal(await evaluate('document.activeElement.href'),PROJECT_URL);
        const ax=await send('Accessibility.getFullAXTree');
        assert.ok(ax.nodes.some(node=>node.role?.value==='heading'&&node.name?.value==='Bitcoin Core projects'));
        await evaluate('scrollTo(0,0)');
        await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const screenshotScrollY=await evaluate('scrollY'); assert.equal(screenshotScrollY,0,'Full-page captures must start at the document top');
        const {cssContentSize}=await send('Page.getLayoutMetrics');
        const {data}=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:cssContentSize.width,height:cssContentSize.height,scale:1}});
        const bytes=Buffer.from(data,'base64'); const file=`${name}.png`; await writeFile(join(evidence,file),bytes);
        for(const selector of ['.project-board-link',...(route.snapshot?.items.length?['.project-item-list a']:[])]){
          const expected=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();return e.href})()`);
          const loaded=protocol.wait('Page.loadEventFired',sessionId); await key('Enter','Enter',13); await loaded;
          assert.equal(await evaluate('location.href'),expected); await navigate(`${base}/${route.path}`);
        }
        const {body,...metrics}=observed;
        cells.push({route:route.name,width,scale,theme,observedAt:new Date().toISOString(),observed:metrics,keyboardFocus:focus,screenshot:{file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),width:cssContentSize.width,height:cssContentSize.height,scrollY:screenshotScrollY}});
        assert.deepEqual(errors,[]);
      });
    }
  } finally {
    const servedFiles=[];
    for(const file of ['projects/index.html','assets/research.css','assets/fonts/inter-latin.woff2'])servedFiles.push({file,sha256:createHash('sha256').update(await readFile(join(built,file))).digest('hex')});
    await writeFile(join(evidence,'matrix.json'),JSON.stringify({browser,browserVersion:await protocol.send('Browser.getVersion'),arguments:args.map(arg=>arg.startsWith('--user-data-dir=')?'--user-data-dir=<fresh owned profile>':arg),sandboxDisabled:false,deploymentSubpath:prefix,textMethod:'root font-size 100%/200%, computed16px/32px; viewport/device scale fixed',servedFiles,cells,activations,errors},null,2)+'\n');
  }
  const combinations=2*2*2;
  assert.equal(cells.length,routes.length*combinations);
  assert.equal(activations.length,routes.reduce((total,route)=>total+(route.snapshot?.items.length?2:1)*combinations,0));
});
