/**
 * 自动组卷。
 *
 * 用途：练习之后想自测，但不能由管理员提前排好时间窗 —— 那要等。
 * 这里按固定规则从题库里现抽一套卷子。
 *
 * 规则
 * ----
 *   ① 40% 是学生做过的题（巩固），60% 是没做过的题（迁移）
 *   ② 难度 简单 30% / 中等 40% / 困难 30%
 *   ③ 只从「学过的专题」里出题 —— 没学过的知识点考了也没意义
 *
 * 「学过」的判定
 * --------------
 * 学生在某个专题里做过至少一道题，就算这个专题学过。
 * 比「按顺序解锁」宽松，因为练习本来就允许跳着做。
 *
 * 关于取整
 * --------
 * 10 道题按 30/40/30 分是 3/4/3，能整除；但 7 道题就是 2.1/2.8/2.1，
 * 直接四舍五入会得到 2/3/2 = 7 ✓，可 5 道题会得到 2/2/2 = 6 ✗。
 * 所以用「最大余数法」分配，保证总数一定对得上。
 *
 * 抽题用确定性随机（传入 seed），测试可以复现。
 */

/**
 * 按比例分配整数配额，保证总和等于 total。
 *
 * @param {number} total 总份数
 * @param {number[]} weights 各份的比例（和为 1 最好，不为 1 也按比例处理）
 * @returns {number[]} 每份的整数配额
 */
export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map(w => (w / sum) * total);
  const base = raw.map(Math.floor);
  let left = total - base.reduce((a, b) => a + b, 0);

  // 余数大的先补，直到分完
  const order = raw
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);

  for (let k = 0; k < order.length && left > 0; k++) {
    base[order[k].i] += 1;
    left -= 1;
  }

  // 万一还有剩余（浮点误差导致），从第一个开始补
  let i = 0;
  while (left > 0) {
    base[i % base.length] += 1;
    left -= 1;
    i += 1;
  }

  return base;
}

