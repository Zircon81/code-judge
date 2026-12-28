/**
 * 统一测试入口。
 *
 * 之前 tools/ 下散着 100 多个 check-*.js，只能一个一个手动跑：
 * 改完代码不知道有没有破坏别的功能，新接手的人也不知道该跑哪些。
 *
 * 用法：
 *   node tools/run-tests.mjs              跑 core + ui + env（跳过 diag）
 *   node tools/run-tests.mjs --core       只跑主干（约 8–10 分钟）
 *   node tools/run-tests.mjs --tier ui    只跑界面
 *   node tools/run-tests.mjs --all        连诊断脚本一起跑
 *   node tools/run-tests.mjs docker       按名字过滤（叠加在级别之上）
 *   node tools/run-tests.mjs --list       列出所有用例及级别
 *   node tools/run-tests.mjs --jobs 4     并发数（默认 2）
 *
 * 分级见 tools/test-tiers.mjs。
 *
 * 关于并发
 * --------
 * 每个脚本都会自己起一个服务 + 一个无头浏览器，比较吃资源。
 * 并发开太大会出现端口抢占和 OOM，实测 2 比较稳。
 *
 * 关于失败判定
 * ------------
 * 这些脚本的「通过」大多靠退出码表达，但也有一部分是打印 JSON
 * 让人自己看。所以这里同时看两件事：
 *   ① 退出码非 0
 *   ② 输出里出现 "FAIL" / "✗" / "fatal"
 */
import { spawn } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { TIERS, tierOf, RUN_BY_DEFAULT, SUPERSEDED_BY } from './test-tiers.mjs';

const ROOT = process.cwd();
const args = process.argv.slice(2);

const LIST_ONLY = args.includes('--list');
const ALL = args.includes('--all');
const CORE_ONLY = args.includes('--core');
const tierAt = args.indexOf('--tier');
const ONLY_TIER = tierAt >= 0 ? args[tierAt + 1] : '';

const jobsAt = args.indexOf('--jobs');
const JOBS = jobsAt >= 0 ? Math.max(1, Number(args[jobsAt + 1]) || 2) : 2;

/* --store sqlite：让用例在 SQLite 提交后端上重跑（生产默认用它） */
const storeAt = args.indexOf('--store');
const STORE = storeAt >= 0 ? String(args[storeAt + 1] || '') : '';

// 过滤词：非 --flag、也不是 --jobs / --tier / --store 后面的值
const skipNext = new Set([jobsAt + 1, tierAt + 1, storeAt + 1].filter(n => n > 0));
const filter = args.find((a, i) => !a.startsWith('--') && !skipNext.has(i) && Number.isNaN(Number(a))) || '';

/** 决定每个脚本要不要跑。 */
function wanted(file) {
  if (filter && !file.includes(filter)) return false;

  const tier = tierOf(file);
  if (ALL) return true;
  if (ONLY_TIER) return tier === ONLY_TIER;
  if (CORE_ONLY) return tier === 'core';
  return RUN_BY_DEFAULT[tier] !== false;
}

const all = readdirSync(path.join(ROOT, 'tools')).filter(f => /^check-.*\.js$/.test(f));
const files = all.filter(wanted).sort();

/* 分级表要覆盖所有文件，漏掉的会被当成 core，这里主动提示 */
const listed = new Set(Object.values(TIERS).flat());
const unlisted = all.filter(f => !listed.has(f));
if (unlisted.length && LIST_ONLY) {
  console.log('注意：' + unlisted.length + ' 个脚本未分类（按 core 处理）：');
  for (const f of unlisted) console.log('  ' + f);
  console.log('');
}

if (!files.length) {
  console.log('没有匹配的测试脚本（过滤词：' + (filter || '无') + '，级别：' + (ONLY_TIER || (CORE_ONLY ? 'core' : '默认')) + '）');
  process.exit(1);
}

if (LIST_ONLY) {
  const byTier = {};
  for (const f of files) (byTier[tierOf(f)] ||= []).push(f);

  console.log('共 ' + files.length + ' / ' + all.length + ' 个用例（按级别）：');
  for (const [tier, list] of Object.entries(byTier)) {
    const kb = list.reduce((s, f) => s + statSync(path.join(ROOT, 'tools', f)).size, 0);
    console.log('');
    console.log('  [' + tier + '] ' + list.length + ' 个  ' + Math.round(kb / 1024) + ' KB'
      + (RUN_BY_DEFAULT[tier] === false ? '   （默认跳过，用 --all 才跑）' : ''));
    for (const f of list) {
      const sup = SUPERSEDED_BY[f];
      console.log('    ' + f + (sup ? '   → 已由 ' + sup + ' 覆盖' : ''));
    }
  }
  process.exit(0);
}

/**
 * 为单个用例分配隔离资源。
 *
 * 每个脚本都会 `rmSync` 自己的数据目录、监听一个端口。
 * 共用 `data-test` 与 9xxx 段端口时，并行执行会互相删数据、抢端口 ——
 * 表现为「单独跑通过、一起跑失败」，且失败原因与被测功能无关。
 *
 * 目录按序号与文件名分配，端口按序号分段：相邻用例相隔 50，
 * 脚本内部的 `+Math.random()*10` 之类的偏移不会越界到邻居。
 */
