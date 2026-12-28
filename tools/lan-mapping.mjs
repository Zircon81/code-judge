import { networkInterfaces } from 'node:os';
import { Resolver } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const info = JSON.parse(await readFile(new URL('../data/net.json', import.meta.url)));
const domain = new URL(info.stableUrl).hostname;
const adapters = Object.entries(networkInterfaces()).flatMap(([name, rows]) =>
  rows.filter(row => !row.internal && row.family === 'IPv4')
    .map(row => ({ name, ...row })));
const command = "Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' | Select-Object IPAddress,DHCPServer,DefaultIPGateway,DNSServerSearchOrder | ConvertTo-Json -Compress";
const config = [JSON.parse(execFileSync('powershell.exe', ['-NoProfile','-Command',command], {encoding:'utf8'}))].flat();
for (const adapter of adapters) {
  const {name,address,mac,cidr} = adapter;
  const settings = config.find(item => item.IPAddress.includes(address));
  if (!settings?.DHCPServer || !settings.DefaultIPGateway?.length) continue;
  console.log('\n'+name+' '+cidr+'  DHCP '+settings.DHCPServer);
  console.log('地址保留  '+mac+' → '+address);
  console.log('本地 DNS  '+domain+' A '+address);
  if (!process.argv.includes('--check')) continue;
  for (const server of [address,...(settings.DNSServerSearchOrder ?? []).filter(ip=>ip.includes('.'))]) {
    const resolver = new Resolver({timeout:1500,tries:1});
    resolver.setLocalAddress(address);
    resolver.setServers([server]);
    const answers = await resolver.resolve4(domain).catch(error=>[error.code]);
    const valid = answers.length === 1 && answers[0] === address;
    console.log(server+'  '+(valid?'通过':'未匹配')+'  '+answers.join(', '));
    if (!valid) process.exitCode = 1;
  }
}
