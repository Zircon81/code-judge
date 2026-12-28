/**
 * 文本水印（零宽字符）。
 *
 * 解决的问题：加密挡不住「学生看到自己的题目 → 截图/复制 → 发给别人」。
 * 水印不做拦截，只做**溯源** —— 泄露出去的内容里带着一个
 * 看不见的账号指纹，能还原出「这份是从谁那里流出的」。
 *
 * 编码：
 *   U+200B（零宽空格）  = 0
 *   U+200C（零宽非连接） = 1
 *   U+200D（零宽连接）  = 定界符
 *
 * 一段水印是 `200D + 32 个 bit + 200D`，载荷是 userId 的 sha256 前 8 个 hex。
 * 不用原始 userId：万一带宽很短的 id 被还原，也没有额外信息量，
 * 而哈希能让「拿到水印但不知道账号表」的人无法反查。
 *
 * 为什么是 32 位：8 个 hex 的碰撞概率在几千人的规模下可以忽略，
 * 而 32 个零宽字符只占 32 个 UTF-16 单元（约 64 字节），看不出来。
 */
import { createHash } from 'node:crypto';

const ZERO = '\u200B';
const ONE = '\u200C';
const MARK = '\u200D';

/** 一段水印的 bit 位数（8 个 hex = 32 bit）。 */
const BITS = 32;

/** 文本里插几处。多点冗余 —— 部分截图也能还原出完整指纹。 */
const COPIES = 3;

/** userId → 32 位指纹（hex 字符串，8 位）。 */
export function fingerprint(userId) {
  if (!userId) return '';
  return createHash('sha256')
    .update('wm:' + String(userId))
    .digest('hex')
    .slice(0, BITS / 4);
}

/** 把 8 位 hex 转成零宽字符串。 */
function encodeBits(hex) {
  let out = '';
  for (const ch of hex) {
    const v = parseInt(ch, 16);
    /* 每个 hex 是 4 bit，高位在前 */
    for (let b = 3; b >= 0; b--) {
      out += (v >> b) & 1 ? ONE : ZERO;
    }
  }
  return MARK + out + MARK;
}

/**
 * 给文本嵌水印。
 *
 * 均匀插 ${COPIES} 处。太短的文本（< 24 字）只插一处 ——
 * 一句话里塞三处水印，字符间隔会密到影响正常阅读的排版算法。
 *
 * @param {string} text
 * @param {string} userId
 * @returns {string}
 */
export function embed(text, userId) {
  const src = String(text ?? '');
  const fp = fingerprint(userId);
  if (!src || !fp) return src;

  const mark = encodeBits(fp);

  /* 太短就别插了：水印比正文还长没有意义 */
  if (src.length < 8) return src + mark;

  /*
   * 份数按长度分档。
   *
   * 一份水印是 34 个零宽字符 —— 固定插三份的话，一段 35 字的题干
   * 会有 74% 是水印（虽然看不见，但复制出来的字符串会长得莫名其妙）。
   */
  const copies = src.length >= 120 ? COPIES : src.length >= 40 ? 2 : 1;
  const step = Math.floor(src.length / (copies + 1));
  if (step < 4) return src + mark;

  /*
   * 计算插入点。
   *
   * 不能插在两个星号之间。
   *
   * 题面用两个星号包住文字表示加粗。要是在那两个星号中间塞一个
   * 零宽字符，就变成「星号、零宽、星号」，`md.js` 里那条匹配加粗的
   * 正则再也认不出来，学生看到的是原样的星号，像排版坏了。
   *
   * 插在加粗文字的**中间**是安全的 —— 那条正则的内容部分是
   * 「非星号、非换行」，零宽字符能匹配进去。
   * 所以只需要避开星号与星号之间的那个缝隙。
   *
   * 反引号同理保守跳过，代价只是水印位置偏几个字符。
   */
  const isSafe = (at) => {
    if (at <= 0 || at >= src.length) return false;
    const before = src[at - 1];
    const after = src[at];
    /* 落在 `**` 的两个星号中间 */
    if (before === '*' && after === '*') return false;
    if (/[\ud800-\udbff]/.test(before) && /[\udc00-\udfff]/.test(after)) return false;
    return true;
  };

  /** 从 at 往右找最近的可用位置；找不到就放弃这一份。 */
  const nearestSafe = (at) => {
    for (let d = 0; d < 16; d++) {
      if (isSafe(at + d)) return at + d;
      if (isSafe(at - d)) return at - d;
    }
    return -1;
  };

  const spots = [];
  for (let i = 0; i < copies; i++) {
    const at = nearestSafe(step * (i + 1));
    if (at > 0 && !spots.includes(at)) spots.push(at);
  }

  /* 一个安全位置都没找到（正文全是标记），退回末尾追加 */
  if (!spots.length) return src + mark;

  let out = '';
  let prev = 0;
  for (const at of spots.sort((a, b) => a - b)) {
    out += src.slice(prev, at) + mark;
    prev = at;
  }
  out += src.slice(prev);

  return out;
}

/**
 * 从文本里抽出所有水印指纹。
 *
 * @returns {string[]} 去重后的 8 位 hex 列表
 */
export function extract(text) {
  return inspect(text).map(item => item.fp);
}

export function inspect(text) {
  const src = String(text ?? '');
  const found = new Map();
  let line = 1, pos = 0;

  /* 定界符之间只允许零宽 0/1 */
  const re = new RegExp(MARK + '([\\u200B\\u200C]{' + BITS + '})' + MARK, 'g');
  let m;

  while ((m = re.exec(src)) !== null) {
    let hex = '';
    for (let i = 0; i < BITS; i += 4) {
      let v = 0;
      for (let b = 0; b < 4; b++) {
        v = (v << 1) | (m[1][i + b] === ONE ? 1 : 0);
      }
      hex += v.toString(16);
    }
    while (pos < m.index) if (src[pos++] === '\n') line++;
    const item = found.get(hex) || { fp: hex, copies: 0, lines: [] };
    item.copies++;
    if (item.lines.at(-1) !== line) item.lines.push(line);
    found.set(hex, item);
  }

  return [...found.values()];
}

/** 去掉所有水印，还原成干净文本（导出给老师看时用）。 */
export function strip(text) {
  const src = String(text ?? '');
  return src
    .replace(new RegExp(MARK + '[\\u200B\\u200C]*' + MARK, 'g'), '')
    .replace(new RegExp('[' + ZERO + ONE + MARK + ']', 'g'), '');
}

/**
 * 在一个班级/全部用户里反查指纹属于谁。
 *
 * @param {string[]} fps extract() 的结果
 * @param {object[]} users [{ id, username, nickname }]
 * @returns {Array<{fp:string, user:object|null}>}
 */
export function resolve(fps, users = []) {
  const byFp = new Map();
  for (const u of users) {
    const fp = fingerprint(u.id);
    if (fp) {
      if (!byFp.has(fp)) byFp.set(fp, []);
      byFp.get(fp).push(u);
    }
  }

  return (fps || []).flatMap(fp => (byFp.get(fp) || [null]).map(user => ({ fp, user })));
}
