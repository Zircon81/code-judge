import { existsSync, readFileSync, statSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { createServer } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isBuiltin } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { instances, running, requestStop } from '../server/windows-instance.js';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const [action,...args] = process.argv.slice(2);
const start = action === 'start';
const tty = process.stdin.isTTY && process.stdout.isTTY;
const colors = tty && !('NO_COLOR' in process.env) && !args.some(a => a.toLowerCase() === '--no-color');
if (tty) process.title = '程序设计判题平台 · ' + (start ? '启动与运行' : '服务管理');
const paint = (n,text) => colors ? '\x1b[' + n + 'm' + text + '\x1b[0m' : text;
const line = () => console.log(paint(90,'  ' + '─'.repeat(60)));
const row = (tag,text,color=36) => console.log('  ' + paint(color,'[' + tag + ']') + '  ' + text);
const note = text => console.log(paint(90,'          ' + text));
const warn = text => row('注意',text,33);
const ok = text => row('通过',text,32);
const fixedDomainUrl = 'https://code-judge.com/';
const fixedDomainMode = item => item.mode === 'lan' && item.scheme === 'https' && item.port === 443;
function humanBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes >= 1 << 30) return (bytes / (1 << 30)).toFixed(1) + ' GB';
  if (bytes >= 1 << 20) return Math.round(bytes / (1 << 20)) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}
function fileInfo(rel) {
  try {
    const stat = statSync(join(process.cwd(), rel));
    if (stat.isFile() && stat.size > 0) return { ok: true, size: stat.size, mtime: stat.mtimeMs };
  } catch { /* Missing asset. */ }
  return { ok: false, size: 0, mtime: 0 };
}

const AI_ASSETS = [
  { group:'文本生成', core:true, name:'Qwen3.5-9B 主力模型', rel:'tools/local-ai/advanced.gguf', purpose:'通用问答、助教、命题与题面审校' },
  { group:'文本生成', core:true, name:'DeepSeek-Coder-V2-Lite', rel:'tools/local-ai/DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf', purpose:'代码补全、重构、翻译与多模型协作' },
  { group:'文本生成', core:true, name:'llama.cpp 推理引擎', rel:'tools/local-ai/engine/llama-server.exe', purpose:'本地模型服务进程' },
  { group:'文档与 OCR', core:false, name:'OCR Python 运行环境', rel:'tools/local-ai/.venv/Scripts/python.exe', purpose:'文档解析与水印识别进程' },
  { group:'文档与 OCR', core:false, name:'PP-OCRv6 检测模型', rel:'tools/local-ai/.venv/Lib/site-packages/rapidocr/models/PP-OCRv6_det_small.onnx', purpose:'水印与试卷文字检测' },
  { group:'文档与 OCR', core:false, name:'PP-OCRv6 识别模型', rel:'tools/local-ai/.venv/Lib/site-packages/rapidocr/models/PP-OCRv6_rec_small.onnx', purpose:'水印短码与题目文字识别' },
  { group:'语音', core:false, name:'Whisper Turbo', rel:'tools/local-ai/whisper-turbo/model.bin', purpose:'语音转写与课堂录音' },
  { group:'语音', core:false, name:'Piper Huayan 中文语音', rel:'tools/local-ai/voice/zh_CN-huayan-medium.onnx', purpose:'题目朗读与语音讲解' },
  { group:'检索与查重', core:false, name:'Qwen3 Embedding', rel:'tools/local-ai/rag/embedding/model.onnx', purpose:'知识库语义召回' },
  { group:'检索与查重', core:false, name:'BGE Reranker', rel:'tools/local-ai/rag/reranker/model.onnx', purpose:'检索结果重排序' },
  { group:'检索与查重', core:false, name:'Multilingual MiniLM', rel:'tools/local-ai/multilingual/model_quantized.onnx', purpose:'智能搜题、相似题与组卷推荐' },
  { group:'检索与查重', core:false, name:'Jina Code Embedding', rel:'tools/local-ai/weights/model_quantized.onnx', purpose:'跨语言代码语义查重' }
];
function aiAssets() {
  return AI_ASSETS.map(item => ({ ...item, ...fileInfo(item.rel), file: item.rel }));
}
function aiSummary() {
  const list = aiAssets();
  const ready = list.filter(item => item.ok).length;
  const coreMissing = list.filter(item => item.core && !item.ok).length;
  const warm = process.env.PYEXAM_AI_WARMUP === '0' ? '预热已关闭（PYEXAM_AI_WARMUP=0）' : '启动后后台自动预热';
  return ready + '/' + list.length + ' 项资源就绪' + (coreMissing ? '，缺 ' + coreMissing + ' 项核心资源' : '') + ' · ' + warm;
}
function aiReport() {
  const list = aiAssets();
  const ready = list.filter(item => item.ok);
  const missing = list.filter(item => !item.ok);
  row('资源', ready.length + '/' + list.length + ' 项已就绪 · 占用 ' + humanBytes(ready.reduce((sum,item) => sum + item.size, 0)), ready.length === list.length ? 32 : 33);
  for (const item of list) {
    if (item.ok) note(paint(32,'✓') + ' ' + item.name + '  ' + humanBytes(item.size) + '  ·  ' + item.purpose);
    else note(paint(31,'✗') + ' ' + item.name + '  ·  ' + item.purpose + (item.core ? '（核心）' : ''));
  }
  for (const item of missing) {
    if (item.core) warn('缺少核心 AI 资源：' + item.name + '（' + item.rel + '）');
  }
  if (process.env.PYEXAM_AI_WARMUP === '0') warn('PYEXAM_AI_WARMUP=0：服务启动时不会预热本地模型。');
  else ok('服务启动后会在后台预热本地模型，首次加载约 30 秒');
}

