/**
 * AI 技能库（Skills & Extensions）。
 *
 * 把成熟的学习方法、算法思维、调试套路、教学法与检索/表达规范沉淀为可复用的“技能”，
 * 由 selectSkills() 根据当前任务与问题材料自动匹配 1～2 个注入提示词，不改写任务输出契约。
 * 每个技能包含：
 *   id/name/category/kind/summary/tasks/triggers/priority/guide
 * · kind: core 核心技能 / extension 扩展能力
 * · tasks: 适用任务（'*' 表示通用）
 * · triggers: 关键词或正则，命中后提高匹配分
 * · guide: 注入模型的执行要点（保持精简、可执行，不泄露内部评分逻辑）
 */

export const SKILLS = [
  /* ---------------- 思维方法 ---------------- */
  {
    id: 'polya', name: '波利亚解题四步', category: '思维方法', kind: 'core', priority: 2,
    summary: '理解题意 → 拟定计划 → 执行计划 → 回顾检验，适用于几乎所有解题与推导场景。',
    tasks: ['free', 'hint', 'explain', 'learn', 'quiz', 'knowledge', 'cost'],
    triggers: ['怎么做', '如何做', '思路', '不会', '解题', '为什么', '证明', 'problem', 'approach'],
    guide: '先用自己的话复述目标、已知与限制；再寻找特例或类比拟定计划；执行时逐条核对条件；最后回顾结论是否回答问题、边界是否成立、能否换一种方法验证。',
  },
  {
    id: 'socratic', name: '苏格拉底式提问', category: '思维方法', kind: 'core', priority: 1.8,
    summary: '用递进问题引导学生自己发现矛盾与关键条件，而不是直接灌输结论。',
    tasks: ['hint', 'learn', 'free', 'explain', 'review'],
    triggers: ['不懂', '为什么', '为什么错', '引导', '启发', '提示', 'socratic', 'hint'],
    guide: '先指出学生思路中可以保留的部分，再提出 1～2 个指向关键条件或反例的问题，让学生自行修正；最后归纳可迁移的检查步骤。',
  },
  {
    id: 'feynman', name: '费曼学习法', category: '思维方法', kind: 'core', priority: 1.7,
    summary: '用简单语言与类比讲清概念，主动暴露理解缺口。',
    tasks: ['learn', 'explain', 'free', 'knowledge', 'quiz'],
    triggers: ['概念', '讲清楚', '通俗', '类比', '原理', '定义', 'feynman', 'explain'],
    guide: '先用一句话和日常类比说明核心概念，再给出最小可运行例子，最后指出类比失效之处；凡不能用简单语言讲清的部分，明确标注为易混点。',
  },
  {
    id: 'first-principles', name: '第一性原理拆解', category: '思维方法', kind: 'core', priority: 1.5,
    summary: '回到定义、约束与基本事实，从底层重新组合方案。',
    tasks: ['free', 'learn', 'cost', 'knowledge', 'draft', 'proof'],
    triggers: ['本质', '原理', '从零', '设计', '为什么', '原理', 'first principles', 'design'],
    guide: '先列出问题不可违背的基本约束与目标函数，再检验常见做法的隐含假设，从基本约束重新推出至少一种可行方案，并说明它的代价。',
  },
  {
    id: 'invariant', name: '不变量与单调性', category: '思维方法', kind: 'core', priority: 1.6,
    summary: '寻找循环、递归或状态转移中保持不变的量，用于构造与证明。',
    tasks: ['hint', 'explain', 'cost', 'learn', 'debug', 'knowledge'],
    triggers: ['不变量', '循环', '单调', '证明', '正确性', '排序', '二分', 'invariant', 'monotonic'],
    guide: '先写出每轮循环或每次操作前后保持成立的量（和、差、奇偶性、区间长度、前缀性质等），用它解释终止条件、边界与正确性；找不到不变量时用最小输入逐步追踪。',
  },
  {
    id: 'counterexample', name: '反例与边界证伪', category: '思维方法', kind: 'core', priority: 1.8,
    summary: '优先尝试举出反例或极端输入来否定不成熟的想法。',
    tasks: ['hint', 'debug', 'test', 'cost', 'explain', 'knowledge', 'free'],
    triggers: ['反例', '边界', '极端', '为什么错', '不成立', '特殊', 'counterexample', 'edge case'],
    guide: '先构造 n=0/1、全相同、严格递增/递减、最大最小值、重复值、无解与答案溢出等极端输入；若能举出反例，直接指出反例如何推翻原策略并保留有效部分。',
  },

  /* ---------------- 学习策略 ---------------- */
  {
    id: 'active-recall', name: '主动回忆与自测', category: '学习策略', kind: 'core', priority: 1.4,
    summary: '先回忆再核对，用可验证的问题替代被动重读。',
    tasks: ['quiz', 'review', 'learn', 'free'],
    triggers: ['自测', '测试', '复习', '记忆', '背', '学会', 'quiz', 'recall'],
    guide: '先给出 2～3 个需要回忆或应用的问题（不先给答案），再提供可逐题核对的答案与依据；强调先独立作答再查看解析。',
  },
  {
    id: 'spaced-repetition', name: '间隔重复与复习计划', category: '学习策略', kind: 'core', priority: 1.4,
    summary: '按遗忘曲线安排当天、3 天、7 天的复习与检验任务。',
    tasks: ['review', 'free', 'report'],
    triggers: ['复习', '计划', '安排', '遗忘', '间隔', 'spaced', 'review'],
    guide: '把复习拆成“今天重做/3 天后检验/7 天后综合应用”三段，每段给出可核对的任务与通过标准，并说明忘记时如何回退到前置知识。',
  },
  {
    id: 'error-log', name: '错题归因与复盘', category: '学习策略', kind: 'core', priority: 1.7,
    summary: '把错误分为概念、边界、格式、复杂度与实现细节，避免重复犯错。',
    tasks: ['review', 'debug', 'report', 'free'],
    triggers: ['错题', '错因', '为什么错', '总结', '复盘', '失败', 'review', 'error'],
    guide: '按“现象 → 直接原因 → 根本原因（概念/边界/格式/复杂度/实现）→ 下次检查动作”记录；只依据给定材料，不编造练习记录，并给出同类题验证方式。',
  },
  {
    id: 'cornell', name: '康奈尔笔记法', category: '学习策略', kind: 'extension', priority: 1.2,
    summary: '提示栏、笔记栏、总结栏三区结构，把记录转化为可复习的问题。',
    tasks: ['review', 'learn', 'free', 'knowledge'],
    triggers: ['笔记', '记录', '整理', '总结', 'cornell', 'notes'],
    guide: '按三栏输出：提示栏写 3～5 个检索问题，笔记栏用要点与代码/公式记录，总结栏用 2～3 句概括核心与易错点；便于之后只看提示栏自测。',
  },
  {
    id: 'deliberate-practice', name: '刻意练习与难度阶梯', category: '学习策略', kind: 'core', priority: 1.3,
    summary: '在略高于当前能力的区间练习，并针对具体薄弱点即时反馈。',
    tasks: ['review', 'report', 'free', 'assignment'],
    triggers: ['练习', '提高', '训练', '薄弱', '刷题', 'plan', 'practice'],
    guide: '先定位一个最具体的薄弱能力，给出“模仿例题 → 独立变式 → 限时综合”三级任务，每级附完成标准与自查方法，避免泛泛的“多做题”。',
  },
  {
    id: 'exam-strategy', name: '考试时间与策略', category: '学习策略', kind: 'extension', priority: 1.2,
    summary: '先易后难、先拿确定分，预留检查与暴力分策略。',
    tasks: ['free', 'review', 'report', 'explain'],
    triggers: ['考试', '考场', '时间', '策略', '得分', 'exam', 'time'],
    guide: '按“读题分档 → 先易后难 → 暴力/部分分兜底 → 预留 10 分钟检查输入输出与边界”给出可执行流程；遇到卡题超过预设时间立即标记回看。',
  },

  /* ---------------- 算法专题 ---------------- */
  {
    id: 'complexity', name: '复杂度估算与瓶颈', category: '算法专题', kind: 'core', priority: 2.1,
    summary: '按数据范围反推可接受复杂度，逐层统计时间与空间代价。',
    tasks: ['cost', 'hint', 'debug', 'explain', 'free', 'knowledge'],
    triggers: ['复杂度', '时间', '空间', '超时', 'tle', '优化', '性能', '瓶颈', 'complexity', 'overflow'],
    guide: '先按数据范围给出可接受量级（如 1e5 通常需 O(n log n)），逐层写出循环/递归次数与额外空间，指出主导项与瓶颈，再给一个可实现的优化方向；不臆造未给出的数据范围。',
  },
  {
    id: 'binary-search', name: '二分查找边界模板', category: '算法专题', kind: 'core', priority: 1.9,
    summary: '统一区间定义、循环条件与收缩方向，避免死循环和漏解。',
    tasks: ['hint', 'debug', 'explain', 'learn', 'test', 'knowledge'],
    triggers: ['二分', 'binary search', '有序', '单调', '边界', 'lower_bound', 'upper_bound'],
    guide: '先明确搜索区间是闭区间 [l,r] 还是左闭右开 [l,r)，循环条件与 mid 计算必须配套；每次收缩都要证明不会排除答案，最后检查 l/r 相邻、全不满足与全满足三种边界。',
  },
  {
    id: 'two-pointers', name: '双指针与滑动窗口', category: '算法专题', kind: 'core', priority: 1.7,
    summary: '利用单调性维护窗口或左右端点，把暴力枚举降为线性。',
    tasks: ['hint', 'explain', 'learn', 'knowledge'],
    triggers: ['双指针', '滑动窗口', '窗口', '区间', '子数组', 'two pointers', 'sliding window'],
    guide: '先说明窗口/指针代表的区间含义与单调性从何而来，再写清右指针扩张、左指针收缩的条件及何时更新答案；验证空数组、单元素、全部满足与全部不满足的边界。',
  },
  {
    id: 'prefix-diff', name: '前缀和与差分', category: '算法专题', kind: 'core', priority: 1.6,
    summary: '用前缀和回答区间查询，用差分完成区间修改。',
    tasks: ['hint', 'explain', 'learn', 'knowledge'],
    triggers: ['前缀和', '差分', '区间和', '区间修改', 'prefix sum', 'difference array'],
    guide: '先写出前缀和或差分的定义与下标偏移（建议 1-based 并在 a[0] 留哨兵），明确查询/修改公式，再核对 l=r、越界与下标从 0 开始时最容易出现的 off-by-one。',
  },
  {
    id: 'dp-steps', name: '动态规划五步法', category: '算法专题', kind: 'core', priority: 2.0,
    summary: '状态定义 → 转移方程 → 初始化 → 遍历顺序 → 答案与空间优化。',
    tasks: ['hint', 'explain', 'learn', 'cost', 'knowledge', 'quiz'],
    triggers: ['动态规划', '状态转移', '背包', 'dp', 'knapsack', '子序列', '区间', '状态'],
    guide: '按“状态含义 → 转移来源 → 初始值与无解表示 → 遍历顺序（保证依赖已算）→ 最终答案索引”逐步推导，再用最小样例填表验证；最后说明能否滚动数组或压缩维度及原因。',
  },
  {
    id: 'greedy', name: '贪心策略与正确性证明', category: '算法专题', kind: 'core', priority: 1.9,
    summary: '先猜局部最优策略，再用交换论证或反例验证。',
    tasks: ['hint', 'explain', 'learn', 'knowledge', 'quiz'],
    triggers: ['贪心', 'greedy', '排序后', '交换论证', '局部最优', '策略'],
    guide: '先给出贪心选择标准与排序/优先队列实现；再用交换论证或反证说明为什么不会得到更差解，并举出相邻交换、反例或特殊边界检验；若无法证明，明确指出可能需动态规划。',
  },
  {
    id: 'graph', name: '图论建模与遍历', category: '算法专题', kind: 'core', priority: 1.8,
    summary: '把问题抽象为顶点与边，选择合适存储、遍历或最短路算法。',
    tasks: ['hint', 'explain', 'learn', 'knowledge', 'debug'],
    triggers: ['图论', '最短路', 'bfs', 'dfs', '拓扑排序', '最小生成树', '并查集', 'graph', 'dijkstra'],
    guide: '先明确顶点、边、权值与方向，以及是否存在重边/自环/负权；再选邻接表或矩阵并给出复杂度；遍历时说明 visited 时机与队列/栈的角色，最短路注明是否需堆优化及负权处理。',
  },
  {
    id: 'tree', name: '树与递归结构', category: '算法专题', kind: 'core', priority: 1.6,
    summary: '用子树、遍历序与高度/直径/最近公共祖先等结构刻画树问题。',
    tasks: ['hint', 'explain', 'learn', 'debug', 'knowledge'],
    triggers: ['二叉树', '树', '遍历', '递归', 'lca', '子树', 'tree', 'dfs order'],
    guide: '先确定树根与遍历顺序（先序/后序/层序），明确递归函数返回什么、对左右子树做什么、空节点返回什么；涉及计数或路径问题时检查是否会重复计算并说明节点编号与父子关系。',
  },
  {
    id: 'string', name: '字符串处理与匹配', category: '算法专题', kind: 'core', priority: 1.6,
    summary: '区分字符串与字符数组、处理空格与换行，按需选用哈希/KMP/Trie。',
    tasks: ['hint', 'explain', 'learn', 'debug', 'knowledge'],
    triggers: ['字符串', 'kmp', '哈希', '字典树', '回文', 'string', 'trie', 'manacher'],
    guide: '先确认是否包含空格、大小写与换行，明确下标从 0 开始还是从 1 开始；匹配/哈希/KMP 要说明边界（空串、单字符、全相同）与最坏复杂度，避免在循环里重复拷贝大字符串。',
  },
  {
    id: 'math', name: '数论与组合计数', category: '算法专题', kind: 'core', priority: 1.5,
    summary: '用整除、同余、快速幂、质数筛与组合数递推解决计数问题。',
    tasks: ['hint', 'explain', 'learn', 'knowledge'],
    triggers: ['数论', '质数', '因子', '组合数', '排列', 'gcd', 'lcm', '取模', 'math', 'prime'],
    guide: '先明确是否需要取模及模数是否为质数；组合数注意乘法逆元与预处理阶乘；筛法与快速幂要给出边界（0/1、跨越 int、幂为 0）并检查是否会溢出。',
  },
  {
    id: 'bit', name: '位运算与状态压缩', category: '算法专题', kind: 'extension', priority: 1.3,
    summary: '用二进制位表示集合或状态，简化枚举与存储。',
    tasks: ['hint', 'explain', 'learn', 'knowledge'],
    triggers: ['位运算', '状态压缩', '二进制', 'bitmask', 'lowbit', '异或', 'bit'],
    guide: '先说明每一位代表什么，给出常用操作（判断存在、加入、移除、统计位数、枚举子集）与 lowbit 用法；检查状态数 2^n 与 n 的关系，避免溢出与未初始化。',
  },
  {
    id: 'geometry-game', name: '几何与博弈基础', category: '算法专题', kind: 'extension', priority: 1.2,
    summary: '向量叉积处理位置关系，博弈论用必败态与 SG 函数。',
    tasks: ['hint', 'explain', 'learn', 'knowledge'],
    triggers: ['几何', '向量', '叉积', '博弈', 'sg', 'nim', 'game theory', 'geometry'],
    guide: '几何题优先转成向量与叉积，并注意浮点误差；博弈题先枚举小规模状态找必败态（P-pos），再尝试归纳或计算 SG 值，写清终止条件与边界。',
  },

  /* ---------------- 代码与调试 ---------------- */
  {
    id: 'minimal-repro', name: '最小复现与二分定位', category: '代码与调试', kind: 'core', priority: 2.0,
    summary: '构造能稳定复现的最小输入，再用二分/注释缩小出错范围。',
    tasks: ['debug', 'test', 'free', 'code-review'],
    triggers: ['报错', '错误', 'bug', 'wa', 're', 'tle', '调试', '无法通过', '复现', 'error', 'debug'],
    guide: '先给出能复现问题的最小输入与预期/实际输出，再按“读入 → 预处理 → 主循环 → 输出”或代码行区间二分，标注每一步检查的变量与判断依据；优先定位 1～2 个最可能出错处。',
  },
  {
    id: 'io-check', name: '输入输出格式核对', category: '代码与调试', kind: 'core', priority: 1.9,
    summary: '读入方式、分隔符、换行、大小写与精度是 WA 的高频来源。',
    tasks: ['debug', 'test', 'free'],
    triggers: ['wa', '格式', '输入', '输出', '换行', '空格', 'scanf', 'input', 'format'],
    guide: '先逐条核对题面的输入输出格式：多组数据如何终止、每行几个数、字符串是否含空格、是否多/少换行、浮点精度与大小写；给出一个能暴露格式错误的测试输入。',
  },
  {
    id: 'rubber-duck', name: '橡皮鸭调试', category: '代码与调试', kind: 'core', priority: 1.5,
    summary: '用逐步口述代码执行过程暴露“想当然”的假设。',
    tasks: ['debug', 'explain', 'free'],
    triggers: ['不知道', '奇怪', '想不通', '调试', 'debug', 'explain'],
    guide: '用第一人称按执行顺序口述每行关键代码做了什么、变量此时的值是什么、你的假设是什么，并在假设与代码不一致处停下来指出；不要直接跳到结论。',
  },
  {
    id: 'review-checklist', name: '代码评审清单', category: '代码与调试', kind: 'core', priority: 1.8,
    summary: '从正确性、边界、复杂度、可读性、安全与惯例六方面系统审查。',
    tasks: ['code-review', 'refactor', 'free', 'debug'],
    triggers: ['评审', 'review', '重构', '代码质量', '坏味道', '优化', 'refactor'],
    guide: '按严重程度列出真实问题：先正确性与边界，再复杂度与资源，再可读性与命名，最后语言惯例与安全；每项给出位置、证据、影响、最小修改与可复现测试，没有证据时标注需验证。',
  },
  {
    id: 'oop-modeling-check', name: '面向对象建模核对', category: '代码与调试', kind: 'core', priority: 2.2,
    summary: '用源码证据逐项核对封装、继承、多态与题面建模要求，避免把合法写法误判为缺失。',
    tasks: ['code-review', 'free', 'debug', 'learn', 'review'],
    triggers: ['面向对象', '封装', '继承', '多态', '抽象基类', '派生类', '虚函数', '重写', 'override', 'class', 'oop', '成员方法'],
    guide: '按证据核对：类/结构体与成员方法、访问控制（private/protected，Python 的 _/__ 约定、@property、__slots__）、基类→派生类及数量、虚函数/纯虚函数/override 重写或 Python 抽象方法与 super()；C++ struct 同属类类型，重载/模板仅是编译期多态，C 的结构体+函数模拟按题意视为满足；题目未要求继承/多态时不扣分；只写检测到的证据与行号，不臆测。',
  },
  {
    id: 'refactor-safety', name: '安全重构与等价变换', category: '代码与调试', kind: 'core', priority: 1.6,
    summary: '先固定可观察行为，再小步替换结构并验证等价性。',
    tasks: ['refactor', 'code-review', 'free'],
    triggers: ['重构', '简化', '提取函数', '改名', 'refactor', 'clean'],
    guide: '先明确必须保持的行为、接口与边界，再做小步等价变换（提取函数、消除重复、改命名、简化条件）；不改变输入输出与异常行为，不引入新依赖，并说明如何验证等价。',
  },
  {
    id: 'cross-language', name: '跨语言惯用写法与等价翻译', category: '代码与调试', kind: 'core', priority: 1.6,
    summary: '保持算法与 I/O 语义一致，使用目标语言的惯用库与数据结构。',
    tasks: ['translate', 'free', 'learn', 'code-review'],
    triggers: ['翻译', '转换', 'python', 'c++', 'c语言', 'java', 'translate', 'port'],
    guide: '先对照源语言与目标语言在整数范围、字符串/Unicode、输入分隔、容器与内存管理上的差异；确保任意空白分隔输入与输出格式一致，采用目标语言惯用写法并标注不兼容处。',
  },
  {
    id: 'test-matrix', name: '边界测试矩阵', category: '代码与调试', kind: 'core', priority: 1.9,
    summary: '用最小、最大、退化、重复与特殊结构系统覆盖边界。',
    tasks: ['test', 'free', 'debug', 'quiz'],
    triggers: ['测试', '用例', '边界', 'test', 'edge', '用例设计'],
    guide: '按维度列测试：最小规模（n=0/1）、最大与溢出边界、全相同/严格单调/重复值、无解或多解、特殊结构（链/星/空行/含空格）；每组写输入、预期输出（可手算或精确规则）与覆盖理由，确保彼此不同。',
  },

  /* ---------------- 教学与命题 ---------------- */
  {
    id: 'lesson-boppps', name: 'BOPPPS 课堂设计', category: '教学与命题', kind: 'core', priority: 1.6,
    summary: '导入、目标、前测、参与式学习、后测、总结六环节组织课堂。',
    tasks: ['lesson'],
    triggers: ['教案', '课堂', '45 分钟', '教学', 'lesson'],
    guide: '按 45 分钟分配六环节并写清教师活动、学生活动与时间；每个环节有可观察的产出，课堂提问要指向本课核心误区，课后练习覆盖基础与迁移。',
  },
  {
    id: 'proofreading', name: '题面审校清单', category: '教学与命题', kind: 'core', priority: 1.7,
    summary: '从唯一性、完整性、一致性、可判性检查题面。',
    tasks: ['proof'],
    triggers: ['题面', '校对', '审校', '歧义', 'proof'],
    guide: '逐项检查：目标是否唯一、术语与变量是否定义、输入输出格式与数据范围是否完整、样例是否自洽并有解释、平局/多解/取模/精度是否说明、是否存在模糊或口语化表述；每个问题给位置、严重程度与可直接替换的写法。',
  },
  {
    id: 'problem-writing', name: '原创命题规范', category: '教学与命题', kind: 'core', priority: 1.6,
    summary: '构造题意唯一、数据可造、样例可验算的高质量题目。',
    tasks: ['draft'],
    triggers: ['命题', '出题', '原创题', 'draft', 'problem'],
    guide: '先定核心考点与唯一输出规则，再反推数据范围、时间空间限制与可行算法；所有符号与边界必须定义；至少 2 组互不相同样例并逐组重新验算，写完自检变量范围、无解/并列与样例一致性。',
  },
  {
    id: 'layered-assignment', name: '分层作业与脚手架', category: '教学与命题', kind: 'core', priority: 1.4,
    summary: '基础巩固、综合应用、挑战拓展三层递进，兼顾不同水平。',
    tasks: ['assignment'],
    triggers: ['作业', '分层', '练习', 'assignment'],
    guide: '每层 1～2 题并标注预计用时、验收标准与常见错误；基础题练概念与格式，进阶题需组合两个知识点，挑战题要求优化或迁移；避免三层只是难度数字不同。',
  },
  {
    id: 'rubric', name: '可核查评分细则', category: '教学与命题', kind: 'core', priority: 1.4,
    summary: '把评分拆成可手算或可运行验证的硬性条件。',
    tasks: ['rubric'],
    triggers: ['评分', '细则', 'rubric', '扣分', '满分'],
    guide: '先列满分档必须满足的硬条件，再列部分分档的达成条件与对应分值，最后给扣分项及上限；每条都要能被人工或测试用例核查，避免“思路正确酌情给分”这类无法操作的表述。',
  },
  {
    id: 'analytics', name: '学情数据分析', category: '教学与命题', kind: 'core', priority: 1.4,
    summary: '从提交与得分数据中定位薄弱点、证据局限与教学动作。',
    tasks: ['report'],
    triggers: ['学情', '统计', '通过率', '分析', 'report'],
    guide: '先引用给出的数据指出薄弱专题与失败类型，再说明样本量、口径与缺失数据带来的局限，最后给分层补救任务与可复查的指标；不外推未给出的结论。',
  },
  {
    id: 'scaffold-hints', name: '分级提示脚手架', category: '教学与命题', kind: 'core', priority: 1.6,
    summary: '提示逐级增加信息量，但不直接给出可提交代码。',
    tasks: ['hint', 'tutor'],
    triggers: ['提示', '分级提示', 'hint', '三级', '思路', '解题'],
    guide: '第一级只点知识点与观察对象；第二级给关键转化/公式/数据结构；第三级给接近可实现的步骤与边界注意；不出现完整可提交代码，每级比上一级多给一点但保留思考空间。',
  },

  /* ---------------- 检索与研究 ---------------- */
  {
    id: 'query-decomposition', name: '检索式拆解与多轮改写', category: '检索与研究', kind: 'core', priority: 1.5,
    summary: '把口语问题拆成核心词、意图词、中英术语与站点限定查询。',
    tasks: ['free', 'knowledge', 'knowledge-base', 'search'],
    triggers: ['搜索', '检索', '查资料', '最新', 'search', 'research', 'source'],
    guide: '先抽取实体/术语与意图（定义、区别、报错、教程、官方文档），去掉客套词与隐私；按中英术语、官方文档站内查询、验证角度拆成 2～3 条查询，结果不足时再换角度而不是重复原句。',
  },
  {
    id: 'source-evaluation', name: '来源可信度评估', category: '检索与研究', kind: 'core', priority: 1.6,
    summary: '按官方文档、权威资料、技术社区、一般网页分层权衡证据。',
    tasks: ['knowledge', 'free', 'code-review', 'learn'],
    triggers: ['来源', '资料', '依据', '文献', '参考', '引用', 'source', 'reference'],
    guide: '优先引用官方文档与权威资料，社区内容只作补充；核查作者/站点、发布时间与适用范围，区分事实、观点与推测；相互矛盾时并列证据并说明倾向，无法核实时明确标注。',
  },
  {
    id: 'cross-verify', name: '多源交叉验证', category: '检索与研究', kind: 'core', priority: 1.6,
    summary: '用至少两个独立来源相互印证，并主动寻找反例与局限。',
    tasks: ['knowledge', 'free', 'learn', 'code-review', 'search'],
    triggers: ['验证', '对比', '区别', '是否', '真的', 'verify', 'compare'],
    guide: '对关键结论至少用两个独立来源核对，优先官方文档；检查不同来源是否在定义、范围与结论上一致，主动补充反例、边界或已知局限，证据不足处降低确定性表述。',
  },
  {
    id: 'multimodal', name: '多模态资料鉴别', category: '检索与研究', kind: 'extension', priority: 1.3,
    summary: '视频、图片、音频来源只依据可核实的标题、描述与页面信息引用。',
    tasks: ['knowledge', 'free', 'photo', 'screenshot', 'handwriting'],
    triggers: ['视频', '图片', '音频', '播客', '图解', 'video', 'image', 'audio'],
    guide: '优先查看可核实文字说明、字幕或页面元信息；无法确认的细节不当作事实；需要精确内容时提示用户查看原视频/图片或补充文字材料，避免猜测画面、语音或播放内容。',
  },
  {
    id: 'citation', name: '引用与证据标注', category: '检索与研究', kind: 'core', priority: 1.5,
    summary: '关键结论紧跟真实编号，区分资料事实与通用知识。',
    tasks: ['knowledge', 'free', 'learn', 'proof', 'report'],
    triggers: ['引用', '来源', '资料', '编号', 'citation', 'cite'],
    guide: '每个关键结论在句末标注对应资料编号 [1]，只使用真实存在的编号；不把多来源合并成未出现的编号；资料未覆盖的内容标注「通用知识补充」并说明边界。',
  },
  {
    id: 'reading-notes', name: '资料精读与结构化笔记', category: '检索与研究', kind: 'extension', priority: 1.2,
    summary: '长资料先建结构再摘要素，保留定义、公式与关键数据。',
    tasks: ['knowledge', 'learn', 'free', 'review'],
    triggers: ['文档', '阅读', '精读', '总结资料', '笔记', 'document'],
    guide: '先给资料目录/主题结构，再按“核心定义—关键公式/数据—示例—限制”抽取要点，标明出处位置；不平均用力摘抄，遇到矛盾或缺失单独列出待核对项。',
  },

  /* ---------------- 表达与扩展 ---------------- */
  {
    id: 'structured-output', name: '结构化输出（表格 / JSON）', category: '表达与扩展', kind: 'extension', priority: 1.2,
    summary: '信息较多时用表格或 JSON 组织，字段稳定、可机器读取。',
    tasks: ['free', 'assignment', 'rubric', 'report', 'knowledge'],
    triggers: ['表格', '清单', '对比', '结构化', 'json', 'table'],
    guide: '对比类信息优先用表格（维度作为行、方案作为列），复杂字段用稳定键名的 JSON；先给字段含义，再给内容，不混入解释性长句。',
  },
  {
    id: 'format-math', name: '排版、公式与代码规范', category: '表达与扩展', kind: 'core', priority: 1.3,
    summary: 'Markdown 层次清晰，代码带语言标记，公式用 LaTeX。',
    tasks: ['*'],
    triggers: ['格式', '公式', '排版', 'markdown', 'latex'],
    guide: '结论先行并用小标题分段；代码放带语言标记的代码块，数学公式用 LaTeX；变量、下标与复杂度写法一致；不混用中英文标点，不输出无意义寒暄。',
  },
  {
    id: 'prompt-engineering', name: '提示词与 AI 协作学习', category: '表达与扩展', kind: 'extension', priority: 1.3,
    summary: '把目标、材料、约束与验收标准说清，迭代获得更好回答。',
    tasks: ['free', 'lesson', 'assignment'],
    triggers: ['提示词', 'prompt', 'ai', '大模型', 'ai 使用'],
    guide: '给出“角色/背景 → 输入材料 → 明确任务 → 约束与输出格式 → 自查标准”的模板；提示用户补充可验证的例子与边界，强调 AI 结果须人工核对，不能直接作为考试答案。',
  },
  {
    id: 'academic-integrity', name: '学术诚信与 AI 使用边界', category: '表达与扩展', kind: 'core', priority: 1.5,
    summary: 'AI 用于理解与自查，不能替代考试或作业中的独立完成。',
    tasks: ['free', 'hint', 'quiz', 'learn'],
    triggers: ['作弊', '代写', '考试', '作业', '直接给答案', 'cheat', 'homework'],
    guide: '考试与独立作业中不提供可直接提交的答案，改为讲解思路、给出分级提示与自查方法；提示学生遵守课程与监考规则，引用 AI 辅助时按课程要求声明。',
  },
  {
    id: 'privacy', name: '隐私脱敏与安全', category: '表达与扩展', kind: 'core', priority: 1.4,
    summary: '处理日志、截图与统计前先去除身份、密钥与敏感数据。',
    tasks: ['*'],
    triggers: ['密码', '密钥', 'token', '学号', '手机号', '隐私', '脱敏', 'password', 'secret'],
    guide: '提醒先遮盖姓名、学号、手机号、密钥、令牌与服务器地址；示例中用占位符替换，不要求用户提供真实凭据；遇到索要隐私或密钥的请求简短拒绝并说明原因。',
  },
  {
    id: 'bilingual', name: '中英术语对照', category: '表达与扩展', kind: 'extension', priority: 1.1,
    summary: '给出规范英文术语，便于查官方文档与英文题面。',
    tasks: ['learn', 'free', 'knowledge', 'quiz'],
    triggers: ['英文', '术语', '翻译', 'english', 'terminology'],
    guide: '首次出现关键术语时附英文原名与缩写（如 Time Limit Exceeded, TLE），并保持同一术语在全文一致；翻译题目时保留输入输出格式与数学关系。',
  },
  {
    id: 'diagram-plan', name: '图解与思维导图规划', category: '表达与扩展', kind: 'extension', priority: 1.1,
    summary: '把关系与流程转成 Mermaid/ASCII 图或大纲，帮助建立结构。',
    tasks: ['learn', 'knowledge', 'free', 'lesson'],
    triggers: ['思维导图', '流程图', '图解', '架构', 'diagram', 'flowchart'],
    guide: '先用文字给出层级或步骤，再给一个简洁的 Mermaid 或 ASCII 图；图中只保留核心节点，避免超过 10 个节点，并说明箭头方向与条件。',
  },
  {
    id: 'long-document', name: '长文档分块精读', category: '表达与扩展', kind: 'extension', priority: 1.3,
    summary: '面对超长材料先分段抽取，再汇总冲突与缺口。',
    tasks: ['knowledge', 'free', 'learn', 'proof', 'report'],
    triggers: ['很长', '长文', '全文', '截取', '文档', 'document'],
    guide: '若材料可能被截取，先说明基于可见部分；按小节抽取要点与术语表，再汇总整体结论、相互矛盾处与缺失信息，不假设未展示内容。',
  },
  {
    id: 'analogy', name: '类比与可视化讲解', category: '表达与扩展', kind: 'extension', priority: 1.1,
    summary: '用生活类比建立直觉，再回到严格定义与方法。',
    tasks: ['learn', 'free', 'knowledge', 'explain'],
    triggers: ['类比', '通俗', '形象', '直觉', 'analogy', 'intuition'],
    guide: '先给一个贴切的生活类比并说明对应关系，再给出严格定义与一个小例子，最后指出类比在哪些边界会失效，避免用类比替代证明。',
  },
  {
    id: 'checklist-summary', name: '可执行清单与下一步', category: '表达与扩展', kind: 'extension', priority: 1.2,
    summary: '把建议收敛为可勾选的行动项与验证标准。',
    tasks: ['free', 'review', 'report', 'assignment', 'rubric'],
    triggers: ['下一步', '计划', '清单', '怎么做', 'checklist', 'todo'],
    guide: '结尾给出不超过 5 条可执行行动项，每条包含动作与完成标准（可勾选），并标注优先级；不要泛泛建议“多练习/多看书”。',
  },
];

