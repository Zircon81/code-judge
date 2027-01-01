import {lookup} from 'node:dns/promises';
import {request} from 'node:https';
import {parseDocument, DomUtils} from 'htmlparser2';
import ipaddr from 'ipaddr.js';

const text = node => DomUtils.textContent(node).replace(/\s+/g,' ').trim();
const tags = (node,name) => DomUtils.findAll(n=>n.name===name,node.children||[]);
const clean = value => String(value??'').replace(/\s+/g,' ').trim();
const stripTags = value => clean(String(value??'').replace(/<[^>]*>/g,' '));
const escapeRe = value => value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

/* ---------------- 查询理解：中文分词、意图识别、中英互译与多轮查询规划 ---------------- */

// 中文领域词表（最长匹配分词；未知连续汉字作为整体保留）。覆盖算法、数据结构、语言与常见技术词。
const ZH_LEXICON = [...new Set([
  '深度优先搜索','广度优先搜索','最小生成树','拓扑排序','状态转移方程','状态转移','状态压缩','记忆化搜索','树形动态规划','区间动态规划','状压动态规划',
  '完全背包','多重背包','背包问题','二分查找','二分答案','树状数组','线段树','并查集','单调栈','单调队列','优先队列','滑动窗口','双指针','前缀和','差分数组',
  '时间复杂度','空间复杂度','正则表达式','面向对象','输入输出','运行时错误','编译错误','段错误','内存泄漏','空指针','野指针','整数溢出','数组越界',
  '贪心算法','贪心策略','动态规划','最优子结构','重叠子问题','回溯算法','网络流','最大流','最小割','强连通分量','最短路','最短路径','生成树','字典树',
  '快速排序','归并排序','冒泡排序','插入排序','选择排序','希尔排序','计数排序','基数排序','桶排序','堆排序','二分图','博弈论','位运算','位掩码','高精度',
  '哈希表','双向链表','循环链表','平衡树','红黑树','二叉树','二叉搜索树','单调性','记忆化','测试点','样例输入','样例输出','官方文档','本地部署',
  '贪心','回溯','剪枝','分治','枚举','模拟','递归','递推','排序','查找','遍历','哈希','映射','集合','数组','字符串','矩阵','队列','链表','堆','栈',
  '图论','图','树','算法','数据结构','复杂度','指针','引用','结构体','联合体','枚举类型','模板','泛型','继承','多态','封装','重载','运算符','命名空间',
  '异常处理','异常','文件读写','文件','格式化','变量','常量','作用域','生命周期','内存','栈内存','堆内存','溢出','越界','超时','超内存','死循环',
  '样例','题目','平台','判题','提交','考试','作业','知识库','数据库','索引','事务','并发','线程','进程','死锁','互斥锁','信号量','缓存','网络',
  '协议','操作系统','函数','循环','分支','边界条件','边界','下标','位置','目标','第一个','最后一个','大于等于','小于等于','大于','小于','等于',
  '相邻','区间','有序','无序','重复','递增','递减','升序','降序','最优','最大值','最小值','长度','个数','数量','结果','写法','方法','问题',
  '迷宫','节点','路径','权重','边','课程','学生','成绩','班级','测试','运行','程序','代码','输出','输入','格式','类型','递归树',
  '视频教程','视频','录屏','动画演示','公开课','网课','慕课','讲座','图片','图示','图解','流程图','架构图','示意图','思维导图','图表',
  '照片','配图','音频','播客','录音','听力','电台','音乐','歌曲','示意图',
  '步骤','条件','实现','部署','安装','配置','参数','模型','提示词','文档','教程','示例','例子','作用','用法','原理','定义','概念','含义',
  '区别','对比','比较','优缺点','错误','报错','原因','优化','改进','细节','注意事项','常见','总结','基础','入门','进阶','语言','模块','库',
  '框架','编译器','解释器','连接器','客户端','服务器','接口','请求','响应','版本','更新','安装包','质量','性能','效率','思路','技巧',
])].filter(word=>!/^[a-z0-9]/i.test(word)).sort((a,b)=>b.length-a.length);
const ZH_LEX_SET = new Set(ZH_LEXICON);

// 只剥离疑问与客套措辞，不剥离「定义 / 区别 / 复杂度 / 报错」等有检索价值的意图词。
const ZH_FILLERS = [
  '请用来源编号引用官方文档','请引用官方文档','请简短回答','请简要回答','请帮我解释一下','请帮我介绍一下','请帮我分析一下','请帮我',
  '请详细说明','请详细讲解','请解释','请介绍','请说明','请分析','请讲解','请比较','请对比',
  '解释一下','介绍一下','说明一下','分析一下','讲解一下','讲一下','说一下','告诉我','我想知道','我想了解','我需要',
  '解释','介绍','说明','分析','讲解',
  '是什么','什么是','为什么','为何','怎么样','怎么用','怎么写','怎么做','怎么','怎样','如何','有什么','有哪些','有什么区别',
  '能不能','可不可以','是否','关于','对于','以及','还有','分别','具体','详细','通俗','简单','举个例子','举例','例如',
  '一下','的方法','常用','包括','哪些','哪个','哪里','请问','帮我','麻烦','推荐','找一下','找一些','帮我找','给我找','列举','整理','总结一下','并顺便','顺便说说','顺便','说说','同时','另外','接着','然后','并且','以及','吗','呢','吧','啊',
].sort((a,b)=>b.length-a.length).map(escapeRe);
const ZH_FILLER_RE = new RegExp('(?:'+ZH_FILLERS.join('|')+')','g');

// 英文疑问词与冠词；保留 definition / difference / tutorial 等意图词。
const EN_FILLER_RE = /\b(?:what|how|why|please|explain|introduce|describe|tell|me|the|is|are|does|do|to|in|of|for|a|an|can|you|could|would|about|i|should)\b/gi;
const EN_STOP = new Set(['what','how','why','please','explain','the','is','are','does','do','to','in','of','for','a','an','can','you','i','me','my','and','or','on','with']);

// 中文意图词：权重较低，不单独决定相关性，但帮助排序和查询补全。
// 常见编程缩写展开：检索时优先用完整术语，避免 TLE / WA / RE 等歧义缩写搜出无关结果。
const ALIAS_EN = new Map([
  ['tle','time limit exceeded'],['mle','memory limit exceeded'],['wa','wrong answer'],['ac','accepted'],
  ['re','runtime error'],['ce','compile error'],['ole','output limit exceeded'],['pe','presentation error'],
  ['oj','online judge'],['dp','dynamic programming'],['bfs','breadth first search'],['dfs','depth first search'],
  ['dsu','disjoint set union'],['bst','binary search tree'],['gcd','greatest common divisor'],['lcm','least common multiple'],
  ['mst','minimum spanning tree'],['lis','longest increasing subsequence'],['lcs','longest common subsequence'],
  ['kmp','knuth morris pratt'],['stl','standard template library'],['oop','object oriented programming'],
  ['os','operating system'],['db','database'],['sql','structured query language'],['api','application programming interface'],
]);
// 缩写与英文术语 → 中文标准术语：中文提问里即使只用缩写（如「DFS 和 BFS」），也同时生成中文术语，避免只搜英文长短语而漏掉中文优质结果。
const ALIAS_ZH = new Map([
  ['tle','超时'],['mle','超内存'],['wa','答案错误'],['ac','通过'],['re','运行错误'],['ce','编译错误'],['ole','输出超限'],['pe','格式错误'],
  ['oj','在线判题'],['dp','动态规划'],['bfs','广度优先搜索'],['dfs','深度优先搜索'],['dsu','并查集'],['bst','二叉搜索树'],
  ['gcd','最大公约数'],['lcm','最小公倍数'],['mst','最小生成树'],['lis','最长上升子序列'],['lcs','最长公共子序列'],
  ['kmp','字符串匹配'],['stl','标准模板库'],['oop','面向对象'],
]);
const ZH_INTENT = new Set(['定义','概念','含义','意思','原理','用法','示例','例子','教程','文档','官方文档','区别','对比','比较','优缺点','作用','复杂度','时间复杂度','空间复杂度','实现','写法','报错','错误','异常','问题','方法','步骤','技巧','思路','优化','改进','效果','注意事项','总结',
  '视频','视频教程','录屏','动画演示','公开课','网课','慕课','讲座','图片','图示','图解','流程图','架构图','示意图','思维导图','图表','照片','配图','音频','播客','录音','听力','电台','音乐','歌曲']);
