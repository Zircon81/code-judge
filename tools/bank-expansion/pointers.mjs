/**
 * 题库扩容 2027 · 专题一：指针与内存管理（30 题）
 */
import { spec, ints, lcg, ints as genInts, lines } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'pointers',
  name: '指针与内存管理',
  icon: '📍',
  level: '入门 → 进阶',
  description: '指针与数组、指针运算、字符串指针、动态内存与多维数据，理解地址与生命周期。',
};

const rand = (seed, n, lo, hi) => genInts(seed, n, lo, hi);

function group({ prefix, tests, input, output, hint, basic, full, kind, variants, code }) {
  return variants.map((v, mode) => spec({
    code: `${prefix}-${v.key}`,
    title: v.title,
    difficulty: v.difficulty ?? 30,
    score: v.score ?? 10,
    kind,
    body: v.body,
    explanation: v.explanation,
    input: v.input || input,
    output: v.output || output,
    hint: v.hint || hint,
    starter: v.starter || '# 在这里写你的代码\n',
    basic: v.basic || basic,
    full: v.full || full,
    tests: tests(mode),
    ...code(mode),
    idea: v.idea || hint,
    complexity: v.complexity || 'O(n)',
  }));
}

/* ---------------- ① 两个整数：交换、和差、距离、自增、最值 ---------------- */
const pair = group({
  prefix: 'PTR', kind: '指针基础', basic: '-1000 ≤ a, b ≤ 1000', full: '-10^9 ≤ a, b ≤ 10^9',
  input: '一行两个整数 a b。', output: '见题目描述。',
  hint: '用指针指向两个变量，通过解引用读写它们的值。',
  variants: [
    { key: 'SWAP-TWO', title: '交换两个整数', difficulty: 12, score: 10, body: '输入两个整数，借助指针交换它们的值后输出（先输出原来的第二个数，再输出原来的第一个数）。', output: '一行两个整数：交换后的 a b。', explanation: '输入 3 5，交换后输出 5 3。', idea: '定义两个指针分别指向 a、b，用临时变量经解引用完成交换。', complexity: 'O(1)' },
    { key: 'SUM-AND-DIFF', title: '和与差', difficulty: 14, score: 10, body: '输入两个整数 a、b，输出它们的和与差（a + b 与 a − b），空格分隔。', output: '一行两个整数：和与差。', explanation: '输入 3 5，和为 8、差为 -2，输出 8 -2。', complexity: 'O(1)' },
    { key: 'ABS-DIFF', title: '两数距离', difficulty: 16, score: 10, body: '输入两个整数 a、b，输出它们之差的绝对值 |a − b|。', output: '一个非负整数。', explanation: '输入 -4 9，距离为 13。', idea: '指针读取两数，求差后取绝对值。', complexity: 'O(1)' },
    { key: 'INCREMENT-PAIR', title: '两数同时自增', difficulty: 14, score: 10, body: '输入两个整数，通过指针把两个数都加 1 后输出。', output: '一行两个整数：自增后的结果。', explanation: '输入 3 5，均为加 1 后输出 4 6。', complexity: 'O(1)' },
    { key: 'MAX-MIN-PAIR', title: '两数的最大与最小', difficulty: 15, score: 10, body: '输入两个整数，通过指针比较并输出较大值与较小值。', output: '一行两个整数：最大值与最小值。', explanation: '输入 -4 9，输出 9 -4。', complexity: 'O(1)' },
  ],
  tests: () => ['3 5\n', '-4 9\n', '12 -7\n', '0 8\n', '100000 234567\n', '-500 250\n'],
  code: mode => ({
    py: `MODE = ${mode}\na, b = map(int, input().split())\nif MODE == 0: print(b, a)\nelif MODE == 1: print(a + b, a - b)\nelif MODE == 2: print(abs(a - b))\nelif MODE == 3: print(a + 1, b + 1)\nelse: print(max(a, b), min(a, b))\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    long long a, b; int mode = ${mode};
    if (scanf("%lld %lld", &a, &b) != 2) return 0;
    long long *pa = &a, *pb = &b;
    if (mode == 0) { long long t = *pa; *pa = *pb; *pb = t; printf("%lld %lld\n", a, b); }
    else if (mode == 1) printf("%lld %lld\n", *pa + *pb, *pa - *pb);
    else if (mode == 2) { long long d = *pa - *pb; if (d < 0) d = -d; printf("%lld\n", d); }
    else if (mode == 3) { (*pa)++; (*pb)++; printf("%lld %lld\n", a, b); }
    else { long long hi = *pa > *pb ? *pa : *pb, lo = *pa < *pb ? *pa : *pb; printf("%lld %lld\n", hi, lo); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    long long a, b; int mode = ${mode};
    if (!(cin >> a >> b)) return 0;
    long long *pa = &a, *pb = &b;
    if (mode == 0) { swap(*pa, *pb); cout << a << ' ' << b << '\n'; }
    else if (mode == 1) cout << *pa + *pb << ' ' << *pa - *pb << '\n';
    else if (mode == 2) cout << llabs(*pa - *pb) << '\n';
    else if (mode == 3) { ++(*pa); ++(*pb); cout << a << ' ' << b << '\n'; }
    else cout << max(*pa, *pb) << ' ' << min(*pa, *pb) << '\n';
    return 0;
}`,
  }),
});

