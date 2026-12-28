// Isolated admin records and watermark workflow.
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9810 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = fs.mkdtempSync(path.join(tmpdir(), 'judge-loading-'));
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));


fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const now = Date.now();
const seed = (name,rows) => fs.writeFileSync(path.join(DATA_TEST,name+'.json'),JSON.stringify(rows));
seed('users',[{id:'student1',username:'student1',nickname:'李明',role:'student',salt:'test',hash:'test',createdAt:now}]);
seed('classes',[{id:'cls1',name:'计算机科学一班',members:['student1'],note:'周五上机'}]);
seed('audit',Array.from({length:521},(_,i) => ({
  id:'a'+i,ts:now-i*60000,actorName:'administrator',action:'assignment.create',target:'程序设计训练 '+i,ok:i%2===0,
})));
seed('exams',Array.from({length:13},(_,i) => ({
  id:'e'+i,title:['期末模拟考试','基础语法阶段测验','数据结构专题训练'][i%3],questionIds:['b01','b02'],
  startAt:now+(i-1)*7200000,endsAt:now+(i-1)*7200000+3600000,durationMs:3600000,
})));
seed('assignments',[0,1,2].map(i => ({
  id:'hw'+i,title:['循环与分支练习','数组与字符串','递归与搜索'][i],questionIds:['b01'],dueAt:i === 2 ? null : now+(i-1)*7200000+3600000,
})));
seed('submissions',[0,1,2].map(i => ({
  id:'s'+i,userId:'student1',ts:now-i*1000,questionId:'b01',passed:i,total:2,all:i===2,scope:i ? 'practice':'exam',
})));
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: process.env.TEST_AI_GENERATE==='1'?'0':'1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

