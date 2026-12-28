const KEY='code-judge:pwa-network';
const ENDPOINT='/api/pwa-network';
export function validIdentity(info){
  if(!info||!(/^[a-f0-9]{24}$/.test(info.id||''))||typeof info.stableUrl!=='string'||!['lan','local'].includes(info.mode))return false;
  try{const url=new URL(info.stableUrl);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&url.hostname===info.hostname&&Number(url.port||(url.protocol==='https:'?443:80))===info.port;}catch{return false;}
}
export function candidateUrl(value,base=location.href){
  try{const parsed=new URL(value.includes('://')?value:'https://'+value,base);if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||!parsed.hostname)return null;if(location.protocol==='https:'&&parsed.protocol!=='https:')return null;return parsed.origin+'/';}catch{return null;}
}
export async function savedNetwork(){
  try{const saved=JSON.parse(localStorage.getItem(KEY)||'null');if(validIdentity(saved))return saved;}catch{}
  try{const cached=await caches.match(ENDPOINT);const info=await cached?.json();if(validIdentity(info))return info;}catch{}
  return null;
}
function remember(info){try{localStorage.setItem(KEY,JSON.stringify(info));}catch{}}
export async function probeNetwork(url,expectedId=null){
  const candidate=candidateUrl(url);if(!candidate)return null;
  try{
    const response=await fetch(new URL(ENDPOINT,candidate),{credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(2500)});
    if(!response.ok)return null;const info=await response.json();if(!validIdentity(info)||expectedId&&info.id!==expectedId)return null;
    if(new URL(candidate).origin===location.origin)remember(info);
    return {url:candidate,info};
  }catch{return null;}
}
export async function currentNetwork(){const saved=await savedNetwork();const live=await probeNetwork(location.origin,saved?.id);return live?.info||saved;}
export function stableInstall(info){
  if(!validIdentity(info))return ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  if(info.mode==='local')return true;
  return new URL(info.stableUrl).origin===location.origin;
}
export async function findServer(info){
  if(!validIdentity(info))return null;
  // Automatic recovery uses the fixed origin only; alternate addresses require user action.
  return probeNetwork(info.stableUrl,info.id);
}
