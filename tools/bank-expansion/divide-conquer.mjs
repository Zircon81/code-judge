/**
 * 题库扩容 2027 · 专题四：分治与归并（30 题）
 */
import { spec, ints, lcg } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'divide-conquer',
  name: '分治与归并',
  icon: '✂️',
  level: '进阶',
  description: '归并排序、逆序对、快速选择、二分查找与二分答案、最近点对与分治计数。',
};

const rnd = (seed, n, lo, hi) => ints(seed, n, lo, hi);

function group({ prefix, tests, input, output, hint, basic, full, kind, variants, code, complexity = 'O(n log n)' }) {
  return variants.map((v, mode) => spec({
    code: `${prefix}-${v.key}`, title: v.title, difficulty: v.difficulty ?? 30, score: v.score ?? 10,
    kind, body: v.body, explanation: v.explanation, input: v.input || input, output: v.output || output,
    hint: v.hint || hint, basic: v.basic || basic, full: v.full || full, tests: tests(mode),
    ...code(mode), idea: v.idea || hint, complexity: v.complexity || complexity,
  }));
}

/* ① 排序与次序统计 */
const orderTests = mode => {
  const rows = [];
  const pickK = n => 1 + (mode * 3) % n;
  const add = (arr, k) => {
    const base = `${arr.length}\n${arr.join(' ')}\n`;
    rows.push(mode === 2 || mode === 3 ? `${base}${k}\n` : base);
  };
  add([5, 1, 4, 2, 3], 2);
  add([3, -1, 3, 0, -5], 3);
  add([7], 1);
  add([2, 2, 5, 1, 4, 2], 4);
  for (const n of [70, 85]) {
    const arr = rnd(1100 + mode * 17 + n, n, -50, 50);
    add(arr, pickK(n));
  }
  return rows;
};
const order = group({
  prefix: 'DC', kind: '归并与分治', basic: '1 ≤ n ≤ 10，-100 ≤ a[i] ≤ 100', full: '1 ≤ n ≤ 100000，-10^9 ≤ a[i] ≤ 10^9',
  input: '第一行 n，第二行 n 个整数；部分题目第三行还有整数 k。', output: '见题目描述。',
  hint: '分治：把数组从中间拆成两半，递归求解后合并；合并时双指针保持有序。',
  variants: [
    { key: 'MERGE-SORT', title: '归并排序', difficulty: 28, body: '用归并排序把数组按非递减顺序排列，输出排序后的数组。', output: '一行 n 个整数。', explanation: '输入 5 1 4 2 3，输出 1 2 3 4 5。' },
    { key: 'INVERSION-COUNT', title: '逆序对计数', difficulty: 38, score: 15, body: '统计满足 i < j 且 a[i] > a[j] 的数对个数。', output: '一个整数（可能较大）。', explanation: '输入 3 1 2，逆序对有 (3,1)、(3,2)，共 2 对。', idea: '归并时当右半元素先被取出，它比左半剩余元素都小，产生 mid-i+1 个逆序对。' },
    { key: 'KTH-SMALLEST', title: '第 k 小元素', difficulty: 34, score: 15, body: '第三行给出 k（1 ≤ k ≤ n），输出数组中第 k 小的元素（从 1 开始）。', output: '一个整数。', explanation: '输入 5 1 4 2 3 与 k=2，第 2 小元素为 2。', idea: '除以 2 后利用该元素在正确位置上的数量关系，递归到包含第 k 小的那一半。' },
    { key: 'KTH-LARGEST', title: '第 k 大元素', difficulty: 34, score: 15, body: '第三行给出 k（1 ≤ k ≤ n），输出数组中第 k 大的元素（从 1 开始）。', output: '一个整数。', explanation: '输入 5 1 4 2 3 与 k=2，第 2 大元素为 4。' },
    { key: 'LOWER-MEDIAN', title: '下中位数', difficulty: 30, body: '输出数组排序后下标 ⌊(n−1)/2⌋ 处的元素（从 0 开始，即下中位数）。', output: '一个整数。', explanation: '输入 4 1 3 2，排序后为 1 2 3 4，下中位数为 2。' },
  ],
  tests: orderTests,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\na = list(map(int, input().split()))\ndef merge_sort(arr):\n    if len(arr) <= 1: return arr, 0\n    mid = len(arr) // 2\n    l, cl = merge_sort(arr[:mid]); r, cr = merge_sort(arr[mid:])\n    out = []; i = j = 0; inv = cl + cr\n    while i < len(l) and j < len(r):\n        if l[i] <= r[j]: out.append(l[i]); i += 1\n        else: out.append(r[j]); j += 1; inv += len(l) - i\n    out += l[i:] + r[j:]\n    return out, inv\nif MODE == 0:\n    print(' '.join(map(str, merge_sort(a)[0])))\nelif MODE == 1:\n    print(merge_sort(a)[1])\nelif MODE == 2:\n    k = int(input()); print(sorted(a)[k - 1])\nelif MODE == 3:\n    k = int(input()); print(sorted(a, reverse=True)[k - 1])\nelse:\n    print(sorted(a)[(n - 1) // 2])\n`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
static long long invCnt;
void msort(long long *a, long long *tmp, int l, int r) {
    if (r - l <= 1) return;
    int m = (l + r) / 2; msort(a, tmp, l, m); msort(a, tmp, m, r);
    int i = l, j = m, k = l;
    while (i < m && j < r) {
        if (a[i] <= a[j]) tmp[k++] = a[i++];
        else { tmp[k++] = a[j++]; invCnt += m - i; }
    }
    while (i < m) tmp[k++] = a[i++];
    while (j < r) tmp[k++] = a[j++];
    for (int t = l; t < r; t++) a[t] = tmp[t];
}
void msort_only(long long *a, long long *tmp, int l, int r) {
    if (r - l <= 1) return;
    int m = (l + r) / 2; msort_only(a, tmp, l, m); msort_only(a, tmp, m, r);
    int i = l, j = m, k = l;
    while (i < m && j < r) tmp[k++] = a[i] <= a[j] ? a[i++] : a[j++];
    while (i < m) tmp[k++] = a[i++];
    while (j < r) tmp[k++] = a[j++];
    for (int t = l; t < r; t++) a[t] = tmp[t];
}
int cmpLL(const void *x, const void *y) { long long a = *(const long long *)x, b = *(const long long *)y; return a < b ? -1 : (a > b ? 1 : 0); }
int main(void) {
    int n, mode = ${mode}; if (scanf("%d", &n) != 1) return 0;
    long long *a = (long long *)malloc(sizeof(long long) * n), *tmp = (long long *)malloc(sizeof(long long) * n);
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 0) { msort_only(a, tmp, 0, n); for (int i = 0; i < n; i++) printf("%lld%c", a[i], i + 1 == n ? '\n' : ' '); }
    else if (mode == 1) { invCnt = 0; msort(a, tmp, 0, n); printf("%lld\n", invCnt); }
    else {
        int k = 1; if (mode == 2 || mode == 3) scanf("%d", &k);
        qsort(a, n, sizeof(long long), cmpLL);
        long long ans = mode == 2 ? a[k - 1] : (mode == 3 ? a[n - k] : a[(n - 1) / 2]);
        printf("%lld\n", ans);
    }
    free(a); free(tmp);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
long long invCnt;
void msort(vector<long long> &a, int l, int r) {
    if (r - l <= 1) return; int m = (l + r) / 2; msort(a, l, m); msort(a, m, r);
    vector<long long> tmp; int i = l, j = m;
    while (i < m && j < r) { if (a[i] <= a[j]) tmp.push_back(a[i++]); else { tmp.push_back(a[j++]); invCnt += m - i; } }
    while (i < m) tmp.push_back(a[i++]); while (j < r) tmp.push_back(a[j++]);
    for (int k = l; k < r; k++) a[k] = tmp[k - l];
}
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> a(n); for (auto &v : a) cin >> v;
    if (mode == 0) { msort(a, 0, n); for (int i = 0; i < n; i++) cout << a[i] << (i + 1 == n ? '\n' : ' '); }
    else if (mode == 1) { invCnt = 0; msort(a, 0, n); cout << invCnt << '\n'; }
    else {
        int k = 1; if (mode == 2 || mode == 3) cin >> k;
        sort(a.begin(), a.end());
        if (mode == 2) cout << a[k - 1] << '\n';
        else if (mode == 3) cout << a[n - k] << '\n';
        else cout << a[(n - 1) / 2] << '\n';
    }
    return 0;
}`,
  }),
});

/* ② 二分查找家族 */
const bsearchTests = mode => {
  const r = lcg(200 + mode * 7);
  const out = [];
  const mk = (n, kind) => {
    let arr = Array.from({ length: n }, () => Math.floor(r() * 11) - 5);
    arr.sort((x, y) => x - y);
    if (kind === 0) arr = [...new Set(arr)];
    if (kind === 2) arr = arr.map(v => (v >= 0 ? 1 : 0)).sort((x, y) => x - y);
    return arr;
  };
  if (mode === 4) {
    for (const [n, k] of [[6, 1], [5, 0], [1, 1], [1, 0], [30, 1], [40, 1]]) {
      const arr = mk(n, 2);
      // 保证既有 0 又有 1 的样本更具区分度
      if (k === 1 && n >= 5) { arr[0] = 0; arr[arr.length - 1] = 1; arr.sort((a, b) => a - b); }
      out.push(`${n}\n${arr.join(' ')}\n`);
    }
    return out;
  }
  for (const n of [6, 5, 1, 8, 40, 55]) {
    const arr = mk(n, mode === 0 ? 0 : 1);
    const x = arr[Math.floor(r() * arr.length)] + (mode === 3 ? 0 : (r() < 0.5 ? 0 : 3));
    out.push(`${arr.length}\n${arr.join(' ')}\n${x}\n`);
  }
  return out;
};
const bsearch = group({
  prefix: 'DC', kind: '二分查找', basic: '1 ≤ n ≤ 10，数组有序，-100 ≤ a[i], x ≤ 100', full: '1 ≤ n ≤ 200000，数组有序，-10^9 ≤ a[i], x ≤ 10^9',
  input: '第一行 n，第二行 n 个非递减整数，第三行整数 x（最后一题无 x）。', output: '见题目描述。',
  hint: '维护 [lo, hi) 半开区间，每轮取中点比较并缩小一半；注意边界与相等情况。',
  variants: [
    { key: 'BINARY-SEARCH', title: '二分查找首次出现', difficulty: 24, body: '在非递减数组中查找 x，输出它第一次出现的下标（从 0 开始）；不存在输出 -1。', output: '一个整数。', explanation: '输入 1 2 2 4 与 x=2，首次出现下标为 1。', complexity: 'O(log n)' },
    { key: 'LOWER-BOUND', title: '第一个不小于 x 的位置', difficulty: 28, body: '输出最小的下标 i 使得 a[i] ≥ x；若不存在输出 n。', output: '一个整数（0–n）。', explanation: '数组 2 4 4 7 中 x=4，第一个 ≥4 的下标为 1。', complexity: 'O(log n)' },
    { key: 'UPPER-BOUND', title: '第一个大于 x 的位置', difficulty: 28, body: '输出最小的下标 i 使得 a[i] > x；若不存在输出 n。', output: '一个整数（0–n）。', explanation: '数组 2 4 4 7 中 x=4，第一个 >4 的下标为 3。', complexity: 'O(log n)' },
    { key: 'COUNT-EQUAL', title: '统计 x 的出现次数', difficulty: 30, body: '利用二分查找统计 x 在有序数组中出现的次数（可为 0）。', output: '一个整数。', explanation: '数组 2 4 4 7 中 x=4 出现 2 次。', idea: '分别求第一个 ≥x 和第一个 >x 的位置，两者相减。', complexity: 'O(log n)' },
    { key: 'FIRST-ONE', title: '第一个 1 的下标', difficulty: 32, body: '给定仅含 0 和 1 的非递减数组（前面若干个 0，后面若干个 1；可能全 0 或全 1），输出第一个 1 的下标；若没有 1 输出 n。', output: '一个整数。', explanation: '数组 0 0 1 1 中第一个 1 的下标为 2；全 0 时输出 n。', complexity: 'O(log n)' },
  ],
  tests: bsearchTests,
  code: mode => ({
    py: `import bisect\nMODE = ${mode}\nn = int(input()); a = list(map(int, input().split()))\nif MODE == 4:\n    i = bisect.bisect_left(a, 1); print(i)\nelse:\n    x = int(input())\n    if MODE == 0:\n        i = bisect.bisect_left(a, x); print(i if i < n and a[i] == x else -1)\n    elif MODE == 1: print(bisect.bisect_left(a, x))\n    elif MODE == 2: print(bisect.bisect_right(a, x))\n    else: print(bisect.bisect_right(a, x) - bisect.bisect_left(a, x))\n`,
    c: String.raw`#include <stdio.h>
int lower_bound(long long *a, int n, long long x) { int l = 0, r = n; while (l < r) { int m = l + (r - l) / 2; if (a[m] < x) l = m + 1; else r = m; } return l; }
int upper_bound(long long *a, int n, long long x) { int l = 0, r = n; while (l < r) { int m = l + (r - l) / 2; if (a[m] <= x) l = m + 1; else r = m; } return l; }
int main(void) {
    int n, mode = ${mode}; long long a[200005], x = 0;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 4) { int p = lower_bound(a, n, 1); printf("%d\n", p); return 0; }
    scanf("%lld", &x);
    int lo = lower_bound(a, n, x), hi = upper_bound(a, n, x);
    if (mode == 0) printf("%d\n", (lo < n && a[lo] == x) ? lo : -1);
    else if (mode == 1) printf("%d\n", lo);
    else if (mode == 2) printf("%d\n", hi);
    else printf("%d\n", hi - lo);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> a(n); for (auto &v : a) cin >> v;
    if (mode == 4) { cout << (lower_bound(a.begin(), a.end(), 1) - a.begin()) << '\n'; return 0; }
    long long x; cin >> x;
    int lo = lower_bound(a.begin(), a.end(), x) - a.begin();
    int hi = upper_bound(a.begin(), a.end(), x) - a.begin();
    if (mode == 0) cout << (lo < n && a[lo] == x ? lo : -1) << '\n';
    else if (mode == 1) cout << lo << '\n';
    else if (mode == 2) cout << hi << '\n';
    else cout << hi - lo << '\n';
    return 0;
}`,
  }),
});

/* ③ 递归与数学 */
const mathCases = mode => {
  if (mode === 0) return ['2 10 1000\n', '3 0 7\n', '5 3 13\n', '123456 789 1000000007\n', '2 1000000000 998244353\n', '7 123456789 97\n'];
  if (mode === 1) return ['0\n', '1\n', '15\n', '16\n', '1000000000000\n', '999999999999999\n'];
  if (mode === 2) return ['12 18\n', '100 75\n', '17 13\n', '0 5\n', '123456 789012\n', '999999937 999999929\n'];
  if (mode === 3) return ['0\n', '9\n', '12345\n', '999999999999999999\n', '1000000000000000000\n', '987654321987654321\n'];
  return ['0\n', '1\n', '10\n', '50\n', '1000000\n', '1000000000000000\n'];
};
const mathDc = group({
  prefix: 'DC', kind: '分治与递归', basic: '输入在 64 位整数范围内', full: '见题目描述', 
  input: '见题目描述。', output: '一个整数。',
  hint: '把问题规模减半：a^b 拆成 a^(b/2)，整数平方根二分，斐波那契用快速倍增递推。',
  variants: [
    { key: 'FAST-POWER', title: '快速幂取模', difficulty: 34, body: '输入 a b m（a ≥ 0，b ≥ 0，1 ≤ m ≤ 10^9），输出 a^b mod m。', input: '一行三个整数 a b m。', output: '一个整数。', explanation: '2^10 mod 1000 = 24。', complexity: 'O(log b)' },
    { key: 'SQRT-FLOOR', title: '整数平方根', difficulty: 30, body: '输入非负整数 n（n ≤ 10^15），输出 ⌊√n⌋。', input: '一行一个整数 n。', output: '一个整数。', explanation: '输入 15，输出 3；输入 16，输出 4。', complexity: 'O(log n)' },
    { key: 'GCD', title: '最大公约数', difficulty: 20, body: '输入两个非负整数 a、b，输出它们的最大公约数（gcd(0, b) = b）。', input: '一行两个整数 a b。', output: '一个整数。', explanation: 'gcd(12, 18) = 6。', complexity: 'O(log min(a,b))' },
    { key: 'DIGIT-SUM', title: '递归求数位和', difficulty: 24, body: '输入非负整数 n（n ≤ 10^18），递归求各位数字之和。', input: '一行一个整数 n。', output: '一个整数。', explanation: '输入 12345，各位数字和为 15。', complexity: 'O(log n)' },
    { key: 'FIB-MOD', title: '快速倍增求斐波那契', difficulty: 42, score: 15, body: '输入 n（0 ≤ n ≤ 10^15），输出第 n 项斐波那契数 mod 1,000,000,007（F₀=0，F₁=1）。', input: '一行一个整数 n。', output: '一个整数。', explanation: 'F₁₀ = 55，输出 55。', idea: '用 (F(n), F(n+1)) 的快速倍增递推：F(2k)=F(k)(2F(k+1)−F(k))，F(2k+1)=F(k)²+F(k+1)²。', complexity: 'O(log n)' },
  ],
  tests: mathCases,
  code: mode => ({
    py: `import sys, math\nsys.setrecursionlimit(10000)\nMODE = ${mode}\ndef powmod(a, b, m):\n    r = 1 % m\n    while b:\n        if b & 1: r = r * a % m\n        a = a * a % m; b >>= 1\n    return r\ndef fib(n):\n    if n == 0: return (0, 1)\n    a, b = fib(n >> 1)\n    c = a * ((2 * b - a) % 1000000007) % 1000000007\n    d = (a * a + b * b) % 1000000007\n    return (d, (c + d) % 1000000007) if n & 1 else (c, d)\nif MODE == 0:\n    a, b, m = map(int, input().split()); print(powmod(a, b, m))\nelif MODE == 1: print(math.isqrt(int(input())))\nelif MODE == 2:\n    a, b = map(int, input().split()); print(math.gcd(a, b))\nelif MODE == 3:\n    s = input().strip(); print(sum(ord(c) - 48 for c in s))\nelse: print(fib(int(input()))[0])\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
