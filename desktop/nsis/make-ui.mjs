// Builds desktop/nsis/modern_codejudge.exe from NSIS Modern UI (modern.exe):
// - dialog 105 (wizard frame) enlarged to 448 x 300 DLU with inner page 412 x 198
// - header icon control replaced with the full-width banner bitmap (id 1046)
// - dialogs 103 (directory) and 106 (install files) rescaled to 412 x 198 DLU
// All patches happen in place inside the existing DIALOGEX templates, so every
// standard NSIS/MUI dialog stays available for `ChangeUI all`.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const source = process.argv[2] || join(process.env.LOCALAPPDATA || '', 'tauri', 'NSIS-3.13', 'Contrib', 'UIs', 'modern.exe');
const target = join(dir, 'modern_codejudge.exe');
if (!existsSync(source)) {
  console.error(`未找到 NSIS UI 模板：${source}`);
  process.exit(1);
}
const raw = readFileSync(source);

function readSzOrOrd(buf, off) {
  const w = buf.readUInt16LE(off);
  if (w === 0xffff) return [buf.readUInt16LE(off + 2), off + 4];
  if (w === 0) return [null, off + 2];
  let end = off;
  while (buf.readUInt16LE(end) !== 0) end += 2;
  return [buf.toString('utf16le', off, end), end + 2];
}

function parseDialogAt(buf, base) {
  if (buf.readUInt16LE(base) !== 1 || buf.readUInt16LE(base + 2) !== 0xffff) return null;
  const count = buf.readUInt16LE(base + 16);
  if (count > 64) return null;
  const rect = [buf.readInt16LE(base + 18), buf.readInt16LE(base + 20), buf.readInt16LE(base + 22), buf.readInt16LE(base + 24)];
  let off = base + 26;
  for (let n = 0; n < 3; n += 1) [, off] = readSzOrOrd(buf, off);
  const style = buf.readUInt32LE(base + 12);
  if (style & 0x40) {
    off += 6;
    [, off] = readSzOrOrd(buf, off);
  }
  const items = {};
  for (let i = 0; i < count; i += 1) {
    if (off + 24 > buf.length) return null;
    const item = {
      base: off - base,
      style: buf.readUInt32LE(off + 8),
      x: buf.readInt16LE(off + 12),
      y: buf.readInt16LE(off + 14),
      cx: buf.readInt16LE(off + 16),
      cy: buf.readInt16LE(off + 18),
      id: buf.readUInt32LE(off + 20),
    };
    off += 24;
    [, off] = readSzOrOrd(buf, off);
    [, off] = readSzOrOrd(buf, off);
    if (off + 2 > buf.length) return null;
    const extra = buf.readUInt16LE(off);
    off += 2 + extra;
    items[item.id] = item;
  }
  return { base, rect, count, items, length: off - base };
}

function findDialog(rect, mustHave, itemCount) {
  for (let i = 0; i + 64 <= raw.length; i += 2) {
    if (raw.readUInt16LE(i) !== 1 || raw.readUInt16LE(i + 2) !== 0xffff) continue;
    const parsed = parseDialogAt(raw, i);
    if (!parsed) continue;
    if (parsed.rect[2] !== rect[0] || parsed.rect[3] !== rect[1]) continue;
    if (itemCount && parsed.count !== itemCount) continue;
    if (mustHave.every(id => parsed.items[id])) return parsed;
  }
  throw new Error(`无法在 ${source} 中定位 ${rect.join('x')} 对话框模板`);
}

const buf = Buffer.from(raw);
function patchDialog(dialog, patch) {
  const base = dialog.base;
  patch(buf, base, dialog);
}

