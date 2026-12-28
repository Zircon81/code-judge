/**
 * 生成多模态题目导入评测集（题面截图 + 期望字段）。
 *
 * 素材取自真实题库：按 public/js/statement.js 的分段规则渲染题面，
 * 用无头浏览器截图，并生成压缩、倾斜、深色、低分辨率、轻模糊等变体，
 * 用于评测「图片批量识题（OCR + draft 字段拆分）」的准确率。
 *
 * 产物：tools/eval/mm-import/images/*.jpg 与 manifest.json
 * 用法：node tools/build-mm-import-eval.js
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { statementParts } from '../public/js/statement.js';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tools', 'eval', 'mm-import');
const IMAGES = path.join(OUT, 'images');
const escape = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const BASE = ['b10', 's02', 'l01', 'd01', 'adv01', 'dp01', 'gr01', 'sz05', 'tr01', 'co01'];
const VARIANTS = {
  clean: { quality: 92, scale: 1.5 },
  compressed: { quality: 40, scale: 1.3, only: ['s02', 'dp01'] },
  rotated: { quality: 88, scale: 1.3, css: 'body{padding:46px 26px;overflow:hidden}.sheet{transform:rotate(1.8deg)}', only: ['l01', 'gr01'] },
  dark: { quality: 88, scale: 1.3, dark: true, only: ['d01', 'tr01'] },
  small: { quality: 66, scale: 1, width: 600, only: ['adv01', 'co01'] },
  blur: { quality: 85, scale: 1.4, css: '.sheet{filter:blur(.7px)}', only: ['b10', 'sz05'] },
};

function html(q, parts, variant) {
  const paragraphs = parts.body.split(/\n{2,}/).map(p => `<p>${escape(p)}</p>`).join('\n');
  const extras = [
    parts.model ? `<h2>建模要求</h2><p>${escape(parts.model)}</p>` : '',
    parts.explanation ? `<h2>样例说明</h2><p>${escape(parts.explanation)}</p>` : '',
  ].join('\n');
  const dark = variant.dark;
  const colors = dark
    ? 'body{background:#0f1118;color:#e7e9f2}.sheet{background:#181b26}h1{color:#fff}h2{color:#9fb4ff}pre{background:#0d0f15;color:#e7e9f2}'
    : 'body{background:#fff;color:#15171c}.sheet{background:#fff}h1{color:#111}h2{color:#1b2a6b}pre{background:#f4f5f8}';
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
body{margin:0;font-family:"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",SimSun,sans-serif;font-size:17px;line-height:1.65}
.sheet{width:${variant.width || 880}px;margin:0 auto;padding:36px 44px}
h1{font-size:26px;margin:0 0 16px;font-weight:700}
h2{font-size:19px;margin:22px 0 6px;font-weight:700}
p{margin:0 0 10px;white-space:pre-wrap}
pre{margin:0 0 10px;border-radius:6px;padding:10px 12px;white-space:pre-wrap;font-family:Consolas,"Courier New",monospace;font-size:15px;line-height:1.5}
.samples{display:flex;gap:18px}.samples>div{flex:1;min-width:0}
${colors}
${variant.css || ''}
</style></head><body><main class="sheet">
<h1>${escape(q.title)}</h1>
<h2>题目描述</h2>
${paragraphs}
<h2>输入格式</h2><p>${escape(q.inputFormat)}</p>
<h2>输出格式</h2><p>${escape(q.outputFormat)}</p>
<h2>数据范围</h2><p>${escape(q.limits)}</p>
<div class="samples"><div><h2>样例输入</h2><pre>${escape(q.sampleInput)}</pre></div><div><h2>样例输出</h2><pre>${escape(q.sampleOutput)}</pre></div></div>
${extras}
</main></body></html>`;
}

const questions = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const byId = new Map(questions.map(q => [q.id, q]));
fs.rmSync(IMAGES, { recursive: true, force: true });
fs.mkdirSync(IMAGES, { recursive: true });

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
const samples = [];
try {
  for (const id of BASE) {
    const q = byId.get(id);
    if (!q) throw Error('缺少评测题目 ' + id);
    const parts = statementParts(q.description);
    const expected = {
      title: q.title,
      description: parts.body + (parts.explanation ? '\n\n**样例说明**：' + parts.explanation : ''),
      inputFormat: q.inputFormat,
      outputFormat: q.outputFormat,
      limits: q.limits,
      sampleInput: q.sampleInput,
      sampleOutput: q.sampleOutput,
    };
    for (const [name, v] of Object.entries(VARIANTS)) {
      if (v.only && !v.only.includes(id)) continue;
      const page = await browser.newPage();
      await page.setViewport({ width: v.width || 960, height: 800, deviceScaleFactor: v.scale });
      await page.setContent(html(q, parts, v), { waitUntil: 'load' });
      const file = `${id}-${name}.jpg`;
      const buffer = await page.screenshot({ type: 'jpeg', quality: v.quality, fullPage: true });
      await page.close();
      fs.writeFileSync(path.join(IMAGES, file), buffer);
      samples.push({
        id: `${id}-${name}`,
        questionId: id,
        variant: name,
        image: 'images/' + file,
        bytes: buffer.length,
        expected,
      });
      if (buffer.length * 1.37 > 1000000) throw Error('图片超过 1MB base64 上限：' + file);
    }
  }
} finally {
  await browser.close();
}

const manifest = {
  version: 1,
  generatedAt: new Date().toISOString(),
  generator: 'tools/build-mm-import-eval.js',
  note: '题面渲染自真实题库（按 statement.js 分段），变体用于模拟压缩、倾斜、深色、低分辨率与轻模糊截图。',
  variants: Object.keys(VARIANTS),
  samples,
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('生成 ' + samples.length + ' 个评测样本，图片目录：' + path.relative(ROOT, IMAGES));
console.table(samples.map(s => ({ 样本: s.id, 变体: s.variant, 大小KB: Math.round(s.bytes / 1024) })));
