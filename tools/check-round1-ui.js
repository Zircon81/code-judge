import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const root = process.cwd();
const data = await mkdtemp(path.join(os.tmpdir(), 'judge-round1-ui-'));
const port = Number(process.env.PYEXAM_TEST_PORT) || 16597;
const base = `http://127.0.0.1:${port}`;
const password = 'round1-ui-test-1234';
const child = spawn(process.execPath, ['server/index.js'], { cwd: root, windowsHide: true,
  env: { ...process.env, HOST:'127.0.0.1', PORT:String(port), HTTPS:'0', PYEXAM_DATA_DIR:data, ADMIN_PASSWORD:password, PYEXAM_AI_WARMUP:'0', PYEXAM_TEST_MODE:'1', PYEXAM_NOTES_STORE:'sqlite', PYEXAM_DISABLE_DOCKER:'1' }, stdio:['ignore','pipe','pipe'] });
let log='';child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const puppeteer=createRequire(import.meta.url)('puppeteer');
let browser;
const errors=[];
try {
  let ready=false;
  for(let i=0;i<100;i++){try{ready=(await fetch(base+'/api/health')).ok;}catch{}if(ready)break;await sleep(250);}
  assert.ok(ready,log.slice(-800));
  const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'administrator',password})}).then(r=>r.json());
  assert.ok(login.token);
  browser=await puppeteer.launch({headless:true,args:['--disable-gpu']});
  const page=await browser.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));sessionStorage.setItem('pyexam_token',token);},login.token);
  await page.setViewport({width:1440,height:1000});
  await page.goto(base+'/admin.html#system',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#sysResources .sys-resource-card',{timeout:30000});
  assert.equal(await page.$$eval('#sysResources .sys-resource-card',nodes=>nodes.length),6);
  const views=await page.$$eval('.nav-item[data-view]',nodes=>nodes.map(n=>n.dataset.view));
  for(const view of views){
    await page.click(`.nav-item[data-view="${view}"]`);
    await page.waitForFunction(view=>{const target=document.querySelector(`section[data-view="${view}"]`);return target&&!target.hidden&&target.getBoundingClientRect().width>0;},{timeout:20000},view);
  }
  await page.click('.nav-item[data-view="overview"]');
  await page.click('#ovCustomize');await page.waitForSelector('#ovPreferenceFields input[data-panel="bank"]',{visible:true});
  await page.click('#ovPreferenceFields input[data-panel="bank"]');
  await page.waitForFunction(()=>document.getElementById('ovPreferenceStatus').textContent==='已保存');
  assert.ok(await page.$eval('section[data-view=overview] .ov-group[data-tone=bank]',node=>getComputedStyle(node).display==='none'));
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('section[data-view=overview] .ov-group[data-tone=bank].ov-preference-hidden');
  await page.click('#ovCustomize');await page.click('#ovResetPreferences');await page.waitForFunction(()=>document.getElementById('ovPreferenceStatus').textContent==='已保存');
  await page.click('.nav-item[data-view="system"]');
  for(const width of [1440,390]){
    await page.setViewport({width,height:900});await sleep(350);
    assert.ok(await page.$eval('#sysResources',node=>node.scrollWidth<=node.clientWidth+2),'resource grid clips at '+width);
  }
  await page.click('#themeBtn');await sleep(150);
  assert.ok(await page.$eval('#sysResources',node=>node.scrollWidth<=node.clientWidth+2));
  await page.setViewport({width:1440,height:900});
  await page.evaluate(()=>document.getElementById('openKnowledge').click());await page.waitForSelector('#kbAskTab',{visible:true});
  await page.waitForSelector('#kbManageTab',{visible:true});
  await page.click('#kbManageTab');await page.waitForSelector('#kbCategory',{visible:true});
  await page.type('#kbFilter','不存在的资料');assert.equal(await page.$eval('#kbFilter',el=>el.value),'不存在的资料');assert.equal(await page.$$eval('#kbList .kb-doc',nodes=>nodes.length),0);
  await page.click('#kbClose');
  await page.goto(base+'/',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelectorAll('#qSelect option').length>0,{timeout:30000});
  for(const width of [1440,390]){
    await page.setViewport({width,height:900});await sleep(350);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+3),'main page horizontal overflow at '+width);
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,adminViews:views.length,desktopAndMobile:true,resourceCards:6,knowledgeManagement:true,pageErrors:errors},null,2));
} finally { await browser?.close().catch(()=>{});child.kill(); }
