/**
 * 测试点输入动态生成。
 *
 * 为什么需要它
 * ------------
 * 题库里有的题 limits 写到 10⁵ / 10⁶，但把那种规模的输入直接存进
 * questions.json 会让文件从 56 KB 涨到十几 MB —— 一条 10⁶ 个数字的
 * 用例单条就 7 MB，加载、diff、传输都受不了。
 *
 * 现在题库存的是「生成规则」而不是数据：
 *
 *   { "gen": { "k": "arr", "n": 5000, "lo": -1000, "hi": 1000, "seed": 37 },
 *     "expected": "..." }
 *
 * 判题时按规则现算出输入。同一个规则永远算出同一个输入（见下面的
 * 确定性随机），所以它和写死的用例等价，只是省了体积。
 *
 * 期望输出仍然存着 —— 那部分通常很短（一个数、一行结果），
 * 真正占空间的是输入。
 */

/**
 * 确定性伪随机。
 *
 * 不能用 Math.random()：同一道题重判两次必须拿到同一个输入，
 * 否则判题结果不可复现，出了问题也没法复现。
 *
 * 用线性同余，参数取自 Numerical Recipes。
 */
function makeRandom(seed) {
  let s = (seed || 1) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 把一段模式串反复拼到指定长度。 */
function pattern(text, n) {
  if (!text) return '';
  return text.repeat(Math.ceil(n / text.length)).slice(0, n);
}

/** 生成 n 个整数，落在 [lo, hi]。 */
function numbers(n, lo, hi, rand) {
  const span = hi - lo + 1;
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = lo + Math.floor(rand() * span);
  return out;
}

/* ---------------- 各类生成器 ---------------- */

const BUILDERS = {
  // 每个编号出现两次，两轮顺序相同。
  pairsTwice({ n }) {
    if (!Number.isInteger(n) || n < 2 || n > 100000 || n % 2) throw new Error('配对长度须为 2 到 100000 的偶数');
    const half = Array.from({ length: n / 2 }, (_, i) => i + 1).join(' ');
    return `${n}\n${half} ${half}`;
  },
  /** 单个字符串：k=str, n=长度, p=模式串 */
  str(spec) {
    return pattern(spec.p || 'abcdefghij', spec.n || 100);
  },

  /** 回文串：k=pal, n=长度 */
  pal(spec) {
    const n = spec.n || 100;
    const half = pattern(spec.p || 'abcdefghij', Math.ceil(n / 2));
    const mid = n % 2 ? 'x' : '';
    return half + mid + [...half].reverse().join('').slice(0, Math.floor(n / 2));
  },

  /** 两行：字符串 + 字符。k=sc, n=长度, p=模式串, c=字符 */
  sc(spec) {
    return pattern(spec.p || 'abcdefghij', spec.n || 100) + '\n' + (spec.c || 'a');
  },

  /** 两行：文本 + 子串。k=two, n=长度, p=模式串, m=第二行长度 */
  two(spec) {
    return pattern(spec.p || 'abcdefghij', spec.n || 100) + '\n'
      + pattern(spec.q || 'abc', spec.m || 10);
  },

  /** 一个整数后跟一行数组。k=arr */
  arr(spec) {
    const rand = makeRandom(spec.seed);
    const n = spec.n || 100;
    const nums = numbers(n, spec.lo ?? -1000, spec.hi ?? 1000, rand);
    return `${n}\n${nums.join(' ')}`;
  },

  /** 一个整数后跟一行数组，但数组是 1..n 里挖掉一个。k=missing */
  missing(spec) {
    const n = spec.n || 100;
    const all = [];
    for (let i = 1; i <= n; i++) all.push(i);
    all.splice(Math.floor(n / 2), 1);
    return `${n}\n${all.join(' ')}`;
  },

  /** 第一行 n，第二行数组。k=rot。右移量用 spec.shift —— spec.k 是生成器类型，不能复用。 */
  rot(spec) {
    const rand = makeRandom(spec.seed);
    const n = spec.n || 100;
    const shift = spec.shift ?? 1;
    return `${n} ${shift}\n${numbers(n, spec.lo ?? -1000, spec.hi ?? 1000, rand).join(' ')}`;
  },

  /** 第一行 n，第二行数组，第三行 l r。k=slice */
  slice(spec) {
    const rand = makeRandom(spec.seed);
    const n = spec.n || 100;
    const l = spec.l ?? 1;
    const r = spec.r ?? n;
    return `${n}\n${numbers(n, spec.lo ?? -1000, spec.hi ?? 1000, rand).join(' ')}\n${l} ${r}`;
  },

  /** 第一行 n q，第二行数组，之后 q 行查询。k=query */
  query(spec) {
    const rand = makeRandom(spec.seed);
    const n = spec.n || 100;
    const q = spec.q ?? 10;
    const lines = [`${n} ${q}`, numbers(n, spec.lo ?? -1000, spec.hi ?? 1000, rand).join(' ')];
    for (let i = 0; i < q; i++) {
      const l = 1 + (i % n);
      const r = Math.min(n, l + (spec.width ?? 50));
      lines.push(`${l} ${r}`);
    }
    return lines.join('\n');
  },

  /**
   * 两个数组：第一行 m n，第二行 m 个数，第三行 n 个数。k=pair
   *
   * overlap=true 时两个数组取自同一取值范围（用来制造大量公共元素），
   * 否则第二个数组整体偏移，交集接近空 —— 这两种情况都要测。
   */
  pair(spec) {
    const rand = makeRandom(spec.seed);
    const m = spec.m ?? 100;
    const n = spec.n ?? 100;
    const lo = spec.lo ?? -1000;
    const hi = spec.hi ?? 1000;
    const a = numbers(m, lo, hi, rand);
    const b = spec.overlap === false
      ? numbers(n, hi + 1, hi * 2 + 1, rand)
      : numbers(n, lo, hi, rand);
    return `${m} ${n}\n${a.join(' ')}\n${b.join(' ')}`;
  },

  /**
   * 第一行 n target，第二行数组。k=nt
   *
   * 用于「两数之和」这类要求**唯一解**的题。
   *
   * 随机撒值会造出多组解 —— 题面写着「保证恰好一组解」，
   * 数据却有好几组时，不同实现会返回不同的合法答案，
   * 判题就会把正确代码判成 WA（实测 C 版返回 6 41160、
   * Python 版返回 1355 1929，两者都满足 a+b=target）。
   *
   * 构造方式：除两个特制位置外，所有值都取 target 以上。
   * 这样任意两个普通值之和 > target，普通值加特制值也 > target，
   * 唯一的解只能来自那两个特制位置。
   */
  nt(spec) {
    const rand = makeRandom(spec.seed);
    const n = spec.n || 100;
    const target = spec.target ?? 1000;

    // 两个特制值：x 与 target - x，都放在 target 以下
    const x = 1 + Math.floor(rand() * Math.max(1, Math.floor(target / 2) - 1));
    const y = target - x;

    // 其余值取 target 以上，保证任何组合都超不过
    const lo = target + 1;
    const hi = target * 2;
    const a = numbers(n, lo, hi, rand);

    // 把两个特制值塞到随机位置
    const i = Math.floor(rand() * n);
    let j = Math.floor(rand() * n);
    if (j === i) j = (i + 1) % n;
    a[i] = x;
    a[j] = y;

    return `${n} ${target}\n${a.join(' ')}`;
  },

  /**
   * 两行字符串，且保证同构。k=twostr
   *
   * 生成方式：随机源串，再按同一张映射表替换字节，
   * 这样两串必然同构，可以稳定测到大长度的正确分支。
   */
  twostr(spec) {
    const rand = makeRandom(spec.seed);
    const n = spec.n || 100;
    const alphabet = (spec.p || 'abcdefghij').split('');
    const mapped = alphabet.map(() => alphabet[Math.floor(rand() * alphabet.length)]);
    let s = '';
    let t = '';
    for (let i = 0; i < n; i++) {
      const k = Math.floor(rand() * alphabet.length);
      s += alphabet[k];
      t += mapped[k];
    }
    return `${s}\n${t}`;
  },
};

/**
 * 把一条测试点展开成实际输入。
 *
 * 没有 `gen` 字段的就是普通写死的用例，原样返回 `input`。
 *
 * @param {{input?:string, gen?:object}} test
 * @returns {string}
 */
export function expandTest(test) {
  if (!test) return '';
  if (!test.gen) return String(test.input ?? '');

  const spec = test.gen;
  const build = BUILDERS[spec.k];
  if (!build) {
    // 规则写错不该让判题静默用空输入 —— 那会把「全错」伪装成「答案不对」
    throw new Error(`未知的测试点生成器：${spec.k}`);
  }
  return build(spec);
}

/**
 * 给前端展示用的简短描述。
 *
 * 直接显示 5000 个数字没有意义，展示「规则」反而更能说明这个测试点在测什么。
 */
export function describeTest(test) {
  if (!test || !test.gen) return '';
  const g = test.gen;

  switch (g.k) {
    case 'str': return `长度 ${g.n} 的字符串`;
    case 'pal': return `长度 ${g.n} 的回文`;
    case 'sc': return `长度 ${g.n} 的字符串 + 目标字符`;
    case 'two': return `长度 ${g.n} 的文本 + 待查子串`;
    case 'arr': return `${g.n} 个整数`;
    case 'pairsTwice': return `${g.n / 2} 对交错编号`;
    case 'missing': return `1..${g.n} 中缺一个数`;
    case 'rot': return `${g.n} 个整数，右移 ${g.shift ?? 1} 位`;
    case 'slice': return `${g.n} 个整数，翻转 [${g.l ?? 1}, ${g.r ?? g.n}]`;
    case 'query': return `${g.n} 个整数 + ${g.q ?? 10} 次区间查询`;
    case 'pair': return `${g.m ?? 100} + ${g.n ?? 100} 个整数${g.overlap === false ? '（不重叠）' : ''}`;
    case 'nt': return `${g.n} 个整数，目标值 ${g.target ?? 0}`;
    case 'twostr': return `长度 ${g.n} 的同构字符串对`;
    default: return '自动生成';
  }
}
