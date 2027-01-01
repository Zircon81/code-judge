/**
 * 考试界面投屏（学生端）。
 *
 * 通过浏览器屏幕共享（getDisplayMedia）捕获考生当前屏幕，约每 2.2 秒压缩一帧
 * JPEG（最大宽度 480）上传到服务端内存，供监考端实时查看。不上传音频，
 * 不录制文件；考试结束、交卷或离开考试时立即停止并释放媒体轨道。
 *
 * 浏览器要求 getDisplayMedia 必须由用户手势触发，因此由「进入考试 / 开启投屏」
 * 按钮点击时调用；用户拒绝或环境不支持时不影响考试，只提示可重新开启。
 */
import { uploadExamScreen } from './api.js';
import { CONFIG } from './config.js';

const FRAME_INTERVAL_MS = CONFIG.screenIntervalMs;
const MAX_FRAME_WIDTH = CONFIG.screenMaxWidth;
const JPEG_QUALITY = CONFIG.screenJpegQuality;

export function createExamScreen({ examId, sessionId, onState }) {
  let state = 'idle';
  let stopped = true;
  let stream = null;
  let video = null;
  let canvas = null;
  let timer = null;
  let uploading = false;
  let requestToken = 0;

  const notify = (next, info = {}) => {
    state = next;
    try { onState?.(next, info); } catch { /* 回调异常不影响投屏 */ }
  };

  function cleanup() {
    if (timer) { clearInterval(timer); timer = null; }
    if (video) {
      try { video.pause(); } catch { /* ignore */ }
      try { video.srcObject = null; } catch { /* ignore */ }
      video = null;
    }
    if (stream) {
      try { stream.getTracks().forEach(track => track.stop()); } catch { /* ignore */ }
      stream = null;
    }
    canvas = null;
    uploading = false;
  }

  function stopInternal(reason) {
    requestToken += 1;
    cleanup();
    stopped = true;
    if (reason) notify(reason);
  }

  function capture() {
    if (stopped || uploading || !video || !canvas) return;
    const vw = video.videoWidth || 0;
    const vh = video.videoHeight || 0;
    if (!vw || !vh || video.readyState < 2) return;
    const scale = Math.min(1, MAX_FRAME_WIDTH / vw);
    const w = Math.max(1, Math.round(vw * scale));
    const h = Math.max(1, Math.round(vh * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    try { ctx.drawImage(video, 0, 0, w, h); } catch { return; }
    uploading = true;
    try {
      canvas.toBlob(async blob => {
        try {
          if (blob && !stopped) await uploadExamScreen({ examId, sessionId, blob, width: w, height: h });
        } finally {
          uploading = false;
        }
      }, 'image/jpeg', JPEG_QUALITY);
    } catch {
      uploading = false;
    }
  }

  async function start() {
    if (!stopped && (state === 'live' || state === 'requesting')) return state === 'live';
    stopped = false;
    const token = ++requestToken;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      stopped = true;
      notify('blocked', { reason: 'unsupported' });
      return false;
    }
    notify('requesting');
    let media = null;
    try {
      media = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 2, max: 4 }, width: { max: 1280 }, height: { max: 800 } },
        audio: false,
      });
    } catch (error) {
      if (token === requestToken) {
        stopped = true;
        notify('blocked', { reason: error?.name || 'denied' });
      }
      return false;
    }
    if (token !== requestToken || !media) {
      try { media?.getTracks().forEach(track => track.stop()); } catch { /* ignore */ }
      return false;
    }
    stream = media;
    const track = media.getVideoTracks?.()[0];
    if (track) {
      track.addEventListener('ended', () => {
        if (token === requestToken) stopInternal('ended');
      });
    }
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = media;
    try { await video.play(); } catch { /* 等 loadedmetadata 后 capture 会重试 */ }
    if (token !== requestToken) {
      cleanup();
      return false;
    }
    canvas = document.createElement('canvas');
    notify('live');
    capture();
    timer = setInterval(capture, FRAME_INTERVAL_MS);
    return true;
  }

  return {
    get state() { return state; },
    get sharing() { return state === 'live'; },
    start,
    stop() { stopInternal(null); },
    async restart() {
      stopInternal(null);
      return start();
    },
  };
}
