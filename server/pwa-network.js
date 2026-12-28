import {createSocket} from 'node:dgram';
import {randomBytes} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {isIP,createServer,createConnection} from 'node:net';
import {Resolver} from 'node:dns';

const GROUP='224.0.0.251',PORT=5353,TTL=15;
const asciiName=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export async function networkIdentity(directory){
  const file=path.join(directory,'pwa-network-id.json');let id;
  try{id=JSON.parse(await readFile(file,'utf8')).id;}catch{/* First start. */}
  if(!/^[a-f0-9]{24}$/.test(id||'')){
    id=randomBytes(12).toString('hex');await mkdir(directory,{recursive:true});
    try{await writeFile(file,JSON.stringify({id},null,2),{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;id=JSON.parse(await readFile(file,'utf8')).id;if(!/^[a-f0-9]{24}$/.test(id))throw Error('PWA 网络身份文件无效');}
  }
  const alias=`code-judge-${id.slice(0,12)}.local`;
  const hostname=String(process.env.PWA_HOSTNAME||(process.env.PYEXAM_LOCAL_DNS==='1'?'code-judge.com':alias)).toLowerCase().replace(/\.$/,'');
  if(!asciiName.test(hostname)||isIP(hostname))throw Error('PWA_HOSTNAME 必须为有效的固定 DNS 主机名');
  return {id,hostname,alias};
}
function encodeName(name){const pieces=name.split('.').map(part=>Buffer.concat([Buffer.from([Buffer.byteLength(part)]),Buffer.from(part)]));return Buffer.concat([...pieces,Buffer.from([0])]);}
function readName(packet,start){
  const parts=[];let offset=start,end=null;const visited=new Set();
  while(offset<packet.length){
    if(visited.has(offset))throw Error('循环 DNS 指针');visited.add(offset);
    const len=packet[offset++];if(!len)return {name:parts.join('.').toLowerCase(),end:end??offset};
    if((len&0xc0)===0xc0){if(offset>=packet.length)throw Error('DNS 指针不完整');const next=((len&63)<<8)|packet[offset++];end??=offset;offset=next;continue;}
    if(len>63||offset+len>packet.length)throw Error('DNS 名称无效');parts.push(packet.toString('ascii',offset,offset+len));offset+=len;
  }throw Error('DNS 名称未结束');
}
export function readQueries(packet,hostname){
  if(packet.length<12||packet.readUInt16BE(2)&0x8000)return [];
  const count=packet.readUInt16BE(4);if(count>64)return [];
  const matches=[];let offset=12;
  try{for(let i=0;i<count;i++){
    const name=readName(packet,offset);offset=name.end;if(offset+4>packet.length)return [];
    const type=packet.readUInt16BE(offset),klass=packet.readUInt16BE(offset+2);offset+=4;
    if(name.name===hostname&&(type===1||type===255)&&((klass&0x7fff)===1||(klass&0x7fff)===255))matches.push({type,klass});
  }}catch{return [];}
  return matches;
}
export function makeAddressResponse(hostname,addresses,{id=0,questions=[],legacy=false,ttl=TTL}={}){
  const name=encodeName(hostname),header=Buffer.alloc(12);header.writeUInt16BE(id,0);header.writeUInt16BE(0x8400,2);header.writeUInt16BE(legacy?questions.length:0,4);header.writeUInt16BE(addresses.length,6);
  const queryRecords=legacy?questions.map(q=>{const fields=Buffer.alloc(4);fields.writeUInt16BE(q.type);fields.writeUInt16BE(q.klass&0x7fff,2);return Buffer.concat([name,fields]);}):[];
  const records=addresses.map(address=>{const data=Buffer.alloc(14);data.writeUInt16BE(1,0);data.writeUInt16BE(legacy?1:0x8001,2);data.writeUInt32BE(legacy?Math.min(ttl,10):ttl,4);data.writeUInt16BE(4,8);Buffer.from(address.split('.').map(Number)).copy(data,10);return Buffer.concat([name,data]);});
  return Buffer.concat([header,...queryRecords,...records]);
}
const ipNum=ip=>ip.split('.').reduce((n,part)=>(n<<8)|Number(part),0)>>>0;
export function matchingAddresses(interfaces,remote){
  const own=interfaces.filter(row=>row.netmask&&((ipNum(row.address)&ipNum(row.netmask))===(ipNum(remote)&ipNum(row.netmask))));
  return own.length?own:interfaces;
}
/** Local-link discovery; the fixed hostname never contains the current address. */
export function startDiscovery(hostname,getInterfaces,{onChange=()=>{},enabled=true}={}){
  if(!enabled||!hostname.endsWith('.local'))return {ready:Promise.resolve(false),close(){},get available(){return false;}};
  let socket,available=false,closed=false,timer,interfaces=[],joined=new Set(),last='';
  const ready=new Promise(resolve=>{
    socket=createSocket({type:'udp4',reuseAddr:true});
    socket.on('error',error=>{console.warn('[PWA] 局域网名称广播暂不可用：'+error.message);available=false;clearInterval(timer);try{socket.close();}catch{}resolve(false);});
    function send(addresses,destination=GROUP,port=PORT,options={},iface=null){
      if(!addresses.length||closed)return;
      try{if(iface)socket.setMulticastInterface(iface);socket.send(makeAddressResponse(hostname,addresses,options),port,destination,()=>{});}catch{/* Interface may have disappeared. */}
    }
    function refresh(){
      const next=getInterfaces().filter(row=>isIP(row.address)===4);const signature=next.map(row=>row.address+'/'+row.netmask).sort().join(',');
      if(signature===last&&joined.size===next.length)return;
      const prior=interfaces;interfaces=next;const nextSet=new Set(next.map(row=>row.address));
      for(const address of joined)if(!nextSet.has(address)){try{socket.dropMembership(GROUP,address);}catch{}joined.delete(address);}
      for(const address of nextSet)if(!joined.has(address)){try{socket.addMembership(GROUP,address);joined.add(address);}catch{/* Retry on next refresh. */}}
      available=joined.size>0;
      if(signature!==last){last=signature;onChange(interfaces);for(const row of next)if(joined.has(row.address))send([row.address],GROUP,PORT,{},row.address);}
      else if(prior.length!==next.length)onChange(interfaces);
    }
    socket.on('message',(packet,remote)=>{
      if(!available)return;const questions=readQueries(packet,hostname);if(!questions.length)return;
      const local=matchingAddresses(interfaces,remote.address);if(!local.length)return;
      const legacy=remote.port!==PORT,unicast=legacy||questions.some(q=>q.klass&0x8000);
      if(unicast)send(local.map(row=>row.address),remote.address,remote.port,{id:legacy?packet.readUInt16BE(0):0,questions,legacy});
      else for(const row of local)if(joined.has(row.address))send([row.address],GROUP,PORT,{},row.address);
    });
    socket.bind(PORT,'0.0.0.0',()=>{try{socket.setMulticastTTL(255);socket.setTTL(255);socket.setMulticastLoopback(true);}catch{}refresh();timer=setInterval(refresh,3000);timer.unref();socket.unref();resolve(available);});
  });
  return {ready,get available(){return available;},close(){closed=true;clearInterval(timer);try{socket.close();}catch{}}};
}

/** A small local DNS resolver. The domain is authoritative; all other questions use the existing DNS upstream. */
export function startLocalDns(hostname,getInterfaces,{port=53,upstreams}={}){
  const udpSockets=new Map(),udpReady=new Set(),tcp=createServer(),pending=new Set();let tcpReady=false,closed=false,timer,upstreamServers=[],upstreamCheckedAt=0;
  const available=()=>tcpReady&&udpReady.size>0;
  function eligible(remote){const ip=remote?.replace(/^::ffff:/,'');return ip==='127.0.0.1'||isIP(ip)===4&&getInterfaces().some(row=>row.netmask&&((ipNum(row.address)&ipNum(row.netmask))===(ipNum(ip)&ipNum(row.netmask))));}
  function localResponse(packet,remote){
    if(packet.length<12||packet.readUInt16BE(4)!==1||packet.readUInt16BE(2)&0x8000)return null;
    let question;try{question=readName(packet,12);}catch{return null;}
    if(question.name!==hostname)return null;if(question.end+4>packet.length)return null;
    const type=packet.readUInt16BE(question.end),klass=packet.readUInt16BE(question.end+2);
    const records=type===1||type===255?matchingAddresses(getInterfaces(),remote.replace(/^::ffff:/,'')).map(x=>x.address):[];
    if(!records.length&&(type===1||type===255)&&remote==='127.0.0.1')records.push('127.0.0.1');
    const response=makeAddressResponse(hostname,records,{id:packet.readUInt16BE(0),questions:[{type,klass}],legacy:true,ttl:10});response.writeUInt16BE(0x8400|(packet.readUInt16BE(2)&0x0100)|0x0080,2);return response;
  }
  function failure(packet){const response=Buffer.from(packet.subarray(0,12));response.writeUInt16BE(0x8182,2);for(const offset of [4,6,8,10])response.writeUInt16BE(0,offset);return response;}
  function upstream(){
    const own=new Set(['127.0.0.1','0.0.0.0',...getInterfaces().map(x=>x.address)]);
    if(upstreams===undefined&&Date.now()-upstreamCheckedAt>=5000){
      try{upstreamServers=new Resolver().getServers();}catch{}
      upstreamCheckedAt=Date.now();
    }
    return (upstreams??upstreamServers).find(ip=>isIP(ip)===4&&!own.has(ip));
  }
  function resolve(packet,remote,reply){
    if(closed||!eligible(remote)||packet.length<12)return;
    const local=localResponse(packet,remote);if(local){reply(local);return;}
    const host=upstream();if(!host||pending.size>=128){reply(failure(packet));return;}
    const socket=createSocket('udp4');pending.add(socket);let ended=false;
    const finish=result=>{if(ended)return;ended=true;clearTimeout(timer);pending.delete(socket);try{socket.close();}catch{}if(!closed)reply(result||failure(packet));};
    const timer=setTimeout(()=>finish(),2500);socket.once('error',()=>finish());socket.on('message',(data,from)=>{if(from.address===host&&from.port===53&&data.length>=12&&data.readUInt16BE(0)===packet.readUInt16BE(0))finish(data);});socket.send(packet,53,host,error=>{if(error)finish();});
  }
  function bindAddress(address){
    if(udpSockets.has(address))return Promise.resolve(udpReady.has(address));
    const udp=createSocket('udp4');udpSockets.set(address,udp);
    udp.on('message',(packet,remote)=>resolve(packet,remote.address,response=>{if(!closed)udp.send(response,remote.port,remote.address,()=>{});}));
    return new Promise(resolve=>{udp.on('error',error=>{udpReady.delete(address);udpSockets.delete(address);console.warn('[DNS] '+address+'：'+error.message);try{udp.close();}catch{}resolve(false);});udp.bind(port,address,()=>{udpReady.add(address);udp.unref();resolve(true);});});
  }
  async function syncAddresses(){
    if(closed)return;const addresses=new Set(['127.0.0.1',...getInterfaces().map(row=>row.address)]);
    for(const [address,socket] of udpSockets)if(!addresses.has(address)){udpSockets.delete(address);udpReady.delete(address);try{socket.close();}catch{}}
    await Promise.all([...addresses].map(bindAddress));
  }
  tcp.on('connection',socket=>{
    if(!eligible(socket.remoteAddress)){socket.destroy();return;}socket.setTimeout(5000,()=>socket.destroy());let buffer=Buffer.alloc(0);
    socket.on('error',()=>{});socket.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);if(buffer.length<2)return;const size=buffer.readUInt16BE(0);if(buffer.length<size+2)return;const packet=buffer.subarray(2,size+2);buffer=buffer.subarray(size+2);const local=localResponse(packet,socket.remoteAddress);if(local){const length=Buffer.alloc(2);length.writeUInt16BE(local.length);socket.end(Buffer.concat([length,local]));return;}const host=upstream();if(!host){socket.destroy();return;}const peer=createConnection(53,host);peer.setTimeout(3500,()=>peer.destroy());peer.on('error',()=>socket.destroy());socket.on('close',()=>peer.destroy());const length=Buffer.alloc(2);length.writeUInt16BE(packet.length);peer.write(Buffer.concat([length,packet]));peer.pipe(socket);});
  });
  const ready=Promise.all([syncAddresses(),new Promise(resolve=>{tcp.once('error',error=>{console.warn('[DNS] TCP：'+error.message);resolve(false);});tcp.listen(port,'0.0.0.0',()=>{tcpReady=true;tcp.unref();resolve(true);});})]).then(()=>{if(!closed){timer=setInterval(syncAddresses,3000);timer.unref();}return available();});
  return {ready,get available(){return available();},get addresses(){return [...udpReady];},close(){closed=true;tcpReady=false;clearInterval(timer);for(const socket of pending)try{socket.close();}catch{}for(const socket of udpSockets.values())try{socket.close();}catch{}udpSockets.clear();udpReady.clear();try{tcp.close();}catch{}}};
}
