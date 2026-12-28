import { socket, http } from '@kit.NetworkKit';

export interface Pair {
  id: string;
  ip: string;
}

export function validIp(value: string): boolean {
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some((part: string) => !/^\d{1,3}$/.test(part)
    || Number(part) > 255 || String(Number(part)) !== part)) {
    return false;
  }
  return parts[0] === '10' || (parts[0] === '192' && parts[1] === '168') ||
    (parts[0] === '172' && Number(parts[1]) >= 16 && Number(parts[1]) <= 31);
}

async function discover(id: string): Promise<string> {
  const udp = socket.constructUDPSocketInstance();
  const payload: number[] = [0,1,0,0,0,1,0,0,0,0,0,0];
  const label = 'code-judge-' + id.slice(0,12);
  payload.push(label.length);
  for (let i=0; i<label.length; i++) {
    payload.push(label.charCodeAt(i));
  }
  payload.push(5,108,111,99,97,108,0,0,1,0,1);
  try {
    await udp.bind({ address:'0.0.0.0',port:0,family:1 });
  } catch {
    await udp.close().catch(() => {});
    return '';
  }
  return new Promise<string>((resolve: (ip:string)=>void) => {
    let finished = false;
    let retry = -1;
    const complete = (ip: string): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(retry);
      udp.close().catch(() => {});
      resolve(ip);
    };
    // 局域网可能在切换网卡/省电时丢第一个组包，短间隔重发一次，整体等待缩短到 1.1 秒。
    const timer = setTimeout(() => complete(''),1100);
    udp.on('message',(packet:socket.SocketMessageInfo) => {
      const data = new Uint8Array(packet.message);
      if (data.length < payload.length || data[0] !== 0 || data[1] !== 1) return;
      for (let i=12; i<payload.length; i++) {
        if (data[i] !== payload[i]) return;
      }
      if (validIp(packet.remoteInfo.address)) complete(packet.remoteInfo.address);
    });
    udp.on('error', () => complete(''));
    const send = (): void => {
      udp.send({ data:new Uint8Array(payload).buffer,address:{ address:'224.0.0.251',port:5353,family:1 } })
        .catch(() => complete(''));
    };
    send();
    retry = setTimeout(send, 320);
  });
}

interface NetworkInfo {
  id: string;
  stableUrl: string;
}

async function verify(ip: string, id: string, ca: string): Promise<boolean> {
  if (!validIp(ip)) return false;
  const client = http.createHttp();
  try {
    const response = await client.request('https://' + ip + '/api/pwa-network', {
      method:http.RequestMethod.GET, caData:ca, usingCache:false,
      expectDataType:http.HttpDataType.STRING, connectTimeout:1200, readTimeout:2500
    });
    if (response.responseCode !== 200) return false;
    const info = JSON.parse(response.result as string) as NetworkInfo;
    return info.id === id && info.stableUrl === 'https://code-judge.com/';
  } catch {
    return false;
  } finally {
    client.destroy();
  }
}

export async function resolvePair(pair:Pair,ca:string):Promise<string> {
  if (!/^[a-f0-9]{24}$/.test(pair.id)) return '';
  if (pair.ip && validIp(pair.ip) && await verify(pair.ip, pair.id, ca)) return pair.ip;
  const found = await discover(pair.id);
  if (!found) return '';
  return await verify(found, pair.id, ca) ? found : '';
}