long long powmod(long long a, long long b, long long m) { long long r = 1 % m; a %= m; while (b > 0) { if (b & 1) r = r * a % m; a = a * a % m; b >>= 1; } return r; }
long long gcdll(long long a, long long b) { while (b) { long long t = a % b; a = b; b = t; } return a; }
long long isqrtll(long long n) { long long l = 0, r = 1; while (r <= n / r) r *= 2; while (l < r) { long long m = (l + r + 1) / 2; if (m <= n / m) l = m; else r = m - 1; } return l; }
int main(void) {
    int mode = ${mode};
    if (mode == 0) { long long a, b, m; scanf("%lld %lld %lld", &a, &b, &m); printf("%lld\n", powmod(a, b, m)); }
    else if (mode == 1) { long long n; scanf("%lld", &n); printf("%lld\n", isqrtll(n)); }
    else if (mode == 2) { long long a, b; scanf("%lld %lld", &a, &b); printf("%lld\n", gcdll(a, b)); }
    else if (mode == 3) { char s[32]; scanf("%s", s); long long sum = 0; for (int i = 0; s[i]; i++) sum += s[i] - '0'; printf("%lld\n", sum); }
    else {
        long long n; scanf("%lld", &n); long long a = 0, b = 1; const long long MOD = 1000000007LL;
        for (int bit = 62; bit >= 0; bit--) {
            long long c = a * ((2 * b % MOD - a + MOD) % MOD) % MOD;
            long long d = (a * a % MOD + b * b % MOD) % MOD;
            if ((n >> bit) & 1) { a = d; b = (c + d) % MOD; } else { a = c; b = d; }
        }
        printf("%lld\n", a);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
using ll = long long;
ll powmod(ll a, ll b, ll m) { ll r = 1 % m; a %= m; while (b) { if (b & 1) r = r * a % m; a = a * a % m; b >>= 1; } return r; }
pair<ll, ll> fib(ll n) {
    if (n == 0) return {0, 1}; auto [a, b] = fib(n >> 1);
    const ll MOD = 1000000007LL; ll c = a * ((2 * b % MOD - a + MOD) % MOD) % MOD; ll d = (a * a % MOD + b * b % MOD) % MOD;
    return (n & 1) ? make_pair(d, (c + d) % MOD) : make_pair(c, d);
}
int main() {
    int mode = ${mode};
    if (mode == 0) { ll a, b, m; cin >> a >> b >> m; cout << powmod(a, b, m) << '\n'; }
    else if (mode == 1) { ll n; cin >> n; ll r = (ll)sqrtl((long double)n); while ((r + 1) <= n / (r + 1)) r++; while (r > 0 && r > n / r) r--; cout << r << '\n'; }
    else if (mode == 2) { ll a, b; cin >> a >> b; cout << std::gcd(a, b) << '\n'; }
    else if (mode == 3) { string s; cin >> s; ll sum = 0; for (char ch : s) sum += ch - '0'; cout << sum << '\n'; }
    else { ll n; cin >> n; cout << fib(n).first << '\n'; }
    return 0;
}`,
  }),
});

/* ④ 分治与二分应用 */
const arrayDcTests = mode => {
  if (mode === 3) {
    const mk = (arr, k) => {
      const rot = [...arr.slice(k), ...arr.slice(0, k)];
      return `${rot.length}\n${rot.join(' ')}\n${arr[Math.min(arr.length - 1, (k + 1) % arr.length)] + (k % 2 ? 1 : 0)}\n`;
    };
    return [mk([1, 3, 5, 7, 9], 2), mk([2, 4, 6, 8], 1), mk([10], 0), mk([1, 2, 3, 4, 5, 6], 4), mk(rnd(4100, 40, -100, 100).sort((a, b) => a - b), 13), mk(rnd(4200, 50, -100, 100).sort((a, b) => a - b), 21)];
  }
  if (mode === 4) {
    const mk = (n, m, target) => {
      const mat = Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => i * 3 + j * 2));
      return `${n} ${m} ${target}\n${mat.map(row => row.join(' ')).join('\n')}\n`;
    };
    return [mk(3, 4, 8), mk(2, 2, 0), mk(3, 3, 100), mk(1, 1, 5), mk(20, 20, 48), mk(25, 30, 9999)];
  }
  const rows = [];
  const add = (arr, extra = '') => rows.push(`${arr.length}\n${arr.join(' ')}\n${extra}`);
  const e1 = mode === 2 ? '10\n' : (mode === 3 ? '4\n' : '');
  const e2 = mode === 2 ? '-1\n' : (mode === 3 ? '-2\n' : '');
  add([-2, 1, -3, 4, -1, 2, 1, -5, 4], e1);
  add([1, -2, 3, 10, -4, 7, 2, -5], e2);
  if (mode === 2) { add([5], '10\n'); add([-3, -1, -2], '-1\n'); }
  else if (mode === 3) { add([5], '5\n'); add([-3, -1, -2], '-1\n'); }
  else { add([5]); add([-3, -1, -2]); }
  if (mode === 0) { add(rnd(4300, 60, -20, 20)); add(rnd(4400, 80, -30, 30)); }
  else if (mode === 1) { add(rnd(4500, 60, -50, 50)); add(rnd(4600, 80, -80, 80)); }
  else if (mode === 2) { add(rnd(4700, 60, -20, 20), '10\n'); add(rnd(4800, 80, -30, 30), '-25\n'); }
  else { add(rnd(4700, 60, -20, 20), '10\n'); add(rnd(4800, 80, -30, 30), '-25\n'); }
  return rows;
};
const arrayDc = group({
  prefix: 'DC', kind: '分治与二分', basic: '规模较小，值在 -100..100', full: 'n ≤ 200000，值在 -10^9..10^9',
  input: '第一行 n，后续按题目描述提供数组及参数。', output: '见题目描述。',
  hint: '把区间从中点分成两半，分别求解并合并跨越中点的答案；二分答案要保证单调性。',
  variants: [
    { key: 'MAX-SUBARRAY', title: '最大子段和', difficulty: 36, score: 15, body: '给定 n 个整数（至少一个），求非空连续子数组的最大元素和。', input: '第一行 n，第二行 n 个整数。', output: '一个整数。', explanation: '序列 -2 1 -3 4 -1 2 1 -5 4 的最大子段和为 6（子数组 4 -1 2 1）。', idea: '分治：最大子段要么全在左半、要么全在右半、要么跨过中点；跨中点时向左向右分别累加取最大。', complexity: 'O(n log n)' },
    { key: 'MIN-ADJ-DIFF', title: '最小相邻差', difficulty: 32, body: '将数组排序后，输出相邻元素之差的最小值（若 n = 1 输出 0）。', input: '第一行 n，第二行 n 个整数。', output: '一个非负整数。', explanation: '输入 5 1 9 3，排序为 1 3 5 9，最小相邻差为 2。', idea: '归并排序后在合并过程中顺带比较相邻元素差，或排序后线性扫描。' },
    { key: 'COUNT-PAIRS-LEQ', title: '数对和不超过 T', difficulty: 40, score: 15, body: '给定 n 个整数与阈值 T，统计满足 i < j 且 a[i] + a[j] ≤ T 的下标对数。', input: '第一行 n，第二行 n 个整数，第三行整数 T。', output: '一个整数。', explanation: '输入 1 2 3 4 与 T=5，满足条件的数对有 (1,2)、(1,3)、(1,4)、(2,3)，共 4 对。', idea: '排序后双指针：若 a[l]+a[r] ≤ T，则固定 l 时 r-l 个数都满足，累加并右移 l；否则左移 r。', complexity: 'O(n log n)' },
    { key: 'ROTATED-SEARCH', title: '旋转有序数组查找', difficulty: 38, score: 15, body: '数组由严格递增数组循环右移若干位得到（元素互不相同）。输入 x，输出 x 的下标；不存在输出 -1。', input: '第一行 n，第二行旋转后的 n 个整数，第三行整数 x。', output: '一个整数。', explanation: '旋转数组 5 7 9 1 3 中查找 7，返回下标 1；查找 4 返回 -1。', idea: '二分时总有一半有序，判断 x 是否落在有序半边内，决定收缩哪一侧。', complexity: 'O(log n)' },
    { key: 'SEARCH-MATRIX', title: '二维矩阵搜索', difficulty: 34, body: '给定 n×m 矩阵，每行从左到右递增、每列从上到下递增，再给一个目标值 target。判断 target 是否存在，是输出 YES，否则 NO。', input: '第一行 n m target，接下来 n 行每行 m 个整数。', output: 'YES 或 NO。', explanation: '从右上角出发，小于目标向下走，大于目标向左走，可在 O(n+m) 内判定。', idea: '也可以逐行二分查找，复杂度 O(n log m)。', complexity: 'O(n + m)' },
  ],
  tests: arrayDcTests,
  code: mode => ({
    py: `MODE = ${mode}
if MODE == 4:
    n, m, target = map(int, input().split())
    found = False
    for _ in range(n):
        if target in list(map(int, input().split())): found = True
    print('YES' if found else 'NO')
else:
    n = int(input()); a = list(map(int, input().split()))
    if MODE == 0:
        best = cur = a[0]
        for v in a[1:]:
            cur = max(v, cur + v); best = max(best, cur)
        print(best)
    elif MODE == 1:
        a.sort(); print(0 if n < 2 else min(a[i + 1] - a[i] for i in range(n - 1)))
    elif MODE == 2:
        T = int(input()); a.sort(); l, r, ans = 0, n - 1, 0
        while l < r:
            if a[l] + a[r] <= T: ans += r - l; l += 1
            else: r -= 1
        print(ans)
    else:
        x = int(input())
        print(a.index(x) if x in a else -1)
`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
int cmpLL(const void *a, const void *b) { long long x = *(const long long *)a, y = *(const long long *)b; return x < y ? -1 : (x > y ? 1 : 0); }
int main(void) {
    int mode = ${mode};
    if (mode == 4) {
        int n, m; long long target; if (scanf("%d %d %lld", &n, &m, &target) != 3) return 0;
        int found = 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) { long long v; scanf("%lld", &v); if (v == target) found = 1; }
        printf("%s\n", found ? "YES" : "NO");
        return 0;
    }
    int n; long long a[100005]; if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 0) {
        long long best = a[0], cur = a[0];
        for (int i = 1; i < n; i++) { cur = cur + a[i] > a[i] ? cur + a[i] : a[i]; if (cur > best) best = cur; }
        printf("%lld\n", best);
    } else if (mode == 1) {
        qsort(a, n, sizeof(long long), cmpLL);
        long long best = n < 2 ? 0 : a[1] - a[0];
        for (int i = 2; i < n; i++) { long long d = a[i] - a[i - 1]; if (d < best) best = d; }
        printf("%lld\n", best);
    } else if (mode == 2) {
        long long T; scanf("%lld", &T); qsort(a, n, sizeof(long long), cmpLL);
        int l = 0, r = n - 1; long long ans = 0;
        while (l < r) { if (a[l] + a[r] <= T) { ans += r - l; l++; } else r--; }
        printf("%lld\n", ans);
    } else {
        long long x; scanf("%lld", &x); int ans = -1; for (int i = 0; i < n; i++) if (a[i] == x) { ans = i; break; }
        printf("%d\n", ans);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode == 4) {
        int n, m; long long target; if (!(cin >> n >> m >> target)) return 0;
        bool found = false;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) { long long v; cin >> v; if (v == target) found = true; }
        cout << (found ? "YES" : "NO") << '\n';
        return 0;
    }
    int n; if (!(cin >> n)) return 0; vector<long long> a(n); for (auto &v : a) cin >> v;
    if (mode == 0) {
        long long best = a[0], cur = a[0];
        for (int i = 1; i < n; i++) { cur = max(a[i], cur + a[i]); best = max(best, cur); }
        cout << best << '\n';
    } else if (mode == 1) {
        sort(a.begin(), a.end()); long long best = n < 2 ? 0 : a[1] - a[0];
        for (int i = 2; i < n; i++) best = min(best, a[i] - a[i - 1]);
        cout << best << '\n';
    } else if (mode == 2) {
        long long T; cin >> T; sort(a.begin(), a.end());
        int l = 0, r = n - 1; long long ans = 0;
        while (l < r) { if (a[l] + a[r] <= T) { ans += r - l; l++; } else r--; }
        cout << ans << '\n';
    } else {
        long long x; cin >> x; auto it = find(a.begin(), a.end(), x);
        cout << (it == a.end() ? -1 : int(it - a.begin())) << '\n';
    }
    return 0;
}`,
  }),
});