const CLIENT_ASSETS = [
  { name:'桌面端（Tauri）', rel:'desktop/target/release/code-judge-desktop.exe', build:'在 desktop/ 目录执行 cargo build --release' },
  { name:'Android 客户端', rel:'mobile/android/build/CodeJudge-debug.apk', build:'powershell -ExecutionPolicy Bypass -File mobile/android/build-debug.ps1' },
  { name:'鸿蒙客户端（签名 HAP）', rel:'mobile/harmony/entry/build/default/outputs/default/entry-default-signed.hap', build:'start.bat harmony install' }
];
function clientAssets() {
  return CLIENT_ASSETS.map(item => ({ ...item, ...fileInfo(item.rel) }));
}
function clientReport() {
  const list = clientAssets();
  const ready = list.filter(item => item.ok).length;
  row('客户端', ready + '/' + list.length + ' 个产物已构建', ready ? 32 : 33);
  for (const item of list) {
    if (item.ok) note(paint(32,'✓') + ' ' + item.name + '  ' + humanBytes(item.size) + '  ' + new Date(item.mtime).toLocaleString('zh-CN'));
    else note(paint(90,'–') + ' ' + item.name + '  未构建  ·  ' + item.build);
  }
  if (list[2].ok) note('鸿蒙客户端可用 start.bat harmony install 重新签名并安装到已连接设备。');
}