let browser;

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  const headers = {Authorization:'Bearer '+login.token};
  const get = async path => {
    const response = await fetch(BASE+'/api/admin/'+path,{headers});
    assert.equal(response.status,200);
    return response;
  };
  const filtered = await (await get('audit?result=fail&offset=25&limit=25')).json();
  assert.equal(filtered.matched,260);
  assert.equal(filtered.rows[0].id,'a51');
  assert.equal((await (await get('audit/export')).text()).trim().split(/\r?\n/).length,522);
  const failedCsv = await (await get('audit/export?result=fail')).text();
  assert.equal(failedCsv.trim().split('\n').length,261);
  assert(failedCsv.includes('布置作业'));
  assert.equal((await (await get('audit?since='+now)).json()).matched,1);
  const users = await (await get('users')).json();
  const admin = users.find(u => u.username === 'administrator');
  const {embed,fingerprint} = await import('../server/watermark.js');
  const mixed = embed('第一行'.repeat(50),admin.id)+'\n'+embed('第二行','absent');
  browser = await puppeteer.launch({headless:true,args:['--disable-gpu']});
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  await page.evaluateOnNewDocument(token => {
    sessionStorage.setItem('pyexam_token',token);
    localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));
  },login.token);
  async function open(view,id) {
    await page.setViewport({width:1360,height:820});
    await page.goto(BASE+'/admin.html#'+view,{waitUntil:'domcontentloaded'});
    const target = {ov:'#ovBank b',sys:'#sysRun b'}[id] || '#'+id+'Table tbody tr';
    await page.waitForSelector(target,{visible:true});
    for (const width of [1360,390]) {
      await page.setViewport({width,height:820});
      await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}));
      await sleep(400);
      if (width === 1360 && ['audit','sub'].includes(id)) {
        await page.click('#'+id+'Layout');
        await page.waitForSelector('#'+id+'Table.rec-cards');
        await page.click('#'+id+'Layout');
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),view+' '+width);
      if (process.env.PYEXAM_SCREEN_DIR) await page.screenshot({path:path.join(process.env.PYEXAM_SCREEN_DIR,view+width+'.png')});
    }
  }
  for (const [view,id] of [['overview','ov'],['ranking','rank'],['users','user'],['classes','cls'],['system','sys']]) {
    await open(view,id);
    if (view === 'overview') {
      await page.click('#ovTrendBars button:last-child');
      assert((await page.$eval('#ovInspect',e => e.textContent)).includes('24 小时'));
    }
    if (view === 'ranking') {
      await page.select('#rankClass','cls1');
      await page.waitForFunction(() => document.querySelector('#rankCount').textContent === '1 / 1 条');
    }
    if (view === 'users') {
      await page.select('#userClass','cls1');
      assert.equal(await page.$$eval('#userTable tbody tr',rows => rows.length),1);
      await page.click('#userTable tbody input');
      await page.select('#userClass','-');
      assert((await page.$eval('#userBulkCount',n => n.innerText)).includes('筛选外 1'));
      await page.click('#userBulkClear');
    }
    if (view === 'system') {
      if(process.env.TEST_AI_MANAGEMENT==='1'){
        await page.waitForSelector('#aiInventory .ai-model-row',{visible:true});
        await page.click('[data-ai-tab="config"]');
        await page.waitForSelector('#aiConfigFields [name="strategy"]',{visible:true});
        await page.select('#aiConfigFields [name="strategy"]','quality');
        await page.click('#aiSave');
        await page.waitForFunction(()=>!document.querySelector('#aiSave').disabled);
        const config=await page.evaluate(async()=>(await import('/js/api.js')).aiManagement());
        assert.equal(config.config.strategy,'quality');
        await page.click('#aiDefaults');
        await page.click('#aiSave');
        await page.waitForFunction(()=>!document.querySelector('#aiSave').disabled);
        await page.click('[data-ai-tab="models"]');
      }
      await page.evaluate(()=>document.querySelector('#sysFiles')?.closest('details')?.querySelector('summary')?.click());
      await page.waitForSelector('#sysFiles progress',{visible:true});
    }
  }
  await page.goto(BASE+'/',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#questionStatement.has-screen-ref',{visible:true});
  if(process.env.TEST_AI_RAG==='1'){
    await page.evaluate(()=>document.getElementById('openKnowledge').click());
    await page.click('#kbManageTab');
    await page.type('#kbTitle','本地课程测试');
    await page.type('#kbText','课程规定：二分查找必须在有序序列中进行。本课程实验编号为 HX-8274。');
    await page.click('#kbAdd');
    await page.waitForFunction(()=>!document.querySelector('#kbAdd').disabled,{timeout:180000});
    assert((await page.$eval('#kbManageStatus',el=>el.textContent)).includes('建立索引'));
    await page.click('#kbAskTab');
    await page.select('#kbScope','private');
    await page.type('#kbQuery','本课程实验编号是多少？');
    await page.click('#kbGo');
    await page.waitForFunction(()=>!document.querySelector('#kbGo').disabled,{timeout:260000});
    const result=await page.$eval('#kbAnswer',el=>el.innerText);
    assert(result.includes('HX-8274')&&result.includes('[1]'),result);
    assert((await page.$eval('#kbSources',el=>el.textContent)).includes('本地课程测试'));
    await page.click('#kbManageTab');
    await page.waitForSelector('#kbList .kb-doc button:nth-of-type(2)');
    await page.click('#kbList .kb-doc button:nth-of-type(2)');
    await page.waitForFunction(()=>document.querySelector('#kbAdd').textContent.includes('重建'));
    await page.$eval('#kbText',el=>{el.value='本课程更新后的实验编号为 HX-9381。';});
    await page.click('#kbAdd');
    await page.waitForFunction(()=>!document.querySelector('#kbAdd').disabled,{timeout:180000});
    await page.click('#kbAskTab');
    await page.click('#kbSearch');
    await page.waitForFunction(()=>!document.querySelector('#kbSearch').disabled,{timeout:180000});
    const updated=await page.$eval('#kbSources',el=>el.textContent);
    assert(updated.includes('HX-9381')&&!updated.includes('HX-8274'),updated);
    await page.click('#kbClose');
  }
  if(process.env.TEST_AI_P1==='1'){
    await page.evaluate(()=>document.getElementById('openP1').click());
    await page.click('#p1Go');
    await page.waitForFunction(()=>!document.querySelector('#p1Go').disabled,{timeout:130000});
    assert((await page.$eval('#p1Result',el=>el.textContent)).includes('练习'));
    await page.select('#p1Task','voice');
    await page.$eval('#p1Text',el=>{el.value='程序设计，输入两个整数。';});
    await page.click('#p1Go');
    await page.waitForFunction(()=>!document.querySelector('#p1Go').disabled,{timeout:130000});
    assert(await page.$eval('#p1Audio',el=>!el.hidden&&el.src.startsWith('blob:')));
    const audio=await page.evaluate(async()=>{
      const bytes=new Uint8Array(await (await fetch(document.querySelector('#p1Audio').src)).arrayBuffer());
      return Array.from(bytes);
    });
    await page.select('#p1Task','speech');
    if(process.env.TEST_AI_TURBO==='1')await page.select('#p1Quality','turbo');
    await page.evaluate(bytes=>{
      const dt=new DataTransfer();
      dt.items.add(new File([Uint8Array.from(bytes)],'test.wav',{type:'audio/wav'}));
      document.querySelector('#p1File').files=dt.files;
    },audio);
    await page.click('#p1Go');
    await page.waitForFunction(()=>!document.querySelector('#p1Go').disabled,{timeout:180000});
    const transcript=await page.$eval('#p1Result',el=>el.textContent);
    assert(transcript.includes('程序')||transcript.includes('整数'),transcript);
    if(process.env.TEST_AI_LONGVOICE==='1'){
      await page.select('#p1Task','voice');
      await page.$eval('#p1Text',el=>{el.value='程序设计需要理解算法。'.repeat(38);});
      await page.click('#p1Go');
      await page.waitForFunction(()=>!document.querySelector('#p1Go').disabled,{timeout:350000});
      assert(await page.$eval('#p1Audio',el=>!el.hidden&&el.src.startsWith('blob:')));
      const wav=await page.evaluate(async()=>{
        const bytes=await (await fetch(document.querySelector('#p1Audio').src)).arrayBuffer();
        const view=new DataView(bytes);
        return {size:bytes.byteLength,data:view.getUint32(40,true),header:view.getUint32(4,true)};
      });
      assert(wav.size>44&&wav.data+44===wav.size&&wav.header+8===wav.size);
    }
    await page.click('#p1Close');
  }
  for(const width of [390,1360]){
    await page.setViewport({width,height:820});
    const header=await page.evaluate(()=>{
      const root=document.querySelector('.practice-header');
      const brand=root.querySelector('.brand').getBoundingClientRect();
      const health=root.querySelector('.hs-health').getBoundingClientRect();
      const tools=root.querySelector('.hs-meta').getBoundingClientRect();
      const bounds=root.getBoundingClientRect();
      return {overflow:root.scrollWidth>root.clientWidth+1,healthRight:Math.abs(health.right-bounds.right)<3,
        brandLeft:brand.left<health.left,toolsRight:Math.abs(tools.right-bounds.right)<12};
    });
    assert(!header.overflow&&header.healthRight&&header.brandLeft,JSON.stringify(header));
    if(width===1360)assert(header.toolsRight,JSON.stringify(header));
    const navigation=await page.evaluate(()=>{
      const tools=document.querySelector('.q-card .head-tools');
      const prev=document.querySelector('#prevBtn').getBoundingClientRect();
      const next=document.querySelector('#nextBtn').getBoundingClientRect();
      return {overflow:tools.scrollWidth>tools.clientWidth+1,paired:Math.abs(prev.top-next.top)<2,
        title:document.querySelector('.q-summary #qTitle')?.textContent};
    });
    assert(!navigation.overflow&&navigation.paired&&navigation.title,JSON.stringify(navigation));
    const layout=await page.evaluate(async()=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const root=document.querySelector('#questionStatement');
      const row=document.querySelector('.statement-constraints');
      const marks=getComputedStyle(root,'::after').backgroundImage;
      return {
        values:[...row.querySelectorAll('strong')].filter(s=>s.textContent.trim()).length,
        overflow:row.scrollWidth>row.clientWidth+1,
        qr:getComputedStyle(root,'::before').backgroundImage!=='none',
        marks:marks!=='none'
      };
    });
    assert.equal(layout.values,3);
    assert(!layout.overflow&&layout.qr,JSON.stringify(layout));
    if(width===1360)assert(layout.marks);
  }
  assert.equal(await page.$eval('#questionStatement',el=>el.dataset.mark.replace('-','')), 'CJ'+fingerprint('screen:'+admin.id).toUpperCase());
  await page.evaluate(()=>document.getElementById('openTutor').click());
  await page.click('#tutorTools button');
  assert(await page.$eval('#tutorText',el=>el.value.includes('当前题面')));
  if(process.env.TEST_TUTOR_MARKDOWN==='1'){
    const markdown=[
      '### 一级提示', '**皮克定理 ** $A=I+\\frac{B}{2}-1$，\\(x_1+y_2\\)。',
      '', '$$', '\\sum_{i=1}^{n} i', '$$', '', '\\[\\sqrt{x}\\]',
      '', '- 第一项', '- 第二项', '', '| 条件 | 结论 |', '| --- | --- |', '| $x>0$ | OK |',
      '', '```python', 'print("$x$")', 'if a_b: print(1)', '```', '',
      '<img src=x onerror=alert(1)>', '[链接](javascript:alert(1))',
    ].join('\n');
    await page.evaluate(source=>{
      window.originalTutorFetch=window.fetch;
      window.fetch=(url,options)=>String(url).endsWith('/api/tutor')
        ? Promise.resolve(new Response(JSON.stringify({answer:source}),{status:200}))
        : window.originalTutorFetch(url,options);
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedTutorMarkdown=text;}}});
    },markdown);
    await page.select('#tutorTask','hint');
    await page.click('#tutorSend');
    await page.waitForSelector('#tutorAnswer.tutor-rich .katex');
    assert(await page.$eval('#tutorAnswer',el=>
      el.querySelector('h3')?.textContent==='一级提示'&&
      el.querySelector('strong')?.textContent==='皮克定理'&&
      el.querySelectorAll('.katex').length===5&&
      !!el.querySelector('table')&&el.querySelectorAll('li').length===2&&
      el.querySelector('pre code')?.textContent.includes('if a_b: print(1)')&&
      !el.querySelector('img,script,a[href^="javascript:"]')
    ));
    await page.click('#tutorCopy');
    assert.equal(await page.evaluate(()=>window.copiedTutorMarkdown),markdown);
    await page.setViewport({width:390,height:820});
    assert(await page.$eval('.tutor-panel',el=>el.getBoundingClientRect().right<=window.innerWidth+1));
    await page.setViewport({width:1360,height:820});
    await page.evaluate(()=>{
      window.fetch=window.originalTutorFetch;
      delete window.originalTutorFetch;
      delete navigator.clipboard;
    });
  }
  await page.select('#tutorTask','complete');
  assert(await page.$eval('#tutorText',el=>el.value.includes('<CURSOR>')));
  if(process.env.TEST_AI_CODE==='1'){
    for(const [task,code,pattern] of [
      ['complete','python\ndef add(a,b):\n    <CURSOR>\nprint(add(2,3))',/return/],
      ['refactor','python\ndef add(a,b):\n    <START>tmp=a+b\n    return tmp<END>',/return/],
      ['translate','Python\nprint(int(input())+1)',/main\s*\(/]
    ]){
      if(task==='refactor'){
        const result=await page.evaluate(async text=>(await import('/js/api.js')).askTutor('refactor',text),code);
        console.log(task,result.answer.slice(0,160));
        assert.match(result.answer,pattern);
        continue;
      }
      await page.select('#tutorTask',task);
      if(task==='translate')await page.select('#aiLanguage','C++');
      await page.$eval('#tutorText',(el,txt)=>{el.value=txt;},code);
      await page.click('#tutorSend');
      await page.waitForFunction(()=>!document.querySelector('#tutorSend').disabled,{timeout:220000});
      const text=await page.$eval('#tutorAnswer',el=>el.textContent);
      console.log(task,text.slice(0,160));
      assert.match(text,pattern);
    }
  }
  await page.select('#tutorTask','ocr');
  assert(await page.$eval('#aiImages',el=>!el.hidden));
  if(process.env.TEST_AI_OCR==='1'){
    await page.evaluate(()=>{
      const c=document.createElement('canvas');c.width=600;c.height=120;
      const ctx=c.getContext('2d');
      ctx.fillStyle='white';ctx.fillRect(0,0,600,120);ctx.fillStyle='black';ctx.font='42px Microsoft YaHei';
      ctx.fillText('程序设计测试 12345',20,75);
      return new Promise(resolve=>c.toBlob(blob=>{
        const dt=new DataTransfer();dt.items.add(new File([blob],'test.png',{type:'image/png'}));
        document.querySelector('#aiFiles').files=dt.files;resolve();
      }));
    });
    await page.click('#tutorSend');
    await page.waitForFunction(()=>!document.querySelector('#tutorSend').disabled,{timeout:45000});
    const answer=await page.$eval('#tutorAnswer',el=>el.textContent);
    assert(answer.includes('程序设计')&&answer.includes('12345'),answer);
    if(process.env.TEST_AI_VISION==='1'){
      await page.select('#tutorTask','photo');
      await page.evaluate(()=>{
        const c=document.createElement('canvas');c.width=850;c.height=260;
        const ctx=c.getContext('2d');
        ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='black';ctx.font='36px Microsoft YaHei';
        ctx.fillText('两数求和',30,60);
        ctx.fillText('输入两个整数，输出它们的和。',30,130);
        ctx.fillText('样例输入 23 45',30,210);
        return new Promise(resolve=>c.toBlob(blob=>{
          const dt=new DataTransfer();dt.items.add(new File([blob],'problem.png',{type:'image/png'}));
          document.querySelector('#aiFiles').files=dt.files;resolve();
        }));
      });
      await page.click('#tutorSend');
      await page.waitForFunction(()=>!document.querySelector('#tutorSend').disabled,{timeout:220000});
      const text=await page.$eval('#tutorAnswer',el=>el.textContent);
      assert(text.includes('23')&&text.includes('45')&&text.includes('整数'),text);
      console.log('Vision',text.slice(0,120));
    }
  }
  await page.click('#tutorClose');
  await page.evaluate(()=>document.getElementById('aiPractice').showModal());
  await page.type('#aiQuery','字符串反转');
  await page.click('#aiFind');
  await page.waitForSelector('#aiPracticeResults button');
  assert((await page.$eval('#aiPracticeResults',n=>n.innerText)).includes('字符串反转'));
  await page.click('#aiPracticeClose');
  for(const [view,target] of [['edit','#editMetrics strong'],['import','#importMetrics strong'],['publish','#newExamScope .q-item'],['questions','#bankAI']]){
    await page.setViewport({width:1360,height:850});
    await page.goto(BASE+'/admin.html#'+view,{waitUntil:'domcontentloaded'});
    await page.waitForSelector(target,{visible:true});
    if(view==='edit'){
      const inputs=await page.evaluate(()=>{
        const root=document.documentElement,previous=root.dataset.theme;
        const results=[];
        const host=document.createElement('div');document.body.append(host);
        for(const theme of ['light','dark']){
          root.dataset.theme=theme;
          const reference=document.createElement('input');reference.type='text';host.append(reference);
          const baseline=getComputedStyle(reference).backgroundColor;
          const candidates=[document.getElementById('editType')];
          for(const type of ['', 'search','email','url','tel','date','time','month','week','file']){
            const input=document.createElement('input');if(type)input.type=type;host.append(input);candidates.push(input);
          }
          results.push(candidates.every(el=>{const style=getComputedStyle(el);return style.backgroundColor===baseline&&style.borderRadius!=='0px'&&style.borderTopWidth==='1px';}));
          host.replaceChildren();
        }
        host.remove();root.dataset.theme=previous;return results;
      });
      assert.deepEqual(inputs,[true,true],'All ordinary inputs must follow both themes');
      await page.click('#editNear');
      await page.waitForSelector('#editAdvice .author-row');
      await page.click('#editNear + button');
      await page.waitForSelector('#aiStudio[open]');
      assert.equal(await page.$eval('#studioTaskSelect',s=>s.value),'generate');
      if(process.env.TEST_AI_GENERATE==='1'){
        await page.click('#studioSend');
        await page.waitForFunction(()=>{const nodes=[...document.querySelectorAll('#studioThread .studio-msg.assistant')];return nodes.length>=1&&!document.querySelector('#studioThread .studio-msg.is-pending');},{timeout:410000});
        const text=await page.$eval('#studioThread',el=>el.textContent);
        console.log(text.slice(0,450));
        assert(text.includes('reference')||text.includes('参考解'));
      }
      await page.evaluate(()=>document.getElementById('aiStudio').close());
    }
    if(view==='import'){
      if(process.env.TEST_AI_P1==='1'&&process.env.P1_TEST_PDF){
        await page.evaluate(()=>document.getElementById('openP1').click());
        await page.select('#p1Task','document');
        await (await page.$('#p1File')).uploadFile(process.env.P1_TEST_PDF);
        await page.click('#p1Go');
        await page.waitForFunction(()=>!document.querySelector('#p1Go').disabled,{timeout:130000});
        const parsed=await page.$eval('#p1Result',el=>el.textContent);
        assert(parsed.includes('add two integers'),parsed);
        if(process.env.TEST_AI_STRUCTURE==='1'){
          await page.click('#p1Structure');
          await page.waitForFunction(()=>!document.querySelector('#p1Structure').disabled,{timeout:220000});
          const structured=JSON.parse(await page.$eval('#p1Result',el=>el.textContent));
          assert(structured.length>0&&structured[0].title);
        }
        await page.click('#p1Close');
      }
      await page.click('#importFile + button');
      assert.equal(await page.$eval('#tutorTask',s=>s.value),'batch');
      await page.click('#tutorClose');
      await page.click('#importFormatBtn');
      await page.waitForSelector('#importRows .author-row');
      await page.click('#importNear');
      await page.waitForSelector('#importReport strong');
    }
    if(view==='questions'){
      await page.type('#bankIntent','字符串处理');
      await page.click('#bankAI');
      await page.waitForSelector('#bankResults .author-row');
    }
    if(view==='publish'){
      await page.type('#paperIntent','两个整数相加');
      await page.click('#paperAI');
      await page.waitForSelector('#paperResults button');
      await page.click('#paperResults .author-row + .author-row button');
      assert.equal(await page.$$eval('#newExamScope .q-cb:checked',x=>x.length),1);
    }
    for(const width of [1360,390]){
      await page.setViewport({width,height:850});
      await sleep(250);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),view+' overflow '+width);
      if(process.env.PYEXAM_SCREEN_DIR) await page.screenshot({path:path.join(process.env.PYEXAM_SCREEN_DIR,'author-'+view+width+'.png')});
    }
  }
  await open('exams','exam');
  await page.select('#examState','active');
  await page.evaluate(()=>Array.from(document.querySelectorAll('#examTable button')).find(b=>b.textContent==='监考复核').click());
  await page.waitForSelector('.exam-monitor[open] .monitor-sim',{visible:true});
  await page.evaluate(()=>{
    const form=document.querySelector('.exam-monitor details');
    form.open=true;
    Array.from(form.querySelectorAll('button')).find(b=>b.textContent==='阶梯扣分').click();
  });
  assert.equal(await page.$eval('.exam-monitor details select',n=>n.value),'deduct');
  page.once('dialog',d=>d.accept());
  await page.evaluate(()=>Array.from(document.querySelectorAll('.exam-monitor details button')).find(b=>b.textContent==='保存本场规则').click());
  await page.waitForFunction(()=>document.querySelector('.exam-monitor details summary').textContent.includes('自动扣分'));
  await page.evaluate(()=>{
    const form=document.querySelector('.exam-monitor details');
    form.open=true;
    Array.from(form.querySelectorAll('label')).find(l=>l.textContent.includes('启用多阶段')).querySelector('input').click();
  });
  page.once('dialog',d=>d.accept());
  await page.evaluate(()=>Array.from(document.querySelectorAll('.exam-monitor details button')).find(b=>b.textContent==='保存本场规则').click());
  await page.waitForFunction(()=>document.querySelector('.exam-monitor details summary').textContent.includes('3 阶段'));
  await page.click('.monitor-sim button');
  await page.waitForFunction(()=>document.querySelector('.monitor-sim').innerText.includes('显示 0 组'));
  assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await page.select('#examState','');
  await page.click('#examNext');
  assert.equal(await page.$$eval('#examTable tbody tr',els => els.length),1);
  await page.click('#examLayout');
  await page.waitForSelector('#examTable.compact');
  await open('assignments','asg');
  await page.select('#asgState','soon');
  assert.equal(await page.$$eval('#asgTable tbody tr',els => els.length),1);
  await page.click('#asgTable button');
  await page.waitForSelector('#asgDetail:not([hidden])');
  await open('submissions','sub');
  await page.select('#subScope','exam');
  await page.waitForFunction(() => document.querySelectorAll('#subTable tbody tr').length === 1);
  await page.click('#subTable summary');
  await page.click('#subTable details button');
  await page.waitForFunction(() => document.querySelector('#subTable').innerText.includes('未签名'));
  await open('audit','audit');
  await page.click('#auditVerify');
  await page.waitForFunction(() => document.querySelector('#auditProof').textContent.includes('521'));
  await page.click('section[data-view="audit"] [data-go="watermark"]');
  await page.waitForSelector('#wmText',{visible:true});
  await page.evaluate(async code=>{
    const {stamp}=await import('/js/screen-mark.js');
    const mark=stamp(code);
    mark.id='testStamp';
    document.body.prepend(mark);
  },fingerprint('screen:'+admin.id));
  const file = path.join(DATA_TEST,'screen.png');
  await (await page.$('#testStamp')).screenshot({path:file});
  await page.$eval('#testStamp',n=>n.remove());
  await (await page.$('#wmFile')).uploadFile(file);
  await page.waitForFunction(()=>document.querySelector('#wmText').value.startsWith('CJ-'));
  await page.click('#wmResolveBtn');
  await page.waitForSelector('.wm-evidence button');
  assert((await page.$eval('#wmResult',r=>r.innerText)).includes('administrator'));
  await page.click('#wmClearBtn');
  const aiRead=await page.evaluate(async()=>{
    const {neuralOCR}=await import('/js/ocr/recognize.js');
    const c=document.createElement('canvas');
    c.width=450;c.height=220;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#28334a';ctx.fillRect(0,0,450,220);
    ctx.translate(60,180);ctx.rotate(-.34);
    ctx.font='bold 42px monospace';ctx.fillStyle='#536386';ctx.fillText('CJ-12345678',0,0);
    return neuralOCR(await new Promise(done=>c.toBlob(done,'image/jpeg',.88)));
  });
  assert(aiRead.includes('CJ-12345678'),JSON.stringify(aiRead));
  await page.type('#wmText','给定两个整数 a 和 b，计算它们的和。');
  await page.click('#wmResolveBtn');
  await page.waitForSelector('.wm-source button');
  assert((await page.$eval('.wm-source',n => n.innerText)).includes('两数之和'));
  await page.click('.wm-source button');
  await page.waitForFunction(() => /未找到|administrator/.test(document.querySelector('.wm-source .wm-history').innerText));
  await page.$eval('#wmText',(input,text) => { input.value=text;input.dispatchEvent(new Event('input')); },mixed);
  await page.click('#wmResolveBtn');
  await page.waitForSelector('.wm-evidence button');
  const trace = await page.$eval('#wmResult',r => r.innerText);
  assert(trace.includes('3 次') && trace.includes('第 2 行') && trace.includes('未知指纹'),trace);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.$eval('#wmText',input => {
    input.value = input.value.replace(/[\u200b-\u200d]/g, c => '\\u'+c.charCodeAt(0).toString(16));
    input.dispatchEvent(new Event('input'));
  });
  await page.click('#wmResolveBtn');
  await page.waitForSelector('.wm-evidence button');
  assert.equal(await page.$eval('#wmResult',r => r.innerText),trace);
  await page.click('.wm-evidence button:nth-of-type(2)');
  await page.waitForFunction(() => /暂无|最近访问的题目/.test(document.querySelector('.wm-history').innerText));
  await page.click('.wm-evidence button');
  await page.waitForFunction(() => location.hash === '#submissions' && document.querySelector('#subFilter').value === 'administrator');
  assert.deepEqual(errors,[]);
  console.log('Record views, filters, full export, mobile widths, verification and mixed watermarks passed.');
} finally {
  await browser?.close();
  child.kill();
  await sleep(350);
  fs.rmSync(DATA_TEST,{recursive:true,force:true});
}
