import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

try {
  await import('node:sqlite');
} catch (error) {
  if (error.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw error;
  console.log('Skipping SQLite integration test on this Node.js version.');
  process.exit(0);
}

const tempRoot = path.resolve(os.tmpdir());
const dataDir = await mkdtemp(path.join(tempRoot, 'code-judge-optimizations-'));
let base;
let child;
let logs = '';

async function call(route, { token, body, method = body === undefined ? 'GET' : 'POST' } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + '/api' + route, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

async function start() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env, PORT: String(port), HOST: '127.0.0.1', HTTPS: '0',
      PYEXAM_DATA_DIR: dataDir, PYEXAM_SUBMISSIONS_STORE: 'sqlite', PYEXAM_DISABLE_DOCKER: '1',
      ADMIN_PASSWORD: 'test-admin-pass',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  for (let attempt = 0; attempt < 80 && child.exitCode === null; attempt++) {
    const health = await call('/health').catch(() => null);
    if (health?.status === 200) return;
    await delay(100);
  }
  assert.fail('Test server did not start: ' + logs);
}

async function stop() {
  if (child?.exitCode !== null) return;
  const closed = once(child, 'exit');
  child.kill();
  await closed;
}

try {
  const now = Date.now() - 600000;
  const past = Array.from({ length: 520 }, (_, i) => ({
    id: `legacy-${i}`, userId: 'archived', questionId: 'lock-test', ts: now - i,
    passed: 1, total: 1, all: true, code: 'print(1)',
  }));
  const original = {
    id: 'lock-test', title: 'Original version', score: 12, topic: 'basics', published: true,
    sampleInput: '1', sampleOutput: '2',
    tests: [{ input: '1', expected: '2' }, { input: '3', expected: '4' }],
  };
  const practice = { ...original, id: 'practice-test', title: 'Practice version' };
  await writeFile(path.join(dataDir, 'submissions.json'), JSON.stringify(past));
  await writeFile(path.join(dataDir, 'questions.json'), JSON.stringify([original, practice]));
  await start();

  const login = () => call('/auth/login', { body: { username: 'administrator', password: 'test-admin-pass' } });
  const admin = (await login()).data.token;
  const signup = username => call('/auth/register', { body: { username, password: 'test-student-pass' } });
  const student = (await signup('snapshot-student')).data;
  const studentToken = student.token;
  const outsider = (await signup('outside-student')).data.token;
  const oldPage = await call(`/admin/submissions?offset=510&since=${now - 519}&until=${now + 1}&questionId=lock-test`, { token: admin });
  assert.equal(oldPage.data.length, 10);
  assert.equal(oldPage.data[9].id, 'legacy-519');
  assert.equal(oldPage.data[9].hasCode, true);
  assert.equal('code' in oldPage.data[9], false);

  const started = await call('/exam/start', {
    token: admin, body: { questionIds: [original.id], participants: [student.user.id], language: 'python' },
  });
  assert.equal(started.status, 200);
  const exam = started.data.exam;
  assert.equal(exam.hasQuestionSnapshot, true);
  assert.equal('questionSnapshot' in exam, false);
  assert.equal((await call('/admin/questions/' + original.id, {
    token: admin, method: 'PUT',
    body: { title: 'Updated version', score: 99, published: false, tests: [{ input: '1', expected: '999' }] },
  })).status, 200);
  const listed = await call('/questions?examId=' + exam.id, { token: studentToken });
  assert.equal(listed.data[0].title, original.title);
  assert.equal(listed.data[0].score, original.score);
  assert.deepEqual(listed.data[0].tests, []);
  const current = await call('/mode', { token: studentToken });
  assert.equal('questionSnapshot' in current.data.exam, false);
  const examDetail = await call('/admin/exams/' + exam.id, { token: admin });
  assert.equal(examDetail.data.questions[0].title, original.title);

  const progressId = randomBytes(16).toString('hex');
  const validCode = 'from time import sleep\nsleep(0.45)\nprint(int(input()) + 1)';
  const response = call('/judge', {
    token: studentToken, body: { code: validCode, questionId: original.id, language: 'python', progressId },
  });
  let progress;
  for (let attempt = 0; attempt < 12; attempt++) {
    const polled = await call('/judge/progress/' + progressId, { token: studentToken });
    if (polled.data.phase === 'running') {
      progress = polled.data;
      break;
    }
    await delay(70);
  }
  assert.equal(progress?.total, original.tests.length);
  assert.deepEqual(Object.keys(progress).sort(), ['index', 'phase', 'total']);
  const liveStatus = await call('/admin/judge-status', { token: admin });
  assert.equal(liveStatus.data.queue.active, 1);
  assert.equal((await call('/judge/progress/' + progressId, { token: outsider })).status, 404);
  assert.equal((await response).data.score, original.score);
  assert.equal((await call('/judge/progress/' + progressId, { token: studentToken })).status, 404);

  const system = (await call('/admin/system', { token: admin })).data.judge;
  assert.deepEqual(system.languageStatus.map(language => language.id), ['python', 'c', 'cpp']);
  assert.equal(system.queue.active, 0);
  const finish = await call('/exam/finish', { token: studentToken, method: 'POST' });
  assert.equal(finish.data.summary.total, original.score);
  const practiceResult = await call('/judge', {
    token: studentToken,
    body: { code: 'print(int(input()) + 1)', questionId: practice.id, language: 'python' },
  });
  assert.equal(practiceResult.data.all, true);
  const backup = await call('/admin/backup', { token: admin });
  const archived = JSON.parse(backup.data.files['submissions.json']);
  assert.equal(archived.length, 521);
  assert.equal(archived[0].id, practiceResult.data.record.id);
  assert.equal(JSON.parse(await readFile(path.join(dataDir, 'submissions.json'), 'utf8')).length, 520);
  assert.equal((await call('/submissions/legacy-519', { token: admin, method: 'DELETE' })).status, 200);
  await stop();
  await start();
  const restartedAdmin = (await login()).data.token;
  const reloaded = await call('/admin/backup', { token: restartedAdmin });
  assert.equal(JSON.parse(reloaded.data.files['submissions.json']).length, 520);
  assert.equal((await call('/submissions/legacy-519', { token: restartedAdmin })).status, 404);
  console.log('Exam snapshots, isolated progress and persistent SQLite migration passed.');
} finally {
  await stop();
  if (path.dirname(path.resolve(dataDir)) === tempRoot && path.basename(dataDir).startsWith('code-judge-optimizations-')) {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 4 });
  }
}
