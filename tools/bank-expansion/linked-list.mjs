/**
 * 题库扩容 2027 · 专题三：链表与链式结构（30 题）
 */
import { spec, ints, lcg, lines } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'linked-list',
  name: '链表与链式结构',
  icon: '🔗',
  level: '入门 → 进阶',
  description: '单链表遍历、反转、删除、合并、环形检测与链式大数加法，练熟指针与节点操作。',
};

const rnd = (seed, n, lo, hi) => ints(seed, n, lo, hi);

function group({ prefix, tests, input, output, hint, basic, full, kind, variants, code, complexity = 'O(n)' }) {
  return variants.map((v, mode) => spec({
    code: `${prefix}-${v.key}`, title: v.title, difficulty: v.difficulty ?? 30, score: v.score ?? 10,
    kind, body: v.body, explanation: v.explanation, input: v.input || input, output: v.output || output,
    hint: v.hint || hint, basic: v.basic || basic, full: v.full || full, tests: tests(mode),
    ...code(mode), idea: v.idea || hint, complexity: v.complexity || complexity,
  }));
}

const sixLists = (seed, full = 70) => {
  const out = [];
  for (const [n, lo, hi] of [[4, -5, 15], [2, 0, 9], [6, -9, 9], [5, 1, 20]]) out.push(`${n}\n${rnd(seed++, n, lo, hi).join(' ')}\n`);
  out.push(`${full}\n${rnd(seed++, full, -50, 60).join(' ')}\n`);
  out.push(`${full + 13}\n${rnd(seed++, full + 13, -90, 90).join(' ')}\n`);
  return out;
};

/* ① 链表遍历基础 */
const basic = group({
  prefix: 'LIST', kind: '链表遍历', basic: '1 ≤ n ≤ 10，-100 ≤ a[i] ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i] ≤ 10^9',
  input: '第一行整数 n，第二行 n 个整数。', output: '见题目描述。',
  hint: '从头节点开始沿 next 指针逐个访问节点；删除或反转时注意保存后继指针。',
  variants: [
    { key: 'SUM', title: '遍历求和', difficulty: 16, body: '给定一条整数链表（按输入顺序建立），遍历链表输出所有节点值之和。', output: '一个整数。', explanation: '输入 1 2 3 4，输出 10。' },
    { key: 'REVERSE', title: '反转链表', difficulty: 26, body: '把链表原地反转，输出反转后的节点值序列。', output: '一行 n 个整数。', explanation: '输入 1 2 3 4，反转后输出 4 3 2 1。', idea: 'prev/cur/next 三指针逐个改变 next 方向。' },
    { key: 'MAX', title: '链表最大值', difficulty: 18, body: '遍历链表输出节点值的最大值。', output: '一个整数。', explanation: '输入 3 -1 9 2，最大值为 9。' },
    { key: 'EVEN-COUNT', title: '偶数节点个数', difficulty: 20, body: '统计链表中值为偶数的节点个数。', output: '一个整数。', explanation: '输入 1 2 3 4，偶数有 2 和 4，共 2 个。' },
    { key: 'LAST', title: '取尾节点', difficulty: 16, body: '遍历到链表末尾，输出最后一个节点的值。', output: '一个整数。', explanation: '输入 1 2 3 4，尾节点值为 4。' },
  ],
  tests: mode => sixLists(2100 + mode * 11),
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\na = list(map(int, input().split()))\nif MODE == 0: print(sum(a))\nelif MODE == 1: print(' '.join(map(str, a[::-1])))\nelif MODE == 2: print(max(a))\nelif MODE == 3: print(sum(1 for x in a if x % 2 == 0))\nelse: print(a[-1])\n`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
struct Node { long long val; struct Node *next; };
int main(void) {
    int n, mode = ${mode}; if (scanf("%d", &n) != 1) return 0;
    struct Node *head = NULL, *tail = NULL;
    for (int i = 0; i < n; i++) {
        long long v; scanf("%lld", &v);
        struct Node *node = (struct Node *)malloc(sizeof(struct Node)); node->val = v; node->next = NULL;
        if (!head) head = tail = node; else { tail->next = node; tail = node; }
    }
    if (mode == 0) { long long s = 0; for (struct Node *p = head; p; p = p->next) s += p->val; printf("%lld\n", s); }
    else if (mode == 1) {
        struct Node *prev = NULL, *cur = head;
        while (cur) { struct Node *nxt = cur->next; cur->next = prev; prev = cur; cur = nxt; }
        head = prev;
        for (struct Node *p = head; p; p = p->next) printf("%lld%c", p->val, p->next ? ' ' : '\n');
    } else if (mode == 2) { long long mx = head->val; for (struct Node *p = head->next; p; p = p->next) if (p->val > mx) mx = p->val; printf("%lld\n", mx); }
    else if (mode == 3) { int cnt = 0; for (struct Node *p = head; p; p = p->next) if (p->val % 2 == 0) cnt++; printf("%d\n", cnt); }
    else { struct Node *p = head; while (p->next) p = p->next; printf("%lld\n", p->val); }
    while (head) { struct Node *nxt = head->next; free(head); head = nxt; }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Node { long long val; Node *next; };
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    Node *head = nullptr, *tail = nullptr;
    for (int i = 0; i < n; i++) { long long v; cin >> v; Node *node = new Node{v, nullptr}; if (!head) head = tail = node; else { tail->next = node; tail = node; } }
    if (mode == 0) { long long s = 0; for (Node *p = head; p; p = p->next) s += p->val; cout << s << '\n'; }
    else if (mode == 1) {
        Node *prev = nullptr, *cur = head;
        while (cur) { Node *nxt = cur->next; cur->next = prev; prev = cur; cur = nxt; }
        head = prev; for (Node *p = head; p; p = p->next) cout << p->val << (p->next ? ' ' : '\n');
    } else if (mode == 2) { long long mx = head->val; for (Node *p = head->next; p; p = p->next) mx = max(mx, p->val); cout << mx << '\n'; }
    else if (mode == 3) { int cnt = 0; for (Node *p = head; p; p = p->next) cnt += (p->val % 2 == 0); cout << cnt << '\n'; }
    else { Node *p = head; while (p->next) p = p->next; cout << p->val << '\n'; }
    return 0;
}`,
  }),
});

