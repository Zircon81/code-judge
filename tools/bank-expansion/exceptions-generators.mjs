/**
 * 题库扩容 2027 · 专题五：异常处理与生成器（30 题）
 *
 * 题目语义语言无关（非法输入输出 ERROR / EMPTY，序列生成器），
 * Python 参考答案示范 try/except 与 yield，C/C++ 用显式检查与循环实现等价行为。
 */
import { spec, ints, lcg } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'exceptions-generators',
  name: '异常处理与生成器',
  icon: '⚡',
  level: '入门 → 进阶',
  description: 'try/except/finally、自定义校验与惰性序列生成：安全运算、边界处理、yield 与流式输出。',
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

/* ① 安全运算 */
const safeCases = () => ['10 2\n', '7 0\n', '0 5\n', '100 3\n', '123456 789\n', '999999999 0\n'];
const safeOps = group({
  prefix: 'PYGEN', kind: '异常处理', basic: '0 ≤ a, b ≤ 100', full: '0 ≤ a, b ≤ 10^9',
  input: '一行两个非负整数 a b。', output: '见题目描述。',
  hint: '先检查除数是否为 0（或指数是否超界），非法输入不要崩溃而是输出约定的错误标记。',
  variants: [
    { key: 'SAFE-DIV', title: '安全除法', difficulty: 20, body: '计算 a ÷ b 的整数商（向下取整）。若 b = 0，不崩溃，输出 ERROR。', output: '一个整数，或 ERROR。', explanation: '10 ÷ 2 输出 5；7 ÷ 0 输出 ERROR。' },
    { key: 'SAFE-MOD', title: '安全取余', difficulty: 20, body: '计算 a mod b。若 b = 0，输出 ERROR。', output: '一个整数，或 ERROR。', explanation: '10 mod 3 = 1；7 mod 0 输出 ERROR。' },
    { key: 'DIVISIBLE', title: '判断整除', difficulty: 22, body: '判断 a 是否能被 b 整除：能输出 YES，不能输出 NO；若 b = 0 输出 ERROR。', output: 'YES、NO 或 ERROR。', explanation: '10 能被 2 整除输出 YES；7 不能被 3 整除输出 NO；除数为 0 输出 ERROR。' },
    { key: 'SAFE-POWER', title: '受限幂运算', difficulty: 28, body: '计算 a^b。若 b > 10，视为指数越界输出 ERROR；否则输出 a^b（输入保证结果在 64 位整数范围内）。', output: '一个整数，或 ERROR。', explanation: '2^5 = 32；2^11 指数超过 10 输出 ERROR。' },
    { key: 'SAFE-PERCENT', title: '安全百分比', difficulty: 24, body: '计算 a 占 b 的百分比整数部分：a × 100 ÷ b（向下取整）。若 b = 0 输出 ERROR。', output: '一个整数，或 ERROR。', explanation: '1 占 4 的百分比为 25；除数为 0 输出 ERROR。' },
  ],
  tests: safeCases,
  code: mode => ({
    py: `MODE = ${mode}\na, b = map(int, input().split())\ntry:\n    if MODE == 0:\n        if b == 0: raise ZeroDivisionError\n        print(a // b)\n    elif MODE == 1:\n        if b == 0: raise ZeroDivisionError\n        print(a % b)\n    elif MODE == 2:\n        if b == 0: raise ZeroDivisionError\n        print('YES' if a % b == 0 else 'NO')\n    elif MODE == 3:\n        if b > 10: raise ValueError\n        print(a ** b)\n    else:\n        if b == 0: raise ZeroDivisionError\n        print(a * 100 // b)\nexcept Exception:\n    print('ERROR')\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    long long a, b; int mode = ${mode};
    if (scanf("%lld %lld", &a, &b) != 2) return 0;
    if (mode == 0) { if (b == 0) printf("ERROR\n"); else printf("%lld\n", a / b); }
    else if (mode == 1) { if (b == 0) printf("ERROR\n"); else printf("%lld\n", a % b); }
    else if (mode == 2) { if (b == 0) printf("ERROR\n"); else printf("%s\n", a % b == 0 ? "YES" : "NO"); }
    else if (mode == 3) {
        if (b > 10) printf("ERROR\n");
        else { long long r = 1; for (long long i = 0; i < b; i++) r *= a; printf("%lld\n", r); }
    } else { if (b == 0) printf("ERROR\n"); else printf("%lld\n", a * 100 / b); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    long long a, b; int mode = ${mode}; if (!(cin >> a >> b)) return 0;
    try {
        if (mode == 0) { if (b == 0) throw runtime_error("zero"); cout << a / b << '\n'; }
        else if (mode == 1) { if (b == 0) throw runtime_error("zero"); cout << a % b << '\n'; }
        else if (mode == 2) { if (b == 0) throw runtime_error("zero"); cout << (a % b == 0 ? "YES" : "NO") << '\n'; }
        else if (mode == 3) { if (b > 10) throw out_of_range("big"); long long r = 1; for (long long i = 0; i < b; i++) r *= a; cout << r << '\n'; }
        else { if (b == 0) throw runtime_error("zero"); cout << a * 100 / b << '\n'; }
    } catch (...) { cout << "ERROR\n"; }
    return 0;
}`,
  }),
});