function configureProxyBypass() {
  const result = spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(process.cwd(),'tools','configure-local-dns.ps1'),'-ProxyOnly'],{encoding:'utf8',windowsHide:true,timeout:10000});
  if (result.status === 0) ok('固定域名代理直连规则已就绪');
  else warn('无法刷新固定域名代理直连规则，请检查系统代理设置。');
}
function startProxyGuard() {
  const guard = spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(process.cwd(),'tools','configure-local-dns.ps1'),'-WatchProxyParent',String(process.pid)],{windowsHide:true,stdio:'ignore'});
  guard.on('error',()=>warn('代理直连保护启动失败，请检查 Clash Verge 自定义绕过设置。'));
  guard.unref();
  process.once('exit',()=>guard.kill());
  ok('域名代理直连保护已启动');
}
function heading(title) {
  console.log('\n  ' + paint('1;36','程序设计判题平台') + '   /   ' + title);
  line();
}
const usage = start ? [
  'start.bat [lan | local] [https | http] [端口] [nobrowser]',
  'start.bat restart [端口]       重启本项目实例，沿用原来的模式、协议和端口',
  'start.bat check | doctor       检查环境、AI 资源、客户端产物与端口，不启动服务',
  'start.bat status [端口]        查看实例并探测健康状态',
  'start.bat ai                   查看本地 AI 模型与运行资源',
  'start.bat clients              查看桌面端、Android、鸿蒙客户端产物',
  'start.bat harmony [install]    构建鸿蒙客户端；install 同时安装到已连接设备',
  'start.bat local 8080           本机 HTTPS，端口 8080',
  'start.bat lan http nobrowser   局域网明文，不打开浏览器',
  '默认使用局域网 HTTPS 443，固定入口 https://code-judge.com/。',
  '启动时刷新域名代理直连规则；若 DNS 未配置，将显示管理员配置命令。'
] : [
  'stop.bat                       列出本项目实例并确认停止',
  'stop.bat --port 8080           只停止指定端口上的本项目实例',
  'stop.bat --all --force quiet   无交互停止本项目全部实例',
  'stop.bat status                仅查询实例并探测健康状态，不发送停止请求',
  'stop.bat --timeout 30          等待服务退出的最长时间（3–120 秒，默认 15）',
  '--force 跳过确认，仍按正常流程关闭。quiet 取消结束等待。',
  '停止 HTTPS 固定域名实例时，同时关闭其本地 DNS，并保留域名配置供下次启动。'
];

function options() {
  if (!['start','stop'].includes(action)) throw Error('请使用 start.bat 或 stop.bat。');
  const cfg = {mode:'lan',scheme:'https',browser:!process.env.NOBROWSER,timeout:15,explicit:new Set()};
  const seen = new Set();
  function set(key,value) {
    const labels = {mode:'访问范围',scheme:'连接协议',port:'端口',task:'操作'};
    if (seen.has(key)) throw Error(labels[key] + '参数重复或冲突。');
    seen.add(key);
    cfg.explicit.add(key);
    cfg[key] = value;
  }
  for (let i=0; i<args.length; i++) {
    const arg = args[i].toLowerCase();
    if (['/?','-h','--help','help'].includes(arg)) cfg.help = true;
    else if (arg === '--no-color') continue;
    else if (!start && ['quiet','--quiet','nopause'].includes(arg)) cfg.quiet = true;
    else if (arg === 'status' || arg === '--status') set('task','status');
    else if (start && ['check','doctor','--check','--doctor'].includes(arg)) set('task','check');
    else if (start && arg === 'restart') cfg.restart = true;
    else if (start && ['ai','models'].includes(arg)) set('task','ai');
    else if (start && ['clients','apps'].includes(arg)) set('task','clients');
    else if (start && (arg === 'harmony' || arg === 'harmony-install')) {
      set('task','harmony');
      if (arg === 'harmony-install') cfg.install = true;
      else if (['install','--install'].includes((args[i+1] || '').toLowerCase())) { cfg.install = true; i++; }
    }
    else if (start && ['lan','local'].includes(arg)) set('mode',arg);
    else if (start && ['http','https'].includes(arg)) set('scheme',arg);
    else if (start && ['nobrowser','--no-browser'].includes(arg)) cfg.browser = false;
    else if (!start && arg === '--all') cfg.all = true;
    else if (!start && arg === '--force') cfg.force = true;
    else if (!start && ['--timeout','-t'].includes(arg)) {
      const value = args[++i];
      if (!/^\d{1,3}$/.test(value || '') || +value < 3 || +value > 120) throw Error('--timeout 需要 3 至 120 之间的整数秒。');
      cfg.timeout = Number(value);
    }
    else if (arg === '--port' || /^\d+$/.test(arg)) {
      const value = arg === '--port' ? args[++i] : arg;
      if (!/^\d{1,5}$/.test(value || '') || +value < 1 || +value > 65535) throw Error('端口必须是 1 至 65535 之间的整数。');
      set('port',Number(value));
    } else throw Error('无法识别参数 ' + JSON.stringify(args[i]) + '。');
  }
  if (cfg.all && cfg.port) throw Error('--all 与指定端口不能同时使用。');
  if (cfg.restart && cfg.task) throw Error('restart 不能与 check、status、ai、clients 或 harmony 同时使用。');
  if (cfg.install && cfg.task !== 'harmony') throw Error('install 仅用于 harmony 命令。');
  return cfg;
}