/* ② 按值操作 */
const valueCases = mode => {
  const bases = [
    ['5\n1 2 3 2 4\n2\n', '4\n1 1 1 1\n1\n', '3\n5 6 7\n8\n', '6\n-2 0 -2 3 -2 1\n-2\n'],
  ];
  const rows = [
    '5\n1 2 3 2 4\n2\n', '4\n1 1 1 1\n1\n', '3\n5 6 7\n8\n', '6\n-2 0 -2 3 -2 1\n-2\n',
  ];
  rows.push(`50\n${rnd(3100 + mode, 50, -10, 10).join(' ')}\n3\n`);
  rows.push(`60\n${rnd(3200 + mode, 60, -10, 10).join(' ')}\n-4\n`);
  // 插入题需要有序输入
  if (mode === 1) return ['5\n1 2 3 4 5\n3\n', '4\n1 1 1 1\n1\n', '3\n5 6 7\n8\n', '6\n-2 0 3 3 5 9\n-2\n', `40\n${rnd(3300, 40, -20, 20).sort((a, b) => a - b).join(' ')}\n7\n`, `50\n${rnd(3400, 50, -30, 30).sort((a, b) => a - b).join(' ')}\n-1\n`];
  return rows;
};
const valueOps = group({
  prefix: 'LIST', kind: '链表节点操作', basic: '1 ≤ n ≤ 10，-100 ≤ a[i], x ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i], x ≤ 10^9',
  input: '第一行整数 n，第二行 n 个整数，第三行整数 x。', output: '见题目描述（若结果为空链表输出 EMPTY）。',
  hint: '删除节点时用前驱指针绕过目标节点并释放；插入时找到有序位置再改链。',
  variants: [
    { key: 'DELETE-VALUE', title: '删除所有指定值', difficulty: 32, body: '删除链表中所有值等于 x 的节点，按原顺序输出剩余节点；若删空输出 EMPTY。', output: '一行剩余节点值，或 EMPTY。', explanation: '输入 1 2 3 2 4 和 x=2，删除所有 2 后输出 1 3 4。', idea: '使用虚拟头节点，遍历时遇到值等于 x 的节点就跳过。' },
    { key: 'INSERT-SORTED', title: '有序链表插入', difficulty: 30, body: '输入保证链表非递减有序。把 x 插入到第一个大于 x 的节点之前（保持非递减），输出插入后的链表。', output: '一行节点值。', explanation: '有序链表 1 2 3 4 5 插入 3，输出 1 2 3 3 4 5。' },
    { key: 'REMOVE-FIRST', title: '删除首个匹配节点', difficulty: 26, body: '只删除链表中第一个值等于 x 的节点（若存在），输出剩余节点；若删空输出 EMPTY。', output: '一行节点值或 EMPTY。', explanation: '输入 1 2 3 2 4 和 x=2，只删除第一个 2，输出 1 3 2 4。' },
    { key: 'COUNT-VALUE', title: '统计指定值', difficulty: 20, body: '输出链表中值等于 x 的节点个数。', output: '一个整数。', explanation: '输入 1 2 3 2 4 和 x=2，出现 2 次。' },
    { key: 'REPLACE-VALUE', title: '替换指定值', difficulty: 26, body: '把链表所有等于 x 的节点值改为 x²，输出修改后的链表。', output: '一行节点值。', explanation: '输入 1 2 3 2 4 和 x=2，输出 1 4 3 4 4。' },
  ],
  tests: valueCases,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\na = list(map(int, input().split()))\nx = int(input())\nif MODE == 0: a = [v for v in a if v != x]\nelif MODE == 1:\n    idx = 0\n    while idx < len(a) and a[idx] <= x: idx += 1\n    a.insert(idx, x)\nelif MODE == 2:\n    if x in a: a.remove(x)\nelif MODE == 3:\n    print(sum(1 for v in a if v == x)); raise SystemExit\nelse: a = [x * x if v == x else v for v in a]\nprint(' '.join(map(str, a)) if a else 'EMPTY')\n`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
struct Node { long long val; struct Node *next; };
int main(void) {
    int n, mode = ${mode}; long long x; if (scanf("%d", &n) != 1) return 0;
    struct Node *head = NULL, *tail = NULL;
    for (int i = 0; i < n; i++) { long long v; scanf("%lld", &v); struct Node *node = (struct Node *)malloc(sizeof(struct Node)); node->val = v; node->next = NULL; if (!head) head = tail = node; else { tail->next = node; tail = node; } }
    scanf("%lld", &x);
    if (mode == 0) {
        struct Node dummy; dummy.next = head; struct Node *p = &dummy;
        while (p->next) { if (p->next->val == x) { struct Node *del = p->next; p->next = del->next; free(del); } else p = p->next; }
        head = dummy.next;
    } else if (mode == 1) {
        struct Node dummy; dummy.next = head; struct Node *p = &dummy;
        while (p->next && p->next->val <= x) p = p->next;
        struct Node *node = (struct Node *)malloc(sizeof(struct Node)); node->val = x; node->next = p->next; p->next = node; head = dummy.next;
    } else if (mode == 2) {
        struct Node dummy; dummy.next = head; struct Node *p = &dummy;
        while (p->next && p->next->val != x) p = p->next;
        if (p->next) { struct Node *del = p->next; p->next = del->next; free(del); }
        head = dummy.next;
    } else if (mode == 3) {
        int cnt = 0; for (struct Node *p = head; p; p = p->next) if (p->val == x) cnt++;
        printf("%d\n", cnt); return 0;
    } else {
        for (struct Node *p = head; p; p = p->next) if (p->val == x) p->val = x * x;
    }
    if (!head) { printf("EMPTY\n"); return 0; }
    for (struct Node *p = head; p; p = p->next) printf("%lld%c", p->val, p->next ? ' ' : '\n');
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Node { long long val; Node *next; };
int main() {
    int n, mode = ${mode}; long long x; if (!(cin >> n)) return 0;
    Node *head = nullptr, *tail = nullptr;
    for (int i = 0; i < n; i++) { long long v; cin >> v; Node *node = new Node{v, nullptr}; if (!head) head = tail = node; else { tail->next = node; tail = node; } }
    cin >> x;
    if (mode == 0) { Node dummy; dummy.next = head; Node *p = &dummy; while (p->next) { if (p->next->val == x) { Node *d = p->next; p->next = d->next; } else p = p->next; } head = dummy.next; }
    else if (mode == 1) { Node dummy; dummy.next = head; Node *p = &dummy; while (p->next && p->next->val <= x) p = p->next; p->next = new Node{x, p->next}; head = dummy.next; }
    else if (mode == 2) { Node dummy; dummy.next = head; Node *p = &dummy; while (p->next && p->next->val != x) p = p->next; if (p->next) p->next = p->next->next; head = dummy.next; }
    else if (mode == 3) { int cnt = 0; for (Node *p = head; p; p = p->next) if (p->val == x) cnt++; cout << cnt << '\n'; return 0; }
    else { for (Node *p = head; p; p = p->next) if (p->val == x) p->val = x * x; }
    if (!head) { cout << "EMPTY\n"; return 0; }
    for (Node *p = head; p; p = p->next) cout << p->val << (p->next ? ' ' : '\n');
    return 0;
}`,
  }),
});

