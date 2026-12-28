import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdtemp, readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import os from 'node:os';
const puppeteer=createRequire(import.meta.url)('puppeteer');
const current=await readFile('public/sw.js','utf8');
const previous=current.replace('code-judge-pwa-v3','code-judge-pwa-v2');
let version=1;
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.webmanifest':'application/manifest+json','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 try {
  if(url.pathname.startsWith('/api/')) {res.writeHead(503);res.end();return;}
  const file=path.join(process.cwd(),'public',url.pathname==='/'?'index.html':url.pathname.slice(1));
  const data=url.pathname==='/sw.js'?(version===1?previous:current):await readFile(file);
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(data);
 }catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port,manifestId=base+'/';
const downloads=await mkdtemp(path.join(os.tmpdir(),'judge-pwa-downloads-'));
let browser;
try {
 browser=await puppeteer.launch({headless:true,args:['--disable-gpu']});
 const page=await browser.newPage();
 await page.goto(base+'/',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>navigator.serviceWorker.controller);
 await page.waitForFunction(async()=> (await caches.keys()).includes('code-judge-pwa-v2'));
 version=2;
 await page.evaluate(()=>document.querySelector('.pwa-entry').click());
 await page.evaluate(()=>document.querySelector('[data-check]').click());
 await page.waitForFunction(()=>!document.querySelector('[data-update]').hidden);
 assert.ok(await page.evaluate(async()=> (await caches.keys()).includes('code-judge-pwa-v2')&&(await caches.keys()).includes('code-judge-pwa-v3')));
 const reloaded=page.waitForNavigation({waitUntil:'domcontentloaded'});
 page.once('dialog',d=>d.accept());
 await page.evaluate(()=>document.querySelector('[data-update]').click());
 await reloaded;
 await page.waitForFunction(async()=>{const keys=await caches.keys();return keys.includes('code-judge-pwa-v3')&&!keys.includes('code-judge-pwa-v2');});
 console.log('Real v2 to v3 installation, waiting, manual activation, reload and stale cache cleanup passed.');
 await page.goto(base+'/offline.html',{waitUntil:'domcontentloaded'});

 await new Promise(resolve=>server.close(resolve));
 await page.reload({waitUntil:'domcontentloaded'});
 await page.$eval('.pwa-draft',el=>el.open=true);
 await page.select('#offlineLanguage','cpp');
 await page.type('#offlineCode','int main() { return 0; }');
 await page.click('#offlineSave');
 await page.reload({waitUntil:'domcontentloaded'});
 assert.equal(await page.$eval('#offlineCode',el=>el.value),'int main() { return 0; }');
 assert.equal(await page.$eval('#offlineLanguage',el=>el.value),'cpp');
 await page.$eval('.pwa-draft',el=>el.open=true);
 const cdp=await page.createCDPSession();
 await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
 await page.click('#offlineDownload');
 for(let i=0;i<50;i++){if((await readdir(downloads)).includes('offline-draft.cpp'))break;await new Promise(r=>setTimeout(r,100));}
 assert.equal(await readFile(path.join(downloads,'offline-draft.cpp'),'utf8'),'int main() { return 0; }');
 page.once('dialog',d=>d.accept());await page.click('#offlineClear');
 assert.equal(await page.$eval('#offlineCode',el=>el.value),'');
 assert.equal(await page.evaluate(()=>localStorage.getItem('code-judge:offline-draft')),null);
 console.log('Disconnected offline drafting, persistence, file export and deletion passed.');
}finally{
 // The isolated temporary browser profile is discarded by Puppeteer.
 await browser?.close();server.close();
}
