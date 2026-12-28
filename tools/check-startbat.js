// Windows launcher integration. No production data, browser, Docker or LAN listener.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get as httpsGet } from 'node:https';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

if (process.platform !== 'win32') {
  console.log('Windows only');
  process.exit(0);
}
const cwd = fileURLToPath(new URL('../',import.meta.url));
const dir = await mkdtemp(join(tmpdir(),'judge-launch-'));
const env = { ...process.env, PYEXAM_DATA_DIR:dir, PYEXAM_DISABLE_DOCKER:'1', ADMIN_PASSWORD:'launcher-test-only' };
function run(...args) {
  const child = spawn('cmd.exe',['/d','/c',...args],{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let text = '';
  for (const stream of [child.stdout,child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', chunk => { text += chunk; });
  }
  return { child, output:()=>text, done:once(child,'close').then(([code])=>({code,text})) };
}
async function expect(code,...args) {
  const r = await run(...args).done;
  assert.equal(r.code,code,r.text);
  return r.text;
}
async function listener() {
  const srv = createServer(socket=>socket.end());
  srv.listen(0,'127.0.0.1');
  await once(srv,'listening');
  return srv;
}
const other = await listener();
let app;
let restart;
try {
  const help = await expect(0,'start.bat','/?');
  assert.match(help,/用法/);
  assert.match(help,/restart/);
  assert.match(help,/harmony/);
  assert.match(help,/clients/);
  assert.match(await expect(0,'stop.bat','--help'),/停止/);
  await expect(2,'start.bat','local','lan');
  await expect(2,'stop.bat','--port');
  await expect(2,'stop.bat','--timeout','2');
  await expect(2,'start.bat','65536');
  await expect(2,'start.bat','restart','check');
  await expect(2,'start.bat','harmony','install','check');
  const occupied = String(other.address().port);
  await expect(1,'start.bat','local','check',occupied);
  assert.match(await expect(1,'stop.bat','--port',occupied,'--force'),/未执行停止/);
  assert(other.listening);
  console.log('PASS  中文帮助、参数校验、无关进程保护');
  assert.match(await expect(0,'start.bat','ai'),/项已就绪/);
  assert.match(await expect(0,'start.bat','clients'),/客户端/);
  const probeFree = await listener();
  const doctorPort = String(probeFree.address().port);
  await new Promise(resolve=>probeFree.close(resolve));
  assert.match(await expect(0,'start.bat','doctor','local','http',doctorPort),/本地 AI 资源/);
  console.log('PASS  AI 资源查询、客户端产物、环境诊断');
  const spare = await listener();
  const port = String(spare.address().port);
  await new Promise(resolve=>spare.close(resolve));
  await expect(0,'start.bat','local','check',port);
  app = run('start.bat','local','http','nobrowser',port);
  for (let i=0;i<150 && app.child.exitCode===null && !app.output().includes('[就绪]');i++) await sleep(200);
  assert.match(app.output(),/\[就绪\]/,app.output());
  assert.match(app.output(),/本机模式/);
  const url = 'http://127.0.0.1:'+port+'/';
  const health = async () => (await fetch(url+'api/health',{signal:AbortSignal.timeout(6000)})).json();
  assert((await health()).ok);
  assert.match(await expect(0,'start.bat','status',port),/健康检查  端口 /);
  assert.match(await expect(0,'start.bat','status',port),/响应正常/);
  await expect(1,'start.bat','local','http',port,'nobrowser');
  await expect(1,'stop.bat','--port',port,'quiet');
  assert((await health()).ok);
  console.log('PASS  检查、启动、健康响应、状态查询、重复启动拦截、无确认保护');
  restart = run('start.bat','restart','nobrowser',port);
  for (let i=0;i<200 && restart.child.exitCode===null && !restart.output().includes('[就绪]');i++) await sleep(200);
  assert.match(restart.output(),/重启服务/,restart.output());
  assert.match(restart.output(),/已释放/,restart.output());
  assert.match(restart.output(),/\[就绪\]/,restart.output());
  assert.equal((await app.done).code,0);
  app = restart;
  assert((await health()).ok);
  assert.match(await expect(0,'start.bat','status',port),/响应正常/);
  console.log('PASS  重启服务：沿用原模式与端口');
  assert.match(await expect(0,'stop.bat','--port',port,'--force','--timeout','20','quiet'),/已释放/);
  assert.equal((await app.done).code,0);
  await assert.rejects(health);
  await expect(0,'stop.bat',port,'--force');
  console.log('PASS  正常关闭、端口释放、重复停止');
  app = run('start.bat','local','nobrowser',port);
  for (let i=0;i<150 && app.child.exitCode===null && !app.output().includes('[就绪]');i++) await sleep(200);
  assert.match(app.output(),/\[就绪\]/,app.output());
  const secure = 'https://127.0.0.1:'+port+'/';
  assert(app.output().includes(secure));
  const ca = readFileSync(join(cwd,'data/certs/ca.cer'));
  const { X509Certificate } = await import('node:crypto');
  const status = await new Promise((resolve,reject) => {
    const req = httpsGet(secure+'api/health',{ca:new X509Certificate(ca).toString()},res=>{
      res.resume();
      resolve(res.statusCode);
    });
    req.setTimeout(8000,()=>req.destroy(new Error('HTTPS timeout')));
    req.on('error',reject);
  });
  assert.equal(status,200);
  await expect(0,'stop.bat','--force','quiet');
  assert.equal((await app.done).code,0);
  console.log('PASS  默认 HTTPS、证书验证、无端口停止');
} finally {
  other.close();
  if (app && app.child.exitCode===null) await run('stop.bat','--all','--force','quiet').done;
  if (restart && restart.child.exitCode===null) await run('stop.bat','--all','--force','quiet').done;
  if (!app || app.child.exitCode!==null) await rm(dir,{recursive:true,force:true});
}