/* ② 输入校验 */
const checkCases = mode => {
  if (mode === 0) return ['18\n', '-1\n', '0\n', '150\n', '151\n', '65\n'];
  if (mode === 1) return ['60\n', '-5\n', '100\n', '101\n', '0\n', '88\n'];
  if (mode === 2) return ['5 1 10\n', '0 1 10\n', '10 1 10\n', '11 1 10\n', '-2 -5 5\n', '7 8 6\n'];
  if (mode === 3) return ['123\n', '-45\n', '12a\n', '0\n', '999999999999\n', '+\n'];
  return ['5\n', '-5\n', '0\n', '123\n', '-1\n', '1000000\n'];
};
const validate = group({
  prefix: 'PYGEN', kind: '输入校验', basic: '整数范围 -1000..1000', full: '见题目描述',
  input: '见题目描述。', output: '见题目描述。',
  hint: '把解析或校验放进 try，非法时统一返回 ERROR；输出前确保类型与范围合法。',
  variants: [
    { key: 'CHECK-AGE', title: '年龄校验', difficulty: 18, body: '输入一个整数表示年龄。在 0 到 150 之间（含端点）输出 OK，否则输出 ERROR。', input: '一行一个整数。', output: 'OK 或 ERROR。', explanation: '18 输出 OK；-1 与 151 输出 ERROR。' },
    { key: 'CHECK-SCORE', title: '成绩校验', difficulty: 18, body: '输入一个整数成绩。在 0 到 100 之间（含端点）输出 OK，否则输出 ERROR。', input: '一行一个整数。', output: 'OK 或 ERROR。', explanation: '60 输出 OK；101 输出 ERROR。' },
    { key: 'CHECK-RANGE', title: '区间校验', difficulty: 22, body: '输入三个整数 n lo hi。若区间合法（lo ≤ hi）且 n 落在 [lo, hi] 内输出 OK，否则输出 ERROR。', input: '一行三个整数 n lo hi。', output: 'OK 或 ERROR。', explanation: '5 在 [1, 10] 内输出 OK；7 不在 [8, 6] 内（区间非法）输出 ERROR。' },
    { key: 'PARSE-INT', title: '安全解析整数', difficulty: 30, body: '输入一个 token，若它表示一个合法十进制整数（可选一个负号，其余全为数字且非空）则输出该整数的两倍；否则输出 ERROR。', input: '一行一个字符串 token。', output: '一个整数，或 ERROR。', explanation: '123 输出 246；-45 输出 -90；12a 与单独的 + 输出 ERROR。' },
    { key: 'DOUBLE-NONNEG', title: '非负数翻倍', difficulty: 20, body: '输入整数 n。若 n 为负数输出 ERROR，否则输出 2n。', input: '一行一个整数 n。', output: '一个整数，或 ERROR。', explanation: '5 输出 10；-5 输出 ERROR。' },
  ],
  tests: checkCases,
  code: mode => ({
    py: `MODE = ${mode}\ndef fail(): print('ERROR')\nif MODE == 0:\n    n = int(input()); print('OK' if 0 <= n <= 150 else 'ERROR')\nelif MODE == 1:\n    n = int(input()); print('OK' if 0 <= n <= 100 else 'ERROR')\nelif MODE == 2:\n    n, lo, hi = map(int, input().split()); print('OK' if lo <= hi and lo <= n <= hi else 'ERROR')\nelif MODE == 3:\n    s = input().strip()\n    try:\n        if not s or s in ('-',) or (s[0] == '-' and not s[1:].isdigit()) or (s[0] != '-' and not s.isdigit()): raise ValueError\n        print(int(s) * 2)\n    except ValueError:\n        fail()\nelse:\n    n = int(input()); print(2 * n if n >= 0 else 'ERROR')\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
int main(void) {
    int mode = ${mode};
    if (mode == 0) { int n; scanf("%d", &n); printf("%s\n", n >= 0 && n <= 150 ? "OK" : "ERROR"); }
    else if (mode == 1) { int n; scanf("%d", &n); printf("%s\n", n >= 0 && n <= 100 ? "OK" : "ERROR"); }
    else if (mode == 2) { int n, lo, hi; scanf("%d %d %d", &n, &lo, &hi); printf("%s\n", lo <= hi && n >= lo && n <= hi ? "OK" : "ERROR"); }
    else if (mode == 3) {
        char s[128]; if (scanf("%127s", s) != 1) return 0;
        int len = strlen(s), ok = 1, start = 0;
        if (len == 0) ok = 0;
        if (ok && s[0] == '-') { start = 1; if (len == 1) ok = 0; }
        for (int i = start; i < len && ok; i++) if (s[i] < '0' || s[i] > '9') ok = 0;
        if (!ok) { printf("ERROR\n"); return 0; }
        long long v = 0, sign = s[0] == '-' ? -1 : 1;
        for (int i = start; i < len; i++) v = v * 10 + (s[i] - '0');
        printf("%lld\n", sign * v * 2);
    } else { int n; scanf("%d", &n); if (n < 0) printf("ERROR\n"); else printf("%d\n", n * 2); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode == 0) { int n; cin >> n; cout << (n >= 0 && n <= 150 ? "OK" : "ERROR") << '\n'; }
    else if (mode == 1) { int n; cin >> n; cout << (n >= 0 && n <= 100 ? "OK" : "ERROR") << '\n'; }
    else if (mode == 2) { int n, lo, hi; cin >> n >> lo >> hi; cout << (lo <= hi && n >= lo && n <= hi ? "OK" : "ERROR") << '\n'; }
    else if (mode == 3) {
        string s; cin >> s; bool ok = !s.empty(); int start = 0;
        if (ok && s[0] == '-') { start = 1; if (s.size() == 1) ok = false; }
        for (int i = start; i < (int)s.size() && ok; i++) if (!isdigit((unsigned char)s[i])) ok = false;
        if (!ok) { cout << "ERROR\n"; return 0; }
        long long v = 0, sign = s[0] == '-' ? -1 : 1;
        for (int i = start; i < (int)s.size(); i++) v = v * 10 + (s[i] - '0');
        cout << sign * v * 2 << '\n';
    } else { long long n; cin >> n; if (n < 0) cout << "ERROR\n"; else cout << n * 2 << '\n'; }
    return 0;
}`,
  }),
});