/** 确定性伪随机，保证同样的 seed 抽出同样的卷子。 */
function makeRandom(seed) {
  let s = (seed || 1) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 洗牌（Fisher-Yates），用传入的随机源。 */
function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const LEVELS = ['简单', '中等', '困难'];

/**
 * 各难度的经验耗时（分钟）。
 *
 * 用来给学生一个「这套卷子大概要做多久」的预期。
 * 数字来自常见机考节奏：简单题读题加编码 5 分钟，中等 10 分钟，
 * 困难 20 分钟（含调试）。不追求精确，只求量级对。
 */
const LEVEL_MINUTES = { 简单: 5, 中等: 10, 困难: 20 };

/** 一套卷子的预计耗时（分钟）。 */
export function estimateMinutes(questions = []) {
  return questions.reduce((sum, q) => sum + (LEVEL_MINUTES[q.level] || 10), 0);
}

/**
 * 非近期题在前、近期题在后，各自内部打乱。
 *
 * 自测卷和真题卷共用 —— 「刚做完的题别立刻又出」对两种卷子都成立。
 */
function orderFor(arr, rand, recent) {
  if (!recent || !recent.size) return shuffle(arr, rand);
  return [
    ...shuffle(arr.filter(q => !recent.has(q.id)), rand),
    ...shuffle(arr.filter(q => recent.has(q.id)), rand),
  ];
}

/**
 * 从候选里按专题**加权轮转**取 n 个。
 *
 * 等权时退化为普通轮转：一套卷子不会全来自同一个专题。
 *
 * 传入 weightOf 后变成「按需分配」—— 权重高的专题会被更早、
 * 更频繁地抽到。权重怎么算由调用方决定（薄弱专题、久未复习的专题），
 * 这里只负责「已取次数 / 权重」最小的那个优先。
 *
 * 这个比值等价于「实际出现频率追着目标频率跑」，
 * 比直接按权重乘积分配更平滑：权重 4 的专题不会一次吃掉全部名额。
 *
 * @param {Array} cands
 * @param {number} n
 * @param {(topic:string)=>number} [weightOf]
 */
function pickBalanced(cands, n, weightOf = null) {
  if (n <= 0 || !cands.length) return [];

  const byTopic = new Map();
  for (const q of cands) {
    if (!byTopic.has(q.topic)) byTopic.set(q.topic, []);
    byTopic.get(q.topic).push(q);
  }

  const keys = [...byTopic.keys()];
  const cursor = new Map(keys.map(k => [k, 0]));
  const taken = new Map(keys.map(k => [k, 0]));
  const out = [];

  while (out.length < n) {
    let best = null;
    let bestScore = Infinity;

    for (const k of keys) {
      const arr = byTopic.get(k);
      const c = cursor.get(k);
      if (c >= arr.length) continue;   // 这个专题没题了

      const w = weightOf ? Math.max(0.01, Number(weightOf(k)) || 1) : 1;

      /*
       * (已取 + 1) / 权重 —— 越小越该取。
       *
       * 用 +1 而不是直接用「已取 / 权重」，是因为后者在刚开始时
       * 全是 0/4 = 0、0/1 = 0，比值相等，权重完全不起作用，
       * 谁在遍历顺序里靠前谁先被选中（实测弱项一道都抽不到）。
       *
       * 加了 1 之后：权重 4 的首轮得分 0.25，权重 1 的得 1.0，
       * 弱项明显靠前；等权时退化为「取得少的先取」，也就是普通轮转。
       */
      const score = (taken.get(k) + 1) / w;

      if (score < bestScore) {
        bestScore = score;
        best = k;
      }
    }

    if (!best) break;
    out.push(byTopic.get(best)[cursor.get(best)]);
    cursor.set(best, cursor.get(best) + 1);
    taken.set(best, taken.get(best) + 1);
  }

  return out;
}

/**
 * 专题权重：越薄弱、越久没碰，权重越高。
 *
 * 权重范围 1 ~ 4：
 *   1  全对且刚练过
 *   4  全错且两周没碰
 *
 * 不做归一化，因为它是相对值 —— 直接喂给 pickBalanced 的比值比较。
 *
 * @param {object} topicStats { [topic]: { attempts, failed, lastTs } }
 * @param {number} [now]
 */
function topicWeights(topicStats, now = Date.now()) {
  return topic => {
    const s = topicStats && topicStats[topic];
    if (!s || !s.attempts) return 1;
    if(Number.isFinite(s.masteryProbability))return 1+2.5*(1-Math.max(0,Math.min(1,s.masteryProbability)));

    // 错题率：全错算 1，全对算 0
    const failRate = Math.min(1, Math.max(0, (s.failed || 0) / s.attempts));

    // 久未练习：两周没碰就加到满，避免「弱项一直弱」和「强项一直强」
    const days = s.lastTs ? Math.max(0, (now - s.lastTs) / 86400000) : 30;
    const stale = Math.min(1, days / 14);

    return 1 + failRate * 2 + stale;
  };
}

/**
 * 难度曲线的排序规则。
 *
 * gradient  由易到难 —— 真实机考的形状，前面快速拿分
 * wave      易中难中易 —— 中途遇到最难的，后面还有简单题回血
 * random    打散（默认）—— 避免简单题全堆在前面
 */
function arrangeByCurve(list, curve, rand) {
  if (curve === 'gradient') {
    return list.slice().sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || (a.difficulty ?? 0) - (b.difficulty ?? 0));
  }
  if (curve === 'wave') {
    /*
     * 单峰形状：易(前一半) → 中(前一半) → 全部困难 → 中(后一半) → 易(后一半)。
     *
     * 和 gradient 的区别是「难的在中间而不是末尾」：
     * 做完最难的题还剩简单题可以回血，不会在最后卡住交不了卷。
     * 自测时这种形状更不容易中途放弃。
     */
    const easy = list.filter(q => q.level === '简单');
    const mid = list.filter(q => q.level === '中等');
    const hard = list.filter(q => q.level === '困难');

    const out = [];
    const halfE = Math.ceil(easy.length / 2);
    const halfM = Math.ceil(mid.length / 2);

    out.push(...easy.slice(0, halfE));
    out.push(...mid.slice(0, halfM));
    out.push(...hard);
    out.push(...mid.slice(halfM));
    out.push(...easy.slice(halfE));
    return out;
  }
  return shuffle(list, rand);
}
const LEVEL_WEIGHT = [0.3, 0.4, 0.3];

