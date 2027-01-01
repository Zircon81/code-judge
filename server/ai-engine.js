import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {randomBytes,createHash} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {setTimeout as sleep} from 'node:timers/promises';
import {existsSync,readFileSync,statSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import pathModule from 'node:path';
import os from 'node:os';
import {createGate} from './gate.js';
import {recordActivity,recentActivity} from './ai-activity.js';
import { AI } from './config.js';
import {PRESETS,presetLabel,presetBaseUrl,normalizeProvider,publicProvider,providerApiKey,getUserProvider,externalChat,externalChatStream} from './ai-providers.js';

const path=name=>fileURLToPath(new URL('../tools/local-ai/'+name,import.meta.url));
const options={windowsHide:true,cwd:path('')};
const gpu={},cpu={},p1={},rag={};
const slots=[gpu,cpu,p1,rag];
import { DATA_DIR } from './config.js';
const configFile=pathModule.join(DATA_DIR,'ai-config.json');
const builtinTextModels=[
  {id:'deepseek-coder-v2',label:'DeepSeek-Coder-V2-Lite-Instruct',file:'DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf'},
];
const defaults={strategy:'balanced',context:8192,temperature:.1,maxTokens:4096,thinking:'auto',threads:4,reserve:768,cache:256,gpuIdle:600,cpuIdle:180,ragIdle:300,warm:true,systemPrompt:'',primaryTextModel:'advanced',speedTextModel:'',codingModel:'deepseek-coder-v2',codingTasks:['complete','refactor','translate'],textKV:'auto',modelContexts:{},customModels:builtinTextModels,externalProviders:[],promptOverrides:{},promptHistory:[],searchRounds:2,searchDeepRounds:3,searchSources:5,searchDeepSources:8,searchReadPages:3,searchDeepReadPages:5,searchMedia:true,searchVerify:true,searchHint:'',thinkingLow:25,thinkingMedium:40,thinkingHigh:60,access:{studentModels:['auto','advanced'],allowUserKeys:true,fiveHourRequests:40,fiveHourTokens:60000,weeklyRequests:300,weeklyTokens:450000}};
const ranges={context:[4096,16384],temperature:[0,1],maxTokens:[512,8192],threads:[2,8],reserve:[512,2048],cache:[128,1024],gpuIdle:[60,1800],cpuIdle:[60,900],ragIdle:[60,900],searchRounds:[1,5],searchDeepRounds:[1,6],searchSources:[3,12],searchDeepSources:[3,16],searchReadPages:[1,8],searchDeepReadPages:[1,10],thinkingLow:[10,80],thinkingMedium:[15,85],thinkingHigh:[20,90]};
function validExternalProviders(input,previous){
  const prev=Array.isArray(previous)?previous:[];
  if(input===undefined)return prev.map(provider=>({...provider,models:(provider.models||[]).map(model=>({...model}))}));
  if(!Array.isArray(input)||input.length>8)throw Error('外部 API 服务商最多配置 8 个');
  const seen=new Set();
  return input.map(raw=>{
    const id=String(raw?.id||'').trim().toLowerCase();
    if(seen.has(id))throw Error('服务商标识重复：'+id);
    seen.add(id);
    return normalizeProvider(raw,prev.find(provider=>provider.id===id)||null,{admin:true});
  });
}
const externalIdsOf=providers=>providers.flatMap(provider=>provider.models.map(model=>`api:${provider.id}:${model.name}`));
function validated(input,previous=null){
  const next={...defaults};
  for(const [key,[min,max]] of Object.entries(ranges)){
    if(input[key]===undefined)continue;
    const n=input[key];
    if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max||(key!=='temperature'&&!Number.isInteger(n)))throw Error('参数超出允许范围：'+key);
    next[key]=n;
  }
  if(input.strategy!==undefined&&!['balanced','quality','fast'].includes(input.strategy))throw Error('无效调度策略');
  if(input.warm!==undefined&&typeof input.warm!=='boolean')throw Error('无效预热设置');
  next.strategy=input.strategy??defaults.strategy;next.warm=input.warm??defaults.warm;
  if(!validThinking(input.thinking))throw Error('无效思考强度');next.thinking=input.thinking??defaults.thinking;
  if(input.systemPrompt!==undefined){
    if(typeof input.systemPrompt!=='string'||input.systemPrompt.length>2000)throw Error('自定义系统提示词需为不超过 2000 字的文本');
    next.systemPrompt=input.systemPrompt.trim();
  }else next.systemPrompt='';
  for(const key of ['searchMedia','searchVerify']){
    if(input[key]!==undefined&&typeof input[key]!=='boolean')throw Error('搜索设置无效：'+key);
    if(input[key]!==undefined)next[key]=input[key];
  }
  if(input.searchHint!==undefined){
    if(typeof input.searchHint!=='string'||input.searchHint.length>600)throw Error('检索要求需为不超过 600 字的文本');
    next.searchHint=input.searchHint.trim();
  }
  next.customModels=validatedModels(input.customModels);
  next.externalProviders=validExternalProviders(input.externalProviders,previous?.externalProviders);
  const externalIds=externalIdsOf(next.externalProviders);
  next.modelContexts={};
  const contexts=input.modelContexts??{};
  if(!contexts||typeof contexts!=='object'||Array.isArray(contexts))throw Error('无效模型上下文配置');
  for(const [id,value] of Object.entries(contexts)){
    if(!['advanced',...next.customModels.map(m=>m.id)].includes(id)||![4096,6144,8192,12288,16384].includes(value))throw Error('无效模型上下文长度：'+id);
    next.modelContexts[id]=value;
  }
  const primary=input.primaryTextModel??'advanced';
  if(primary!=='advanced'&&!next.customModels.some(model=>model.id===primary)&&!externalIds.includes(primary))throw Error('高级文本模型未登记');
  next.primaryTextModel=primary;
  for(const key of ['speedTextModel','codingModel']){
    const value=input[key]??'';
    if(value&&!next.customModels.some(model=>model.id===value)&&!externalIds.includes(value))throw Error('调度模型未登记：'+key);
    next[key]=value;
  }
  const codingTasks=input.codingTasks??[];
  if(!Array.isArray(codingTasks)||codingTasks.some(task=>!['complete','refactor','translate'].includes(task)))throw Error('编程模型任务配置无效');
  next.codingTasks=[...new Set(codingTasks)];
  if(input.textKV!==undefined&&!['auto','q8_0'].includes(input.textKV))throw Error('无效文本模型 KV 缓存格式');
  next.textKV=input.textKV??defaults.textKV;
  next.promptOverrides=validPromptOverrides(input.promptOverrides);
  next.promptHistory=validPromptHistory(input.promptHistory);
  next.access=validAccess(input.access,next.customModels,externalIds);
  return next;
}
function validPromptOverrides(input){
  if(input===undefined)return {};
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('提示词覆盖格式无效');
  const entries=Object.entries(input);
  if(entries.length>40)throw Error('提示词覆盖最多 40 项');
  const out={};
  for(const [task,text] of entries){
    if(!/^[a-z][a-z0-9-]{1,24}$/.test(task))throw Error('提示词任务标识无效：'+task);
    if(typeof text!=='string'||!text.trim()||text.length>1200)throw Error('提示词覆盖需为 1～1200 字');
    out[task]=text.trim();
  }
  return out;
}
function validPromptHistory(input){
  if(input===undefined)return [];
  if(!Array.isArray(input)||input.length>20)throw Error('提示词历史最多保留 20 条');
  return input.map(item=>({at:Number(item?.at)||0,overrides:validPromptOverrides(item?.overrides||{})}));
}
function validAccess(input,models,externalIds=[]){
  const raw=input&&typeof input==='object'&&!Array.isArray(input)?input:{};
  const allowed=['auto','advanced',...models.map(m=>m.id),...externalIds];
  const list=raw.studentModels===undefined?['auto','advanced']:raw.studentModels;
  if(!Array.isArray(list)||list.length>24||list.some(id=>!allowed.includes(id)))throw Error('学生可用模型列表无效');
  if(raw.allowUserKeys!==undefined&&typeof raw.allowUserKeys!=='boolean')throw Error('个人 API 开关无效');
  const allowUserKeys=raw.allowUserKeys===undefined?true:raw.allowUserKeys;
  const limits={fiveHourRequests:40,fiveHourTokens:60000,weeklyRequests:300,weeklyTokens:450000};
  for(const key of Object.keys(limits)){
    const value=raw[key]??limits[key];
    const max=key.endsWith('Tokens')?5000000:5000;
    if(!Number.isInteger(value)||value<0||value>max)throw Error('AI 配额必须为 0～'+max+' 的整数：'+key);
    limits[key]=value;
  }
  return {studentModels:[...new Set(list)],allowUserKeys,allowTrace:raw.allowTrace===true,allowDeep:raw.allowDeep!==false,allowSearch:raw.allowSearch===true,allowWeb:raw.allowSearch===true&&raw.allowWeb===true,...limits};
}
export function promptOverrides(){return config.promptOverrides||{};}
export function modelAllowed(role,model,user=null){
  if(!model||model==='auto')return true;
  if(isPersonalModelId(model))return !!personalModelOf(user,model);
  if(isExternalModelId(model)){
    if(!externalModelInfo(model))return false;
    if(role==='admin')return true;
    return (config.access?.studentModels||[]).includes(model);
  }
  if(role==='admin')return true;
  return (config.access?.studentModels||[]).includes(model);
}
export function traceLevel(body,admin){
  return (admin||config.access?.allowTrace===true)&&['brief','full'].includes(body.trace)?body.trace:null;
}
export function accessRules(){return {...(config.access||{studentModels:['auto','advanced'],allowUserKeys:true,fiveHourRequests:40,fiveHourTokens:60000,weeklyRequests:300,weeklyTokens:450000}),allowUserKeys:config.access?.allowUserKeys!==false};}
/** 联网检索与深度思考的可配置参数（管理员在 AI 管理 → 深度思考与联网搜索中调整）。 */
export function searchSettings(){
  return {
    rounds:config.searchRounds??2,deepRounds:config.searchDeepRounds??3,
    maxSources:config.searchSources??5,deepMaxSources:config.searchDeepSources??8,
    readPages:config.searchReadPages??3,deepReadPages:config.searchDeepReadPages??5,
    media:config.searchMedia!==false,verify:config.searchVerify!==false,
    hint:typeof config.searchHint==='string'?config.searchHint:'',
  };
}
export const THINKING_LEVELS=['auto','off','low','medium','high'];
export function validThinking(value){return value===undefined||value===null||THINKING_LEVELS.includes(value);}
export const CONTEXT_OPTIONS=[4096,6144,8192,12288,16384];
export function validContext(value){return value===undefined||value===null||CONTEXT_OPTIONS.includes(value);}
export function contextFor(model,context){return context??config.modelContexts?.[model]??config.context;}
export function promptBudgetTokens(context,model){const length=context??(model?contextFor(model):Math.min(config.context,...Object.values(config.modelContexts||{})));return Math.max(1024,Math.floor((length-config.reserve)*0.86));}
const RESERVED_MODELS=new Set(['fast','advanced','vision','rag','ocr','speech','speech-turbo','voice','document','knowledge','anomaly','assistant','coder','similarity','search','auto','p1']);
function validatedModels(list){
  if(list===undefined)return builtinTextModels.map(model=>({...model}));
  if(!Array.isArray(list)||list.length>8)throw Error('本地扩展模型目录最多 8 项');
  const seen=new Set(RESERVED_MODELS);
  const checked=list.map(item=>{
    const id=String(item?.id||'').trim().toLowerCase();
    if(!/^[a-z][a-z0-9-]{1,23}$/.test(id)||seen.has(id))throw Error('自定义模型标识无效或与内置模型冲突：'+id);
    seen.add(id);
    const label=String(item?.label||'').trim();
    if(!label||label.length>40)throw Error('自定义模型名称需为 1～40 字');
    const file=String(item?.file||'').trim();
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/.test(file)||file.includes('..'))throw Error('自定义模型文件需为 tools/local-ai 下的 .gguf 文件名');
    return {id,label,file};
  });
  return [...builtinTextModels.map(model=>({...model})),...checked.filter(item=>!builtinTextModels.some(model=>model.id===item.id))];
}
/** 读取后台配置的自定义提示词背景（为空表示只用平台预置背景）。 */
export function systemPrompt(){return typeof config.systemPrompt==='string'?config.systemPrompt:'';}
function migrateStored(raw){
  if(!raw||typeof raw!=='object')return raw;
  const next={...raw};
  const dropped=new Set(['qwen-coder-7b','granite-42','gemma-4-12b','qwen4-35b-a3b','qwen3-coder-30b']);
  const mapId=id=>id==='fast'?'advanced':id==='qwen3-coder-30b'?'deepseek-coder-v2':dropped.has(id)?'advanced':id;
  if(Array.isArray(next.customModels))next.customModels=next.customModels.filter(model=>model&&!dropped.has(model.id));
  if(!next.primaryTextModel||dropped.has(next.primaryTextModel)||next.primaryTextModel==='fast')next.primaryTextModel='advanced';
  if(!next.speedTextModel||['fast','granite-42','gemma-4-12b','qwen4-35b-a3b','qwen3-coder-30b'].includes(next.speedTextModel))next.speedTextModel='';
  if(!next.codingModel||dropped.has(next.codingModel))next.codingModel='deepseek-coder-v2';
  if(!Array.isArray(next.codingTasks)||!next.codingTasks.length)next.codingTasks=['complete','refactor','translate'];
  delete next.gemmaMtp;
  if(next.modelContexts&&typeof next.modelContexts==='object'){const contexts={...next.modelContexts};for(const id of ['fast','qwen-coder-7b','granite-42','gemma-4-12b','qwen4-35b-a3b','qwen3-coder-30b'])delete contexts[id];next.modelContexts=contexts;}
  if(next.access&&Array.isArray(next.access.studentModels)){
    const list=[...new Set(next.access.studentModels.map(mapId).filter(id=>!dropped.has(id)))];
    next.access={...next.access,studentModels:list.length?list:['auto','advanced']};
  }
  return next;
}
let config={...defaults};
try{if(existsSync(configFile))config=validated(migrateStored(JSON.parse(readFileSync(configFile,'utf8'))),null);}catch(e){console.warn('[AI] 配置读取失败',e.message);}
function activityTask(kind,data){
  if(data.task)return data.task;
  if(kind==='rag')return data.action==='embed'?'rag-embed':data.action==='rank'?'rag-rank':'rag';
  if(kind==='ocr'&&data.mark)return 'mark';
  if(kind==='coder'&&data.rag)return 'knowledge:ask';
  return kind;
}
function logActivity(kind,data,began,status,model='',reason=''){
  if(data.warm)return;
  recordActivity({kind,model,modelLabel:modelLabelOf(model),task:activityTask(kind,data),reason,status,ms:Date.now()-began,at:Date.now()});
}
const inventory=[
  ['advanced','Qwen3.5-9B','advanced.gguf','主力通用文本'],
  ['rag','Qwen3 Embedding','rag/embedding/model.onnx','语义召回'],
  ['rag','BGE Reranker','rag/reranker/model.onnx','重排序'],['ocr','PP-OCRv6 检测','.venv/Lib/site-packages/rapidocr/models/PP-OCRv6_det_small.onnx','文字检测'],
  ['ocr','PP-OCRv6 识别','.venv/Lib/site-packages/rapidocr/models/PP-OCRv6_rec_small.onnx','文字识别'],
  ['speech-turbo','Whisper Turbo','whisper-turbo/model.bin','语音转写'],
  ['voice','Piper Huayan','voice/zh_CN-huayan-medium.onnx','中文朗读'],['search','MiniLM','multilingual/model_quantized.onnx','题库搜索'],
  ['similarity','Jina Code','weights/model_quantized.onnx','代码查重']
];
let warming=false;
export function aiManagement(){
  const localInventory=[...inventory,...customModels().map(model=>[model.id,model.label,model.file,({'deepseek-coder-v2':'编程专用 MoE · CPU/GPU 混合推理'})[model.id]||'文本生成'])].map(([id,name,file,purpose])=>{let bytes=0;try{bytes=statSync(path(file)).size;}catch{}return {id,name,purpose,bytes,installed:bytes>0,state:health[id]||'待加载'};});
  const externalInventory=externalCatalog().map(item=>({id:item.id,name:item.label,purpose:item.vision?'外部 API · 支持图片输入':'外部 API 模型',bytes:0,installed:item.installed,state:item.installed?'按需调用':(health[item.id]||'未配置密钥或已停用'),external:true}));
  const publicConfig={...config,externalProviders:externalProviders().map(publicProvider)};
  return {config:publicConfig,defaults:{...defaults,externalProviders:[]},ranges,warming,status:aiStatus(),recent:recentActivity(),presets:PRESETS,
    inventory:[...localInventory,...externalInventory]};
}
export async function manageAI(body){
  if(warming||slots.some(s=>s.busy||s.gate.pending))return [409,{error:'AI 正在处理任务，请等待完成后操作'}];
  if(body.action==='save'){
    try{
      const next=validated(body.config||{},config);
      if(JSON.stringify(next.promptOverrides)!==JSON.stringify(config.promptOverrides||{})){
        next.promptHistory=[{at:Date.now(),overrides:{...next.promptOverrides}},...(Array.isArray(config.promptHistory)?config.promptHistory:[])].slice(0,20);
      }else next.promptHistory=Array.isArray(config.promptHistory)?config.promptHistory:[];
      mkdirSync(pathModule.dirname(configFile),{recursive:true});
      writeFileSync(configFile+'.tmp',JSON.stringify(next,null,2));renameSync(configFile+'.tmp',configFile);
      config=next;slots.forEach(kill);return [200,aiManagement()];
    }catch(e){return [400,{error:e.message}];}
  }
  if(body.action==='release'){slots.forEach(kill);return [200,aiManagement()];}
  if(body.action==='warm'){warmAI(true).catch(e=>console.warn('[AI]',e.message));return [200,aiManagement()];}
  return [400,{error:'无效操作'}];
}
for(const slot of slots)slot.gate=createGate(1,{maxPending:4,waitMs:45000});
const p1Kinds=new Set(['speech','speech-turbo','voice','document','knowledge','anomaly']);
const httpKinds=new Set(['advanced']);
const failedUntil=new Map();
const externalProviders=()=>Array.isArray(config.externalProviders)?config.externalProviders:[];
export const isExternalModelId=id=>typeof id==='string'&&id.startsWith('api:');
export const isPersonalModelId=id=>typeof id==='string'&&id.startsWith('byok:');
export function externalModelInfo(id){
  if(!isExternalModelId(id))return null;
  const rest=id.slice(4),cut=rest.indexOf(':');
  if(cut<=0)return null;
  const providerId=rest.slice(0,cut),name=rest.slice(cut+1);
  const provider=externalProviders().find(item=>item.id===providerId);
  if(!provider)return null;
  const model=(provider.models||[]).find(item=>item.name===name);
  if(!model)return null;
  return {provider,model,providerId,name};
}
export function externalProviderReady(provider){
  return !!(provider&&provider.enabled!==false&&provider.baseUrl&&provider.apiKey&&Array.isArray(provider.models)&&provider.models.length);
}
const failureKey=(kind,user)=>isPersonalModelId(kind)?'u:'+(user?.id||'')+':'+kind:kind;
const isFailed=(kind,user)=>(failedUntil.get(failureKey(kind,user))||0)>=Date.now();
const markFailed=(kind,user)=>failedUntil.set(failureKey(kind,user),Date.now()+AI.failureCooldownMs);
const externalModelAvailable=id=>{const info=externalModelInfo(id);return !!info&&externalProviderReady(info.provider)&&!isFailed(id);};
const userKeysAllowed=user=>!!user&&(user.role==='admin'||config.access?.allowUserKeys!==false);
export function allowUserKeys(user=null){return !user||userKeysAllowed(user);}
const userProviderOf=user=>{if(!userKeysAllowed(user))return null;const provider=getUserProvider(user.id);return provider&&provider.enabled!==false&&provider.apiKey&&provider.models?.length?provider:null;};
export function personalCatalogOf(user){
  const provider=userProviderOf(user);
  if(!provider)return [];
  return provider.models.map(name=>({id:'byok:'+name,label:name+' · 我的 API',installed:true,personal:true,provider:presetLabel(provider.preset)}));
}
export function personalModelOf(user,id){
  if(!isPersonalModelId(id))return null;
  const provider=userProviderOf(user);
  if(!provider)return null;
  const name=id.slice(5);
  if(!provider.models.includes(name))return null;
  return {provider,name};
}
export function personalInfo(user){
  if(!user)return null;
  const allowed=userKeysAllowed(user);
  const provider=userProviderOf(user);
  const raw=getUserProvider(user.id);
  return {allowed,configured:!!raw,enabled:!!provider,defaultModel:provider?.defaultModel||'',provider:provider?presetLabel(provider.preset):'',models:provider?.models||[]};
}
export function willUsePersonal(user,requestedModel){
  if(!user)return false;
  const provider=userProviderOf(user);
  if(!provider)return false;
  if(typeof requestedModel==='string'&&requestedModel.startsWith('byok:'))return true;
  if(!requestedModel||requestedModel==='auto')return true;
  return false;
}
const externalCatalog=()=>externalProviders().flatMap(provider=>{
  const ready=externalProviderReady(provider);
  return (provider.models||[]).map(model=>{
    const id='api:'+provider.id+':'+model.name;
    return {id,label:(model.label&&model.label!==model.name?model.label:model.name)+' · '+provider.label,installed:ready&&!isFailed(id),external:true,provider:provider.label,providerId:provider.id,vision:!!model.vision};
  });
});
const customModels=()=>Array.isArray(config.customModels)?config.customModels:[];
const customModel=kind=>customModels().find(m=>m.id===kind)||null;
const selectableModel=kind=>httpKinds.has(kind)||!!customModel(kind);
const modelFileOf=kind=>kind==='advanced'?'advanced.gguf':(customModel(kind)?.file||null);
const isHttp=kind=>selectableModel(kind);
const available=(kind,user)=>{if(isExternalModelId(kind))return externalModelAvailable(kind);if(isPersonalModelId(kind))return !!personalModelOf(user,kind)&&!isFailed(kind,user);const file=modelFileOf(kind);return !!file&&existsSync(path(file))&&!isFailed(kind);};
const preferredText=()=>{
  const candidates=[config.primaryTextModel,'advanced',...customModels().map(model=>model.id)];
  return candidates.find(id=>id&&available(id))||'advanced';
};
const localPreferredText=()=>['advanced',...customModels().map(model=>model.id)].find(id=>available(id))||'advanced';
const modelKind=kind=>['assistant','coder','vision'].includes(kind)?preferredText():kind;
function modelLabelOf(model){
  const local=customModel(model);if(local)return local.label;
  if(model==='advanced')return 'Qwen3.5-9B';
  if(isExternalModelId(model)){const info=externalModelInfo(model);return info?((info.model.label||info.name)+' · '+info.provider.label):'';}
  if(isPersonalModelId(model))return '我的 API · '+model.slice(5);
  return '';
}
const speedTasks=new Set(['explain','learn']);
const specialistTasks=new Set(['complete','refactor','translate']);
const mixedCoderMinMemory={'deepseek-coder-v2':7};
export function routeDecision(kind,data={},resources={resident:gpu.kind,memoryFreeGiB:os.freemem()/2**30,gpu:gpuMemory}){
  const user=data.user||null;
  if(kind==='vision'){
    if(data.model&&isExternalModelId(data.model)){
      const info=externalModelInfo(data.model);
      if(info&&info.model.vision&&externalProviderReady(info.provider)&&!isFailed(data.model))return {model:data.model,reason:'视觉任务：外部 API 视觉模型直接识别'};
    }
    return {model:preferredText(),reason:'视觉任务：OCR 提取文字后由文本模型分析'};
  }
  if(!['assistant','coder'].includes(kind))return {model:kind,reason:'专用推理'};
  if(data.model&&data.model!=='auto'){
    const requested=data.model;
    if(isPersonalModelId(requested))return {model:requested,reason:'手动指定个人 API 模型'};
    if(isExternalModelId(requested)){if(externalModelAvailable(requested))return {model:requested,reason:'手动指定外部 API 模型'};}
    else if(selectableModel(requested)&&available(requested))return {model:requested,reason:'手动指定'};
  }
  const noExternal=!!data._noExternal;
  if(data.warm)return {model:localPreferredText(),reason:'启动预热'};
  if(user&&!noExternal){
    const provider=userProviderOf(user);
    if(provider&&provider.models.includes(provider.defaultModel))return {model:'byok:'+provider.defaultModel,reason:'使用个人 API 模型'};
  }
  const primary=noExternal?localPreferredText():preferredText();
  const fallback=modelKind(kind);
  const task=data.task||'';
  const size=String(data.material??data.prompt??'').length+(Array.isArray(data.history)?data.history.reduce((sum,item)=>sum+String(item?.content||'').length,0):0);
  const deep=!!data.reasoning||['medium','high'].includes(data.thinking??config.thinking)||data.strength==='deep'||data.json||size>1800;
  if(data.thinking==='high'&&available('advanced')&&modelAllowed(user?.role||'admin','advanced',user))
    return {model:'advanced',reason:'深度思考优先使用原生推理模型'};
  if(config.strategy==='quality'||deep)return {model:primary,reason:deep?'复杂任务或结构化输出':'质量优先'};
  if(specialistTasks.has(task)&&config.codingTasks.includes(task)){
    const resident=resources.resident;
    if(config.strategy==='balanced'&&config.codingModel&&resident===config.codingModel&&available(resident)&&contextFor(resident,data.context)===gpu.context)return {model:resident,reason:'复用已验收编程模型'};
    if(available(config.codingModel)&&(!noExternal||!isExternalModelId(config.codingModel)))return {model:config.codingModel,reason:'已验收编程专用能力'};
  }
  const speed=available(config.speedTextModel)&&(!noExternal||!isExternalModelId(config.speedTextModel))?config.speedTextModel:'';
  if(kind==='coder')return {model:primary,reason:'代码任务使用高级文本模型'};
  if(speed&&speedTasks.has(task))return {model:speed,reason:'快速解释任务'};
  if(speed)return {model:speed,reason:resources.resident===speed?'复用快速文本模型':'日常任务使用快速文本模型'};
  return {model:primary,reason:'日常任务使用高级文本模型'};
}
const routedKind=(kind,warm=false,data={})=>routeDecision(kind,{...data,warm}).model;
const busy=[429,{error:'本地模型正在处理其他请求，请稍后再试'}];
const health={};
let preferred;
async function device(){
  if(preferred!==undefined)return preferred;
  const list=await promisify(execFile)(path('engine/llama-server.exe'),['--list-devices'],
    {...options,timeout:10000}).catch(()=>null);
  preferred=(String(list?.stdout||'')+'\n'+String(list?.stderr||'')).match(/Vulkan([0-9]+): NVIDIA/i)?.[1]||'';
  return preferred;
}
const catalogOf=user=>[
  {id:'auto',label:'自动调度',installed:true},
  ...personalCatalogOf(user),
  {id:'advanced',label:'Qwen3.5-9B',installed:existsSync(path('advanced.gguf'))},
  ...customModels().map(m=>({id:m.id,label:m.label,installed:existsSync(path(m.file)),custom:!builtinTextModels.some(model=>model.id===m.id)})),
  ...externalCatalog(),
];
export const aiStatus=(role='admin',user=null)=>({...health,active:gpu.kind||null,activeContext:gpu.kind?gpu.context:null,processing:!!gpu.busy,
  queue:{generation:gpu.gate.pending,ocr:cpu.gate.pending,tools:p1.gate.pending,retrieval:rag.gate.pending},
  memoryFreeGiB:Math.round(os.freemem()/2**30*10)/10,
  gpuMemory,acceleration:gpu.acceleration||null,
  metrics:{requests:stats.requests,success:stats.success,meanMs:stats.success?Math.round(stats.ms/stats.success):0,switches:stats.switches,cacheHits:stats.cacheHits},
  models:{assistant:routedKind('assistant'),coder:routedKind('coder'),vision:routedKind('vision'),preferredText:preferredText(),codingSpecialist:available(config.codingModel)?config.codingModel:null,speedText:available(config.speedTextModel)?config.speedTextModel:null},
  catalog:role==='admin'?catalogOf(user):catalogOf(user).filter(m=>m.id==='auto'||m.personal||(config.access?.studentModels||[]).includes(m.id)),
  access:role==='admin'?{...(config.access||{}),allowTrace:true,allowDeep:true,allowSearch:true,allowWeb:true,allowUserKeys:config.access?.allowUserKeys!==false} :{allowTrace:config.access?.allowTrace===true,allowDeep:config.access?.allowDeep!==false,allowSearch:config.access?.allowSearch===true,allowWeb:config.access?.allowSearch===true&&config.access?.allowWeb===true,studentModels:[...(config.access?.studentModels||['auto','advanced'])],allowUserKeys:config.access?.allowUserKeys!==false},
  personal:personalInfo(user)});