/* ③ 下标/查找/空集合等异常场景 */
const accessCases = mode => {
  if (mode === 0) return ['4\n10 20 30 40\n2\n', '3\n1 2 3\n3\n', '1\n5\n0\n', '2\n7 8\n-1\n', `${50}\n${rnd(1300, 50, -20, 20).join(' ')}\n25\n`, `${60}\n${rnd(1400, 60, -20, 20).join(' ')}\n60\n`];
  if (mode === 1) return ['5\n1 2 3 2 4\n2\n', '3\n5 6 7\n8\n', '1\n9\n9\n', '4\n1 2 3 2\n2\n', `${40}\n${rnd(1500, 40, -10, 10).join(' ')}\n3\n`, `${50}\n${rnd(1600, 50, -10, 10).join(' ')}\n99\n`];
  if (mode === 2) return ['0\n', '3\n1 5 2\n', '1\n-7\n', '4\n9 9 9 9\n', `${30}\n${rnd(1700, 30, -50, 50).join(' ')}\n`, `${40}\n${rnd(1800, 40, -50, 50).join(' ')}\n`];
  if (mode === 3) return ['4\n1 2 3 4\n1\n', '1\n7\n0\n', '3\n5 6 7\n5\n', '3\n5 6 7\n-1\n', `${40}\n${rnd(1900, 40, -10, 10).join(' ')}\n20\n`, `${50}\n${rnd(2000, 50, -10, 10).join(' ')}\n49\n`];
  return ['3\n1 2 3\n0 9\n', '3\n1 2 3\n3 9\n', '1\n5\n1 6\n', '2\n7 8\n2 -1\n', `${40}\n${rnd(2100, 40, -10, 10).join(' ')}\n20 5\n`, `${50}\n${rnd(2200, 50, -10, 10).join(' ')}\n50 7\n`];
};
const access = group({
  prefix: 'PYGEN', kind: '异常处理', basic: '1 ≤ n ≤ 10，-100 ≤ 值 ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ 值 ≤ 10^9',
  input: '第一行 n，第二行（n > 0 时）n 个整数，后续按题目描述提供参数。', output: '见题目描述。',
  hint: '先检查下标是否落在 [0, n) 内再访问；空集合取最大值应抛错并捕获，输出约定的失败标记。',
  variants: [
    { key: 'INDEX-ACCESS', title: '安全下标访问', difficulty: 22, body: '输入 n、n 个整数和下标 idx（从 0 开始）。若 0 ≤ idx < n 输出该位置的值，否则输出 ERROR。', input: '第一行 n；第二行 n 个整数；第三行整数 idx。', output: '一个整数，或 ERROR。', explanation: '数组 10 20 30 40 访问下标 2 输出 30；下标 3 越界输出 ERROR。' },
    { key: 'FIND-VALUE', title: '安全查找', difficulty: 22, body: '输入 n、n 个整数与目标值 x。若数组包含 x 输出 FOUND，否则输出 ERROR。', input: '第一行 n；第二行 n 个整数；第三行整数 x。', output: 'FOUND 或 ERROR。', explanation: '数组 1 2 3 2 4 中查找 2 输出 FOUND；查找 8 输出 ERROR。' },
    { key: 'MAX-EMPTY', title: '空集合最大值', difficulty: 26, body: '第一行 n。若 n = 0 输出 ERROR；否则第二行有 n 个整数，输出其中最大值。', input: '第一行 n；n > 0 时第二行 n 个整数（n = 0 时没有第二行）。', output: '一个整数，或 ERROR。', explanation: 'n=0 输出 ERROR；n=3 且数组 1 5 2 输出 5。' },
    { key: 'SAFE-DELETE', title: '安全删除下标', difficulty: 28, body: '输入 n、n 个整数和下标 idx。若 idx 合法（0 ≤ idx < n），删除该位置元素并输出剩余序列（删空输出 EMPTY）；否则输出 ERROR。', input: '第一行 n；第二行 n 个整数；第三行整数 idx。', output: '一行剩余节点值、EMPTY 或 ERROR。', explanation: '1 2 3 4 删除下标 1 后输出 1 3 4；数组中只有一个元素且删除后输出 EMPTY。' },
    { key: 'SAFE-INSERT', title: '安全插入元素', difficulty: 28, body: '输入 n、n 个整数、下标 idx 与整数 x。若 0 ≤ idx ≤ n，把 x 插入到下标 idx 之前并输出新序列；否则输出 ERROR。', input: '第一行 n；第二行 n 个整数；第三行两个整数 idx x。', output: '一行新序列，或 ERROR。', explanation: '1 2 3 在下标 0 前插入 9 输出 9 1 2 3；下标超过 n 输出 ERROR。' },
  ],
  tests: accessCases,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\na = [] if n == 0 else list(map(int, input().split()))\ndef show(v): print(' '.join(map(str, v)) if v else 'EMPTY')\nif MODE == 0:\n    idx = int(input()); print(a[idx] if 0 <= idx < n else 'ERROR')\nelif MODE == 1:\n    x = int(input()); print('FOUND' if x in a else 'ERROR')\nelif MODE == 2:\n    try: print(max(a))\n    except ValueError: print('ERROR')\nelif MODE == 3:\n    idx = int(input())\n    if 0 <= idx < n: a.pop(idx); show(a)\n    else: print('ERROR')\nelse:\n    idx, x = map(int, input().split())\n    if 0 <= idx <= n: a.insert(idx, x); show(a)\n    else: print('ERROR')\n`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
int main(void) {
    int n, mode = ${mode}; if (scanf("%d", &n) != 1) return 0;
    long long *a = (long long *)malloc(sizeof(long long) * (n + 1));
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 0) { int idx; scanf("%d", &idx); if (idx >= 0 && idx < n) printf("%lld\n", a[idx]); else printf("ERROR\n"); }
    else if (mode == 1) { long long x; scanf("%lld", &x); int ok = 0; for (int i = 0; i < n; i++) if (a[i] == x) ok = 1; printf("%s\n", ok ? "FOUND" : "ERROR"); }
    else if (mode == 2) { if (n == 0) printf("ERROR\n"); else { long long mx = a[0]; for (int i = 1; i < n; i++) if (a[i] > mx) mx = a[i]; printf("%lld\n", mx); } }
    else if (mode == 3) {
        int idx; scanf("%d", &idx);
        if (idx < 0 || idx >= n) printf("ERROR\n");
        else if (n == 1) printf("EMPTY\n");
        else { int first = 1; for (int i = 0; i < n; i++) if (i != idx) { if (!first) printf(" "); printf("%lld", a[i]); first = 0; } printf("\n"); }
    } else {
        int idx; long long x; scanf("%d %lld", &idx, &x);
        if (idx < 0 || idx > n) printf("ERROR\n");
        else {
            for (int i = n; i > idx; i--) a[i] = a[i - 1]; a[idx] = x;
            for (int i = 0; i <= n; i++) printf("%lld%c", a[i], i == n ? '\n' : ' ');
        }
    }
    free(a);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
void show(const vector<long long> &v) { if (v.empty()) { cout << "EMPTY\n"; return; } for (size_t i = 0; i < v.size(); i++) cout << v[i] << (i + 1 == v.size() ? '\n' : ' '); }
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0; vector<long long> a(n); for (auto &v : a) cin >> v;
    if (mode == 0) { int idx; cin >> idx; if (idx >= 0 && idx < n) cout << a[idx] << '\n'; else cout << "ERROR\n"; }
    else if (mode == 1) { long long x; cin >> x; cout << (find(a.begin(), a.end(), x) != a.end() ? "FOUND" : "ERROR") << '\n'; }
    else if (mode == 2) { if (a.empty()) cout << "ERROR\n"; else cout << *max_element(a.begin(), a.end()) << '\n'; }
    else if (mode == 3) { int idx; cin >> idx; if (idx < 0 || idx >= n) cout << "ERROR\n"; else { a.erase(a.begin() + idx); show(a); } }
    else { int idx; long long x; cin >> idx >> x; if (idx < 0 || idx > n) cout << "ERROR\n"; else { a.insert(a.begin() + idx, x); show(a); } }
    return 0;
}`,
  }),
});

