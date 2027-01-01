/**
 * 题库扩容 · 专题二：前缀和与差分（30 题）
 *
 * 字段约定同 stl.mjs：期望输出由 python 标程实跑生成，
 * 三语言标程必须全部通过全部测试点。
 */

export const TOPIC = {
  key: 'prefix',
  name: '前缀和与差分',
  icon: '📊',
  level: '入门 → 进阶',
  description: '用前缀和把区间求和变成端点相减，用差分把区间修改变成单点修改。',
};

/* 生成的中等规模矩阵数据（替代手写的超大输入） */
const matrixInput = (() => {
  const rows = 20;
  const cols = 30;
  let text = rows + ' ' + cols + ' 2\n';
  for (let i = 0; i < rows; i++) {
    const row = [];
    for (let j = 0; j < cols; j++) row.push(String(((i * 31 + j * 17) % 11) - 5));
    text += row.join(' ') + '\n';
  }
  text += '1 1 20 30\n5 5 8 22\n';
  return text;
})();


/* 生成的清零统计大规模数据（值全为 1，验证 BIT + 并查集的均摊性能） */
const resetScaleInput1 = (() => {
  const n = 100000;
  let s = n + ' 4\n' + '1 '.repeat(n) + '\n';
  s += '1 1 ' + n + '\n2 1 ' + n + '\n1 50000 50000\n2 1 ' + n + '\n';
  return s;
})();
const resetScaleInput2 = (() => {
  const n = 200000;
  let s = n + ' 5\n' + '1 '.repeat(n) + '\n';
  s += '2 1 1\n1 100000 100000\n2 1 ' + n + '\n1 1 ' + n + '\n2 1 ' + n + '\n';
  return s;
})();

export const QUESTIONS = [
  {
    code: 'PREFIX-RANGE-SUM', title: '区间和查询', difficulty: 16, score: 15,
    description: '**题型**：一维前缀和\n\n给定 n 个非负整数，回答 q 次询问：区间 [l, r]（1 起，含端点）的元素和。\n\n**样例说明**：序列 1 2 3 4 5，区间 [2,4] 的和为 9。',
    inputFormat: '第一行两个整数 n q。第二行 n 个整数。接下来 q 行，每行两个整数 l r。',
    outputFormat: '共 q 行，每行一个区间和。',
    hint: '先算前缀和 P[i] = a[1] + … + a[i]，区间 [l, r] 的和就是 P[r] − P[l−1]。',
    starter: 'n, q = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '预处理前缀和数组，每次询问用两次减法得到区间和。',
    complexity: 'O(n + q)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ q ≤ 100，0 ≤ a ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ q ≤ 200000，0 ≤ a ≤ 10^9',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '5 2\n1 2 3 4 5\n2 4\n1 5\n' },
      { input: '1 1\n7\n1 1\n' },
      { input: '3 2\n0 0 0\n1 3\n2 2\n' },
      { input: '4 1\n1000000000 1000000000 1000000000 1000000000\n2 3\n' },
      { input: '6 2\n5 0 5 0 5 0\n1 1\n3 6\n' },
      { input: '5 3\n9 8 7 6 5\n1 1\n5 5\n2 4\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    pre = [0] * (n + 1)
    for i in range(1, n + 1):
        pre[i] = pre[i - 1] + int(data[1 + i])
    out = []
    idx = 2 + n
    for _ in range(q):
        l = int(data[idx]); r = int(data[idx + 1])
        idx += 2
        out.append(str(pre[r] - pre[l - 1]))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static long long pre[200005];

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        pre[i] = pre[i - 1] + v;
    }
    while (q--) {
        int l, r;
        scanf("%d %d", &l, &r);
        printf("%lld\\n", pre[r] - pre[l - 1]);
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, q;
    cin >> n >> q;
    vector<long long> pre(n + 1, 0);
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        pre[i] = pre[i - 1] + v;
    }
    while (q--) {
        int l, r;
        cin >> l >> r;
        cout << pre[r] - pre[l - 1] << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-CUM-ADD', title: '累计人数', difficulty: 20, score: 15,
    description: '**题型**：前缀输出\n\n活动连续 n 天，第 i 天新增 p_i 人。按天输出累计人数：第 i 行为前 i 天的总人数。\n\n**样例说明**：新增 3 1 2，累计为 3 4 6。',
    inputFormat: '第一行一个整数 n。第二行 n 个非负整数 p。',
    outputFormat: '共 n 行，第 i 行为前 i 天累计人数。',
    hint: '一边读一边累加，边加边输出。',
    starter: 'n = int(input())\np = list(map(int, input().split()))\n',
    idea: '顺序累加前缀和并逐项输出。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，0 ≤ p ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，0 ≤ p ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n3 1 2\n' },
      { input: '1\n0\n' },
      { input: '4\n1000000000 1000000000 1000000000 1000000000\n' },
      { input: '5\n1 0 1 0 1\n' },
      { input: '2\n999999999 1\n' },
      { input: '6\n2 2 2 2 2 2\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    out = []
    total = 0
    for i in range(1, n + 1):
        total += int(data[i])
        out.append(str(total))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    long long total = 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        total += v;
        printf("%lld\\n", total);
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    long long total = 0;
    for (int i = 0; i < n; i++) {
        long long v;
        cin >> v;
        total += v;
        cout << total << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-FIRST-BELOW', title: '首次跌破', difficulty: 24, score: 15,
    description: '**题型**：前缀扫描\n\n账户初始余额为 0，接下来 n 天每天变动 d_i（可为负）。输出最早出现「累计余额小于 0」的那一天（1 起）；如果全程都不小于 0，输出 -1。\n\n**样例说明**：变动 5 -7 3 时，第 2 天累计为 -2，首次跌破。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数 d。',
    outputFormat: '一行，首次累计余额小于 0 的天数，或 -1。',
    hint: '顺序累加，第一次发现和为负就记录下标并停止。',
    starter: 'n = int(input())\nd = list(map(int, input().split()))\n',
    idea: '顺序累加前缀和，遇到第一个负值立即输出下标。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，|d| ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，|d| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n5 -7 3\n' },
      { input: '3\n5 -5 3\n' },
      { input: '1\n-1\n' },
      { input: '4\n1 1 1 1\n' },
      { input: '5\n0 0 -1 2 2\n' },
      { input: '6\n1000000000 -2000000000 1000000000 0 0 1\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    total = 0
    ans = -1
    for i in range(1, n + 1):
        total += int(data[i])
        if total < 0:
            ans = i
            break
    print(ans)

main()`,
    c: `#include <stdio.h>

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    long long total = 0;
    int ans = -1;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        if (ans < 0) {
            total += v;
            if (total < 0) ans = i;
        }
    }
    printf("%d\\n", ans);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    long long total = 0;
    int ans = -1;
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        if (ans < 0) {
            total += v;
            if (total < 0) ans = i;
        }
    }
    cout << ans << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-EQUAL-SPLIT', title: '平分点', difficulty: 28, score: 15,
    description: '**题型**：前缀判断\n\n给定 n 个非负整数，统计有多少个「分割点」i（1 ≤ i ≤ n−1）：前 i 个数的和恰好等于其余数的和。\n\n**样例说明**：1 2 3 3 3 中，前 3 个（6）与后 2 个（6）相等，也满足其它位置吗——逐一检查后只有 1 个分割点？实际上前 3 个和为 6、后 2 个和为 6，共 1 个。',
    inputFormat: '第一行一个整数 n。第二行 n 个非负整数。',
    outputFormat: '一行，分割点的个数。',
    hint: '先求总和 total，再扫前缀 P[i]，满足 2 * P[i] == total 的 i 就是分割点。',
    starter: 'n = int(input())\na = list(map(int, input().split()))\n',
    idea: '求总和后扫描前缀，统计 2 × 前缀和等于总和的位置数。',
    complexity: 'O(n)',
    basic: '保证 2 ≤ n ≤ 100，0 ≤ a ≤ 1000',
    full: '保证 2 ≤ n ≤ 200000，0 ≤ a ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5\n1 2 3 3 3\n' },
      { input: '2\n1 1\n' },
      { input: '2\n1 2\n' },
      { input: '4\n0 0 0 0\n' },
      { input: '6\n1 1 1 1 1 5\n' },
      { input: '7\n1000000000 1000000000 1000000000 1000000000 1000000000 1000000000 1000000000\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    a = [int(x) for x in data[1:1 + n]]
    total = sum(a)
    pre = 0
    count = 0
    for i in range(n - 1):
        pre += a[i]
        if 2 * pre == total:
            count += 1
    print(count)

main()`,
    c: `#include <stdio.h>

static long long a[200005];

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    long long total = 0;
    for (int i = 0; i < n; i++) {
        scanf("%lld", &a[i]);
        total += a[i];
    }
    long long pre = 0;
    long long count = 0;
    for (int i = 0; i < n - 1; i++) {
        pre += a[i];
        if (2 * pre == total) count++;
    }
    printf("%lld\\n", count);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<long long> a(n);
    long long total = 0;
    for (auto &v : a) { cin >> v; total += v; }
    long long pre = 0, count = 0;
    for (int i = 0; i < n - 1; i++) {
        pre += a[i];
        if (2 * pre == total) count++;
    }
    cout << count << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-ADJ-DELTA', title: '相邻差分', difficulty: 32, score: 15,
    description: '**题型**：差分序列\n\n给定 n 个整数，输出它的差分序列：d[i] = a[i+1] − a[i]，共 n−1 个数。\n\n**样例说明**：1 5 2 的差分序列为 4 -3。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数。',
    outputFormat: '一行 n−1 个整数，空格分隔；n = 1 时输出 EMPTY。',
    hint: '相邻两项相减即可，注意 n = 1 时没有输出。',
    starter: 'n = int(input())\na = list(map(int, input().split()))\n',
    idea: '顺序输出相邻两项之差。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，|a| ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，|a| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n1 5 2\n' },
      { input: '1\n9\n' },
      { input: '2\n-3 -3\n' },
      { input: '5\n1 2 4 7 11\n' },
      { input: '4\n0 0 0 0\n' },
      { input: '6\n-1000000000 1000000000 -1000000000 1000000000 0 5\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    a = [int(x) for x in data[1:1 + n]]
    if n == 1:
        print('EMPTY')
        return
    print(' '.join(str(a[i + 1] - a[i]) for i in range(n - 1)))

main()`,
    c: `#include <stdio.h>

static long long a[200005];

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (n == 1) {
        printf("EMPTY\\n");
        return 0;
    }
    for (int i = 1; i < n; i++) printf("%lld%c", a[i] - a[i - 1], i + 1 == n ? '\\n' : ' ');
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<long long> a(n);
    for (auto &v : a) cin >> v;
    if (n == 1) {
        cout << "EMPTY\\n";
        return 0;
    }
    for (int i = 1; i < n; i++) cout << a[i] - a[i - 1] << " \\n"[i + 1 == n];
    return 0;
}`,
  },
  {
    code: 'PREFIX-RANGE-ADD', title: '批量加温', difficulty: 36, score: 20,
    description: '**题型**：差分应用\n\n温室里有 n 个温度传感器（初始均为 0）。进行 m 次操作，每次把区间 [l, r]（1 起，含端点）的读数加 v。输出全部操作结束后的 n 个读数。\n\n**样例说明**：n=5，操作 [2,4]+3、[3,5]-1 后读数为 0 3 2 2 -1。',
    inputFormat: '第一行两个整数 n m。接下来 m 行，每行三个整数 l r v。',
    outputFormat: '一行 n 个整数，空格分隔。',
    hint: '差分数组：对 [l, r] 加 v 等价于 d[l] += v、d[r+1] −= v；最后做一遍前缀和。',
    starter: 'n, m = map(int, input().split())\nd = [0] * (n + 2)\n',
    idea: '差分标记区间加，最后前缀和还原序列。',
    complexity: 'O(n + m)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ m ≤ 100，|v| ≤ 100',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ m ≤ 200000，|v| ≤ 10000',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '5 2\n2 4 3\n3 5 -1\n' },
      { input: '1 1\n1 1 7\n' },
      { input: '3 2\n1 1 5\n3 3 5\n' },
      { input: '4 3\n1 4 1\n2 3 1\n2 2 -1\n' },
      { input: '6 4\n1 6 10000\n2 5 10000\n3 4 10000\n4 4 -30000\n' },
      { input: '5 5\n1 5 1\n1 5 1\n1 5 1\n1 5 1\n1 5 1\n' },
      { input: '8 3\n1 8 100000000\n8 8 100000000\n4 4 -100000000\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, m = int(data[0]), int(data[1])
    d = [0] * (n + 2)
    idx = 2
    for _ in range(m):
        l = int(data[idx]); r = int(data[idx + 1]); v = int(data[idx + 2])
        idx += 3
        d[l] += v
        d[r + 1] -= v
    out = []
    cur = 0
    for i in range(1, n + 1):
        cur += d[i]
        out.append(str(cur))
    print(' '.join(out))

main()`,
    c: `#include <stdio.h>

static long long d[200005];

int main(void) {
    int n, m;
    if (scanf("%d %d", &n, &m) != 2) return 0;
    while (m--) {
        int l, r;
        long long v;
        scanf("%d %d %lld", &l, &r, &v);
        d[l] += v;
        d[r + 1] -= v;
    }
    long long cur = 0;
    for (int i = 1; i <= n; i++) {
        cur += d[i];
        printf("%lld%c", cur, i == n ? '\\n' : ' ');
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, m;
    cin >> n >> m;
    vector<long long> d(n + 2, 0);
    while (m--) {
        int l, r;
        long long v;
        cin >> l >> r >> v;
        d[l] += v;
        d[r + 1] -= v;
    }
    long long cur = 0;
    for (int i = 1; i <= n; i++) {
        cur += d[i];
        cout << cur << " \\n"[i == n];
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-SUM-K', title: '和为 k 的段数', difficulty: 38, score: 20,
    description: '**题型**：前缀和计数\n\n给定 n 个非负整数和一个正整数 k，统计和恰好等于 k 的非空连续段的个数。\n\n**样例说明**：序列 1 2 1 1 3，k = 3 时，段 [1,2]、[3,5]、[4,5] 的和都是 3，共 3 个。',
    inputFormat: '第一行两个整数 n k。第二行 n 个非负整数。',
    outputFormat: '一行，和恰好为 k 的连续段个数。',
    hint: '元素非负所以前缀和非递减：排序前缀后，每个值 v 与 v+k 的出现次数相乘（值相同段可重复计数），或者用两个指针统计。',
    starter: 'n, k = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '元素非负、前缀和非递减，按值统计前缀出现次数，相邻差为 k 的两组计数相乘求和。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，0 ≤ a ≤ 1000，1 ≤ k ≤ 100000',
    full: '保证 1 ≤ n ≤ 200000，0 ≤ a ≤ 10^9，1 ≤ k ≤ 10^14',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5 3\n1 2 1 1 3\n' },
      { input: '3 1\n1 1 1\n' },
      { input: '1 5\n5\n' },
      { input: '4 7\n1 2 3 4\n' },
      { input: '5 3\n0 3 0 3 0\n' },
      { input: '6 1000000000000\n1000000000 1000000000 1000000000 1000000000 1000000000 1000000000\n' },
    ],
    python: `import sys