const normalize = value => String(value ?? '').toLowerCase();
const isMatch = (trigger, text) => trigger instanceof RegExp ? trigger.test(text) : text.includes(normalize(trigger));

export function skillById(id) {
  return SKILLS.find(skill => skill.id === id) || null;
}

const TASK_HINTS = {
  free: '自由对话 问答 解释',
  hint: '提示 分级提示 解题 hint',
  debug: '调试 报错 诊断 debug',
  cost: '复杂度 分析 性能 cost',
  test: '测试 边界 用例 test',
  explain: '推演 执行过程 explain',
  review: '复习 错因 复盘 review',
  quiz: '自测 出题 quiz',
  learn: '概念 讲解 学习 learn',
  knowledge: '知识库 检索 引用 knowledge',
  lesson: '教案 课堂 lesson',
  proof: '题面 校对 proof',
  draft: '原创 命题 draft',
  assignment: '作业 分层 assignment',
  rubric: '评分 细则 rubric',
  report: '学情 分析 report',
  'code-review': '代码评审 审查 review',
  complete: '补全 complete',
  refactor: '重构 refactor',
  translate: '翻译 translate',
  photo: '图片 识题 photo',
  handwriting: '手写 转录 handwriting',
  screenshot: '截图 报错 screenshot',
  generate: '出题 生成 测试点 generate',
};