/* ④ 序列生成器 */
const seqCases = () => ['1\n', '5\n', '2\n', '8\n', '30\n', '20\n'];
const sequences = group({
  prefix: 'PYGEN', kind: '生成器', basic: '1 ≤ n ≤ 10', full: '1 ≤ n ≤ 1000',
  input: '一行一个正整数 n。', output: '一行 n 个整数，空格分隔。',
  hint: '把序列看作按需产生下一项的生成器（Python 用 yield），循环取前 n 项依次输出。',
  variants: [
    { key: 'GEN-FIB', title: '生成前 n 项斐波那契', difficulty: 26, body: '输出斐波那契数列的前 n 项（F₁=0，F₂=1，之后每项为前两项之和）。', output: '一行 n 个整数。', explanation: 'n=5 时输出 0 1 1 2 3。', idea: '维护 a、b 两个状态，每次 yield a 后更新 (a,b)=(b,a+b)。' },
    { key: 'GEN-EVEN', title: '生成前 n 个偶数', difficulty: 18, body: '输出前 n 个正偶数：2, 4, 6, …。', output: '一行 n 个整数。', explanation: 'n=5 时输出 2 4 6 8 10。' },
    { key: 'GEN-SQUARES', title: '生成前 n 个平方数', difficulty: 20, body: '输出 1², 2², …, n²。', output: '一行 n 个整数。', explanation: 'n=5 时输出 1 4 9 16 25。' },
    { key: 'GEN-PRIMES', title: '生成前 n 个质数', difficulty: 34, body: '输出前 n 个质数（2, 3, 5, 7, …）。', output: '一行 n 个整数。', explanation: 'n=5 时输出 2 3 5 7 11。', idea: '用试除法逐个判断候选数，只测试不超过 sqrt(x) 的因数。' },
    { key: 'GEN-POW2', title: '生成前 n 个 2 的幂', difficulty: 22, body: '输出 2⁰, 2¹, …, 2^(n−1)。', output: '一行 n 个整数。', explanation: 'n=5 时输出 1 2 4 8 16。' },
  ],
  tests: seqCases,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\ndef gen():\n    if MODE == 0:\n        a, b = 0, 1\n        for _ in range(n): yield a; a, b = b, a + b\n    elif MODE == 1:\n        for i in range(1, n + 1): yield 2 * i\n    elif MODE == 2:\n        for i in range(1, n + 1): yield i * i\n    elif MODE == 3:\n        x = 2\n        while True:\n            ok = True\n            d = 2\n            while d * d <= x:\n                if x % d == 0: ok = False; break\n                d += 1\n            if ok: yield x\n            x += 1\n    else:\n        v = 1\n        for _ in range(n): yield v; v *= 2\nout = []\nfor i, v in enumerate(gen()):\n    if i >= n: break\n    out.append(str(v))\nprint(' '.join(out))\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int n, mode = ${mode}; if (scanf("%d", &n) != 1) return 0;
    long long a = 0, b = 1, v = 1; int x = 2, found = 0;
    for (int i = 0; i < n; i++) {
        long long out = 0;
        if (mode == 0) { out = a; long long t = a + b; a = b; b = t; }
        else if (mode == 1) out = 2LL * (i + 1);
        else if (mode == 2) out = 1LL * (i + 1) * (i + 1);
        else if (mode == 3) {
            while (!found) {
                int ok = 1; for (int d = 2; d * d <= x; d++) if (x % d == 0) { ok = 0; break; }
                if (ok) { out = x; found = 1; } x++;
            }
            found = 0;
        } else { out = v; v *= 2; }
        printf("%lld%c", out, i + 1 == n ? '\n' : ' ');
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    long long a = 0, b = 1, v = 1; int x = 2;
    for (int i = 0; i < n; i++) {
        long long out = 0;
        if (mode == 0) { out = a; long long t = a + b; a = b; b = t; }
        else if (mode == 1) out = 2LL * (i + 1);
        else if (mode == 2) out = 1LL * (i + 1) * (i + 1);
        else if (mode == 3) {
            while (true) { bool ok = true; for (int d = 2; d * d <= x; d++) if (x % d == 0) { ok = false; break; } if (ok) { out = x; x++; break; } x++; }
        } else { out = v; v *= 2; }
        cout << out << (i + 1 == n ? '\n' : ' ');
    }
    return 0;
}`,
  }),
});

/* ⑤ 流式处理生成器 */
const streamCases = mode => [
  '5\n1 2 3 4 5\n', '4\n-2 -4 0 6\n', '3\n2 2 1\n', '6\n5 3 8 3 8 1\n',
  `${30}\n${rnd(3300 + mode, 30, -10, 10).join(' ')}\n`, `${40}\n${rnd(3400 + mode, 40, -10, 10).join(' ')}\n`,
];
const stream = group({
  prefix: 'PYGEN', kind: '生成器', basic: '1 ≤ n ≤ 10，-100 ≤ a[i] ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i] ≤ 10^9',
  input: '第一行 n，第二行 n 个整数。', output: '见题目描述（无输出元素时输出 EMPTY）。',
  hint: '把输入序列看作数据流，逐个产生/消费元素；遇到终止条件立即停止（takewhile），用集合去重。',
  variants: [
    { key: 'FILTER-EVEN', title: '流式筛选偶数', difficulty: 22, body: '按原顺序输出所有偶数；若没有偶数输出 EMPTY。', output: '一行偶数或 EMPTY。', explanation: '输入 1 2 3 4 5，输出 2 4。' },
    { key: 'RUNNING-SUM', title: '累计和生成器', difficulty: 24, body: '输出每个位置的累计和（第 i 个数是前 i 个输入之和）。', output: '一行 n 个整数。', explanation: '输入 1 2 3 4 5，输出 1 3 6 10 15。' },
    { key: 'TAKE-WHILE', title: '取到第一个负数之前', difficulty: 26, body: '按顺序输出前缀，直到遇到第一个负数为止（不包含该负数）；若第一个数就是负数输出 EMPTY。', output: '一行前缀或 EMPTY。', explanation: '输入 3 5 -2 8，输出 3 5；输入 -2 … 输出 EMPTY。' },
    { key: 'UNIQUE-ORDER', title: '首次出现去重', difficulty: 28, body: '按输入顺序只保留每个值第一次出现的那一个。', output: '一行去重后的序列。', explanation: '输入 5 3 8 3 8 1，输出去重后的 5 3 8 1。' },
    { key: 'RUNNING-MIN', title: '前缀最小值', difficulty: 24, body: '输出每个位置处截至当前位置的最小值。', output: '一行 n 个整数。', explanation: '输入 5 3 8 3 8 1，前缀最小值为 5 3 3 3 3 1。' },
  ],
  tests: streamCases,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input()); a = list(map(int, input().split()))\ndef gen():\n    if MODE == 0:\n        for v in a:\n            if v % 2 == 0: yield v\n    elif MODE == 1:\n        s = 0\n        for v in a: s += v; yield s\n    elif MODE == 2:\n        for v in a:\n            if v < 0: break\n            yield v\n    elif MODE == 3:\n        seen = set()\n        for v in a:\n            if v not in seen: seen.add(v); yield v\n    else:\n        m = None\n        for v in a:\n            m = v if m is None or v < m else m; yield m\nout = [str(v) for v in gen()]\nprint(' '.join(out) if out else 'EMPTY')\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int n, mode = ${mode}; long long a[100005], out[100005]; int k = 0;
    if (scanf("%d", &n) != 1) return 0; for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 0) { for (int i = 0; i < n; i++) if (a[i] % 2 == 0) out[k++] = a[i]; }
    else if (mode == 1) { long long s = 0; for (int i = 0; i < n; i++) { s += a[i]; out[k++] = s; } }
    else if (mode == 2) { for (int i = 0; i < n; i++) { if (a[i] < 0) break; out[k++] = a[i]; } }
    else if (mode == 3) { for (int i = 0; i < n; i++) { int seen = 0; for (int j = 0; j < i; j++) if (a[j] == a[i]) { seen = 1; break; } if (!seen) out[k++] = a[i]; } }
    else { long long m = a[0]; for (int i = 0; i < n; i++) { if (i == 0 || a[i] < m) m = a[i]; out[k++] = m; } }
    if (k == 0) { printf("EMPTY\n"); return 0; }
    for (int i = 0; i < k; i++) printf("%lld%c", out[i], i + 1 == k ? '\n' : ' ');
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0; vector<long long> a(n), out;
    for (auto &v : a) cin >> v;
    if (mode == 0) { for (auto v : a) if (v % 2 == 0) out.push_back(v); }
    else if (mode == 1) { long long s = 0; for (auto v : a) { s += v; out.push_back(s); } }
    else if (mode == 2) { for (auto v : a) { if (v < 0) break; out.push_back(v); } }
    else if (mode == 3) { set<long long> seen; for (auto v : a) if (seen.insert(v).second) out.push_back(v); }
    else { long long m = LLONG_MAX; for (auto v : a) { m = min(m, v); out.push_back(m); } }
    if (out.empty()) { cout << "EMPTY\n"; return 0; }
    for (size_t i = 0; i < out.size(); i++) cout << out[i] << (i + 1 == out.size() ? '\n' : ' ');
    return 0;
}`,
  }),
});