/** 做过 40%、没做过 60% —— 保证两者都有，别全出成一种。 */
const SEEN_WEIGHT = 0.4;

/**
 * 组一份自测卷。
 *
 * @param {object} opts
 * @param {Array} opts.questions      全部题目（含 topic / level / published）
 * @param {Set<string>} opts.seenIds  学生做过的题号
 * @param {number} [opts.size=10]     题目数量
 * @param {string[]} [opts.topics]    限定专题；省略则用「已学专题」
 * @param {Set<string>} [opts.recentIds] 最近刚做过的题 —— 排到候选末尾，优先不出
 * @param {string} [opts.curve]       'random'（默认）/ 'gradient' / 'wave'
 * @param {number} [opts.seed]        随机种子，便于复现
 * @returns {{questionIds:string[], stats:object, warnings:string[]}}
 */
/**
 * 按用户选的难度过滤候选。
 *
 * 空数组 = 三档都要，原样返回。
 *
 * 过滤后可能不够题（比如只勾「困难」，题库只有 15 道）——
 * 这时**不报错**，交给下游按实际数量组卷，同时留一条 warning。
 * 报错会让人以为「组卷坏了」，而实际只是难题不够。
 */
function filterByLevels(list, levels, warnings) {
  if (!Array.isArray(levels) || !levels.length) return list;

  const allow = new Set(levels);
  const out = list.filter(q => allow.has(q.level));

  if (warnings) {
    const want = levels.join(' / ');
    warnings.push(`难度限定为「${want}」，候选 ${out.length} 道`);
  }

  return out;
}