/** 供 /api/ai-providers 测试连接与获取模型列表时解析已有服务商凭据。 */
export function adminProviderCredentials(body={}){
  const existing=externalProviders().find(item=>item.id===body.providerId);
  const preset=PRESETS.some(item=>item.id===body.preset)?body.preset:(existing?.preset||'custom');
  const baseUrl=String(body.baseUrl||'').trim()||existing?.baseUrl||presetBaseUrl(preset);
  const apiKey=typeof body.apiKey==='string'&&body.apiKey.trim()?body.apiKey.trim():(existing?providerApiKey(existing):'');
  return {preset,baseUrl,apiKey,defaultModel:existing?.models?.[0]?.name||'',admin:true};
}
const stats={requests:0,success:0,ms:0,switches:0,cacheHits:0};
// Only cache deterministic retrieval results in memory. Document access is checked by the caller.
const retrievalCache=new Map();
const CACHE_TTL=AI.retrievalCacheTtlMs,CACHE_ENTRIES=AI.retrievalCacheEntries;
function retrievalKey(kind,data){
  if(kind!=='rag'||data.warm||data.action!=='rank')return '';
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}
function cachedRetrieval(key){
  if(!key)return null;
  const entry=retrievalCache.get(key);
  if(!entry)return null;
  if(Date.now()-entry.at>CACHE_TTL){retrievalCache.delete(key);return null;}
  retrievalCache.delete(key);retrievalCache.set(key,entry);
  return structuredClone(entry.result);
}
function rememberRetrieval(key,result){
  if(!key||result[0]!==200||JSON.stringify(result).length>65536)return;
  retrievalCache.set(key,{at:Date.now(),result:structuredClone(result)});
  while(retrievalCache.size>CACHE_ENTRIES)retrievalCache.delete(retrievalCache.keys().next().value);
}
let gpuMemory=null,resourceAt=0,resourceProbe;
export async function refreshAIResources(){
  if(Date.now()-resourceAt<5000)return;
  if(!resourceProbe){
    resourceProbe=promisify(execFile)('nvidia-smi',['--query-gpu=memory.used,memory.total,utilization.gpu','--format=csv,noheader,nounits'],
      {windowsHide:true,timeout:3000}).then(({stdout})=>{
      const [used,total,utilization]=stdout.trim().split(/,\s*/).map(Number);
      if([used,total,utilization].every(Number.isFinite))gpuMemory={used,total,utilization};
    }).catch(()=>{gpuMemory=null;}).finally(()=>{resourceAt=Date.now();resourceProbe=null;});
  }
  await resourceProbe;
}

