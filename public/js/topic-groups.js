/**
 * 专题分层：把 42 个专题归入 5 个学习领域，供学生端专题导航、
 * 后台题库目录分组与题库卡片分组共用（浏览器与 Node 均可导入）。
 *
 * 只定义展示层次，不改变专题的 key、顺序或统计数据；
 * 未登记的专题会落入自动生成的「更多专题」分组，保证新增专题不会丢失。
 */
export const TOPIC_GROUPS = [
  {
    id: 'fundamentals', name: '语言基础', icon: '📘', level: '入门',
    desc: '语法、字符串、列表、字典、函数、指针结构体与异常生成器',
    keys: ['basics', 'strings', 'strplus', 'lists', 'dicts', 'functions', 'pointers', 'structs', 'exceptions-generators'],
  },
  {
    id: 'algorithms', name: '算法与实现', icon: '⚙️', level: '进阶',
    desc: '枚举、模拟、贪心、搜索、位运算、前缀优化、分治归并、编码校验、高精度与字符串匹配',
    keys: ['algorithms', 'advanced', 'simulation', 'scenario', 'search', 'greedy', 'bitwise', 'prefix', 'divide-conquer', 'encoding', 'bigint', 'string-matching'],
  },
  {
    id: 'math', name: '数学与动态规划', icon: '📐', level: '进阶',
    desc: '动态规划设计、数论、组合计数、计算几何、博弈、矩阵代数与概率期望',
    keys: ['dp', 'math', 'geometry', 'combinatorics', 'games', 'matrix', 'probability'],
  },
  {
    id: 'structures', name: '数据结构与图论', icon: '🌳', level: '进阶',
    desc: '线性结构、链表、字典树、树、图论、并查集、树状数组线段树与网络流匹配',
    keys: ['datastruct', 'linked-list', 'trie', 'graph', 'dsu', 'trees', 'segment-tree', 'flow-matching'],
  },
  {
    id: 'oop', name: '面向对象与工具', icon: '🧩', level: '进阶',
    desc: '类与对象设计、文件读写、STL 常用库、正则文本处理与解析器解释器',
    keys: ['oop', 'classes', 'stl', 'fileio', 'regex', 'parsers'],
  },
];

const GROUP_BY_TOPIC = new Map();
for (const group of TOPIC_GROUPS) {
  for (const key of group.keys) GROUP_BY_TOPIC.set(key, group);
}

/** 专题所属分组；未登记的专题返回 null。 */
export function groupOfTopic(key) {
  return GROUP_BY_TOPIC.get(String(key || '')) || null;
}

/**
 * 把专题列表按领域分组，组内按主题定义顺序排列，只保留实际存在的专题。
 * 未归类的专题（导入的新专题）统一放入「更多专题」，不丢弃任何条目。
 * @param {Array<{key:string}>} topics
 * @returns {Array<{id:string,name:string,icon:string,level:string,desc:string,keys:string[],topics:Array}>}
 */
export function groupTopics(topics = []) {
  const list = Array.isArray(topics) ? topics.filter(item => item && item.key) : [];
  const byKey = new Map(list.map(item => [item.key, item]));
  const claimed = new Set();
  const groups = [];
  for (const group of TOPIC_GROUPS) {
    const items = group.keys.map(key => byKey.get(key)).filter(Boolean);
    for (const item of items) claimed.add(item.key);
    if (items.length) groups.push({ ...group, topics: items });
  }
  const rest = list.filter(item => !claimed.has(item.key));
  if (rest.length) {
    groups.push({
      id: 'other', name: '更多专题', icon: '📚', level: '进阶',
      desc: '未归入以上领域的新增专题',
      keys: rest.map(item => item.key), topics: rest,
    });
  }
  return groups;
}

/** 统计一个专题分组的整体进度（用于领域标签上的完成度）。 */
export function groupProgress(group, stats = {}) {
  let total = 0;
  let solved = 0;
  for (const topic of group.topics || []) {
    const item = stats[topic.key] || { total: 0, solved: 0 };
    total += Number(item.total) || 0;
    solved += Number(item.solved) || 0;
  }
  return { total, solved };
}
