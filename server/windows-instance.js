// Local control only. A request names one launch, never just a PID or a port.
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
import { DATA_DIR } from './config.js';
const scope = [path.resolve(root), path.resolve(DATA_DIR)];
const key = createHash('sha256').update(scope.join('|').toLowerCase()).digest('hex').slice(0,24);
const dir = path.join(process.env.LOCALAPPDATA || homedir(), 'CodeJudge', 'run', key);

function remove(file) {
  try { unlinkSync(file); } catch { /* Already removed or locked. */ }
}

export function running(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

export function instances() {
  if (!existsSync(dir)) return [];
  const result = [];
  for (const name of readdirSync(dir)) {
    if (!/^[0-9a-f-]{36}\.json$/.test(name)) continue;
    const file = path.join(dir,name);
    let meta;
    try { meta = JSON.parse(readFileSync(file,'utf8')); } catch { continue; }
    if (!Number.isInteger(meta.pid) || meta.pid < 1 || !Number.isInteger(meta.port)) continue;
    if (!running(meta.pid)) continue;
    result.push({ ...meta, file });
  }
  if (process.platform !== 'win32' || !result.length) return result.sort((a,b) => a.port - b.port);
  // PID reuse must never make an unrelated Windows process look like a judge instance.
  const ids = [...new Set(result.map(item => item.pid))].join(',');
  /*
   * 命令末尾必须 `exit 0`：
   * PowerShell 的进程退出码取最后一个语句的 $?，而 Get-Process 只要有一个
   * PID 已不存在（登记文件残留或 PID 被复用后消失）就会令 $? 为假并以 1 退出。
   * 旧实现据此抛「无法核对 Windows 服务进程」，会让 launcher 在启动时直接失败
   * （桌面端只看到「启动失败，请检查端口或运行 start.bat 查看日志」）。
   */
  const command = `Get-Process -Id ${ids} -ErrorAction SilentlyContinue | ForEach-Object { if ($_.ProcessName -eq 'node') { try { '{0}|{1}' -f $_.Id,$_.StartTime.ToUniversalTime().Ticks } catch {} } }; exit 0`;
  const probe = spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:20000});
  if (probe.error || probe.status !== 0) {
    /*
     * 核对不可用时降级为「无实例」而不是抛错：
     * 拿不到进程信息不应阻止启动服务；真实的端口冲突由启动器的端口探测拦截。
     */
    return [];
  }
  const nodeStarts = new Map((probe.stdout || '').split(/\r?\n/).flatMap(line => {
    const match = /^(\d+)\|(\d+)$/.exec(line.trim());
    return match ? [[Number(match[1]),Number((BigInt(match[2])-621355968000000000n)/10000n)]] : [];
  }));
  return result.filter(item => nodeStarts.has(item.pid) && nodeStarts.get(item.pid) <= item.started+1000).sort((a,b) => a.port - b.port);
}

export function requestStop({file}) {
  if (!existsSync(file)) return;
  try { writeFileSync(file + '.stop', '', {flag:'wx'}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}

export function registerInstance({port,mode,scheme,openUrl,stableUrl,dnsAvailable}, shutdown) {
  mkdirSync(dir, {recursive:true});
  const file = path.join(dir, randomUUID() + '.json');
  const stop = file + '.stop';
  writeFileSync(file, JSON.stringify({port,mode,scheme,openUrl,stableUrl,dnsAvailable,pid:process.pid,started:Date.now()}), {flag:'wx'});
  process.once('exit', () => { remove(stop); remove(file); });
  const timer = setInterval(() => {
    if (!existsSync(stop)) return;
    clearInterval(timer);
    shutdown();
  }, 500);
  timer.unref();
}
