/**
 * 反作弊复核工作台回归（模块级，不启动 HTTP 服务）。
 *
 * 覆盖：
 *   ① 聚合：多场考试的 violations 合并、自测卷（unlimited）不参与、已删除账号兜底、
 *      按时间倒序、examOptions 去重排序；
 *   ② 统计与筛选：summary（pending/confirmed/dismissed/byKind）、status/kind/examId/q；
 *   ③ 结论流转：确认/排除必须有依据、空依据拒绝、pending 清除记录、重填覆盖；
 *   ④ 落盘：data/proctor-reviews.json 原子写入、重读后仍生效；
 *   ⑤ 清理：removeExamReviews(examId) 仅删该场考试的记录；
 *   ⑥ 接线：路由注册、权限（监考员可复核、scope 为 exams）、前端视图与样式、删除考试清理。
 * 用法：node tools/check-proctor-review.js
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(tmpdir(), 'judge-proctor-review-'));
/* 必须在动态 import 之前设置：server/config.js 在加载时读取 DATA_DIR */
process.env.PYEXAM_DATA_DIR = tmp;

try {
  const mod = await import(pathToFileURL(path.join(ROOT, 'server', 'proctor-review.js')).href);
  const now = Date.now();
  const users = [
    { id: 'u1', username: 'alice', nickname: '小艾' },
    { id: 'u2', username: 'bob', nickname: '小博' },
  ];
  const exams = [
    {
      id: 'e1', title: '期中考试', status: 'ended', startAt: now - 7200000, endsAt: now - 3600000,
      unlimited: false, submitted: { u1: now - 4000000 },
      violations: {
        u1: [
          { at: now - 5000000, kind: 'geo-anomaly', counted: false, weight: 0 },
          { at: now - 4900000, kind: 'multi-device', counted: true, weight: 1, penalty: 'deduct', points: 5 },
        ],
        u2: [{ at: now - 4800000, kind: 'exit-fullscreen', counted: true, weight: 1 }],
        u3: [{ at: now - 4700000, kind: 'multi-device', counted: false, weight: 0 }],
      },
    },
    {
      id: 'e2', title: '期末考试', status: 'active', startAt: now - 600000, endsAt: now + 3000000,
      unlimited: false, submitted: {},
      violations: { u2: [{ at: now - 100000, kind: 'geo-anomaly', counted: false, weight: 0 }] },
    },
    {
      id: 's1', title: '不限时自测', status: 'active', startAt: now, endsAt: 0,
      unlimited: true, violations: { u1: [{ at: now - 2000, kind: 'geo-anomaly' }] },
    },
  ];

  /* ① 聚合 */
  let q = await mod.buildReviewQueue({ exams, users });
  assert.equal(q.summary.total, 5, '应聚合 5 条线索并排除不限时自测卷');
  assert.equal(q.summary.pending, 5);
  assert.equal(q.summary.confirmed, 0);
  assert.equal(q.items.length, 5);
  assert.equal(q.summary.byKind['geo-anomaly'], 2);
  assert.equal(q.summary.byKind['multi-device'], 2);
  assert.equal(q.summary.byKind['exit-fullscreen'], 1);
  assert.equal(q.items[0].at, now - 100000, '线索按发生时间倒序');
  for (let i = 1; i < q.items.length; i += 1) assert.ok(q.items[i - 1].at >= q.items[i].at, '时间倒序');
  const deleted = q.items.find(item => item.uid === 'u3');
  assert.ok(deleted, '已删除账号的线索仍应保留');
  assert.equal(deleted.nickname, '(已删除账号)');
  assert.equal(deleted.userExists, false);
  const deduct = q.items.find(item => item.kind === 'multi-device' && item.uid === 'u1');
  assert.equal(deduct.penalty, 'deduct');
  assert.equal(deduct.points, 5);
  assert.equal(deduct.counted, true);
  assert.equal(deduct.submitted, true);
  const geo = q.items.find(item => item.kind === 'geo-anomaly' && item.uid === 'u1');
  assert.equal(geo.counted, false);
  assert.equal(geo.status, 'pending');
  assert.equal(geo.review, null);
  assert.ok(q.examOptions.some(o => o.id === 'e1') && q.examOptions.some(o => o.id === 'e2'));
  assert.ok(!q.examOptions.some(o => o.id === 's1'), '不限时自测卷不进入复核');
  assert.equal(q.examOptions[0].id, 'e2', '考试下拉按开始时间倒序');

  /* ② 筛选 */
  assert.equal((await mod.buildReviewQueue({ exams, users, kind: 'geo-anomaly' })).total, 2);
  assert.equal((await mod.buildReviewQueue({ exams, users, examId: 'e2' })).total, 1);
  assert.equal((await mod.buildReviewQueue({ exams, users, q: '小艾' })).total, 2);
  assert.equal((await mod.buildReviewQueue({ exams, users, q: 'bob' })).total, 2);
  assert.equal((await mod.buildReviewQueue({ exams, users, status: 'confirmed' })).total, 0);
  const limited = await mod.buildReviewQueue({ exams, users, limit: 2 });
  assert.equal(limited.items.length, 2);
  assert.equal(limited.total, 5, 'limit 只截断 items，不改变命中总数');

  /* ③ 结论流转 */
  const target = { examId: 'e1', uid: 'u1', kind: 'geo-anomaly', at: now - 5000000 };
  const id = mod.clueId(target.examId, target.uid, target.kind, target.at);
  await assert.rejects(
    () => mod.saveReview({ ...target, status: 'confirmed', note: '   ' }),
    /1～200/, '确认必须填写依据');
  await assert.rejects(
    () => mod.saveReview({ ...target, status: 'dismissed', note: '' }),
    /1～200/, '排除必须填写依据');
  await assert.rejects(
    () => mod.saveReview({ ...target, status: 'other', note: 'x' }),
    /confirmed/, '非法结论应拒绝');
  await assert.rejects(
    () => mod.saveReview({ examId: '', uid: '', kind: '', at: 0, status: 'pending' }),
    /线索标识/, '缺少线索标识应拒绝');

  const saved = await mod.saveReview({ ...target, status: 'confirmed', note: '位置跨城且与另一设备同时在线', actor: '教师甲' });
  assert.equal(saved.status, 'confirmed');
  assert.equal(saved.id, id);
  q = await mod.buildReviewQueue({ exams, users });
  assert.equal(q.summary.confirmed, 1);
  assert.equal(q.summary.pending, 4);
  const hit = q.items.find(item => item.id === id);
  assert.equal(hit.status, 'confirmed');
  assert.equal(hit.review.actor, '教师甲');
  assert.equal(hit.review.note, '位置跨城且与另一设备同时在线');
  assert.ok(hit.review.reviewedAt > 0);
  assert.equal((await mod.buildReviewQueue({ exams, users, status: 'confirmed' })).total, 1);
  assert.equal((await mod.buildReviewQueue({ exams, users, status: 'pending' })).total, 4);

  /* ④ 落盘 */
  assert.ok(existsSync(path.join(tmp, 'proctor-reviews.json')), '复核记录应写入 data/proctor-reviews.json');
  const disk = JSON.parse(readFileSync(path.join(tmp, 'proctor-reviews.json'), 'utf8'));
  assert.equal(disk.version, 1);
  assert.ok(disk.items[id], '磁盘应包含该线索的记录');
  assert.equal(disk.items[id].note, '位置跨城且与另一设备同时在线');

  /* 重新覆盖为排除，再恢复待复核 */
  await mod.saveReview({ ...target, status: 'dismissed', note: '代理出口导致误报', actor: '教师乙' });
  q = await mod.buildReviewQueue({ exams, users });
  assert.equal(q.summary.dismissed, 1);
  assert.equal(q.items.find(item => item.id === id).review.note, '代理出口导致误报');
  await mod.saveReview({ ...target, status: 'pending' });
  q = await mod.buildReviewQueue({ exams, users });
  assert.equal(q.items.find(item => item.id === id).status, 'pending');
  assert.equal(q.summary.confirmed + q.summary.dismissed, 0);
  const afterReset = JSON.parse(readFileSync(path.join(tmp, 'proctor-reviews.json'), 'utf8'));
  assert.ok(!afterReset.items[id], '恢复待复核应删除记录');

  /* ⑤ 删除考试清理 */
  await mod.saveReview({ ...target, status: 'confirmed', note: '确认', actor: '甲' });
  const other = { examId: 'e2', uid: 'u2', kind: 'geo-anomaly', at: now - 100000 };
  await mod.saveReview({ ...other, status: 'dismissed', note: '排除', actor: '甲' });
  assert.equal(await mod.removeExamReviews('e1'), 1);
  q = await mod.buildReviewQueue({ exams, users });
  assert.equal(q.summary.confirmed, 0, 'e1 的确认记录应被清理');
  assert.equal(q.summary.dismissed, 1, '其它考试的记录不受影响');
  assert.equal(await mod.removeExamReviews('e1'), 0, '重复清理应为 0');

  /* ⑥ 接线 */
  const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
  const adminIndex = read('server/routes/admin/index.js');
  assert.ok(adminIndex.includes('createAdminProctorReviewRoutes') && adminIndex.includes('createAdminProctorReviewRoutes($ctx)'),
    '后台路由应注册反作弊复核');
  const routes = read('server/routes/admin/proctor-review.js');
  assert.ok(routes.includes("action !== 'proctor-review'") && routes.includes('buildReviewQueue') && routes.includes('saveReview'));
  assert.ok(routes.includes('线索不存在'), '保存前应校验线索真实存在');
  const perms = read('server/admin-permissions.js');
  assert.ok(perms.includes("'proctor-review': 'exams'"), '复核归属 exams 权限域');
  assert.ok(/function proctorWriteAllowed[\s\S]{0,260}proctor-review/.test(perms), '监考员应可提交复核结论');
  assert.ok(read('server/routes/admin/exams.js').includes('removeExamReviews'), '删除考试应清理复核记录');
  const html = read('public/admin.html');
  assert.ok(html.includes('data-view="proctor"') && html.includes('id="proctorList"')
    && html.includes('id="proctorStatus"'));
  const adminJs = read('public/js/admin.js');
  const proctorView = read('public/js/admin/proctor-review.js');
  assert.ok(proctorView.includes('loadProctorReview') && proctorView.includes('renderProctorReview') && proctorView.includes('submitProctorReview'));
  assert.ok(proctorView.includes('VIOLATION_LABEL'), '线索类型应使用监考事件中文标签');
  assert.ok(adminJs.includes("proctor: ['教学', '异常复核'"), '页面头元信息应包含异常复核');
  assert.ok(adminJs.includes('createProctorReview') && adminJs.includes('proctorView'), 'admin.js 应接入拆分后的复核视图模块');
  const apiJs = read('public/js/api.js');
  assert.ok(apiJs.includes('adminProctorReview') && apiJs.includes('adminProctorDecision'));
  assert.ok(read('public/css/admin.css').includes('.rv-item') && read('public/css/admin.css').includes('.rv-confirm'));

  console.log(JSON.stringify({ ok: true, checks: ['aggregate', 'filters', 'decisions', 'persist', 'cleanup', 'wiring'] }));
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
}
