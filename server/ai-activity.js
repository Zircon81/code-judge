import {readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {onReload} from './recovery.js';

const directory=process.env.PYEXAM_DATA_DIR||fileURLToPath(new URL('../data',import.meta.url));
const file=path.join(directory,'ai-activity.json');
export const ACTIVITY_LIMIT=100;
const text=value=>typeof value==='string'?value.slice(0,120):'';
function normalize(item){
  if(!item||!Number.isFinite(item.at)||!Number.isFinite(item.ms)||!Number.isInteger(item.status))return null;
  return {kind:text(item.kind),model:text(item.model),modelLabel:text(item.modelLabel),task:text(item.task),reason:text(item.reason),status:item.status,ms:Math.max(0,item.ms),at:item.at};
}
function read(){
  try{
    const rows=JSON.parse(readFileSync(file,'utf8'));
    return Array.isArray(rows)?rows.map(normalize).filter(Boolean).sort((a,b)=>b.at-a.at).slice(0,ACTIVITY_LIMIT):[];
  }catch(error){if(error.code!=='ENOENT')console.warn('[AI] 请求记录读取失败',error.message);return [];}
}
let recent=read();
onReload(()=>{recent=read();},'ai-activity');
export function recentActivity(){return recent.map(item=>({...item}));}
export function recordActivity(item){
  const row=normalize(item);if(!row)return;
  recent.unshift(row);recent.splice(ACTIVITY_LIMIT);
  try{
    mkdirSync(directory,{recursive:true});
    writeFileSync(file+'.tmp',JSON.stringify(recent,null,2),'utf8');
    renameSync(file+'.tmp',file);
  }catch(error){console.warn('[AI] 请求记录保存失败',error.message);}
}
