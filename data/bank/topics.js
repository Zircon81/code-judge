/**
 * 题库专题定义。
 *
 * 顺序即前端展示顺序；每个专题下的题目由 01-xx.js ~ 06-xx.js 提供。
 */
export const TOPICS = [
  {
    key: 'basics',
    name: '基础语法与输入输出',
    icon: '🔤',
    level: '入门',
    description: '变量、运算、分支、格式化输出。所有后续专题的地基。',
  },
  {
    key: 'strings',
    name: '字符串处理',
    icon: '🔡',
    level: '入门 → 进阶',
    description: '遍历、切片、计数、反转、压缩，以及常见的字符串判定。',
  },
  {
    key: 'lists',
    name: '列表与序列',
    icon: '📋',
    level: '入门 → 进阶',
    description: '遍历、统计、切片、排序、双指针，列表是最常用的数据结构。',
  },
  {
    key: 'dicts',
    name: '字典与集合',
    icon: '🗂️',
    level: '进阶',
    description: '哈希计数、去重、交并差，把「找东西」从 O(n) 降到 O(1)。',
  },
  {
    key: 'functions',
    name: '函数与递归',
    icon: '🔁',
    level: '进阶',
    description: '封装、参数与返回值、递归三要素、记忆化，以及常用数学函数。',
  },
  {
    key: 'algorithms',
    name: '算法入门',
    icon: '⚙️',
    level: '进阶 → 挑战',
    description: '排序、查找、双指针、前缀和、贪心与模拟，面试与机考高频。',
  },
];