async function menu() {
  heading('选择启动方式');
  console.log('  ' + paint(32,'1   局域网  HTTPS') + '     供同网段设备访问，连接加密    默认');
  console.log('  2   局域网  HTTP      明文传输，仅用于可信环境调试');
  console.log('  3   本机    HTTPS     仅允许本机访问');
  console.log('  4   退出              5   环境检查       6   服务状态');
  console.log('  7   重启服务          8   构建并安装鸿蒙客户端');
  line();
  if (!tty) {
    console.log('  请选择 [1–8]  ·  无交互终端默认使用 1 局域网 HTTPS');
    return '1';
  }
  let left = 5;
  const draw = () => process.stdout.write('\r  请选择 [1–8]    ' + Math.max(0,left) + ' 秒后启动默认模式  ');
  draw();
  const timer = setInterval(() => { left--; draw(); },1000);
  try {
    // Let Windows handle individual keys, including restoring console modes.
    const child = spawn(join(process.env.SystemRoot,'System32','choice.exe'),['/c','12345678','/n','/t','5','/d','1'], {
      stdio:['inherit','ignore','inherit']
    });
    const [code] = await once(child,'close');
    if (code === 0 || code === null) return '4';
    if (code < 1 || code > 8) throw Error('当前终端无法读取选择，请使用 start.bat local 或 start.bat lan。');
    return String(code);
  } finally {
    clearInterval(timer);
    console.log();
  }
}

async function prompt(text) {
  const {createInterface} = await import('node:readline/promises');
  const rl = createInterface({input:process.stdin,output:process.stdout,terminal:false});
  try { return (await rl.question('  ' + text)).trim().toLowerCase(); }
  finally { rl.close(); }
}

async function portFree(port,host='127.0.0.1') {
  // On Windows a wildcard bind can succeed alongside a loopback listener.
  if (host === '0.0.0.0' && !await portFree(port,'127.0.0.1')) return false;
  return new Promise((resolve,reject) => {
    const probe = createServer();
    probe.once('error',e => e.code === 'EADDRINUSE' ? resolve(false) : reject(e));
    probe.listen({port,host,exclusive:true}, () => probe.close(() => resolve(true)));
  });
}

function localCaPem() {
  const dir = join(process.env.PYEXAM_DATA_DIR || 'data', 'certs');
  for (const name of ['ca.crt', 'ca.cer']) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    try {
      const raw = readFileSync(file);
      return raw[0] === 0x30 ? new X509Certificate(raw).toString() : raw.toString('utf8');
    } catch { /* 尝试下一种证书格式 */ }
  }
  return undefined;
}

function probeHealth(item) {
  return new Promise(resolve => {
    const secure = item.scheme === 'https';
    const requestOptions = { host:'127.0.0.1', port:item.port, path:'/api/health', method:'GET', timeout:3000 };
    if (secure) {
      const ca = localCaPem();
      if (!ca) return resolve({ ok:false, text:'未找到本机 CA 证书（data/certs）' });
      requestOptions.ca = ca;
    }
    const req = (secure ? httpsRequest : httpRequest)(requestOptions, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve({ ok:false, text:'HTTP ' + res.statusCode });
        try {
          const info = JSON.parse(body);
          const iso = info.isolation && (info.isolation.kind || info.isolation.mode || info.isolation.label || '');
          const parts = [];
          if (info.node) parts.push('Node ' + info.node);
          if (info.python) parts.push(info.python);
          if (Number.isFinite(info.questions)) parts.push('题库 ' + info.questions + ' 题');
          if (iso) parts.push('隔离 ' + iso);
          resolve({ ok:!!info.ok, text: parts.join(' · ') || '正常' });
        } catch { resolve({ ok:false, text:'响应格式异常' }); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('超时')));
    req.on('error', error => resolve({ ok:false, text: error.code === 'ECONNREFUSED' ? '端口未响应' : error.message }));
    req.end();
  });
}