/* ⑤ 两个有序数组 */
const twoSortedTests = mode => {
  const rows = [];
  const mk = (a, b, k) => `${a.length}\n${a.join(' ')}\n${b.length}\n${b.join(' ')}\n${mode === 1 ? k + '\n' : ''}`;
  const samples = [
    [[1, 2, 3], [4, 5, 6], 3], [[1, 3, 5], [2, 4], 2], [[5], [1, 2, 3, 4], 3], [[-3, -1, 7], [-2, 0, 8], 2], [[1, 2, 2, 4], [2, 2, 5], 4],
  ];
  samples.forEach(([a, b, k]) => rows.push(mk(a, b, k)));
  const a = rnd(5100 + mode, 35, -20, 20).sort((x, y) => x - y), b = rnd(5200 + mode, 30, -20, 20).sort((x, y) => x - y);
  rows.push(mk(a, b, 20)); rows.push(mk(b, a, 25));
  return rows;
};
const twoSorted = group({
  prefix: 'DC', kind: '归并与二分', basic: '1 ≤ n, m ≤ 8，-100 ≤ 值 ≤ 100', full: '1 ≤ n, m ≤ 100000，-10^9 ≤ 值 ≤ 10^9',
  input: '第一行 n 与第二行 n 个整数；第三行 m 与第四行 m 个整数；部分题目第五行还有 k。', output: '见题目描述。',
  hint: '两个有序数组用双指针从前往后归并；找第 k 小可每次排除 k/2 个元素（二分划分）。',
  variants: [
    { key: 'MEDIAN-TWO', title: '两个有序数组的下中位数', difficulty: 40, score: 15, body: '求两个非递减数组合并后的下中位数：第 ⌊(n+m+1)/2⌋ 小的元素（1 开始）。', output: '一个整数。', explanation: '1 2 3 与 4 5 6 合并为 1..6，第 3 小为 3。', idea: '二分划分两个数组，使左半部分元素个数为 (n+m+1)/2 且左半最大值不超过右半最小值。', complexity: 'O(log min(n,m))' },
    { key: 'KTH-TWO', title: '两个有序数组的第 k 小', difficulty: 42, score: 15, body: '第五行给出 k（1 ≤ k ≤ n+m），输出两个有序数组合并后的第 k 小元素。', output: '一个整数。', explanation: '1 3 5 与 2 4 合并为 1 2 3 4 5，第 3 小为 3。', complexity: 'O(log k)' },
    { key: 'COMMON-COUNT', title: '交集元素个数', difficulty: 30, body: '统计同时出现在两个有序数组中的不同元素个数（重复值只算一次）。', output: '一个整数。', explanation: '1 2 2 4 与 2 2 5 的共同不同元素只有 2，输出 1。' },
    { key: 'SUM-ONLY-A', title: '只在 A 中出现的元素和', difficulty: 34, body: '求所有出现在第一个数组但不出现在第二个数组中的不同元素之和（重复值只加一次）。', output: '一个整数。', explanation: 'A=1 3 5、B=2 4 时，只在 A 中的元素为 1、3、5，和为 9。' },
    { key: 'MIN-DIFF-TWO', title: '两数组最小绝对差', difficulty: 34, body: '从两个数组各取一个元素，求它们差的绝对值的最小值。', output: '一个非负整数。', explanation: 'A=1 5 9、B=3 8，最小差为 |5−3|=2 或 |9−8|=1，最小为 1。' },
  ],
  tests: twoSortedTests,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input()); a = list(map(int, input().split()))\nm = int(input()); b = list(map(int, input().split()))\nif MODE == 4:\n    i = j = 0; best = 10**30\n    while i < n and j < m:\n        best = min(best, abs(a[i] - b[j]))\n        if a[i] < b[j]: i += 1\n        else: j += 1\n    print(best)\nelse:\n    if MODE in (2, 3):\n        sa, sb = set(a), set(b)\n        if MODE == 2: print(len(sa & sb))\n        else: print(sum(sa - sb))\n    else:\n        c = sorted(a + b)\n        if MODE == 0: print(c[(n + m - 1) // 2])\n        else: k = int(input()); print(c[k - 1])\n`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
int main(void) {
    int n, m, mode = ${mode}; long long a[100005], b[100005];
    if (scanf("%d", &n) != 1) return 0; for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    scanf("%d", &m); for (int i = 0; i < m; i++) scanf("%lld", &b[i]);
    if (mode == 4) {
        int i = 0, j = 0; long long best = -1;
        while (i < n && j < m) { long long d = a[i] > b[j] ? a[i] - b[j] : b[j] - a[i]; if (best < 0 || d < best) best = d; if (a[i] < b[j]) i++; else j++; }
        printf("%lld\n", best);
    } else if (mode == 2 || mode == 3) {
        int i = 0, j = 0; long long ans = 0;
        while (i < n && j < m) {
            if (a[i] == b[j]) { if (i == 0 || a[i] != a[i - 1]) { if (mode == 2) ans++; } i++; j++; }
            else if (a[i] < b[j]) { if (mode == 3) { int inB = 0; for (int t = 0; t < m; t++) if (b[t] == a[i]) { inB = 1; break; } if (!inB && (i == 0 || a[i] != a[i - 1])) ans += a[i]; } i++; }
            else j++;
        }
        if (mode == 3) { for (; i < n; i++) if (i == 0 || a[i] != a[i - 1]) ans += a[i]; }
        if (mode == 2) printf("%lld\n", ans);
        else {
            long long sum = 0;
            for (int t = 0; t < n; t++) {
                if (t > 0 && a[t] == a[t - 1]) continue;
                int lo = 0, hi = m; while (lo < hi) { int mid = (lo + hi) / 2; if (b[mid] < a[t]) lo = mid + 1; else hi = mid; }
                if (lo >= m || b[lo] != a[t]) sum += a[t];
            }
            printf("%lld\n", sum);
        }
    } else {
        int k = 0; if (mode == 1) scanf("%d", &k);
        static long long merged[200010]; int i = 0, j = 0, t = 0;
        while (i < n && j < m) merged[t++] = a[i] <= b[j] ? a[i++] : b[j++];
        while (i < n) merged[t++] = a[i++]; while (j < m) merged[t++] = b[j++];
        int total = n + m;
        long long ans = mode == 0 ? merged[(total - 1) / 2] : merged[k - 1];
        printf("%lld\n", ans);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, m, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<long long> a(n), b; for (auto &v : a) cin >> v; cin >> m; b.resize(m); for (auto &v : b) cin >> v;
    if (mode == 4) { long long best = LLONG_MAX; int i = 0, j = 0; while (i < n && j < m) { best = min(best, llabs(a[i] - b[j])); if (a[i] < b[j]) i++; else j++; } cout << best << '\n'; }
    else if (mode == 2 || mode == 3) {
        set<long long> sa(a.begin(), a.end()), sb(b.begin(), b.end());
        if (mode == 2) { int cnt = 0; for (auto v : sa) cnt += sb.count(v); cout << cnt << '\n'; }
        else { long long sum = 0; for (auto v : sa) if (!sb.count(v)) sum += v; cout << sum << '\n'; }
    } else {
        int k = 0; if (mode == 1) cin >> k;
        vector<long long> c; merge(a.begin(), a.end(), b.begin(), b.end(), back_inserter(c));
        cout << (mode == 0 ? c[(n + m - 1) / 2] : c[k - 1]) << '\n';
    }
    return 0;
}`,
  }),
});

/* ⑥ 综合分治 */
const miscTests = mode => {
  if (mode === 1) return ['3\nbanana apple cherry\n', '4\ndelta beta gamma alpha\n', '1\nsolo\n', '5\nz y x w v\n', `${20}\n${rnd(6100, 20, 0, 0).map((_, i) => 'w' + String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + ((i * 7) % 26))).join(' ')}\n`, `${25}\n${Array.from({ length: 25 }, (_, i) => 'k' + String.fromCharCode(122 - (i % 26)) + String.fromCharCode(97 + ((i * 3) % 26))).join(' ')}\n`];
  if (mode === 3) {
    const pts = [[[0, 0], [3, 4], [1, 1], [5, 5]], [[1, 1], [1, 5], [1, 3]], [[-10, 0], [10, 0], [0, 1]], [[0, 0], [2, 2]], [[2, 3], [5, 7], [9, 1], [-3, -4], [6, 6]], [[0, 0], [100, 100], [1, 100], [50, 2]]];
    return pts.map(p => `${p.length}\n${p.map(([x, y]) => `${x} ${y}`).join('\n')}\n`);
  }
  const rows = [];
  const add = (arr, extra = '') => rows.push(`${arr.length}\n${arr.join(' ')}\n${extra}`);
  if (mode === 0) {
    add([1, 2, 1, 1, 2], ''); add([1, 2, 3], ''); add([5, 5, 5, 5, 1], ''); add([2, 2, 1, 2, 3], '');
    const arr = rnd(6200, 61, 0, 2).map(v => (v === 0 ? 7 : v));
    add(arr); add(rnd(6300, 75, 0, 3));
  } else if (mode === 2) {
    add([1, 5, 8, 12], ''); add([10, 1], ''); add([3], ''); add([-5, 5, 10, 100], '');
    add(rnd(6400, 60, -50, 50)); add(rnd(6500, 80, -100, 100));
  } else {
    add([5, 1, 4, 2, 3], '3\n'); add([-1, -5, -2], '2\n'); add([7], '1\n'); add([2, 9, 4, 7, 1], '4\n');
    add(rnd(6600, 60, -20, 20), '5\n'); add(rnd(6700, 80, -30, 30), '10\n');
  }
  return rows;
};
const misc = group({
  prefix: 'DC', kind: '分治综合', basic: '规模较小', full: 'n ≤ 100000（最近点对 n ≤ 100）',
  input: '见题目描述。', output: '见题目描述。',
  hint: '多数元素用分治或抵消法；最大间隔排序后扫描；最近点对可排序后分治或小规模枚举。',
  variants: [
    { key: 'MAJORITY-ELEMENT', title: '多数元素', difficulty: 32, body: '给定 n 个整数，若存在出现次数严格大于 n/2 的元素输出它，否则输出 -1。', input: '第一行 n，第二行 n 个整数。', output: '一个整数。', explanation: '1 2 1 1 2 中 1 出现 3 次，输出 1；1 2 3 无多数元素输出 -1。', idea: '排序后中间位置一定是多数元素候选，再统计验证；或分治合并候选。' },
    { key: 'SORT-WORDS', title: '字符串归并排序', difficulty: 30, body: '输入 n 个小写单词，按字典序升序输出，每行一个。', input: '第一行 n，第二行 n 个单词（空格分隔）。', output: 'n 行单词。', explanation: '按字典序比较字符串并排序输出。' },
    { key: 'MAX-GAP', title: '排序后的最大相邻差', difficulty: 34, body: '将数组排序后，输出相邻两个元素之差的最大值；若 n = 1 输出 0。', input: '第一行 n，第二行 n 个整数。', output: '一个非负整数。', explanation: '数组 1 5 8 12 排序后相邻差为 4、3、4，最大为 4。' },
    { key: 'CLOSEST-PAIR', title: '平面最近点对', difficulty: 42, score: 15, body: '输入 n 个整点（n ≥ 2，n ≤ 100），输出最近两点间欧氏距离的平方（保证结果在 64 位整数范围内）。', input: '第一行 n，接下来 n 行每行两个整数 x y。', output: '一个整数：最小距离平方。', explanation: '点 (0,0) 与 (1,1) 的距离平方为 2，是四个点中最近的一对。', idea: '按 x 排序，分治左右两半并在跨中点带内按 y 合并检查；小规模可直接枚举。', complexity: 'O(n log² n)' },
    { key: 'TOP-K-SUM', title: '最大 k 个数之和', difficulty: 30, body: '输入 n 个整数与 k（1 ≤ k ≤ n），输出最大的 k 个元素之和。', input: '第一行 n，第二行 n 个整数，第三行 k。', output: '一个整数。', explanation: '数组 5 1 4 2 3 中最大的 3 个数为 5、4、3，和为 12。', idea: '排序或快速选择后求和。' },
  ],
  tests: miscTests,
  code: mode => ({
    py: `MODE = ${mode}\nif MODE == 0:\n    n = int(input()); a = list(map(int, input().split())); c = {}\n    for v in a: c[v] = c.get(v, 0) + 1\n    ans = next((v for v, k in c.items() if k > n // 2), -1); print(ans)\nelif MODE == 1:\n    n = int(input()); w = input().split(); print('\\n'.join(sorted(w)))\nelif MODE == 2:\n    n = int(input()); a = sorted(map(int, input().split())); print(0 if n < 2 else max(a[i + 1] - a[i] for i in range(n - 1)))\nelif MODE == 3:\n    n = int(input()); pts = [tuple(map(int, input().split())) for _ in range(n)]\n    best = None\n    for i in range(n):\n        for j in range(i + 1, n):\n            d = (pts[i][0] - pts[j][0]) ** 2 + (pts[i][1] - pts[j][1]) ** 2\n            if best is None or d < best: best = d\n    print(best)\nelse:\n    n = int(input()); a = list(map(int, input().split())); k = int(input()); print(sum(sorted(a, reverse=True)[:k]))\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>
struct Word { char s[64]; };
int cmpW(const void *a, const void *b) { return strcmp(((const struct Word *)a)->s, ((const struct Word *)b)->s); }
int cmpLL(const void *a, const void *b) { long long x = *(const long long *)a, y = *(const long long *)b; return x < y ? -1 : (x > y ? 1 : 0); }
int main(void) {
    int mode = ${mode};
    if (mode == 1) {
        int n; scanf("%d", &n); struct Word *w = (struct Word *)malloc(sizeof(struct Word) * n);
        for (int i = 0; i < n; i++) scanf("%s", w[i].s);
        qsort(w, n, sizeof(struct Word), cmpW); for (int i = 0; i < n; i++) printf("%s\n", w[i].s); free(w); return 0;
    }
    if (mode == 3) {
        int n; scanf("%d", &n); long long x[105], y[105]; for (int i = 0; i < n; i++) scanf("%lld %lld", &x[i], &y[i]);
        long long best = -1; for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) { long long dx = x[i] - x[j], dy = y[i] - y[j], d = dx * dx + dy * dy; if (best < 0 || d < best) best = d; }
        printf("%lld\n", best); return 0;
    }
    int n; scanf("%d", &n); long long *a = (long long *)malloc(sizeof(long long) * n);
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 0) {
        qsort(a, n, sizeof(long long), cmpLL); int run = 1, best = 1; for (int i = 1; i < n; i++) { if (a[i] == a[i - 1]) run++; else run = 1; if (run > best) best = run; }
        printf("%lld\n", best > n / 2 ? a[n / 2] : -1);
    } else if (mode == 2) {
        qsort(a, n, sizeof(long long), cmpLL); long long best = 0; for (int i = 1; i < n; i++) { long long d = a[i] - a[i - 1]; if (d > best) best = d; }
        printf("%lld\n", best);
    } else {
        int k; scanf("%d", &k); qsort(a, n, sizeof(long long), cmpLL); long long sum = 0; for (int i = n - k; i < n; i++) sum += a[i]; printf("%lld\n", sum);
    }
    free(a);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode == 0) {
        int n; cin >> n; map<long long, int> cnt; for (int i = 0, v; i < n; i++) { cin >> v; cnt[v]++; }
        long long ans = -1; for (auto &[v, c] : cnt) if (c > n / 2) ans = v; cout << ans << '\n';
    } else if (mode == 1) {
        int n; cin >> n; vector<string> w(n); for (auto &s : w) cin >> s; sort(w.begin(), w.end()); for (auto &s : w) cout << s << '\n';
    } else if (mode == 2) {
        int n; cin >> n; vector<long long> a(n); for (auto &v : a) cin >> v; sort(a.begin(), a.end());
        long long best = 0; for (int i = 1; i < n; i++) best = max(best, a[i] - a[i - 1]); cout << best << '\n';
    } else if (mode == 3) {
        int n; cin >> n; vector<pair<long long, long long>> p(n); for (auto &[x, y] : p) cin >> x >> y;
        long long best = LLONG_MAX;
        for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) { long long dx = p[i].first - p[j].first, dy = p[i].second - p[j].second; best = min(best, dx * dx + dy * dy); }
        cout << best << '\n';
    } else {
        int n, k; cin >> n; vector<long long> a(n); for (auto &v : a) cin >> v; cin >> k;
        sort(a.rbegin(), a.rend()); long long sum = 0; for (int i = 0; i < k; i++) sum += a[i]; cout << sum << '\n';
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...order, ...bsearch, ...mathDc, ...arrayDc, ...twoSorted, ...misc];