/* ③ 位置操作（k/旋转/相邻交换） */
const posCases = () => [
  '5\n1 2 3 4 5\n2\n', '4\n7 8 9 10\n1\n', '6\n1 1 2 2 3 3\n7\n', '1\n42\n1\n',
  `50\n${rnd(4300, 50, -30, 30).join(' ')}\n7\n`, `60\n${rnd(4400, 60, -40, 40).join(' ')}\n0\n`,
];
const posOps = group({
  prefix: 'LIST', kind: '链表位置操作', basic: '1 ≤ n ≤ 10，-100 ≤ a[i] ≤ 100，0 ≤ k ≤ 20', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i] ≤ 10^9，0 ≤ k ≤ 10^9',
  input: '第一行整数 n，第二行 n 个整数，第三行非负整数 k。', output: '见题目描述。',
  hint: '定位倒数第 k 个节点可用先后指针；按位置删除/旋转先处理 k 的边界与取模。',
  variants: [
    { key: 'KTH-FROM-END', title: '倒数第 k 个节点', difficulty: 30, body: '输出链表倒数第 k 个节点的值（k 从 1 开始）；若 k 大于链表长度输出 -1。', output: '一个整数。', explanation: '输入 1 2 3 4 5 且 k=2，倒数第 2 个节点值为 4。', idea: '快指针先走 k 步，快慢指针同步前进直到快指针为空。' },
    { key: 'ROTATE-RIGHT', title: '循环右移 k 位', difficulty: 34, body: '把链表循环右移 k 个位置（k 可大于 n，按 k mod n 处理），输出移动后的序列。', output: '一行 n 个整数。', explanation: '1 2 3 4 5 右移 2 位得到 4 5 1 2 3。' },
    { key: 'REMOVE-NTH', title: '删除第 k 个节点', difficulty: 26, body: '删除从头数第 k 个节点（k 从 1 开始）；若 k 超出范围则保持不变。输出结果。', output: '一行节点值。', explanation: '输入 1 2 3 4 5 且 k=2，删除值为 2 的节点后输出 1 3 4 5。' },
    { key: 'SWAP-PAIRS', title: '相邻节点两两交换', difficulty: 34, body: '把链表中相邻节点两两交换（第 1、2 个交换，第 3、4 个交换……）；若节点数为奇数，最后一个节点保持不动。输出交换后的序列（忽略 k）。', output: '一行 n 个整数。', explanation: '输入 1 2 3 4 5，输出 2 1 4 3 5。' },
    { key: 'ROTATE-LEFT', title: '循环左移 k 位', difficulty: 32, body: '把链表循环左移 k 个位置（k 按 n 取模），输出移动后的序列。', output: '一行 n 个整数。', explanation: '1 2 3 4 5 左移 2 位得到 3 4 5 1 2。' },
  ],
  tests: posCases,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\na = list(map(int, input().split()))\nk = int(input())\nif MODE == 0:\n    print(a[-k] if 1 <= k <= n else -1)\nelif MODE == 1:\n    s = k % n\n    b = a[-s:] + a[:-s] if s else a[:]\n    print(' '.join(map(str, b)))\nelif MODE == 2:\n    if 1 <= k <= n: a.pop(k - 1)\n    print(' '.join(map(str, a)))\nelif MODE == 3:\n    for i in range(0, n - 1, 2): a[i], a[i + 1] = a[i + 1], a[i]\n    print(' '.join(map(str, a)))\nelse:\n    s = k % n\n    b = a[s:] + a[:s]\n    print(' '.join(map(str, b)))\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int n, mode = ${mode}; long long a[100005], k;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    scanf("%lld", &k);
    if (mode == 0) printf("%lld\n", (k >= 1 && k <= n) ? a[n - (int)k] : -1);
    else if (mode == 1) {
        int s = (int)(k % n); for (int i = 0; i < n; i++) { int idx = (i - s + n) % n; printf("%lld%c", a[idx], i + 1 == n ? '\n' : ' '); }
    } else if (mode == 2) {
        if (k >= 1 && k <= n) for (int i = (int)k - 1; i < n - 1; i++) a[i] = a[i + 1];
        int m = (k >= 1 && k <= n) ? n - 1 : n;
        for (int i = 0; i < m; i++) printf("%lld%c", a[i], i + 1 == m ? '\n' : ' ');
    } else if (mode == 3) {
        for (int i = 0; i + 1 < n; i += 2) { long long t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; }
        for (int i = 0; i < n; i++) printf("%lld%c", a[i], i + 1 == n ? '\n' : ' ');
    } else {
        int s = (int)(k % n); for (int i = 0; i < n; i++) printf("%lld%c", a[(i + s) % n], i + 1 == n ? '\n' : ' ');
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; long long k; if (!(cin >> n)) return 0;
    vector<long long> a(n); for (auto &v : a) cin >> v; cin >> k;
    if (mode == 0) cout << (k >= 1 && k <= n ? a[n - k] : -1) << '\n';
    else if (mode == 1) { int s = k % n; rotate(a.begin(), a.end() - s, a.end()); for (int i = 0; i < n; i++) cout << a[i] << (i + 1 == n ? '\n' : ' '); }
    else if (mode == 2) { if (k >= 1 && k <= n) a.erase(a.begin() + (k - 1)); for (size_t i = 0; i < a.size(); i++) cout << a[i] << (i + 1 == a.size() ? '\n' : ' '); }
    else if (mode == 3) { for (int i = 0; i + 1 < n; i += 2) swap(a[i], a[i + 1]); for (int i = 0; i < n; i++) cout << a[i] << (i + 1 == n ? '\n' : ' '); }
    else { int s = k % n; rotate(a.begin(), a.begin() + s, a.end()); for (int i = 0; i < n; i++) cout << a[i] << (i + 1 == n ? '\n' : ' '); }
    return 0;
}`,
  }),
});

/* ④ 排序/去重/分区/唯一值 */
const uniqueCases = mode => {
  const rows = [];
  if (mode === 1) {
    for (const arr of [[1, 2, 2, 3, 5, 5, 5, 8], [1, 1, 1], [2, 3, 4], [0, 0, 1], [...rnd(5100, 30, -5, 5)].sort((a, b) => a - b), [...rnd(5200, 40, -9, 9)].sort((a, b) => a - b)]) rows.push(`${arr.length}\n${arr.join(' ')}\n`);
    return rows;
  }
  const base = [
    [1, 2, 3, 2, 4], [0, 1, 0, 3, 5], [5, 5, 5], [3], rnd(5300 + mode, 30, -9, 9), rnd(5400 + mode, 40, -15, 15),
  ];
  for (const a of base) {
    if (mode === 4) {
      // 确保唯一值题有可验证的“仅出现一次”元素
      a.push(99);
    }
    rows.push(`${a.length}\n${a.join(' ')}\n`);
  }
  return rows;
};
const listOps = group({
  prefix: 'LIST', kind: '链表重排', basic: '1 ≤ n ≤ 10，-100 ≤ a[i] ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i] ≤ 10^9',
  input: '第一行整数 n，第二行 n 个整数。', output: '见题目描述（空结果输出 EMPTY）。',
  hint: '排序可用归并排序保证 O(n log n)；分区时用两个链表头分别收集再拼接。',
  variants: [
    { key: 'SORT', title: '链表排序', difficulty: 36, body: '把链表按节点值从小到大排序，输出排序后的序列。', output: '一行 n 个整数。', explanation: '输入 3 1 2，排序后输出 1 2 3。', idea: '归并排序：快慢指针找中点，递归排序两半后合并。' },
    { key: 'DEDUPE-SORTED', title: '有序链表去重', difficulty: 26, body: '输入保证链表非递减有序。删除重复节点，使每个值只保留一个，输出去重后的序列。', output: '一行节点值。', explanation: '输入 1 2 2 3，输出去重后的 1 2 3。' },
    { key: 'EVEN-ODD', title: '偶数在前奇数在后', difficulty: 32, body: '把所有偶数节点排在奇数节点之前，偶数组和奇数组内部各自保持原相对顺序。', output: '一行节点值。', explanation: '输入 1 2 3 4，输出 2 4 1 3。' },
    { key: 'MOVE-ZEROS', title: '零值移到末尾', difficulty: 32, body: '把链表中所有值为 0 的节点移到链表末尾，非零节点相对顺序不变。', output: '一行节点值。', explanation: '输入 0 1 0 2，输出 1 2 0 0。' },
    { key: 'UNIQUE-ONLY', title: '只保留唯一值', difficulty: 38, body: '删除所有值在链表中出现不止一次的节点，只保留恰好出现一次的节点（按原相对顺序）；若为空输出 EMPTY。', output: '一行节点值或 EMPTY。', explanation: '输入 1 2 3 2 4，2 出现两次被全部删除，输出 1 3 4。' },
  ],
  tests: uniqueCases,
  code: mode => ({
    py: `from collections import Counter\nMODE = ${mode}\nn = int(input())\na = list(map(int, input().split()))\nif MODE == 0: a.sort()\nelif MODE == 1: a = [v for i, v in enumerate(a) if i == 0 or v != a[i - 1]]\nelif MODE == 2: a = [v for v in a if v % 2 == 0] + [v for v in a if v % 2 != 0]\nelif MODE == 3: a = [v for v in a if v != 0] + [v for v in a if v == 0]\nelse:\n    c = Counter(a); a = [v for v in a if c[v] == 1]\nprint(' '.join(map(str, a)) if a else 'EMPTY')\n`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
int cmpLL(const void *pa, const void *pb) { long long a = *(const long long *)pa, b = *(const long long *)pb; return a < b ? -1 : (a > b ? 1 : 0); }
int main(void) {
    int n, mode = ${mode}; long long a[100005], b[100005];
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    int m = 0;
    if (mode == 0) { qsort(a, n, sizeof(long long), cmpLL); for (int i = 0; i < n; i++) b[m++] = a[i]; }
    else if (mode == 1) { for (int i = 0; i < n; i++) if (i == 0 || a[i] != a[i - 1]) b[m++] = a[i]; }
    else if (mode == 2) { for (int i = 0; i < n; i++) if (a[i] % 2 == 0) b[m++] = a[i]; for (int i = 0; i < n; i++) if (a[i] % 2 != 0) b[m++] = a[i]; }
    else if (mode == 3) { for (int i = 0; i < n; i++) if (a[i] != 0) b[m++] = a[i]; for (int i = 0; i < n; i++) if (a[i] == 0) b[m++] = a[i]; }
    else {
        for (int i = 0; i < n; i++) { int cnt = 0; for (int j = 0; j < n; j++) if (a[j] == a[i]) cnt++; if (cnt == 1) b[m++] = a[i]; }
    }
    if (m == 0) { printf("EMPTY\n"); return 0; }
    for (int i = 0; i < m; i++) printf("%lld%c", b[i], i + 1 == m ? '\n' : ' ');
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> a(n), b;
    for (auto &v : a) cin >> v;
    if (mode == 0) { sort(a.begin(), a.end()); b = a; }
    else if (mode == 1) { for (int i = 0; i < n; i++) if (i == 0 || a[i] != a[i - 1]) b.push_back(a[i]); }
    else if (mode == 2) { for (auto v : a) if (v % 2 == 0) b.push_back(v); for (auto v : a) if (v % 2 != 0) b.push_back(v); }
    else if (mode == 3) { for (auto v : a) if (v != 0) b.push_back(v); for (auto v : a) if (v == 0) b.push_back(v); }
    else { map<long long, int> cnt; for (auto v : a) cnt[v]++; for (auto v : a) if (cnt[v] == 1) b.push_back(v); }
    if (b.empty()) { cout << "EMPTY\n"; return 0; }
    for (size_t i = 0; i < b.size(); i++) cout << b[i] << (i + 1 == b.size() ? '\n' : ' ');
    return 0;
}`,
  }),
});

