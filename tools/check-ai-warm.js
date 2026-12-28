/**
 * 启动预热回归：在独立端口与数据目录上启动服务，确认后台自动预热本地模型。
 * 不设置 PYEXAM_AI_WARMUP，模拟 start.bat 的真实启动路径。
 * 用法：node tools/check-ai-warm.js [等待秒数]
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.PYEXAM_TEST_DIR ? path.resolve(ROOT, process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test-warm');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5434;
const WAIT = Number(process.argv[2] || 300) * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: 'test-warm-pass-1234',
    PYEXAM_DATA_DIR: DATA,
    // 运行器会以测试模式起脚本；这里显式清空，确保走到真实启动的预热分支。
    PYEXAM_TEST_MODE: '', PYEXAM_AI_WARMUP: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
const lines = [];
const onData = d => {
  const text = String(d);
  log += text;
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (t && /\[AI\]|预热|预热失败/.test(t)) lines.push(t);
  }
};
child.stdout.on('data', onData);
child.stderr.on('data', onData);

try {
  const ready = await (async () => {
    for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) return true; }
    return false;
  })();
  if (!ready) throw Error('服务未就绪');
  console.log('服务就绪，可见预热提示：', /正在后台分批预热/.test(log));
  const started = Date.now();
  let done = 0;
  while (Date.now() - started < WAIT) {
    await sleep(1500);
    done = lines.filter(l => /预热完成/.test(l)).length;
    const failed = lines.filter(l => /预热失败/.test(l));
    if (done >= 13 || failed.length > 2) break;
  }
  const seens = [...new Set(lines)].slice(0, 40);
  console.log(seens.join('\n'));
  const finished = lines.filter(l => /预热完成/.test(l));
  const failed = lines.filter(l => /预热失败/.test(l));
  console.log(`\n预热完成 ${finished.length} 项，失败 ${failed.length} 项，耗时 ${((Date.now() - started) / 1000).toFixed(0)}s`);
  if (failed.length) console.log('失败项：', failed.join(' | '));
  process.exitCode = finished.length >= 8 && !failed.length ? 0 : 1;
} catch (e) {
  console.error('预热测试异常：', e.message, '\n', log.slice(-1200));
  process.exitCode = 1;
} finally {
  child.kill();
  await sleep(800);
  await rm(DATA, { recursive: true, force: true }).catch(() => {});
}
