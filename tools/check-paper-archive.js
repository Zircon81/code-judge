/**
 * 卷子存档。
 *
 * 验四件事：
 *   ① 存了能列出来
 *   ② 带 id 再存是**更新**，不是新增一条
 *   ③ 只能动自己的
 *   ④ 删掉之后就没了
 *
 * 第 ② 条最容易写错：如果每次保存都新建，学生按两次「存档」
 * 就会得到两套一模一样的卷子，列表很快没法看。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6580 + Math.floor(Math.random() * 60));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  const alt = path.join(ROOT, 'data', f);
  const from = fs.existsSync(src) ? src : alt;
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(DATA_TEST, f));
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

async function api(token, pathname, body, method) {
  const res = await fetch(BASE + pathname, {
    method: method || (body ? 'POST' : 'GET'),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = {};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const reg = async name => (await api(null, '/api/auth/register', {
    username: name, password: 'pass1234',
  })).data?.token;

  const alice = await reg('arch_a_' + Math.random().toString(36).slice(2, 6));
  const bob = await reg('arch_b_' + Math.random().toString(36).slice(2, 6));

  /* 先组一套卷子，拿它的题号 */
  const paper = await api(alice, '/api/practice/paper', { mode: 'mock', size: 6 });
  const ids = (paper.data?.questions || []).map(q => q.id);

  /*
   * 先真做对一道，用来验 passedCount。
   *
   * 光验「字段是数字」没意义 —— 全 0 也是数字。
   * 要确认服务端是真的按提交记录算出来的。
   */
  const sol = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));
  const firstId = ids[0];
  const solvedCode = sol[firstId]?.python?.code;
  if (solvedCode) {
    await api(alice, '/api/judge', { questionId: firstId, code: solvedCode, language: 'python' });
  }

  /* ① 保存 + 列出 */
  const saved = await api(alice, '/api/practice/save', { name: '期中考前练', ids, mode: 'mock' });
  const list1 = await api(alice, '/api/practice/saved');

  const firstRow = Array.isArray(list1.data) ? list1.data[0] : null;

  out.create = {
    ok: saved.data?.ok,
    id: saved.data?.paper?.id,
    name: saved.data?.paper?.name,
    count: Array.isArray(list1.data) ? list1.data.length : -1,
    // 服务端算的进度：做过 1 道，所以是 1 / 6
    total: firstRow?.total,
    passedCount: firstRow?.passedCount,
  };

  /* ② 带 id 再存 = 更新 */
  const again = await api(alice, '/api/practice/save', {
    id: saved.data?.paper?.id,
    name: '期中考前练（改）',
    ids,
    mode: 'mock',
  });
  const list2 = await api(alice, '/api/practice/saved');

  out.update = {
    ok: again.data?.ok,
    sameId: again.data?.paper?.id === saved.data?.paper?.id,
    nameChanged: again.data?.paper?.name === '期中考前练（改）',
    count: Array.isArray(list2.data) ? list2.data.length : -1,
  };

  /* ③ 隔离：bob 看不到 alice 的 */
  const bobList = await api(bob, '/api/practice/saved');
  const bobDelete = await api(bob, '/api/practice/save?id=' + saved.data?.paper?.id, null, 'DELETE');

  out.isolation = {
    bobCount: Array.isArray(bobList.data) ? bobList.data.length : -1,
    /* 删别人的应该 404，而不是真删掉 */
    bobDeleteStatus: bobDelete.status,
    aliceStillThere: (await api(alice, '/api/practice/saved')).data?.length,
  };

  /* ④ 删除 */
  const del = await api(alice, '/api/practice/save?id=' + saved.data?.paper?.id, null, 'DELETE');
  const after = await api(alice, '/api/practice/saved');

  out.remove = {
    ok: del.data?.ok,
    count: Array.isArray(after.data) ? after.data.length : -1,
  };

  /* 空卷子应该被拒 */
  const empty = await api(alice, '/api/practice/save', { name: '空', ids: [] });
  out.empty = { status: empty.status };

  out.verdict = {
    createWorks: out.create.ok === true && out.create.count === 1 && out.create.name === '期中考前练',

    /* 进度由服务端算：做对 1 道就应该是 1 / 6，而且换设备也对 */
    progressFromServer: out.create.total === 6 && out.create.passedCount === 1,
    updateInPlace: out.update.ok === true
      && out.update.sameId
      && out.update.nameChanged
      && out.update.count === 1,
    isolated: out.isolation.bobCount === 0
      && out.isolation.bobDeleteStatus === 404
      && out.isolation.aliceStillThere === 1,
    deleteWorks: out.remove.ok === true && out.remove.count === 0,
    rejectsEmpty: out.empty.status === 400,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
