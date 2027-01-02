/**
 * Windows 服务实例登记回归。
 *
 * 背景：启动器启动前会核对「仍存活的实例登记」。旧实现调用 PowerShell
 * 列出 node 进程时没有强制 `exit 0`，而 `Get-Process -Id` 只要包含一个已消失的
 * PID（历史残留或 PID 被复用后退出）就会让 `$?` 为假、命令以退出码 1 结束，
 * 于是启动器报「无法核对 Windows 服务进程」并中止 —— 桌面端表现为
 * 「启动失败，请检查端口或运行 start.bat 查看日志」，即使 443 端口实际空闲。
 *
 * 覆盖：
 *   ① 源码：PowerShell 核对命令以 `exit 0` 收尾；核对不可用时降级为空列表而不是抛错；
 *   ② 不存在 PID 的登记被忽略；
 *   ③ 当前 node 进程的登记在 PowerShell 可用时被识别（Windows）；
 *   ④ PATH 中没有 PowerShell 时 instances() 返回空列表且不抛错（Windows 降级路径）；
 *   ⑤ 非 Windows 平台按进程存活判断（不依赖 PowerShell）。
 * 用法：node tools/check-windows-instance.js
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(tmpdir(), 'judge-windows-instance-'));
const dataDir = path.join(tmp, 'data');
const localApp = path.join(tmp, 'localapp');
mkdirSync(dataDir, { recursive: true });
mkdirSync(localApp, { recursive: true });

try {
  /* ① 源码接线：命令退出码与降级路径 */
  const source = readFileSync(path.join(ROOT, 'server', 'windows-instance.js'), 'utf8');
  assert.ok(source.includes('; exit 0'), 'PowerShell 核对命令必须以 ; exit 0 收尾');
  assert.ok(!source.includes("throw Error('无法核对 Windows 服务进程"), '核对失败不应再抛错阻塞启动');
  assert.ok(/if \(probe\.error \|\| probe\.status !== 0\) \{[\s\S]{0,500}?return \[\];/.test(source),
    '核对不可用时（spawn 失败或非零退出）应降级为返回空实例列表');

  /* 与模块一致的 scope 目录：sha256(realpath(root)|realpath(dataDir)) 前 24 位 */
  const key = createHash('sha256')
    .update([path.resolve(ROOT), path.resolve(dataDir)].join('|').toLowerCase())
    .digest('hex')
    .slice(0, 24);
  const runDir = path.join(localApp, 'CodeJudge', 'run', key);
  mkdirSync(runDir, { recursive: true });

  /* ② 历史残留：PID 早已不存在（running() 直接过滤，不应触发核对或报错） */
  writeFileSync(path.join(runDir, '11111111-1111-4111-8111-111111111111.json'),
    JSON.stringify({ port: 4567, pid: 99999999, started: Date.now() }), 'utf8');

  /* 子进程里登记「它自己」这个 node 进程（存活且启动时间早于登记时间） */
  const childCode = `
    import { writeFileSync } from 'node:fs';
    import path from 'node:path';
    writeFileSync(path.join(process.env.TEST_RUN_DIR, '22222222-2222-4222-8222-222222222222.json'),
      JSON.stringify({ port: 4568, pid: process.pid, started: Date.now() }));
    const mod = await import(process.env.TEST_MOD);
    try {
      const list = mod.instances();
      console.log(JSON.stringify({ ok: true, items: list.map(x => ({ port: x.port, pid: x.pid })) }));
    } catch (error) {
      console.log(JSON.stringify({ ok: false, error: error.message }));
    }
  `;

  const runChild = extraEnv => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', childCode], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 40000,
      env: {
        ...process.env,
        LOCALAPPDATA: localApp,
        PYEXAM_DATA_DIR: dataDir,
        TEST_RUN_DIR: runDir,
        TEST_MOD: pathToFileURL(path.join(ROOT, 'server', 'windows-instance.js')).href,
        ...extraEnv,
      },
    });
    if (result.error) throw result.error;
    const line = String(result.stdout || '').trim().split(/\r?\n/).pop() || '';
    let parsed = null;
    try { parsed = JSON.parse(line); } catch { parsed = null; }
    assert.ok(parsed, `子进程应输出 JSON 结论：stdout=${String(result.stdout || '').slice(0, 200)} stderr=${String(result.stderr || '').slice(0, 300)}`);
    return parsed;
  };

  /* ③ 正常路径：node 实例被识别、失效 PID 被忽略、全程不抛错 */
  const normal = runChild({});
  assert.equal(normal.ok, true, 'instances() 不应抛错：' + (normal.error || ''));
  const ports = normal.items.map(item => item.port);
  assert.ok(!ports.includes(4567), 'PID 不存在的登记应被忽略');
  assert.ok(ports.includes(4568), '当前 node 进程的实例登记应被识别');

  /* ④ Windows：PowerShell 不可用时降级为空列表，而不是让启动器失败 */
  if (process.platform === 'win32') {
    const noPowerShell = runChild({ PATH: '', Path: '' });
    assert.equal(noPowerShell.ok, true, 'PowerShell 不可用时 instances() 仍应成功返回：' + (noPowerShell.error || ''));
    assert.deepEqual(noPowerShell.items, [], '无法核对进程时按无实例处理，不返回未验证的登记');
  }

  console.log(JSON.stringify({
    ok: true,
    checks: ['source-exit-0', 'source-degrade', 'stale-pid-ignored', 'node-instance-recognized', ...(process.platform === 'win32' ? ['no-powershell-degrade'] : [])],
  }));
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
}