// 多模态意图：识别用户想要视频、图片或音频形式的资料，用于生成对应平台/形式的查询与结果排序。
const MODALITY_PATTERNS = {
  video: /视频|视频教程|录屏|动画演示|公开课|网课|慕课|讲座|\bvideo\b|youtube|bilibili|lecture/i,
  image: /图片|图示|图解|流程图|架构图|示意图|思维导图|图表|照片|配图|\bimage\b|\bpicture\b|diagram|flowchart|chart|photo/i,
  audio: /音频|播客|录音|听力|电台|音乐|歌曲|\bpodcast\b|\baudio\b|\bmusic\b/i,
};
export function detectModalities(question){
  const value=String(question||'');
  return Object.keys(MODALITY_PATTERNS).filter(key=>MODALITY_PATTERNS[key].test(value));
}
const MODALITY_TERMS={
  video:['视频','video','video tutorial','tutorial'],
  image:['图片','图示','图解','image','diagram','flowchart'],
  audio:['音频','播客','podcast','audio'],
};

// 中译英词表（按长度倒序替换，供英文查询与开发者问答检索使用）。
const ZH_EN_RAW = [
  ['深度优先搜索','depth first search'],['广度优先搜索','breadth first search'],['最小生成树','minimum spanning tree'],
  ['拓扑排序','topological sort'],['状态转移方程','state transition equation'],['状态压缩','bitmask dynamic programming'],
  ['记忆化搜索','memoized search'],['树形动态规划','tree dynamic programming'],['区间动态规划','interval dynamic programming'],
  ['完全背包','complete knapsack'],['多重背包','bounded knapsack'],['背包问题','knapsack problem'],['二分查找','binary search'],
  ['二分答案','binary search on answer'],['树状数组','fenwick tree'],['线段树','segment tree'],['并查集','disjoint set union'],
  ['单调栈','monotonic stack'],['单调队列','monotonic queue'],['优先队列','priority queue'],['滑动窗口','sliding window'],
  ['双指针','two pointers'],['前缀和','prefix sum'],['差分数组','difference array'],['时间复杂度','time complexity'],
  ['空间复杂度','space complexity'],['正则表达式','regular expression'],['面向对象','object oriented'],['输入输出','input output'],
  ['运行时错误','runtime error'],['编译错误','compile error'],['段错误','segmentation fault'],['内存泄漏','memory leak'],
  ['空指针','null pointer'],['野指针','dangling pointer'],['整数溢出','integer overflow'],['数组越界','out of bounds'],
  ['贪心算法','greedy algorithm'],['贪心策略','greedy strategy'],['贪心','greedy'],['动态规划','dynamic programming'],
  ['最优子结构','optimal substructure'],['重叠子问题','overlapping subproblems'],['回溯算法','backtracking'],['回溯','backtracking'],
  ['网络流','network flow'],['最大流','maximum flow'],['最小割','minimum cut'],['强连通分量','strongly connected components'],
  ['最短路','shortest path'],['最短路径','shortest path'],['生成树','spanning tree'],['字典树','trie'],['快速排序','quick sort'],
  ['归并排序','merge sort'],['冒泡排序','bubble sort'],['插入排序','insertion sort'],['选择排序','selection sort'],['希尔排序','shell sort'],
  ['计数排序','counting sort'],['基数排序','radix sort'],['桶排序','bucket sort'],['堆排序','heap sort'],['二分图','bipartite graph'],
  ['博弈论','game theory'],['位运算','bit manipulation'],['位掩码','bitmask'],['高精度','big integer'],['哈希表','hash table'],
  ['哈希','hash'],['双向链表','doubly linked list'],['循环链表','circular linked list'],['平衡树','balanced tree'],['红黑树','red black tree'],
  ['二叉树','binary tree'],['二叉搜索树','binary search tree'],['剪枝','pruning'],['分治','divide and conquer'],['枚举','enumeration'],
  ['模拟','simulation'],['递归','recursion'],['递推','recurrence'],['排序','sorting'],['查找','search'],['遍历','traversal'],
  ['链表','linked list'],['数组','array'],['字符串','string'],['矩阵','matrix'],['队列','queue'],['栈','stack'],['堆','heap'],
  ['图论','graph theory'],['图','graph'],['树','tree'],['算法','algorithm'],['数据结构','data structure'],['复杂度','complexity'],
  ['指针','pointer'],['引用','reference'],['结构体','struct'],['联合体','union'],['模板','template'],['泛型','generic'],['继承','inheritance'],
  ['多态','polymorphism'],['封装','encapsulation'],['重载','overload'],['运算符','operator'],['命名空间','namespace'],['异常处理','exception handling'],
  ['异常','exception'],['文件读写','file io'],['文件','file'],['格式化','format'],['变量','variable'],['常量','constant'],['作用域','scope'],
  ['生命周期','lifetime'],['内存','memory'],['栈内存','stack memory'],['堆内存','heap memory'],['溢出','overflow'],['越界','out of bounds'],
  ['超时','time limit exceeded'],['死循环','infinite loop'],['样例','sample'],['样例输入','sample input'],['样例输出','sample output'],
  ['题目','problem'],['平台','platform'],['判题','judge'],['提交','submission'],['考试','exam'],['作业','assignment'],['知识库','knowledge base'],
  ['数据库','database'],['索引','index'],['事务','transaction'],['并发','concurrency'],['线程','thread'],['进程','process'],['死锁','deadlock'],
  ['互斥锁','mutex'],['信号量','semaphore'],['缓存','cache'],['网络','network'],['协议','protocol'],['操作系统','operating system'],
  ['函数','function'],['循环','loop'],['分支','branch'],['边界条件','boundary condition'],['边界','boundary'],['下标','index'],['位置','position'],
  ['目标','target'],['区间','interval'],['有序','sorted'],['重复','duplicate'],['最优','optimal'],['最大值','maximum'],['最小值','minimum'],
  ['长度','length'],['结果','result'],['写法','implementation'],['方法','method'],['步骤','steps'],['条件','condition'],['实现','implementation'],
  ['部署','deployment'],['本地部署','local deployment'],['安装','installation'],['配置','configuration'],['参数','parameter'],['模型','model'],
  ['提示词','prompt'],['文档','documentation'],['官方文档','official documentation'],['教程','tutorial'],['示例','example'],['例子','example'],
  ['作用','purpose'],['用法','usage'],['原理','principle'],['定义','definition'],['概念','concept'],['含义','meaning'],['区别','difference'],
  ['对比','comparison'],['优缺点','pros and cons'],['错误','error'],['报错','error'],['原因','cause'],['优化','optimization'],['改进','improvement'],
  ['注意事项','notes'],['常见','common'],['基础','basics'],['入门','introduction'],['进阶','advanced'],['语言','language'],['模块','module'],
  ['库','library'],['框架','framework'],['编译器','compiler'],['解释器','interpreter'],['连接器','connector'],['客户端','client'],['服务器','server'],
  ['接口','interface'],['请求','request'],['响应','response'],['版本','version'],['更新','update'],['安装包','installer'],['性能','performance'],
  ['效率','efficiency'],['技巧','tips'],['思路','approach'],['质量','quality'],
  ['迷宫','maze'],['节点','node'],['路径','path'],['权重','weight'],['边','edge'],['课程','course'],['学生','student'],
  ['成绩','score'],['班级','class'],['测试','test'],['运行','run'],['程序','program'],['代码','code'],['输出','output'],
  ['输入','input'],['格式','format'],['类型','type'],['递归树','recursion tree'],
  ['视频教程','video tutorial'],['视频','video'],['录屏','screen recording'],['动画演示','animated demonstration'],['公开课','open course'],['网课','online course'],['慕课','mooc'],['讲座','lecture'],
  ['图片','image'],['图示','diagram'],['图解','illustrated guide'],['流程图','flowchart'],['架构图','architecture diagram'],['示意图','diagram'],['思维导图','mind map'],['图表','chart'],['照片','photo'],['配图','illustration'],
  ['音频','audio'],['播客','podcast'],['录音','recording'],['听力','listening'],['电台','radio'],['音乐','music'],['歌曲','song'],
].sort((a,b)=>b[0].length-a[0].length);
const ZH_EN = new Map(ZH_EN_RAW);

