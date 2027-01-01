import {readFileSync} from 'node:fs';import {spawnSync} from 'node:child_process';import {IMAGES} from '../server/docker.js';
const files=process.argv.slice(2);
for(const file of files){
 for(const record of JSON.parse(readFileSync(file,'utf8'))){
 const row=record.cases.find(item=>item.label==='代码生成');if(!row)continue;
 const source=row.answer.trim().replace(/^\x60\x60\x60(?:python)?\s*|\s*\x60\x60\x60$/gi,'');
 const program=source+'\nfor text, expected in [("",0),("abba",2),("abcabcbb",3),("bbbbb",1),("pwwkew",3),("中文中",2),("abcdef",6)]:\n    assert longest(text)==expected,(text,expected,longest(text))\nprint("7/7")\n';
 const result=spawnSync('docker',['run','--rm','--network','none','--read-only','--memory','128m','--pids-limit','32','-i',IMAGES.python,'python','-I','-'],{input:program,encoding:'utf8',timeout:20000,windowsHide:true});
 console.log(record.name,result.status===0&&result.stdout.includes('7/7')?'7/7 actual code tests passed':'FAIL',result.stderr?.slice(0,150));
 if(result.status!==0||!result.stdout.includes('7/7'))process.exitCode=1;
 }
}
