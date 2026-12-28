/**
 * 离线工作台静态数据：代码模板、速查手册与自测题库。
 * 纯数据模块，无 DOM 依赖，可被离线工作台与回归脚本共同引用。
 */

export const DRAFT_TEMPLATES = [
  {
    id: 'python-solve', label: 'Python 主程序', title: 'Python 主程序', language: 'python',
    code: [
      'import sys',
      '',
      '',
      'def solve():',
      '    data = sys.stdin.read().split()',
      '    if not data:',
      '        return',
      '    n = int(data[0])',
      '    print(n)',
      '',
      '',
      'if __name__ == "__main__":',
      '    solve()',
      '',
    ].join('\n'),
  },
  {
    id: 'c-solve', label: 'C 主程序', title: 'C 主程序', language: 'c',
    code: [
      '#include <stdio.h>',
      '#include <string.h>',
      '',
      'int main(void) {',
      '    int n;',
      '    if (scanf("%d", &n) != 1) return 0;',
      '    printf("%d\\n", n);',
      '    return 0;',
      '}',
      '',
    ].join('\n'),
  },
  {
    id: 'cpp-solve', label: 'C++ 主程序', title: 'C++ 主程序', language: 'cpp',
    code: [
      '#include <bits/stdc++.h>',
      'using namespace std;',
      '',
      'int main() {',
      '    ios::sync_with_stdio(false);',
      '    cin.tie(nullptr);',
      '    int n;',
      '    if (!(cin >> n)) return 0;',
      '    cout << n << \'\\n\';',
      '    return 0;',
      '}',
      '',
    ].join('\n'),
  },
  {
    id: 'notes', label: 'Markdown 笔记', title: '学习笔记', language: 'text',
    code: '# 学习笔记\n\n- 要点 1：\n- 要点 2：\n- 待解决问题：\n',
  },
];

export const REFERENCE_CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'c', label: 'C 语言' },
  { id: 'cpp', label: 'C++ / STL' },
  { id: 'python', label: 'Python' },
  { id: 'algo', label: '算法与复杂度' },
  { id: 'judge', label: '判题与调试' },
];