function kill(slot){
  clearTimeout(slot.idle);
  const child=slot.child;
  if(health[slot.kind]==='就绪')health[slot.kind]='已预热';
  if(slot===p1)for(const kind of p1Kinds)if(health[kind]==='就绪')health[kind]='已预热';
  if(slot===gpu){
    for(const kind of ['assistant','coder','vision'])if(health[kind]==='就绪')health[kind]='已预热';
    for(const model of customModels())if(health[model.id]==='就绪')health[model.id]='已预热';
  }
  slot.child=null;
  slot.kind=null;
  slot.acceleration=null;
  if(child?.exitCode===null&&child.signalCode===null){
    slot.stopping=once(child,'exit',{signal:AbortSignal.timeout(10000)}).catch(()=>{});
    child.kill();
  }
  return child;
}
process.once('exit',()=>slots.forEach(kill));
function enoughMemory(slot){
  if(os.freemem()<3*2**30){
    for(const other of slots)if(other!==slot&&!other.busy&&!other.gate.pending)kill(other);
    return os.freemem()>=2*2**30;
  }
  return true;
}

function connect(slot,child){
  slot.child=child;
  child.on('error',()=>{});
  child.once('exit',()=>{if(slot.child===child)kill(slot);});
}
async function start(slot,kind,context=config.context){
  if(slot.child&&slot.kind===kind&&(!isHttp(kind)||slot.context===context))return;
  const previous=kill(slot);
  if(slot===gpu&&previous)stats.switches++;
  if(slot.stopping){await slot.stopping;slot.stopping=null;}
  const minimum=(mixedCoderMinMemory[kind]||3)+Math.max(0,context-6144)/4096;
  if(isHttp(kind)&&minimum&&os.freemem()<minimum*2**30)throw Error(`该模型需要至少 ${minimum} GiB 可用内存以安全启动`);
  slot.kind=kind;slot.context=context;
  if(kind==='ocr'||kind==='p1'||kind==='rag'){
    const p=spawn(path('.venv/Scripts/python.exe'),[kind+'.py'],{...options,stdio:['pipe','pipe','inherit']});
    connect(slot,p);
    p.stdin.on('error',()=>{});
    createInterface({input:p.stdout}).on('line',line=>{
      if(line.startsWith('{'))try{p.emit('message',JSON.parse(line));}catch{}
    });
  }else if(isHttp(kind)){
    const socket=createServer();
    socket.listen(0,'127.0.0.1');
    await once(socket,'listening');
    const port=socket.address().port;
    await new Promise((resolve,reject)=>socket.close(err=>err?reject(err):resolve()));
    slot.base='http://127.0.0.1:'+port;
    slot.key=randomBytes(32).toString('hex');
    const index=await device();
    const p=spawn(path('engine/llama-server.exe'),['-m',modelFileOf(kind)||(kind+'.gguf'),
      ...(index?['--device','Vulkan'+index]:[]),
      ...(config.textKV==='q8_0'?['-fa','on','-ctk','q8_0','-ctv','q8_0']:[]),
      '--host','127.0.0.1','--port',String(port),'--offline','--no-slots','--no-webui',
      '-ngl','auto','--fit','on','--fit-target',String(config.reserve),'--cache-ram',String(config.cache),'-c',String(context),'-np','1','-t',String(config.threads)],
      {...options,env:{...process.env,LLAMA_API_KEY:slot.key},stdio:'ignore'});
    connect(slot,p);
    for(let n=0;n<240;n++){
      await sleep(250);
      if(!p.pid||slot.child!==p)break;
      const res=await fetch(slot.base+'/health',{signal:AbortSignal.timeout(1000)}).catch(()=>null);
      if(res?.ok)return;
    }
    throw Error('model startup');
  }else throw Error('unsupported inference worker');
}
/** 从 OpenAI 兼容消息/增量中提取正文与思考内容（llama-server 与 DeepSeek 等使用 reasoning_content，部分实现用 reasoning/thinking）。 */
export function reasoningOf(value){
  const raw=value?.reasoning_content??value?.reasoning??value?.thinking;
  if(typeof raw==='string')return raw;
  if(Array.isArray(raw))return raw.map(part=>typeof part==='string'?part:(part?.text||'')).join('');
  return '';
}
export function streamDelta(delta){
  const content=delta?.content;
  const text=typeof content==='string'?content:Array.isArray(content)?content.map(part=>typeof part==='string'?part:(part?.text||'')).join(''):'';
  return {content:text,reasoning:reasoningOf(delta)};
}
async function generate(slot,kind,data){
  const context=contextFor(kind,data.context);
  await start(slot,kind,context);
  const p=slot.child;
  if(isHttp(kind)){
    const fitted=fitPromptForContext(data,context,kind);
    const messages=llmMessages(fitted,kind);
    const ask=async(list,flags)=>{
      const response=await fetch(slot.base+'/v1/chat/completions',{
        method:'POST',headers:{Authorization:'Bearer '+slot.key,'Content-Type':'application/json'},
        body:JSON.stringify({messages:list,...flags}),
        signal:AbortSignal.timeout(145000)
      });
      if(!response.ok)throw Error('vision request '+response.status);
      const json=await response.json().catch(()=>null);
      const choice=json?.choices?.[0]||{};
      const message=choice.message||{};
      const content=typeof message.content==='string'?message.content:Array.isArray(message.content)?message.content.map(part=>typeof part==='string'?part:(part?.text||'')).join(''):'';
      return {content,reasoning:reasoningOf(message),finishReason:String(choice.finish_reason||'')};
    };
    const first=await ask(messages,llmFlags(fitted,kind));
    if(data.warm)return 'ready';
    let content=first.content,reasoning=first.reasoning,finishReason=first.finishReason;
    const inputTokens=fitted._fitted?.inputTokens||0;
    for(let round=0;round<2&&content.trim()&&finishReason==='length';round+=1){
      const remaining=context-inputTokens-textTokens(content)-160;
      if(remaining<128)break;
      const contData={...fitted,thinking:'off',reasoning:false,maxTokens:Math.min(2048,Math.max(128,remaining))};
      const contFlags=llmFlags(contData,kind);
      delete contFlags.reasoning_budget_tokens;contFlags.chat_template_kwargs={enable_thinking:false};
      let more;
      try{more=await ask([...messages,{role:'assistant',content},{role:'user',content:CONTINUE_PROMPT}],contFlags);}
      catch(error){if(error?.name==='AbortError')throw error;break;}
      if(!more.content.trim())break;
      content+=more.content;
      finishReason=more.finishReason;
    }
    return {content,reasoning,...(finishReason?{finishReason}:{})};
  }
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(fail,150000);
    function clean(){
      clearTimeout(timer);
      p.off('exit',fail).off('error',fail).off('message',done);
    }
    function fail(){clean();reject(Error('inference failed'));}
    function done(result){
      clean();
      if(result.error)reject(Object.assign(Error(result.status===400?result.error:'generation failed'),{status:result.status}));
      else resolve(result.answer);
    }
    p.once('exit',fail).once('error',fail).once('message',done);
    p.stdin.write(JSON.stringify(data)+'\n',e=>{if(e)fail();});
  });
}
const nativeThinkingModels=new Set(['advanced']);
/* 深度思考任务画像：按任务与问题内容给出可执行的思考检查清单，原生与非原生思考模型都能受益。 */
const THINKING_PROFILES = [
  { id: 'code', label: '代码调试', pattern: /报错|错误|异常|bug|调试|代码|程序|函数|编译|运行|下标|越界|溢出|递归|wa|re|tle|mle|ce|debug|traceback|exception|segfault/i,
    checklist: '复现步骤与最小输入 → 定位输入/边界/下标/溢出/终止条件 → 做最小修改 → 用反例与极端数据自查。' },
  { id: 'algorithm', label: '算法推导', pattern: /算法|动态规划|贪心|图论|树|搜索|排序|二分|最短路|背包|并查集|复杂度|状态转移|dp|bfs|dfs|greedy|binary search/i,
    checklist: '明确目标与数据范围 → 找不变量/状态/贪心依据 → 从朴素解到优化 → 估复杂度 → 用最小、最大与退化样例验证。' },
  { id: 'proof', label: '命题与校对', pattern: /命题|题面|样例|校对|评分|rubric|歧义|判题|输入格式|输出格式/i,
    checklist: '目标唯一 → 术语/范围/格式完整且不矛盾 → 样例逐组复算 → 表述无歧义 → 删除过程性文字并核对输出结构。' },
  { id: 'teaching', label: '教学与学情', pattern: /教案|课堂|教学|作业|学情|评分|班级|学生|教师|课程/i,
    checklist: '先明确教学目标与对象 → 对齐活动、时间与评价 → 兼顾分层与可操作性 → 检查数据依据与结论边界。' },
  { id: 'research', label: '资料研究', pattern: /检索|搜索|来源|资料|文献|对比|区别|最新|趋势|网页|视频|图片|音频|source|search|compare/i,
    checklist: '拆解问题与关键词 → 判断来源权威性与时效 → 多源印证并记录分歧 → 标注证据不足与不确定处。' },
];
const TASK_PROFILE = {
  debug: 'code', 'code-review': 'code', complete: 'code', refactor: 'code', translate: 'code', test: 'code',
  cost: 'algorithm', hint: 'algorithm', explain: 'algorithm',
  proof: 'proof', draft: 'proof', lesson: 'teaching', assignment: 'teaching', rubric: 'teaching', report: 'teaching',
  knowledge: 'research', photo: 'code', handwriting: 'code', screenshot: 'code',
};
export function thinkingProfile(data = {}) {
  const task = typeof data.task === 'string' ? data.task.split(':')[0] : '';
  const mapped = TASK_PROFILE[task] || '';
  const byTask = mapped && THINKING_PROFILES.find(item => item.id === mapped);
  const question = String(data.question ?? '').trim();
  const material = String(data.material ?? '').trim();
  // 优先使用本轮问题；其次材料；都没有时才参考提示词，避免系统规则里的“代码/算法”等词把画像固定成代码调试。
  const focus = question || material;
  const byText = focus ? THINKING_PROFILES.find(item => item.pattern.test(focus)) : null;
  const byPrompt = !focus ? THINKING_PROFILES.find(item => item.pattern.test(String(data.prompt ?? ''))) : null;
  const profile = byTask || byText || byPrompt || { id: 'general', label: '通用推理', checklist: '重述目标与约束 → 拆解条件与子问题 → 推理并检查反例/边界 → 核对结论与输出格式。' };
  return { id: profile.id, label: profile.label, checklist: profile.checklist };
}
export function thinkingPolicy(data,model){
  const level=data.thinking??config.thinking??'auto';
  const limit=Math.max(64,Math.min(data.maxTokens||config.maxTokens,config.maxTokens));
  const native=nativeThinkingModels.has(model),restricted=data.warm||data.json||data.image||(level==='auto'&&specialistTasks.has(data.task));
  if(restricted)return {level:'off',native,enabled:false,budget:0,guide:''};
  const effective=level==='auto'?(data.reasoning?'medium':'off'):level;
  const ratio=value=>Math.min(0.9,Math.max(0.05,(Number(value)||0)/100));
  const budgets={low:ratio(config.thinkingLow??25),medium:ratio(config.thinkingMedium??40),high:ratio(config.thinkingHigh??60)};
  // 为正文保留至少 30% 的输出预算（上限 1280 Token）：思考占比再高也不能把回答挤到只剩一两句话。
  const answerFloor=Math.min(1280,Math.floor(limit*0.3));
  const budget=effective==='off'?0:Math.max(0,Math.min(Math.floor(limit*budgets[effective]),limit-Math.max(128,answerFloor)));
  const profile = thinkingProfile(data);
  const guides={
    off:'直接给出答案，保持任务所需输出格式。',
    low:'先确认问题目标与关键条件，再简洁作答；保持任务所需输出格式。',
    medium:'作答前先梳理问题意图、已知条件与关键推理步骤，检查边界与反例；最终只输出符合任务格式的答案。',
    high:'作答前进行充分的分步思考：明确目标与约束 → 拆解关键子问题 → 结合检索/资料辨别来源与多角度验证（反例、边界、替代方案）→ 汇总不确定之处，再输出符合任务格式的答案。'
  };
  const guide = level !== 'auto' && !native
    ? guides[effective] + (effective !== 'off' ? '\n【' + profile.label + '思考清单】' + profile.checklist : '')
    : '';
  return {level:effective,native,enabled:native&&budget>0,budget:native?budget:null,guide,checklist:profile.checklist,profile:profile.id,profileLabel:profile.label};
}
function textTokens(value){const text=String(value||'');if(!text)return 0;const cjk=(text.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/g)||[]).length;return Math.ceil(cjk+(text.length-cjk)/4);}
const CONTINUE_PROMPT='上一条回复因长度限制被截断。请紧接着已输出内容的最后一个字继续写，不要重复已输出内容，不要重新开头，也不要解释。';
/**
 * 发送前按模型上下文窗口规划输入与输出预算：
 *   · 先为目标输出保留尽量多的 Token（最高到请求的 maxTokens，至少约窗口的 50%），不再把剩余空间压到 200 多 Token；
 *   · 历史消息只保留最近且在预算内的部分，优先保证提示词（规则+检索+问题）与正文输出；
 *   · 提示词过长时保留开头规则与结尾内容，压缩中段；思考清单与系统消息也计入预算。
 */