/** 清洗问题文本：去掉代码块、URL、长数字/长令牌与可能的敏感行，保留可公开展开的检索问题。 */
export function sanitizeQuestion(question) {
  return String(question || '').slice(0, 1200)
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/https?:\/\/\S+|\S+@\S+|\b\d{6,}\b|\b[A-Za-z0-9_-]{24,}\b/g, ' ')
    .split(/\r?\n/)
    .filter(line => !/[{};=]|(?:password|token|secret|api[_ -]?key|密码|密钥|身份证|手机号|学号|账号|帐号|邮箱|验证码)/i.test(line))
    .join(' ');
}

/** 最长匹配中文分词：未知连续片段（长度 ≥2）整体保留，未知单字（的/用/找等）丢弃。 */
const ZH_EDGE_STOP = new Set([...'我的你的他了这那在是和与及了着过吗呢吧啊用找写做看读给让把被从到对为以于']);
function trimZhEdges(value) {
  let start = 0, end = value.length;
  while (start < end && ZH_EDGE_STOP.has(value[start])) start += 1;
  while (end > start && ZH_EDGE_STOP.has(value[end - 1])) end -= 1;
  return value.slice(start, end);
}
function segmentZh(run) {
  const out = [];
  let buffer = '';
  const flush = () => {
    const kept = trimZhEdges(buffer);
    if (kept.length >= 2) out.push(kept);
    buffer = '';
  };
  for (let i = 0; i < run.length;) {
    let hit = '';
    for (const word of ZH_LEXICON) {
      if (word.length <= run.length - i && run.startsWith(word, i)) { hit = word; break; }
    }
    if (hit) {
      flush();
      out.push(hit);
      i += hit.length;
    } else {
      buffer += run[i];
      i += 1;
    }
  }
  flush();
  return out;
}

function translateKeyword(keyword) {
  if (/^[\x20-\x7e]+$/.test(keyword)) return keyword;
  if (ZH_EN.has(keyword)) return ZH_EN.get(keyword);
  let rest = keyword;
  const parts = [];
  for (const [zh, en] of ZH_EN_RAW) {
    if (!zh || !rest.includes(zh)) continue;
    parts.push(en);
    rest = rest.split(zh).join(' ');
  }
  if (/[\u3400-\u9fff]/.test(rest.replace(/\s+/g, ''))) return '';
  return parts.join(' ');
}