/* ---------------- ② 一维数组统计（指针遍历） ---------------- */
const statsTests = mode => {
  const lists = [
    [4, -5, 12], [2, -3, 6], [6, 0, 15], [5, -20, -1], [80, -30, 50], [93, -60, 90],
  ];
  return lists.map(([n, lo, hi], i) => `${n}\n${rand(1100 + i * 31 + mode, n, lo, hi).join(' ')}\n`);
};
const stats = group({
  prefix: 'PTR', kind: '指针与数组', basic: '1 ≤ n ≤ 10，-100 ≤ a[i] ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i] ≤ 10^9',
  input: '第一行整数 n，第二行 n 个整数。', output: '一个整数。',
  hint: '用指针从数组首地址依次遍历到末尾，边遍历边统计。',
  variants: [
    { key: 'ARRAY-SUM', title: '指针遍历求和', difficulty: 18, body: '用指针遍历数组，输出所有元素之和。', output: '一个整数：元素之和。', explanation: '输入 1 2 3 4，输出 10。' },
    { key: 'ARRAY-MAX', title: '指针找最大值', difficulty: 18, body: '用指针遍历数组，输出最大值。', output: '一个整数：最大值。', explanation: '输入 3 -1 9 2，输出 9。' },
    { key: 'ARRAY-MIN', title: '指针找最小值', difficulty: 18, body: '用指针遍历数组，输出最小值。', output: '一个整数：最小值。', explanation: '输入 3 -1 9 2，输出 -1。' },
    { key: 'EVEN-COUNT', title: '偶数个数', difficulty: 20, body: '用指针遍历数组，统计其中偶数的个数。', output: '一个整数：偶数个数。', explanation: '输入 4 个整数 1 2 3 4，输出 2。' },
    { key: 'POSITIVE-COUNT', title: '正数个数', difficulty: 20, body: '用指针遍历数组，统计其中严格大于 0 的元素个数。', output: '一个整数：正数个数。', explanation: '输入 -1 0 2 3，输出 2。' },
  ],
  tests: statsTests,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\na = list(map(int, input().split()))\nif MODE == 0: print(sum(a))\nelif MODE == 1: print(max(a))\nelif MODE == 2: print(min(a))\nelif MODE == 3: print(sum(1 for x in a if x % 2 == 0))\nelse: print(sum(1 for x in a if x > 0))\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int n, mode = ${mode}; long long a[100005];
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    long long ans = 0;
    if (mode == 0) { for (long long *p = a; p < a + n; p++) ans += *p; }
    else if (mode == 1) { ans = a[0]; for (long long *p = a + 1; p < a + n; p++) if (*p > ans) ans = *p; }
    else if (mode == 2) { ans = a[0]; for (long long *p = a + 1; p < a + n; p++) if (*p < ans) ans = *p; }
    else if (mode == 3) { for (long long *p = a; p < a + n; p++) if (*p % 2 == 0) ans++; }
    else { for (long long *p = a; p < a + n; p++) if (*p > 0) ans++; }
    printf("%lld\n", ans);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> a(n); for (auto &x : a) cin >> x;
    long long ans = 0;
    if (mode == 0) for (auto &x : a) ans += x;
    else if (mode == 1) ans = *max_element(a.begin(), a.end());
    else if (mode == 2) ans = *min_element(a.begin(), a.end());
    else if (mode == 3) for (auto &x : a) ans += (x % 2 == 0);
    else for (auto &x : a) ans += (x > 0);
    cout << ans << '\n';
    return 0;
}`,
  }),
});

/* ---------------- ③ 数组变换（指针原地操作） ---------------- */
const transformTests = mode => statsTests(mode + 10).map((text, i) => {
  // 加入 0 让「移动零」题也有可验证的输入
  if (mode === 4 && i >= 4) {
    const parts = text.trim().split('\n');
    const arr = parts[1].split(' ');
    arr[1] = '0';
    return `${parts[0]}\n${arr.join(' ')}\n`;
  }
  return text;
});
const transform = group({
  prefix: 'PTR', kind: '指针与数组', basic: '1 ≤ n ≤ 10，-100 ≤ a[i] ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i] ≤ 10^9',
  input: '第一行整数 n，第二行 n 个整数。', output: '一行 n 个整数，空格分隔。',
  hint: '用指针从两端向中间交换（反转），或申请临时空间做稳定变换。',
  variants: [
    { key: 'REVERSE-ARRAY', title: '双指针反转数组', difficulty: 24, body: '用两个指针从数组两端向中间交换元素，输出反转后的数组。', explanation: '输入 1 2 3 4，输出 4 3 2 1。', idea: '左右指针分别指向首尾，向中间靠拢并交换。' },
    { key: 'DOUBLE-ARRAY', title: '指针遍历翻倍', difficulty: 22, body: '把数组每个元素乘以 2，输出变换后的数组。', explanation: '输入 1 2 3，输出 2 4 6。' },
    { key: 'PREFIX-SUMS', title: '指针求前缀和', difficulty: 26, body: '输出数组的前缀和序列：第 i 个数为原数组前 i 个数之和。', explanation: '输入 1 2 3 4，输出 1 3 6 10。', complexity: 'O(n)' },
    { key: 'ZERO-NEGATIVES', title: '负数置零', difficulty: 22, body: '把所有负数改为 0，其他元素不变，输出结果。', explanation: '输入 -2 3 -5 4，输出 0 3 0 4。' },
    { key: 'MOVE-ZEROS-END', title: '零移到末尾', difficulty: 32, body: '把数组中的 0 全部移到末尾，保持非零元素的相对顺序不变。', explanation: '输入 0 1 0 2 3，输出 1 2 3 0 0。', idea: '用两个指针：写指针指向下一个非零元素应放的位置，读指针扫描。' },
  ],
  tests: transformTests,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\na = list(map(int, input().split()))\nif MODE == 0: a.reverse()\nelif MODE == 1: a = [x * 2 for x in a]\nelif MODE == 2:\n    s = 0\n    for i in range(n):\n        s += a[i]; a[i] = s\nelif MODE == 3: a = [0 if x < 0 else x for x in a]\nelse:\n    nz = [x for x in a if x != 0]\n    a = nz + [0] * (n - len(nz))\nprint(' '.join(map(str, a)))\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int n, mode = ${mode}; long long a[100005], tmp[100005];
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 0) {
        for (int l = 0, r = n - 1; l < r; l++, r--) { long long t = a[l]; a[l] = a[r]; a[r] = t; }
    } else if (mode == 1) {
        for (long long *p = a; p < a + n; p++) *p *= 2;
    } else if (mode == 2) {
        for (long long *p = a + 1; p < a + n; p++) *p += *(p - 1);
    } else if (mode == 3) {
        for (long long *p = a; p < a + n; p++) if (*p < 0) *p = 0;
    } else {
        int k = 0;
        for (long long *p = a; p < a + n; p++) if (*p != 0) tmp[k++] = *p;
        while (k < n) tmp[k++] = 0;
        for (int i = 0; i < n; i++) a[i] = tmp[i];
    }
    for (int i = 0; i < n; i++) printf("%lld%c", a[i], i + 1 == n ? '\n' : ' ');
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> a(n); for (auto &x : a) cin >> x;
    if (mode == 0) reverse(a.begin(), a.end());
    else if (mode == 1) for (auto &x : a) x *= 2;
    else if (mode == 2) for (int i = 1; i < n; i++) a[i] += a[i - 1];
    else if (mode == 3) { for (auto &x : a) if (x < 0) x = 0; }
    else { vector<long long> b; for (auto x : a) if (x) b.push_back(x); while ((int)b.size() < n) b.push_back(0); a.swap(b); }
    for (int i = 0; i < n; i++) cout << a[i] << (i + 1 == n ? '\n' : ' ');
    return 0;
}`,
  }),
});

