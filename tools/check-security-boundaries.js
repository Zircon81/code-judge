import assert from 'node:assert/strict';
import { createGate } from '../server/gate.js';
import { toCsv } from '../server/exam.js';
import { availableLanguages, prepare, detectLocalToolchain } from '../server/runtime.js';

process.env.PYEXAM_DISABLE_DOCKER = '1';
const languages = await availableLanguages();
const toolchain = detectLocalToolchain();
for (const id of ['c', 'cpp']) {
  /* 没有 Docker 时：本机 JobRunner + 编译器在就仍可判，否则必须 503 */
  const expected = Boolean(toolchain.jobrunner && toolchain[id]);
  assert.equal(languages.find(language => language.id === id)?.ready, expected);
  if (expected) {
    const prepared = await prepare(id, 'int main() { return 0; }');
    assert.ok(prepared);
    await prepared.cleanup();
  } else {
    await assert.rejects(prepare(id, 'int main() { return 0; }'), { status: 503 });
  }
}

assert.equal(toCsv(['text', 'number'], [['=1+1', -2], ['  +3', 4]]),
  "\uFEFFtext,number\r\n'=1+1,-2\r\n'  +3,4\r\n");

const gate = createGate(1, { maxPending: 1, waitMs: 30, perKey: 1 });
let release;
const first = gate.run(() => new Promise(resolve => { release = resolve; }), { key: 'student-a' });
const task = () => assert.fail('A rejected task must not execute');
await assert.rejects(gate.run(task, { key: 'student-a' }), { status: 429 });
const timed = gate.run(task, { key: 'student-b' });
assert.equal(gate.pending, 1);
await assert.rejects(gate.run(task, { key: 'student-c' }), { status: 429 });
await assert.rejects(timed, { status: 503 });
assert.equal(gate.pending, 0);

const controller = new AbortController();
const disconnected = gate.run(task, { key: 'student-b', signal: controller.signal });
const reason = new Error('Connection closed');
controller.abort(reason);
await assert.rejects(disconnected, error => error === reason);

const second = gate.run(() => 'completed', { key: 'student-b' });
release();
await first;
assert.equal(await second, 'completed');
assert.equal(gate.active, 0);
assert.equal(gate.pending, 0);
console.log('C/C++ Docker requirement, CSV text escaping and queue limits passed.');