/* ⑤ 两条链表合并/交织 */
const twoCases = mode => {
  const mk = (seed, sorted) => {
    const n = 3 + (seed % 3);
    let a = rnd(seed, n, -10, 25);
    if (sorted) a.sort((x, y) => x - y);
    return a;
  };
  const out = [];
  const pairs = [[[1, 3, 5], [2, 4, 6]], [[1, 2, 2], [2, 3]], [[5], [1, 2, 3, 4]], [[1, 2, 3], [4, 5]], [[-3, 0, 4], [-5, 1, 9]], [[10, 20], [-1, 0]]];
  pairs.forEach(([a, b], i) => {
    if (mode === 0 || mode === 3) { a = a.slice().sort((x, y) => x - y); b = b.slice().sort((x, y) => x - y); }
    out.push(`${a.length}\n${a.join(' ')}\n${b.length}\n${b.join(' ')}\n`);
  });
  if (mode === 0 || mode === 3) {
    const a = rnd(6100, 30, -10, 10).sort((x, y) => x - y), b = rnd(6200, 25, -10, 10).sort((x, y) => x - y);
    out.push(`${a.length}\n${a.join(' ')}\n${b.length}\n${b.join(' ')}\n`); out.push(`${b.length}\n${b.join(' ')}\n${a.length}\n${a.join(' ')}\n`);
  } else {
    const a = rnd(6300 + mode, 35, -20, 20), b = rnd(6400 + mode, 28, -20, 20);
    out.push(`${a.length}\n${a.join(' ')}\n${b.length}\n${b.join(' ')}\n`); out.push(`${b.length}\n${b.join(' ')}\n${a.length}\n${a.join(' ')}\n`);
  }
  return out;
};
const twoLists = group({
  prefix: 'LIST', kind: '链表合并', basic: '1 ≤ n, m ≤ 10，-100 ≤ 值 ≤ 100', full: '1 ≤ n, m ≤ 50000，-10^9 ≤ 值 ≤ 10^9',
  input: '第一行整数 n 与第二行 n 个整数；第三行整数 m 与第四行 m 个整数。', output: '见题目描述（空结果输出 EMPTY）。',
  hint: '合并有序链表用双指针/哑节点尾插；交织与拼接可用尾指针串接两个链表。',
  variants: [
    { key: 'MERGE-SORTED', title: '合并两条有序链表', difficulty: 32, body: '输入保证两条链表都非递减有序。合并为一条非递减有序链表，输出合并结果。', output: '一行节点值。', explanation: '1 3 5 与 2 4 6 合并为 1 2 3 4 5 6。' },
    { key: 'INTERLEAVE', title: '交替合并两条链表', difficulty: 30, body: '从两条链表依次取一个节点交替拼接（先取第一条），某条用完后把另一条剩余部分接在末尾。', output: '一行节点值。', explanation: '1 2 3 与 4 5 交替合并为 1 4 2 5 3。' },
    { key: 'CONCAT-REVERSE', title: '拼接并反转第二条', difficulty: 32, body: '先输出第一条链表，再把第二条链表反转后接在其后。', output: '一行节点值。', explanation: '1 2 3 与 4 5 6 拼接反转第二条后输出 1 2 3 6 5 4。' },
    { key: 'INTERSECTION', title: '两条有序链表的交集', difficulty: 34, body: '输入保证两条链表都非递减有序。输出同时出现在两条链表中的值（去重、升序）；若交集为空输出 EMPTY。', output: '一行节点值或 EMPTY。', explanation: '1 2 2 与 2 3 的交集为 2。' },
    { key: 'PAIR-SUM', title: '逐位求和', difficulty: 28, body: '从头开始按位置配对：输出第 i 个位置的 a[i] + b[i]（i 从 0 开始，只处理两条链表公共长度）。', output: '一行节点值。', explanation: '1 2 3 与 4 5 逐位和为 5 7。' },
  ],
  tests: twoCases,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input()); a = list(map(int, input().split()))\nm = int(input()); b = list(map(int, input().split()))\nif MODE == 0:\n    i = j = 0; out = []\n    while i < n and j < m:\n        if a[i] <= b[j]: out.append(a[i]); i += 1\n        else: out.append(b[j]); j += 1\n    out += a[i:] + b[j:]\nelif MODE == 1:\n    out = []; i = j = 0\n    while i < n or j < m:\n        if i < n: out.append(a[i]); i += 1\n        if j < m: out.append(b[j]); j += 1\nelif MODE == 2: out = a + b[::-1]\nelif MODE == 3:\n    i = j = 0; out = []\n    while i < n and j < m:\n        if a[i] == b[j]:\n            if not out or out[-1] != a[i]: out.append(a[i])\n            i += 1; j += 1\n        elif a[i] < b[j]: i += 1\n        else: j += 1\nelse: out = [a[i] + b[i] for i in range(min(n, m))]\nprint(' '.join(map(str, out)) if out else 'EMPTY')\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int n, m, mode = ${mode}; long long a[50005], b[50005], out[100005];
    if (scanf("%d", &n) != 1) return 0; for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    scanf("%d", &m); for (int i = 0; i < m; i++) scanf("%lld", &b[i]);
    int k = 0;
    if (mode == 0) { int i = 0, j = 0; while (i < n && j < m) { if (a[i] <= b[j]) out[k++] = a[i++]; else out[k++] = b[j++]; } while (i < n) out[k++] = a[i++]; while (j < m) out[k++] = b[j++]; }
    else if (mode == 1) { int i = 0, j = 0; while (i < n || j < m) { if (i < n) out[k++] = a[i++]; if (j < m) out[k++] = b[j++]; } }
    else if (mode == 2) { for (int i = 0; i < n; i++) out[k++] = a[i]; for (int i = m - 1; i >= 0; i--) out[k++] = b[i]; }
    else if (mode == 3) { int i = 0, j = 0; while (i < n && j < m) { if (a[i] == b[j]) { if (k == 0 || out[k - 1] != a[i]) out[k++] = a[i]; i++; j++; } else if (a[i] < b[j]) i++; else j++; } }
    else { int len = n < m ? n : m; for (int i = 0; i < len; i++) out[k++] = a[i] + b[i]; }
    if (k == 0) { printf("EMPTY\n"); return 0; }
    for (int i = 0; i < k; i++) printf("%lld%c", out[i], i + 1 == k ? '\n' : ' ');
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, m, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> a(n), b, out; for (auto &v : a) cin >> v;
    cin >> m; b.resize(m); for (auto &v : b) cin >> v;
    if (mode == 0) { merge(a.begin(), a.end(), b.begin(), b.end(), back_inserter(out)); }
    else if (mode == 1) { for (int i = 0; i < max(n, m); i++) { if (i < n) out.push_back(a[i]); if (i < m) out.push_back(b[i]); } }
    else if (mode == 2) { out = a; for (int i = m - 1; i >= 0; i--) out.push_back(b[i]); }
    else if (mode == 3) { set<long long> sa(a.begin(), a.end()), sb(b.begin(), b.end()); for (auto v : sa) if (sb.count(v)) out.push_back(v); }
    else { for (int i = 0; i < min(n, m); i++) out.push_back(a[i] + b[i]); }
    if (out.empty()) { cout << "EMPTY\n"; return 0; }
    for (size_t i = 0; i < out.size(); i++) cout << out[i] << (i + 1 == out.size() ? '\n' : ' ');
    return 0;
}`,
  }),
});

/* ⑥ 环形检测与大数加法/回文 */
const mixedCases = mode => {
  if (mode === 3) return ['123 456\n', '999 1\n', '0 0\n', '00012 0038\n', '12345678901234567890 98765432109876543210\n', '999999999999999999999999999999 1\n'];
  if (mode === 4) return ['5\n1 2 3 2 1\n', '4\n1 2 2 1\n', '3\n1 2 3\n', '1\n7\n', '40\n' + rnd(7500, 20, -9, 9).join(' ') + ' ' + rnd(7501, 20, -9, 9).reverse().join(' ') + '\n', '41\n' + rnd(7600, 20, -9, 9).join(' ') + ' 5 ' + rnd(7600, 20, -9, 9).reverse().join(' ') + '\n'];
  return ['5\n1 2 3 4 5\n-1\n', '5\n1 2 3 4 5\n2\n', '3\n7 8 9\n0\n', '1\n42\n0\n', '30\n' + rnd(7100 + mode, 30, -5, 5).join(' ') + '\n-1\n', '35\n' + rnd(7200 + mode, 35, -5, 5).join(' ') + '\n10\n'];
};
const mixed = group({
  prefix: 'LIST', kind: '链表综合', basic: '见各题数据范围', full: '见各题数据范围',
  input: '见题目描述。', output: '见题目描述。',
  hint: '环形检测用 Floyd 快慢指针；大数加法从低位到高位逐位相加并处理进位。',
  variants: [
    { key: 'CYCLE-CHECK', title: '链表是否有环', difficulty: 30, body: '第一行 n，第二行 n 个节点值，第三行 pos：尾节点指向第 pos 个节点（0 开始）；pos = -1 表示无环。判断链表是否有环，有输出 YES，否则 NO。', input: '第一行 n；第二行 n 个整数；第三行整数 pos。', output: 'YES 或 NO。', explanation: 'pos = -1 时无环输出 NO；pos 为合法下标时尾节点连回该节点形成环，输出 YES。', complexity: 'O(n)' },
    { key: 'CYCLE-START', title: '环的入口位置', difficulty: 36, body: '输入同上一题（n 个节点值与 pos）。若链表有环，输出环入口节点下标（0 开始）；无环输出 -1。', input: '第一行 n；第二行 n 个整数；第三行整数 pos。', output: '一个整数。', explanation: '尾节点指向第 pos 个节点时，环入口就是 pos；pos = -1 输出 -1。', complexity: 'O(n)' },
    { key: 'CYCLE-LENGTH', title: '环的长度', difficulty: 32, body: '输入同上一题（n 个节点值与 pos）。输出环中节点个数；无环输出 0。', input: '第一行 n；第二行 n 个整数；第三行整数 pos。', output: '一个整数。', explanation: 'n=5、pos=2 时，环包含第 2、3、4 个节点，长度为 3。', complexity: 'O(n)' },
    { key: 'BIG-ADD', title: '链表模拟大数加法', difficulty: 42, body: '输入两个非负整数字符串 a b（可能含前导零，长度不超过 500），输出它们的和（去掉前导零，结果为 0 时输出 0）。', input: '一行两个非负整数字符串 a b，空格分隔。', output: '一个非负整数。', explanation: '123 + 456 = 579；00012 + 0038 = 50。', complexity: 'O(L)' },
    { key: 'PALINDROME', title: '回文链表', difficulty: 28, body: '第一行 n，第二行 n 个整数。判断按顺序读和反序读是否相同，相同输出 YES，否则 NO。', input: '第一行 n；第二行 n 个整数。', output: 'YES 或 NO。', explanation: '1 2 3 2 1 正反相同输出 YES；1 2 3 输出 NO。', complexity: 'O(n)' },
  ],
  tests: mixedCases,
  code: mode => ({
    py: `MODE = ${mode}\nif MODE in (0, 1, 2):\n    n = int(input()); a = list(map(int, input().split())); pos = int(input())\n    if pos < 0 or pos >= n:\n        print('YES' if False else ('-1' if MODE == 1 else ('0' if MODE == 2 else 'NO')))\n    elif MODE == 0: print('YES')\n    elif MODE == 1: print(pos)\n    else: print(n - pos)\nelif MODE == 3:\n    a, b = input().split(); print(int(a) + int(b))\nelse:\n    n = int(input()); a = list(map(int, input().split())); print('YES' if a == a[::-1] else 'NO')\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
