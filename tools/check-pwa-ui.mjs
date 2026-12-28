import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const puppeteer=createRequire(import.meta.url)('puppeteer');
const data=await mkdtemp(path.join(os.tmpdir(),'judge-pwa-'));
const base='http://127.0.0.1:16671';
const start=()=>spawn(process.execPath,['server/index.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:'16671',HTTPS:'0',PYEXAM_DATA_DIR:data,ADMIN_PASSWORD:'pwa-test-1234',PYEXAM_AI_WARMUP:'0',PYEXAM_TEST_MODE:'1',PYEXAM_DISABLE_DOCKER:'1'},windowsHide:true,stdio:'ignore'});
let child=start();
let browser;
try {
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
 const manifest=await fetch(base+'/manifest.webmanifest');assert.match(manifest.headers.get('content-type'),/manifest/);assert.equal((await manifest.json()).display,'standalone');
 browser=await puppeteer.launch({headless:true,args:['--disable-gpu']});
 const page=await browser.newPage();await page.setViewport({width:390,height:844});
 await page.goto(base+'/',{waitUntil:'domcontentloaded'});
 await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
 await page.waitForFunction(()=>navigator.serviceWorker.controller);
 const cdp=await page.createCDPSession();
 const info=await cdp.send('Page.getAppManifest');assert.equal(info.errors.length,0,JSON.stringify(info.errors));
 assert.ok(info.parsed?.scope || info.data);
 const install=await cdp.send('Page.getInstallabilityErrors');assert.deepEqual(install.installabilityErrors,[]);
 await page.evaluate(()=>document.querySelector('.pwa-entry').click());
 await page.waitForSelector('.pwa-dialog[open]'); 
 assert.ok(await page.$eval('.pwa-dialog',e=>e.getBoundingClientRect().width<=390));
 await page.evaluate(()=>document.querySelector('[data-check]').click());
 await page.waitForFunction(()=>document.querySelector('[data-update-hint]').textContent.includes('已检查'));
 await page.evaluate(()=>document.querySelector('[data-close]').click());
 await page.setOfflineMode(true);
 const stopped=new Promise(resolve=>child.once('exit',resolve));child.kill();await stopped;
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForSelector('.pwa-offline-card');
 assert.ok(await page.$eval('.pwa-offline-card',e=>e.getBoundingClientRect().right<=390));
 assert.equal(await page.evaluate(async()=>{try{await fetch('/api/questions');return false;}catch{return true;}}),true);
 assert.deepEqual(await page.evaluate(async()=>{const cache=await caches.open('code-judge-pwa-v2');return (await cache.keys()).map(x=>new URL(x.url).pathname).sort();}),['/css/pwa.css','/icons/icon-192.png','/icons/icon-512.png','/js/offline-workspace.js','/offline.html']);
 child=start();
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
 await page.setOfflineMode(false);await page.click('.pwa-offline-actions a');await page.waitForSelector('.pwa-entry');
 const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'administrator',password:'pwa-test-1234'})}).then(r=>r.json());assert.ok(login.token);
 await page.evaluate(token=>{sessionStorage.setItem('pyexam_token',token);localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));},login.token);
 await page.goto(base+'/admin.html',{waitUntil:'domcontentloaded'});await page.waitForSelector('.pwa-entry');
 console.log('PWA browser verified: installability, update check, mobile layout, offline navigation, private API exclusion, reconnection, admin entry.');
}finally{await browser?.close();child.kill();}