export function fitPromptForContext(data,context=config.context,model=''){
  const windowSize=Math.max(1024,Number(context)||config.context);
  const requestedMax=Math.max(64,Math.min(Number(data?.maxTokens)||config.maxTokens,config.maxTokens));
  const policy=thinkingPolicy(data,model);
  const hint=policy.guide||(policy.enabled?'【'+policy.profileLabel+'思考清单】'+policy.checklist:'');
  const hintTokens=hint?textTokens(hint)+2:0;
  const systemText=typeof data?.system==='string'?data.system.trim().slice(0,2000):'';
  const systemTokens=systemText?textTokens(systemText)+4:0;
  const imageTokens=data?.image?900:0;
  const margin=96;
  const desiredOut=Math.min(requestedMax,Math.max(320,Math.floor(windowSize*0.5)));
  const inputBudget=Math.max(320,windowSize-imageTokens-systemTokens-hintTokens-margin-desiredOut);
  const rawHistory=Array.isArray(data?.history)?data.history.filter(item=>item&&(item.role==='user'||item.role==='assistant')&&typeof item.content==='string'&&item.content.trim()).map(item=>({role:item.role,content:item.content.slice(0,4000)})):[];
  const historyCap=Math.floor(inputBudget*0.22);
  const history=[];
  let historyTokens=0;
  for(let i=rawHistory.length-1;i>=0;i-=1){
    const cost=textTokens(rawHistory[i].content)+6;
    if(historyTokens+cost>historyCap)break;
    history.unshift(rawHistory[i]);
    historyTokens+=cost;
  }
  const rawPrompt=String(data?.prompt||'回答好');
  let prompt=rawPrompt;
  let tokens=textTokens(prompt);
  const promptLimit=Math.max(360,inputBudget-historyTokens);
  const trimMiddle=(value,limit)=>{
    let out=value;
    let count=textTokens(out);
    for(let round=0;count>limit&&round<4;round+=1){
      const ratio=limit/count;
      const target=Math.max(360,Math.floor(out.length*ratio*0.96));
      const head=Math.max(120,Math.floor(target*0.34));
      const tail=Math.max(160,target-head-22);
      out=out.slice(0,head)+'\n…（输入过长，已省略中间部分；请围绕保留内容作答）…\n'+out.slice(-tail);
      count=textTokens(out);
    }
    return {text:out,tokens:count};
  };
  const trimHead=(value,limit)=>{
    const note='\n…（其余检索材料已省略，请基于已有来源作答）…';
    let out=value;
    let count=textTokens(out);
    for(let round=0;count>limit&&round<6;round+=1){
      const ratio=Math.max(0.05,limit/count);
      const target=Math.max(80,Math.floor(out.length*ratio*0.9));
      out=out.slice(0,target)+note;
      count=textTokens(out);
    }
    return out;
  };
  if(tokens>promptLimit){
    // 优先只压缩末尾的检索材料：完整保留角色/规则/任务/问题，避免截断系统提示词中段。
    const markers=['\n\n以下资料来自本地知识库与联网检索','\n未检索到相关资料'].map(m=>rawPrompt.lastIndexOf(m)).filter(i=>i>0).sort((a,b)=>a-b);
    if(markers.length){
      const prefix=rawPrompt.slice(0,markers[0]);
      const contextBlock=rawPrompt.slice(markers[0]);
      const prefixTokens=textTokens(prefix);
      const room=promptLimit-prefixTokens;
      if(room>=160){
        prompt=prefix+trimHead(contextBlock,room);
        tokens=textTokens(prompt);
      }else{
        prompt=prefix;
        tokens=prefixTokens;
      }
    }
    if(tokens>promptLimit){
      const fittedPrompt=trimMiddle(prompt,promptLimit);
      prompt=fittedPrompt.text;
      tokens=fittedPrompt.tokens;
    }
  }
  const inputTokens=imageTokens+systemTokens+hintTokens+historyTokens+tokens;
  const available=Math.max(64,windowSize-inputTokens-margin);
  const maxTokens=Math.max(64,Math.min(requestedMax,available));
  return {...data,history,prompt,maxTokens,_fitted:{promptTokens:tokens,context:windowSize,trimmed:prompt!==rawPrompt,maxTokens,inputTokens,history:history.length}};
}
function llmMessages(data,model){
  const messages=[];
  if(typeof data.system==='string'&&data.system.trim())messages.push({role:'system',content:data.system.trim().slice(0,2000)});
  for(const item of Array.isArray(data.history)?data.history:[]){
    if(!item||(item.role!=='user'&&item.role!=='assistant')||typeof item.content!=='string'||!item.content.trim())continue;
    messages.push({role:item.role,content:item.content.slice(0,4000)});
  }
  const policy=thinkingPolicy(data,model);
  const thinkingHint = policy.guide || (policy.enabled ? '【' + policy.profileLabel + '思考清单】' + policy.checklist : '');
  const content=[{type:'text',text:(data.prompt||'回答好')+(thinkingHint?'\n\n'+thinkingHint:'')}];
  if(data.image)content.push({type:'image_url',image_url:{url:'data:image/jpeg;base64,'+data.image}});
  messages.push({role:'user',content});
  return messages;
}
function llmFlags(data,model){
  const policy=thinkingPolicy(data,model);
  return {
    temperature:Number.isFinite(data.temperature)?Math.max(0,Math.min(1,data.temperature)):(specialistTasks.has(data.task)?0:data.json?0.1:config.temperature),
    max_tokens:data.warm?8:Math.max(64,Math.min(data.maxTokens||config.maxTokens,config.maxTokens)),
    cache_prompt:true,chat_template_kwargs:{enable_thinking:policy.enabled},
    ...(policy.native?{reasoning_budget_tokens:policy.budget}:{}),
    ...(data.json?{response_format:{type:'json_object'}}:{}),
  };
}
function externalTarget(kind,data){
  if(data._noExternal||!['assistant','coder'].includes(kind))return null;
  const decision=routeDecision(kind,data);
  return isExternalModelId(decision.model)||isPersonalModelId(decision.model)?decision:null;
}
function externalTargetFor(model,user){
  if(isPersonalModelId(model)){
    const personal=personalModelOf(user,model);
    if(!personal)return {error:'个人 API 配置不可用或未启用',status:403,model};
    if(isFailed(model,user))return {error:'个人 API 最近调用失败，请检查 API Key、模型或网络后重试',status:502,model};
    return {baseUrl:personal.provider.baseUrl,apiKey:personal.provider.apiKey,model:personal.name,requested:model,admin:user?.role==='admin',personal:true};
  }
  const info=externalModelInfo(model);
  if(!info||!externalProviderReady(info.provider))return {error:'外部 API 模型未配置或已停用',status:503,model};
  if(isFailed(model))return {error:'外部 API 最近调用失败，已暂时停用',status:503,model};
  return {baseUrl:info.provider.baseUrl,apiKey:providerApiKey(info.provider),model:info.name,requested:model,admin:true,personal:false};
}
async function inferExternal(kind,data,decision){
  const model=decision.model;
  const target=externalTargetFor(model,data.user);
  if(target.error)return [target.status,{error:target.error,model,routeReason:decision.reason}];
  try{
    const flags=llmFlags(data,model);
    const messages=llmMessages(data,model);
    let result=await externalChat({
      baseUrl:target.baseUrl,apiKey:target.apiKey,model:target.model,
      messages,
      temperature:flags.temperature,maxTokens:flags.max_tokens,json:!!data.json,admin:target.admin,
    });
    let answer=result.answer,finishReason=result.finishReason||'';
    for(let round=0;round<2&&answer.trim()&&finishReason==='length';round+=1){
      let more;
      try{
        more=await externalChat({
          baseUrl:target.baseUrl,apiKey:target.apiKey,model:target.model,
          messages:[...messages,{role:'assistant',content:answer},{role:'user',content:CONTINUE_PROMPT}],
          temperature:flags.temperature,maxTokens:Math.min(2048,flags.max_tokens),json:false,admin:target.admin,
        });
      }catch(error){if(error?.name==='AbortError')throw error;break;}
      if(!more.answer?.trim())break;
      answer+=more.answer;
      finishReason=more.finishReason||'';
    }
    health[model]='就绪';
    return [200,{answer,model,routeReason:decision.reason,...(result.reasoning?{reasoning:result.reasoning}:{})}];
  }catch(error){
    console.warn('[AI] 外部 API 调用失败',model,error.message);
    markFailed(model,data.user);
    health[model]='调用失败';
    if(target.personal)return [502,{error:'个人 API 调用失败：'+error.message,model,routeReason:decision.reason}];
    const fallback=localPreferredText();
    const [status,result]=await infer(kind,{...data,model:fallback,_noExternal:true});
    if(status===200)return [200,{...result,routeReason:'外部 API 调用失败，已回退本地模型'}];
    return [status,{...result,routeReason:'外部 API 与本地模型均不可用'}];
  }
}
async function streamExternal(kind,data,decision,onDelta,signal,hooks={}){
  const model=decision.model;
  const target=externalTargetFor(model,data.user);
  if(target.error)return [target.status,{error:target.error,model,routeReason:decision.reason}];
  let emitted=false;
  const delta=text=>{emitted=true;onDelta?.(text);};
  try{
    const flags=llmFlags(data,model);
    const messages=llmMessages(data,model);
    const result=await externalChatStream({
      baseUrl:target.baseUrl,apiKey:target.apiKey,model:target.model,
      messages,
      temperature:flags.temperature,maxTokens:flags.max_tokens,json:!!data.json,admin:target.admin,
      signal,onDelta:delta,onReasoning:hooks.onReasoning,
    });
    let answer=result.answer,finishReason=result.finishReason||'';
    for(let round=0;round<2&&answer.trim()&&finishReason==='length';round+=1){
      let more;
      try{
        more=await externalChatStream({
          baseUrl:target.baseUrl,apiKey:target.apiKey,model:target.model,
          messages:[...messages,{role:'assistant',content:answer},{role:'user',content:CONTINUE_PROMPT}],
          temperature:flags.temperature,maxTokens:Math.min(2048,flags.max_tokens),json:false,admin:target.admin,
          signal,onDelta:delta,
        });
      }catch(error){if(signal?.aborted||error?.name==='AbortError')throw error;break;}
      if(!more.answer?.trim())break;
      answer+=more.answer;
      finishReason=more.finishReason||'';
    }
    health[model]='就绪';
    return [200,{answer,model,routeReason:decision.reason,...(result.reasoning?{reasoning:result.reasoning}:{})}];
  }catch(error){
    if(signal?.aborted||error?.name==='AbortError'){
      const stop=Error('stopped');stop.name='AbortError';throw stop;
    }
    console.warn('[AI] 外部 API 流式调用失败',model,error.message);
    markFailed(model,data.user);
    health[model]='调用失败';
    if(target.personal)return [502,{error:'个人 API 调用失败：'+error.message,model,routeReason:decision.reason}];
    if(emitted)return [503,{error:'外部 API 流式输出中断：'+error.message,model,routeReason:decision.reason}];
    const fallback=localPreferredText();
    const [status,result]=await inferStream(kind,{...data,model:fallback,_noExternal:true},onDelta,signal,hooks);
    if(status===200)return [200,{...result,routeReason:'外部 API 调用失败，已回退本地模型'}];
    return [status,{...result,routeReason:'外部 API 与本地模型均不可用'}];
  }
}
/**
 * 流式生成（文本类 http 模型）：逐段回调 onDelta；hooks.onReasoning 接收思考过程增量；
 * signal 中止时抛 AbortError（已生成片段由回调累积）。返回 [200,{answer,model,reasoning?}]。
 */
