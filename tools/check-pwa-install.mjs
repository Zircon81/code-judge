import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
const puppeteer=createRequire(import.meta.url)('puppeteer');
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.webmanifest':'application/manifest+json','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 try {
  if(url.pathname.startsWith('/api/')) {res.writeHead(503);res.end();return;}
  const file=path.join(process.cwd(),'public',url.pathname==='/'?'index.html':url.pathname.slice(1));
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(await readFile(file));
 }catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
let browser;
try {
 browser=await puppeteer.launch({headless:false,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-gpu','--no-first-run','--bypass-app-banner-engagement-checks']});
 const page=await browser.newPage();
 await page.evaluateOnNewDocument(()=>{window.installObserved=false;window.installChoice=null;window.addEventListener('appinstalled',()=>window.installObserved=true);window.addEventListener('beforeinstallprompt',e=>{e.userChoice.then(x=>window.installChoice=x.outcome);});});
 await page.goto(base+'/',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>navigator.serviceWorker.controller);
 await page.evaluate(()=>document.querySelector('.pwa-entry').click());
 await page.waitForFunction(()=>!document.querySelector('[data-install]').hidden);
 await page.click('[data-install]');
 await new Promise(r=>setTimeout(r,1500));
 const pid=browser.process().pid;
 const script=`Add-Type -AssemblyName UIAutomationClient; Add-Type -AssemblyName UIAutomationTypes
 $condition=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty,${pid})
 $next=-join ([char]0x4e0b,[char]0x4e00,[char]0x6b65)
 $install=-join ([char]0x5b89,[char]0x88c5)
 for($i=0;$i -lt 5;$i++){
 $windows=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,$condition)
 $invoked=$false
 foreach($w in $windows){$nodes=$w.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition);foreach($n in $nodes){if($n.Current.ControlType.ProgrammaticName -eq 'ControlType.Button'){
 $name=$n.Current.Name
 if($name -eq $next -or $name -eq $install -or $name -eq 'Next' -or $name -eq 'Install'){try{$n.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke();$invoked=$true;Write-Output ('ACTION '+$i);break}catch{Write-Output $_}}}}
 if($invoked){break}}
 Start-Sleep -Milliseconds 900
 }`;
 console.log(execFileSync('powershell.exe',['-NoProfile','-Command',script],{encoding:'utf8',windowsHide:true}));
 await page.waitForFunction(()=>window.installObserved||window.installChoice==='accepted',{timeout:10000});
 console.log('Native install result',await page.evaluate(()=>({observed:window.installObserved,choice:window.installChoice})));
 const apps=await browser.newPage();await apps.goto('chrome://apps/');await new Promise(r=>setTimeout(r,800));
 const appInfo=await apps.evaluate(()=>{
  const all=[];function scan(root){for(const e of root.querySelectorAll('*')){all.push(e);if(e.shadowRoot)scan(e.shadowRoot);}}scan(document);
  return all.filter(e=>e.localName.includes('app')||e.getAttribute('role')==='button').map(e=>({tag:e.localName,id:e.id,title:e.title,label:e.getAttribute('aria-label'),text:e.innerText?.slice(0,100)}));
 });
 console.log('apps list',JSON.stringify(appInfo));
 const launched=await apps.evaluate(()=>{
  const all=[];function scan(root){for(const e of root.querySelectorAll('*')){all.push(e);if(e.shadowRoot)scan(e.shadowRoot);}}scan(document);
  const item=all.find(e=>e.localName==='app-item'&&((e.innerText||'').includes('程序设计判题平台')||JSON.stringify(e.app||{}).includes('程序设计判题平台')));
  if(item){item.click();return true;}
  const button=all.find(e=>(e.title||e.getAttribute('aria-label')||'').includes('程序设计判题平台'));
  if(button){button.click();return true;}
  return false;
 });
 assert.ok(launched,'Installed app launcher not found');
 let app;
 for(let i=0;i<30&&!app;i++){for(const candidate of await browser.pages()){if(candidate.url().startsWith(base)&&await candidate.evaluate(()=>matchMedia('(display-mode: standalone)').matches).catch(()=>false)){app=candidate;break;}}if(!app)await new Promise(r=>setTimeout(r,400));}
 assert.ok(app,'Installed app window not found');
 console.log('Actual app install accepted and independent standalone window confirmed.');
}finally{await browser?.close();server.close();}
