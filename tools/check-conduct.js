import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'judge-conduct-'));
process.env.PYEXAM_DATA_DIR = dir;
try {
  const write = (name,data)=>fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(data));
  const ids = ['first','second','third'];
  write('users',ids.map(id=>({id,username:id,role:'student'})));
  const code = 'int main(){int n=0; for(int i=0;i<10;i++){ n+=i; } printf("//%d",n);return 0;}';
  const answer = (language,code)=>({q:{language,code,attempts:1,submittedAt:Date.now()}});
  const shared=Array.from({length:30},(_,i)=>'x += '+i).join('\n');
  const extra=Array.from({length:50},(_,i)=>'print('+i+')').join('\n');
  write('exams',[{id:'test',participants:ids,questionIds:['q'],startAt:Date.now()-1000,endsAt:Date.now()+100000,
    answers:{first:answer('c',code),second:answer('c','/* code */ '+code.replaceAll(/\bn\b/g,'num')+' // comment'),third:{q:{...answer('cpp',code).q,history:[{code,language:'c',at:123}]}}}},
    {id:'partial',questionIds:['q'],startAt:1,endsAt:2,answers:{
      first:answer('python',shared),second:answer('python',shared+'\n'+extra)}}]);
  
  const {buildSummary,setPolicy,comparison,addViolation,reviewConduct,findSimilar,getMode,recordAnswer,examConduct} = await import('../server/exam.js');
  assert.equal((await findSimilar('partial')).pairs.length,0);
  const reuse=(await findSimilar('partial',.85,false,true)).pairs[0];
  assert(reuse.coverage===100 && reuse.overall<85);
  const neural=await findSimilar('test',.5,false,false,true);
  assert(neural.pairs.some(p=>p.semantic>50));
  const {pairs} = await findSimilar('test');
  assert.equal(pairs.length,1);
  assert.equal(pairs[0].similarity,100);
  assert.equal(pairs[0].short,false);
  const historic=(await findSimilar('test',0.85,true)).pairs.find(p=>p.b==='third');
  assert.equal(historic.tb,123);
  assert.equal((await comparison('test','q',historic.a,historic.b,historic.ta,historic.tb))[1].at,123);
  const event = kind => addViolation('q',kind,'first','test');
  const action = (key,reason='人工核实')=>reviewConduct('test','first',key,reason,'teacher');
  await assert.rejects(action('submit','  '));
  await assert.rejects(event('unknown'));
  assert.equal((await addViolation('q','paste','first','old')).examId,null);
  for (const kind of ['idle','window-blur','switch-away','multi-tab','contextmenu'])
    assert.equal((await event(kind)).strikes,0);
  const batch = await Promise.all([event('paste'),event('drop'),event('paste')]);
  assert.equal(batch.filter(r=>r.counted).length,1);
  await delay(5100);
  assert.equal((await event('drop')).strikes,2);
  await delay(5100);
  assert.equal((await event('paste')).forced,true);
  assert.equal((await event('paste')).examId,null);
  const current = async ()=>(await getMode('first')).exam;
  assert((await current()).submitted.first);
  assert.equal(examConduct(await current(),'second').strikes,0);
  await assert.rejects(recordAnswer('test','q',{passed:1,total:1,all:true},'first','other','c'),{status:409});
  assert.equal((await current()).answers.first.q.code,code);
  await action('reopen');
  assert.equal(examConduct(await current(),'first').strikes,0);
  await assert.rejects(action('reopen'));
  await action('warn');
  await action('submit');
  await action('reopen');
  await action('dismiss');
  const exam = await current();
  assert(!exam.submitted.first && exam.conduct.first.warningAt);
  assert.equal(exam.conduct.first.decisions.length,5);
  assert.equal(exam.violations.first.filter(e=>e.cleared).length,3);
  const rules={kinds:['copy'],limit:1,seconds:10,action:'warn'};
  await assert.rejects(setPolicy('test',{...rules,limit:0},'teacher'));
  await setPolicy('test',rules,'teacher');
  assert.equal((await event('paste')).strikes,0);
  const warned=await event('copy');
  assert(warned.warningAt && !warned.forced && warned.strikes===1);
  await action('clear');
  await setPolicy('test',{...rules,limit:3,weights:{cut:3},kinds:['cut'],points:4,action:'deduct'},'teacher');
  assert.equal((await event('cut')).deduction,4);
  const score=async()=>{
    const ex=structuredClone(await current());
    ex.answers.first.q.all=true;
    return buildSummary(ex,[{id:'q',score:10}],'first').score;
  };
  assert.equal(await score(),6);
  await setPolicy('test',{...rules,action:'freeze',kinds:['drag'],duration:1},'teacher');
  assert((await event('drag')).frozenUntil>Date.now());
  await assert.rejects(recordAnswer('test','q',{},'first'),{status:423});
  await delay(1100);
  await action('restore');
  assert.equal(await score(),10);
  await action('clear');
  const ladder={...rules,kinds:['cut','copy','drag','paste','contextmenu'],stages:[
    {limit:1,action:'warn'},{limit:1,action:'deduct',points:2},{limit:1,action:'deduct',points:3},
    {limit:1,action:'freeze',duration:30},{limit:1,action:'submit'}]};
  await assert.rejects(setPolicy('test',{...ladder,stages:ladder.stages.slice().reverse()},'admin'));
  await setPolicy('test',ladder,'admin');
  assert.equal((await event('cut')).stage,1);
  assert.equal((await event('copy')).deduction,2);
  assert.equal((await event('drag')).deduction,5);
  assert((await event('paste')).frozenUntil>Date.now());
  const undo=pid=>reviewConduct('test','first','undo','复核','teacher',pid);
  const ledger=(await current()).conduct.first.ledger;
  await undo(ledger.at(-3).pid);
  assert.equal(await score(),7);
  await assert.rejects(undo(ledger.at(-3).pid));
  await undo(ledger.at(-1).pid);
  assert.equal((await event('contextmenu')).forced,true);
  await undo((await current()).conduct.first.ledger.at(-1).pid);
  assert.equal(await score(),7);
  await action('clear');
  await setPolicy('test',{...rules,kinds:['cut'],action:'submit'},'teacher');
  assert((await event('cut')).forced);
  console.log('Conduct limits, duplicate reports, review, reopening and similarity passed.');
} finally {
  fs.rmSync(dir,{recursive:true,force:true});
}