export async function inferStream(kind,data,onDelta,signal,hooks={}){
  const began=Date.now();
  stats.requests++;
  let activeModel='',reason='',status=503;
  try{
    const ext=externalTarget(kind,data);
    if(ext){
      const result=await streamExternal(kind,data,ext,onDelta,signal,hooks);
      status=result[0];
      if(status===200){stats.success++;stats.ms+=Date.now()-began;}
      activeModel=result[1]?.model||ext.model;reason=result[1]?.routeReason||ext.reason;
      return result;
    }
    const result=await gpu.gate.run(async()=>{
      gpu.busy=true;health[kind]='处理中';clearTimeout(gpu.idle);
      try{
        if(!enoughMemory(gpu)){health[kind]='等待资源';reason='资源不足';return [503,{error:'系统可用内存不足，请稍后再试'}];}
        const decision=routeDecision(kind,data);
        const requested=decision.model;
        activeModel=requested;reason=decision.reason;
        const streamContext=contextFor(requested,data.context);
        await start(gpu,requested,streamContext);
        const fitted=fitPromptForContext(data,streamContext,requested);
        const baseMessages=llmMessages(fitted,requested);
        let allowReasoning=true;
        const streamOnce=async(messages,flags)=>{
          const response=await fetch(gpu.base+'/v1/chat/completions',{
            method:'POST',headers:{Authorization:'Bearer '+gpu.key,'Content-Type':'application/json'},
            body:JSON.stringify({messages,...flags,stream:true}),
            signal,
          });
          if(!response.ok)throw Error('stream request '+response.status);
          signal?.throwIfAborted();
          const reader=response.body.getReader();
          const decoder=new TextDecoder();
          let buffer='',answer='',reasoning='',finished=false,finishReason='';
          for(;;){
            const {value,done}=await reader.read();
            if(done)break;
            buffer+=decoder.decode(value,{stream:true});
            let idx;
            while((idx=buffer.indexOf('\n'))>=0){
              const line=buffer.slice(0,idx).trim();
              buffer=buffer.slice(idx+1);
              if(!line.startsWith('data:'))continue;
              const payload=line.slice(5).trim();
              if(payload==='[DONE]'){finished=true;continue;}
              try{
                const json=JSON.parse(payload);
                const choice=json.choices?.[0];
                const delta=streamDelta(choice?.delta);
                if(delta.reasoning){reasoning+=delta.reasoning;if(allowReasoning)hooks.onReasoning?.(delta.reasoning);}
                if(delta.content){answer+=delta.content;onDelta?.(delta.content);}
                if(choice?.finish_reason)finishReason=String(choice.finish_reason);
              }catch{/* 非 JSON 行忽略 */}
            }
          }
          return {answer,reasoning,finished,finishReason};
        };
        const first=await streamOnce(baseMessages,llmFlags(fitted,requested));
        if(!first.finished)throw Error('推理流未完整结束或内容为空');
        let answer=first.answer,reasoning=first.reasoning,finishReason=first.finishReason;
        const inputTokens=fitted._fitted?.inputTokens||0;
        // 极端情况下思考耗尽全部 Token、答案为空：关闭思考直接重答一次。
        if(!answer.trim()&&finishReason==='length'){
          allowReasoning=false;
          const retryData={...fitted,thinking:'off',reasoning:false,maxTokens:Math.max(256,Math.min(fitted.maxTokens,1024))};
          const retryFlags=llmFlags(retryData,requested);
          delete retryFlags.reasoning_budget_tokens;retryFlags.chat_template_kwargs={enable_thinking:false};
          const retry=await streamOnce([...baseMessages,{role:'user',content:'请直接输出最终答案，不要展示思考过程。'}],retryFlags);
          if(retry.answer.trim()){answer=retry.answer;finishReason=retry.finishReason;}
        }
        // 输出因 max_tokens 被截断（finish_reason=length）时自动续写，最多两轮，关闭思考避免再次挤占正文预算。
        for(let round=0;round<2&&answer.trim()&&finishReason==='length';round+=1){
          const remaining=streamContext-inputTokens-textTokens(answer)-160;
          if(remaining<160)break;
          allowReasoning=false;
          const contData={...fitted,thinking:'off',reasoning:false,maxTokens:Math.min(2048,Math.max(160,remaining))};
          const contFlags=llmFlags(contData,requested);
          delete contFlags.reasoning_budget_tokens;contFlags.chat_template_kwargs={enable_thinking:false};
          let more;
          try{more=await streamOnce([...baseMessages,{role:'assistant',content:answer},{role:'user',content:CONTINUE_PROMPT}],contFlags);}
          catch(error){if(signal?.aborted||error?.name==='AbortError')throw error;break;}
          if(!more.answer.trim())break;
          answer+=more.answer;
          finishReason=more.finishReason;
        }
        if(!answer.trim())throw Error('推理流未完整结束或内容为空');
        health[kind]='就绪';
        stats.success++;stats.ms+=Date.now()-began;
        return [200,{answer,model:activeModel,context:gpu.context,thinking:thinkingPolicy(fitted,activeModel),...(reasoning?{reasoning}:{})}];
      }catch(error){
        const aborted=signal?.aborted||error?.name==='AbortError';
        if(aborted){
          health[kind]='就绪';
          const stop=Error('stopped');
          stop.name='AbortError';
          throw stop;
        }
        console.warn('[AI] stream',kind,error.message);
        health[kind]='加载或推理失败';
        if(activeModel)failedUntil.set(activeModel,Date.now()+AI.failureCooldownMs);
        kill(gpu);
        return [503,{error:'本地模型暂不可用，请检查模型文件或缩短输入'}];
      }finally{
        gpu.busy=false;
        gpu.idle=setTimeout(()=>{if(!gpu.busy&&!gpu.gate.pending)kill(gpu);},1000*config.gpuIdle);
        gpu.idle.unref();
      }
    }, {signal, priority: 2});
    status=result[0];return result;
  }catch(error){
    status=signal?.aborted||error.name==='AbortError'?499:error.status===429||error.code==='JUDGE_QUEUE_TIMEOUT'?429:503;
    throw error;
  }finally{logActivity(kind,data,began,status,activeModel,reason);}
}
async function inferVision(data){
  if(data.warm){
    const [ocrStatus]=await infer('ocr',{warm:true});
    const [textStatus]=await infer('coder',{warm:true,prompt:'只回答好'});
    if(ocrStatus===200&&textStatus===200){health.vision='就绪';return [200,{answer:'ready',model:localPreferredText(),routeReason:'OCR + 文本模型'}];}
    health.vision='预热失败';return [textStatus===200?ocrStatus:textStatus,{error:'视觉链路预热失败'}];
  }
  // 管理员显式选择了支持图片输入的外部 API 模型时，直接把图片交给外部模型
  if(data.model&&isExternalModelId(data.model)){
    const info=externalModelInfo(data.model);
    if(info&&info.model.vision&&externalProviderReady(info.provider)&&!isFailed(data.model)){
      try{
        const prompt=String(data.prompt||'').trim()||'请识别并分析图片中的内容。';
        const flags=llmFlags({...data,prompt},data.model);
        const result=await externalChat({
          baseUrl:info.provider.baseUrl,apiKey:providerApiKey(info.provider),model:info.name,
          messages:llmMessages({...data,prompt},data.model),
          temperature:flags.temperature,maxTokens:Math.max(64,Math.min(flags.max_tokens,2200)),admin:true,
        });
        health[data.model]='就绪';
        return [200,{answer:result.answer,model:data.model,routeReason:'外部 API 视觉模型直接识别'}];
      }catch(error){
        console.warn('[AI] 外部视觉模型调用失败，回退 OCR + 文本',error.message);
        markFailed(data.model);
      }
    }
  }
  const [ocrStatus,ocrResult]=await infer('ocr',{image:data.image,task:data.task});
  if(ocrStatus!==200)return [ocrStatus,ocrResult];
  const text=String(ocrResult?.answer||'').trim();
  if(!text)return [422,{error:'图片中未识别到文字，请裁剪或换一张更清晰的图片',model:'ocr',routeReason:'OCR 未识别到文字'}];
  const prompt=[String(data.prompt||''),'说明：图片已先通过本地 OCR 识别为文字，请基于以下识别文本完成上述任务；看不清或可能识别有误的内容用 [待核对] 标注，不要编造。','识别文本：\n'+text].join('\n\n').slice(0,4000);
  const [status,result]=await infer('coder',{prompt,task:data.task||'photo',material:text.slice(0,3500),maxTokens:Math.min(2200,data.maxTokens||1800),...(Number.isFinite(data.temperature)?{temperature:data.temperature}:{}),...(data.model?{model:data.model}:{}),...(data.user?{user:data.user}:{})});
  if(status!==200)return [status,result];
  health.vision='就绪';
  return [200,{answer:result.answer,model:result.model,routeReason:'OCR + 文本模型（视觉任务）'}];
}