export function buildPaper({
  questions = [],
  seenIds = new Set(),
  size = 10,
  topics = null,
  recentIds = null,
  topicStats = null,
  curve = 'random',
  levels = [],
  seed = Date.now(),
  rules = null,
} = {}) {
  const rand = makeRandom(seed);
  const warnings = [];
  const levelWeight=rules?.difficulty??LEVEL_WEIGHT;
  const seenWeight=rules?rules.seen/100:SEEN_WEIGHT;

  /*
   * 专题权重：越薄弱、越久没碰，抽中概率越高。
   *
   * 这让卷子会「往弱项倾斜」—— 错题率 100% 且两周没练的专题，
   * 权重是「全对且刚练过」的 4 倍。不指定 topicStats 时退化为等权，
   * 行为和以前完全一致。
   */
  const weightOf = topicStats ? topicWeights(topicStats) : null;

  /*
   * 最近刚做过的题。
   *
   * 和 seenIds 不是一回事：seenIds 是「历史上做过」（可能半年前），
   * recentIds 是「最近这几条提交碰过的」。刚做完的题立刻又出，
   * 学生只会觉得组卷随机得没道理。
   *
   * 做法不是直接排除 —— 题池小的时候排除会凑不够 —— 而是排到候选末尾，
   * 只有前面的题不够时才会用到它们。
   */
  const recent = recentIds instanceof Set ? recentIds : new Set(recentIds || []);

  // 未发布的题不该出现在卷子里；难度范围也在这里收窄
  const pool = filterByLevels(
    questions.filter(q => q.published !== false&&(!rules||levelWeight[Math.max(0,LEVELS.indexOf(q.level))]>0)),
    levels,
    warnings,
  );

  /* ---- ① 哪些专题算「学过」 ---- */

  let allowedTopics;
  if (Array.isArray(topics) && topics.length) {
    allowedTopics = new Set(topics);
  } else {
    // 学生做过某专题的任意一题 → 该专题已学
    const touched = new Set();
    for (const q of pool) {
      if (seenIds.has(q.id)) touched.add(q.topic);
    }
    allowedTopics = touched;

    if (allowedTopics.size === 0) {
      // 一题都没做过：退回「基础语法」，让自测卷不至于抽不出来
      allowedTopics = new Set(['basics']);
      warnings.push('还没有任何练习记录，本次只从「基础语法」出题');
    }
  }

  /*
   * 「学过的专题」里可能根本没有用户要的难度。
   *
   * 典型例子：新学生兜底到 basics，而 basics 十道全是简单题；
   * 此时勾「只练困难」会得到 0 题 —— 提示语还是「所选专题下没有
   * 可用题目」，看起来像题库坏了。
   *
   * 所以只要**不是显式指定专题**，这里就放宽到全部专题。
   * 用户的难度选择比「只从学过的专题出」更重要。
   */
  let inTopic = pool.filter(q => allowedTopics.has(q.topic));

  if (inTopic.length === 0 && !(Array.isArray(topics) && topics.length)) {
    inTopic = pool.slice();
    if (pool.length) {
      warnings.push('已学专题里没有符合难度的题，改从全部专题出题');
    }
  }

  if (inTopic.length === 0) {
    warnings.push('所选专题下没有可用题目');
    return { questionIds: [], stats: { total: 0 }, warnings };
  }

  /* ---- ② 按难度分档，每档再分「做过 / 没做过」 ---- */

  /*
   * 先算各难度要几道，再看「已学专题」够不够。
   *
   * 题库里 basics / strings / lists / functions 四个专题各 10 道、
   * **全是简单题**。学生的第一门课往往就是这几个，于是自测卷
   * 三档里中等和困难两档永远取不到题 —— 卷子清一色简单题。
   *
   * 所以在建桶之前先补：某档在已学专题里凑不够配额，就从**其它专题**
   * 借几道过来。借来的题排在同难度候选的最后（见下面的 orderFor），
   * 优先仍然出学过的。
   */
  const quotaPreview = allocate(size, levelWeight);
  const hasTopicFilter = Array.isArray(topics) && topics.length > 0;
  const candidates = inTopic.slice();

  if (!hasTopicFilter) {
    const haveByLevel = {};
    for (const q of candidates) haveByLevel[q.level] = (haveByLevel[q.level] || 0) + 1;

    for (let i = 0; i < LEVELS.length; i++) {
      const level = LEVELS[i];
      const need = quotaPreview[i] || 0;
      const have = haveByLevel[level] || 0;
      if (need <= have) continue;

      const picked = new Set(candidates.map(q => q.id));
      const extra = pool.filter(
        q => q.level === level && !picked.has(q.id) && q.topic && !allowedTopics.has(q.topic),
      );
      if (extra.length) {
        candidates.push(...extra);
        warnings.push(`「${level}」题在已学专题里不够，从其他专题补了 ${extra.length} 道`);
      }
    }
  }

  const byLevel = new Map(LEVELS.map(l => [l, { seen: [], fresh: [] }]));
  for (const q of candidates) {
    const bucket = byLevel.get(q.level) || byLevel.get('中等');
    (seenIds.has(q.id) ? bucket.seen : bucket.fresh).push(q);
  }

  /*
   * 全局「做过」的目标道数。
   *
   * 不能按每层各 40% 算：10 道题分成 3/4/3 三档，每档乘 0.4 再取整
   * 是 1/2/1 = 4 道，勉强对；但 8 道题分成 2/4/2 时就变成 1/2/1 = 4 道，
   * 看起来没问题，实测却常抽到 2 道 —— 因为某档「做过的题」恰好为 0，
   * 那 40% 的份额被兜底逻辑吃掉了。
   *
   * 改成先定全局目标，再在各层之间补足。
   */
  const wantSeenTotal = Math.round(size * seenWeight);

  // 每个难度档要出几题
  const levelQuota = allocate(size, levelWeight);
  const chosen = [];
  const report = {};

  /* ---- 第一轮：按难度配额抽，层内优先抽做过的 ---- */

  LEVELS.forEach((level, li) => {
    const bucket = byLevel.get(level);
    const want = levelQuota[li];
    if (!want) return;

    // 层内先按 40% 抽做过的，不够再补新题
    const [wantSeen] = allocate(want, [seenWeight, 1 - seenWeight]);

    /*
     * 这里从「shuffle 后 slice」换成「按专题轮转」。
     *
     * 原来的写法在同一难度里是纯随机的：如果学生学过 5 个专题，
     * 其中某个专题题目特别多，很容易一次抽出四五道同专题的题。
     * 轮转保证每个专题尽量都轮到一道，抽满 n 道才停。
     *
     * orderFor 已经把「近期做过的」排到末尾，轮转时自然优先选新题。
     */
    const takeSeen = pickBalanced(orderFor(bucket.seen, rand, recent), wantSeen, weightOf);
    const takeFresh = pickBalanced(
      orderFor(bucket.fresh, rand, recent).filter(q => !takeSeen.some(t => t.id === q.id)),
      wantFreshOf(want, takeSeen.length),
      weightOf,
    );

    chosen.push(...takeSeen, ...takeFresh);
    report[level] = {
      want,
      got: takeSeen.length + takeFresh.length,
      seen: takeSeen.length,
      fresh: takeFresh.length,
      availableSeen: bucket.seen.length,
      availableFresh: bucket.fresh.length,
    };
  });

  /** 这一档还差几道新题。 */
  function wantFreshOf(want, alreadySeen) {
    return Math.max(0, want - alreadySeen);
  }

  /* ---- 第二轮：全局「做过」不够，就拿剩下的做过题替换新题 ---- */

  let seenCount = chosen.filter(q => seenIds.has(q.id)).length;

  if (seenCount < wantSeenTotal) {
    const used = new Set(chosen.map(q => q.id));
    // 池子里还没被选中的「做过」题
    const moreSeen = shuffle(
      inTopic.filter(q => seenIds.has(q.id) && !used.has(q.id)),
      rand,
    );

    for (const cand of moreSeen) {
      if (seenCount >= wantSeenTotal) break;

      /*
       * 找一道「新题」换掉。优先换同类难度的，
       * 这样不会破坏 30/40/30 的难度配比。
       */
      const idx = chosen.findIndex(q => !seenIds.has(q.id) && q.level === cand.level);
      const fallbackIdx = idx >= 0
        ? idx
        : chosen.findIndex(q => !seenIds.has(q.id));

      if (fallbackIdx < 0) break;
      chosen[fallbackIdx] = cand;
      seenCount += 1;
    }
  }

  /* ---- 第三轮：题数不足就补 ---- */

  /* ---- ③ 兜底：某难度整档缺题时，用别的难度补齐 ---- */

  if (chosen.length < size) {
    const used = new Set(chosen.map(q => q.id));
    const rest = shuffle(inTopic.filter(q => !used.has(q.id)), rand);
    const need = size - chosen.length;
    const fill = rest.slice(0, need);
    chosen.push(...fill);
    if (fill.length < need) {
      warnings.push(`题库里只有 ${inTopic.length} 道可用，本次出了 ${chosen.length} 道`);
    }
  }

  /*
   * 决定最终顺序。
   *
   * 默认 random（打散，避免简单题全堆前面）；
   * 调用方也可以要 gradient（由易到难）或 wave（难度在中间见顶）。
   */
  if(rules){
    const used=new Set(chosen.map(q=>q.id));
    let count=chosen.filter(q=>seenIds.has(q.id)).length;
    for(const candidate of orderFor(inTopic.filter(q=>!used.has(q.id)),rand,recent)){
      if(count===wantSeenTotal)break;
      const isSeen=seenIds.has(candidate.id);
      if(isSeen!==(count<wantSeenTotal))continue;
      const index=chosen.findIndex(q=>q.level===candidate.level&&seenIds.has(q.id)!==isSeen);
      if(index<0)continue;
      used.delete(chosen[index].id);chosen[index]=candidate;used.add(candidate.id);count+=isSeen?1:-1;
    }
  }
  const picked = chosen.slice(0, size);
  const finalList = arrangeByCurve(picked, curve, rand);
  const actualSeen=finalList.filter(q=>seenIds.has(q.id)).length;
  const actualLevels=LEVELS.map(level=>finalList.filter(q=>q.level===level).length);
  if(rules&&actualSeen!==wantSeenTotal)warnings.push('已练题目标 '+wantSeenTotal+' 道，实际 '+actualSeen+' 道，受题池限制');
  if(rules&&actualLevels.some((count,i)=>count!==levelQuota[i]))warnings.push('难度配额受题池限制，已按可用题目补齐');
  if(rules)for(const [i,level] of LEVELS.entries()){
    const selected=finalList.filter(q=>q.level===level);
    const seen=selected.filter(q=>seenIds.has(q.id)).length;
    report[level]={...report[level],want:levelQuota[i],got:selected.length,seen,fresh:selected.length-seen};
  }


  // 专题分布：一眼看出这套卷子有没有偏科
  const byTopic = {};
  for (const q of finalList) byTopic[q.topic] = (byTopic[q.topic] || 0) + 1;

  return {
    questionIds: finalList.map(q => q.id),
    stats: {
      // 三种模式共用 /api/practice/paper，前端靠这个字段决定怎么展示
      mode: 'auto',
      total: finalList.length,
      requested: size,
      ...(rules?{rules:{difficulty:levelWeight,seen:rules.seen,actualSeen,actualLevels,desiredLevels:levelQuota}}:{}),
      curve,
      topics: [...allowedTopics],
      byLevel: report,
      byTopic,
      // 覆盖了几个专题 —— 越大说明这套卷子越不偏科
      coverage: Object.keys(byTopic).length,
      // 按难度经验值累加，给学生一个「大概要做多久」的预期
      estimatedMinutes: estimateMinutes(finalList),
      seen: finalList.filter(q => seenIds.has(q.id)).length,
      fresh: finalList.filter(q => !seenIds.has(q.id)).length,
      // 有多少道是「近期刚做过、但题池不够只能用回来」的
      recentUsed: finalList.filter(q => recent.has(q.id)).length,
    },
    warnings,
  };
}

