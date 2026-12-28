/**
 * Docker 可用 / 不可用两条路径。
 *
 *   ① daemon 可用   → prepare 走容器，source === 'docker'
 *   ② 强制关闭      → 回退进程内沙箱，source 不是 docker，但判题仍然正确
 *   ③ 缺镜像        → 给出可执行的提示，而不是让它跑到 docker run 才失败
 *
 * 用法：node tools/check-docker-fallback.js
 */
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = process.cwd();

/** 每次用新 query 重新 import，避免模块级缓存。 */
async function freshRuntime(tag) {
  return import('file://' + path.resolve('server/runtime.js').replace(/\\/g, '/') + '?t=' + tag);
}

const CODE = 'a, b = map(int, input().split())\nprint(a + b)';

const out = {};

// ---------- ① 正常（Docker 可用时） ----------
{
  const rt = await freshRuntime(Date.now());
  const p = await rt.prepare('python', CODE, { timeoutMs: 10000 });
  const r = await p.run('3 5');
  await p.cleanup();
  out.withDocker = {
    source: p.source || '(进程内)',
    compileError: !!p.compileError,
    exit: r.exit,
    stdout: String(r.out).trim(),
    ms: r.ms,
  };
}

// ---------- ② 强制关闭 ----------
{
  process.env.PYEXAM_DISABLE_DOCKER = '1';
  // 环境变量在 detectDocker 里读，但模块已经加载过，用新 query 重载
  const rt = await freshRuntime(Date.now() + 1);
  const p = await rt.prepare('python', CODE, { timeoutMs: 10000 });
  const r = await p.run('3 5');
  await p.cleanup();
  out.fallback = {
    source: p.source || '(进程内)',
    compileError: !!p.compileError,
    exit: r.exit,
    stdout: String(r.out).trim(),
  };
  delete process.env.PYEXAM_DISABLE_DOCKER;
}

// ---------- ③ 子进程里验证启动日志 ----------
{
  const env = {
    ...process.env,
    PORT: '5911',
    HTTPS: '0',
    HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')),
  };

  const readBoot = flag => new Promise(resolve => {
    const e = { ...env };
    if (flag) e.PYEXAM_DISABLE_DOCKER = '1'; else delete e.PYEXAM_DISABLE_DOCKER;

    const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: e, windowsHide: true });
    let log = '';
    child.stdout.on('data', d => { log += d; });
    child.stderr.on('data', d => { log += d; });

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
      resolve(log);
    }, 7000);

    child.on('close', () => { clearTimeout(timer); resolve(log); });
  });

  const withDk = await readBoot(false);
  const line = withDk.split('\n').find(l => /隔离/.test(l)) || '(无)';
  out.bootWithDocker = line.trim();

  const noDk = await readBoot(true);
  const line2 = noDk.split('\n').find(l => /隔离/.test(l)) || '(无)';
  out.bootWithoutDocker = line2.trim();
  out.bootWarnsCC = /C\/C\+\+/.test(noDk);
}

console.log(JSON.stringify(out, null, 1));