export async function infer(kind,data){
  if(kind==='vision')return inferVision(data);
  const slot=kind==='rag'?rag:p1Kinds.has(kind)?p1:kind==='ocr'?cpu:gpu;
  const began=Date.now();
  if(!data.warm)stats.requests++;
  try{
    const ext=externalTarget(kind,data);
    if(ext){
      const result=await inferExternal(kind,data,ext);
      if(!data.warm&&result[0]===200){stats.success++;stats.ms+=Date.now()-began;}
      logActivity(kind,data,began,result[0],result[1]?.model||ext.model,result[1]?.routeReason||ext.reason);
      return result;
    }
    const key=retrievalKey(kind,data);
    const cached=cachedRetrieval(key);
    if(cached)stats.cacheHits++;
    const result=cached||await slot.gate.run(()=>inferWithinSlot(slot,kind,data),{priority:data.warm?0:1});
    if(!cached)rememberRetrieval(key,result);
    if(!data.warm&&result[0]===200){stats.success++;stats.ms+=Date.now()-began;}
    logActivity(kind,data,began,result[0],result[1]?.model||'',cached?'命中检索缓存':result[1]?.routeReason||'');
    return result;
  }catch(e){const queued=e.status===429||e.code==='JUDGE_QUEUE_TIMEOUT';logActivity(kind,data,began,queued?429:503,'',queued?'推理队列繁忙':'');if(queued)return busy;throw e;}
}
async function inferWithinSlot(slot,kind,data){
  slot.busy=true;
  health[kind]=data.warm?'预热中':'处理中';
  clearTimeout(slot.idle);
  let activeModel='',reason='';
  try{
    if(!enoughMemory(slot)){health[kind]='等待资源';return [503,{error:'系统可用内存不足，请稍后再试',routeReason:'资源不足'}];}
    // A resident 9B model can answer a simple text request at equal or higher quality,
    // avoiding a costly unload/reload. Images always use the vision-capable 4B model.
    const decision=routeDecision(kind,data);
    const actual=kind==='rag'?'rag':p1Kinds.has(kind)?'p1':kind==='ocr'?'ocr':decision.model;
    activeModel=actual;reason=decision.reason;
    let generated;
    try{
      generated=await generate(slot,actual,{...data,kind});
    }catch(error){
      if(!selectableModel(actual))throw error;
      health[actual]='推理失败';
      failedUntil.set(actual,Date.now()+AI.failureCooldownMs);
      const fallback=localPreferredText();
      if(actual===kind||fallback===actual)throw error;
      console.warn('[AI] 模型调用失败，尝试可用的替代模型',actual,error.message);
      activeModel=fallback;reason='备用模型';
      if(!available(fallback))throw error;
      generated=await generate(slot,fallback,{...data,kind});
    }
    const answer=typeof generated==='string'?generated:Array.isArray(generated)?generated:String(generated?.content??'');
    const reasoning=typeof generated==='string'||Array.isArray(generated)?'':String(generated?.reasoning??'');
    if(activeModel===actual&&actual!==kind&&!p1Kinds.has(kind))health[actual]='就绪';
    health[kind]='就绪';
    if(!answer&&!kind.startsWith('speech'))return [422,{error:'未识别到有效内容，请裁剪图片或精简材料',model:p1Kinds.has(kind)?kind:activeModel,routeReason:reason}];
    return [200,{answer,model:p1Kinds.has(kind)?kind:activeModel,...(isHttp(activeModel)?{context:slot.context,thinking:thinkingPolicy(data,activeModel)}:{}),...(reasoning?{reasoning}:{}),routeReason:activeModel===actual?decision.reason:'备用模型'}];
  }catch(e){
    if(e.status===400){health[kind]='就绪';return [400,{error:e.message,model:p1Kinds.has(kind)?kind:activeModel,routeReason:reason}];}
    console.warn('[AI]',kind,e.message);
    kill(slot);
    health[kind]='加载或推理失败';
    return [503,{error:'本地模型暂不可用，请检查模型文件或缩短输入',model:p1Kinds.has(kind)?kind:activeModel,routeReason:reason}];
  }finally{
    slot.busy=false;
    slot.idle=setTimeout(()=>{if(!slot.busy&&!slot.gate.pending)kill(slot);},1000*(slot===gpu?config.gpuIdle:slot===rag?config.ragIdle:config.cpuIdle));
    slot.idle.unref();
  }
}
export async function warmAI(force=false){
  if(warming||!config.warm&&!force)return;
  warming=true;
  try{await warmModels(force);}finally{warming=false;}
}
async function warmModels(all=false){
  const {searchQuestions}=await import('./question-ai.js');
  const searchWarm=searchQuestions([],['算法']).then(()=>{health.search='已预热';console.log('[AI] 语义检索预热完成');}).catch(e=>{health.search='预热失败';console.warn(e.message);});
  const similarityWarm=import('./similarity.js').then(m=>m.warmSimilarity()).then(()=>{health.similarity='已预热';console.log('[AI] 代码查重预热完成');}).catch(e=>{health.similarity='预热失败';console.warn(e.message);});
  const warmCpu=(async()=>{
    for(const kind of ['ocr','rag','speech-turbo','voice','document','knowledge','anomaly']){
      if(kind==='speech-turbo'&&!existsSync(path('whisper-turbo/model.bin'))){health[kind]='未部署';continue;}
      const sequence=Array.from({length:24},(_,i)=>[i%2,i%2]);
      const [status]=await infer(kind,{warm:true,topics:2,sequences:Array.from({length:5},()=>sequence),own:sequence,rows:Array.from({length:8},(_,i)=>[i,i%3])});
      console.log('[AI]',kind,status===200?'预热完成':'预热失败');
    }
  })();
  const codingCandidates=new Set(['deepseek-coder-v2']);
  {
    for(const model of customModels()){
      if(!all&&model.id!==config.speedTextModel&&model.id!==config.codingModel&&!codingCandidates.has(model.id))continue;
      if(model.id===preferredText()||!available(model.id))continue;
      const [status]=await infer(model.id,{warm:true,prompt:'只回答好'});
      console.log('[AI]',model.label,status===200?'预热完成':'预热失败');
    }
  }
  const warmOrder=config.strategy==='quality'?['assistant','vision','coder']:['coder','assistant','vision'];
  const warmModel=localPreferredText();
  for(const kind of warmOrder){
    const file=modelFileOf(warmModel);
    if(!file||!existsSync(path(file))){health[kind]='未部署';continue;}
    const [status,detail]=await infer(kind,{warm:true,prompt:'只回答好',model:warmModel,
      ...(kind==='vision'?{image:readFileSync(path('warm-vision.jpg')).toString('base64')}:{})});
    console.log('[AI]',kind,status===200?`预热完成 · ${detail.model}`:status===429?'使用中，跳过预热':'预热失败');
  }
  await Promise.all([warmCpu,searchWarm,similarityWarm]);
}


