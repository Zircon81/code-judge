/**
 * 考试界面投屏（学生屏幕共享的最近一帧）。
 *
 * 只保留每位考生最近一帧 JPEG，存内存不写盘，供监考端按需拉取查看；
 * 考试结束或清理时释放。每帧压缩后通常几十 KB，避免把整段视频/音频留在服务端。
 * 服务重启后由考生端下一次上传重新填充。
 */

import { SCREEN } from './config.js';

/** 单帧大小上限、过期时间与尺寸上限见 config.js SCREEN。 */
export const MAX_SCREEN_BYTES = SCREEN.maxBytes;
const KEEP_MS = SCREEN.keepMs;

const store = new Map(); // examId -> Map<uid, {buffer, mime, at, width, height}>

function sweep(examMap, now) {
  for (const [uid, frame] of examMap) {
    if (now - frame.at > KEEP_MS) examMap.delete(uid);
  }
}

/** 保存一帧投屏画面。返回元数据（不含二进制）。 */
export function putScreen({
  examId, uid, buffer, mime = 'image/jpeg', width = 0, height = 0,
}, now = Date.now()) {
  if (!examId || !uid || !buffer || !buffer.length) return null;
  if (store.size > SCREEN.maxExamEntries) {
    for (const [id, map] of store) {
      sweep(map, now);
      if (!map.size) store.delete(id);
    }
  }
  let examMap = store.get(examId);
  if (!examMap) store.set(examId, examMap = new Map());
  sweep(examMap, now);
  const frame = {
    buffer,
    mime,
    at: now,
    width: Math.max(0, Math.min(SCREEN.maxDimension, Math.floor(Number(width) || 0))),
    height: Math.max(0, Math.min(SCREEN.maxDimension, Math.floor(Number(height) || 0))),
  };
  examMap.set(uid, frame);
  return { at: frame.at, width: frame.width, height: frame.height, size: buffer.length };
}

/** 某场考试所有考生的投屏元数据：uid -> { at, width, height }。 */
export function screenForExam(examId, now = Date.now()) {
  const out = new Map();
  const examMap = store.get(examId);
  if (!examMap) return out;
  sweep(examMap, now);
  if (!examMap.size) {
    store.delete(examId);
    return out;
  }
  for (const [uid, frame] of examMap) {
    out.set(uid, { at: frame.at, width: frame.width, height: frame.height });
  }
  return out;
}

/** 取某位考生的最近一帧画面。 */
export function getScreen(examId, uid, now = Date.now()) {
  const examMap = store.get(examId);
  if (!examMap) return null;
  const frame = examMap.get(String(uid || ''));
  if (!frame) return null;
  if (now - frame.at > KEEP_MS) {
    examMap.delete(String(uid || ''));
    return null;
  }
  return frame;
}

/** 清空某场考试（或不传时全部）的投屏帧。 */
export function clearExamScreen(examId = '') {
  if (!examId) { store.clear(); return; }
  store.delete(examId);
}

/** 当前保留的考试与帧数量（测试/诊断用）。 */
export function screenStats() {
  let frames = 0;
  for (const map of store.values()) frames += map.size;
  return { exams: store.size, frames };
}