const RUN_TAG = Date.now().toString(36) + '-' + process.pid;
function isolateFor(file, index) {
  const slug = file.replace(/^check-/, '').replace(/\.js$/, '').replace(/[^a-z0-9-]+/gi, '-');
  return {
    /* 每次运行使用全新目录，避免上次残留数据（部分旧脚本不清理隔离目录） */
    dir: path.join('data-test', RUN_TAG, String(index + 1).padStart(3, '0') + '-' + slug),
    port: String(20000 + index * 50),
  };
}

/*
 * 单个用例的超时档位（毫秒）。
 *
 * 默认 180 秒：绝大多数用例（含大部分浏览器用例）都在 90 秒内结束。
 * 少数重负载用例必须放宽 —— 它们不是「卡死」，而是确实要编译/回归几百份代码：
 *   check-solutions-all 逐题编译 570 份参考答案，check-sandbox* 全量回归 190 题，
 *   check-cc-judge / check-judge-lang 带多轮 5 秒冷却，check-feedback/persistence/phase3
 *   在并发下会叠加等待。硬按 180 秒砍掉它们会得到「退出码 -2 假失败」。
 */
const SLOW_TIMEOUTS = {
  'check-solutions-all.js': 1500000,
  'check-sandbox-all.js': 600000,
  'check-sandbox.js': 420000,
  'check-cc-judge.js': 420000,
  'check-judge-lang.js': 420000,
  'check-feedback.js': 420000,
  'check-persistence.js': 420000,
  'check-phase3.js': 420000,
  'check-draft-matrix.js': 420000,
  'check-result-labels.js': 300000,
  'check-ai-rag.js': 480000,
  'check-ai-warm.js': 480000,
  /* 75 道生成用例 × Python/C/C++ 各自编译运行（225 次），180 秒档位不足 */
  'check-gen-consistency.js': 900000,
};

/** 跑一个脚本，返回结果。 */
function runOne(file, index = 0) {
  return new Promise(resolve => {
    const started = Date.now();
    let out = '';
    let settled = false;

    const spot = isolateFor(file, index);

    const child = spawn(process.execPath, [path.join('tools', file)], {
      cwd: ROOT,
      windowsHide: true,
      env: {
        ...process.env,
        PYEXAM_TEST_MODE: '1',
        /* 数据目录与端口逐用例隔离，脚本缺省仍回退到 data-test / 各自端口 */
        PYEXAM_TEST_DIR: spot.dir,
        PYEXAM_TEST_PORT: spot.port,
        ...(STORE ? { PYEXAM_SUBMISSIONS_STORE: STORE } : {}),
      },
    });

    const finish = (code, note) => {
      if (settled) return;
      settled = true;
      resolve({ file, code, ms: Date.now() - started, out, note });
    };

    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { out += d.toString(); });
    child.on('error', e => finish(-1, '启动失败：' + e.message));
    child.on('close', code => finish(code));

    const timeoutMs = SLOW_TIMEOUTS[file] || 180000;
    setTimeout(() => {
      if (settled) return;
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
      finish(-2, `超时（>${Math.round(timeoutMs / 1000)}s）`);
    }, timeoutMs).unref();
  });
}

/** 从输出里判断有没有明显失败。 */
function looksFailed(r) {
  if (r.code !== 0) return r.note || ('退出码 ' + r.code);
  if (/\bFAIL\b/.test(r.out)) return '输出含 FAIL';
  if (/^\s*✗/m.test(r.out)) return '输出含 ✗';
  if (/"fatal"\s*:/.test(r.out)) return '输出含 fatal';
  return '';
}

console.log('=== 运行 ' + files.length + ' 个用例（并发 ' + JOBS + '）===');
if (filter) console.log('    过滤：' + filter);
console.log('');

const results = [];
let cursor = 0;
let done = 0;

async function worker() {
  while (cursor < files.length) {
    const index = cursor;
    const file = files[cursor];
    cursor += 1;

    /* 序号决定数据目录与端口，必须用取任务时的下标 */
    const r = await runOne(file, index);
    const why = looksFailed(r);
    r.failed = !!why;
    r.why = why;
    results.push(r);

    done += 1;
    const mark = r.failed ? 'FAIL' : 'ok  ';
    const secs = (r.ms / 1000).toFixed(1) + 's';
    console.log('  [' + String(done).padStart(3) + '/' + files.length + '] '
      + mark + ' ' + file.padEnd(36) + secs.padStart(8)
      + (r.failed ? '   ' + why : ''));
  }
}

const started = Date.now();
await Promise.all(Array.from({ length: Math.min(JOBS, files.length) }, worker));

/* ---------------- 汇总 ---------------- */

const failed = results.filter(r => r.failed);
const totalSecs = Math.round((Date.now() - started) / 1000);

console.log('');
console.log('=== 汇总 ===');
console.log('  通过 ' + (results.length - failed.length) + ' / ' + results.length
  + '    耗时 ' + totalSecs + ' 秒');

if (failed.length) {
  console.log('');
  console.log('  失败用例：');
  for (const r of failed) {
    console.log('    · ' + r.file + '   ' + r.why);
    // 把最后几行输出贴出来，省得再单个重跑
    const tail = r.out.trim().split('\n').slice(-6).join('\n');
    if (tail) {
      console.log('      ' + tail.split('\n').join('\n      '));
    }
  }
  process.exitCode = 1;
} else {
  console.log('  全部通过');
}