from collections import Counter

def main():
    data = sys.stdin.buffer.read().split()
    n, k = int(data[0]), int(data[1])
    pre = [0]
    for i in range(1, n + 1):
        pre.append(pre[-1] + int(data[1 + i]))
    cnt = Counter(pre)
    ans = 0
    for v in sorted(cnt):
        if v + k in cnt:
            ans += cnt[v] * cnt[v + k]
    print(ans)

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static long long pre[200005];

static int cmp(const void *a, const void *b) {
    long long x = *(const long long *)a, y = *(const long long *)b;
    return x < y ? -1 : x > y;
}

static long long countValue(long long *arr, int n, long long v) {
    int lo = 0, hi = n;
    while (lo < hi) {
        int mid = (lo + hi) >> 1;
        if (arr[mid] < v) lo = mid + 1;
        else hi = mid;
    }
    int start = lo;
    hi = n;
    while (lo < hi) {
        int mid = (lo + hi) >> 1;
        if (arr[mid] <= v) lo = mid + 1;
        else hi = mid;
    }
    return lo - start;
}

int main(void) {
    int n;
    long long k;
    if (scanf("%d %lld", &n, &k) != 2) return 0;
    pre[0] = 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        pre[i] = pre[i - 1] + v;
    }
    int m = n + 1;
    qsort(pre, m, sizeof(long long), cmp);
    long long ans = 0;
    int i = 0;
    while (i < m) {
        int j = i;
        while (j < m && pre[j] == pre[i]) j++;
        long long c = j - i;
        if (k > 0) ans += c * countValue(pre, m, pre[i] + k);
        i = j;
    }
    printf("%lld\\n", ans);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    long long k;
    cin >> n >> k;
    vector<long long> pre(n + 1, 0);
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        pre[i] = pre[i - 1] + v;
    }
    map<long long, long long> cnt;
    for (long long v : pre) cnt[v]++;
    long long ans = 0;
    for (auto &[v, c] : cnt) {
        auto it = cnt.find(v + k);
        if (it != cnt.end()) ans += c * it->second;
    }
    cout << ans << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-LIMIT-LONGEST', title: '不超限最长段', difficulty: 41, score: 20,
    description: '**题型**：前缀和 + 双指针\n\n给定 n 个非负整数和上限 k，求「元素和不超过 k」的最长连续段的长度；若每个单独元素都超过 k，输出 0。\n\n**样例说明**：序列 3 1 2 5 1，k = 4 时最长段是 [2,3]（和为 3），长度 2；没有长度 3 的段。',
    inputFormat: '第一行两个整数 n k。第二行 n 个非负整数。',
    outputFormat: '一行，最长的合法段长度。',
    hint: '元素非负，区间和随右端点单调：右指针前进时累加，超过 k 就收缩左指针。',
    starter: 'n, k = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '滑动窗口维护区间和，超过上限时左端右移，记录最大窗口长度。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，0 ≤ a ≤ 1000，0 ≤ k ≤ 100000',
    full: '保证 1 ≤ n ≤ 200000，0 ≤ a ≤ 10^9，0 ≤ k ≤ 10^14',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5 4\n3 1 2 5 1\n' },
      { input: '3 1\n2 2 2\n' },
      { input: '1 5\n5\n' },
      { input: '1 0\n3\n' },
      { input: '6 1000000000000\n1000000000 1000000000 1000000000 1000000000 1000000000 1000000000\n' },
      { input: '7 0\n0 0 0 0 0 0 0\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, k = int(data[0]), int(data[1])
    a = [int(x) for x in data[2:2 + n]]
    best = 0
    total = 0
    left = 0
    for right in range(n):
        total += a[right]
        while total > k and left <= right:
            total -= a[left]
            left += 1
        best = max(best, right - left + 1)
    print(best)

main()`,
    c: `#include <stdio.h>

static long long a[200005];

int main(void) {
    int n;
    long long k;
    if (scanf("%d %lld", &n, &k) != 2) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    long long total = 0;
    int left = 0, best = 0;
    for (int right = 0; right < n; right++) {
        total += a[right];
        while (total > k && left <= right) {
            total -= a[left];
            left++;
        }
        if (right - left + 1 > best) best = right - left + 1;
    }
    printf("%d\\n", best);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    long long k;
    cin >> n >> k;
    vector<long long> a(n);
    for (auto &v : a) cin >> v;
    long long total = 0;
    int left = 0, best = 0;
    for (int right = 0; right < n; right++) {
        total += a[right];
        while (total > k && left <= right) {
            total -= a[left];
            left++;
        }
        best = max(best, right - left + 1);
    }
    cout << best << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-BALANCE-DAYS', title: '收支平衡', difficulty: 44, score: 20,
    description: '**题型**：前缀和 + 哈希\n\n记账本上 n 天的净收支都只有 -5～5 之间的整数。求最长的连续天数，使得这段天数的净收支总和恰好为 0；不存在这样的段时输出 0。\n\n**样例说明**：3 -1 2 -4 4 中，第 2 到第 4 天总和为 -3？逐段检查后最长的是第 1 天到第 4 天吗——总和为 0，答案 4。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数（-5 ≤ d ≤ 5）。',
    outputFormat: '一行，总和为 0 的最长连续段长度。',
    hint: '前缀和相同的两个位置之间的段和为 0：记录每个前缀和首次出现的位置，答案就是同名前缀的最大间隔。',
    starter: 'n = int(input())\nd = list(map(int, input().split()))\n',
    idea: '前缀和哈希记录首次出现位置，同名前缀的最大下标差即答案。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，-5 ≤ d ≤ 5',
    full: '保证 1 ≤ n ≤ 200000，-5 ≤ d ≤ 5',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '4\n3 -1 2 -4\n' },
      { input: '3\n1 1 1\n' },
      { input: '1\n0\n' },
      { input: '5\n0 0 0 0 0\n' },
      { input: '6\n-1 1 -1 1 -1 1\n' },
      { input: '7\n5 -5 5 -5 5 -5 5\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    first = {0: 0}
    total = 0
    best = 0
    for i in range(1, n + 1):
        total += int(data[i])
        if total in first:
            best = max(best, i - first[total])
        else:
            first[total] = i
    print(best)

main()`,
    c: `#include <stdio.h>

#define OFFSET 1000000
#define SPAN (2 * OFFSET + 2)
static int firstAt[SPAN];

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < SPAN; i++) firstAt[i] = -1;
    firstAt[OFFSET] = 0;
    long long total = 0;
    int best = 0;
    for (int i = 1; i <= n; i++) {
        int v;
        scanf("%d", &v);
        total += v;
        long long key = total + OFFSET;
        if (key < 0 || key >= SPAN) return 0;
        if (firstAt[key] >= 0) {
            if (i - firstAt[key] > best) best = i - firstAt[key];
        } else {
            firstAt[key] = i;
        }
    }
    printf("%d\\n", best);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    unordered_map<long long, int> firstAt;
    firstAt[0] = 0;
    long long total = 0;
    int best = 0;
    for (int i = 1; i <= n; i++) {
        int v;
        cin >> v;
        total += v;
        auto it = firstAt.find(total);
        if (it != firstAt.end()) best = max(best, i - it->second);
        else firstAt[total] = i;
    }
    cout << best << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-DIFF-RESTORE', title: '差分还原', difficulty: 46, score: 20,
    description: '**题型**：差分还原\n\n已知序列 a 的差分序列 d（d[i] = a[i] − a[i−1]，a[0] = 0）。请还原并输出原序列 a。\n\n**样例说明**：差分 3 1 -4 还原出 3 4 0。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数 d。',
    outputFormat: '一行 n 个整数，空格分隔。',
    hint: '对差分序列做一遍前缀和就是原序列。',
    starter: 'n = int(input())\nd = list(map(int, input().split()))\n',
    idea: '前缀和还原：a[i] = a[i−1] + d[i]。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，|d| ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，|d| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n3 1 -4\n' },
      { input: '1\n-7\n' },
      { input: '4\n0 0 0 0\n' },
      { input: '5\n1 -2 3 -4 5\n' },
      { input: '3\n1000000000 1000000000 -2000000000\n' },
      { input: '2\n-1 -1\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    out = []
    cur = 0
    for i in range(1, n + 1):
        cur += int(data[i])
        out.append(str(cur))
    print(' '.join(out))

main()`,
    c: `#include <stdio.h>

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    long long cur = 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        cur += v;
        printf("%lld%c", cur, i == n ? '\\n' : ' ');
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    long long cur = 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        cur += v;
        cout << cur << " \\n"[i == n];
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-SEG-AVG-CHECK', title: '均值达标', difficulty: 47, score: 20,
    description: '**题型**：前缀和判断\n\n给定 n 个非负整数，回答 q 次询问：区间 [l, r]（1 起，含端点）的平均值是否至少为 x（整数除法向下取整后比较，即 ⌊和/长度⌋ ≥ x）？输出 YES 或 NO。\n\n**样例说明**：序列 1 2 3 4 5，区间 [2,4] 平均值为 3，x = 3 时输出 YES。',
    inputFormat: '第一行两个整数 n q。第二行 n 个非负整数。接下来 q 行，每行三个整数 l r x。',
    outputFormat: '共 q 行，YES 或 NO。',
    hint: '前缀和预处理后，每次询问比较 ⌊(P[r] − P[l−1]) / 长度⌋ 与 x。',
    starter: 'n, q = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '前缀和 O(1) 求区间和，再按整除均值与 x 比较。',
    complexity: 'O(n + q)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ q ≤ 100，0 ≤ a ≤ 1000，0 ≤ x ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ q ≤ 200000，0 ≤ a ≤ 10^9，0 ≤ x ≤ 10^9',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '5 3\n1 2 3 4 5\n2 4 3\n1 5 3\n1 2 3\n' },
      { input: '1 2\n0\n1 1 0\n1 1 1\n' },
      { input: '4 2\n1000000000 1000000000 0 0\n1 2 1000000000\n3 4 1\n' },
      { input: '3 3\n5 5 5\n1 3 5\n1 3 6\n2 3 5\n' },
      { input: '2 2\n9 8\n1 2 9\n1 2 8\n' },
      { input: '6 2\n0 0 0 0 0 7\n6 6 7\n6 6 8\n' },
      { input: '5 1\n10 0 10 0 10\n1 5 6\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    pre = [0] * (n + 1)
    for i in range(1, n + 1):
        pre[i] = pre[i - 1] + int(data[1 + i])
    out = []
    idx = 2 + n
    for _ in range(q):
        l = int(data[idx]); r = int(data[idx + 1]); x = int(data[idx + 2])
        idx += 3
        total = pre[r] - pre[l - 1]
        out.append('YES' if total // (r - l + 1) >= x else 'NO')
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static long long pre[200005];

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        pre[i] = pre[i - 1] + v;
    }
    while (q--) {
        int l, r;
        long long x;
        scanf("%d %d %lld", &l, &r, &x);
        long long total = pre[r] - pre[l - 1];
        puts(total / (r - l + 1) >= x ? "YES" : "NO");
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, q;
    cin >> n >> q;
    vector<long long> pre(n + 1, 0);
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        pre[i] = pre[i - 1] + v;
    }
    while (q--) {
        int l, r;
        long long x;
        cin >> l >> r >> x;
        long long total = pre[r] - pre[l - 1];
        cout << (total / (r - l + 1) >= x ? "YES" : "NO") << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-RANGE-ADD-ONE', title: '区间加计数', difficulty: 48, score: 20,
    description: '**题型**：差分统计\n\n走廊有 n 个储物柜（初始计数均为 0）。m 次操作，每次把区间 [l, r]（1 起，含端点）的计数加 1。输出最终每个柜子的计数。\n\n**样例说明**：n=5，操作 [1,3]、[2,5]、[4,5] 后计数为 1 2 2 2 2。',
    inputFormat: '第一行两个整数 n m。接下来 m 行，每行两个整数 l r。',
    outputFormat: '一行 n 个整数，空格分隔。',
    hint: '经典差分：d[l] += 1、d[r+1] −= 1，最后前缀和。',
    starter: 'n, m = map(int, input().split())\nd = [0] * (n + 2)\n',
    idea: '差分标记后前缀和还原。',
    complexity: 'O(n + m)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ m ≤ 100',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ m ≤ 200000',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5 3\n1 3\n2 5\n4 5\n' },
      { input: '1 1\n1 1\n' },
      { input: '4 2\n1 4\n1 4\n' },
      { input: '6 3\n1 6\n1 6\n1 6\n' },
      { input: '5 2\n2 3\n2 3\n' },
      { input: '8 4\n1 8\n3 5\n4 6\n8 8\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, m = int(data[0]), int(data[1])
    d = [0] * (n + 2)
    idx = 2
    for _ in range(m):
        l = int(data[idx]); r = int(data[idx + 1])
        idx += 2
        d[l] += 1
        d[r + 1] -= 1
    out = []
    cur = 0
    for i in range(1, n + 1):
        cur += d[i]
        out.append(str(cur))
    print(' '.join(out))

main()`,
    c: `#include <stdio.h>

static int d[200005];

int main(void) {
    int n, m;
    if (scanf("%d %d", &n, &m) != 2) return 0;
    while (m--) {
        int l, r;
        scanf("%d %d", &l, &r);
        d[l]++;
        d[r + 1]--;
    }
    int cur = 0;
    for (int i = 1; i <= n; i++) {
        cur += d[i];
        printf("%d%c", cur, i == n ? '\\n' : ' ');
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, m;
    cin >> n >> m;
    vector<int> d(n + 2, 0);
    while (m--) {
        int l, r;
        cin >> l >> r;
        d[l]++;
        d[r + 1]--;
    }
    int cur = 0;
    for (int i = 1; i <= n; i++) {
        cur += d[i];
        cout << cur << " \\n"[i == n];
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-MATRIX-SUM', title: '矩阵区域和', difficulty: 50, score: 25,
    description: '**题型**：二维前缀和\n\n给定 n 行 m 列的整数矩阵，回答 q 次询问：子矩阵（第 r1..r2 行、第 c1..c2 列，1 起，含端点）的元素和。\n\n**样例说明**：矩阵 [[1,2],[3,4]] 中左上 2×2 的和为 10。',
    inputFormat: '第一行四个整数 n m q。接下来 n 行每行 m 个整数。接下来 q 行，每行四个整数 r1 c1 r2 c2（r1 ≤ r2，c1 ≤ c2）。',
    outputFormat: '共 q 行，每行一个子矩阵和。',
    hint: '二维前缀和 S[i][j] = a[i][j] + S[i−1][j] + S[i][j−1] − S[i−1][j−1]；查询用容斥相减。',
    starter: 'n, m, q = map(int, input().split())\n',
    idea: '二维前缀和预处理，查询时四项容斥。',
    complexity: 'O(nm + q)',
    basic: '保证 1 ≤ n, m ≤ 20，1 ≤ q ≤ 20，|a| ≤ 100',
    full: '保证 1 ≤ n, m ≤ 1000，1 ≤ q ≤ 100000，|a| ≤ 1000',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '2 2 2\n1 2\n3 4\n1 1 2 2\n1 1 1 1\n' },
      { input: '1 3 2\n5 -5 5\n1 1 1 3\n1 2 1 2\n' },
      { input: '3 3 3\n1 2 3\n4 5 6\n7 8 9\n1 1 3 3\n2 2 3 3\n3 3 3 3\n' },
      { input: '2 4 1\n0 0 0 0\n0 0 0 0\n1 1 2 4\n' },
      { input: '3 3 2\n-1 -1 -1\n-1 -1 -1\n-1 -1 -1\n1 1 3 3\n2 2 2 2\n' },
      { input: matrixInput },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    ptr = 0
    n, m, q = int(data[ptr]), int(data[ptr + 1]), int(data[ptr + 2])
    ptr += 3
    S = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        rowSum = 0
        for j in range(1, m + 1):
            rowSum += int(data[ptr])
            ptr += 1
            S[i][j] = S[i - 1][j] + rowSum
    out = []
    for _ in range(q):
        r1 = int(data[ptr]); c1 = int(data[ptr + 1]); r2 = int(data[ptr + 2]); c2 = int(data[ptr + 3])
        ptr += 4
        out.append(str(S[r2][c2] - S[r1 - 1][c2] - S[r2][c1 - 1] + S[r1 - 1][c1 - 1]))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static int n, m, q;
static long long *S;

#define AT(i, j) S[(long long)(i) * (m + 1) + (j)]

int main(void) {
    if (scanf("%d %d %d", &n, &m, &q) != 3) return 0;
    S = calloc((long long)(n + 1) * (m + 1), sizeof(long long));
    for (int i = 1; i <= n; i++) {
        long long rowSum = 0;
        for (int j = 1; j <= m; j++) {
            long long v;
            scanf("%lld", &v);
            rowSum += v;
            AT(i, j) = AT(i - 1, j) + rowSum;
        }
    }
    while (q--) {
        int r1, c1, r2, c2;
        scanf("%d %d %d %d", &r1, &c1, &r2, &c2);
        printf("%lld\\n", AT(r2, c2) - AT(r1 - 1, c2) - AT(r2, c1 - 1) + AT(r1 - 1, c1 - 1));
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, m, q;
    cin >> n >> m >> q;
    vector<vector<long long>> S(n + 1, vector<long long>(m + 1, 0));
    for (int i = 1; i <= n; i++) {
        long long rowSum = 0;
        for (int j = 1; j <= m; j++) {
            long long v;
            cin >> v;
            rowSum += v;
            S[i][j] = S[i - 1][j] + rowSum;
        }
    }
    while (q--) {
        int r1, c1, r2, c2;
        cin >> r1 >> c1 >> r2 >> c2;
        cout << S[r2][c2] - S[r1 - 1][c2] - S[r2][c1 - 1] + S[r1 - 1][c1 - 1] << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-XOR-SEG', title: '区间异或和', difficulty: 52, score: 25,
    description: '**题型**：前缀异或\n\n给定 n 个非负整数，回答 q 次询问：区间 [l, r]（1 起，含端点）的异或和。\n\n**样例说明**：序列 1 2 3 4，区间 [2,4] 的异或和为 2^3^4 = 5。',
    inputFormat: '第一行两个整数 n q。第二行 n 个整数。接下来 q 行，每行两个整数 l r。',
    outputFormat: '共 q 行，每行一个区间异或和。',
    hint: '异或的前缀和同样成立：X[r] ^ X[l−1]，因为 x ^ x = 0。',
    starter: 'n, q = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '前缀异或数组，区间异或 = X[r] ^ X[l−1]。',
    complexity: 'O(n + q)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ q ≤ 100，0 ≤ a < 1024',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ q ≤ 200000，0 ≤ a < 2^30',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '4 2\n1 2 3 4\n2 4\n1 4\n' },
      { input: '1 1\n0\n1 1\n' },
      { input: '3 2\n7 7 7\n1 2\n1 3\n' },
      { input: '5 2\n1073741823 0 1073741823 0 1073741823\n1 5\n2 4\n' },
      { input: '4 1\n1073741822 1073741822 1073741822 1073741822\n1 4\n' },
      { input: '6 3\n1 1 2 2 3 3\n1 2\n3 4\n5 6\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    x = [0] * (n + 1)
    for i in range(1, n + 1):
        x[i] = x[i - 1] ^ int(data[1 + i])
    out = []
    idx = 2 + n
    for _ in range(q):
        l = int(data[idx]); r = int(data[idx + 1])
        idx += 2
        out.append(str(x[r] ^ x[l - 1]))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static unsigned int x[200005];

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 1; i <= n; i++) {
        unsigned int v;
        scanf("%u", &v);
        x[i] = x[i - 1] ^ v;
    }
    while (q--) {
        int l, r;
        scanf("%d %d", &l, &r);
        printf("%u\\n", x[r] ^ x[l - 1]);
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, q;
    cin >> n >> q;
    vector<unsigned int> x(n + 1, 0);
    for (int i = 1; i <= n; i++) {
        unsigned int v;
        cin >> v;
        x[i] = x[i - 1] ^ v;
    }
    while (q--) {
        int l, r;
        cin >> l >> r;
        cout << (x[r] ^ x[l - 1]) << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-EQUAL-PREFIX', title: '相同前缀对', difficulty: 54, score: 25,
    description: '**题型**：前缀计数\n\n给定 n 个 -9～9 之间的整数，统计有多少对下标 (i, j)（1 ≤ i < j ≤ n）满足：前 i 个数之和等于前 j 个数之和（即存在一段和为 0 的连续段）。\n\n**样例说明**：序列 1 -1 1 的前缀和为 1 0 1，两处 1 组成 1 对，前缀 0 出现 1 次，答案 1。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数。',
    outputFormat: '一行，满足条件的下标对数。',
    hint: '统计每个前缀值出现的次数 c，答案就是 Σ c × (c−1) / 2（含空前缀 0）。',
    starter: 'n = int(input())\na = list(map(int, input().split()))\n',
    idea: '统计所有前缀和（含 0）的出现次数，按组合数求和。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，-9 ≤ a ≤ 9',
    full: '保证 1 ≤ n ≤ 200000，-9 ≤ a ≤ 9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n1 -1 1\n' },
      { input: '3\n1 1 1\n' },
      { input: '1\n0\n' },
      { input: '4\n0 0 0 0\n' },
      { input: '6\n-1 1 -1 1 -1 1\n' },
      { input: '5\n9 -9 9 -9 9\n' },
    ],
    python: `import sys
from collections import Counter

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    cnt = Counter({0: 1})
    total = 0
    cur = 0
    for i in range(1, n + 1):
        cur += int(data[i])
        cnt[cur] += 1
    for c in cnt.values():
        ans = c * (c - 1) // 2
        globals()
        total += ans
    print(total)

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static long long pre[200005];

static int cmp(const void *a, const void *b) {
    long long x = *(const long long *)a, y = *(const long long *)b;
    return x < y ? -1 : x > y;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    pre[0] = 0;
    for (int i = 1; i <= n; i++) {
        int v;
        scanf("%d", &v);
        pre[i] = pre[i - 1] + v;
    }
    qsort(pre, n + 1, sizeof(long long), cmp);
    long long ans = 0;
    int i = 0;
    while (i <= n) {
        int j = i;
        while (j <= n && pre[j] == pre[i]) j++;
        long long c = j - i;
        ans += c * (c - 1) / 2;
        i = j;
    }
    printf("%lld\\n", ans);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    unordered_map<long long, long long> cnt;
    cnt[0] = 1;
    long long cur = 0;
    for (int i = 1; i <= n; i++) {
        int v;
        cin >> v;
        cur += v;
        cnt[cur]++;
    }
    long long ans = 0;
    for (auto &[v, c] : cnt) ans += c * (c - 1) / 2;
    cout << ans << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-MIN-OPS', title: '归零最少步', difficulty: 56, score: 25,
    description: '**题型**：差分贪心\n\n给定 n 个整数。每次操作可以选一个非空连续段，把段内所有数加 1 或减 1。求把整个序列变成全 0 的最少操作次数。\n\n**样例说明**：序列 3 -2 需要 5 次：前一个数减 1 三次，后一个数加 1 两次。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数。',
    outputFormat: '一行，最少操作次数。',
    hint: '看相邻两项的「落差」：差分 d[i] = a[i] − a[i−1]（把 a[0] 和 a[n+1] 都视为 0），每次操作恰好让两个边界各变化 1，答案是所有正落差之和。',
    starter: 'n = int(input())\na = list(map(int, input().split()))\n',
    idea: '差分边界落差的正部之和即最少操作次数（含首尾虚拟边界）。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，|a| ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，|a| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '2\n3 -2\n' },
      { input: '1\n5\n' },
      { input: '1\n-5\n' },
      { input: '3\n0 0 0\n' },
      { input: '4\n1 2 3 4\n' },
      { input: '5\n-1 -2 -3 -4 -5\n' },
      { input: '3\n1000000000 -1000000000 1000000000\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    a = [int(x) for x in data[1:1 + n]]
    ops = 0
    prev = 0
    for v in a:
        delta = v - prev
        if delta > 0:
            ops += delta
        prev = v
    if prev < 0:
        ops += -prev
    print(ops)

main()`,
    c: `#include <stdio.h>

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    long long ops = 0, prev = 0;
    for (int i = 0; i < n; i++) {
        long long v;
        scanf("%lld", &v);
        long long delta = v - prev;
        if (delta > 0) ops += delta;
        prev = v;
    }
    if (prev < 0) ops += -prev;
    printf("%lld\\n", ops);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    long long ops = 0, prev = 0;
    for (int i = 0; i < n; i++) {
        long long v;
        cin >> v;
        long long delta = v - prev;
        if (delta > 0) ops += delta;
        prev = v;
    }
    if (prev < 0) ops += -prev;
    cout << ops << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-POS-NEG-SEG', title: '正负平衡段', difficulty: 58, score: 25,
    description: '**题型**：前缀和 + 哈希\n\n给定一个只含 1 和 -1 的序列，求最长连续段，使段内 1 的个数与 -1 的个数相等；不存在时输出 0。\n\n**样例说明**：1 -1 -1 1 1 中，整段 1 的个数为 3、-1 的个数为 2？逐段检查后最长的是 [1,4]？总和为 0，答案 4。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数（每个是 1 或 -1）。',
    outputFormat: '一行，最长的平衡段长度。',
    hint: '把 1 记 +1、-1 记 −1，问题变成「和为 0 的最长段」：记录每个前缀和首次出现的位置。',
    starter: 'n = int(input())\na = list(map(int, input().split()))\n',
    idea: '前缀和哈希记录首现位置，同名前缀最大间隔即答案。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100',
    full: '保证 1 ≤ n ≤ 200000',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5\n1 -1 -1 1 1\n' },
      { input: '3\n1 1 1\n' },
      { input: '2\n1 -1\n' },
      { input: '1\n-1\n' },
      { input: '8\n1 -1 1 1 -1 -1 1 -1\n' },
      { input: '6\n-1 -1 -1 -1 -1 -1\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    first = {0: 0}
    total = 0
    best = 0
    for i in range(1, n + 1):
        total += 1 if data[i] == b'1' else -1
        if total in first:
            best = max(best, i - first[total])
        else:
            first[total] = i
    print(best)

main()`,
    c: `#include <stdio.h>

#define OFFSET 200001
static int firstAt[2 * OFFSET];

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < 2 * OFFSET; i++) firstAt[i] = -1;
    firstAt[OFFSET] = 0;
    int total = 0, best = 0;
    for (int i = 1; i <= n; i++) {
        int v;
        scanf("%d", &v);
        total += v;
        int key = total + OFFSET;
        if (firstAt[key] >= 0) {
            if (i - firstAt[key] > best) best = i - firstAt[key];
        } else {
            firstAt[key] = i;
        }
    }
    printf("%d\\n", best);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    unordered_map<int, int> firstAt;
    firstAt[0] = 0;
    int total = 0, best = 0;
    for (int i = 1; i <= n; i++) {
        int v;
        cin >> v;
        total += v;
        auto it = firstAt.find(total);
        if (it != firstAt.end()) best = max(best, i - it->second);
        else firstAt[total] = i;
    }
    cout << best << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-GRID-FLIP', title: '棋盘翻转', difficulty: 61, score: 30,
    description: '**题型**：二维差分\n\nn 行 m 列的棋盘初始全为 0。进行 k 次操作，每次把子矩形（r1..r2 行、c1..c2 列）内的所有格子翻转（0 变 1、1 变 0）。输出最终的棋盘。\n\n**样例说明**：2×2 棋盘翻转整个棋盘一次后全部变成 1。',
    inputFormat: '第一行四个整数 n m k。接下来 k 行，每行四个整数 r1 c1 r2 c2（1 ≤ r1 ≤ r2 ≤ n，1 ≤ c1 ≤ c2 ≤ m）。',
    outputFormat: '共 n 行，每行 m 个整数（0 或 1），空格分隔。',
    hint: '二维差分标记「翻转次数」，最终格子状态就是翻转次数的奇偶性。',
    starter: 'n, m, k = map(int, input().split())\n',
    idea: '二维差分记录每个格子的翻转次数，前缀和还原后取奇偶输出。',
    complexity: 'O(nm + k)',
    basic: '保证 1 ≤ n, m ≤ 20，1 ≤ k ≤ 20',
    full: '保证 1 ≤ n, m ≤ 1000，1 ≤ k ≤ 10000',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '2 2 1\n1 1 2 2\n' },
      { input: '2 3 2\n1 1 1 3\n2 2 2 2\n' },
      { input: '3 3 1\n1 1 3 3\n' },
      { input: '3 3 4\n1 1 2 2\n2 2 3 3\n1 1 3 3\n2 2 2 2\n' },
      { input: '1 1 1\n1 1 1 1\n' },
      { input: '4 5 3\n1 1 4 5\n2 2 3 4\n2 2 3 4\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, m, k = int(data[0]), int(data[1]), int(data[2])
    d = [[0] * (m + 2) for _ in range(n + 2)]
    idx = 3
    for _ in range(k):
        r1, c1, r2, c2 = int(data[idx]), int(data[idx + 1]), int(data[idx + 2]), int(data[idx + 3])
        idx += 4
        d[r1][c1] += 1
        d[r1][c2 + 1] -= 1
        d[r2 + 1][c1] -= 1
        d[r2 + 1][c2 + 1] += 1
    out = []
    for i in range(1, n + 1):
        row = []
        for j in range(1, m + 1):
            d[i][j] += d[i - 1][j] + d[i][j - 1] - d[i - 1][j - 1]
            row.append(str(d[i][j] % 2))
        out.append(' '.join(row))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static int d[1002][1002];

int main(void) {
    int n, m, k;
    if (scanf("%d %d %d", &n, &m, &k) != 3) return 0;
    while (k--) {
        int r1, c1, r2, c2;
        scanf("%d %d %d %d", &r1, &c1, &r2, &c2);
        d[r1][c1]++;
        d[r1][c2 + 1]--;
        d[r2 + 1][c1]--;
        d[r2 + 1][c2 + 1]++;
    }
    for (int i = 1; i <= n; i++) {
        for (int j = 1; j <= m; j++) {
            d[i][j] += d[i - 1][j] + d[i][j - 1] - d[i - 1][j - 1];
            printf("%d%c", d[i][j] & 1, j == m ? '\\n' : ' ');
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, m, k;
    cin >> n >> m >> k;
    vector<vector<int>> d(n + 2, vector<int>(m + 2, 0));
    while (k--) {
        int r1, c1, r2, c2;
        cin >> r1 >> c1 >> r2 >> c2;
        d[r1][c1]++;
        d[r1][c2 + 1]--;
        d[r2 + 1][c1]--;
        d[r2 + 1][c2 + 1]++;
    }
    for (int i = 1; i <= n; i++) {
        for (int j = 1; j <= m; j++) {
            d[i][j] += d[i - 1][j] + d[i][j - 1] - d[i - 1][j - 1];
            cout << (d[i][j] & 1) << " \\n"[j == m];
        }
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-MOD-K-SHORT', title: 'k 倍最短段', difficulty: 63, score: 30,
    description: '**题型**：前缀和取模\n\n给定 n 个整数（可为负）和正整数 k，求最长的？——不，是求最短的非空连续段，使段内元素之和是 k 的倍数。不存在时输出 -1。\n\n**样例说明**：序列 3 -7 2，k = 5 时，段 [1,2] 的和为 -4？逐段检查：[3]=3、[-7]=-7、[2]=2、[3,-7]=-4、[-7,2]=-5、[3,-7,2]=-2，其中 -7+2=-5 是 5 的倍数，长度 2，输出 2。',
    inputFormat: '第一行两个整数 n k。第二行 n 个整数。',
    outputFormat: '一行，最短满足条件的段长度，或 -1。',
    hint: '前缀和对 k 取模（负数要修正到 0..k−1）：余数相同的两个前缀之间的段就是 k 的倍数，记录每个余数首次出现的位置。',
    starter: 'n, k = map(int, input().split())\n',
    idea: '前缀模哈希首现位置，同余前缀的差即候选段，取最短。',
    complexity: 'O(n + k)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ k ≤ 100，|a| ≤ 100',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ k ≤ 1000000，|a| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3 5\n3 -7 2\n' },
      { input: '3 5\n1 2 2\n' },
      { input: '2 7\n7 14\n' },
      { input: '3 4\n1 1 1\n' },
      { input: '4 3\n-1 -1 -1 -1\n' },
      { input: '5 1000000\n1000000000 -1000000000 999999 1 0\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, k = int(data[0]), int(data[1])
    first = {0: 0}
    total = 0
    best = -1
    for j in range(1, n + 1):
        total += int(data[1 + j])
        mod = total % k
        if mod in first:
            length = j - first[mod]
            if best < 0 or length < best:
                best = length
        else:
            first[mod] = j
    print(best)

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

int main(void) {
    int n;
    long long k;
    if (scanf("%d %lld", &n, &k) != 2) return 0;
    int *firstAt = malloc(sizeof(int) * k);
    for (long long i = 0; i < k; i++) firstAt[i] = -1;
    firstAt[0] = 0;
    long long total = 0;
    long long best = -1;
    for (int j = 1; j <= n; j++) {
        long long v;
        scanf("%lld", &v);
        total += v;
        long long mod = ((total % k) + k) % k;
        if (firstAt[mod] >= 0) {
            long long len = j - firstAt[mod];
            if (best < 0 || len < best) best = len;
        } else {
            firstAt[mod] = j;
        }
    }
    printf("%lld\\n", best);
    free(firstAt);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    long long k;
    cin >> n >> k;
    unordered_map<long long, int> firstAt;
    firstAt[0] = 0;
    long long total = 0, best = -1;
    for (int j = 1; j <= n; j++) {
        long long v;
        cin >> v;
        total += v;
        long long mod = ((total % k) + k) % k;
        auto it = firstAt.find(mod);
        if (it != firstAt.end()) {
            long long len = j - it->second;
            if (best < 0 || len < best) best = len;
        } else {
            firstAt[mod] = j;
        }
    }
    cout << best << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-FLIP-HOT', title: '翻转热点', difficulty: 65, score: 30,
    description: '**题型**：二维差分统计\n\nn 行 m 列的黑板初始全为 0。进行 k 次操作，每次把子矩形（r1..r2 行、c1..c2 列）内所有格子的数字加 1。输出被加次数最多的格子：一行「r c count」（行号优先最小，再列号最小；1 起）。\n\n**样例说明**：3×3 黑板对整块加 1 一次后，所有格子都是 1，输出「1 1 1」。',
    inputFormat: '第一行四个整数 n m k。接下来 k 行，每行四个整数 r1 c1 r2 c2。',
    outputFormat: '一行「r c count」。',
    hint: '二维差分累加后做前缀和还原每个格子的加值次数，线性扫描取最大（并列取最小坐标）。',
    starter: 'n, m, k = map(int, input().split())\n',
    idea: '二维差分 + 前缀和统计每格加值次数，扫描取最大。',
    complexity: 'O(nm + k)',
    basic: '保证 1 ≤ n, m ≤ 20，1 ≤ k ≤ 20',
    full: '保证 1 ≤ n, m ≤ 1000，1 ≤ k ≤ 100000',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3 3 1\n1 1 3 3\n' },
      { input: '2 2 3\n1 1 1 1\n1 2 2 2\n2 1 2 1\n' },
      { input: '3 3 2\n1 1 2 2\n2 2 3 3\n' },
      { input: '1 5 2\n1 2 1 4\n1 4 1 5\n' },
      { input: '4 4 3\n1 1 4 4\n2 2 3 3\n2 2 3 3\n' },
      { input: '5 5 6\n1 1 5 5\n2 2 4 4\n3 3 3 3\n1 1 5 5\n2 2 4 4\n3 3 3 3\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, m, k = int(data[0]), int(data[1]), int(data[2])
    d = [[0] * (m + 2) for _ in range(n + 2)]
    idx = 3
    for _ in range(k):
        r1, c1, r2, c2 = int(data[idx]), int(data[idx + 1]), int(data[idx + 2]), int(data[idx + 3])
        idx += 4
        d[r1][c1] += 1
        d[r1][c2 + 1] -= 1
        d[r2 + 1][c1] -= 1
        d[r2 + 1][c2 + 1] += 1
    bestR, bestC, bestV = 1, 1, -1
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d[i][j] += d[i - 1][j] + d[i][j - 1] - d[i - 1][j - 1]
            if d[i][j] > bestV:
                bestV = d[i][j]
                bestR, bestC = i, j
    print(bestR, bestC, bestV)

main()`,
    c: `#include <stdio.h>

static int d[1002][1002];

int main(void) {
    int n, m, k;
    if (scanf("%d %d %d", &n, &m, &k) != 3) return 0;
    while (k--) {
        int r1, c1, r2, c2;
        scanf("%d %d %d %d", &r1, &c1, &r2, &c2);
        d[r1][c1]++;
        d[r1][c2 + 1]--;
        d[r2 + 1][c1]--;
        d[r2 + 1][c2 + 1]++;
    }
    int bestR = 1, bestC = 1, bestV = -1;
    for (int i = 1; i <= n; i++) {
        for (int j = 1; j <= m; j++) {
            d[i][j] += d[i - 1][j] + d[i][j - 1] - d[i - 1][j - 1];
            if (d[i][j] > bestV) { bestV = d[i][j]; bestR = i; bestC = j; }
        }
    }
    printf("%d %d %d\\n", bestR, bestC, bestV);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, m, k;
    cin >> n >> m >> k;
    vector<vector<int>> d(n + 2, vector<int>(m + 2, 0));
    while (k--) {
        int r1, c1, r2, c2;
        cin >> r1 >> c1 >> r2 >> c2;
        d[r1][c1]++;
        d[r1][c2 + 1]--;
        d[r2 + 1][c1]--;
        d[r2 + 1][c2 + 1]++;
    }
    int bestR = 1, bestC = 1, bestV = -1;
    for (int i = 1; i <= n; i++) {
        for (int j = 1; j <= m; j++) {
            d[i][j] += d[i - 1][j] + d[i][j - 1] - d[i - 1][j - 1];
            if (d[i][j] > bestV) { bestV = d[i][j]; bestR = i; bestC = j; }
        }
    }
    cout << bestR << ' ' << bestC << ' ' << bestV << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-COUNT-LEQ-PAIRS', title: '不超限对数', difficulty: 67, score: 30,
    description: '**题型**：树状数组 / 归并计数\n\n给定 n 个整数（可为负）和一个整数 k，统计有多少对下标 (i, j)（1 ≤ i < j ≤ n）满足：前 j 个数之和减去前 i 个数之和不超过 k。换句话说，统计所有「和不超过 k 的连续段」按段计数的总数？不——恰好按上式计数的有序对数。\n\n**样例说明**：序列 1 -1 1，k = 0 时：段 [2,2]（和 -1≤0）、[1,2]（0≤0）、[2,3]（0≤0）、[3,3]（1>0 不行）、[1,1]（1>0 不行）、[1,3]（1>0 不行）共 3 对？逐一按 (i,j) 验证后答案为 3。',
    inputFormat: '第一行两个整数 n k。第二行 n 个整数。',
    outputFormat: '一行，满足条件的下标对数。',
    hint: '设前缀和 P[0..n]，条件即 P[j] − P[i] ≤ k（i < j）：从左到右扫，用值域压缩后的树状数组统计「已插入的 P[i] ≥ P[j] − k」的个数。',
    starter: 'n, k = map(int, input().split())\n',
    idea: '前缀和离散化后用树状数组顺序统计，答案为 Σ 已插入值中 ≥ P[j] − k 的个数。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，|a| ≤ 100，|k| ≤ 1000',
    full: '保证 1 ≤ n ≤ 100000，|a| ≤ 10^9，|k| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3 0\n1 -1 1\n' },
      { input: '2 0\n1 1\n' },
      { input: '3 100\n1 2 3\n' },
      { input: '3 -5\n1 2 3\n' },
      { input: '5 1\n1 -1 1 -1 1\n' },
      { input: '6 0\n0 0 0 0 0 0\n' },
      { input: '4 1000000000\n-1000000000 1000000000 -1000000000 1000000000\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, k = int(data[0]), int(data[1])
    pre = [0]
    for i in range(1, n + 1):
        pre.append(pre[-1] + int(data[1 + i]))
    sortedVals = sorted(set(pre))
    rank = {v: i + 1 for i, v in enumerate(sortedVals)}
    size = len(sortedVals)
    tree = [0] * (size + 1)

    def add(i):
        while i <= size:
            tree[i] += 1
            i += i & -i

    def query(i):
        s = 0
        while i > 0:
            s += tree[i]
            i -= i & -i
        return s

    ans = 0
    for p in pre:
        # 统计已插入的 P[i] >= p - k 的个数
        target = p - k
        lo, hi = 0, size
        while lo < hi:
            mid = (lo + hi) // 2
            if sortedVals[mid] < target:
                lo = mid + 1
            else:
                hi = mid
        ans += query(size) - query(lo)
        add(rank[p])
    print(ans)

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static long long pre[100005], vals[100005];
static int tree[100005];
static int size = 0;

static int cmp(const void *a, const void *b) {
    long long x = *(const long long *)a, y = *(const long long *)b;
    return x < y ? -1 : x > y;
}

static void add(int i) {
    for (; i <= size; i += i & -i) tree[i]++;
}

static long long query(int i) {
    long long s = 0;
    for (; i > 0; i -= i & -i) s += tree[i];
    return s;
}

static int lowerBound(long long v) {
    int lo = 0, hi = size;
    while (lo < hi) {
        int mid = (lo + hi) >> 1;
        if (vals[mid] < v) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

int main(void) {
    int n;
    long long k;
    if (scanf("%d %lld", &n, &k) != 2) return 0;
    pre[0] = 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        pre[i] = pre[i - 1] + v;
    }
    int m = n + 1;
    for (int i = 0; i < m; i++) vals[i] = pre[i];
    qsort(vals, m, sizeof(long long), cmp);
    size = 0;
    for (int i = 0; i < m; i++) {
        if (i == 0 || vals[i] != vals[i - 1]) vals[size++] = vals[i];
    }
    long long ans = 0;
    for (int j = 0; j < m; j++) {
        int lo = lowerBound(pre[j] - k);
        ans += query(size) - query(lo);
        add(lowerBound(pre[j]) + 1);
    }
    printf("%lld\\n", ans);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    long long k;
    cin >> n >> k;
    vector<long long> pre(n + 1, 0);
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        pre[i] = pre[i - 1] + v;
    }
    vector<long long> vals = pre;
    sort(vals.begin(), vals.end());
    vals.erase(unique(vals.begin(), vals.end()), vals.end());
    int size = vals.size();
    vector<int> tree(size + 1, 0);
    auto add = [&](int i) {
        for (; i <= size; i += i & -i) tree[i]++;
    };
    auto query = [&](int i) {
        long long s = 0;
        for (; i > 0; i -= i & -i) s += tree[i];
        return s;
    };
    long long ans = 0;
    for (long long p : pre) {
        int lo = lower_bound(vals.begin(), vals.end(), p - k) - vals.begin();
        ans += query(size) - query(lo);
        add(lower_bound(vals.begin(), vals.end(), p) - vals.begin() + 1);
    }
    cout << ans << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-SPLIT-FAIR', title: '区间均分切分', difficulty: 69, score: 30,
    description: '**题型**：前缀和枚举\n\n给定 n 个非负整数，回答 q 次询问：在区间 [l, r]（1 起，含端点）内部切一刀，把它分成两个非空连续段，两段之和的差的绝对值最小是多少？\n\n**样例说明**：序列 1 2 3 4，区间 [1,4] 在切分点 2 后分成 1+2 与 3+4，差为 4；切分点 3 后为 6 与 4，差 2，答案 2。',
    inputFormat: '第一行两个整数 n q。第二行 n 个非负整数。接下来 q 行，每行两个整数 l r（l < r）。',
    outputFormat: '共 q 行，每行一个最小差值。',
    hint: '前缀和预处理后，枚举区间内每个切分点，用 P[r] 与 2 × P[j] 的关系直接算差值。',
    starter: 'n, q = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '枚举切分位置 j（l−1 ≤ j ≤ r−1），差值 = |P[r] − 2 × P[j]|，取最小。',
    complexity: 'O(q × n)',
    basic: '保证 1 ≤ n ≤ 50，1 ≤ q ≤ 50，0 ≤ a ≤ 1000',
    full: '保证 1 ≤ n ≤ 1000，1 ≤ q ≤ 1000，0 ≤ a ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '4 1\n1 2 3 4\n1 4\n' },
      { input: '2 1\n1 1\n1 2\n' },
      { input: '5 2\n3 1 4 1 5\n1 5\n2 4\n' },
      { input: '3 2\n0 0 0\n1 3\n1 2\n' },
      { input: '4 2\n1000000000 0 0 1000000000\n1 4\n2 3\n' },
      { input: '6 3\n1 1 1 1 1 1\n1 6\n1 2\n5 6\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    pre = [0] * (n + 1)
    for i in range(1, n + 1):
        pre[i] = pre[i - 1] + int(data[1 + i])
    out = []
    idx = 2 + n
    for _ in range(q):
        l = int(data[idx]); r = int(data[idx + 1])
        idx += 2
        best = None
        for j in range(l - 1, r):
            diff = abs(pre[r] - 2 * pre[j])
            if best is None or diff < best:
                best = diff
        out.append(str(best))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static long long pre[1005];

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        pre[i] = pre[i - 1] + v;
    }
    while (q--) {
        int l, r;
        scanf("%d %d", &l, &r);
        long long best = -1;
        for (int j = l - 1; j < r; j++) {
            long long diff = pre[r] - 2 * pre[j];
            if (diff < 0) diff = -diff;
            if (best < 0 || diff < best) best = diff;
        }
        printf("%lld\\n", best);
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, q;
    cin >> n >> q;
    vector<long long> pre(n + 1, 0);
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        pre[i] = pre[i - 1] + v;
    }
    while (q--) {
        int l, r;
        cin >> l >> r;
        long long best = -1;
        for (int j = l - 1; j < r; j++) {
            long long diff = llabs(pre[r] - 2 * pre[j]);
            if (best < 0 || diff < best) best = diff;
        }
        cout << best << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-LIMIT-COUNT-SEG', title: '不超限段数', difficulty: 70, score: 30,
    description: '**题型**：前缀和 + 双指针计数\n\n给定 n 个非负整数和上限 k，统计和不超过 k 的非空连续段的个数。\n\n**样例说明**：序列 1 2 1，k = 2 时：[1]（1）、[2]（2）、[3]（1）、[1,2]（3>2 不行）、[2,3]（3>2 不行）、[1,3]（4 不行）共 3 个。',
    inputFormat: '第一行两个整数 n k。第二行 n 个非负整数。',
    outputFormat: '一行，合法段数。',
    hint: '元素非负：对每个右端点 r，找到最小的左端点 l 使区间和 ≤ k，以 r 结尾的合法段有 r − l + 1 个；双指针维护。',
    starter: 'n, k = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '滑动窗口：右端点前进时收缩左端，以右端点结尾的合法段数即窗口长度。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，0 ≤ a ≤ 1000，0 ≤ k ≤ 100000',
    full: '保证 1 ≤ n ≤ 200000，0 ≤ a ≤ 10^9，0 ≤ k ≤ 10^14',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3 2\n1 2 1\n' },
      { input: '1 0\n0\n' },
      { input: '1 0\n1\n' },
      { input: '4 100\n1 2 3 4\n' },
      { input: '6 3\n1 0 1 0 1 0\n' },
      { input: '5 1000000000000\n1000000000 1000000000 1000000000 1000000000 1000000000\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, k = int(data[0]), int(data[1])
    a = [int(x) for x in data[2:2 + n]]
    ans = 0
    total = 0
    left = 0
    for right in range(n):
        total += a[right]
        while total > k and left <= right:
            total -= a[left]
            left += 1
        ans += right - left + 1
    print(ans)

main()`,
    c: `#include <stdio.h>

static long long a[200005];

int main(void) {
    int n;
    long long k;
    if (scanf("%d %lld", &n, &k) != 2) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    long long total = 0, ans = 0;
    int left = 0;
    for (int right = 0; right < n; right++) {
        total += a[right];
        while (total > k && left <= right) {
            total -= a[left];
            left++;
        }
        ans += right - left + 1;
    }
    printf("%lld\\n", ans);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    long long k;
    cin >> n >> k;
    vector<long long> a(n);
    for (auto &v : a) cin >> v;
    long long total = 0, ans = 0;
    int left = 0;
    for (int right = 0; right < n; right++) {
        total += a[right];
        while (total > k && left <= right) {
            total -= a[left];
            left++;
        }
        ans += right - left + 1;
    }
    cout << ans << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-MEDIAN-SEG', title: '中位数段计数', difficulty: 74, score: 35,
    description: '**题型**：转化 + 归并计数\n\n给定 n 个整数，回答 q 次询问：有多少个非空连续段，其「下中位数」（升序后第 ⌈长度/2⌉ 个）大于等于 x？\n\n**样例说明**：序列 3 1 2，x = 2 时：[1]（3≥2）、[3]（2≥2）、[1,3]（下中位数 2≥2）、[1,2,3]（下中位数 2≥2）共 4 个。',
    inputFormat: '第一行两个整数 n q。第二行 n 个整数。接下来 q 行，每行一个整数 x。',
    outputFormat: '共 q 行，每行一个段数。',
    hint: '把 ≥ x 的数记 +1、否则记 −1：段的下中位数 ≥ x 等价于段内 +1 的个数不小于 −1 的个数，即前缀和数组上「后面的前缀和不小于前面的」的对数，用归并排序统计逆序对的补集。',
    starter: 'n, q = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '每个 x 构造 ±1 前缀和数组，答案 = 所有下标对数 − 逆序对数（归并排序统计）。',
    complexity: 'O(q × n log n)',
    basic: '保证 1 ≤ n ≤ 50，1 ≤ q ≤ 10，|a| ≤ 100，|x| ≤ 1000',
    full: '保证 1 ≤ n ≤ 50000，1 ≤ q ≤ 5，|a| ≤ 10^9，|x| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3 2\n3 1 2\n2\n1\n' },
      { input: '1 2\n5\n5\n4\n' },
      { input: '4 1\n1 2 3 4\n2\n' },
      { input: '3 1\n-1 -1 -1\n-1\n' },
      { input: '5 2\n1000000000 -1000000000 0 1000000000 -1000000000\n0\n1\n' },
      { input: '2 1\n-5 -5\n-10\n' },
    ],
    python: `import sys

def countNotLess(pairs):
    # pairs: 长度 n+1 的数组（前缀和），统计 i<j 且 pairs[j] >= pairs[i] 的对数
    buffer = [0] * len(pairs)

    def sortCount(lo, hi):
        if hi - lo <= 1:
            return 0
        mid = (lo + hi) // 2
        count = sortCount(lo, mid) + sortCount(mid, hi)
        i = lo
        j = mid
        k = lo
        while i < mid and j < hi:
            if pairs[i] <= pairs[j]:
                buffer[k] = pairs[i]
                i += 1
            else:
                count += mid - i
                buffer[k] = pairs[j]
                j += 1
            k += 1
        while i < mid:
            buffer[k] = pairs[i]
            i += 1
            k += 1
        while j < hi:
            buffer[k] = pairs[j]
            j += 1
            k += 1
        pairs[lo:hi] = buffer[lo:hi]
        return count

    return sortCount(0, len(pairs))

def solve(n, a, x):
    # 下中位数 >= x  <=>  段内 (>=x 数量) >= (<x 数量)  <=>  ±1 前缀和 Q[j] >= Q[i]
    q = [0] * (n + 1)
    for i in range(1, n + 1):
        q[i] = q[i - 1] + (1 if a[i - 1] >= x else -1)
    totalPairs = (n + 1) * n // 2
    return totalPairs - countNotLess(q[:])

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    a = [int(v) for v in data[2:2 + n]]
    out = []
    for t in range(q):
        x = int(data[2 + n + t])
        out.append(str(solve(n, a, x)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static int n;
static long long buffer[50005];

/* 统计 pairs[lo..hi) 中 i<j 且 pairs[j] >= pairs[i] 的对数 */
long long sortCount(long long *pairs, int lo, int hi) {
    if (hi - lo <= 1) return 0;
    int mid = (lo + hi) >> 1;
    long long count = sortCount(pairs, lo, mid) + sortCount(pairs, mid, hi);
    int i = lo, j = mid, k = lo;
    while (i < mid && j < hi) {
        if (pairs[i] <= pairs[j]) buffer[k++] = pairs[i++];
        else { count += mid - i; buffer[k++] = pairs[j++]; }
    }
    while (i < mid) buffer[k++] = pairs[i++];
    while (j < hi) buffer[k++] = pairs[j++];
    for (int t = lo; t < hi; t++) pairs[t] = buffer[t];
    return count;
}

int main(void) {
    int q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    static long long a[50005];
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    static long long qArr[50005];
    while (q--) {
        long long x;
        scanf("%lld", &x);
        static long long p[50005];
        p[0] = 0;
        for (int i = 1; i <= n; i++) p[i] = p[i - 1] + (a[i - 1] >= x ? 1 : -1);
        long long totalPairs = (long long)(n + 1) * n / 2;
        long long inverted = sortCount(p, 0, n + 1);
        printf("%lld\\n", totalPairs - inverted);
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

long long buffer_[50005];

long long sortCount(vector<long long> &pairs, int lo, int hi) {
    if (hi - lo <= 1) return 0;
    int mid = (lo + hi) >> 1;
    long long count = sortCount(pairs, lo, mid) + sortCount(pairs, mid, hi);
    int i = lo, j = mid, k = lo;
    while (i < mid && j < hi) {
        if (pairs[i] <= pairs[j]) buffer_[k++] = pairs[i++];
        else { count += mid - i; buffer_[k++] = pairs[j++]; }
    }
    while (i < mid) buffer_[k++] = pairs[i++];
    while (j < hi) buffer_[k++] = pairs[j++];
    for (int t = lo; t < hi; t++) pairs[t] = buffer_[t];
    return count;
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, q;
    cin >> n >> q;
    vector<long long> a(n);
    for (auto &v : a) cin >> v;
    while (q--) {
        long long x;
        cin >> x;
        vector<long long> p(n + 1, 0);
        for (int i = 1; i <= n; i++) p[i] = p[i - 1] + (a[i - 1] >= x ? 1 : -1);
        long long totalPairs = (long long)(n + 1) * n / 2;
        cout << totalPairs - sortCount(p, 0, n + 1) << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-GRID-UPDATE', title: '区域加与单点查', difficulty: 77, score: 35,
    description: '**题型**：二维树状数组\n\nn 行 m 列的矩阵（n×m ≤ 512×512）初始全为 0。处理 q 条操作：\n- `1 r1 c1 r2 c2 v`：把子矩阵（r1..r2 行、c1..c2 列）整体加 v；\n- `2 r c`：输出当前第 r 行第 c 列的值。\n\n**样例说明**：2×2 矩阵执行「1 1 1 2 2 5」后，四个格子都是 5。',
    inputFormat: '第一行三个整数 n m q。接下来 q 行，每行先是操作编号 1 或 2，格式如题述。',
    outputFormat: '对每条操作 2 输出一行当前值。',
    hint: '二维差分 + 二维树状数组：区域加在四个角做 ±v，单点查询即求前缀和。',
    starter: 'n, m, q = map(int, input().split())\n',
    idea: '二维树状数组维护差分：区域加打四个角的标记，单点查即前缀和。',
    complexity: 'O(q log² n)',
    basic: '保证 1 ≤ n, m ≤ 10，1 ≤ q ≤ 50，|v| ≤ 100',
    full: '保证 n × m ≤ 512×512，1 ≤ q ≤ 100000，|v| ≤ 10000，结果不超过 64 位整数',
    basicWeight: 30,
    fullCount: 3,
    tests: [
      { input: '2 2 3\n1 1 1 2 2 5\n2 1 1\n2 2 2\n' },
      { input: '2 3 4\n1 1 1 2 3 1\n1 2 2 2 3 -1\n2 1 1\n2 2 3\n' },
      { input: '1 1 3\n1 1 1 1 1 3\n2 1 1\n1 1 1 1 1 2\n2 1 1\n' },
      { input: '3 3 5\n1 1 1 3 3 1\n1 2 2 2 2 1\n2 2 2\n2 1 1\n2 3 3\n' },
      { input: '512 512 6\n1 1 1 512 512 10000\n2 256 256\n1 200 200 300 300 5000\n2 250 250\n2 300 300\n2 200 200\n' },
      { input: '512 512 5\n1 1 1 1 1 10000\n1 512 512 512 512 10000\n2 1 1\n2 512 512\n2 2 2\n' },
      { input: '10 10 5\n1 1 1 10 10 -10000\n2 5 5\n1 5 5 6 6 10000\n2 5 5\n2 1 1\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, m, q = int(data[0]), int(data[1]), int(data[2])
    tree = [[0] * (m + 1) for _ in range(n + 1)]

    def add(i, j, v):
        i0 = i
        while i0 <= n:
            jj = j
            row = tree[i0]
            while jj <= m:
                row[jj] += v
                jj += jj & -jj
            i0 += i0 & -i0

    def query(i, j):
        s = 0
        i0 = i
        while i0 > 0:
            jj = j
            row = tree[i0]
            while jj > 0:
                s += row[jj]
                jj -= jj & -jj
            i0 -= i0 & -i0
        return s

    def rangeAdd(r1, c1, r2, c2, v):
        add(r1, c1, v)
        add(r1, c2 + 1, -v)
        add(r2 + 1, c1, -v)
        add(r2 + 1, c2 + 1, v)

    out = []
    idx = 3
    for _ in range(q):
        op = data[idx]
        idx += 1
        if op == b'1':
            r1, c1, r2, c2, v = int(data[idx]), int(data[idx + 1]), int(data[idx + 2]), int(data[idx + 3]), int(data[idx + 4])
            idx += 5
            if c2 < m and r2 < n:
                rangeAdd(r1, c1, r2, c2, v)
            else:
                rangeAdd(r1, c1, min(r2, n), min(c2, m), v)
                if c2 >= m:
                    pass
                if r2 >= n:
                    pass
        else:
            r = int(data[idx]); c = int(data[idx + 1])
            idx += 2
            out.append(str(query(r, c)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static int n, m;
static long long *tree;

static void add(int i, int j, long long v) {
    for (int ii = i; ii <= n; ii += ii & -ii) {
        for (int jj = j; jj <= m; jj += jj & -jj) {
            tree[(long long)ii * (m + 1) + jj] += v;
        }
    }
}

static long long query(int i, int j) {
    long long s = 0;
    for (int ii = i; ii > 0; ii -= ii & -ii) {
        for (int jj = j; jj > 0; jj -= jj & -jj) {
            s += tree[(long long)ii * (m + 1) + jj];
        }
    }
    return s;
}

int main(void) {
    int q;
    if (scanf("%d %d %d", &n, &m, &q) != 3) return 0;
    tree = calloc((long long)(n + 1) * (m + 1), sizeof(long long));
    while (q--) {
        int op;
        scanf("%d", &op);
        if (op == 1) {
            int r1, c1, r2, c2;
            long long v;
            scanf("%d %d %d %d %lld", &r1, &c1, &r2, &c2, &v);
            add(r1, c1, v);
            if (c2 + 1 <= m) add(r1, c2 + 1, -v);
            if (r2 + 1 <= n) add(r2 + 1, c1, -v);
            if (r2 + 1 <= n && c2 + 1 <= m) add(r2 + 1, c2 + 1, v);
        } else {
            int r, c;
            scanf("%d %d", &r, &c);
            printf("%lld\\n", query(r, c));
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int n, m;
vector<vector<long long>> tree_;

void add(int i, int j, long long v) {
    for (int ii = i; ii <= n; ii += ii & -ii) {
        for (int jj = j; jj <= m; jj += jj & -jj) {
            tree_[ii][jj] += v;
        }
    }
}

long long query(int i, int j) {
    long long s = 0;
    for (int ii = i; ii > 0; ii -= ii & -ii) {
        for (int jj = j; jj > 0; jj -= jj & -jj) {
            s += tree_[ii][jj];
        }
    }
    return s;
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int q;
    cin >> n >> m >> q;
    tree_.assign(n + 1, vector<long long>(m + 1, 0));
    while (q--) {
        int op;
        cin >> op;
        if (op == 1) {
            int r1, c1, r2, c2;
            long long v;
            cin >> r1 >> c1 >> r2 >> c2 >> v;
            add(r1, c1, v);
            if (c2 + 1 <= m) add(r1, c2 + 1, -v);
            if (r2 + 1 <= n) add(r2 + 1, c1, -v);
            if (r2 + 1 <= n && c2 + 1 <= m) add(r2 + 1, c2 + 1, v);
        } else {
            int r, c;
            cin >> r >> c;
            cout << query(r, c) << '\\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-SPLIT-LIMIT', title: '分段上限', difficulty: 80, score: 40,
    description: '**题型**：二分答案\n\n把 n 个非负整数按顺序分成至多 k 个非空连续段，最小化「各段和的最大值」。输出这个最小值。\n\n**样例说明**：序列 1 2 3 4 5，k = 2 时分成 [1,2,3] 与 [4,5]，最大段和为 9，无法更小，输出 9。',
    inputFormat: '第一行两个整数 n k。第二行 n 个非负整数。',
    outputFormat: '一行，最大段和的最小值。',
    hint: '二分答案：给定上限 mid，从左到右贪心切段（和超过 mid 就新开一段），看段数是否不超过 k。',
    starter: 'n, k = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '二分最大段和，贪心判定所需段数是否不超过 k。',
    complexity: 'O(n log Σa)',
    basic: '保证 1 ≤ k ≤ n ≤ 100，0 ≤ a ≤ 1000',
    full: '保证 1 ≤ k ≤ n ≤ 100000，0 ≤ a ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5 2\n1 2 3 4 5\n' },
      { input: '1 1\n7\n' },
      { input: '4 4\n1 2 3 4\n' },
      { input: '4 1\n1 2 3 4\n' },
      { input: '6 3\n1000000000 1000000000 1000000000 1000000000 1000000000 1000000000\n' },
      { input: '5 5\n0 0 0 0 0\n' },
      { input: '7 3\n5 4 3 2 1 2 3\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, k = int(data[0]), int(data[1])
    a = [int(x) for x in data[2:2 + n]]

    def feasible(limit):
        segs = 1
        cur = 0
        for v in a:
            if v > limit:
                return False
            if cur + v > limit:
                segs += 1
                cur = v
                if segs > k:
                    return False
            else:
                cur += v
        return True

    lo, hi = max(a), sum(a)
    while lo < hi:
        mid = (lo + hi) // 2
        if feasible(mid):
            hi = mid
        else:
            lo = mid + 1
    print(lo)

main()`,
    c: `#include <stdio.h>

static int n;
static long long k;
static long long a[100005];

static int feasible(long long limit) {
    long long segs = 1, cur = 0;
    for (int i = 0; i < n; i++) {
        if (a[i] > limit) return 0;
        if (cur + a[i] > limit) {
            segs++;
            cur = a[i];
            if (segs > k) return 0;
        } else {
            cur += a[i];
        }
    }
    return 1;
}

int main(void) {
    if (scanf("%d %lld", &n, &k) != 2) return 0;
    long long lo = 0, hi = 0;
    for (int i = 0; i < n; i++) {
        scanf("%lld", &a[i]);
        if (a[i] > lo) lo = a[i];
        hi += a[i];
    }
    while (lo < hi) {
        long long mid = lo + (hi - lo) / 2;
        if (feasible(mid)) hi = mid;
        else lo = mid + 1;
    }
    printf("%lld\\n", lo);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int n;
long long k;
vector<long long> a;

bool feasible(long long limit) {
    long long segs = 1, cur = 0;
    for (long long v : a) {
        if (v > limit) return false;
        if (cur + v > limit) {
            segs++;
            cur = v;
            if (segs > k) return false;
        } else {
            cur += v;
        }
    }
    return true;
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    cin >> n >> k;
    a.resize(n);
    long long lo = 0, hi = 0;
    for (auto &v : a) {
        cin >> v;
        lo = max(lo, v);
        hi += v;
    }
    while (lo < hi) {
        long long mid = lo + (hi - lo) / 2;
        if (feasible(mid)) hi = mid;
        else lo = mid + 1;
    }
    cout << lo << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-MEDIAN-RANGE-Q', title: '区间达标最长段', difficulty: 83, score: 40,
    description: '**题型**：单调栈\n\n给定 n 个整数，回答 q 次询问：在区间 [l, r]（1 起，含端点）内，最长的非空连续段（下中位数 ≥ x）长度是多少？不存在输出 0。\n\n**样例说明**：序列 3 1 2 4，询问 [1,4]、x = 2 时：段 [3,4] 的下中位数 (2+4)/2 → 排序 2 4 取第 1 个是 2 ≥ 2？逐段检查后最长的是 [1,4]（排序 1 2 3 4 下中位数 2 ≥ 2），长度 4。',
    inputFormat: '第一行两个整数 n q。第二行 n 个整数。接下来 q 行，每行三个整数 l r x。',
    outputFormat: '共 q 行，每行一个最长段长度（或 0）。',
    hint: '段的下中位数 ≥ x ⇔ 段内 (≥x) 的个数 ≥ (<x) 的个数：给区间构造 ±1 的前缀和 Q，求最远的位置对 i < j 使 Q[j] ≥ Q[i]——用单调栈找左侧候选，再从右往左扫。',
    starter: 'n, q = map(int, input().split())\n',
    idea: '区间内构造 ±1 前缀和，单调栈维护左侧前缀最小值候选，逆序扫描求最大间隔。',
    complexity: 'O(q × n)',
    basic: '保证 1 ≤ n ≤ 50，1 ≤ q ≤ 10，|a| ≤ 100，|x| ≤ 1000',
    full: '保证 1 ≤ n ≤ 50000，1 ≤ q ≤ 30，|a| ≤ 10^9，|x| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '4 1\n3 1 2 4\n1 4 2\n' },
      { input: '3 2\n1 1 1\n1 3 1\n1 3 2\n' },
      { input: '1 2\n5\n1 1 5\n1 1 6\n' },
      { input: '5 2\n-1 -1 -1 -1 -1\n1 5 -1\n1 5 0\n' },
      { input: '6 1\n4 4 4 4 4 4\n2 5 4\n' },
      { input: '5 1\n1000000000 -1000000000 0 1000000000 -1000000000\n1 5 0\n' },
    ],
    python: `import sys

def solveRange(a, l, r, x):
    # 处理下标 [l-1, r-1]（0 起）
    lo = l - 1
    hi = r - 1
    length = hi - lo + 1
    q = [0] * (length + 1)
    for i in range(1, length + 1):
        q[i] = q[i - 1] + (1 if a[lo + i - 1] >= x else -1)
    # 左侧候选：严格递减的 Q 值对应的最小 i
    stack = []
    for i in range(length + 1):
        if not stack or q[i] < q[stack[-1]]:
            stack.append(i)
    best = 0
    for j in range(length, -1, -1):
        while stack and q[stack[-1]] <= q[j]:
            best = max(best, j - stack[-1])
            stack.pop()
        if not stack:
            break
    return best

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    a = [int(v) for v in data[2:2 + n]]
    out = []
    idx = 2 + n
    for _ in range(q):
        l = int(data[idx]); r = int(data[idx + 1]); x = int(data[idx + 2])
        idx += 3
        out.append(str(solveRange(a, l, r, x)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static long long a[50005];
static long long qArr[50005];
static int stk[50005];

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    while (q--) {
        int l, r;
        long long x;
        scanf("%d %d %lld", &l, &r, &x);
        int len = r - l + 1;
        qArr[0] = 0;
        for (int i = 1; i <= len; i++) {
            qArr[i] = qArr[i - 1] + (a[l - 1 + i - 1] >= x ? 1 : -1);
        }
        int top = 0;
        for (int i = 0; i <= len; i++) {
            if (top == 0 || qArr[i] < qArr[stk[top - 1]]) stk[top++] = i;
        }
        long long best = 0;
        for (int j = len; j >= 0 && top > 0; j--) {
            while (top > 0 && qArr[stk[top - 1]] <= qArr[j]) {
                long long gap = j - stk[--top];
                if (gap > best) best = gap;
            }
        }
        printf("%lld\\n", best);
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, q;
    cin >> n >> q;
    vector<long long> a(n);
    for (auto &v : a) cin >> v;
    while (q--) {
        int l, r;
        long long x;
        cin >> l >> r >> x;
        int len = r - l + 1;
        vector<long long> qArr(len + 1, 0);
        for (int i = 1; i <= len; i++) {
            qArr[i] = qArr[i - 1] + (a[l - 1 + i - 1] >= x ? 1LL : -1LL);
        }
        vector<int> stk;
        for (int i = 0; i <= len; i++) {
            if (stk.empty() || qArr[i] < qArr[stk.back()]) stk.push_back(i);
        }
        long long best = 0;
        for (int j = len; j >= 0 && !stk.empty(); j--) {
            while (!stk.empty() && qArr[stk.back()] <= qArr[j]) {
                best = max(best, (long long)(j - stk.back()));
                stk.pop_back();
            }
        }
        cout << best << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-TEMP-STREAK', title: '最长达标段', difficulty: 86, score: 40,
    description: '**题型**：单调栈\n\n记录了 n 天的温度（非负整数）。求最长的一段连续天数，使这段的平均温度 ≥ L（0 ≤ L）。不存在输出 0。\n\n**样例说明**：温度 1 2 3 0，L = 2 时，段 [1,3] 的平均值为 2，长度 3；没有任何更长的段均值 ≥ 2，答案 3。',
    inputFormat: '第一行两个整数 n L。第二行 n 个非负整数。',
    outputFormat: '一行，平均温度 ≥ L 的最长段长度。',
    hint: '令 b = 温度 − L，问题变成「和 ≥ 0 的最长段」：前缀和 Q，用单调栈维护左侧 Q 的严格递减候选，从右往左扫。',
    starter: 'n, L = map(int, input().split())\n',
    idea: '±L 转化后求「前缀和 Q[j] ≥ Q[i] 的最大 j − i」，单调栈 O(n)。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 100，0 ≤ 温度 ≤ 1000，0 ≤ L ≤ 1000',
    full: '保证 1 ≤ n ≤ 100000，0 ≤ 温度 ≤ 10^9，0 ≤ L ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '4 2\n1 2 3 0\n' },
      { input: '1 0\n0\n' },
      { input: '1 1\n0\n' },
      { input: '5 3\n3 3 3 3 3\n' },
      { input: '6 2\n1 1 1 1 1 1000000000\n' },
      { input: '4 1000000000\n1000000000 1000000000 1000000000 999999999\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, L = int(data[0]), int(data[1])
    q = [0] * (n + 1)
    for i in range(1, n + 1):
        q[i] = q[i - 1] + (int(data[1 + i]) - L)
    stack = []
    for i in range(n + 1):
        if not stack or q[i] < q[stack[-1]]:
            stack.append(i)
    best = 0
    for j in range(n, -1, -1):
        while stack and q[stack[-1]] <= q[j]:
            best = max(best, j - stack[-1])
            stack.pop()
        if not stack:
            break
    print(best)

main()`,
    c: `#include <stdio.h>

static long long qArr[100005];
static int stk[100005];

int main(void) {
    int n;
    long long L;
    if (scanf("%d %lld", &n, &L) != 2) return 0;
    qArr[0] = 0;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        qArr[i] = qArr[i - 1] + (v - L);
    }
    int top = 0;
    for (int i = 0; i <= n; i++) {
        if (top == 0 || qArr[i] < qArr[stk[top - 1]]) stk[top++] = i;
    }
    long long best = 0;
    for (int j = n; j >= 0 && top > 0; j--) {
        while (top > 0 && qArr[stk[top - 1]] <= qArr[j]) {
            long long gap = j - stk[--top];
            if (gap > best) best = gap;
        }
    }
    printf("%lld\\n", best);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    long long L;
    cin >> n >> L;
    vector<long long> qArr(n + 1, 0);
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        qArr[i] = qArr[i - 1] + (v - L);
    }
    vector<int> stk;
    for (int i = 0; i <= n; i++) {
        if (stk.empty() || qArr[i] < qArr[stk.back()]) stk.push_back(i);
    }
    long long best = 0;
    for (int j = n; j >= 0 && !stk.empty(); j--) {
        while (!stk.empty() && qArr[stk.back()] <= qArr[j]) {
            best = max(best, (long long)(j - stk.back()));
            stk.pop_back();
        }
    }
    cout << best << '\\n';
    return 0;
}`,
  },
  {
    code: 'PREFIX-DYNAMIC-SUM', title: '动态区间和', difficulty: 88, score: 40,
    description: '**题型**：双树状数组\n\n维护 n 个（1 起）初始全为 0 的位置，处理 q 条操作：\n- `1 l r v`：把区间 [l, r] 的每个位置加 v；\n- `2 l r`：输出区间 [l, r] 的当前和。\n\n**样例说明**：n=5，操作 [2,4]+3 后区间 [1,5] 的和为 9。',
    inputFormat: '第一行两个整数 n q。接下来 q 行，每行先是操作编号 1 或 2。',
    outputFormat: '对每条操作 2 输出一行区间和。',
    hint: '区间加 + 区间和：用一个树状数组存差分 d，另一个存 i×d，推导出前缀和公式后两次查询相减。',
    starter: 'n, q = map(int, input().split())\n',
    idea: 'BIT1 维护差分 d，BIT2 维护 i×d；前缀和 = (x+1)·Σd − Σ(i·d)，区间和相减。',
    complexity: 'O(q log n)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ q ≤ 100，|v| ≤ 100',
    full: '保证 1 ≤ n ≤ 100000，1 ≤ q ≤ 100000，|v| ≤ 10000，结果不超过 64 位整数',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '5 3\n1 2 4 3\n2 1 5\n2 2 4\n' },
      { input: '1 2\n1 1 1 5\n2 1 1\n' },
      { input: '3 4\n1 1 3 1\n1 2 3 -1\n2 1 3\n2 1 1\n' },
      { input: '4 4\n1 1 4 10000\n1 2 3 -10000\n2 1 4\n2 2 3\n' },
      { input: '100000 4\n1 1 100000 10000\n2 1 100000\n1 50000 50000 -10000\n2 1 100000\n' },
      { input: '6 5\n1 1 6 1\n1 2 5 1\n1 3 4 1\n2 1 6\n2 3 4\n' },
      { input: '5 6\n1 1 5 7\n2 1 5\n1 3 3 -7\n2 1 5\n1 4 5 3\n2 4 5\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    b1 = [0] * (n + 1)
    b2 = [0] * (n + 1)

    def add(tree, i, v):
        while i <= n:
            tree[i] += v
            i += i & -i

    def query(tree, i):
        s = 0
        while i > 0:
            s += tree[i]
            i -= i & -i
        return s

    def rangeAdd(l, r, v):
        add(b1, l, v)
        if r + 1 <= n:
            add(b1, r + 1, -v)
        add(b2, l, v * l)
        if r + 1 <= n:
            add(b2, r + 1, -v * (r + 1))

    def prefixSum(x):
        if x <= 0:
            return 0
        return (x + 1) * query(b1, x) - query(b2, x)

    out = []
    idx = 2
    for _ in range(q):
        op = data[idx]
        idx += 1
        if op == b'1':
            l, r, v = int(data[idx]), int(data[idx + 1]), int(data[idx + 2])
            idx += 3
            rangeAdd(l, r, v)
        else:
            l, r = int(data[idx]), int(data[idx + 1])
            idx += 2
            out.append(str(prefixSum(r) - prefixSum(l - 1)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static int n;
static long long *b1, *b2;

static void addAt(long long *tree, int i, long long v) {
    for (; i <= n; i += i & -i) tree[i] += v;
}

static long long queryAt(long long *tree, int i) {
    long long s = 0;
    for (; i > 0; i -= i & -i) s += tree[i];
    return s;
}

static void rangeAdd(int l, int r, long long v) {
    addAt(b1, l, v);
    addAt(b2, l, v * l);
    if (r + 1 <= n) {
        addAt(b1, r + 1, -v);
        addAt(b2, r + 1, -v * (r + 1));
    }
}

static long long prefixSum(int x) {
    if (x <= 0) return 0;
    return (long long)(x + 1) * queryAt(b1, x) - queryAt(b2, x);
}

int main(void) {
    int q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    b1 = calloc(n + 1, sizeof(long long));
    b2 = calloc(n + 1, sizeof(long long));
    while (q--) {
        int op;
        scanf("%d", &op);
        if (op == 1) {
            int l, r;
            long long v;
            scanf("%d %d %lld", &l, &r, &v);
            rangeAdd(l, r, v);
        } else {
            int l, r;
            scanf("%d %d", &l, &r);
            printf("%lld\\n", prefixSum(r) - prefixSum(l - 1));
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int n;
vector<long long> b1, b2;

void addAt(vector<long long> &tree, int i, long long v) {
    for (; i <= n; i += i & -i) tree[i] += v;
}

long long queryAt(vector<long long> &tree, int i) {
    long long s = 0;
    for (; i > 0; i -= i & -i) s += tree[i];
    return s;
}

void rangeAdd(int l, int r, long long v) {
    addAt(b1, l, v);
    addAt(b2, l, v * l);
    if (r + 1 <= n) {
        addAt(b1, r + 1, -v);
        addAt(b2, r + 1, -v * (r + 1));
    }
}

long long prefixSum(int x) {
    if (x <= 0) return 0;
    return (long long)(x + 1) * queryAt(b1, x) - queryAt(b2, x);
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int q;
    cin >> n >> q;
    b1.assign(n + 1, 0);
    b2.assign(n + 1, 0);
    while (q--) {
        int op;
        cin >> op;
        if (op == 1) {
            int l, r;
            long long v;
            cin >> l >> r >> v;
            rangeAdd(l, r, v);
        } else {
            int l, r;
            cin >> l >> r;
            cout << prefixSum(r) - prefixSum(l - 1) << '\\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'PREFIX-SEGMENT-RESET', title: '区间清零统计', difficulty: 90, score: 45,
    description: '**题型**：树状数组 + 并查集\n\n数轴上有 n 个位置（1 起），第 i 个位置的初始值为 v_i（均为正整数）。处理 q 条操作：\n- `1 l r`：把区间 [l, r] 内所有位置清零，输出本次被清零的位置个数；\n- `2 l r`：输出区间 [l, r] 的当前和。\n\n**样例说明**：初始 2 0 3 4（示例中允许 0），操作「1 2 4」清零 2 个非零位置（3 和 4）输出 2，再查 [1,4] 的和为 2。\n\n实际测试数据中初始值全部为正。',
    inputFormat: '第一行两个整数 n q。第二行 n 个正整数 v。接下来 q 行，每行先是操作编号 1 或 2。',
    outputFormat: '对每条操作输出一行结果（清零个数或区间和）。',
    hint: '树状数组维护当前值；每个位置只会被清零一次，用并查集维护「下一个未清零位置」，均摊 O((n + q) log n)。',
    starter: 'n, q = map(int, input().split())\n',
    idea: 'BIT 维护和与单点值，并查集跳过已清零位置，均摊清零。',
    complexity: 'O((n + q) log n)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ q ≤ 100，1 ≤ v ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ q ≤ 100000，1 ≤ v ≤ 10^9，结果不超过 64 位整数',
    basicWeight: 30,
    fullCount: 3,
    tests: [
      { input: '5 3\n2 1 3 4 5\n1 2 4\n2 1 5\n2 2 4\n' },
      { input: '1 2\n7\n1 1 1\n2 1 1\n' },
      { input: '4 4\n1 2 3 4\n2 1 4\n1 1 4\n2 1 4\n1 1 4\n' },
      { input: '6 5\n9 9 9 9 9 9\n1 2 3\n2 1 6\n1 2 3\n1 1 6\n2 1 6\n' },
      { input: resetScaleInput1 },
      { input: '3 6\n5 5 5\n1 1 1\n2 1 3\n1 3 3\n2 1 3\n1 2 2\n2 1 3\n' },
      { input: resetScaleInput2 },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    tree = [0] * (n + 1)

    def bitAdd(i, v):
        while i <= n:
            tree[i] += v
            i += i & -i

    def bitQuery(i):
        s = 0
        while i > 0:
            s += tree[i]
            i -= i & -i
        return s

    parent = list(range(n + 2))

    def find(p):
        while parent[p] != p:
            parent[p] = parent[parent[p]]
            p = parent[p]
        return p

    idx = 2 + n
    for i in range(1, n + 1):
        bitAdd(i, int(data[1 + i]))
    out = []
    for _ in range(q):
        op = data[idx]
        idx += 1
        l = int(data[idx]); r = int(data[idx + 1])
        idx += 2
        if op == b'1':
            count = 0
            pos = find(l)
            while pos <= r:
                v = bitQuery(pos) - bitQuery(pos - 1)
                if v != 0:
                    bitAdd(pos, -v)
                    count += 1
                parent[pos] = pos + 1
                pos = find(pos + 1)
            out.append(str(count))
        else:
            out.append(str(bitQuery(r) - bitQuery(l - 1)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static int n;
static long long *tree;
static int *parent;

static void bitAdd(int i, long long v) {
    for (; i <= n; i += i & -i) tree[i] += v;
}

static long long bitQuery(int i) {
    long long s = 0;
    for (; i > 0; i -= i & -i) s += tree[i];
    return s;
}

static int find(int p) {
    while (parent[p] != p) {
        parent[p] = parent[parent[p]];
        p = parent[p];
    }
    return p;
}

int main(void) {
    int q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    tree = calloc(n + 1, sizeof(long long));
    parent = malloc((n + 2) * sizeof(int));
    for (int i = 0; i <= n + 1; i++) parent[i] = i;
    for (int i = 1; i <= n; i++) {
        long long v;
        scanf("%lld", &v);
        bitAdd(i, v);
    }
    while (q--) {
        int op, l, r;
        scanf("%d %d %d", &op, &l, &r);
        if (op == 1) {
            long long count = 0;
            int pos = find(l);
            while (pos <= r) {
                long long v = bitQuery(pos) - bitQuery(pos - 1);
                if (v != 0) {
                    bitAdd(pos, -v);
                    count++;
                }
                parent[pos] = pos + 1;
                pos = find(pos + 1);
            }
            printf("%lld\\n", count);
        } else {
            printf("%lld\\n", bitQuery(r) - bitQuery(l - 1));
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int n;
vector<long long> tree_;
vector<int> parent_;

void bitAdd(int i, long long v) {
    for (; i <= n; i += i & -i) tree_[i] += v;
}

long long bitQuery(int i) {
    long long s = 0;
    for (; i > 0; i -= i & -i) s += tree_[i];
    return s;
}

int find(int p) {
    while (parent_[p] != p) {
        parent_[p] = parent_[parent_[p]];
        p = parent_[p];
    }
    return p;
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int q;
    cin >> n >> q;
    tree_.assign(n + 1, 0);
    parent_.resize(n + 2);
    for (int i = 0; i <= n + 1; i++) parent_[i] = i;
    for (int i = 1; i <= n; i++) {
        long long v;
        cin >> v;
        bitAdd(i, v);
    }
    while (q--) {
        int op, l, r;
        cin >> op >> l >> r;
        if (op == 1) {
            long long count = 0;
            int pos = find(l);
            while (pos <= r) {
                long long v = bitQuery(pos) - bitQuery(pos - 1);
                if (v != 0) {
                    bitAdd(pos, -v);
                    count++;
                }
                parent_[pos] = pos + 1;
                pos = find(pos + 1);
            }
            cout << count << '\\n';
        } else {
            cout << bitQuery(r) - bitQuery(l - 1) << '\\n';
        }
    }
    return 0;
}`,
  },
];