/** 搜索前预处理：统一全角/半角、清除零宽字符、压缩多余空白，避免噪声干扰关键词抽取与检索式生成。 */
export function preprocessQuery(question) {
  return String(question ?? '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 从中文/英文/混合问题中提取关键词（不含疑问词与客套话）。 */
export function extractKeywords(question) {
  const safe = sanitizeQuestion(preprocessQuery(question)).slice(0, 600);
  const zhSafe = safe.replace(ZH_FILLER_RE, ' ');
  const keywords = [];
  const seen = new Set();
  const push = word => {
    const item = word.trim().toLowerCase();
    if (!item || seen.has(item)) return;
    if (/^[\x20-\x7e]+$/.test(item)) {
      if (item.length < 2 && item !== 'c') return;
      if (EN_STOP.has(item)) return;
    } else if (item.length < 2) return;
    seen.add(item);
    keywords.push(item);
  };
  for (const chunk of zhSafe.split(/[^\p{L}\p{N}_+#.\-]+/u)) {
    if (!chunk) continue;
    if (/^[\x20-\x7e]+$/.test(chunk)) { push(chunk); continue; }
    const cjk = chunk.match(/[\u3400-\u9fff]+/gu) || [];
    for (const run of cjk) for (const word of segmentZh(run)) push(word);
    const ascii = chunk.replace(/[\u3400-\u9fff]+/gu, ' ').match(/[A-Za-z0-9_+#.\-]+/g) || [];
    for (const word of ascii) push(word);
  }
  return keywords.slice(0, 12);
}

function cjkGrams(word) {
  const chars = [...word];
  const grams = [];
  for (let i = 0; i + 1 < chars.length; i += 1) grams.push(chars[i] + chars[i + 1]);
  return [...new Set(grams)];
}

/**
 * 查询理解与检索规划：
 *   · keywords: 核心关键词（按出现顺序，已去停用词/疑问词）
 *   · core/intents: 核心词与意图词（定义/区别/复杂度等）
 *   · queries: 多轮查询（中文主查询 → 英文翻译查询 → 文档导向查询），去重并去空
 *   · info: 打分用词项（cjk/intent/weight），供 evaluateResult / readSource 复用
 */
export function queryPlan(question) {
  const normalized = preprocessQuery(question);
  const safe = sanitizeQuestion(normalized);
  const keywords = extractKeywords(normalized);
  const modalities = detectModalities(normalized);
  if (!keywords.length) return { keywords: [], core: [], intents: [], queries: [], info: [], english: '', modalities, verifyQueries: [], safe };
  // 保留识别意图词；若全部词都是意图词则全部视作核心词，避免无核心词可用。
  const baseInfo = keywords.map(word => ({
    text: word,
    cjk: /[\u3400-\u9fff]/.test(word),
    intent: ZH_INTENT.has(word),
    weight: ZH_INTENT.has(word) ? 1.2 : 3,
  }));
  if (!baseInfo.some(item => !item.intent)) for (const item of baseInfo) { item.intent = false; item.weight = 3; }
  const core = baseInfo.filter(item => !item.intent).map(item => item.text);
  const intents = baseInfo.filter(item => item.intent).map(item => item.text);
  const expand = word => ALIAS_EN.get(word) || word;
  const coreList = core.length ? core : keywords;
  const coreHasZh = coreList.some(word => /[\u3400-\u9fff]/.test(word));
  const userHasZh = /[\u3400-\u9fff]/.test(safe);
  const preferZh = userHasZh || coreHasZh;
  const zhTerm = word => ALIAS_ZH.get(word) || (/[\u3400-\u9fff]/.test(word) ? word : '');
  // 中文提问：保留用户原始缩写与中文标准术语，避免把「DFS BFS」只展开成英文长短语。
  const mixedParts = [];
  for (const word of coreList.slice(0, 4)) {
    mixedParts.push(word);
    const zh = zhTerm(word);
    if (zh && zh.toLowerCase() !== word.toLowerCase()) mixedParts.push(zh);
  }
  const mixedCore = mixedParts.join(' ').trim();
  const zhCoreParts = [];
  for (const word of coreList.slice(0, 4)) {
    const zh = zhTerm(word);
    if (zh && !zhCoreParts.includes(zh)) zhCoreParts.push(zh);
  }
  const zhCore = zhCoreParts.join(' ').trim();
  const zhIntents = intents.slice(0, 2).filter(word => /[\u3400-\u9fff]/.test(word) || ALIAS_ZH.has(word)).map(word => ALIAS_ZH.get(word) || word);
  const enIntents = intents.slice(0, 2).map(word => {
    const base = expand(word);
    return translateKeyword(base) || base;
  });
  const primary = preferZh
    ? [mixedCore || keywords.join(' '), ...zhIntents].join(' ').trim().slice(0, 80)
    : [...coreList.slice(0, 5).map(expand), ...enIntents].join(' ').trim().slice(0, 80);
  // 英文查询按「短语」去重拼接（保留 breadth first search 这类完整术语，不在词级丢词）。
  const enParts = [];
  const enSeen = new Set();
  for (const word of [...core, ...intents]) {
    const expanded = expand(word);
    const translated = /^[\x20-\x7e]+$/.test(expanded) ? expanded : translateKeyword(expanded);
    if (!translated) continue;
    const phrase = clean(translated);
    const key = phrase.toLowerCase();
    if (!key || enSeen.has(key)) continue;
    enSeen.add(key);
    enParts.push(phrase);
  }
  const english = enParts.join(' ').slice(0, 80);
  // 缩写补充完整英文术语与中文标准术语，作为额外权重项：中英文结果都能命中打分。
  const info = [...baseInfo];
  for (const word of keywords) {
    const alias = ALIAS_EN.get(word);
    if (alias && !info.some(other => other.text === alias)) info.push({ text: alias, cjk: false, intent: false, weight: 2.2 });
    const zhAlias = ALIAS_ZH.get(word);
    if (zhAlias && zhAlias.toLowerCase() !== word.toLowerCase() && !info.some(other => other.text === zhAlias)) {
      info.push({ text: zhAlias, cjk: /[\u3400-\u9fff]/.test(zhAlias), intent: false, weight: 2.2 });
    }
  }
  for (const modality of modalities) {
    for (const term of MODALITY_TERMS[modality] || []) {
      if (!info.some(other => other.text === term)) info.push({ text: term, cjk: /[\u3400-\u9fff]/.test(term), intent: true, weight: 1.8 });
    }
  }
  const queries = [];
  const addQuery = value => {
    const q = clean(value).slice(0, 80);
    if (q.length >= 2 && !queries.some(item => item.toLowerCase() === q.toLowerCase())) queries.push(q);
  };
  addQuery(primary || keywords.join(' '));
  // 多模态查询：用户想要视频/图片/音频时，除通用查询外增加垂直站点或媒体形式查询。
  const coreText = preferZh ? (zhCore || coreList.slice(0, 3).join(' ')) : coreList.slice(0, 3).join(' ');
  const enCore = english || primary;
  const mediaQueries = [];
  if (modalities.includes('video')) mediaQueries.push(coreHasZh || preferZh ? 'site:bilibili.com ' + coreText + ' 视频' : enCore + ' video tutorial');
  if (modalities.includes('video') && modalities.length === 1) mediaQueries.push(coreHasZh || preferZh ? 'site:youtube.com ' + coreText : enCore + ' youtube');
  if (modalities.includes('image')) mediaQueries.push(coreHasZh || preferZh ? coreText + ' 示意图 图解' : enCore + ' diagram illustration');
  if (modalities.includes('audio')) mediaQueries.push(coreHasZh || preferZh ? coreText + ' 播客 音频' : enCore + ' podcast audio');
  for (const query of mediaQueries) addQuery(query);
  // 中文提问的第二检索式：中文标准术语 + 意图（如「深度优先搜索 广度优先搜索 区别」），切换角度提高召回。
  if (preferZh && zhCore && coreList.length >= 2) {
    const zhQuery = [zhCore, ...zhIntents].join(' ').trim();
    if (zhQuery.toLowerCase() !== (primary || '').toLowerCase()) addQuery(zhQuery);
  }
  if (english && !/^[\u3400-\u9fff\s]+$/.test(english)) addQuery(english);
  if (preferZh) addQuery((zhCore || coreText || coreList.join(' ')) + ' 官方文档');
  else addQuery((english || primary) + ' tutorial documentation');
  const verifyQueries = [];
  if (preferZh) {
    verifyQueries.push(coreList.slice(0, 3).join(' ') + ' 原理 局限 常见误区');
    if (english) verifyQueries.push(english + ' limitations pitfalls');
  } else {
    verifyQueries.push((english || primary) + ' limitations pitfalls');
  }
  return { keywords, core, intents, queries, mediaQueries, verifyQueries, modalities, info, english, safe, zhCore, preferZh };
}

/** 兼容旧接口：返回 1～2 条主要查询（中文主查询 + 英文查询）。 */
export function searchTerms(question) {
  const plan = queryPlan(question);
  return plan.queries.slice(0, 2);
}

/* ---------------- URL 与结果清洗 ---------------- */

/** 判断主机名是否属于指定域名（包含其子域名），不使用子串匹配。 */
function hostInDomain(hostname, domain) {
  const host = String(hostname || '').toLowerCase();
  const base = String(domain || '').toLowerCase();
  return host === base || host.endsWith('.' + base);
}

export function publicUrl(value) {
  try {
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>1400||
       !u.hostname.includes('.')||ipaddr.isValid(u.hostname)||u.hostname.endsWith('.local'))return null;
    u.hash='';
    return u;
  }catch{return null;}
}

const TRACKING_PARAMS = new Set(['utm_source','utm_medium','utm_campaign','utm_term','utm_content','fbclid','gclid','msclkid','spm','ref','referrer','from','share_token']);

function canonicalUrl(url) {
  const u = new URL(url.href);
  for (const key of [...u.searchParams.keys()]) if (TRACKING_PARAMS.has(key.toLowerCase())) u.searchParams.delete(key);
  let href = u.href;
  if (u.pathname !== '/' && href.endsWith('/')) href = href.slice(0, -1);
  return href;
}

function normalizeTitle(value) {
  return clean(String(value ?? '').replace(/<[^>]*>/g,' ')).slice(0, 180);
}

const VIDEO_HOSTS = ['bilibili.com','b23.tv','youtube.com','youtu.be','v.qq.com','iqiyi.com','youku.com','douyin.com','ixigua.com','mooc.org','icourse163.org','xuetangx.com','khanacademy.org','ted.com','vimeo.com','coursera.org','edx.org'];
const IMAGE_HOSTS = ['unsplash.com','pexels.com','pixabay.com','wikimedia.org','wikipedia.org','imgur.com','flickr.com','gettyimages.com','stock.tuchong.com','pngtree.com'];
const AUDIO_HOSTS = ['xiaoyuzhoufm.com','ximalaya.com','lizhi.fm','qingting.fm','spotify.com','podcasts.apple.com','music.163.com','soundcloud.com','anchor.fm','audible.com','deezer.com'];
function hostMatches(host, list) {
  const h = String(host || '').toLowerCase();
  return list.some(domain => h === domain || h.endsWith('.' + domain));
}

/** 根据域名、标题与摘要判断来源的媒体类型（视频 / 图片 / 音频 / 图文网页）。 */
export function detectMediaType(url, title, text, kind = '') {
  let host = '';
  try { host = new URL(String(url || '')).hostname.toLowerCase().replace(/^www\./, ''); } catch { /* 非 URL 时回退 */ }
  if (!host) host = String(kind || '').toLowerCase().replace(/^www\./, '');
  if (hostMatches(host, VIDEO_HOSTS)) return 'video';
  if (hostMatches(host, AUDIO_HOSTS)) return 'audio';
  if (hostMatches(host, IMAGE_HOSTS)) return 'image';
  const titleText = String(title || '');
  if (/(?:视频|视频教程|录屏|完整版|全集|公开课|网课|慕课|讲座|动画演示|\bvideo\b|video tutorial|lecture)/i.test(titleText)) return 'video';
  if (/(?:音频|播客|录音|电台|podcast|\baudio\b)/i.test(titleText)) return 'audio';
  if (/(?:图片|图示|图解|流程图|架构图|示意图|思维导图|图表|\bimage\b|diagram|flowchart)/i.test(titleText)) return 'image';
  const snippet = titleText + ' ' + String(text || '').slice(0, 160);
  if (/(?:视频教程|\bvideo tutorial\b|bilibili|youtube)/i.test(snippet)) return 'video';
  return 'article';
}

/** 把各来源结果归一为统一结构；非法协议、内网地址、空标题会被丢弃。 */
export function normalizeResult(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const url = publicUrl(raw.url);
  if (!url) return null;
  const title = normalizeTitle(raw.title);
  if (!title) return null;
  const href = canonicalUrl(url);
  const body = stripTags(raw.text ?? raw.snippet ?? '').slice(0, 600);
  const host = url.hostname.replace(/^www\./,'');
  const mediaType = raw.mediaType || detectMediaType(href, title, body, raw.kind || host);
  const rawMediaUrl = typeof raw.mediaUrl === 'string' ? publicUrl(raw.mediaUrl) : null;
  let publishedAt = '';
  const dateSource = raw.publishedAt || body;
  const dateMatch = String(dateSource || '').match(/(20\d{2})[年\-/.](\d{1,2})[月\-/.](\d{1,2})/);
  if (dateMatch) publishedAt = dateMatch[1] + '-' + String(dateMatch[2]).padStart(2, '0') + '-' + String(dateMatch[3]).padStart(2, '0');
  return {
    title,
    url: href,
    kind: raw.kind || host,
    part: raw.part || '搜索摘要',
    text: body,
    mediaType,
    ...(rawMediaUrl ? { mediaUrl: rawMediaUrl.href } : {}),
    ...(publishedAt ? { publishedAt } : {}),
  };
}

/* ---------------- 结果相关性评估与去重排序 ---------------- */

const AUTHORITY = [
  ['docs.python.org', 4], ['developer.mozilla.org', 4], ['cppreference.com', 4], ['zh.cppreference.com', 4],
  ['cp-algorithms.com', 4], ['oi-wiki.org', 4], ['learn.microsoft.com', 3], ['developer.android.com', 3],
  ['docs.oracle.com', 3], ['nodejs.org', 3], ['w3.org', 3], ['wikipedia.org', 2.5], ['stackoverflow.com', 2.5],
  ['stackexchange.com', 2], ['github.com', 1.5], ['geeksforgeeks.org', 1.5], ['runoob.com', 1], ['zhihu.com', 1],
  ['cnblogs.com', 0.8], ['csdn.net', 0.5], ['jianshu.com', 0.5], ['bilibili.com', 0.3],
];
function authorityBoost(host) {
  const h = String(host || '').toLowerCase();
  let best = 0;
  for (const [domain, boost] of AUTHORITY) {
    if (h === domain || h.endsWith('.' + domain)) best = Math.max(best, boost);
  }
  return best;
}

function asciiWord(haystack, word) {
  try {
    return new RegExp('(^|[^a-z0-9_])' + escapeRe(word.toLowerCase()) + '($|[^a-z0-9_])').test(haystack);
  } catch { return haystack.includes(word.toLowerCase()); }
}

function matchKeyword(fields, kw) {
  const target = kw.text.toLowerCase();
  let score = 0;
  let coverage = 0;
  const grams = kw.cjk && target.length >= 3 ? cjkGrams(target) : [];
  for (const [name, mult] of [['title', 2.2], ['body', 1.0], ['host', 0.8]]) {
    const hay = fields[name];
    if (!hay) continue;
    const full = kw.cjk ? hay.includes(target) : asciiWord(hay, target);
    if (full) {
      score += kw.weight * mult;
      coverage = 1;
      continue;
    }
    if (grams.length) {
      const hits = grams.filter(gram => hay.includes(gram)).length;
      if (!hits) continue;
      score += kw.weight * mult * 0.25 * (hits / grams.length);
      // 中文长词至少命中 2 个二元组（或全部）才算部分命中，防止仅匹配「算法」这类泛词。
      if (hits >= Math.min(2, grams.length)) coverage = Math.max(coverage, 0.6 * (hits / grams.length));
    }
  }
  return { score, coverage };
}

function scoreFields(plan, title, body, host) {
  const fields = { title: String(title || '').toLowerCase(), body: String(body || '').toLowerCase(), host: String(host || '').toLowerCase() };
  let score = 0;
  let coreHits = 0;
  let fullCoreHits = 0;
  for (const kw of plan.info || []) {
    const matched = matchKeyword(fields, kw);
    score += matched.score;
    if (matched.coverage > 0) {
      if (kw.intent) continue;
      coreHits += 1;
      const full = kw.cjk ? (fields.title.includes(kw.text) || fields.body.includes(kw.text) || fields.host.includes(kw.text))
        : (asciiWord(fields.title, kw.text) || asciiWord(fields.body, kw.text) || asciiWord(fields.host, kw.text));
      if (full) fullCoreHits += 1;
      score += 1.5 * matched.coverage;
    }
  }
  return { score, coreHits, fullCoreHits };
}

/**
 * 评估单条结果与问题的相关性。
 * 规则：必须命中至少一个核心关键词（完整词或中文词的高比例二元组），且综合分数达到阈值；
 * 标题命中权重更高，权威域名有加成，避免「只含算法」的泛结果或无关页面混入。
 */
export function evaluateResult(item, plan) {
  const fields = scoreFields(plan, item.title, item.text, item.kind || item.url || '');
  const mediaType = item.mediaType || detectMediaType(item.url || '', item.title, item.text, item.kind || '');
  const mediaMatch = !!(plan.modalities && plan.modalities.length && plan.modalities.includes(mediaType));
  const score = fields.score + authorityBoost(item.kind || '') + (mediaMatch ? 2.5 : 0);
  return {
    score: Math.round(score * 100) / 100,
    relevant: fields.coreHits >= 1 && score >= 3,
    coreHits: fields.coreHits,
    fullCoreHits: fields.fullCoreHits,
    mediaType,
  };
}

/** 来源可信度分层：官方文档 / 权威站点 / 技术社区 / 平台知识库 / 一般网页。 */
export function sourceTrust(item) {
  const host = String(item?.kind || '').toLowerCase();
  const part = String(item?.part || '');
  const officialHosts = ['docs.python.org','developer.mozilla.org','cppreference.com','zh.cppreference.com','learn.microsoft.com','developer.android.com','docs.oracle.com','nodejs.org','w3.org','python.org','rust-lang.org','kubernetes.io','golang.org','docs.djangoproject.com'];
  if (part === '官方文档' || officialHosts.some(domain => host === domain || host.endsWith('.' + domain))) return 'official';
  if (part === '参考文档' || authorityBoost(host) >= 2.5) return 'authoritative';
  if (item?.kind === 'Stack Overflow' || /stackoverflow|stackexchange|zhihu|cnblogs|csdn|jianshu|github|segmentfault|juejin/.test(host)) return 'community';
  if (/共享资料|个人资料|个人笔记与题解|已发布题目/.test(String(item?.kind || ''))) return 'knowledge';
  return 'general';
}

/** 过滤低相关结果、按 URL/标题去重并按综合分数排序；返回带 score 的结果副本。 */
export function rankResults(plan, items) {
  if (!plan || !plan.info || !plan.info.length) return [];
  const pool = [];
  for (const raw of Array.isArray(items) ? items : []) {
    const item = normalizeResult(raw);
    if (!item) continue;
    const verdict = evaluateResult(item, plan);
    if (!verdict.relevant) continue;
    pool.push({ item, score: verdict.score, titleKey: item.title.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '') });
  }
  // 先按综合分排序再去重：同一标题的不同来源保留权威站点的高分版本。
  pool.sort((a, b) => b.score - a.score);
  const seenUrl = new Set();
  const seenTitle = new Set();
  const ranked = [];
  for (const entry of pool) {
    if (seenUrl.has(entry.item.url)) continue;
    if (entry.titleKey.length >= 10 && seenTitle.has(entry.titleKey)) continue;
    seenUrl.add(entry.item.url);
    if (entry.titleKey.length >= 10) seenTitle.add(entry.titleKey);
    ranked.push({ ...entry.item, score: entry.score });
  }
  return ranked;
}

/* ---------------- 搜索页解析 ---------------- */

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&quot;/g, '"').replace(/&#34;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

/**
 * 解析 Bing 视频垂直搜索结果（vrhm JSON 属性），返回带标题、页面地址、时长与媒体的视频来源。
 */
export function parseBingVideos(html) {
  const results = [];
  const seen = new Set();
  const source = String(html || '');
  const pattern = /vrhm="([^"]+)"/g;
  let match;
  while ((match = pattern.exec(source)) && results.length < 20) {
    let data;
    try { data = JSON.parse(decodeHtmlEntities(match[1])); } catch { continue; }
    const title = clean(data.vt || data.title || '');
    if (!title) continue;
    let pageUrl = null;
    for (const candidate of [data.murl, data.purl]) {
      if (typeof candidate !== 'string' || !candidate) continue;
      let href = candidate.startsWith('//') ? 'https:' + candidate : candidate;
      const url = publicUrl(href);
      if (url && !hostInDomain(url.hostname, 'bing.com')) { pageUrl = url; break; }
    }
    if (!pageUrl || seen.has(pageUrl.href)) continue;
    seen.add(pageUrl.href);
    const duration = clean(data.du || data.duration || '');
    const desc = clean(data.desc || '');
    const mediaUrl = publicUrl(typeof data.murl === 'string' ? data.murl : '')?.href || '';
    results.push({
      title: title.slice(0, 180),
      url: pageUrl.href,
      kind: pageUrl.hostname,
      part: '视频结果',
      text: [desc, duration ? '时长 ' + duration : ''].filter(Boolean).join(' · ').slice(0, 400),
      mediaType: 'video',
      ...(mediaUrl ? { mediaUrl } : {}),
    });
  }
  return results;
}

export function parseResults(html) {
  const rss=/<rss[ >]/i.test(html.slice(0,300));
  const doc=parseDocument(html,{xmlMode:rss});
  const results=[];
  if(rss){
    for(const entry of tags(doc,'item').slice(0,20)){
      const field=name=>text(tags(entry,name)[0]||entry);
      const url=publicUrl(field('link'));
      const title=stripTags(field('title')).slice(0,180);
      if(url&&title&&!hostInDomain(url.hostname,'bing.com'))results.push({title,url:url.href,text:stripTags(field('description')).slice(0,400),kind:url.hostname,part:'搜索摘要'});
    }
    return results;
  }
  for(const entry of tags(doc,'li')){
    if(!entry.attribs.class?.split(' ').includes('b_algo'))continue;
    const heading=tags(entry,'h2')[0];
    const anchor=heading&&tags(heading,'a')[0];
    if(!anchor)continue;
    let url=publicUrl(anchor.attribs.href);
    if(url?.hostname==='www.bing.com'&&url.pathname==='/ck/a'){
      const target=url.searchParams.get('u');
      if(target?.startsWith('a1'))url=publicUrl(Buffer.from(target.slice(2),'base64url').toString());
    }
    if(!url||hostInDomain(url.hostname,'bing.com'))continue;
    const title=text(anchor).slice(0,180);
    const summary=tags(entry,'p').map(text).join(' ').slice(0,400);
    if(title)results.push({title,url:url.href,text:summary,kind:url.hostname,part:'搜索摘要'});
  }
  return results;
}

/** 解析 DuckDuckGo HTML 版结果页（含 result__a / result__snippet，跳过广告）。 */
export function parseDuckDuckGo(html) {
  const doc = parseDocument(String(html || ''));
  const results = [];
  const isAd = node => {
    for (let cur = node; cur && cur.attribs; cur = cur.parent) {
      if (/\bresult--ad\b|\bresult--ad\b|\bads\b/.test(cur.attribs.class || '')) return true;
    }
    return false;
  };
  for (const anchor of DomUtils.findAll(n => n.name === 'a' && (n.attribs?.class || '').split(/\s+/).includes('result__a'), doc.children)) {
    if (results.length >= 20) break;
    if (isAd(anchor)) continue;
    const rawHref = anchor.attribs?.href || '';
    let href = '';
    try {
      const u = new URL(rawHref.startsWith('//') ? 'https:' + rawHref : rawHref, 'https://duckduckgo.com');
      const target = u.searchParams.get('uddg') || u.searchParams.get('rut');
      href = target ? decodeURIComponent(target) : u.href;
    } catch { continue; }
    const url = publicUrl(href);
    if (!url || hostInDomain(url.hostname, 'duckduckgo.com')) continue;
    const title = text(anchor).slice(0, 180);
    if (!title) continue;
    let snippet = '';
    let scope = anchor;
    for (let level = 0; level < 6 && scope; level += 1) {
      scope = scope.parent;
      if (!scope) break;
      const node = DomUtils.findAll(n => (n.attribs?.class || '').split(/\s+/).includes('result__snippet'), scope.children||[])[0];
      if (node) { snippet = text(node).slice(0, 400); break; }
    }
    results.push({ title, url: url.href, text: snippet, kind: url.hostname, part: '搜索摘要' });
  }
  return results;
}

/* ---------------- 网页正文抽取 ---------------- */

async function readPage(url,signal,redirects=0) {
  const addresses=await lookup(url.hostname,{all:true,verbatim:true});
  if(!addresses.length||addresses.some(a=>ipaddr.process(a.address).range()!=='unicast'))throw Error('地址不可用');
  const selected=addresses.find(a=>a.family===4)||addresses[0];
  return new Promise((resolve,reject)=>{
    const req=request(url,{agent:false,autoSelectFamily:false,signal:AbortSignal.any([AbortSignal.timeout(4500),...(signal?[signal]:[])]),
      lookup:(_host,_opts,cb)=>cb(null,selected.address,selected.family),
      headers:{'User-Agent':'CodeJudge/1.0 (educational search)','Accept':'text/html,application/xhtml+xml','Accept-Encoding':'identity'}},res=>{
      const status=res.statusCode||0;
      if([301,302,303,307,308].includes(status)&&res.headers.location&&redirects<2){
        res.resume();
        let next=null;
        try{next=publicUrl(new URL(res.headers.location,url).href);}catch{/* 非法跳转忽略 */}
        if(next){readPage(next,signal,redirects+1).then(resolve,reject);return;}
      }
      const type=res.headers['content-type']||'';
      if(status!==200||!/^text\/html|^application\/xhtml\+xml/i.test(type)){res.destroy();reject(Error('页面不可读'));return;}
      let size=0;
      const chunks=[];
      res.on('data',chunk=>{size+=chunk.length;if(size>1200000)res.destroy(Error('网页过大'));else chunks.push(chunk);});
      res.on('error',reject);
      res.on('end',()=>{
        const charset=type.match(/charset=([\w-]+)/i)?.[1]||'utf-8';
        try{resolve(new TextDecoder(charset).decode(Buffer.concat(chunks)));}catch(error){reject(error);}
      });
    });
    req.on('error',reject);
    req.end();
  });
}

/**
 * 解析网页元信息：标题、描述、发布时间与多模态媒体地址（OpenGraph / video / audio / time）。
 * 返回结构供 readSource 富化来源，也便于离线回归测试。
 */
export function parsePageMetadata(html) {
  const doc = parseDocument(String(html || ''));
  const meta = {};
  for (const node of tags(doc, 'meta')) {
    const key = String(node.attribs?.property || node.attribs?.name || node.attribs?.itemprop || '').toLowerCase().trim();
    const content = clean(node.attribs?.content || '');
    if (key && content && !meta[key]) meta[key] = content;
  }
  const titleNode = tags(doc, 'title')[0];
  const title = titleNode ? text(titleNode).slice(0, 200) : (meta['og:title'] || '').slice(0, 200);
  const description = stripTags(meta['og:description'] || meta['description'] || meta['twitter:description'] || '').slice(0, 600);
  const ogType = String(meta['og:type'] || '').toLowerCase();
  let video = meta['og:video'] || meta['og:video:url'] || meta['og:video:secure_url'] || meta['twitter:player'] || '';
  let audio = meta['og:audio'] || meta['og:audio:url'] || meta['og:audio:secure_url'] || '';
  let image = meta['og:image'] || meta['og:image:url'] || meta['og:image:secure_url'] || meta['twitter:image'] || '';
  for (const node of DomUtils.findAll(n => ['video', 'audio', 'source'].includes(n.name), doc.children)) {
    const src = clean(node.attribs?.src || '');
    if (!src) continue;
    const type = String(node.attribs?.type || '').toLowerCase();
    if (!video && (node.name === 'video' || type.startsWith('video'))) video = src;
    if (!audio && (node.name === 'audio' || type.startsWith('audio'))) audio = src;
  }
  const rawDate = meta['article:published_time'] || meta['og:published_time'] || meta['datepublished'] || meta['date'] || '';
  const timeNode = tags(doc, 'time')[0];
  const rawTime = rawDate || clean(timeNode?.attribs?.datetime || '');
  const dateMatch = String(rawTime).match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
  const publishedAt = dateMatch ? dateMatch[1] + '-' + String(dateMatch[2]).padStart(2, '0') + '-' + String(dateMatch[3]).padStart(2, '0') : '';
  let mediaType = 'article';
  let mediaUrl = '';
  if (video || ogType.startsWith('video')) { mediaType = 'video'; mediaUrl = video; }
  else if (audio || ogType.startsWith('audio') || ogType.startsWith('music')) { mediaType = 'audio'; mediaUrl = audio; }
  else if (ogType === 'image') { mediaType = 'image'; mediaUrl = image; }
  return { title, description, publishedAt, mediaType, mediaUrl, video, audio, image, ogType };
}

/**
 * 阅读网页并按关键词覆盖度抽取最相关的 1～3 个段落，同时提取媒体类型、直接媒体地址与发布时间。
 * terms 可以是旧版关键词数组，也可以是 queryPlan() 结果。
 */
export async function readSource(item,terms,signal) {
  const url=publicUrl(item.url);
  if(!url)return item;
  let html;
  try { html = await readPage(url, signal); } catch { return item; }
  const meta = parsePageMetadata(html);
  let mediaType = item.mediaType && item.mediaType !== 'article' ? item.mediaType : meta.mediaType;
  if (!mediaType || mediaType === 'article') {
    mediaType = detectMediaType(url.href, meta.title || item.title, meta.description || item.text, item.kind || url.hostname);
  }
  const directMedia = meta.mediaUrl || (mediaType === 'video' ? meta.video : mediaType === 'audio' ? meta.audio : mediaType === 'image' ? meta.image : '');
  const mediaUrl = directMedia ? (publicUrl(directMedia)?.href || '') : (item.mediaUrl || '');
  const enrichment = {
    mediaType,
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(meta.publishedAt || item.publishedAt ? { publishedAt: meta.publishedAt || item.publishedAt } : {}),
  };
  const doc=parseDocument(html);
  for(const node of DomUtils.findAll(n=>['script','style','nav','footer','noscript','aside','template','svg','form','iframe'].includes(n.name),doc.children))DomUtils.removeElement(node);
  const plan = terms && Array.isArray(terms.info) ? terms
    : queryPlan(Array.isArray(terms) ? terms.join(' ') : String(terms || ''));
  if (!plan.info.length) return {...item, ...enrichment};
  const root=tags(doc,'article')[0]||tags(doc,'main')[0]||tags(doc,'body')[0]||doc;
  const description = meta.description;
  const passages=DomUtils.findAll(n=>['p','dd','dt','li'].includes(n.name),root.children)
    .map(text).filter(line=>line.length>=25&&line.length<3000);
  if (description.length >= 40) passages.unshift(description);
  const unique=[...new Set(passages)];
  const scored=unique.map((line,i)=>{
    const scoredLine = scoreFields(plan, '', line, '');
    return { line, i, score: scoredLine.score, coreHits: scoredLine.coreHits };
  }).filter(entry => entry.coreHits >= 1 && entry.score >= 2.4)
    .sort((a,b)=>b.score-a.score||a.i-b.i);
  if(!scored.length)return {...item, ...enrichment};
  const best = scored.slice(0, 3).sort((a,b)=>a.i-b.i);
  return {...item, ...enrichment, part:'网页正文', text:best.map(x=>x.line).join('\n').slice(0,950)};
}

/* ---------------- 内置参考文档 ---------------- */

const BUILTIN_DOCS = [
  [/(?:贪心|greedy)/i, '贪心算法 · OI Wiki', 'https://oi-wiki.org/basic/greedy/'],
  [/(?:动态规划|dynamic programming|knapsack|背包)/i, 'Dynamic Programming · cp-algorithms', 'https://cp-algorithms.com/dynamic_programming/intro-to-dp.html'],
  [/背包|knapsack/i, 'Knapsack Problem · cp-algorithms', 'https://cp-algorithms.com/dynamic_programming/knapsack.html'],
  [/区间\s*dp|区间动态规划|interval dp/i, '区间 DP · OI Wiki', 'https://oi-wiki.org/dp/interval/'],
  [/树形\s*dp|tree dp/i, '树形 DP · OI Wiki', 'https://oi-wiki.org/dp/tree/'],
  [/状压\s*dp|状态压缩|bitmask/i, '状态压缩 DP · OI Wiki', 'https://oi-wiki.org/dp/state/'],
  [/最长上升子序列|最长递增子序列|\blis\b/i, 'LIS · OI Wiki', 'https://oi-wiki.org/dp/basic/'],
  [/二分查找|binary search/i, 'Binary Search · cp-algorithms', 'https://cp-algorithms.com/num_methods/binary_search.html'],
  [/二分查找|二分答案|binary search/i, '二分 · OI Wiki', 'https://oi-wiki.org/basic/binary/'],
  [/并查集|union find|disjoint set/i, 'Disjoint Set Union · cp-algorithms', 'https://cp-algorithms.com/data_structures/disjoint_set_union.html'],
  [/并查集|union find|disjoint set/i, '并查集 · OI Wiki', 'https://oi-wiki.org/ds/dsu/'],
  [/线段树|segment tree/i, '线段树 · OI Wiki', 'https://oi-wiki.org/ds/seg/'],
  [/树状数组|fenwick|binary indexed tree/i, '树状数组 · OI Wiki', 'https://oi-wiki.org/ds/fenwick/'],
  [/单调栈|monotonic stack/i, '单调栈 · OI Wiki', 'https://oi-wiki.org/ds/monotonic-stack/'],
  [/单调队列|monotonic queue/i, '单调队列 · OI Wiki', 'https://oi-wiki.org/ds/monotonic-queue/'],
  [/优先队列|堆|priority queue|\bheap\b/i, '堆 · OI Wiki', 'https://oi-wiki.org/ds/heap/'],
  [/前缀和|prefix sum/i, '前缀和 · OI Wiki', 'https://oi-wiki.org/basic/prefix-sum/'],
  [/差分|difference array/i, '差分 · OI Wiki', 'https://oi-wiki.org/basic/difference/'],
  [/双指针|two pointers/i, '双指针 · OI Wiki', 'https://oi-wiki.org/basic/two-pointers/'],
  [/滑动窗口|sliding window/i, '滑动窗口 · OI Wiki', 'https://oi-wiki.org/basic/sliding-window/'],
  [/最短路|最短路径|shortest path|dijkstra/i, 'Shortest Paths · cp-algorithms', 'https://cp-algorithms.com/graph/dijkstra.html'],
  [/最小生成树|minimum spanning tree|kruskal|prim/i, 'Minimum Spanning Tree · cp-algorithms', 'https://cp-algorithms.com/graph/mst_kruskal.html'],
  [/广度优先搜索|宽度优先|bfs|breadth[- ]first/i, 'BFS · cp-algorithms', 'https://cp-algorithms.com/graph/breadth-first-search.html'],
  [/深度优先搜索|dfs|depth[- ]first/i, 'DFS · cp-algorithms', 'https://cp-algorithms.com/graph/depth-first-search.html'],
  [/拓扑排序|topological sort/i, '拓扑排序 · OI Wiki', 'https://oi-wiki.org/graph/topo/'],
  [/强连通|tarjan|scc/i, '强连通分量 · OI Wiki', 'https://oi-wiki.org/graph/scc/'],
  [/网络流|最大流|network flow|max flow/i, '网络流 · OI Wiki', 'https://oi-wiki.org/graph/flow/'],
  [/最近公共祖先|\blca\b/i, '最近公共祖先 · OI Wiki', 'https://oi-wiki.org/graph/lca/'],
  [/树链剖分|heavy light/i, '树链剖分 · OI Wiki', 'https://oi-wiki.org/graph/hld/'],
  [/字符串|string matching|kmp/i, '字符串 · OI Wiki', 'https://oi-wiki.org/string/'],
  [/\bkmp\b/i, 'KMP · OI Wiki', 'https://oi-wiki.org/string/kmp/'],
  [/字典树|trie/i, '字典树 · OI Wiki', 'https://oi-wiki.org/string/trie/'],
  [/字符串哈希|hash/i, '字符串哈希 · OI Wiki', 'https://oi-wiki.org/string/hash/'],
  [/回文树|manacher/i, 'Manacher · OI Wiki', 'https://oi-wiki.org/string/manacher/'],
  [/哈希表|hash table|hashing/i, '哈希表 · OI Wiki', 'https://oi-wiki.org/ds/hash/'],
  [/排序|sorting|quick sort|merge sort/i, '排序算法 · OI Wiki', 'https://oi-wiki.org/basic/sort/'],
  [/递归|recursion/i, '递归 · OI Wiki', 'https://oi-wiki.org/basic/recursion/'],
  [/回溯|backtracking/i, '回溯 · OI Wiki', 'https://oi-wiki.org/search/backtracking/'],
  [/高精度|大整数|big integer/i, '高精度 · OI Wiki', 'https://oi-wiki.org/math/bignum/'],
  [/快速幂|binary exponentiation/i, '快速幂 · OI Wiki', 'https://oi-wiki.org/math/binary-exponentiation/'],
  [/素数|质数|筛法|sieve/i, '筛法 · OI Wiki', 'https://oi-wiki.org/math/number-theory/sieve/'],
  [/最大公约数|最小公倍数|\bgcd\b|\blcm\b/i, '最大公约数 · OI Wiki', 'https://oi-wiki.org/math/number-theory/gcd/'],
  [/组合数|排列组合|combination/i, '组合数 · OI Wiki', 'https://oi-wiki.org/math/combinatorics/combination/'],
  [/博弈|nim|sg 函数|game theory/i, '博弈论 · OI Wiki', 'https://oi-wiki.org/math/game-theory/'],
  [/位运算|bit manipulation|bitmask/i, '位运算 · OI Wiki', 'https://oi-wiki.org/math/bit/'],
  [/计算几何|geometry|叉积|cross product/i, '计算几何 · OI Wiki', 'https://oi-wiki.org/geometry/'],
  [/运行时报错|调试|debugging|runtime error/i, '调试与排错 · OI Wiki', 'https://oi-wiki.org/basic/debug/'],
  [/rust|borrow|ownership|借用|所有权/i, 'Rust · 引用与借用', 'https://doc.rust-lang.org/book/ch04-02-references-and-borrowing.html'],
  [/\b(?:javascript|js)\b.*(?:promise|异步)|promise/i, 'JavaScript · Promise', 'https://developer.mozilla.org/zh-CN/docs/Web/JavaScript/Reference/Global_Objects/Promise'],
  [/javascript|typescript|\bjs\b.*(?:数组|array)/i, 'JavaScript · Array', 'https://developer.mozilla.org/zh-CN/docs/Web/JavaScript/Reference/Global_Objects/Array'],
  [/\bsql\b|数据库|关系型数据库/i, 'SQL · MDN 学习指南', 'https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/SQL'],
  [/\bgit\b|版本控制/i, 'Pro Git（中文）', 'https://git-scm.com/book/zh/v2'],
  [/\blinux\b|shell|bash 命令/i, 'GNU Bash 手册', 'https://www.gnu.org/software/bash/manual/bash.html'],
  [/\bc\s*语言\b|\bc\s*programming|\bstdio\.h\b|\bscanf\b/i, 'C 语言参考 · cppreference', 'https://en.cppreference.com/w/c'],
  [/\bc\+\+|\bcpp\b.*(?:指针|引用|pointer|reference)|cppreference/i, 'cppreference · C++ 参考手册', 'https://en.cppreference.com/w/cpp'],
  [/\bvector\b|动态数组/i, 'std::vector · cppreference', 'https://en.cppreference.com/w/cpp/container/vector'],
  [/\bsort\b|排序函数/i, 'std::sort · cppreference', 'https://en.cppreference.com/w/cpp/algorithm/sort'],
  [/\bmap\b|\bset\b|关联容器/i, 'std::map · cppreference', 'https://en.cppreference.com/w/cpp/container/map'],
  [/\bjava\b/i, 'Java 官方文档', 'https://docs.oracle.com/en/java/'],
  [/\bcss\b|样式|flexbox|grid layout/i, 'CSS · MDN', 'https://developer.mozilla.org/zh-CN/docs/Web/CSS'],
  [/\bhtml\b|语义化标签/i, 'HTML · MDN', 'https://developer.mozilla.org/zh-CN/docs/Web/HTML'],
  [/\bnode\.?js\b|express|npm/i, 'Node.js 官方文档', 'https://nodejs.org/docs/latest/api/'],
];
const PY_MODULES = /\b(bisect(?:_left|_right)?|heapq|itertools|collections|functools|asyncio|json|re|pathlib|math|statistics|decimal|datetime|random|sqlite3|string|sys|os|typing|dataclasses)\b/i;

/**
 * 内置高质量参考文档：按关键词匹配算法/语言官方文档，供检索引擎不可用或结果不足时兜底。
 * terms 可以是旧版关键词数组或 queryPlan() 结果。
 */
export function documentation(terms){
  const query = Array.isArray(terms) ? terms.join(' ')
    : (terms && Array.isArray(terms.keywords) ? [terms.safe || '', ...terms.keywords, terms.english || ''].join(' ') : String(terms || ''));
  const sources=[];
  const seen=new Set();
  const add=(title,url,part)=>{
    if(seen.has(url))return;
    const parsed=publicUrl(url);
    if(!parsed)return;
    seen.add(url);
    sources.push({title,url:parsed.href,kind:parsed.hostname,part,text:''});
  };
  for(const [pattern,title,url] of BUILTIN_DOCS){
    if(pattern.test(query))add(title,url,/官方|文档|reference|mdn|rust-lang|python/i.test(url)?'官方文档':'参考文档');
  }
  const module=query.match(PY_MODULES);
  if(module&&/(python|python3|bisect(?:_left|_right)?|heapq|itertools|asyncio|collections|functools)/i.test(query)){
    const name=module[1].toLowerCase().split('_')[0];
    add('Python · '+name+' 官方文档','https://docs.python.org/3/library/'+name+'.html','官方文档');
  }
  return sources;
}

/** 解析维基百科 API 的 query.pages 结果（zh/en 通用）。 */
export function parseWikipedia(payload, host = 'zh.wikipedia.org') {
  let data = payload;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return []; } }
  const pages = data && data.query && data.query.pages;
  if (!pages || typeof pages !== 'object') return [];
  return Object.values(pages)
    .filter(page => page && typeof page === 'object' && page.title)
    .sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0))
    .map(page => {
      const url = page.fullurl || ('https://' + host + '/wiki/' + encodeURIComponent(String(page.title).replace(/ /g, '_')));
      const text = stripTags(page.extract || page.snippet || '').slice(0, 520);
      return { title: clean(page.title).slice(0, 180), url, kind: host, part: '百科条目', text, mediaType: 'article' };
    })
    .filter(item => publicUrl(item.url) && item.title);
}