// ---------------------------------------------------------------- dialog 105
const main = findDialog([331, 222], [1018, 1037, 1038, 1039, 1044, 1045, 1034, 1036, 1256, 1028, 1035, 1, 2, 3], 14);
const W = 448;
const H = 300;
patchDialog(main, (out, base) => {
  out.writeInt16LE(W, base + 22);
  out.writeInt16LE(H, base + 24);
  const set = (id, x, y, cx, cy) => {
    const item = main.items[id];
    if (!item) throw new Error('dialog 105 missing control ' + id);
    const at = base + item.base;
    out.writeInt16LE(x, at + 12);
    out.writeInt16LE(y, at + 14);
    out.writeInt16LE(cx, at + 16);
    out.writeInt16LE(cy, at + 18);
  };
  // Turn the small header icon into the banner bitmap control expected by MUI header images.
  const icon = base + main.items[1039].base;
  out.writeUInt32LE(0x5000000e, icon + 8); // WS_CHILD | WS_VISIBLE | SS_BITMAP
  out.writeUInt32LE(1046, icon + 20);
  set(1044, 0, 0, W, H - 29);          // page background panel
  set(1034, 0, 0, W, 48);              // white header background
  set(1037, 132, 8, W - 140, 12);      // page title
  set(1038, 138, 23, W - 148, 20);     // page subtitle
  set(1036, 0, 48, W, 1);              // header separator
  set(1018, 18, 60, W - 36, 198);      // inner page area (412 x 198 DLU)
  set(1256, 7, H - 34, W - 14, 9);     // footer text (Unicode)
  set(1028, 7, H - 34, W - 14, 9);     // footer text (ANSI)
  set(1045, 0, H - 29, W, 1);
  set(1035, 7, H - 29, W - 16, 1);
  const btnW = 54;
  const btnH = 14;
  const btnY = H - 21;
  const x2 = W - 18 - btnW;
  const x1 = x2 - btnW - 8;
  const x0 = x1 - btnW - 8;
  set(3, x0, btnY, btnW, btnH);
  set(1, x1, btnY, btnW, btnH);
  set(2, x2, btnY, btnW, btnH);
  const banner = base + main.items[1039].base;
  out.writeInt16LE(0, banner + 12);
  out.writeInt16LE(0, banner + 14);
  out.writeInt16LE(126, banner + 16);
  out.writeInt16LE(48, banner + 18);
});

// ---------------------------------------------------------------- dialog 103
// Directory page: built-in dialog 300 x 140 -> 412 x 198, controls scaled uniformly.
const dirDlg = findDialog([300, 140], [1006, 1019, 1001, 1020, 1023, 1024], 7);
patchDialog(dirDlg, (out, base, dlg) => {
  const sx = 412 / 300;
  const sy = 198 / 140;
  out.writeInt16LE(412, base + 22);
  out.writeInt16LE(198, base + 24);
  for (const item of Object.values(dlg.items)) {
    const at = base + item.base;
    out.writeInt16LE(Math.round(item.x * sx), at + 12);
    out.writeInt16LE(Math.round(item.y * sy), at + 14);
    out.writeInt16LE(Math.round(item.cx * sx), at + 16);
    out.writeInt16LE(Math.round(item.cy * sy), at + 18);
  }
  // Keep the space summary aligned to the right side of the larger page.
  const put = (id, x, y, cx, cy) => {
    const at = base + dlg.items[id].base;
    out.writeInt16LE(x, at + 12);
    out.writeInt16LE(y, at + 14);
    out.writeInt16LE(cx, at + 16);
    out.writeInt16LE(cy, at + 18);
  };
  put(1006, 0, 0, 412, 52);
  put(1020, 0, 58, 412, 74);
  put(1019, 14, 88, 292, 13);
  put(1001, 313, 84, 84, 22);
  put(1023, 0, 144, 260, 12);
  put(1024, 0, 160, 260, 12);
  put(1008, 280, 142, 132, 30);
});

// ---------------------------------------------------------------- dialog 106
// Install-files progress page: 300 x 140 -> 412 x 198.
const instDlg = findDialog([300, 140], [1004, 1006, 1016], 4);
patchDialog(instDlg, (out, base, dlg) => {
  const sx = 412 / 300;
  const sy = 198 / 140;
  out.writeInt16LE(412, base + 22);
  out.writeInt16LE(198, base + 24);
  for (const item of Object.values(dlg.items)) {
    const at = base + item.base;
    out.writeInt16LE(Math.round(item.x * sx), at + 12);
    out.writeInt16LE(Math.round(item.y * sy), at + 14);
    out.writeInt16LE(Math.round(item.cx * sx), at + 16);
    out.writeInt16LE(Math.round(item.cy * sy), at + 18);
  }
  const put = (id, x, y, cx, cy) => {
    const at = base + dlg.items[id].base;
    out.writeInt16LE(x, at + 12);
    out.writeInt16LE(y, at + 14);
    out.writeInt16LE(cx, at + 16);
    out.writeInt16LE(cy, at + 18);
  };
  put(1006, 0, 0, 412, 14);
  put(1004, 0, 14, 412, 16);
  put(1016, 0, 36, 412, 154);
  put(1027, 326, 16, 86, 16);
});

writeFileSync(target, buf);
console.log(`generated ${target} (dialog 448x300 DLU, inner 412x198 DLU, directory/progress rescaled)`);
