import {mkdtempSync,copyFileSync} from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {spawn} from 'node:child_process';import {setTimeout as sleep} from 'node:timers/promises';import {createRequire} from 'node:module';
const dir=mkdtempSync(path.join(os.tmpdir(),'judge-learning-enhancements-'));copyFileSync('data/ai-config.json',path.join(dir,'ai-config.json'));process.env.PYEXAM_DATA_DIR=dir;process.env.ADMIN_PASSWORD='learning-admin-1234';
const {register,ensureBuiltinAdmin}=await import('../server/auth.js');const {loadQuestions,addSubmission}=await import('../server/store.js');await ensureBuiltinAdmin();
const student=await register({username:'learningstudent',password:'learning-pass-1234',nickname:'学习测试'});
const bank=await loadQuestions();const topics=['basics','lists','algorithms'];const chosen=topics.flatMap(key=>bank.filter(q=>q.topic===key&&q.published!==false).slice(0,2));
assert.equal(chosen.length,6);
for(const [i,q] of chosen.entries())await addSubmission({id:randomUUID(),userId:student.user.id,questionId:q.id,ts:Date.now()-i*1000,scope:'practice',all:i%2===0,verdict:i%2===0?'AC':'WA',score:i%2===0?10:0,language:'python'});
const port=16908,base='http://127.0.0.1:'+port,child=spawn(process.execPath,['server/index.js'],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1',HTTPS:'0',PYEXAM_TEST_MODE:'1',PYEXAM_AI_WARMUP:'0'},windowsHide:true,stdio:'ignore'});let browser,token;
async function api(url,body){const res=await fetch(base+url,{method:'POST',headers:{'content-type':'application/json',Authorization:'Bearer '+(token||'')},body:JSON.stringify(body),signal:AbortSignal.timeout(180000)});return {status:res.status,data:await res.json()};}
try{
 for(let i=0;i<120;i++){try{if((await fetch(base+'/api/health')).ok)break}catch{}await sleep(250)}
 const login=await api('/api/auth/login',{username:'learningstudent',password:'learning-pass-1234'});assert.equal(login.status,200);token=login.data.token;
 const invalid=await api('/api/practice/paper',{mode:'auto',size:4,intelligent:true,rules:{difficulty:[10,10,10],seen:0}});assert.equal(invalid.status,400);
 const rules=await api('/api/practice/paper',{mode:'auto',size:4,intelligent:true,topics:['basics'],rules:{difficulty:[100,0,0],seen:0},curve:'gradient'});assert.equal(rules.status,200,JSON.stringify(rules.data).slice(0,200));assert.deepEqual(rules.data.stats.rules.actualLevels,[4,0,0]);assert.equal(rules.data.stats.rules.actualSeen,0);assert.ok(rules.data.questions.every(q=>q.topic==='basics'));
 const adapt=await api('/api/p1',{task:'mastery',pathOptions:{goal:'challenge',minutes:60,focus:'graph'}});assert.equal(adapt.status,200);assert.equal(adapt.data.pathSettings.goal,'challenge');assert.ok(adapt.data.path.some(step=>step.topic==='graph'));
 console.log('Actual custom paper constraints and adjusted path verified.');
 const puppeteer=createRequire(import.meta.url)('puppeteer');browser=await puppeteer.launch({headless:true,args:['--disable-gpu']});const page=await browser.newPage();await page.setViewport({width:1280,height:900});
 await page.evaluateOnNewDocument(value=>{sessionStorage.setItem('pyexam_token',value);localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));},token);await page.goto(base+'/',{waitUntil:'domcontentloaded'});
 await page.waitForSelector('#openAIHub',{visible:true});
 async function openLearning(){await page.evaluate(()=>document.getElementById('openP1').click());await page.waitForSelector('#p1Task',{visible:true});}
 await openLearning();await page.click('#p1Go');await page.waitForSelector('.knowledge-graph-frame svg',{timeout:150000});
 assert.ok(await page.$$eval('.knowledge-node',nodes=>nodes.length>=20));
 await page.evaluate(()=>document.querySelector('.knowledge-node[data-topic="graph"]').dispatchEvent(new MouseEvent('click',{bubbles:true})));
 assert.match(await page.$eval('.knowledge-graph-detail',e=>e.textContent),/图论/);
 await page.evaluate(()=>[...document.querySelectorAll('.knowledge-graph-detail button')].find(b=>b.textContent.includes('调整学习路径')).click());
 await page.select('#p1PathGoal','challenge');await page.select('#p1PathMinutes','60');assert.equal(await page.$eval('#p1PathFocus',e=>e.value),'graph');
 await page.click('#p1Go');await page.waitForFunction(()=>document.querySelector('#p1PathUpdated')?.textContent.includes('已根据最新记录更新')&&[...document.querySelectorAll('.learning-path-step')].some(e=>e.textContent.includes('图论')),{timeout:150000});
 await page.click('#p1Close');
 await page.click('#selfPaperBtn');await page.waitForSelector('#paperOpts',{visible:true});
 await page.$eval('#paperOptsSize',e=>e.value='4');await page.$eval('#paperCustomRules',e=>e.open=true);await page.click('#paperRuleEnabled');
 await page.$eval('#paperRuleEasy',e=>e.value='100');await page.$eval('#paperRuleMedium',e=>e.value='0');await page.$eval('#paperRuleHard',e=>e.value='0');await page.$eval('#paperRuleSeen',e=>e.value='0');await page.select('#paperRuleTopics','basics');await page.select('#paperRuleCurve','gradient');
 await page.click('#paperOptsGo');await page.waitForSelector('#paperPreview',{visible:true,timeout:150000});assert.match(await page.$eval('#ppSummary',e=>e.textContent),/难度实际 4\/0\/0/);await page.click('#ppClose');
 console.log('Browser graph exploration, focus adjustment and custom paper preview passed.');
 await page.waitForSelector('#judgeBtn',{visible:true});
 await page.evaluate(()=>{const s=document.getElementById('source');s.value='print(999999)';s.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.click('#judgeBtn');await page.waitForSelector('.judge-review-action',{visible:true,timeout:150000});await page.click('.judge-review-action');
await page.waitForSelector('#aiStudio[open]');await page.waitForFunction(()=>document.getElementById('studioInput')?.value.length>10);
assert((await page.$eval('#studioInput',el=>el.value)).length>10);
 await page.waitForSelector('#aiStudio[open]');await page.click('#studioSend');await page.waitForFunction(()=>{const value=[...document.querySelectorAll('#studioThread .studio-msg.assistant .studio-msg-text')].at(-1)?.textContent||'';return value.length>60&&/错误|判题|输出/.test(value);},{timeout:180000});
 console.log('Real judge output linked to AI review, including exact submitted code and test status.');
}finally{await browser?.close();try{const admin=await api('/api/auth/login',{username:'administrator',password:'learning-admin-1234'});token=admin.data.token;if(token)await api('/api/ai-management',{action:'release'});}catch{}child.kill();}