/** 解析 MDN 搜索接口返回的文档条目（仅保留官方文档站内链接）。 */
export function parseMdn(payload) {
  let data = payload;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return []; } }
  const documents = data && Array.isArray(data.documents) ? data.documents : [];
  return documents.slice(0, 10).map(doc => {
    let url = String(doc?.mdn_url || doc?.url || '');
    if (url.startsWith('/')) url = 'https://developer.mozilla.org' + url;
    return {
      title: clean(doc?.title || '').slice(0, 180),
      url, kind: 'developer.mozilla.org', part: '官方文档',
      text: stripTags(doc?.summary || '').slice(0, 420), mediaType: 'article',
    };
  }).filter(item => item.title && publicUrl(item.url));
}

/** 深度研究补充查询：基于问题意图与当前来源缺口生成验证/补全用检索式。 */
export function followUpQueries(plan, items = []) {
  if (!plan) return [];
  const out = [];
  const seen = new Set();
  const push = value => {
    const text = clean(value).slice(0, 90);
    const key = text.toLowerCase();
    if (text.length < 2 || seen.has(key)) return;
    seen.add(key);
    out.push(text);
  };
  const core = String((Array.isArray(plan.core) && plan.core.length ? plan.core : (plan.keywords || [])).slice(0, 3).join(' ')).trim();
  const english = String(plan.english || '').trim();
  if (!core && !english) return out;
  const intents = new Set([...(plan.intents || []), ...(plan.keywords || [])]);
  const list = Array.isArray(items) ? items : [];
  const kinds = list.map(item => String(item?.kind || '').toLowerCase());
  const trusts = list.map(item => sourceTrust(item));
  const hasOfficial = trusts.some(value => value === 'official' || value === 'authoritative');
  const hasVideo = list.some(item => (item?.mediaType || detectMediaType(item?.url || '', item?.title || '', item?.text || '', item?.kind || '')) === 'video');
  if (['区别', '对比', '比较', '优缺点'].some(word => intents.has(word))) {
    push(core + ' 对比 优缺点 适用场景');
    if (english) push(english + ' vs difference pros cons');
  }
  if (['报错', '错误', '异常', '原因'].some(word => intents.has(word))) {
    push(core + ' 报错 原因 解决 示例');
    if (english) push(english + ' error cause fix');
  }
  if (!hasOfficial) {
    const joined = (core + ' ' + english + ' ' + kinds.join(' ')).toLowerCase();
    if (/python/.test(joined)) push('site:docs.python.org ' + (core || english));
    else if (/c\+\+|cpp|cppreference/.test(joined)) push('site:cppreference.com ' + (core || english));
    else if (/javascript|mdn|css|html|typescript|node/.test(joined)) push('site:developer.mozilla.org ' + (core || english));
    else if (/算法|动态规划|贪心|图|树|排序|二分|字符串|背包|并查集|最短路|搜索|队列|栈|哈希/.test(plan.zhCore || core)) push('site:oi-wiki.org ' + (plan.zhCore || core));
  }
  if (plan.modalities && plan.modalities.includes('video') && !hasVideo) push('site:bilibili.com ' + core + ' 视频教程');
  if (plan.modalities && plan.modalities.includes('image')) push(core + ' 图解 示意图');
  push(core + ' 原理 局限 常见误区');
  if (english) push(english + ' limitations pitfalls');
  return out.slice(0, 6);
}
