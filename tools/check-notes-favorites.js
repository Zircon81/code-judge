/**
 * 笔记 / 题解 / 收藏 / 性能画像。
 *
 * 四个功能一起验，因为它们都是「每题一份个人数据」，共用同一套隔离规则。
 *
 * 重点验两条容易写错的：
 *   · 笔记清空要**删掉整条记录**，不是留一个空壳
 *   · 收藏是 **toggle**，重复调用要能来回切
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7080 + Math.floor(Math.random() * 40));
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

  const reg = async n => (await api(null, '/api/auth/register', {
    username: n + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
  })).data?.token;

  const alice = await reg('nf_a_');
  const bob = await reg('nf_b_');

  /* ---- 笔记 / 题解 ---- */

  const save1 = await api(alice, '/api/notes', {
    questionId: 'b01',
    note: '第一次写反了 a-b',
    solution: '读入两个数相加，注意用 long',
  });
  const get1 = await api(alice, '/api/notes/b01');
  const all1 = await api(alice, '/api/notes');

  /* 只改笔记，题解应保持不变 */
  await api(alice, '/api/notes', { questionId: 'b01', note: '改一下措辞' });
  const get2 = await api(alice, '/api/notes/b01');

  /* 清空 → 记录消失 */
  await api(alice, '/api/notes', { questionId: 'b01', note: '', solution: '' });
  const all2 = await api(alice, '/api/notes');

  /* 隔离 */
  const bobNotes = await api(bob, '/api/notes');

  out.notes = {
    saveOk: save1.data?.ok,
    roundTrip: get1.data?.note === '第一次写反了 a-b'
      && get1.data?.solution === '读入两个数相加，注意用 long',
    listed: !!(all1.data && all1.data.b01),
    partialKeepsOther: get2.data?.note === '改一下措辞'
      && get2.data?.solution === '读入两个数相加，注意用 long',
    clearedAway: !(all2.data && all2.data.b01),
    bobIsolated: Object.keys(bobNotes.data || {}).length === 0,
  };

  /* ---- 收藏 ---- */

  const fav1 = await api(alice, '/api/favorites', { questionId: 'b01' });
  const fav2 = await api(alice, '/api/favorites', { questionId: 'b05' });
  const favList = await api(alice, '/api/favorites');
  const fav3 = await api(alice, '/api/favorites', { questionId: 'b01' });   // 再点一次 = 取消
  const favList2 = await api(alice, '/api/favorites');

  out.favorites = {
    toggledOn: fav1.data?.favorited === true,
    countGrows: fav2.data?.count === 2,
    listed: Array.isArray(favList.data) && favList.data.length === 2,
    toggledOff: fav3.data?.favorited === false,
    countDrops: favList2.data?.length === 1,
  };

  /*
   * 多个不同题号并发收藏：服务端读改写整份 favorites.json 必须串行，
   * 否则后写的会覆盖先写的，最终只留下最后一题。
   */
  const burstIds = ['b06', 'b07', 'b08', 'b09', 'b10'];
  const burst = await Promise.all(burstIds.map(questionId => api(alice, '/api/favorites', { questionId })));
  const burstList = await api(alice, '/api/favorites');
  out.favoriteBurst = {
    ok: burst.every(r => r.status === 200 && r.data?.favorited === true),
    count: Array.isArray(burstList.data) ? burstList.data.length : 0,
    allPresent: burstIds.every(id => Array.isArray(burstList.data) && burstList.data.includes(id)),
  };

  /* ---- 性能画像 ---- */

  const sol = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));
  const profile = await api(alice, '/api/practice/profile', {
    questionId: 'b01',
    code: sol.b01.python.code,
    language: 'python',
  });

  const pts = profile.data?.points || [];

  out.profile = {
    status: profile.status,
    count: pts.length,
    /* 按规模升序 */
    sorted: pts.every((p, i) => i === 0 || pts[i - 1].size <= p.size),
    hasSizes: pts.every(p => typeof p.size === 'number' && p.size > 0),
    everyPointHasMs: pts.every(p => typeof p.ms === 'number'),
  };

  out.verdict = {
    notesWork: Object.values(out.notes).every(Boolean),
    favoritesToggle: Object.values(out.favorites).every(Boolean),
    favoritesConcurrent: out.favoriteBurst?.ok === true && out.favoriteBurst?.count === 6
      && out.favoriteBurst?.allPresent === true,
    profileWorks: out.profile.status === 200
      && out.profile.count >= 2
      && out.profile.sorted
      && out.profile.hasSizes
      && out.profile.everyPointHasMs,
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