export const REFERENCE = [
  {
    id: 'c-io', category: 'c', title: '输入输出与格式符',
    keywords: 'scanf printf 格式符 占位符 输入 输出 精度 fgets 多组数据',
    items: [
      {
        label: '常用格式符',
        code: 'int / long long   → %d / %lld\nunsigned          → %u / %llu\ndouble            → %f（scanf 读取 double 也用 %lf）\n字符 / 字符串     → %c / %s\n指针地址          → %p\n八进制 / 十六进制 → %o / %x\n宽度与小数位      → %5d  %-5d  %.2f  %05d',
      },
      {
        label: 'scanf 要点',
        text: 'scanf 的普通变量参数需要取地址（如 &n），数组名与字符数组可直接传入；%s 读到空白字符为止，读整行用 fgets(buf, sizeof buf, stdin)。多组数据用 while (scanf("%d", &n) == 1) 或 while (scanf("%d", &n) != EOF)。gets 已被 C11 移除，不应使用。',
      },
      {
        label: '输出精度与行末格式',
        code: 'printf("%.2f\\n", (double)sum / n); // 保留两位小数\nprintf("%d %d\\n", a, b);           // 行末不要多余空格',
      },
    ],
  },
  {
    id: 'c-lib', category: 'c', title: '常用库函数',
    keywords: 'string.h strlen strcpy strcmp malloc free qsort fopen math.h',
    items: [
      {
        label: '字符串函数（string.h）',
        code: 'strlen(s)            长度，不含结尾 \'\\0\'\nstrcpy(dst, src)     字符串复制（dst 容量需足够）\nstrncpy / strncat    限定长度的复制与拼接\nstrcmp(a, b)         相等返回 0；a < b 返回负数\nstrchr(s, ch)        查找字符，返回指针或 NULL',
      },
      {
        label: '内存与转换（stdlib.h / string.h）',
        code: 'malloc(size) / calloc(n, size) / realloc(p, size) / free(p)\nmemset(p, 0, size);        // 按字节填充\nmemcpy(dst, src, size);    // 内存拷贝\nabs(x) / atoi(s) / strtol(s, NULL, 10) / qsort(...)',
      },
      {
        label: '数学与文件（math.h / stdio.h）',
        text: 'sqrt、pow、fabs 等函数来自 math.h，部分编译器需要额外链接数学库（如 gcc 加 -lm）。文件用 fopen(path, "r") 打开，失败返回 NULL，使用前必须判空，结束时 fclose 关闭。',
      },
    ],
  },
  {
    id: 'c-pointer', category: 'c', title: '指针与数组',
    keywords: '指针 数组 地址 传参 sizeof 数组指针 指针数组 值传递',
    items: [
      {
        label: '指针与数组的关系',
        code: 'int a[5] = {1, 2, 3, 4, 5};\nint *p = a;           // 等价于 &a[0]\n*(p + i)  ==  a[i]    // 指针算术按元素类型步进\n// p + 1 与 p 的地址相差 sizeof(int) 字节',
      },
      {
        label: '指针数组与数组指针',
        code: 'int *p[3];      // 指针数组：3 个 int* 元素\nint (*p)[3];    // 数组指针：指向含 3 个 int 的数组',
      },
      {
        label: '函数传参（值传递）',
        text: 'C 语言参数按值传递。要在函数内修改实参，需要传指针，例如 void inc(int *x) { (*x)++; }，调用 inc(&n)。数组作为参数时会退化为指针，函数内无法用 sizeof 求长度，需额外传入长度。',
      },
    ],
  },
  {
    id: 'c-struct', category: 'c', title: '结构体、链表与文件',
    keywords: 'struct typedef 结构体 链表 节点 malloc 文件 fopen fgets fclose',
    items: [
      {
        label: '结构体定义与访问',
        code: 'typedef struct Node {\n    int value;\n    struct Node *next;\n} Node;\n\nNode n = {1, NULL};\nNode *p = &n;\np->value = 2;   // 指针用 ->，结构体变量用 .',
      },
      {
        label: '动态链表节点',
        code: 'Node *node = malloc(sizeof(Node));\nif (node == NULL) { /* 处理分配失败 */ }\nnode->value = x;\nnode->next = head;\nhead = node;',
      },
      {
        label: '文件读写',
        code: 'FILE *fp = fopen("data.txt", "r");\nif (fp == NULL) { /* 打开失败 */ }\nchar line[256];\nwhile (fgets(line, sizeof line, fp) != NULL) { /* 逐行处理 */ }\nfclose(fp);',
      },
    ],
  },
  {
    id: 'c-pitfall', category: 'c', title: '常见易错点',
    keywords: '易错 陷阱 赋值 判等 溢出 整数除法 浮点 数组越界 未初始化 内存泄漏',
    items: [
      {
        label: '判等与赋值',
        text: 'if (a = 1) 是赋值表达式，条件恒为真；比较应写 if (a == 1)。同时注意 &（按位与）与 &&（逻辑与）、| 与 || 的区别，以及运算符优先级。',
      },
      {
        label: '整数运算与溢出',
        text: '两个 int 相除结果仍为整数（7 / 2 == 3），需要小数时先转换为 double。int 通常为 4 字节，累加结果超过约 21 亿会溢出，应改用 long long。浮点数不要直接用 == 比较，可用 fabs(a - b) < 1e-9。',
      },
      {
        label: '数组与字符串边界',
        text: 'int a[10] 的合法下标是 0～9；char s[10] 存放长度 9 的字符串，还需要给结尾 \'\\0\' 留 1 字节。sizeof(s) 包含 \'\\0\'，strlen(s) 不包含。char *s = "abc" 指向字符串字面量，不可修改，应改为 char s[] = "abc"。',
      },
      {
        label: '内存使用',
        text: 'malloc 之后必须判空，不再使用时 free；free(NULL) 安全，但重复 free 同一指针或释放栈变量地址属于未定义行为。释放后及时把指针置 NULL，避免悬空访问。',
      },
    ],
  },
  {
    id: 'cpp-stl', category: 'cpp', title: 'C++ 容器与算法',
    keywords: 'vector string map set queue priority_queue sort lower_bound lambda 引用',
    items: [
      {
        label: '常用容器操作',
        code: 'vector<int> v;  v.push_back(1);  v.size();  v.empty();\nsort(v.begin(), v.end());                 // 默认升序\nsort(v.begin(), v.end(), greater<int>()); // 降序\nstring s = "abc";  s += "d";  s.substr(1, 2);\n\nmap<string, int> mp;  mp["a"]++;  // 不存在时默认 0\nset<int> st;  st.insert(3);  st.count(3);\nqueue<int> q;  q.push(1);  q.front();  q.pop();\npriority_queue<int> pq;  // 默认大根堆',
      },
      {
        label: '输入加速与二分',
        code: 'ios::sync_with_stdio(false);\ncin.tie(nullptr);\n\nauto it = lower_bound(v.begin(), v.end(), x); // 第一个 >= x\nint idx = lower_bound(v.begin(), v.end(), x) - v.begin();',
      },
      {
        label: '自定义排序与引用传参',
        code: 'sort(items.begin(), items.end(), [](const Item &a, const Item &b) {\n    return a.score != b.score ? a.score > b.score : a.id < b.id;\n});\n\nvoid add(vector<int> &v, int x) { v.push_back(x); } // 引用避免拷贝',
      },
    ],
  },
  {
    id: 'python-io', category: 'python', title: 'Python 输入与数据结构',
    keywords: 'input sys.stdin split map list dict set deque heap copy 排序',
    items: [
      {
        label: '输入输出模板',
        code: 'import sys\ndata = sys.stdin.read().split()\nn = int(data[0]) if data else 0\nprint(n)\n\n# 按行读取整数\nnums = list(map(int, input().split()))\nprint(f"{sum(nums)}")',
      },
      {
        label: '列表、切片与拷贝',
        code: 'a = [1, 2, 3, 4]\na[1:3]        # [2, 3]\na[::-1]       # 反转（新列表）\nb = a.copy()  # 浅拷贝；b = a 只是同一个引用\n[x * x for x in range(5) if x % 2 == 0]  # [0, 4, 16]',
      },
      {
        label: '字典、集合与常用内置',
        code: 'd = {"a": 1}\nd.get("b", 0)        # 安全取值，不抛 KeyError\nfor key, value in d.items(): ...\n\nsorted(nums, reverse=True)\nsorted(items, key=lambda x: x[1])  # 按第二项排序\nfrom collections import deque; q = deque([1]); q.popleft()\nimport heapq; heapq.heappush(h, 3); heapq.heappop(h)',
      },
    ],
  },
  {
    id: 'python-tips', category: 'python', title: 'Python 技巧与注意',
    keywords: 'f-string 格式化 range 整除 列表推导式 字符串 常用函数',
    items: [
      {
        label: '格式化与常用操作',
        code: 'name, score = "R", 9\ns = f"{name}: {score:.2f}"\n# 旧写法："%s: %.2f" % (name, score)\n\nord("A")  # 65；chr(65) -> "A"\nlen(s) / s.strip() / s.split() / " ".join(parts)\nsum(nums) / min(nums) / max(nums)',
      },
      {
        label: '常见易错',
        text: 'for i in range(1, 5) 产生 1、2、3、4，不包含 5；list(map(int, input().split())) 只能读取一行，多行输入用循环或 sys.stdin.read().split()。遍历列表时同时删除元素会漏项，可遍历副本或构建新列表。整数除法用 //，/ 总是返回浮点数。',
      },
    ],
  },
  {
    id: 'algo-complexity', category: 'algo', title: '复杂度与数据范围',
    keywords: '复杂度 时间复杂度 数据范围 排序 二分 堆 map set vector',
    items: [
      {
        label: '常见复杂度量级',
        code: 'O(1) < O(log n) < O(n) < O(n log n) < O(n^2) < O(2^n) < O(n!)',
      },
      {
        label: '按数据范围选择算法',
        code: 'n ≤ 10        阶乘级搜索 / 全排列\nn ≤ 20        子集枚举、状态压缩（约 2^20 ≈ 1e6）\nn ≤ 300       O(n^3) 动态规划 / Floyd\nn ≤ 5000      O(n^2) 枚举或动态规划\nn ≤ 1e5       O(n log n) 排序、二分、堆\nn ≤ 1e6       O(n) 线性扫描、前缀和',
      },
      {
        label: '常用结构的操作代价',
        text: 'vector 尾部追加均摊 O(1)，中间插入 / 删除 O(n)；map 与 set 查找为 O(log n)；unordered_map 平均 O(1)，冲突最坏 O(n)；堆的插入与取出均为 O(log n)。',
      },
    ],
  },
  {
    id: 'algo-idea', category: 'algo', title: '常用算法思路',
    keywords: '二分 边界 前缀和 滑动窗口 BFS DFS 动态规划 记忆化 贪心',
    items: [
      {
        label: '二分查找（左闭右闭区间）',
        code: 'int lo = 0, hi = n - 1;\nwhile (lo <= hi) {\n    int mid = lo + (hi - lo) / 2;  // 避免加法溢出\n    if (a[mid] == target) return mid;\n    if (a[mid] < target) lo = mid + 1;\n    else hi = mid - 1;\n}\nreturn -1;',
      },
      {
        label: '前缀和与滑动窗口',
        text: '多次查询区间和时预处理 pre[i + 1] = pre[i] + a[i]，区间 [l, r] 的和为 pre[r + 1] - pre[l]。求满足条件的最长或最短连续子段，若左右端点单调不回退，可用双指针滑动窗口把 O(n^2) 降为 O(n)。',
      },
      {
        label: '搜索与动态规划',
        text: 'BFS 用队列，适合无权图最短路与最少步数；DFS 用递归或栈，适合连通性、排列组合与回溯。动态规划需要明确阶段、状态与转移方程，注意初始化与边界；递归搜索若重复计算子问题，可用记忆化数组避免超时。',
      },
    ],
  },
  {
    id: 'judge-result', category: 'judge', title: '判题结果与排查',
    keywords: 'AC WA TLE MLE RE CE 判题结果 行末空格 换行 精度 多组输入 溢出',
    items: [
      {
        label: '常见判题结果',
        code: 'Accepted (AC)               通过全部测试点\nWrong Answer (WA)           输出与期望不一致（格式、边界、精度）\nTime Limit Exceeded (TLE)   超时（复杂度、死循环）\nMemory Limit Exceeded (MLE) 内存超限（数组大小、未释放内存）\nRuntime Error (RE)          运行崩溃（越界、空指针、除以 0）\nCompile Error (CE)          编译失败（看首条报错的文件与行号）',
      },
      {
        label: '输出格式问题',
        text: '行末多余空格、缺少换行、多组数据之间少了空行都可能被判错；请严格按题目要求输出。浮点数按题目要求保留小数位，注意精度（如 %.6f）。大小写与全角 / 半角符号也会影响结果。',
      },
      {
        label: '多组输入与数据范围',
        text: '题目未说明数据组数时用 while (scanf("%d", &n) != EOF)；在每组数据开始时重新初始化计数、数组等变量。估算最坏情况下的时间与内存，超过 1e9 次的基本运算通常会超时。',
      },
    ],
  },
  {
    id: 'debug-test', category: 'judge', title: '调试与自测',
    keywords: '调试 边界 特殊值 对拍 assert 测试 自测 输出调试',
    items: [
      {
        label: '边界与特殊值',
        text: '至少检查最小输入、最大输入、全部相同、已有序、逆序、负数、0、空输入等情况；计数与求和注意溢出，使用 long long 或先验证范围。提交前先用题目样例与自造小数据核对结果。',
      },
      {
        label: '断言与输出调试',
        code: '// 需要 #include <assert.h>\nassert(0 <= index && index < n);\n\n// C++ 临时调试输出（提交前删除）：\n// cerr << "n=" << n << " ans=" << ans << endl;',
      },
      {
        label: '排查顺序',
        text: '先读清题意与输入输出格式，确认变量类型与初始化；RE 优先检查数组下标与空指针；WA 优先检查边界与多组数据重置；TLE 先估算复杂度，再检查是否有重复计算或循环变量未更新。',
      },
    ],
  },
];