async function stopInstances(list, seconds) {
  const results = await Promise.all(list.map(async item => {
    row('等待','正在关闭端口 ' + item.port + ' 的服务，最多等待 ' + seconds + ' 秒…');
    requestStop(item);
    const deadline = Date.now()+seconds*1000;
    while (running(item.pid) && Date.now()<deadline) await sleep(200);
    if (running(item.pid)) {
      warn('PID ' + item.pid + ' 尚未退出，请查看启动窗口。未强制终止进程。');
      return false;
    }
    if (!await portFree(item.port,item.mode === 'lan' ? '0.0.0.0' : '127.0.0.1')) {
      warn('原实例已退出，但端口 ' + item.port + ' 仍被占用。');
      return false;
    }
    ok('服务已停止，端口 ' + item.port + ' 已释放。');
    if (fixedDomainMode(item)) {
      const cleared = spawnSync('ipconfig.exe',['/flushdns'],{windowsHide:true,timeout:10000});
      if (cleared.status === 0) ok('本地 DNS 缓存已刷新，固定域名配置已保留。');
      else note('固定域名配置已保留；系统 DNS 缓存将按有效期自动更新。');
    }
    return true;
  }));
  return results.every(Boolean);
}

async function manage(cfg) {
  const status = cfg.task === 'status';
  heading(status ? '服务状态' : '停止服务');
  const list = instances().filter(item => !cfg.port || item.port === cfg.port);
  if (!list.length) {
    if (cfg.port && !await portFree(cfg.port,'0.0.0.0')) {
      warn('端口 ' + cfg.port + ' 被其他或未登记的服务占用，未执行停止。');
      return 1;
    }
    row('状态','当前用户在此项目下没有匹配的运行实例。');
    return 0;
  }
  for (const item of list) {
    row(existsSync(item.file+'.stop') ? '关闭中' : '运行中',(fixedDomainMode(item) ? fixedDomainUrl : item.openUrl) + '   PID ' + item.pid,32);
    const minutes = Math.max(0,Math.floor((Date.now()-item.started)/60000));
    note((item.mode === 'lan' ? '局域网' : '仅本机') + '  ·  ' + new Date(item.started).toLocaleString('zh-CN') +
      ' 启动  ·  ' + (minutes ? '已运行 ' + minutes + ' 分钟' : '运行不足 1 分钟'));
  }
  if (status) {
    const health = await Promise.all(list.map(item => probeHealth(item)));
    list.forEach((item,index) => {
      const result = health[index];
      if (result.ok) ok('健康检查  端口 ' + item.port + ' 响应正常  ·  ' + result.text);
      else warn('健康检查  端口 ' + item.port + ' 响应异常  ·  ' + result.text);
    });
    return 0;
  }
  if (list.length > 1 && !cfg.all) throw Error('检测到多个实例。请用 --port 指定端口，或用 --all 明确选择全部。');
  warn('停止后将无法提交代码。请先确认考试和判题任务已结束。');
  if (list.some(fixedDomainMode)) note('固定域名实例的本地 DNS 将随服务关闭，下次启动自动恢复。');
  if (!cfg.force) {
    if (!tty) throw Error('当前窗口不能确认。自动化停止请显式指定 --force。');
    if (!['y','yes'].includes(await prompt('确认停止以上服务？ [y/N] '))) {
      row('取消','服务保持运行。'); return 0;
    }
  }
  return await stopInstances(list,cfg.timeout) ? 0 : 1;
}