int main(void) {
    int mode = ${mode};
    if (mode <= 2) {
        int n, pos, a[100005]; if (scanf("%d", &n) != 1) return 0;
        for (int i = 0; i < n; i++) scanf("%d", &a[i]);
        scanf("%d", &pos);
        int has = pos >= 0 && pos < n;
        if (mode == 0) printf("%s\n", has ? "YES" : "NO");
        else if (mode == 1) printf("%d\n", has ? pos : -1);
        else printf("%d\n", has ? n - pos : 0);
    } else if (mode == 3) {
        char a[605], b[605], out[620]; if (scanf("%s %s", a, b) != 2) return 0;
        int la = strlen(a), lb = strlen(b), k = 0, carry = 0, i = la - 1, j = lb - 1;
        while (i >= 0 || j >= 0 || carry) {
            int s = carry + (i >= 0 ? a[i] - '0' : 0) + (j >= 0 ? b[j] - '0' : 0);
            out[k++] = (char)('0' + s % 10); carry = s / 10; i--; j--;
        }
        while (k > 1 && out[k - 1] == '0') k--;
        for (int t = k - 1; t >= 0; t--) putchar(out[t]); putchar('\n');
    } else {
        int n, a[100005]; if (scanf("%d", &n) != 1) return 0;
        for (int i = 0; i < n; i++) scanf("%d", &a[i]);
        int ok = 1; for (int i = 0, j = n - 1; i < j; i++, j--) if (a[i] != a[j]) { ok = 0; break; }
        printf("%s\n", ok ? "YES" : "NO");
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode <= 2) {
        int n, pos; if (!(cin >> n)) return 0; vector<int> a(n); for (auto &v : a) cin >> v; cin >> pos;
        bool has = pos >= 0 && pos < n;
        if (mode == 0) cout << (has ? "YES" : "NO") << '\n';
        else if (mode == 1) cout << (has ? pos : -1) << '\n';
        else cout << (has ? n - pos : 0) << '\n';
    } else if (mode == 3) {
        string a, b; cin >> a >> b; string out; int carry = 0, i = (int)a.size() - 1, j = (int)b.size() - 1;
        while (i >= 0 || j >= 0 || carry) { int s = carry + (i >= 0 ? a[i] - '0' : 0) + (j >= 0 ? b[j] - '0' : 0); out.push_back(char('0' + s % 10)); carry = s / 10; i--; j--; }
        while (out.size() > 1 && out.back() == '0') out.pop_back();
        reverse(out.begin(), out.end()); cout << out << '\n';
    } else {
        int n; if (!(cin >> n)) return 0; vector<long long> a(n); for (auto &v : a) cin >> v;
        vector<long long> b(a.rbegin(), a.rend()); cout << (a == b ? "YES" : "NO") << '\n';
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...basic, ...valueOps, ...posOps, ...listOps, ...twoLists, ...mixed];