/** 技能目录（供前端展示与提示词工作台使用；不暴露内部触发器正则）。 */
export function skillCatalog() {
  const categories = [];
  for (const skill of SKILLS) {
    let group = categories.find(item => item.name === skill.category);
    if (!group) { group = { name: skill.category, skills: [] }; categories.push(group); }
    group.skills.push({
      id: skill.id, name: skill.name, category: skill.category, kind: skill.kind,
      summary: skill.summary, tasks: [...skill.tasks],
    });
  }
  return { total: SKILLS.length, categories };
}

/**
 * 按任务与材料匹配技能：任务亲和 + 触发词命中 + 优先级，同一分类尽量不重复。
 * 返回按得分降序的技能数组，供 skillPrompt / 测试使用。
 */
export function selectSkills(task, material = '', { limit = 2, minScore = 2.6 } = {}) {
  const text = normalize(material).slice(0, 3000) + ' ' + normalize(TASK_HINTS[task] || '');
  const scored = SKILLS.map(skill => {
    const taskFit = skill.tasks.includes('*') ? 0.4 : skill.tasks.includes(task) ? 3 : 0;
    const hits = skill.triggers.filter(trigger => isMatch(trigger, text)).length;
    const score = taskFit + Math.min(hits, 3) * 1.6 + (skill.priority || 1) * 0.5;
    return { skill, score, hits, taskFit };
  }).filter(item => item.score >= minScore && (item.taskFit > 0 || item.hits > 0));
  scored.sort((a, b) => b.score - a.score || a.skill.id.localeCompare(b.skill.id));
  const picked = [];
  for (const item of scored) {
    if (picked.length >= limit) break;
    if (!picked.includes(item.skill)) picked.push(item.skill);
  }
  return picked;
}

/** 把匹配技能格式化为可注入提示词的紧凑文本；无匹配时返回空串。 */
export function skillPrompt(task, material = '', { limit = 2, budget = 420 } = {}) {
  const picked = selectSkills(task, material, { limit });
  if (!picked.length) return '';
  const lines = ['【匹配技能】以下方法用于提升质量，不改变任务要求的输出结构与字数限制：'];
  let used = lines[0].length;
  for (const skill of picked) {
    const line = `- ${skill.name}（${skill.category}）：${skill.guide}`;
    if (used + line.length > budget) break;
    lines.push(line);
    used += line.length;
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

/** 兼容简写：按任务取技能列表（不含提示词拼接）。 */
export function skillsFor(task, material = '', limit = 2) {
  return selectSkills(task, material, { limit }).map(({ id, name, category, summary, kind }) => ({ id, name, category, summary, kind }));
}