async function prepareRestart(cfg) {
  heading('重启服务');
  const list = instances().filter(item => !cfg.port || item.port === cfg.port);
  if (!list.length) {
    if (cfg.port && !await portFree(cfg.port,'0.0.0.0')) {
      throw Error('端口 ' + cfg.port + ' 被其他程序占用，无法重启。');
    }
    row('重启','未发现运行中的本项目实例，将直接启动新服务。');
    return;
  }
  if (list.length > 1) throw Error('检测到多个实例。请用 start.bat restart 端口 指定要重启的实例。');
  const target = list[0];
  if (!cfg.explicit.has('mode')) cfg.mode = target.mode;
  if (!cfg.explicit.has('scheme')) cfg.scheme = target.scheme;
  if (!cfg.port) cfg.port = target.port;
  row('实例',(fixedDomainMode(target) ? fixedDomainUrl : target.openUrl) + '   PID ' + target.pid,32);
  warn('将先正常停止该实例，再按原模式与端口重新启动。');
  if (!await stopInstances([target],15)) throw Error('旧实例未能正常退出，重启已取消。');
}

async function harmony(cfg) {
  heading(cfg.install ? '构建并安装鸿蒙客户端' : '构建鸿蒙客户端');
  if (process.platform !== 'win32') throw Error('鸿蒙客户端构建需要在 Windows 上使用 DevEco Studio。');
  const script = join(process.cwd(),'mobile','harmony','build-hap.ps1');
  if (!existsSync(script)) throw Error('未找到 mobile/harmony/build-hap.ps1。');
  const scriptArgs = ['-NoProfile','-ExecutionPolicy','Bypass','-File',script];
  if (cfg.install) scriptArgs.push('-Install');
  row('执行','powershell -File mobile/harmony/build-hap.ps1' + (cfg.install ? ' -Install' : ''),90);
  const child = spawn('powershell.exe',scriptArgs,{stdio:'inherit'});
  const [code] = await once(child,'close');
  if (code !== 0) throw Error('鸿蒙客户端构建失败（退出码 ' + code + '）。');
  ok('鸿蒙客户端已构建' + (cfg.install ? '并安装到已连接设备' : '，可加 install 安装到设备'));
  const hap = join(process.cwd(),'mobile','harmony','entry','build','default','outputs','default','entry-default-signed.hap');
  if (existsSync(hap)) note('签名包：' + hap);
  return 0;
}

async function checkDocker(checkOnly) {
  const {detectDocker} = await import('../server/docker.js');
  let docker = await detectDocker();
  if (!checkOnly && !docker.available && docker.version) {
    const exe = [
      process.env.ProgramFiles && process.env.ProgramFiles + '/Docker/Docker/Docker Desktop.exe',
      process.env.LOCALAPPDATA && process.env.LOCALAPPDATA + '/Docker/Docker Desktop.exe'
    ].find(p=>p && existsSync(p));
    if (exe) {
      row('等待','正在启动 Docker Desktop，最多等待约 60 秒…');
      const desktop = spawn(exe,[],{detached:true,windowsHide:true,stdio:'ignore'});
      desktop.on('error',error => warn(error.message));
      desktop.unref();
      const until = Date.now()+60000;
      do {
        await sleep(2000);
        docker = await detectDocker({force:true});
      } while (!docker.available && Date.now()<until);
    }
  }
  if (!docker.available) return warn('Docker 不可用 · ' + docker.reason + '。实际判题能力以服务报告为准。');
  ok('Docker ' + docker.version);
  const missing = new Set(Object.values(docker.images).filter(x=>!x.present).map(x=>x.image));
  for (const image of missing) warn('缺少判题镜像，可执行 docker pull ' + image);
}