/**
 * 换掉卷子里的一道题。
 *
 * 学生觉得某道太难、太简单、或者已经会了，想换一道。
 *
 * 优先级：
 *   ① 同专题 + 同难度 —— 换了之后卷子的结构和考点都不变
 *   ② 同难度、别的专题 —— 考点变了但难度对得上
 *   ③ 任何还没在卷子里的题 —— 题池实在不够时的兜底
 *
 * @returns {{questionIds:string[], replaced:{from,to,question}|null, warnings:string[]}}
 */
export function replaceQuestion({
  questions = [],
  currentIds = [],
  targetId,
  seed = Date.now(),
} = {}) {
  const rand = makeRandom(seed);
  const pool = questions.filter(q => q.published !== false);
  const byId = new Map(pool.map(q => [q.id, q]));

  const target = byId.get(targetId);
  if (!target) {
    return { questionIds: currentIds.slice(), replaced: null, warnings: ['要替换的题不在题库里'] };
  }

  const used = new Set(currentIds);
  const notUsed = pool.filter(q => !used.has(q.id));

  const pick = arr => (arr.length ? shuffle(arr, rand)[0] : null);

  const next = pick(notUsed.filter(q => q.topic === target.topic && q.level === target.level))
    || pick(notUsed.filter(q => q.level === target.level))
    || pick(notUsed);

  if (!next) {
    return { questionIds: currentIds.slice(), replaced: null, warnings: ['没有可替换的题了'] };
  }

  return {
    questionIds: currentIds.map(id => (id === targetId ? next.id : id)),
    replaced: { from: targetId, to: next.id, question: next },
    warnings: [],
  };
}