export const QUIZ_CATEGORIES = {
  cbasics: 'C 语言基础',
  cpointer: '指针与内存',
  cstruct: '结构体与文件',
  ds: '数据结构',
  algo: '算法与复杂度',
  python: 'Python 基础',
};

export const CARD_DECKS = [
  { id: 'c-basics', label: 'C 基础' },
  { id: 'c-pointer', label: '指针与内存' },
  { id: 'ds', label: '数据结构' },
  { id: 'algo', label: '算法与复杂度' },
  { id: 'python', label: 'Python' },
  { id: 'judge', label: '判题与工程' },
];

export const CARD_INTERVALS = {
  again: { label: '不熟', hint: '10 分钟后', ms: 10 * 60 * 1000, box: 1 },
  ok: { label: '一般', hint: '1 天后', ms: 24 * 60 * 60 * 1000, box: 2 },
  good: { label: '熟练', hint: '3 天后', ms: 3 * 24 * 60 * 60 * 1000, box: 3 },
};

export const FLASHCARDS = [
  /* ---------- C 基础（8） ---------- */
  { id: 'f-c01', deck: 'c-basics', front: 'static 修饰局部变量、全局变量和函数分别有什么作用？', back: '修饰局部变量：存放在静态区，生命周期延长到程序结束且只初始化一次；修饰全局变量 / 函数：限制链接属性为内部链接，仅当前源文件可见。', tip: '函数内 static 变量 = 只初始化一次、跨调用保留值。' },
  { id: 'f-c02', deck: 'c-basics', front: 'volatile 关键字的作用与典型场景？', back: '告诉编译器该对象可能被程序之外的因素改变，每次访问都必须从内存重新读取，禁止把访问优化掉或缓存到寄存器。', tip: '常用于硬件寄存器、中断服务程序中修改的标志变量。' },
  { id: 'f-c03', deck: 'c-basics', front: '#define 宏与 const 常量有什么区别？', back: '宏在预处理阶段做文本替换，没有类型检查与作用域；const 是真正的只读变量，有类型、有作用域，受编译器检查，调试器可见。', tip: '带参数的宏要加括号，防止表达式优先级问题。' },
  { id: 'f-c04', deck: 'c-basics', front: 'sizeof 与 strlen 的区别？', back: 'sizeof 是运算符，编译期求对象占用字节数（字符数组包含结尾 \'\\0\'）；strlen 是库函数，运行期数到 \'\\0\' 为止的字符个数（不包含 \'\\0\'）。', tip: 'char s[] = "abc" 时 sizeof(s) == 4，strlen(s) == 3。' },
  { id: 'f-c05', deck: 'c-basics', front: 'printf 中 %.2f、%5d、%-5d、%05d 分别表示什么？', back: '%.2f：保留两位小数；%5d：最小宽度 5，右对齐空格补齐；%-5d：宽度 5，左对齐；%05d：宽度 5，左侧补 0。', tip: '宽度是最小宽度，数字更长时会完整输出不会截断。' },
  { id: 'f-c06', deck: 'c-basics', front: 'do { ... } while (cond); 与 while 循环的关键区别？', back: 'do-while 先执行循环体再判断条件，循环体至少执行一次，且 while(...) 末尾必须有分号；while 可能一次也不执行。', tip: '适合「先读入再判断是否继续」的输入场景。' },
  { id: 'f-c07', deck: 'c-basics', front: 'C 语言常见运算符优先级从高到低大致顺序？', back: '[] () . -> → 单目（! ~ ++ -- (类型) sizeof）→ 乘除模 → 加减 → 移位 → 关系 → 相等 → 位与 → 异或 → 位或 → 逻辑与 → 逻辑或 → 条件 ?: → 赋值 → 逗号。', tip: '记不清优先级就用括号明确，尤其是位运算与逻辑运算混用时。' },
  { id: 'f-c08', deck: 'c-basics', front: '为什么不能用 == 直接比较两个浮点数？应怎么写？', back: '浮点数以二进制近似存储，运算会产生舍入误差，直接相等比较可能意外失败；应判断两者差值绝对值小于误差范围，如 fabs(a - b) < 1e-9。', tip: '比较大小也要考虑误差，如 a - b > 1e-9 再认为 a > b。' },

  /* ---------- 指针与内存（8） ---------- */
  { id: 'f-p01', deck: 'c-pointer', front: '数组元素 a[i] 用指针如何表示？数组名作函数参数时有什么变化？', back: 'a[i] 等价于 *(a + i)。数组名作函数参数时退化为指向首元素的指针，函数内 sizeof(参数) 得到的是指针大小，无法求数组长度，需额外传长度。', tip: 'a + i 按元素类型步进，char* 加 1 走 1 字节，int* 加 1 走 sizeof(int) 字节。' },
  { id: 'f-p02', deck: 'c-pointer', front: 'char *s = "abc"; 与 char s[] = "abc"; 有什么本质区别？', back: '前者把指针指向字符串字面量（只读存储区），不能修改内容；后者是栈上的字符数组，复制了 4 个字节（含 \'\\0\'），可以随意修改元素。', tip: '想修改字符串内容必须用字符数组。' },
  { id: 'f-p03', deck: 'c-pointer', front: 'int *p[3]; 与 int (*p)[3]; 分别是什么类型？', back: 'int *p[3] 是指针数组：含 3 个 int* 元素的数组；int (*p)[3] 是数组指针：指向「含 3 个 int 的数组」的指针。', tip: '[] 优先级高于 *，括号改变了结合顺序。' },
  { id: 'f-p04', deck: 'c-pointer', front: '什么是野指针与悬空指针？如何规避？', back: '野指针是未初始化的指针，指向不确定地址；悬空指针指向已释放或已失效的内存（如 free 之后）。规避：定义时初始化为 NULL，free 后立即置 NULL，使用前判空，不返回局部变量地址。', tip: 'free(p); p = NULL; 成对出现。' },
  { id: 'f-p05', deck: 'c-pointer', front: 'malloc、calloc、realloc 的区别与注意事项？', back: 'malloc(n) 分配 n 字节不初始化；calloc(cnt, size) 分配并清零；realloc(p, size) 调整已分配块大小，可能移动内存地址并返回新指针，失败返回 NULL 且原块仍有效。', tip: '不要写 p = realloc(p, n); 会丢失原指针；先存到 tmp 再判断。' },
  { id: 'f-p06', deck: 'c-pointer', front: 'C 程序运行时内存分为哪几个主要区域？', back: '栈区（局部变量、函数参数与返回地址，自动回收）；堆区（malloc / free 手动管理）；全局 / 静态区（全局变量与 static 变量）；常量区（字符串字面量等只读数据）；代码区（机器指令）。', tip: '函数内大数组会占栈空间，容易栈溢出。' },
  { id: 'f-p07', deck: 'c-pointer', front: '如何声明一个指向「返回 int、接收两个 int 参数的函数」的函数指针？', back: 'int (*fp)(int, int);，之后可赋值 fp = add; 并通过 fp(1, 2) 调用。', tip: '函数名本身可以当作函数地址使用，&add 与 add 相同。' },
  { id: 'f-p08', deck: 'c-pointer', front: '什么是结构体内存对齐？为什么调整成员顺序能减小 sizeof？', back: '编译器为了让每个成员地址满足其对齐要求，会在成员之间插入填充字节，结构体总大小也按最大成员对齐值取整。把大对齐成员放前面、相同类型放一起，可以减少填充。', tip: 'char 后跟 int 通常有 3 字节填充；可用 sizeof 与 offsetof 验证。' },

  /* ---------- 数据结构（8） ---------- */
  { id: 'f-d01', deck: 'ds', front: '栈和队列的特点与典型应用场景？', back: '栈：后进先出（LIFO），只在栈顶操作；用于函数调用栈、括号匹配、表达式求值、DFS。队列：先进先出（FIFO），队尾入队队首出队；用于 BFS、任务缓冲、滑动窗口。', tip: 'BFS 用队列，DFS 用栈或递归。' },
  { id: 'f-d02', deck: 'ds', front: '如何用快慢指针判断单链表是否有环？', back: '快指针每次走两步、慢指针每次走一步；若链表有环两者最终会在环内相遇，若快指针走到 NULL 则无环。', tip: '相遇后让一个指针回到头节点，两指针每次各走一步，再次相遇处就是环入口。' },
  { id: 'f-d03', deck: 'ds', front: '二叉树的前序、中序、后序、层序遍历顺序分别是什么？', back: '前序：根 → 左 → 右；中序：左 → 根 → 右；后序：左 → 右 → 根；层序：按层从上到下、每层从左到右，用队列实现。', tip: '二叉搜索树的中序遍历结果是有序序列。' },
  { id: 'f-d04', deck: 'ds', front: '二叉堆有哪些性质？节点 i 的父节点与左右孩子下标如何计算？', back: '堆是完全二叉树，大根堆中父节点值不小于子节点（小根堆相反）。下标从 1 开始时：父节点 i/2，左孩子 2i，右孩子 2i+1；插入与删除堆顶都是 O(log n)，建堆可 O(n)。', tip: 'C++ 的 priority_queue 默认是大根堆。' },
  { id: 'f-d05', deck: 'ds', front: '哈希冲突有哪些常见解决方法？为什么装填因子过大时要扩容？', back: '开放定址法（线性探测、二次探测）、链地址法（同一桶挂链表 / 红黑树）、再哈希法。装填因子 = 元素数 / 桶数，过大会使冲突与探测链变长、查找退化，需要扩容并重新哈希。', tip: '理想情况下哈希表平均查找 O(1)，最坏可能退化到 O(n)。' },
  { id: 'f-d06', deck: 'ds', front: 'AVL 树与红黑树有什么区别？', back: 'AVL 是严格平衡二叉搜索树，任意节点左右子树高度差不超过 1，查找更快但插入删除旋转较多；红黑树通过染色与旋转保证近似平衡（最长路径不超过最短路径的 2 倍），插入删除代价更低，C++ std::map/set 常用。', tip: '两者查找都是 O(log n)。' },
  { id: 'f-d07', deck: 'ds', front: '并查集如何实现？优化手段有哪些？', back: '用 parent 数组记录每个节点的父节点，find 沿父链找根，union 把一个根挂到另一个根下。优化：路径压缩（find 时把路径上节点直接指向根）与按秩 / 按大小合并；单次操作均摊接近 O(α(n))。', tip: '适用于连通分量、Kruskal 最小生成树、判断能否到达。' },
  { id: 'f-d08', deck: 'ds', front: '邻接矩阵与邻接表存储图各自优缺点？', back: '邻接矩阵用 V×V 数组存边，空间 O(V^2)，判断两点是否相邻 O(1)，适合稠密图；邻接表为每个顶点保存邻接边，空间 O(V+E)，遍历某点邻接点 O(度)，适合稀疏图。', tip: '无向图邻接表的边数是 2E，邻接矩阵对称。' },

  /* ---------- 算法与复杂度（8） ---------- */
  { id: 'f-a01', deck: 'algo', front: '常见时间复杂度量级从小到大如何排列？', back: 'O(1) < O(log n) < O(n) < O(n log n) < O(n^2) < O(n^3) < O(2^n) < O(n!)。', tip: 'C/C++ 每秒约能完成 1e8 次简单运算，1e9 基本会超时。' },
  { id: 'f-a02', deck: 'algo', front: '二分查找的前提条件与常见边界写法？', back: '序列必须按关键字有序且可随机访问（如数组）。常用左闭右闭 [lo, hi] 写法：while (lo <= hi)，中点 mid = lo + (hi - lo) / 2 防溢出，找到返回，大了 hi = mid - 1，小了 lo = mid + 1。', tip: '若求第一个 >= x 的位置，用 lo < hi 的划分写法或 C++ lower_bound。' },
  { id: 'f-a03', deck: 'algo', front: '常见排序算法的平均时间、最坏时间、空间与稳定性？', back: '冒泡：O(n^2) / O(n^2) / O(1)，稳定；插入：O(n^2) / O(n^2) / O(1)，稳定；选择：O(n^2) / O(n^2) / O(1)，不稳定；归并：O(n log n) / O(n log n) / O(n)，稳定；快速：平均 O(n log n) / 最坏 O(n^2) / O(log n) 栈，不稳定；堆排：O(n log n) / O(1)，不稳定。', tip: '需要稳定且接受额外空间时优先归并。' },
  { id: 'f-a04', deck: 'algo', front: 'BFS 与 DFS 的适用场景和实现要点？', back: 'BFS 用队列逐层扩展，适用于无权图最短路、最少步数与层序遍历；DFS 用递归或栈一条路走到底，适用于连通块计数、路径搜索、回溯枚举。图可能有环，必须记录 visited 防止重复访问。', tip: 'BFS 第一次到达某点时步数已经最少（无权图）。' },
  { id: 'f-a05', deck: 'algo', front: '动态规划解题的三个关键要素是什么？', back: '定义状态（dp 数组含义）、写出状态转移方程、确定边界与初始化。此外需要满足最优子结构与无后效性；注意循环顺序，必要时用滚动数组降低空间。', tip: '先想暴力搜索与重复子问题，再用 dp 去重。' },
  { id: 'f-a06', deck: 'algo', front: '贪心算法和动态规划的区别是什么？', back: '贪心每一步都取当前最优选择，不再回头，正确性依赖贪心选择性质与最优子结构，需要证明；动态规划会保留多个子问题最优解并比较全局最优，能处理贪心失效的问题（如 0-1 背包）。', tip: '0-1 背包按单位价值贪心会出错，需用 DP。' },
  { id: 'f-a07', deck: 'algo', front: '前缀和与差分数组分别解决什么问题？', back: '前缀和：预处理 pre[i+1] = pre[i] + a[i]，把区间和查询降为 O(1)（pre[r+1] - pre[l]）；差分数组：对区间 [l, r] 全部加 v 只需 diff[l] += v、diff[r+1] -= v，最后求前缀和还原，适合多次区间修改后统一查询。', tip: '二者互为逆运算，常与哈希 / 滑动窗口结合。' },
  { id: 'f-a08', deck: 'algo', front: '常见位运算技巧：消去最低位 1、取最低位 1、判断奇偶分别怎么写？', back: 'x & (x - 1) 消去最低位的 1；x & -x 取出最低位的 1；x & 1 判断奇偶（1 为奇，0 为偶）；x >> 1 等价于非负整数除以 2，x << 1 等价于乘 2。', tip: '统计二进制中 1 的个数可循环执行 x &= x - 1 直到 x 为 0。' },

  /* ---------- Python（8） ---------- */
  { id: 'f-y01', deck: 'python', front: 'Python 中哪些类型可变、哪些不可变？函数默认参数为何不要用可变对象？', back: 'int / float / str / tuple / frozenset / bytes 不可变；list / dict / set 可变。默认参数在函数定义时只创建一次，若默认值是列表等可变对象，会被所有调用共享修改，应使用 None 并在函数内创建新对象。', tip: 'def f(a, items=None): items = [] if items is None else items' },
  { id: 'f-y02', deck: 'python', front: 'Python 切片 s[start:stop:step] 的取值规则？', back: '左闭右开，包含 start 不包含 stop；step 默认 1；step 为负数表示从后向前取（s[::-1] 反转字符串或列表）；下标越界会自动截断不会报错。', tip: 's[1:4] 取下标 1、2、3；s[:3] 省略 start 表示从头开始。' },
  { id: 'f-y03', deck: 'python', front: '列表、元组、集合、字典各自的特点与典型用途？', back: 'list 有序、可重复、可变，查找 O(n)；tuple 有序不可变、可作字典键；set 无序、不重复、可变，平均 O(1) 判断元素是否存在，适合去重与集合运算；dict 键值映射，平均 O(1) 查找，键必须可哈希，保持插入顺序。', tip: '需要频繁判断「某个值是否出现过」时优先用 set/dict。' },
  { id: 'f-y04', deck: 'python', front: '浅拷贝与深拷贝有什么区别？', back: 'b = a 只是让 b 指向同一对象；a.copy()、a[:]、list(a) 是浅拷贝，只复制最外层容器，内部嵌套对象仍共享；copy.deepcopy(a) 会递归复制所有层级，适用于嵌套列表 / 字典 / 自定义对象。', tip: '二维列表 matrix = [[0]*n]*n 会导致各行共享同一行，应使用 [[0]*n for _ in range(n)]。' },
  { id: 'f-y05', deck: 'python', front: '生成器（generator）是什么？有什么优势？', back: '使用 yield 的函数返回生成器对象，每次取下一个值时执行到下一个 yield 并暂停，保留局部状态；不会一次性在内存中保存全部数据，适合读取大文件、序列生成等数据量大的场景。', tip: 'sum(x * x for x in range(1000000)) 不需要先构造一个百万长度列表。' },
  { id: 'f-y06', deck: 'python', front: 'Python 中 try / except / else / finally 分别何时执行？', back: 'try 内放可能出错的代码；except 捕获匹配的异常；else 在 try 没有抛异常时执行；finally 无论是否异常都会执行，适合释放资源。捕获异常建议指明具体类型，避免裸 except 吞掉所有错误。', tip: '可用 raise 重新抛出或自定义异常类继承 Exception。' },
  { id: 'f-y07', deck: 'python', front: 'enumerate、zip、any、all 这几个内置函数有什么用？', back: 'enumerate(iterable, start=0) 同时产下标与元素；zip 并行迭代多个序列，长度以最短为准；any 只要有真值就返回 True；all 需要全部为真才返回 True。', tip: 'for i, x in enumerate(nums): 比 range(len(nums)) 更清晰。' },
  { id: 'f-y08', deck: 'python', front: 'Python 中 with open(...) 的作用是什么？读写模式 w 与 a 有何区别？', back: 'with 管理上下文，代码块结束时无论是否异常都会自动关闭文件。open 模式 "r" 只读（文件不存在报错）、"w" 写入并清空已有内容、不存在则新建、"a" 追加写在末尾、二进制模式加 "b"（如 "rb"）。', tip: '指定 encoding="utf-8" 可避免不同平台默认编码不一致。' },

  /* ---------- 判题与工程（8） ---------- */
  { id: 'f-j01', deck: 'judge', front: '判题结果 AC、WA、TLE、MLE、RE、CE 分别代表什么？', back: 'AC 全部通过；WA 输出与标准答案不一致；TLE 超时；MLE 内存超限；RE 运行崩溃（越界、空指针、除零等）；CE 编译错误。排查优先看第一个报错与对应行号。', tip: 'WA 常查输出格式（空格 / 换行 / 精度）与边界；TLE 先估算复杂度。' },
  { id: 'f-j02', deck: 'judge', front: 'C 语言中常见的未定义行为有哪些？', back: '数组下标越界、解引用未初始化或已释放的指针、有符号整数溢出、除以 0、重复 free 同一指针、修改字符串字面量、读取未初始化局部变量、有符号负数右移、表达式无序列点多次修改同一变量（如 i++ + i++）。', tip: '出现 RE 或莫名的 WA 时优先检查越界与未初始化变量。' },
  { id: 'f-j03', deck: 'judge', front: 'int 与 long long 的表示范围大约是多少？什么时候必须用 long long？', back: '常见 32 位 int 范围约 -2.1×10^9 到 2.1×10^9；64 位 long long 约 -9.2×10^18 到 9.2×10^18。累加、乘法、阶乘、斐波那契、前缀和等可能超过 21 亿时用 long long，或先估算最大值。', tip: '两数相乘即使结果放进 long long，也要先强转一个乘数为 1LL。' },
  { id: 'f-j04', deck: 'judge', front: 'C++ 与 Python 在大输入下如何加速输入？', back: 'C++：ios::sync_with_stdio(false); cin.tie(nullptr); 并优先用 \'\\n\' 而不是 endl；C 用 scanf；Python 用 sys.stdin.read().split() 一次性读入并复用解析结果，避免 input() 逐行重复开销。', tip: 'Python 大量输出可先收集到列表最后 "\n".join(...) 一次打印。' },
  { id: 'f-j05', deck: 'judge', front: '浮点数输出要注意哪些问题？', back: '整数相除要转 double 再做浮点除法，否则会被截断；按题目要求控制小数位（printf("%.2f") / f-string {:.2f}）；判题一般允许 1e-6 量级误差，比较用 fabs(a - b) < eps；注意负零 -0.00，可加一个极小量或特判。', tip: '不要打印超出题目要求的多余小数位或文字。' },
  { id: 'f-j06', deck: 'judge', front: '程序运行出现栈溢出（Stack Overflow）常见原因与处理？', back: '局部数组过大（如 int a[1000000] 在函数内）或递归层数过深。处理：大数组改成全局变量、静态变量或 malloc 分配（堆上），降低递归深度或改写为迭代；C++ 可减少函数内大对象。', tip: '全局数组默认分配在静态存储区，不在栈上。' },
  { id: 'f-j07', deck: 'judge', front: 'C/C++ 头文件与编译要注意什么？', back: 'C 使用 #include <stdio.h>、<string.h>、<stdlib.h>、<math.h> 等；math.h 的 sqrt / pow 在部分编译环境需链接数学库（gcc 加 -lm）。C++ STL 常用 <vector>、<algorithm>、<map>、<queue>；<bits/stdc++.h> 仅常见于竞赛环境，不是标准头文件，正式项目应显式包含需要的头文件。', tip: '只依赖标准库可移植性最好。' },
  { id: 'f-j08', deck: 'judge', front: '如何系统地对拍与自测，减少 WA？', back: '写出暴力 / 直观解法作为对照，在随机小数据上比较输出；构造边界测试：最小 / 最大输入、全相同、已排序、逆序、负数、0、空输入；检查多组数据变量是否重置，最后提交前用样例核对输出格式与换行。', tip: '随机对拍通常比肉眼找反例更高效。' },
];