async function launch(cfg) {
  const begin = Date.now();
  const port = cfg.port || (cfg.mode==='lan'&&cfg.scheme==='https'?443:4567);
  const host = cfg.mode === 'local' ? '127.0.0.1' : '0.0.0.0';
  const check = cfg.task === 'check';
  heading(check ? '环境检查' : '启动检查');
  row('配置',(cfg.mode === 'local' ? '本机模式' : '局域网模式') + '  ·  ' + cfg.scheme.toUpperCase() + '  ·  TCP ' + port);
  if (cfg.mode === 'lan' && cfg.scheme === 'http') warn('局域网连接未加密，请勿在公共网络使用。');
  if (parseInt(process.versions.node) < 18) throw Error('需要 Node.js 18 或更高版本。');
  ok('Node.js ' + process.version + '  ·  ' + process.arch);
  const data = process.env.PYEXAM_DATA_DIR || 'data';
  const store = process.env.PYEXAM_SUBMISSIONS_STORE || (process.env.PYEXAM_DATA_DIR ? 'auto' : 'sqlite');
  if (store === 'json' || (store === 'auto' && !existsSync(join(data,'submissions.sqlite')))) {
    row('存储','当前配置使用 JSON 提交记录');
  } else if (isBuiltin('node:sqlite')) {
    const db = join(data,'submissions.sqlite');
    ok('SQLite 运行支持已就绪' + (existsSync(db) ? '  ·  提交库 ' + humanBytes(fileInfo(db).size) : '  ·  首次启动自动创建'));
  } else if (existsSync(join(data,'submissions.sqlite')) || process.env.PYEXAM_SUBMISSIONS_STORE === 'sqlite') {
    throw Error('当前提交记录需要 node:sqlite，请升级 Node.js 后重试。');
  } else warn('当前 Node.js 缺少 SQLite 支持，提交记录将使用 JSON。');
  const required = ['package.json','server/index.js','server/store.js','server/judge.js','public/index.html','data/questions.json'];
  const missing = required.filter(p=>!existsSync(p));
  if (missing.length) throw Error('缺少关键文件：' + missing.join('、'));
  ok('关键文件齐全');
  const owner = instances().find(x=>x.port===port);
  if (owner || !await portFree(port,host)) {
    throw Error('端口 ' + port + ' 已占用。' + (owner ? '本项目已启动：' + owner.openUrl : '请指定其他端口，例如 start.bat local 8080'));
  }
  ok('端口 ' + port + ' 空闲');
  if (fixedDomainMode({...cfg,port})) {
    row('域名',fixedDomainUrl + '  ·  本地 DNS UDP/TCP 53');
    if (!check) configureProxyBypass();
  }
  const pkg = JSON.parse(readFileSync('package.json','utf8'));
  const deps = Object.keys(pkg.dependencies).filter(name=>!existsSync('node_modules/'+name+'/package.json'));
  if (deps.length) {
    if (check) throw Error('缺少依赖 ' + deps.join('、') + '。请执行 npm install。');
    row('准备','缺少 ' + deps.length + ' 项依赖，正在安装…');
    const install = spawnSync('cmd.exe',['/d','/c','npm install --no-audit --no-fund --loglevel=error'],{stdio:'inherit',windowsHide:true});
    if (install.status !== 0) throw Error('依赖安装失败。请检查 npm 与网络连接，再执行 npm install。');
  }
  ok('项目依赖已就绪  ·  ' + Object.keys(pkg.dependencies).length + ' 项');
  const assets = ['codemirror','monaco','monaco.worker','katex','ai-markdown'].filter(x=>!existsSync('public/vendor/'+x+'.js'));
  if (assets.length) warn('缺少前端资源 ' + assets.join('、') + '，可执行 npm run build:vendor。');
  else ok('编辑器与公式排版资源已就绪');
  const ai = aiAssets();
  const aiReady = ai.filter(item => item.ok).length;
  if (aiReady === ai.length) ok('本地 AI 资源  ' + aiReady + '/' + ai.length + ' 项已就绪');
  else warn('本地 AI 资源  ' + aiReady + '/' + ai.length + ' 项已就绪，' + ai.filter(item => !item.ok && item.core).length + ' 项核心资源缺失');
  Object.assign(process.env,{HOST:host,PORT:String(port),HTTPS:cfg.scheme === 'https' ? '1' : '0',PYTHONIOENCODING:'utf-8',PYEXAM_LOCAL_DNS:cfg.mode==='lan'&&cfg.scheme==='https'&&port===443?'1':'0'});
  const {detectPython} = await import('../server/judge.js');
  const py = await detectPython();
  if (py) ok(py.version);
  else warn('未发现本机 Python，请核对可用判题环境。');
  await checkDocker(check);
  if (check) {
    line();
    heading('本地 AI 资源');
    aiReport();
    line();
    heading('客户端产物');
    clientReport();
    line();
    row('完成','环境检查结束，未启动服务。');
    return 0;
  }
  row('本地 AI', aiSummary());
  line();
  row('启动','正在初始化题库、提交存储与网络服务…');
  if (fixedDomainMode({...cfg,port})) startProxyGuard();
  process.once('judge:ready', ({openUrl,fixedNameVerified,dnsAvailable}) => {
    row('就绪','PID ' + process.pid + '  ·  启动耗时 ' + ((Date.now()-begin)/1000).toFixed(1) + ' 秒',32);
    row('访问',openUrl,32);
    if (fixedDomainMode({...cfg,port})) {
      if (dnsAvailable) ok('本地 DNS 已启动，网卡地址变化时自动更新');
      else warn('本地 DNS 未就绪，请检查 UDP/TCP 53 端口。');
      if (!fixedNameVerified) {
        warn('固定域名尚未匹配本机，暂缓自动打开浏览器。');
        note('在管理员 PowerShell 中执行：');
        note("& '" + join(process.cwd(),'tools','configure-local-dns.ps1').replaceAll("'","''") + "' -LanFirewall");
        return;
      }
      ok('固定域名已匹配本服务器，浏览器始终使用固定入口。');
    }
    if (!cfg.browser) return;
    const browser = spawn(join(process.env.SystemRoot,'System32','rundll32.exe'),['url.dll,FileProtocolHandler',openUrl],{windowsHide:true,stdio:'ignore',detached:true});
    browser.on('error',()=>warn('浏览器启动失败，请手动打开上方地址。'));
    browser.unref();
  });
  await import('../server/index.js');
  return 0;
}