/* ============================================================
 * 真题卷
 * ============================================================ */

/**
 * 真题卷的难度梯度。
 *
 * 和自测卷的区别不是「随机不随机」，而是**卷子是有形状的**：
 * 每套都是「若干简单 → 若干中等 → 若干困难」，题目按这个顺序排。
 *
 * 自测卷最后会把选中的题打散（避免简单题全堆前面），真题卷**不打散** ——
 * 真实机考就是由易到难，学生要练的正是这种节奏：前面快速拿分，
 * 把时间留给最后那道大题。
 */
const MOCK_SHAPE = ['简单', '简单', '中等', '中等', '困难', '困难'];

/**
 * 组一套真题卷。
 *
 * @param {object} opts
 * @param {Array}  opts.questions  全部题目
 * @param {Set<string>} opts.seenIds 学生做过的题号（只用于统计，不影响抽题）
 * @param {number} [opts.size=6]   题量；超出内置形状时按比例扩展
 * @param {string[]} [opts.topics] 限定专题
 * @param {number} [opts.seed]
 */
export function buildMockPaper({
  questions = [],
  seenIds = new Set(),
  size = 6,
  topics = null,
  recentIds = null,
  topicStats = null,
  levels = [],
  seed = Date.now(),
} = {}) {
  const rand = makeRandom(seed);
  const warnings = [];
  const recent = recentIds instanceof Set ? recentIds : new Set(recentIds || []);
  // 和自测卷同一套权重：薄弱专题多出题
  const weightOf = topicStats ? topicWeights(topicStats) : null;

  const pool = filterByLevels(
    questions.filter(q => q.published !== false),
    levels,
    warnings,
  );

  /*
   * 专题范围。
   *
   * 真题卷**不按「学过哪些」过滤** —— 它模拟的是真实考试，
   * 本来就该覆盖全部考点。显式传了 topics 才照它来。
   *
   * 原来这里和自测卷一样只看 seenIds：学生只在「基础语法」里练过，
   * 于是卷子全从 basics 抽。而题库里 basics / strings / lists /
   * functions 这四个专题**一道中等或困难的题都没有**（各 10 道全是简单），
   * 结果就是「真题卷永远是一整张简单题」。
   */
  const allowedTopics = Array.isArray(topics) && topics.length
    ? new Set(topics)
    : null;   // null 表示不限专题

  const inTopic = allowedTopics
    ? pool.filter(q => q.topic && allowedTopics.has(q.topic))
    : pool;

  if (!inTopic.length) {
    warnings.push('所选专题下没有可用题目');
    return { questionIds: [], stats: { total: 0, mode: 'mock' }, warnings };
  }

  /*
   * 按形状逐位取题。形状比 size 短就循环补，
   * 比 size 长就截断 —— 这样 size 任意取值都有合理的难度节奏。
   */
  const shape = [];
  for (let i = 0; i < size; i++) shape.push(MOCK_SHAPE[i % MOCK_SHAPE.length]);

  /*
   * 和自测卷一样，先把「近期做过的」排到候选末尾，
   * 再在每个难度里按专题轮转取题 —— 两套引擎的抽题质量要对齐，
   * 区别只应该体现在「配额怎么算」和「怎么排序」上。
   *
   * 真题卷和自测卷的关键差异在这里：
   *   真题卷 按 MOCK_SHAPE 的固定形状（2/2/2）分配，不区分做过/没做过
   *   自测卷 按 3:4:3 分配，且强制 40% 做过 + 60% 新题
   */
  const byLevel = new Map(LEVELS.map(l => [
    l,
    orderFor(inTopic.filter(q => q.level === l), rand, recent),
  ]));

  const levelQuota = LEVELS.map(l => shape.filter(s => s === l).length);
  const picked = [];
  const used = new Set();

  LEVELS.forEach((level, li) => {
    const want = levelQuota[li];
    if (!want) return;

    const cands = byLevel.get(level).filter(q => !used.has(q.id));
    const take = pickBalanced(cands, want, weightOf);
    for (const q of take) {
      used.add(q.id);
      picked.push(q);
    }
    if (take.length < want) {
      warnings.push(`${level}题不足`);
    }
  });

  /* 某难度整档缺题：从剩下的题里补，保证题量不缩水 */
  if (picked.length < size) {
    const rest = orderFor(inTopic.filter(q => !used.has(q.id)), rand, recent);
    const need = size - picked.length;
    const extra = rest.slice(0, need);
    for (const q of extra) {
      used.add(q.id);
      picked.push(q);
    }
    if (extra.length < need) {
      warnings.push(`题库只凑出 ${picked.length} 道（需要 ${size} 道）`);
    }
  }

  /*
   * 这里**不 shuffle**，但要按难度重排一次。
   *
   * 按 shape 顺序取题时顺序本来是对的，可一旦某档不够、向别的难度借了题，
   * 借来的题会留在「本该是简单题」的位置上 —— 学生看到第 1 题是中等题，
   * 会以为卷子出错了。
   *
   * 按 LEVELS 排序保证承诺的「由易到难」永远成立；V8 的 sort 是稳定的，
   * 同一难度内部的抽取顺序不会被打乱。
   */
  picked.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || (a.difficulty ?? 0) - (b.difficulty ?? 0));

  const report = {};
  for (const level of LEVELS) {
    report[level] = picked.filter(q => q.level === level).length;
  }

  return {
    questionIds: picked.map(q => q.id),
    stats: {
      mode: 'mock',
      total: picked.length,
      requested: size,
      curve: 'gradient',
      /* 不限专题时留空数组，而不是展开 null */
      topics: allowedTopics ? [...allowedTopics] : [],
      byLevel: report,
      byTopic: picked.reduce((m, q) => { m[q.topic] = (m[q.topic] || 0) + 1; return m; }, {}),
      estimatedMinutes: estimateMinutes(picked),
      seen: picked.filter(q => seenIds.has(q.id)).length,
      fresh: picked.filter(q => !seenIds.has(q.id)).length,
    },
    // 借题时每次都会 push 一条，同类提示去重后更有用
    warnings: [...new Set(warnings)],
  };
}