export const QUIZ = [
  /* ---------- C 语言基础（8） ---------- */
  {
    id: 'q-c01', category: 'cbasics',
    question: '在主流 32/64 位平台上，sizeof(int) 的结果通常是多少字节？',
    options: ['2 字节', '4 字节', '8 字节', '由变量的值决定'],
    answer: 1,
    explain: 'C 标准只要求 int 至少 16 位，没有规定固定字节数；主流 32/64 位平台上通常为 4 字节，可用 sizeof(int) 实测。',
  },
  {
    id: 'q-c02', category: 'cbasics',
    question: '表达式 7 / 2 在 C 语言中的结果是？',
    options: ['3.5', '3', '4', '2'],
    answer: 1,
    explain: '两个整数相除结果仍为整数，向零截断，所以 7 / 2 == 3；需要小数结果应写 7.0 / 2。',
  },
  {
    id: 'q-c03', category: 'cbasics',
    question: 'int a = 5; printf("%d", a++); 的输出结果是？',
    options: ['5', '6', '7', '未定义'],
    answer: 0,
    explain: '后缀自增先返回原值 5，再执行加 1；因此输出 5，语句结束后 a 才变为 6。',
  },
  {
    id: 'q-c04', category: 'cbasics',
    question: '代码 int a = 0; if (a = 1) { ... } 中，条件判断的结果是？',
    options: ['假，因为 a 原本为 0', '真，因为赋值表达式的值为 1', '编译错误', '取决于编译器'],
    answer: 1,
    explain: '= 是赋值运算符，表达式 a = 1 的值为 1，条件为真；判断相等应使用 ==。',
  },
  {
    id: 'q-c05', category: 'cbasics',
    question: 'int i = 0; while (i < 5) { i++; if (i == 3) break; } 结束后 i 的值是？',
    options: ['2', '3', '4', '5'],
    answer: 1,
    explain: 'i 自增到 3 时满足 if 条件并执行 break，循环立即结束，因此 i 为 3。',
  },
  {
    id: 'q-c06', category: 'cbasics',
    question: '对于 int a[5];，下列哪个下标访问不会越界？',
    options: ['a[5]', 'a[-1]', 'a[4]', 'a[6]'],
    answer: 2,
    explain: '长度为 5 的数组合法下标范围是 0 到 4，a[4] 是最后一个元素；其余访问均越界，属于未定义行为。',
  },
  {
    id: 'q-c07', category: 'cbasics',
    question: '在 C 语言中，表达式 -7 % 3 的结果是？',
    options: ['-1', '1', '-2', '2'],
    answer: 0,
    explain: 'C99 起整数除法向零截断，-7 / 3 为 -2，余数为 -1（余数符号与被除数相同）。',
  },
  {
    id: 'q-c08', category: 'cbasics',
    question: '关于 sizeof(char)，下列说法正确的是？',
    options: ['结果一定是 1', '结果取决于平台，可能为 2', '取决于字符编码，可能为 4', '只有对字符数组使用才合法'],
    answer: 0,
    explain: 'C 标准规定 sizeof(char) 恒为 1（以字节为单位），因此 sizeof 的结果以 char 大小为单位度量。',
  },

  /* ---------- 指针、数组与内存（8） ---------- */
  {
    id: 'q-p01', category: 'cpointer',
    question: 'int a[5]; int *p = a; 则表达式 *(p + 2) 等价于？',
    options: ['a[1]', 'a[2]', 'a[3]', '&a[2]'],
    answer: 1,
    explain: 'p 指向 a[0]，指针加上 2 前进两个 int 元素，*(p + 2) 即 a[2]。',
  },
  {
    id: 'q-p02', category: 'cpointer',
    question: 'char s[] = "hello"; 则 sizeof(s) 与 strlen(s) 的值分别是？',
    options: ['5 和 5', '6 和 5', '5 和 6', '6 和 6'],
    answer: 1,
    explain: 'sizeof(s) 计算整个数组占用，包含结尾的 \'\\0\'，共 6 字节；strlen(s) 统计到 \'\\0\' 之前的字符数，为 5。',
  },
  {
    id: 'q-p03', category: 'cpointer',
    question: '执行 char *s = "hello"; s[0] = \'H\'; 可能导致什么问题？',
    options: ['正常把字符串改为 Hello', '编译错误，无法通过编译', '未定义行为，因为字符串字面量不可修改', '只修改副本，原字符串不变'],
    answer: 2,
    explain: '字符串字面量存储在只读区域，通过指针修改内容属于未定义行为（通常直接崩溃）。应使用可修改的字符数组 char s[] = "hello";。',
  },
  {
    id: 'q-p04', category: 'cpointer',
    question: '声明 int *p[3]; 中 p 的类型是？',
    options: ['指向含 3 个 int 数组的指针', '含 3 个 int* 元素的数组', '含 3 个 int 元素的数组', '函数指针'],
    answer: 1,
    explain: '[] 的优先级高于 *，因此 p 先与 [3] 结合，是含 3 个 int 指针元素的数组（指针数组）。',
  },
  {
    id: 'q-p05', category: 'cpointer',
    question: '声明 int (*p)[3]; 中 p 的类型是？',
    options: ['含 3 个 int* 元素的数组', '指向含 3 个 int 数组的指针', '含 3 个 int 元素的数组', '指向 int 的指针'],
    answer: 1,
    explain: '括号让 p 先与 * 结合，p 是指针，指向类型为 int[3] 的数组（数组指针）。',
  },
  {
    id: 'q-p06', category: 'cpointer',
    question: '对于 char a[] = "abc", b[] = "abc";，下列判断内容相等的方式正确的是？',
    options: ['a == b', 'strcmp(a, b) == 0', 'strlen(a) == strlen(b)', 'a[0] == b[0]'],
    answer: 1,
    explain: '数组名在表达式中退化为首地址，a == b 比较的是地址；判断字符串内容相等应使用 strcmp(a, b) == 0。',
  },
  {
    id: 'q-p07', category: 'cpointer',
    question: '使用 malloc 分配内存后，下列做法正确的是？',
    options: ['直接使用，无需检查返回值', '检查是否为 NULL，并在不再使用时 free', '程序结束会自动回收，无需释放', '可以把栈上变量的地址传给 free'],
    answer: 1,
    explain: 'malloc 可能失败返回 NULL，使用前必须检查；不再使用时配对 free。free 只能释放堆上申请的内存，释放栈变量地址是未定义行为。',
  },
  {
    id: 'q-p08', category: 'cpointer',
    question: '对同一指针连续执行两次 free(p) 的后果是？',
    options: ['安全，第二次会自动忽略', '未定义行为，可能崩溃', '返回错误码，程序继续运行', '只会释放一次内存，不会出问题'],
    answer: 1,
    explain: '重复释放同一块堆内存属于未定义行为（double free），可能破坏内存管理结构导致崩溃；释放后应把指针置为 NULL。',
  },

  /* ---------- 结构体与文件（4） ---------- */
  {
    id: 'q-s01', category: 'cstruct',
    question: '在常见 32/64 位平台上，struct S { char c; int i; }; 的 sizeof 通常是？',
    options: ['4', '5', '8', '12'],
    answer: 2,
    explain: '结构体存在内存对齐：char 占 1 字节，其后填充 3 字节使 int 从 4 的倍数地址开始，再加 int 的 4 字节，共 8 字节。',
  },
  {
    id: 'q-s02', category: 'cstruct',
    question: '已知 struct Node *p; 要访问其成员 value，应使用？',
    options: ['p.value', 'p->value', '*p.value', '&p->value'],
    answer: 1,
    explain: '结构体指针访问成员使用 -> 运算符，等价于 (*p).value；结构体变量本身使用点号。',
  },
  {
    id: 'q-s03', category: 'cstruct',
    question: '读取文件一行并避免缓冲区溢出，较安全的函数是？',
    options: ['gets', 'fgets', 'scanf("%s")', 'getchar 循环'],
    answer: 1,
    explain: 'fgets 需要传入缓冲区大小，会在超出时截断并自动补 \'\\0\'；gets 无法限制长度且已在 C11 中移除。',
  },
  {
    id: 'q-s04', category: 'cstruct',
    question: '调用 fopen("data.txt", "r") 打开文件失败时，返回值是？',
    options: ['0', 'NULL', 'EOF', '-1'],
    answer: 1,
    explain: 'fopen 打开失败返回 NULL，因此使用前必须判空；EOF 是文件读取结束的宏，用于 feof / fgetc 等判断。',
  },

  /* ---------- 数据结构（6） ---------- */
  {
    id: 'q-d01', category: 'ds',
    question: '栈（Stack）的操作特点是？',
    options: ['先进先出', '后进先出', '可以随机访问任意元素', '总是取出优先级最高的元素'],
    answer: 1,
    explain: '栈只在栈顶插入和删除，遵循后进先出（LIFO）；先进先出是队列的特点。',
  },
  {
    id: 'q-d02', category: 'ds',
    question: '广度优先搜索（BFS）通常借助哪种数据结构实现？',
    options: ['栈', '队列', '二叉搜索树', '堆'],
    answer: 1,
    explain: 'BFS 按层扩展，使用队列保存待访问节点；DFS 使用栈（或递归调用栈）。',
  },
  {
    id: 'q-d03', category: 'ds',
    question: '对二叉搜索树进行哪种遍历可以得到递增有序序列？',
    options: ['前序遍历', '中序遍历', '后序遍历', '层序遍历'],
    answer: 1,
    explain: '二叉搜索树满足左子树 < 根 < 右子树，中序遍历按「左—根—右」访问，结果递增有序。',
  },
  {
    id: 'q-d04', category: 'ds',
    question: '在单链表中删除某个节点，通常需要知道？',
    options: ['该节点的后继节点', '该节点的前驱节点', '链表的尾节点', '头节点的值'],
    answer: 1,
    explain: '删除节点需要修改其前驱的 next 指针；使用虚拟头节点可以统一处理删除头节点的边界情况。',
  },
  {
    id: 'q-d05', category: 'ds',
    question: '哈希表在冲突不严重时，平均查找时间复杂度为？',
    options: ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'],
    answer: 0,
    explain: '理想情况下通过哈希函数直接定位，平均 O(1)；冲突严重退化为链表时最坏为 O(n)。',
  },
  {
    id: 'q-d06', category: 'ds',
    question: '下列排序算法中，属于稳定排序的是？',
    options: ['快速排序', '选择排序', '归并排序', '堆排序'],
    answer: 2,
    explain: '稳定排序保证相等元素相对次序不变：冒泡、插入、归并稳定；快速、选择、堆排序不稳定。',
  },

  /* ---------- 算法与复杂度（6） ---------- */
  {
    id: 'q-a01', category: 'algo',
    question: '二分查找能正确工作的前提是？',
    options: ['数组元素互不相同', '数组已按顺序排好序', '数组长度是偶数', '只能用于整数数组'],
    answer: 1,
    explain: '二分查找每次用中间元素排除一半区间，要求序列有序（升序或降序且比较方向一致）；元素可以重复。',
  },
  {
    id: 'q-a02', category: 'algo',
    question: '归并排序的平均时间复杂度与额外空间复杂度分别是？',
    options: ['O(n log n) 和 O(n)', 'O(n log n) 和 O(1)', 'O(n^2) 和 O(n)', 'O(n) 和 O(n)'],
    answer: 0,
    explain: '归并排序每层合并 O(n)，共 log n 层，时间 O(n log n)；合并需要辅助数组，额外空间 O(n)。',
  },
  {
    id: 'q-a03', category: 'algo',
    question: '下列关于 Dijkstra 算法的说法正确的是？',
    options: ['可以处理负权边', '不能处理负权边', '只能用于有向图', '不需要初始化距离数组'],
    answer: 1,
    explain: 'Dijkstra 基于贪心，已确定最短路的点不会再被更新，遇到负权边会失效；含负权边可用 Bellman-Ford 等算法。',
  },
  {
    id: 'q-a04', category: 'algo',
    question: '当 n ≤ 20 时，集合类问题常采用哪种思路在可接受时间内求解？',
    options: ['O(n^3) 枚举所有三元组', '状态压缩 / 子集枚举（约 2^n）', '直接枚举 n! 种排列', '任意 O(n) 贪心都能得到最优'],
    answer: 1,
    explain: '2^20 ≈ 1.05e6，配合状态压缩或子集枚举可行；20! 远超运算能力，不能直接枚举全排列。',
  },
  {
    id: 'q-a05', category: 'algo',
    question: '两重嵌套循环，外层与内层都恰好执行 n 次，总的时间复杂度是？',
    options: ['O(n)', 'O(n log n)', 'O(n^2)', 'O(2^n)'],
    answer: 2,
    explain: '执行次数约 n × n = n^2，时间复杂度为 O(n^2)。',
  },
  {
    id: 'q-a06', category: 'algo',
    question: '下列哪类问题最适合用动态规划求解？',
    options: ['只需要输出任意一个合法解', '具有最优子结构和重叠子问题', '任意图的最长简单路径', '需要输出全部排列'],
    answer: 1,
    explain: '动态规划适用于最优子结构且子问题被重复计算的情形；全局最长简单路径是 NP 难问题，不适用常规 DP。',
  },

  /* ---------- Python 基础（6） ---------- */
  {
    id: 'q-y01', category: 'python',
    question: 'a = [1, 2, 3]; b = a; b.append(4); 此时 a 的值是？',
    options: ['[1, 2, 3]', '[1, 2, 3, 4]', '[4, 1, 2, 3]', '运行时报错'],
    answer: 1,
    explain: 'b = a 只是让两个变量指向同一个列表对象，修改 b 会影响 a；需要独立副本应使用 a.copy() 或 a[:]。',
  },
  {
    id: 'q-y02', category: 'python',
    question: 'list(range(1, 5)) 的结果是？',
    options: ['[1, 2, 3, 4, 5]', '[1, 2, 3, 4]', '[0, 1, 2, 3, 4]', '[2, 3, 4, 5]'],
    answer: 1,
    explain: 'range(1, 5) 从 1 开始、到 5 之前结束，产生 1、2、3、4。',
  },
  {
    id: 'q-y03', category: 'python',
    question: '表达式 [x * x for x in range(4) if x % 2 == 0] 的结果是？',
    options: ['[0, 1, 4, 9]', '[0, 4]', '[1, 9]', '[0, 2, 4]'],
    answer: 1,
    explain: 'range(4) 中偶数只有 0 和 2，平方后得到 [0, 4]。',
  },
  {
    id: 'q-y04', category: 'python',
    question: '要安全地读取字典 d 中键 "k" 的值，不存在时返回 0，应使用？',
    options: ['d["k"]', 'd.get("k", 0)', 'd.pop("k")', 'd.value("k")'],
    answer: 1,
    explain: 'd.get("k", 0) 在键不存在时返回默认值 0，不会抛异常；d["k"] 不存在会抛出 KeyError。',
  },
  {
    id: 'q-y05', category: 'python',
    question: '要对列表 items 按每个元素的第二项升序排序，正确写法是？',
    options: ['items.sort(key=lambda x: x[1])', 'sorted(items, key=x[1])', 'items.sort(x[1])', 'sorted(items)[1]'],
    answer: 0,
    explain: 'key 参数接收函数，lambda x: x[1] 返回第二项作为排序依据；也可写成 sorted(items, key=lambda x: x[1])。',
  },
  {
    id: 'q-y06', category: 'python',
    question: 'Python 中 7 // 2 与 7 / 2 的结果分别是？',
    options: ['3 和 3.5', '3.5 和 3', '3 和 3', '3.5 和 3.5'],
    answer: 0,
    explain: '// 是整除（向下取整），7 // 2 == 3；/ 是真除法，结果总是浮点数，7 / 2 == 3.5。',
  },

  /* ---------- 扩展题库：C 基础 / 指针 / 结构体 / 数据结构 / 算法 / Python ---------- */
  {
    id: 'q-c09', category: 'cbasics',
    question: '下列哪项是合法的 C 语言标识符？',
    options: ['2var', '_count', 'int', 'a-b'],
    answer: 1,
    explain: '标识符以字母或下划线开头，只能包含字母、数字和下划线，且不能是关键字；2var 以数字开头，a-b 含减号。',
  },
  {
    id: 'q-c10', category: 'cbasics',
    question: '执行 int x = 3.9; 后，x 的值是？',
    options: ['3', '4', '3.9', '编译错误'],
    answer: 0,
    explain: '浮点数赋给 int 时直接截断小数部分，不做四舍五入，因此 x 为 3。',
  },
  {
    id: 'q-c11', category: 'cbasics',
    question: '执行 const int a = 10; a = 20; 的结果是？',
    options: ['a 变为 20', '编译错误：不能修改只读变量', '运行时报错', '未定义行为但可运行'],
    answer: 1,
    explain: 'const 修饰的变量必须在定义时初始化，之后只能读取不能修改；修改 const 变量在编译期就会报错。',
  },
  {
    id: 'q-p09', category: 'cpointer',
    question: '若有 int a[3] = {1, 2, 3}; int *p = &a[1];，则 p[-1] 的值是？',
    options: ['1', '2', '3', '越界错误'],
    answer: 0,
    explain: 'p 指向 a[1]，p[-1] 等价于 *(p - 1)，即 a[0]，值为 1。',
  },
  {
    id: 'q-p10', category: 'cpointer',
    question: '函数 void swap(int a, int b) 内部交换了形参 a 与 b，调用 swap(x, y) 后？',
    options: ['x 与 y 的值互换', 'x 与 y 的值不变', '编译错误', '只有 x 改变'],
    answer: 1,
    explain: 'C 语言按值传递，函数内交换的是副本；要修改实参必须传入指针，例如 swap(&x, &y) 并解引用。',
  },
  {
    id: 'q-s05', category: 'cstruct',
    question: '函数 fseek(fp, 0, SEEK_SET) 的作用是？',
    options: ['在文件末尾追加数据', '把文件读写位置移到文件开头', '关闭文件并刷新缓冲区', '删除文件内容'],
    answer: 1,
    explain: 'fseek 用于移动文件读写位置：SEEK_SET 从文件开头偏移 0 字节，即回到文件开头；追加用 "a" 模式。',
  },
  {
    id: 'q-s06', category: 'cstruct',
    question: 'fprintf(fp, "%d", x) 与 printf("%d", x) 的区别是？',
    options: ['前者把格式化内容写入文件 fp，后者写到标准输出', '两者完全等价', 'fprintf 只能写字符串', 'printf 只能输出到文件'],
    answer: 0,
    explain: 'fprintf 第一个参数是目标文件流，输出写入该文件；printf 等价于向 stdout 写入。',
  },
  {
    id: 'q-d07', category: 'ds',
    question: '用数组实现循环队列时，为了循环利用数组空间，队尾指针通常如何移动？',
    options: ['每次出队把全部元素左移', '入队时 rear = (rear + 1) % capacity', '只能使用链表实现队列', 'rear 一直递增，满了就停止入队'],
    answer: 1,
    explain: '循环队列通过对容量取模让下标回绕，避免出队后前面的空间无法再利用的「假溢出」。',
  },
  {
    id: 'q-d08', category: 'ds',
    question: '平衡二叉搜索树（AVL 树）中任意节点左右子树的高度差最多是多少？',
    options: ['0', '1', '2', '不受限制'],
    answer: 1,
    explain: 'AVL 树要求每个节点的平衡因子绝对值不超过 1，插入或删除导致失衡时通过旋转恢复平衡。',
  },
  {
    id: 'q-d09', category: 'ds',
    question: '完全二叉树含 n 个节点，用数组下标从 1 开始存储，节点 i 的左孩子下标是？',
    options: ['2i', '2i + 1', 'i/2', 'i + 1'],
    answer: 0,
    explain: '下标从 1 开始时，节点 i 的父节点是 i/2，左孩子是 2i，右孩子是 2i+1（下标不超过 n 时存在）。',
  },
  {
    id: 'q-d10', category: 'ds',
    question: '用邻接表存储有 V 个顶点、E 条边的图，遍历某个顶点的全部邻接点所需时间与什么相关？',
    options: ['总是与 V 成正比', '与该顶点的邻接点数（度）成正比', '与 E log V 成正比', '始终是 O(1)'],
    answer: 1,
    explain: '邻接表为每个顶点保存邻接点链表，遍历某顶点邻接点只访问它的所有出边，代价 O(deg(v))；全图遍历总代价 O(V+E)。',
  },
  {
    id: 'q-a07', category: 'algo',
    question: '带提前退出标志的冒泡排序在数组已经有序时，最好情况时间复杂度是？',
    options: ['O(1)', 'O(n)', 'O(n log n)', 'O(n^2)'],
    answer: 1,
    explain: '若某一趟没有发生任何交换就提前结束，已有序数组只需扫描一趟，代价 O(n)。',
  },
  {
    id: 'q-a08', category: 'algo',
    question: '使用堆优化的 Dijkstra 算法时，通常用哪种结构取出当前距离最小的节点？',
    options: ['栈', '小根堆（优先队列）', '队列', '哈希表'],
    answer: 1,
    explain: 'Dijkstra 每次从未确定节点中取距离最小者，小根堆可在 O(log V) 内完成插入与取出，总复杂度 O((V+E) log V)。',
  },
  {
    id: 'q-a09', category: 'algo',
    question: '判断有向图中是否存在环，常用的算法是？',
    options: ['拓扑排序（Kahn 算法，按入度逐步删除入度为 0 的点）', '简单 BFS 统计层数', '直接求最长路后判断', '哈夫曼编码'],
    answer: 0,
    explain: '拓扑排序不断取出入度为 0 的顶点并删去其出边；若最终输出顶点数少于 V，说明剩余的顶点构成环。',
  },
  {
    id: 'q-a10', category: 'algo',
    question: '0-1 背包中 dp[j] = max(dp[j], dp[j - w[i]] + v[i]) 的 j 为什么要倒序遍历？',
    options: ['倒序遍历速度更快', '避免同一件物品被重复选取', '倒序可以处理负容量', '为了输出字典序最小方案'],
    answer: 1,
    explain: '0-1 背包每件物品只能用一次；倒序遍历容量保证计算 dp[j] 时 dp[j-w[i]] 仍是上一件物品的状态，正序会让第 i 件被多次选取。',
  },
  {
    id: 'q-y07', category: 'python',
    question: 'print(1, 2, sep="-") 的输出是？',
    options: ['12', '1 2', '1-2', '运行时报错'],
    answer: 2,
    explain: 'sep 指定 print 多个参数之间的分隔符，默认是空格；这里输出 1-2。',
  },
  {
    id: 'q-y08', category: 'python',
    question: 's = "hello"; print(s[1:4]) 的输出是？',
    options: ['hell', 'ell', 'ello', 'hello'],
    answer: 1,
    explain: '切片区间左闭右开，s[1:4] 取下标 1、2、3 的字符，即 "ell"。',
  },
  {
    id: 'q-y09', category: 'python',
    question: '在 Python 中读取文件并确保使用后自动关闭，推荐写法是？',
    options: ['data = open("a.txt").read()', 'with open("a.txt", encoding="utf-8") as f: data = f.read()', 'f = open("a.txt"); data = f.read()', '只能使用 os.system("cat a.txt")'],
    answer: 1,
    explain: 'with 语句是上下文管理器，代码块结束（包括异常）会自动关闭文件；直接 open 不关闭可能泄漏文件句柄。',
  },
];

/** 速查检索：按分类与关键词过滤，供界面与回归脚本共用。 */
export function filterReference({ query = '', category = 'all' } = {}) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  return REFERENCE.filter(section => {
    if (category !== 'all' && section.category !== category) return false;
    if (!terms.length) return true;
    const haystack = [
      section.title,
      section.keywords || '',
      ...section.items.map(item => [item.label || '', item.text || '', item.code || ''].join(' ')),
    ].join(' ').toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
}