/* ---------------- ④ 数组检索（指针查找与计数） ---------------- */
const searchTests = mode => {
  const r = lcg(900 + mode * 7);
  const lists = [];
  for (const n of [4, 2, 6, 5, 70, 85]) {
    const arr = Array.from({ length: n }, (_, i) => Math.floor(r() * 21) - 10);
    arr[Math.floor(r() * n)] = [2, -3, 5, 0, 7, -4][mode % 6];
    lists.push(`${n}\n${arr.join(' ')}\n${[2, -3, 5, 0, 1, 3][mode % 6]}\n`);
  }
  return lists;
};
const search = group({
  prefix: 'PTR', kind: '指针与数组', basic: '1 ≤ n ≤ 10，-100 ≤ a[i], x ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i], x ≤ 10^9',
  input: '第一行整数 n，第二行 n 个整数，第三行整数 x。', output: '一个整数。',
  hint: '用指针从头到尾扫描数组，按题目要求记录下标、次数或累加值。',
  variants: [
    { key: 'FIND-FIRST', title: '查找首次出现', difficulty: 22, body: '输出 x 在数组中第一次出现的下标（从 0 开始）；不存在输出 -1。', output: '一个整数：下标或 -1。', explanation: '输入 2 5 7 5 和 x=5，首次出现在下标 1。' },
    { key: 'FIND-LAST', title: '查找末次出现', difficulty: 22, body: '输出 x 在数组中最后一次出现的下标（从 0 开始）；不存在输出 -1。', output: '一个整数：下标或 -1。', explanation: '输入 2 5 7 5 和 x=5，末次出现在下标 3。' },
    { key: 'COUNT-TARGET', title: '统计出现次数', difficulty: 20, body: '统计 x 在数组中出现的次数。', output: '一个整数：出现次数。', explanation: '输入 2 5 7 5 和 x=5，出现 2 次。' },
    { key: 'COUNT-GREATER', title: '统计大于 x 的个数', difficulty: 22, body: '统计数组中严格大于 x 的元素个数。', output: '一个整数。', explanation: '输入 2 5 7 1 和 x=2，大于 2 的有 5 和 7，共 2 个。' },
    { key: 'SUM-GREATER', title: '求大于 x 的元素和', difficulty: 24, body: '输出数组中所有严格大于 x 的元素之和；若没有则输出 0。', output: '一个整数。', explanation: '输入 2 5 7 1 和 x=2，大于 2 的元素和为 12。' },
  ],
  tests: searchTests,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\na = list(map(int, input().split()))\nx = int(input())\nif MODE == 0:\n    print(a.index(x) if x in a else -1)\nelif MODE == 1:\n    ans = -1\n    for i in range(n):\n        if a[i] == x: ans = i\n    print(ans)\nelif MODE == 2: print(sum(1 for v in a if v == x))\nelif MODE == 3: print(sum(1 for v in a if v > x))\nelse: print(sum(v for v in a if v > x))\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int n, mode = ${mode}; long long a[100005], x;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    scanf("%lld", &x);
    long long ans = (mode == 0 || mode == 1) ? -1 : 0;
    for (long long *p = a; p < a + n; p++) {
        int idx = (int)(p - a);
        if (mode == 0) { if (*p == x) { ans = idx; break; } }
        else if (mode == 1) { if (*p == x) ans = idx; }
        else if (mode == 2) { if (*p == x) ans++; }
        else if (mode == 3) { if (*p > x) ans++; }
        else { if (*p > x) ans += *p; }
    }
    printf("%lld\n", ans);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> a(n); for (auto &v : a) cin >> v;
    long long x; cin >> x; long long ans = (mode == 0 || mode == 1) ? -1 : 0;
    for (int i = 0; i < n; i++) {
        if (mode == 0) { if (a[i] == x) { ans = i; break; } }
        else if (mode == 1) { if (a[i] == x) ans = i; }
        else if (mode == 2) ans += (a[i] == x);
        else if (mode == 3) ans += (a[i] > x);
        else if (a[i] > x) ans += a[i];
    }
    cout << ans << '\n';
    return 0;
}`,
  }),
});

/* ---------------- ⑤ 字符串与字符指针 ---------------- */
const stringTests = mode => {
  const rows = [['hello', 'l'], ['abcabc', 'a'], ['xyz', 'z'], ['banana', 'n'], ['abcabcabcabc', 'b'], ['pointerandmemory', 'r']];
  return rows.map(([s, c], i) => {
    if (mode === 0) return `${s} z\n`;
    return `${s} ${i === 3 ? 'a' : c}\n`;
  });
};
const strings = group({
  prefix: 'PTR', kind: '字符指针', basic: '1 ≤ |s| ≤ 20', full: '1 ≤ |s| ≤ 100000，仅含小写字母',
  input: '一行两个 token：字符串 s 与单个字符 c，空格分隔。', output: '见题目描述。',
  hint: '用字符指针扫描字符串直到遇到终止符，按题目要求计数、交换或复制。',
  variants: [
    { key: 'STRING-LENGTH', title: '手写字符串长度', difficulty: 16, body: '不用库函数 Length（C 中不用 strlen），用字符指针扫描字符串并输出长度（忽略第二个字符 c）。', output: '一个整数：字符串长度。', explanation: '输入 hello l，长度为 5。' },
    { key: 'COUNT-CHAR', title: '统计字符出现次数', difficulty: 20, body: '输出字符 c 在字符串 s 中出现的次数。', output: '一个整数。', explanation: '输入 hello l，l 出现 2 次。' },
    { key: 'REVERSE-STRING', title: '字符指针反转字符串', difficulty: 24, body: '用首尾两个字符指针交换字符，输出反转后的字符串（忽略 c）。', output: '一行字符串。', explanation: '输入 abc abc 中的 c 忽略，输出 cba。' },
    { key: 'REMOVE-CHAR', title: '删除指定字符', difficulty: 26, body: '删除字符串中所有等于 c 的字符，保持其余字符顺序，输出结果（可能为空串，此时输出空行）。', output: '一行字符串。', explanation: '输入 banana n，删除所有 n 后输出 ba a（实际输出 baa）。' },
    { key: 'MASK-CHAR', title: '替换指定字符', difficulty: 24, body: '把字符串中所有等于 c 的字符替换为 *，输出替换后的字符串。', output: '一行字符串。', explanation: '输入 hello l，输出 he**o。' },
  ],
  tests: stringTests,
  code: mode => ({
    py: `MODE = ${mode}\ns, c = input().split()\nif MODE == 0: print(len(s))\nelif MODE == 1: print(s.count(c))\nelif MODE == 2: print(s[::-1])\nelif MODE == 3: print(s.replace(c, ''))\nelse: print(s.replace(c, '*'))\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    char s[100005], cs[5]; int mode = ${mode};
    if (scanf("%s %s", s, cs) != 2) return 0;
    char c = cs[0];
    if (mode == 0) { int len = 0; for (char *p = s; *p; p++) len++; printf("%d\n", len); }
    else if (mode == 1) { int cnt = 0; for (char *p = s; *p; p++) if (*p == c) cnt++; printf("%d\n", cnt); }
    else if (mode == 2) { int n = 0; while (s[n]) n++; for (int l = 0, r = n - 1; l < r; l++, r--) { char t = s[l]; s[l] = s[r]; s[r] = t; } printf("%s\n", s); }
    else if (mode == 3) { char *w = s; for (char *p = s; *p; p++) if (*p != c) *w++ = *p; *w = 0; printf("%s\n", s); }
    else { for (char *p = s; *p; p++) if (*p == c) *p = '*'; printf("%s\n", s); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    string s, cs; int mode = ${mode}; if (!(cin >> s >> cs)) return 0; char c = cs[0];
    if (mode == 0) cout << s.size() << '\n';
    else if (mode == 1) cout << count(s.begin(), s.end(), c) << '\n';
    else if (mode == 2) { reverse(s.begin(), s.end()); cout << s << '\n'; }
    else if (mode == 3) { string t; for (char ch : s) if (ch != c) t += ch; cout << t << '\n'; }
    else { for (char &ch : s) if (ch == c) ch = '*'; cout << s << '\n'; }
    return 0;
}`,
  }),
});

/* ---------------- ⑥ 动态内存与记录 ---------------- */
const recordTests = () => {
  const cases = [
    '3\n2 5\n3 4\n4 2\n',
    '2\n10 1\n1 10\n',
    '4\n5 2\n6 3\n7 4\n8 5\n',
    '1\n9 9\n',
    '40\n' + Array.from({ length: 40 }, (_, i) => `${(i * 7) % 20 + 1} ${(i * 5) % 19 + 1}`).join('\n') + '\n',
    '55\n' + Array.from({ length: 55 }, (_, i) => `${(i * 11) % 30 + 1} ${(i * 3) % 20 + 1}`).join('\n') + '\n',
  ];
  return cases;
};
const records = group({
  prefix: 'PTR', kind: '动态内存', basic: '1 ≤ n ≤ 10，1 ≤ v, w ≤ 20', full: '1 ≤ n ≤ 100000，1 ≤ v ≤ 10^5，1 ≤ w ≤ 20',
  input: '第一行整数 n，接下来 n 行每行两个正整数 v w。', output: '一个整数。',
  hint: '用 malloc / new 按 n 申请动态数组，读完并统计后记得释放内存。',
  variants: [
    { key: 'WEIGHTED-SUM', title: '动态数组加权和', difficulty: 26, body: '申请动态内存保存 n 组 (v, w)，输出 Σ(v × w)。', output: '一个整数。', explanation: '输入两组 2 5 与 3 4，加权和为 10 + 12 = 22。' },
    { key: 'MAX-WEIGHTED', title: '最大加权项', difficulty: 28, body: '输出所有 v × w 中的最大值。', output: '一个整数。', explanation: '两组 10 1 与 1 10 的乘积均为 10，最大值为 10。' },
    { key: 'COUNT-HEAVY', title: '统计重量达标', difficulty: 24, body: '统计满足 w ≥ 10 的记录条数。', output: '一个整数。', explanation: '输入两行 10 1 和 1 10，只有第二条 w ≥ 10，输出 1。' },
    { key: 'EVEN-WEIGHT-SUM', title: '偶数权值对应值之和', difficulty: 28, body: '输出所有满足 w 为偶数的记录的 v 之和。', output: '一个整数。', explanation: '输入 2 5 与 3 4，w=4 为偶数，输出 v=3。' },
    { key: 'WEIGHTED-AVG', title: '加权平均值', difficulty: 34, body: '输出 Σ(v × w) 除以 Σw 的整数部分（向下取整）。', output: '一个整数。', explanation: '输入 2 5 与 3 4，加权和为 22、权和为 9，输出 2。' },
  ],
  tests: recordTests,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\nrows = [tuple(map(int, input().split())) for _ in range(n)]\nif MODE == 0: print(sum(v * w for v, w in rows))\nelif MODE == 1: print(max(v * w for v, w in rows))\nelif MODE == 2: print(sum(1 for v, w in rows if w >= 10))\nelif MODE == 3: print(sum(v for v, w in rows if w % 2 == 0))\nelse:\n    sw = sum(w for v, w in rows)\n    print(sum(v * w for v, w in rows) // sw)\n`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
int main(void) {
    int n, mode = ${mode}; if (scanf("%d", &n) != 1) return 0;
    long long *v = (long long *)malloc(sizeof(long long) * n);
    long long *w = (long long *)malloc(sizeof(long long) * n);
    for (int i = 0; i < n; i++) scanf("%lld %lld", &v[i], &w[i]);
    long long ans = 0, sw = 0;
    if (mode == 0) for (int i = 0; i < n; i++) ans += v[i] * w[i];
    else if (mode == 1) { ans = v[0] * w[0]; for (int i = 1; i < n; i++) { long long cur = v[i] * w[i]; if (cur > ans) ans = cur; } }
    else if (mode == 2) { for (int i = 0; i < n; i++) if (w[i] >= 10) ans++; }
    else if (mode == 3) { for (int i = 0; i < n; i++) if (w[i] % 2 == 0) ans += v[i]; }
    else { for (int i = 0; i < n; i++) { ans += v[i] * w[i]; sw += w[i]; } ans /= sw; }
    printf("%lld\n", ans);
    free(v); free(w);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> v(n), w(n);
    for (int i = 0; i < n; i++) cin >> v[i] >> w[i];
    long long ans = 0, sw = 0;
    if (mode == 0) for (int i = 0; i < n; i++) ans += v[i] * w[i];
    else if (mode == 1) { ans = v[0] * w[0]; for (int i = 1; i < n; i++) ans = max(ans, v[i] * w[i]); }
    else if (mode == 2) for (int i = 0; i < n; i++) ans += (w[i] >= 10);
    else if (mode == 3) { for (int i = 0; i < n; i++) if (w[i] % 2 == 0) ans += v[i]; }
    else { for (int i = 0; i < n; i++) { ans += v[i] * w[i]; sw += w[i]; } ans /= sw; }
    cout << ans << '\n';
    return 0;
}`,
  }),
});

export const QUESTIONS = [...pair, ...stats, ...transform, ...search, ...strings, ...records];
