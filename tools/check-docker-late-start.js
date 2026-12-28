/**
 * Docker 晚启动 / 中途挂掉时的行为。
 *
 *   ① 一开始不可用 → 走进程内沙箱
 *   ② Docker 起来后（不重启服务）→ 缓存过期后自动切回容器
 *   ③ Docker 再挂掉 → 自动失效缓存并回退
 *
 * 为什么这条重要：Docker Desktop 启动是异步的，
 * 用户很可能先开服务、发现没开 Docker、再去点开它。
 * 如果探测结果被永久缓存，那次 false 会一直生效，
 * 用户只能靠重启服务才能恢复 —— 而没人会想到这一点。
 *
 * 用法：node tools/check-docker-late-start.js
 */
import path from 'node:path';

const ROOT = process.cwd();
const out = {};

const loadModule = async () => import(
  'file://' + path.resolve('server/docker.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

const dc = await loadModule();

// ---------- ① 一开始不可用 ----------
process.env.PYEXAM_DISABLE_DOCKER = '1';
{
  const r = await dc.detectDocker();
  out.step1Unavailable = { available: r.available, reason: r.reason };
}

// ---------- ② 环境变量去掉后，缓存未过期 → 仍用旧结论 ----------
delete process.env.PYEXAM_DISABLE_DOCKER;
{
  const r = await dc.detectDocker();
  out.step2WithinTtl = {
    available: r.available,
    // 20 秒内复用缓存，避免每次判题都跑一次 docker info。
    // 这是**预期**行为，不是缺陷：代价是状态变化后最多晚 20 秒生效。
    expectUnavailable: !r.available,
  };
}

// ---------- ②b 等 TTL 过期，确认会自动改口 ----------
{
  process.env.PYEXAM_DISABLE_DOCKER = '1';
  await dc.detectDocker();                       // 先种下「不可用」
  delete process.env.PYEXAM_DISABLE_DOCKER;

  const before = await dc.detectDocker();        // 立刻读，应是缓存值
  await new Promise(r => setTimeout(r, 7000));  // 等过 TTL
  const after = await dc.detectDocker();         // 再读，应已恢复

  out.step2bTtlExpiry = {
    immediatelyAfter: before.available,
    afterTtl: after.available,
    autoRecovered: !before.available && after.available,
  };
}

// ---------- ③ 绕过 TTL 检查：直接看 force 重探的结果 ----------
{
  const r = await dc.detectDocker({ force: true });
  out.step3ForceReprobe = { available: r.available, reason: r.reason || '(无)' };
}

// ---------- ④ TTL 是否真的存在 ----------
{
  const src = await import('node:fs').then(m => m.readFileSync('server/docker.js', 'utf8'));
  out.step4TtlWired = {
    // 双 TTL：「不可用」6 秒、「可用」60 秒
    hasBothTtl: /TTL_UNAVAILABLE_MS\s*=/.test(src) && /TTL_AVAILABLE_MS\s*=/.test(src),
    // 按 available 选不同 TTL
    picksTtlByState: /probeCache\.available\s*\?\s*TTL_AVAILABLE_MS\s*:\s*TTL_UNAVAILABLE_MS/.test(src),
    checksAge: /Date\.now\(\)\s*-\s*probeCache\.at/.test(src),
    // 每个写入 probeCache 的地方都要打时间戳
    stampsResult: (src.match(/at:\s*Date\.now\(\)/g) || []).length,
    invalidatesOnError: /resetDockerCache\(\)/.test(src),
  };
}

// ---------- ⑤ 真跑一次判题，确认当前走的是哪条 ----------
{
  const rt = await import(
    'file://' + path.resolve('server/runtime.js').replace(/\\/g, '/') + '?t=' + Date.now()
  );
  const p = await rt.prepare('python', 'a,b=map(int,input().split())\nprint(a+b)', { timeoutMs: 10000 });
  const r = await p.run('3 5');
  await p.cleanup();
  out.step5ActualRun = {
    source: p.source || '(进程内)',
    exit: r.exit,
    stdout: String(r.out).trim(),
  };
}

console.log(JSON.stringify(out, null, 1));