async function main() {
  let cfg;
  try { cfg = options(); }
  catch (error) {
    row('参数',error.message,31);
    note('运行 ' + action + '.bat /? 查看用法。');
    return 2;
  }
  if (cfg.help) { heading('用法'); for (const text of usage) console.log('  ' + text); return 0; }
  let pause = !start && !cfg.quiet && !cfg.force && !cfg.task;
  try {
    if (start && args.every(a => a === '--no-color')) {
      const choice = await menu();
      if (choice === '4') return 0;
      if (choice === '2') cfg.scheme = 'http';
      if (choice === '3') cfg.mode = 'local';
      if (choice === '5') cfg.task = 'check';
      if (choice === '6') cfg.task = 'status';
      if (choice === '7') cfg.restart = true;
      if (choice === '8') { cfg.task = 'harmony'; cfg.install = true; }
      pause = !!cfg.task;
    }
    if (start) {
      if (cfg.task === 'status') return await manage(cfg);
      if (cfg.task === 'ai') { heading('本地 AI 资源'); aiReport(); return 0; }
      if (cfg.task === 'clients') { heading('客户端产物'); clientReport(); return 0; }
      if (cfg.task === 'harmony') return await harmony(cfg);
      if (cfg.restart) await prepareRestart(cfg);
      return await launch(cfg);
    }
    return await manage(cfg);
  } catch (error) {
    row('失败',error.message,31);
    if (error.code === 'EACCES') note('请检查目录权限或所选端口是否被系统保留。');
    if (start && !args.length) pause = true;
    return 1;
  } finally {
    if (pause && tty) await prompt('按回车键关闭窗口…');
  }
}
process.exitCode = await main();
