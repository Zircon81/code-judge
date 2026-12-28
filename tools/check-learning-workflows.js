import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const tempRoot = path.resolve(os.tmpdir());
const directory = await mkdtemp(path.join(tempRoot, 'code-judge-learning-'));
let child;
let base;
let logs = '';
const password = 'learning-test-pass';

async function checkBrowser(admin, student) {
  let puppeteer;
  let search = process.cwd();
  for (let i = 0; i < 6 && !puppeteer; i++) {
    try { puppeteer = createRequire(path.join(search, 'package.json'))('puppeteer'); } catch { /* 上一级 */ }
    search = path.dirname(search);
  }
  assert.ok(puppeteer, 'Puppeteer is required when running the browser check');
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  try {
    const teacher = await browser.newPage();
    await teacher.setViewport({ width: 1440, height: 1000 });
    await teacher.evaluateOnNewDocument(value => sessionStorage.setItem('pyexam_token', value), admin);
    await teacher.goto(base + '/admin.html#exams', { waitUntil: 'domcontentloaded' });
    await teacher.waitForFunction(() => [...document.querySelectorAll('#examTable button')].some(button => button.textContent === '成绩'));
    await teacher.evaluate(() => [...document.querySelectorAll('#examTable button')]
      .find(button => button.textContent === '成绩').click());
    await teacher.waitForFunction(() => {
      const detail = document.getElementById('examDetail');
      return detail.textContent.includes('考后学情报告') && detail.textContent.includes('修正预期输出')
        && Boolean(detail.querySelector('table'));
    });
    await teacher.click('.nav-item[data-view="edit"]');
    await teacher.waitForFunction(() => document.getElementById('editTests').value.includes('expected'));
    await teacher.waitForFunction(() => document.getElementById('editReference').value.includes('input'));
    await teacher.click('#editValidate');
    await teacher.waitForFunction(() => document.getElementById('editStatus').textContent.includes('全部通过'));

    const learner = await browser.newPage();
    await learner.setViewport({ width: 1440, height: 1000 });
    await learner.evaluateOnNewDocument(value => sessionStorage.setItem('pyexam_token', value), student);
    await learner.goto(base + '/', { waitUntil: 'domcontentloaded' });
    if (await learner.$('#termsGate:not([hidden])')) {
      await learner.click('#termsAgree');
      await learner.click('#termsAccept');
    }
    await learner.waitForSelector('#studyBtn:not([hidden])');
    await learner.click('#studyBtn');
    await learner.waitForFunction(() => {
      const content = document.getElementById('studyBody').textContent;
      return content.includes('到期复习') && content.includes('follow-b') && content.includes('最小规模');
    });
    console.log('Administrator report and acceptance UI, plus student review UI, passed.');
  } finally {
    await browser.close();
  }
}