/* ⑥ 生成器组合 */
const comboCases = mode => {
  if (mode === 0 || mode === 1) return ['1\n', '5\n', '2\n', '8\n', '20\n', '30\n'];
  if (mode === 2) return ['3\n1 2 3\n2\n4 5\n', '1\n9\n3\n7 8 9\n', '2\n-1 0\n2\n1 2\n', '0\n\n2\n5 6\n', `${20}\n${rnd(4100, 20, -10, 10).join(' ')}\n15\n${rnd(4200, 15, -10, 10).join(' ')}\n`, `${25}\n${rnd(4300, 25, -10, 10).join(' ')}\n20\n${rnd(4400, 20, -10, 10).join(' ')}\n`];
  if (mode === 3) {
    const mk = (a, b) => `${a.length}\n${a.join(' ')}\n${b.length}\n${b.join(' ')}\n`;
    return [mk([1, 3, 5], [2, 4, 6]), mk([1, 2], [3, 4, 5]), mk([], [7]), mk([8, 9], []), mk(rnd(4500, 25, -20, 20).sort((x, y) => x - y), rnd(4600, 20, -20, 20).sort((x, y) => x - y)), mk(rnd(4700, 30, -30, 30).sort((x, y) => x - y), rnd(4800, 25, -30, 30).sort((x, y) => x - y))];
  }
  return ['5\n1 2 3 4 5\n2\n', '4\n1 2 3 4\n3\n', '1\n7\n1\n', '6\n2 4 6 8 10 12\n4\n', `${30}\n${rnd(4900, 30, -5, 5).join(' ')}\n7\n`, `${40}\n${rnd(5000, 40, -9, 9).join(' ')}\n6\n`];
};
const combo = group({
  prefix: 'PYGEN', kind: '生成器组合', basic: '1 ≤ n ≤ 10，-100 ≤ 值 ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ 值 ≤ 10^9',
  input: '见题目描述。', output: '见题目描述。',
  hint: '把已有序列或生成器用 zip/merge/chunk 组合起来，惰性产生结果后统一输出。',
  variants: [
    { key: 'GEN-COUNTDOWN', title: '倒计时生成器', difficulty: 18, body: '输入正整数 n，输出 n, n−1, …, 1。', input: '一行一个正整数 n。', output: '一行 n 个整数。', explanation: 'n=5 输出 5 4 3 2 1。' },
    { key: 'GEN-ALTERNATING', title: '正负交替序列', difficulty: 18, body: '输入正整数 n，输出长度为 n 的序列 1, −1, 1, −1, …（从 1 开始）。', input: '一行一个正整数 n。', output: '一行 n 个整数。', explanation: 'n=5 输出 1 -1 1 -1 1。' },
    { key: 'GEN-INTERLEAVE', title: '交织生成器', difficulty: 28, body: '输入两个整数序列，交替输出两序列的元素（先第一个序列）；某个序列用完后输出另一个序列剩余部分。', input: '第一行 n 与第二行 n 个整数；第三行 m 与第四行 m 个整数（n 或 m 可以为 0，此时对应行为空行）。', output: '一行交织后的序列（都为空时输出 EMPTY）。', explanation: '1 2 3 与 4 5 交织为 1 4 2 5 3。' },
    { key: 'GEN-MERGE', title: '归并生成器', difficulty: 32, body: '输入两个非递减有序整数序列，合并为一个非递减序列输出。', input: '第一行 n 与第二行 n 个整数；第三行 m 与第四行 m 个整数（n 或 m 可以为 0）。', output: '一行合并后的序列（都为空时输出 EMPTY）。', explanation: '1 3 5 与 2 4 6 合并为 1 2 3 4 5 6。' },
    { key: 'GEN-CHUNK-SUMS', title: '分块求和生成器', difficulty: 30, body: '输入 n 个整数与正整数 k，把序列每 k 个元素分为一块（最后一块可不足 k 个），输出每块元素之和，空格分隔。', input: '第一行 n；第二行 n 个整数；第三行正整数 k。', output: '一行各块之和。', explanation: '1 2 3 4 5 按 k=2 分块求和得到 3 7 5。' },
  ],
  tests: comboCases,
  code: mode => ({
    py: `MODE = ${mode}
def gen():
    if MODE == 0:
        n = int(input())
        for i in range(n, 0, -1): yield i
    elif MODE == 1:
        n = int(input())
        for i in range(n): yield 1 if i % 2 == 0 else -1
    elif MODE == 2 or MODE == 3:
        n = int(input()); a = list(map(int, input().split()))
        m = int(input()); b = list(map(int, input().split()))
        i = j = 0
        while i < n or j < m:
            if MODE == 2:
                if i < n: yield a[i]; i += 1
                if j < m: yield b[j]; j += 1
            elif j >= m or (i < n and a[i] <= b[j]): yield a[i]; i += 1
            else: yield b[j]; j += 1
    else:
        n = int(input()); a = list(map(int, input().split()))
        k = int(input()); s = 0; c = 0
        for v in a:
            s += v; c += 1
            if c == k: yield s; s = 0; c = 0
        if c: yield s
out = [str(v) for v in gen()]
print(' '.join(out) if out else 'EMPTY')
`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int mode = ${mode};
    if (mode == 0 || mode == 1) {
        int n; scanf("%d", &n);
        for (int i = 0; i < n; i++) { long long v = mode == 0 ? n - i : (i % 2 == 0 ? 1 : -1); printf("%lld%c", v, i + 1 == n ? '\n' : ' '); }
        return 0;
    }
    int n, m; long long a[100005], b[100005];
    scanf("%d", &n); for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 4) {
        int k; scanf("%d", &k); long long s = 0; int c = 0, first = 1;
        for (int i = 0; i < n; i++) { s += a[i]; c++; if (c == k) { if (!first) printf(" "); printf("%lld", s); first = 0; s = 0; c = 0; } }
        if (c) { if (!first) printf(" "); printf("%lld", s); }
        printf("\n"); return 0;
    }
    scanf("%d", &m); for (int i = 0; i < m; i++) scanf("%lld", &b[i]);
    if (mode == 2) {
        int i = 0, j = 0, first = 1;
        while (i < n || j < m) {
            if (i < n) { if (!first) printf(" "); printf("%lld", a[i++]); first = 0; }
            if (j < m) { if (!first) printf(" "); printf("%lld", b[j++]); first = 0; }
        }
        if (first) printf("EMPTY"); printf("\n");
    } else {
        int i = 0, j = 0, first = 1;
        while (i < n || j < m) {
            long long v;
            if (j >= m || (i < n && a[i] <= b[j])) v = a[i++]; else v = b[j++];
            if (!first) printf(" "); printf("%lld", v); first = 0;
        }
        if (first) printf("EMPTY"); printf("\n");
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode == 0 || mode == 1) {
        int n; cin >> n; for (int i = 0; i < n; i++) { long long v = mode == 0 ? n - i : (i % 2 == 0 ? 1 : -1); cout << v << (i + 1 == n ? '\n' : ' '); } return 0;
    }
    int n, m; cin >> n; vector<long long> a(n), b, out;
    for (auto &v : a) cin >> v;
    if (mode == 4) { int k; cin >> k; for (int i = 0; i < n; i += k) { long long s = 0; for (int j = i; j < min(n, i + k); j++) s += a[j]; out.push_back(s); } }
    else {
        cin >> m; b.resize(m); for (auto &v : b) cin >> v;
        if (mode == 2) { for (int i = 0; i < max(n, m); i++) { if (i < n) out.push_back(a[i]); if (i < m) out.push_back(b[i]); } }
        else { merge(a.begin(), a.end(), b.begin(), b.end(), back_inserter(out)); }
    }
    if (out.empty()) { cout << "EMPTY\n"; return 0; }
    for (size_t i = 0; i < out.size(); i++) cout << out[i] << (i + 1 == out.size() ? '\n' : ' ');
    return 0;
}`,
  }),
});

export const QUESTIONS = [...safeOps, ...validate, ...access, ...sequences, ...stream, ...combo];