/* ============================================================
 * 错题重练
 * ============================================================ */

/**
 * 组一套错题重练卷。
 *
 * 只从「做错过的题」里抽，而且**按错题优先级排**：
 * 错得次数多的在前，同样次数时最近错的在前。
 *
 * 不做难度配比 —— 错题是学生自己的薄弱点，硬凑 3:4:3 反而会
 * 把「只错过一道简单题」这种情况填进一堆没用的新题。
 *
 * @param {object} opts
 * @param {Array}  opts.questions 全部题目
 * @param {Array<{id:string, wrongCount:number, lastTs:number}>} opts.wrongList
 *        错题清单，已由调用方按优先级排好序
 * @param {number} [opts.size=10]
 * @param {Set<string>} [opts.seenIds]
 */
export function buildRetryPaper({
  questions = [],
  wrongList = [],
  size = 10,
  seenIds = new Set(),
  levels = [],
} = {}) {
  const warnings = [];

  /*
   * 难度过滤对错题卷同样生效。
   *
   * 不生效的话，学生勾了「只练困难」却抽出一堆简单错题 ——
   * 那是错题池决定的，不是他选的。过滤后错题不够就少出几道，
   * 反正错题卷的意义是「把这几个错题重做一遍」。
   */
  const pool = filterByLevels(
    questions.filter(q => q.published !== false),
    levels,
    warnings,
  );
  const byId = new Map(pool.map(q => [q.id, q]));

  const picked = [];
  const used = new Set();

  for (const item of wrongList) {
    if (picked.length >= size) break;
    const q = byId.get(item.id);
    // 题目可能被下架或删了 —— 跳过，不要让整张卷子崩掉
    if (!q || used.has(q.id)) continue;
    used.add(q.id);
    picked.push(q);
  }

  if (!picked.length) {
    warnings.push(wrongList.length?'当前难度下没有可重练的错题，请取消难度筛选或选择其他难度。':'暂无错题记录，完成练习后可在这里重练错题。');
  } else if (picked.length < size) {
    warnings.push(`错题共 ${picked.length} 道，本次全部收录`);
  }

  const report = {};
  for (const level of LEVELS) report[level] = picked.filter(q => q.level === level).length;

  return {
    questionIds: picked.map(q => q.id),
    stats: {
      mode: 'retry',
      total: picked.length,
      requested: size,
      topics: [...new Set(picked.map(q => q.topic))],
      byLevel: report,
      byTopic: picked.reduce((m, q) => { m[q.topic] = (m[q.topic] || 0) + 1; return m; }, {}),
      estimatedMinutes: estimateMinutes(picked),
      seen: picked.filter(q => seenIds.has(q.id)).length,
      fresh: 0,   // 错题必然都做过，所以这一栏没有意义
      wrongTotal: wrongList.length,
    },
    warnings,
  };
}