async function call(route, { token, method, body } = {}) {
  const response = await fetch(base + '/api' + route, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const json = response.headers.get('content-type')?.includes('application/json');
  return { status: response.status, data: json ? JSON.parse(text) : text };
}

async function job(result, token) {
  assert.equal(result.status, 202, JSON.stringify(result.data));
  for (let attempt = 0; attempt < 140; attempt++) {
    const checked = await call('/admin/judge-jobs/' + result.data.id, { token });
    assert.equal(checked.status, 200);
    if (checked.data.status === 'done') return checked.data.result;
    assert.notEqual(checked.data.status, 'failed', checked.data.error);
    await delay(75);
  }
  assert.fail('Background judge job timed out');
}

function question(id, topic, expected, score = 10) {
  return {
    id, topic, chapter: topic, title: id, level: '简单', score, published: true,
    sampleInput: '2', sampleOutput: String(expected), tests: [{ input: '2', expected: String(expected) }],
  };
}

try {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  base = 'http://127.0.0.1:' + port;
  const questions = [
    question('exam-q', '算法', 4, 20),
    question('exam-follow', '算法', 3),
    question('wrong-a', '基础', 3),
    question('follow-a', '基础', 3),
    question('wrong-b', '序列', 3),
    question('follow-b', '序列', 3),
    question('new-wrong', '其它', 3),
  ];
  const solutions = Object.fromEntries(questions.map(q => [q.id, { python: {
    code: 'print(int(input()) + ' + (q.id === 'exam-q' ? '2' : '1') + ')',
  } }]));
  await writeFile(path.join(directory, 'questions.json'), JSON.stringify(questions));
  await writeFile(path.join(directory, 'solutions.json'), JSON.stringify(solutions));
  child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(port), HTTPS: '0',
      ADMIN_PASSWORD: password, PYEXAM_DATA_DIR: directory, PYEXAM_SUBMISSIONS_STORE: 'json',
      PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  let ready = false;
  for (let attempt = 0; attempt < 80 && child.exitCode === null; attempt++) {
    const result = await call('/health').catch(() => null);
    if (result?.status === 200) { ready = true; break; }
    await delay(100);
  }
  assert.ok(ready, logs);
  const admin = (await call('/auth/login', { body: { username: 'administrator', password } })).data.token;
  const student = (await call('/auth/register', { body: { username: 'learning-student', password } })).data;
  const token = student.token;
  assert.ok(admin && token);
  assert.equal((await call('/admin/questions/exam-q/validate', { token, body: {} })).status, 403);

  const invalid = await job(await call('/admin/questions/exam-q/validate', {
    token: admin, body: { language: 'python', save: true, patch: { sampleOutput: '999' } },
  }), admin);
  assert.equal(invalid.ok, false);
  assert.match(invalid.checks[0].error, /公开样例/);
  assert.equal((await call('/questions/exam-q', { token: admin })).data.sampleOutput, '4');
  const rejectedExam = await job(await call('/admin/exams/validate-publish', {
    token: admin, body: { title: 'invalid', language: 'c', questionIds: ['exam-q'] },
  }), admin);
  assert.equal(rejectedExam.ok, false);
  assert.equal((await call('/exam/list', { token: admin })).data.length, 0);

  const published = await job(await call('/admin/exams/validate-publish', {
    token: admin, body: { title: '学习测试', language: 'python', questionIds: ['exam-q'], participants: [student.user.id] },
  }), admin);
  assert.equal(published.ok, true);
  const id = published.exam.id;
  const result = await call('/judge', {
    token, body: { questionId: 'exam-q', code: 'print(int(input()) + 1)', language: 'python' },
  });
  assert.equal(result.data.all, false);
  const during = await call('/admin/exams/' + id + '/learning-report', { token: admin });
  assert.equal(during.status, 409);
  assert.equal((await call('/mistakes', { token })).status, 403);
  assert.equal((await call('/admin/exams/' + id + '/rejudge', {
    token: admin, body: { questionId: 'exam-q', reason: '拟更正输出' },
  })).status, 409);
  assert.equal((await call('/exam/finish', { token, method: 'POST' })).data.summary.score, 0);

  const report = await call('/exam/result?examId=' + id, { token });
  assert.equal(report.data.report.reasons.WA, 1);
  assert.equal(report.data.report.practice[0].id, 'exam-follow');
  const csv = await call('/admin/exams/' + id + '/learning-report', { token: admin });
  assert.equal(csv.status, 200);
  assert.match(csv.data, /答案错误 1/);

  assert.equal((await call('/admin/solutions/exam-q', {
    token: admin, method: 'PUT', body: { code: 'print(int(input()) + 1)', language: 'python' },
  })).status, 200);
  const saved = await job(await call('/admin/questions/exam-q/validate', {
    token: admin, body: { save: true, patch: { score: 100, tests: [{ input: '2', expected: '3' }] } },
  }), admin);
  assert.equal(saved.ok, true);
  const rejudged = await job(await call('/admin/exams/' + id + '/rejudge', {
    token: admin, body: { questionId: 'exam-q', reason: '修正预期输出' },
  }), admin);
  assert.equal(rejudged.ok, true);
  assert.equal(rejudged.event.changes[0].original.score, 0);
  assert.equal(rejudged.event.changes[0].after.score, 20);
  const finalReport = await call('/admin/exams/' + id + '/results', { token: admin });
  assert.equal(finalReport.data.rows[0].score, 20);
  assert.equal(finalReport.data.rejudgeHistory[0].reason, '修正预期输出');
  assert.equal(finalReport.data.report.questions[0].passed, 1);

  const day = 86400000;
  const history = [
    ['follow-a', true, 1], ['wrong-b', true, 4], ['wrong-a', true, 5],
    ['wrong-b', false, 6], ['wrong-a', false, 7],
  ].map(([questionId, all, age], index) => ({
    id: 'history-' + index, userId: student.user.id, questionId, all,
    ts: Date.now() - age * day, total: 1, passed: all ? 1 : 0, verdict: all ? 'AC' : 'WA',
  }));
  await writeFile(path.join(directory, 'submissions.json'), JSON.stringify(history));
  assert.equal((await call('/judge', { token, body: { questionId: 'new-wrong', code: 'print(0)' } })).data.all, false);
  const savedReason = await call('/mistakes/wrong-b', { token, method: 'PATCH', body: { reason: 'boundary' } });
  assert.equal(savedReason.data.reason, 'boundary');
  const reviews = (await call('/mistakes', { token })).data.reviews;
  assert.equal(reviews.find(row => row.questionId === 'wrong-a').state, 'mastered');
  const due = reviews.find(row => row.questionId === 'wrong-b');
  assert.equal(due.state, 'due');
  assert.equal(due.followUpId, 'follow-b');
  assert.equal(due.reason, 'boundary');
  assert.match(due.focus, /最小规模/);
  assert.equal(reviews.find(row => row.questionId === 'new-wrong').state, 'correction');
  console.log('Validated publishing, exam reports, rejudge audit and scheduled reviews passed.');
  if (process.env.PYEXAM_BROWSER_CHECK === '1') await checkBrowser(admin, token);
} finally {
  if (child && child.exitCode === null) {
    const ended = once(child, 'exit');
    child.kill();
    await ended;
  }
  if (path.dirname(path.resolve(directory)) === tempRoot && path.basename(directory).startsWith('code-judge-learning-')) {
    await rm(directory, { recursive: true, force: true, maxRetries: 4 });
  }
}
