/**
 * 题库扩容 · 专题一：STL 与常用库（30 题）
 *
 * 每题字段：
 *   code / title / difficulty / score  题号（公开代号即 id）、标题、难度百分制、分值
 *   description / inputFormat / outputFormat / hint / starter   题面
 *   idea / complexity   标程思路与复杂度（gen-hints 生成 L3 用）
 *   basic / full        基础档与完整档数据范围描述
 *   basicWeight         基础档权重（完整档 = 100 - basicWeight）
 *   python / c / cpp    三语言标程（期望输出由 python 标程实跑生成）
 *   tests               测试点输入（首条为样例；末尾 fullCount 条为完整档）
 *   fullCount           完整档测试点数量
 */

export const TOPIC = {
  key: 'stl',
  name: 'STL 与常用库',
  icon: '🧰',
  level: '进阶',
  description: '排序、二分、堆、映射与集合等标准库的实战运用，让常用工具真正为你所用。',
};

export const QUESTIONS = [
  {
    code: 'STL-SCORE-BOARD', title: '成绩榜', difficulty: 16, score: 15,
    description: '**题型**：稳定排序\n\n给定 n 名选手的姓名与分数，按分数从高到低输出榜单。\n分数相同的选手必须保持输入中的先后顺序（稳定排序）。\n\n**样例说明**：三人分数为 90、90、85，两个 90 分保持输入顺序。',
    inputFormat: '第一行一个整数 n。接下来 n 行，每行一个不含空格的姓名 name 和一个整数 score。',
    outputFormat: '共 n 行，每行输出「name score」，按分数降序、同分保持输入顺序。',
    hint: '排序时只比较分数，不要交换同分选手的相对顺序；C/C++ 可给每条记录附加输入序号作为平局依据。',
    starter: 'n = int(input())\nrows = []\nfor _ in range(n):\n    name, score = input().split()\n    rows.append((name, int(score)))\n',
    idea: '读取所有 (姓名, 分数, 输入序号) 记录，按分数降序稳定排序后输出；稳定性通过在比较键中附加输入序号保证。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，姓名长度不超过 20，分数为 0～100 的整数',
    full: '保证 1 ≤ n ≤ 100000，姓名长度不超过 20，分数为 0～100 的整数',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\nalice 90\nbob 85\ncarol 90\n' },
      { input: '1\nzoe 0\n' },
      { input: '4\nd 10\na 10\nb 9\nc 9\n' },
      { input: '5\nx 100\ny 0\nz 50\nw 50\nv 100\n' },
      { input: '2\nmm 3\nnn 3\n' },
      { input: '8\np1 77\np2 77\np3 77\np4 12\np5 99\np6 77\np7 1\np8 99\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    rows = []
    idx = 1
    for i in range(n):
        name = data[idx].decode()
        score = int(data[idx + 1])
        idx += 2
        rows.append((name, score, i))
    rows.sort(key=lambda r: -r[1])
    out = []
    for name, score, _ in rows:
        out.append(name + ' ' + str(score))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { char name[32]; int score; int idx; } Row;

int cmp(const void *a, const void *b) {
    const Row *x = a, *y = b;
    if (x->score != y->score) return y->score - x->score;
    return x->idx - y->idx;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    static Row rows[100005];
    for (int i = 0; i < n; i++) {
        scanf("%31s %d", rows[i].name, &rows[i].score);
        rows[i].idx = i;
    }
    qsort(rows, n, sizeof(Row), cmp);
    for (int i = 0; i < n; i++) printf("%s %d\\n", rows[i].name, rows[i].score);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<tuple<int, int, string>> rows;
    for (int i = 0; i < n; i++) {
        string name;
        int score;
        cin >> name >> score;
        rows.emplace_back(-score, i, name);
    }
    stable_sort(rows.begin(), rows.end());
    for (auto &[neg, idx, name] : rows) cout << name << ' ' << -neg << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-WORD-SHELF', title: '单词上架', difficulty: 20, score: 15,
    description: '**题型**：排序与去重\n\n给定 n 个小写单词，把它们去重后按字典序从小到大输出。\n\n**样例说明**：banana 出现两次，只保留一个。',
    inputFormat: '第一行一个整数 n。第二行 n 个小写单词，用空格分隔。',
    outputFormat: '若干行，每行一个单词：去重后按字典序排序的结果。',
    hint: '先排序再去重最方便：排序后相同的单词一定相邻；C 里用 strcmp 比较，C++ 里可用 set。',
    starter: 'n = int(input())\nwords = input().split()\n',
    idea: '对所有单词排序，相邻比较跳过重复项，依次输出。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，单词由小写字母组成且长度不超过 10',
    full: '保证 1 ≤ n ≤ 100000，单词由小写字母组成且长度不超过 10',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5\nbanana apple banana cherry apple\n' },
      { input: '1\nz\n' },
      { input: '3\nb b b\n' },
      { input: '6\ndog cat dog bird cat ant\n' },
      { input: '4\nzz aa mm aa\n' },
      { input: '10\nk i j i h g f g e d\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    words = sorted(data[1:1 + n])
    out = []
    prev = None
    for w in words:
        if w != prev:
            out.append(w.decode())
            prev = w
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int cmp(const void *a, const void *b) {
    return strcmp((const char *)a, (const char *)b);
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    static char words[100005][16];
    for (int i = 0; i < n; i++) scanf("%15s", words[i]);
    qsort(words, n, sizeof(words[0]), cmp);
    for (int i = 0; i < n; i++) {
        if (i == 0 || strcmp(words[i], words[i - 1]) != 0) printf("%s\\n", words[i]);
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
    set<string> shelf;
    for (int i = 0; i < n; i++) {
        string w;
        cin >> w;
        shelf.insert(w);
    }
    for (const auto &w : shelf) cout << w << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-GIFT-HEAP', title: '礼物堆', difficulty: 24, score: 15,
    description: '**题型**：堆模拟\n\n维护一个能快速取出最小值的礼物堆，处理 m 条操作：\n- `push x`：把价值 x 的礼物放入堆（无输出）；\n- `pop`：取出并输出当前最小价值，堆为空输出 EMPTY；\n- `top`：输出当前最小价值（不取出），堆为空输出 EMPTY；\n- `size`：输出当前礼物个数。\n\n**样例说明**：依次入堆 5、3，top 输出 3，pop 取走 3，size 剩 1。',
    inputFormat: '第一行一个整数 m。接下来 m 行，每行一条操作，格式为「push x」「pop」「top」或「size」。',
    outputFormat: '对 pop / top / size 分别输出一行结果。',
    hint: '语言自带的堆/优先队列默认取出最大值，存负值即可变最小堆；C 里手写一个数组二叉堆。',
    starter: 'm = int(input())\nimport heapq\nheap = []\n',
    idea: '用最小堆（C++ priority_queue 存负值或 greater 比较，C 手写二叉堆）支持 push/pop/top，计数器维护 size。',
    complexity: 'O(m log m)',
    basic: '保证 1 ≤ m ≤ 100，1 ≤ x ≤ 1000',
    full: '保证 1 ≤ m ≤ 200000，1 ≤ x ≤ 1000000000',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '6\npush 5\npush 3\ntop\npop\nsize\npop\n' },
      { input: '3\npop\ntop\nsize\n' },
      { input: '4\npush 1\npush 1\nsize\npop\n' },
      { input: '5\npush 9\npush 7\npush 8\ntop\npop\n' },
      { input: '8\npush 4\npop\npush 6\ntop\npush 2\ntop\npop\npop\n' },
      { input: '7\npush 1000000000\npush 1\ntop\npop\ntop\npop\nsize\n' },
      { input: '12\npush 5\npush 5\npush 1\ntop\npop\ntop\npop\ntop\npop\nsize\npush 3\ntop\n' },
    ],
    python: `import sys, heapq

def main():
    data = sys.stdin.buffer.read().split()
    m = int(data[0])
    heap = []
    out = []
    idx = 1
    for _ in range(m):
        op = data[idx].decode()
        idx += 1
        if op == 'push':
            heapq.heappush(heap, int(data[idx]))
            idx += 1
        elif op == 'pop':
            out.append(str(heapq.heappop(heap)) if heap else 'EMPTY')
        elif op == 'top':
            out.append(str(heap[0]) if heap else 'EMPTY')
        else:
            out.append(str(len(heap)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <string.h>

static long long heap[200005];
static int size = 0;

static void push(long long v) {
    int i = ++size;
    heap[i] = v;
    while (i > 1 && heap[i >> 1] > heap[i]) {
        long long t = heap[i]; heap[i] = heap[i >> 1]; heap[i >> 1] = t;
        i >>= 1;
    }
}

static long long pop(void) {
    long long top = heap[1];
    heap[1] = heap[size--];
    int i = 1;
    for (;;) {
        int l = i << 1, r = l + 1, small = i;
        if (l <= size && heap[l] < heap[small]) small = l;
        if (r <= size && heap[r] < heap[small]) small = r;
        if (small == i) break;
        long long t = heap[i]; heap[i] = heap[small]; heap[small] = t;
        i = small;
    }
    return top;
}

int main(void) {
    int m;
    if (scanf("%d", &m) != 1) return 0;
    char op[8];
    while (m--) {
        scanf("%7s", op);
        if (strcmp(op, "push") == 0) {
            long long x;
            scanf("%lld", &x);
            push(x);
        } else if (strcmp(op, "pop") == 0) {
            if (size) printf("%lld\\n", pop());
            else printf("EMPTY\\n");
        } else if (strcmp(op, "top") == 0) {
            if (size) printf("%lld\\n", heap[1]);
            else printf("EMPTY\\n");
        } else {
            printf("%d\\n", size);
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int m;
    cin >> m;
    priority_queue<long long, vector<long long>, greater<long long>> heap;
    while (m--) {
        string op;
        cin >> op;
        if (op == "push") {
            long long x;
            cin >> x;
            heap.push(x);
        } else if (op == "pop") {
            if (heap.empty()) cout << "EMPTY\\n";
            else { cout << heap.top() << '\\n'; heap.pop(); }
        } else if (op == "top") {
            if (heap.empty()) cout << "EMPTY\\n";
            else cout << heap.top() << '\\n';
        } else {
            cout << heap.size() << '\\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'STL-INSERT-SEAT', title: '插队座位', difficulty: 28, score: 15,
    description: '**题型**：二分查找\n\n给定一个非递减的整数序列，对每次询问的 x，输出把 x 插入后仍保持非递减时它应落到的下标（从 0 开始；若有相同值，插到最左边那个位置）。\n\n**样例说明**：序列 1 3 3 5，插入 3 应落在下标 1，插入 4 应落在下标 3。',
    inputFormat: '第一行一个整数 n。第二行 n 个非递减整数。第三行一个整数 q。接下来 q 行，每行一个整数 x。',
    outputFormat: '共 q 行，每行输出一个下标。',
    hint: '这就是 lower_bound：找到第一个大于等于 x 的位置；C 里手写二分，Python 用 bisect_left。',
    starter: 'import bisect\nn = int(input())\na = list(map(int, input().split()))\n',
    idea: '对每次询问在非递减序列上二分查找第一个大于等于 x 的下标。',
    complexity: 'O((n + q) log n)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ q ≤ 100，|x| ≤ 1000，序列元素绝对值不超过 1000',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ q ≤ 200000，|x| ≤ 10^9，序列元素绝对值不超过 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '4\n1 3 3 5\n3\n3\n4\n0\n' },
      { input: '1\n7\n2\n7\n8\n' },
      { input: '3\n-2 -2 0\n2\n-3\n-2\n' },
      { input: '5\n1 2 4 6 8\n5\n1\n3\n5\n8\n9\n' },
      { input: '2\n-5 -1\n3\n-6\n-5\n-1\n' },
      { input: '6\n-1000000000 0 0 5 999999999 1000000000\n4\n-1000000000\n1\n999999999\n1000000000\n' },
    ],
    python: `import sys, bisect

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    a = [int(x) for x in data[1:1 + n]]
    q = int(data[1 + n])
    out = []
    for i in range(q):
        x = int(data[2 + n + i])
        out.append(str(bisect.bisect_left(a, x)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static int a[200005];

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%d", &a[i]);
    int q;
    scanf("%d", &q);
    while (q--) {
        int x;
        scanf("%d", &x);
        int lo = 0, hi = n;
        while (lo < hi) {
            int mid = (lo + hi) >> 1;
            if (a[mid] < x) lo = mid + 1;
            else hi = mid;
        }
        printf("%d\\n", lo);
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
    vector<int> a(n);
    for (auto &v : a) cin >> v;
    int q;
    cin >> q;
    while (q--) {
        int x;
        cin >> x;
        cout << lower_bound(a.begin(), a.end(), x) - a.begin() << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'STL-MODE-DRINK', title: '销量冠军', difficulty: 32, score: 20,
    description: '**题型**：计数统计\n\n店里卖出 n 瓶饮料，每瓶有一个编号。输出卖得最多的编号及其瓶数；若多个编号并列最多，输出编号最小的那个。\n\n**样例说明**：编号 4 卖 2 瓶最多，输出「4 2」。',
    inputFormat: '第一行一个整数 n。第二行 n 个饮料编号（1 ≤ 编号 ≤ 10^9）。',
    outputFormat: '一行，输出「编号 瓶数」。',
    hint: '排序后相同编号一定相邻，扫描一遍统计每段的长度即可，不需要哈希表。',
    starter: 'n = int(input())\nids = list(map(int, input().split()))\n',
    idea: '对编号排序后逐段统计出现次数，取次数最大且编号最小的段。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ 编号 ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ 编号 ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '6\n4 2 4 3 2 4\n' },
      { input: '1\n7\n' },
      { input: '3\n9 9 9\n' },
      { input: '4\n5 5 6 6\n' },
      { input: '5\n1 2 3 4 5\n' },
      { input: '9\n1000000000 2 2 1000000000 3 3 3 1000000000 2\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    ids = sorted(int(x) for x in data[1:1 + n])
    bestId, bestCnt = 0, 0
    i = 0
    while i < n:
        j = i
        while j < n and ids[j] == ids[i]:
            j += 1
        cnt = j - i
        if cnt > bestCnt:
            bestCnt = cnt
            bestId = ids[i]
        i = j
    print(bestId, bestCnt)

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static int cmp(const void *a, const void *b) {
    long long x = *(const long long *)a, y = *(const long long *)b;
    return x < y ? -1 : x > y;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    static long long ids[200005];
    for (int i = 0; i < n; i++) scanf("%lld", &ids[i]);
    qsort(ids, n, sizeof(long long), cmp);
    long long bestId = 0, cur = ids[0];
    int bestCnt = 0, cnt = 0;
    for (int i = 0; i < n; i++) {
        if (ids[i] != cur) { cur = ids[i]; cnt = 0; }
        cnt++;
        if (cnt > bestCnt) { bestCnt = cnt; bestId = cur; }
    }
    printf("%lld %d\\n", bestId, bestCnt);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    map<long long, int> cnt;
    for (int i = 0; i < n; i++) {
        long long x;
        cin >> x;
        cnt[x]++;
    }
    long long bestId = 0;
    int bestCnt = -1;
    for (auto &[id, c] : cnt) {
        if (c > bestCnt) { bestCnt = c; bestId = id; }
    }
    cout << bestId << ' ' << bestCnt << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-SYMDIFF-TAGS', title: '标签对比', difficulty: 36, score: 20,
    description: '**题型**：集合运算\n\n两个人各有一组兴趣标签（小写单词）。输出「只在其中一个人手里出现」的标签，即对称差，按字典序排序；每行一个。\n若对称差为空，输出 EMPTY。\n\n**样例说明**：只有 music 与 art 各只属于一人。',
    inputFormat: '第一行两个整数 n m。第二行 n 个标签，第三行 m 个标签。',
    outputFormat: '按字典序每行输出一个标签；为空时输出一行 EMPTY。',
    hint: '两边各排序后做双指针：相等就同时前进，否则把较小的那个记入答案并前进。',
    starter: 'n, m = map(int, input().split())\na = input().split()\nb = input().split()\n',
    idea: '两组标签分别排序后双指针求对称差，输出排序结果。',
    complexity: 'O((n + m) log(n + m))',
    basic: '保证 0 ≤ n, m ≤ 100，标签由小写字母组成且长度不超过 10',
    full: '保证 0 ≤ n, m ≤ 5000，标签由小写字母组成且长度不超过 20',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3 2\nmusic game read\nmusic art\n' },
      { input: '0 0\n\n\n' },
      { input: '2 2\nx y\nx y\n' },
      { input: '3 1\naa bb cc\ncc\n' },
      { input: '1 3\nzz\naa zz qq\n' },
      { input: '4 4\ndelta alpha charlie bravo\nalpha echo delta foxtrot\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, m = int(data[0]), int(data[1])
    a = sorted(x.decode() for x in data[2:2 + n])
    b = sorted(x.decode() for x in data[2 + n:2 + n + m])
    out = []
    i = j = 0
    while i < n and j < m:
        if a[i] == b[j]:
            i += 1
            j += 1
        elif a[i] < b[j]:
            out.append(a[i])
            i += 1
        else:
            out.append(b[j])
            j += 1
    while i < n:
        out.append(a[i])
        i += 1
    while j < m:
        out.append(b[j])
        j += 1
    sys.stdout.write(('\\n'.join(out) if out else 'EMPTY') + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static char a[5005][24], b[5005][24];

static int cmp(const void *x, const void *y) {
    return strcmp((const char *)x, (const char *)y);
}

int main(void) {
    int n, m;
    if (scanf("%d %d", &n, &m) != 2) return 0;
    for (int i = 0; i < n; i++) scanf("%23s", a[i]);
    for (int i = 0; i < m; i++) scanf("%23s", b[i]);
    qsort(a, n, sizeof(a[0]), cmp);
    qsort(b, m, sizeof(b[0]), cmp);
    int i = 0, j = 0, printed = 0;
    while (i < n && j < m) {
        int c = strcmp(a[i], b[j]);
        if (c == 0) { i++; j++; }
        else if (c < 0) { printf("%s\\n", a[i++]); printed = 1; }
        else { printf("%s\\n", b[j++]); printed = 1; }
    }
    while (i < n) { printf("%s\\n", a[i++]); printed = 1; }
    while (j < m) { printf("%s\\n", b[j++]); printed = 1; }
    if (!printed) printf("EMPTY\\n");
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, m;
    cin >> n >> m;
    multiset<string> sa, sb;
    string w;
    for (int i = 0; i < n; i++) { cin >> w; sa.insert(w); }
    for (int i = 0; i < m; i++) { cin >> w; sb.insert(w); }
    vector<string> out;
    set_symmetric_difference(sa.begin(), sa.end(), sb.begin(), sb.end(), back_inserter(out));
    if (out.empty()) cout << "EMPTY\\n";
    else for (const auto &s : out) cout << s << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-COUNT-LEDGER', title: '报数统计', difficulty: 38, score: 20,
    description: '**题型**：映射计数\n\nn 个同学依次报出一个整数，统计每个不同整数出现的次数，按数值从小到大输出「数值 次数」。\n\n**样例说明**：2 出现 2 次，3 出现 1 次。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数。',
    outputFormat: '若干行，每行「数值 次数」，按数值升序。',
    hint: '映射计数后按键排序输出；或者排序后按连续段统计。',
    starter: 'n = int(input())\na = list(map(int, input().split()))\n',
    idea: '映射统计每个数的出现次数，按键升序输出。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，|数值| ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，|数值| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5\n2 3 2 5 2\n' },
      { input: '1\n-1\n' },
      { input: '3\n0 0 0\n' },
      { input: '4\n-5 3 -5 3\n' },
      { input: '6\n1 9 1 9 8 8\n' },
      { input: '7\n-1000000000 1000000000 0 -1000000000 0 1000000000 7\n' },
    ],
    python: `import sys
from collections import Counter

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    cnt = Counter(int(x) for x in data[1:1 + n])
    out = []
    for k in sorted(cnt):
        out.append(str(k) + ' ' + str(cnt[k]))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static long long a[200005];

static int cmp(const void *x, const void *y) {
    long long p = *(const long long *)x, q = *(const long long *)y;
    return p < q ? -1 : p > q;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    qsort(a, n, sizeof(long long), cmp);
    int i = 0;
    while (i < n) {
        int j = i;
        while (j < n && a[j] == a[i]) j++;
        printf("%lld %d\\n", a[i], j - i);
        i = j;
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
    map<long long, int> cnt;
    for (int i = 0; i < n; i++) {
        long long x;
        cin >> x;
        cnt[x]++;
    }
    for (auto &[v, c] : cnt) cout << v << ' ' << c << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-KTH-DISTINCT', title: '去重第 k 小', difficulty: 41, score: 20,
    description: '**题型**：排序去重 + 查询\n\n给定 n 个整数，先去重，再回答 q 次询问：去重后第 k 小的数是多少（k 从 1 开始）？若 k 超过去重后的个数，输出 -1。\n\n**样例说明**：去重后为 1 3 5，第 2 小是 3，第 4 小越界输出 -1。',
    inputFormat: '第一行两个整数 n q。第二行 n 个整数。接下来 q 行，每行一个整数 k。',
    outputFormat: '共 q 行，第 k 小的数或 -1。',
    hint: '排序后相邻去重得到有序唯一序列，再直接按位置取值。',
    starter: 'n, q = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '排序去重得到唯一有序数组，按 k 直接取值。',
    complexity: 'O(n log n + q)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ q ≤ 100，|数值| ≤ 1000，1 ≤ k ≤ 10^9',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ q ≤ 200000，|数值| ≤ 10^9，1 ≤ k ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5 3\n1 3 1 5 3\n2\n4\n1\n' },
      { input: '1 2\n9\n1\n2\n' },
      { input: '4 1\n-2 -2 -2 -2\n1\n' },
      { input: '6 4\n5 4 3 2 1 5\n1\n3\n5\n6\n' },
      { input: '5 2\n0 0 -1 1 0\n2\n3\n' },
      { input: '8 3\n-1000000000 1000000000 0 0 -1000000000 7 7 1000000000\n2\n4\n8\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    a = sorted(set(int(x) for x in data[2:2 + n]))
    out = []
    for i in range(q):
        k = int(data[2 + n + i])
        out.append(str(a[k - 1]) if k <= len(a) else '-1')
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static long long a[200005];

static int cmp(const void *x, const void *y) {
    long long p = *(const long long *)x, q = *(const long long *)y;
    return p < q ? -1 : p > q;
}

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    qsort(a, n, sizeof(long long), cmp);
    int m = 0;
    for (int i = 0; i < n; i++) {
        if (i == 0 || a[i] != a[i - 1]) a[m++] = a[i];
    }
    while (q--) {
        long long k;
        scanf("%lld", &k);
        if (k <= m) printf("%lld\\n", a[k - 1]);
        else printf("-1\\n");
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
    sort(a.begin(), a.end());
    a.erase(unique(a.begin(), a.end()), a.end());
    while (q--) {
        long long k;
        cin >> k;
        if (k <= (long long)a.size()) cout << a[k - 1] << '\\n';
        else cout << -1 << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'STL-FOLLOW-CIRCLE', title: '关注关系', difficulty: 47, score: 25,
    description: '**题型**：集合维护\n\n社交平台上 id 为 1..U 的用户可以互相关注。处理 m 条操作：\n- `1 a b`：a 关注 b（已在关注则忽略）；\n- `2 a b`：a 取消关注 b（未关注则忽略）；\n- `3 a b`：输出 a 与 b 共同关注的人数（两人都关注的人的个数）。\n\n**样例说明**：两人都关注了 4 号，共同关注 1 人。',
    inputFormat: '第一行两个整数 U m。接下来 m 行，每行「1 a b」「2 a b」或「3 a b」。',
    outputFormat: '对每条操作 3 输出一行共同关注人数。',
    hint: '给每个用户一个集合存关注列表；求共同关注时遍历其中较小的那个集合查另一个。',
    starter: 'U, m = map(int, input().split())\nfrom collections import defaultdict\nfollows = defaultdict(set)\n',
    idea: '每个用户维护一个关注集合，操作 1/2 增删，操作 3 遍历较小集合统计交集大小。',
    complexity: 'O(总操作规模 × 单用户关注数)',
    basic: '保证 1 ≤ U ≤ 20，1 ≤ m ≤ 50，其中操作 3 不超过 10 条',
    full: '保证 1 ≤ U ≤ 1000，1 ≤ m ≤ 100000，其中操作 3 不超过 2000 条，a ≠ b',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '5 5\n1 1 4\n1 2 4\n1 2 5\n3 1 2\n3 1 3\n' },
      { input: '3 3\n1 1 2\n2 1 2\n3 1 2\n' },
      { input: '10 6\n1 1 2\n1 1 2\n1 1 3\n1 2 3\n3 1 2\n3 2 1\n' },
      { input: '4 8\n1 1 2\n1 1 3\n1 1 4\n1 2 3\n1 2 4\n3 1 2\n2 1 4\n3 1 2\n' },
      { input: '1000 6\n1 999 1000\n1 999 5\n1 1000 5\n3 999 1000\n2 999 5\n3 999 1000\n' },
      { input: '1000 8\n1 1 2\n1 1 3\n1 2 3\n1 2 4\n1 3 4\n3 1 2\n3 2 3\n3 1 3\n' },
      { input: '1000 7\n1 5 6\n1 5 7\n1 5 8\n1 6 7\n3 5 6\n2 5 6\n3 5 6\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    m = int(data[1])
    follows = {}
    out = []
    idx = 2
    for _ in range(m):
        op = int(data[idx]); a = int(data[idx + 1]); b = int(data[idx + 2])
        idx += 3
        sa = follows.setdefault(a, set())
        if op == 1:
            sa.add(b)
        elif op == 2:
            sa.discard(b)
        else:
            sb = follows.get(b, ())
            small, big = (sa, sb) if len(sa) <= len(sb) else (sb, sa)
            out.append(str(sum(1 for x in small if x in big)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <string.h>

static unsigned char follow[1001][1001];

int main(void) {
    int U, m;
    if (scanf("%d %d", &U, &m) != 2) return 0;
    while (m--) {
        int op, a, b;
        scanf("%d %d %d", &op, &a, &b);
        if (op == 1) follow[a][b] = 1;
        else if (op == 2) follow[a][b] = 0;
        else {
            int common = 0;
            for (int v = 1; v <= U; v++) common += follow[a][v] & follow[b][v];
            printf("%d\\n", common);
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int U, m;
    cin >> U >> m;
    vector<set<int>> follows(U + 1);
    while (m--) {
        int op, a, b;
        cin >> op >> a >> b;
        if (op == 1) follows[a].insert(b);
        else if (op == 2) follows[a].erase(b);
        else {
            const auto &sa = follows[a], &sb = follows[b];
            const auto &small = sa.size() <= sb.size() ? sa : sb;
            const auto &big = sa.size() <= sb.size() ? sb : sa;
            long long common = 0;
            for (int x : small) if (big.count(x)) common++;
            cout << common << '\\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'STL-TOPK-WORDS', title: '热搜词', difficulty: 44, score: 20,
    description: '**题型**：堆 / 多键排序\n\n统计 n 个单词的出现次数，输出出现次数最多的前 k 个；次数相同的按字典序升序。每行输出「单词 次数」。若不同单词不足 k 个，有多少输出多少。\n\n**样例说明**：apple 与 cat 都出现 2 次，apple 字典序在前。',
    inputFormat: '第一行两个整数 n k。第二行 n 个小写单词。',
    outputFormat: '最多 k 行，每行「单词 次数」。',
    hint: '映射计数后把 (次数, 单词) 放进堆或多键排序：次数降序、单词升序。',
    starter: 'n, k = map(int, input().split())\nwords = input().split()\nfrom collections import Counter\n',
    idea: '映射计数后按 (次数降序, 单词升序) 排序取前 k 个。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ k ≤ n，单词长度不超过 10',
    full: '保证 1 ≤ n ≤ 100000，1 ≤ k ≤ n，单词长度不超过 20，不同单词不超过 10000',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '6 2\napple banana apple cat banana cherry\n' },
      { input: '3 3\nx y z\n' },
      { input: '5 1\nok ok ok no way\n' },
      { input: '7 3\nb a b a c a c\n' },
      { input: '4 10\nhi hi hi hi\n' },
      { input: '10 4\ndog cat dog bird cat dog ant bird ant dog\n' },
    ],
    python: `import sys
from collections import Counter

def main():
    data = sys.stdin.buffer.read().split()
    n, k = int(data[0]), int(data[1])
    cnt = Counter(x.decode() for x in data[2:2 + n])
    ranked = sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0]))[:k]
    sys.stdout.write(''.join(w + ' ' + str(c) + '\\n' for w, c in ranked))

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static char words[100005][24];

typedef struct { char w[24]; int cnt; } Item;

static int cmpStr(const void *a, const void *b) {
    return strcmp((const char *)a, (const char *)b);
}

static int cmpItem(const void *a, const void *b) {
    const Item *x = a, *y = b;
    if (x->cnt != y->cnt) return y->cnt - x->cnt;
    return strcmp(x->w, y->w);
}

int main(void) {
    int n, k;
    if (scanf("%d %d", &n, &k) != 2) return 0;
    for (int i = 0; i < n; i++) scanf("%23s", words[i]);
    qsort(words, n, sizeof(words[0]), cmpStr);
    static Item items[10005];
    int m = 0;
    for (int i = 0; i < n;) {
        int j = i;
        while (j < n && strcmp(words[j], words[i]) == 0) j++;
        strcpy(items[m].w, words[i]);
        items[m].cnt = j - i;
        m++;
        i = j;
    }
    qsort(items, m, sizeof(Item), cmpItem);
    int limit = k < m ? k : m;
    for (int i = 0; i < limit; i++) printf("%s %d\\n", items[i].w, items[i].cnt);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, k;
    cin >> n >> k;
    map<string, int> cnt;
    string w;
    for (int i = 0; i < n; i++) { cin >> w; cnt[w]++; }
    vector<pair<int, string>> ranked;
    for (auto &[word, c] : cnt) ranked.emplace_back(-c, word);
    sort(ranked.begin(), ranked.end());
    int limit = min(k, (int)ranked.size());
    for (int i = 0; i < limit; i++) cout << ranked[i].second << ' ' << -ranked[i].first << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-MEETING-ROOMS', title: '会议室安排', difficulty: 46, score: 25,
    description: '**题型**：扫描 + 堆\n\nn 个会议，第 i 个在时刻 s_i 开始、e_i 结束（s_i < e_i）。一个房间在结束时刻可以立刻开始另一个会议。求最少需要多少个会议室。\n\n**样例说明**：会议 (1,4) 与 (2,5) 重叠，(5,7) 在 5 时刻复用房间，答案为 2。',
    inputFormat: '第一行一个整数 n。接下来 n 行，每行两个整数 s e。',
    outputFormat: '一行，最少的会议室数量。',
    hint: '开始时刻排序后逐个安排：有房间在当前开始时刻前已空闲就复用，否则加房间；堆里存各房间的释放时刻。',
    starter: 'n = int(input())\nimport heapq\n',
    idea: '按开始时刻排序，用最小堆维护各房间的释放时刻；能复用就弹出，否则计数加一。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，0 ≤ s < e ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，0 ≤ s < e ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n1 4\n2 5\n5 7\n' },
      { input: '1\n0 9\n' },
      { input: '2\n1 2\n2 3\n' },
      { input: '4\n1 3\n2 5\n4 7\n6 8\n' },
      { input: '3\n5 6\n5 6\n5 6\n' },
      { input: '7\n1 10\n2 3\n3 4\n4 5\n9 20\n20 21\n21 22\n' },
    ],
    python: `import sys, heapq

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    meetings = sorted((int(data[2 * i + 1]), int(data[2 * i + 2])) for i in range(n))
    rooms = []
    count = 0
    for s, e in meetings:
        if rooms and rooms[0] <= s:
            heapq.heapreplace(rooms, e)
        else:
            count += 1
            heapq.heappush(rooms, e)
    print(count)

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

typedef struct { long long s, e; } Meet;

static int cmp(const void *a, const void *b) {
    const Meet *x = a, *y = b;
    return x->s < y->s ? -1 : x->s > y->s;
}

static long long heap[200005];
static int size = 0;

static void push(long long v) {
    int i = ++size;
    heap[i] = v;
    while (i > 1 && heap[i >> 1] > heap[i]) {
        long long t = heap[i]; heap[i] = heap[i >> 1]; heap[i >> 1] = t;
        i >>= 1;
    }
}

static long long pop(void) {
    long long top = heap[1];
    heap[1] = heap[size--];
    int i = 1;
    for (;;) {
        int l = i << 1, r = l + 1, small = i;
        if (l <= size && heap[l] < heap[small]) small = l;
        if (r <= size && heap[r] < heap[small]) small = r;
        if (small == i) break;
        long long t = heap[i]; heap[i] = heap[small]; heap[small] = t;
        i = small;
    }
    return top;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    static Meet meets[200005];
    for (int i = 0; i < n; i++) scanf("%lld %lld", &meets[i].s, &meets[i].e);
    qsort(meets, n, sizeof(Meet), cmp);
    int count = 0;
    for (int i = 0; i < n; i++) {
        if (size && heap[1] <= meets[i].s) pop();
        else count++;
        push(meets[i].e);
    }
    printf("%d\\n", count);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<pair<long long, long long>> meets(n);
    for (auto &[s, e] : meets) cin >> s >> e;
    sort(meets.begin(), meets.end());
    priority_queue<long long, vector<long long>, greater<long long>> rooms;
    int count = 0;
    for (auto &[s, e] : meets) {
        if (!rooms.empty() && rooms.top() <= s) {
            rooms.pop();
            rooms.push(e);
        } else {
            count++;
            rooms.push(e);
        }
    }
    cout << count << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-RANGE-COUNT', title: '值域计数', difficulty: 48, score: 25,
    description: '**题型**：二分计数\n\n给定一个非递减整数序列，回答 q 次询问：值落在闭区间 [l, r] 里的元素有多少个？\n\n**样例说明**：序列 1 2 2 4 6，区间 [2, 4] 内有 2、2、4 共 3 个。',
    inputFormat: '第一行一个整数 n。第二行 n 个非递减整数。第三行一个整数 q。接下来 q 行，每行两个整数 l r。',
    outputFormat: '共 q 行，每行一个计数。',
    hint: '答案 = 第一个大于 r 的下标 − 第一个大于等于 l 的下标，两次二分即可。',
    starter: 'import bisect\nn = int(input())\na = list(map(int, input().split()))\n',
    idea: '两次二分：bisect_right(r) − bisect_left(l) 即为区间计数。',
    complexity: 'O((n + q) log n)',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ q ≤ 100，|l| ≤ |r| ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，1 ≤ q ≤ 200000，|l| ≤ |r| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5 2\n1 2 2 4 6\n2 4\n7 9\n' },
      { input: '1 1\n5\n5 5\n' },
      { input: '4 2\n-3 -3 0 7\n-3 -3\n-1 1\n' },
      { input: '6 3\n1 1 1 1 1 1\n1 1\n0 2\n2 3\n' },
      { input: '5 2\n-10 -5 0 5 10\n-6 -4\n-5 5\n' },
      { input: '6 2\n-1000000000 0 0 999 99999999 1000000000\n0 999\n-999999999 999999999\n' },
    ],
    python: `import sys, bisect

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    q = int(data[1])
    a = [int(x) for x in data[2:2 + n]]
    out = []
    idx = 2 + n
    for _ in range(q):
        l = int(data[idx]); r = int(data[idx + 1])
        idx += 2
        out.append(str(bisect.bisect_right(a, r) - bisect.bisect_left(a, l)))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static long long a[200005];

static int lowerBound(long long *arr, int n, long long x) {
    int lo = 0, hi = n;
    while (lo < hi) {
        int mid = (lo + hi) >> 1;
        if (arr[mid] < x) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

static int upperBound(long long *arr, int n, long long x) {
    int lo = 0, hi = n;
    while (lo < hi) {
        int mid = (lo + hi) >> 1;
        if (arr[mid] <= x) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    while (q--) {
        long long l, r;
        scanf("%lld %lld", &l, &r);
        printf("%d\\n", upperBound(a, n, r) - lowerBound(a, n, l));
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
        long long l, r;
        cin >> l >> r;
        cout << upper_bound(a.begin(), a.end(), r) - lower_bound(a.begin(), a.end(), l) << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'STL-ANAGRAM-GROUP', title: '异位词分组', difficulty: 50, score: 25,
    description: '**题型**：映射分组\n\n字母重排后完全相同的单词互为「异位词」。把 n 个单词分组：同一组内单词排序后的字母完全一致。按每组第一个单词在输入中出现的顺序输出各组；每组占一行，组内单词按输入顺序排列，用空格分隔。\n\n**样例说明**：eat/tea/ate 一组，tan/nat 一组，bat 一组。',
    inputFormat: '第一行一个整数 n。第二行 n 个小写单词。',
    outputFormat: '每组一行，单词之间用一个空格分隔。',
    hint: '给每个单词算「字母签名」（26 个字母的计数），签名相同的归为一组；组间顺序按首次出现。',
    starter: 'n = int(input())\nwords = input().split()\n',
    idea: '为每个单词计算 26 字母计数签名，用映射把签名相同的单词串起来，按首次出现顺序输出。',
    complexity: 'O(n × L)',
    basic: '保证 1 ≤ n ≤ 50，单词由小写字母组成且长度不超过 10',
    full: '保证 1 ≤ n ≤ 2000，单词由小写字母组成且长度不超过 20',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '6\neat tea tan ate nat bat\n' },
      { input: '1\nsolo\n' },
      { input: '3\na a a\n' },
      { input: '4\nab ba abc cab\n' },
      { input: '5\nq p q p q\n' },
      { input: '8\nlisten silent enlist google gogole inlets tangle gentle\n' },
    ],
    python: `import sys
from collections import Counter

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    words = [x.decode() for x in data[1:1 + n]]
    groups = {}
    order = []
    for w in words:
        key = ''.join(sorted(w))
        if key not in groups:
            groups[key] = []
            order.append(key)
        groups[key].append(w)
    sys.stdout.write(''.join(' '.join(groups[key]) + '\\n' for key in order))

main()`,
    c: `#include <stdio.h>
#include <string.h>

static char words[2005][24];
static int groupSig[2005][26];
static int head[2005], nxt[2005], groupCount = 0;

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) {
        scanf("%23s", words[i]);
        int sig[26] = {0};
        for (int p = 0; words[i][p]; p++) sig[words[i][p] - 'a']++;
        int g = -1;
        for (int t = 0; t < groupCount && g < 0; t++) {
            int same = 1;
            for (int c = 0; c < 26; c++) {
                if (groupSig[t][c] != sig[c]) { same = 0; break; }
            }
            if (same) g = t;
        }
        if (g < 0) {
            g = groupCount;
            for (int c = 0; c < 26; c++) groupSig[g][c] = sig[c];
            head[g] = -1;
            groupCount++;
        }
        nxt[i] = -1;
        if (head[g] < 0) head[g] = i;
        else {
            int cur = head[g];
            while (nxt[cur] >= 0) cur = nxt[cur];
            nxt[cur] = i;
        }
    }
    for (int g = 0; g < groupCount; g++) {
        int cur = head[g], first = 1;
        while (cur >= 0) {
            if (!first) putchar(' ');
            fputs(words[cur], stdout);
            first = 0;
            cur = nxt[cur];
        }
        putchar('\\n');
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
    map<string, pair<vector<string>, int>> groups;
    vector<string> words(n);
    int seq = 0;
    for (int i = 0; i < n; i++) {
        cin >> words[i];
        string key = words[i];
        sort(key.begin(), key.end());
        auto it = groups.find(key);
        if (it == groups.end()) groups[key] = {{words[i]}, seq++};
        else it->second.first.push_back(words[i]);
    }
    vector<pair<int, vector<string>>> ordered;
    for (auto &[key, value] : groups) ordered.emplace_back(value.second, value.first);
    sort(ordered.begin(), ordered.end());
    for (auto &[seqId, list] : ordered) {
        for (int i = 0; i < (int)list.size(); i++) {
            if (i) cout << ' ';
            cout << list[i];
        }
        cout << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'STL-THREE-KEY-SORT', title: '三键排序', difficulty: 52, score: 25,
    description: '**题型**：多键排序\n\nn 条记录各有三个整数 a、b、c。排序规则：a 升序；a 相同时 b 降序；a、b 都相同时 c 升序。输出排序后的记录。\n\n**样例说明**：两条 (1,5,9) 与 (1,7,0)，b 大的 (1,7,0) 在前。',
    inputFormat: '第一行一个整数 n。接下来 n 行，每行三个整数 a b c。',
    outputFormat: '共 n 行，每行「a b c」，按规则排序。',
    hint: '比较函数依次比较三个键；语言自带的 sort 传自定义比较器即可。',
    starter: 'n = int(input())\nrows = []\nfor _ in range(n):\n    a, b, c = map(int, input().split())\n    rows.append((a, b, c))\n',
    idea: '自定义比较器：a 升序，b 降序，c 升序。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，|a|, |b|, |c| ≤ 100',
    full: '保证 1 ≤ n ≤ 100000，|a|, |b|, |c| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n1 5 9\n1 7 0\n2 1 1\n' },
      { input: '1\n-1 -2 -3\n' },
      { input: '4\n0 0 1\n0 0 0\n0 1 5\n0 1 3\n' },
      { input: '5\n-9 9 9\n-9 9 8\n-9 8 100\n8 8 8\n8 8 7\n' },
      { input: '3\n1000000000 -1000000000 0\n-1000000000 0 1000000000\n1000000000 -1000000000 1\n' },
      { input: '6\n2 2 2\n1 1 1\n3 3 3\n1 2 3\n1 2 2\n2 1 1\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    rows = []
    idx = 1
    for _ in range(n):
        a, b, c = int(data[idx]), int(data[idx + 1]), int(data[idx + 2])
        idx += 3
        rows.append((a, -b, c))
    rows.sort()
    out = []
    for a, nb, c in rows:
        out.append(f'{a} {-nb} {c}')
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

typedef struct { long long a, b, c; } Row;

static int cmp(const void *x, const void *y) {
    const Row *p = x, *q = y;
    if (p->a != q->a) return p->a < q->a ? -1 : 1;
    if (p->b != q->b) return p->b > q->b ? -1 : 1;
    if (p->c != q->c) return p->c < q->c ? -1 : 1;
    return 0;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    static Row rows[100005];
    for (int i = 0; i < n; i++) scanf("%lld %lld %lld", &rows[i].a, &rows[i].b, &rows[i].c);
    qsort(rows, n, sizeof(Row), cmp);
    for (int i = 0; i < n; i++) printf("%lld %lld %lld\\n", rows[i].a, rows[i].b, rows[i].c);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<array<long long, 3>> rows(n);
    for (auto &[a, b, c] : rows) cin >> a >> b >> c;
    sort(rows.begin(), rows.end(), [](const auto &x, const auto &y) {
        if (x[0] != y[0]) return x[0] < y[0];
        if (x[1] != y[1]) return x[1] > y[1];
        return x[2] < y[2];
    });
    for (auto &[a, b, c] : rows) cout << a << ' ' << b << ' ' << c << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-K-LISTS-MERGE', title: 'k 路合并', difficulty: 54, score: 25,
    description: '**题型**：堆归并\n\nk 个已按升序排好的列表，把它们合并成一个升序列表输出。\n\n**样例说明**：三个列表合并后为 1 2 3 4 5 6 7。',
    inputFormat: '第一行一个整数 k。接下来 k 段，每段第一行一个整数 len，第二行 len 个升序整数。',
    outputFormat: '一行，合并后的升序序列，空格分隔；若没有任何元素输出 EMPTY。',
    hint: '每个列表当前最小的元素放进最小堆，弹出后补充该列表的下一个元素。',
    starter: 'k = int(input())\nimport heapq\nheap = []\n',
    idea: '最小堆维护 k 个指针指向的当前元素，每次弹出全局最小并补充对应列表的下一个元素。',
    complexity: 'O(S log k)，S 为元素总数',
    basic: '保证 1 ≤ k ≤ 5，每段 0 ≤ len ≤ 50，元素绝对值 ≤ 1000，总元素数 ≥ 1',
    full: '保证 1 ≤ k ≤ 100，每段 0 ≤ len ≤ 5000，元素绝对值 ≤ 10^9，总元素数不超过 200000 且 ≥ 1',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n2\n1 4\n2\n2 5\n3\n3 6 7\n' },
      { input: '2\n0\n\n1\n9\n' },
      { input: '1\n3\n5 5 5\n' },
      { input: '3\n1\n-5\n1\n0\n1\n5\n' },
      { input: '2\n3\n1 3 5\n3\n2 4 6\n' },
      { input: '4\n2\n1 1\n2\n1 1\n1\n1\n1\n2\n' },
    ],
    python: `import sys, heapq

def main():
    data = sys.stdin.buffer.read().split()
    idx = 0
    k = int(data[idx]); idx += 1
    heap = []
    for i in range(k):
        length = int(data[idx]); idx += 1
        for j in range(length):
            heapq.heappush(heap, (int(data[idx]), i))
            idx += 1
    if not heap:
        print('EMPTY')
        return
    out = []
    while heap:
        out.append(str(heapq.heappop(heap)[0]))
    print(' '.join(out))

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

int main(void) {
    int k;
    if (scanf("%d", &k) != 1) return 0;
    static long long *lists[105];
    static int lens[105], pos[105];
    long long total = 0;
    for (int i = 0; i < k; i++) {
        scanf("%d", &lens[i]);
        lists[i] = malloc(sizeof(long long) * (lens[i] ? lens[i] : 1));
        for (int j = 0; j < lens[i]; j++) scanf("%lld", &lists[i][j]);
        pos[i] = 0;
        total += lens[i];
    }
    if (!total) { printf("EMPTY\\n"); return 0; }
    for (long long step = 0; step < total; step++) {
        int best = -1;
        for (int i = 0; i < k; i++) {
            if (pos[i] < lens[i] && (best < 0 || lists[i][pos[i]] < lists[best][pos[best]])) best = i;
        }
        printf("%lld%c", lists[best][pos[best]++], step + 1 == total ? '\\n' : ' ');
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int k;
    cin >> k;
    priority_queue<tuple<long long, int, int>, vector<tuple<long long, int, int>>, greater<>> heap;
    vector<vector<long long>> lists(k);
    for (int i = 0; i < k; i++) {
        int len;
        cin >> len;
        lists[i].resize(len);
        for (int j = 0; j < len; j++) {
            cin >> lists[i][j];
            heap.emplace(lists[i][j], i, j);
        }
    }
    if (heap.empty()) { cout << "EMPTY\\n"; return 0; }
    vector<long long> out;
    while (!heap.empty()) {
        auto [v, i, j] = heap.top();
        heap.pop();
        out.push_back(v);
    }
    for (int i = 0; i < (int)out.size(); i++) cout << out[i] << " \\n"[i + 1 == (int)out.size()];
    return 0;
}`,
  },
  {
    code: 'STL-NEXT-PERMUTATION', title: '下一个排列', difficulty: 56, score: 25,
    description: '**题型**：排列变换\n\n给定 1..n 的一个排列，输出字典序的下一个排列；如果它已经是最大排列，则输出最小的排列。\n\n**样例说明**：1 3 2 的下一个排列是 2 1 3；3 2 1 的下一个是 1 2 3。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数，是 1..n 的一个排列。',
    outputFormat: '一行 n 个整数，空格分隔，为下一个排列。',
    hint: '从右往左找第一个下降的位置，与其后方最小的更大元素交换，再把后缀反转成升序。',
    starter: 'n = int(input())\np = list(map(int, input().split()))\n',
    idea: '标准 next_permutation：从右往左找第一个 p[i] < p[i+1]，交换 p[i] 与后缀中大于它的最小元素，再反转后缀。',
    complexity: 'O(n)',
    basic: '保证 1 ≤ n ≤ 8',
    full: '保证 1 ≤ n ≤ 8',
    basicWeight: 40,
    fullCount: 2,
    tests: [
      { input: '3\n1 3 2\n' },
      { input: '3\n3 2 1\n' },
      { input: '1\n1\n' },
      { input: '2\n2 1\n' },
      { input: '4\n1 4 3 2\n' },
      { input: '4\n2 4 3 1\n' },
      { input: '5\n3 5 4 2 1\n' },
      { input: '8\n8 7 6 5 4 3 2 1\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    p = [int(x) for x in data[1:1 + n]]
    i = n - 2
    while i >= 0 and p[i] >= p[i + 1]:
        i -= 1
    if i < 0:
        p.reverse()
    else:
        j = n - 1
        while p[j] <= p[i]:
            j -= 1
        p[i], p[j] = p[j], p[i]
        p[i + 1:] = reversed(p[i + 1:])
    print(' '.join(map(str, p)))

main()`,
    c: `#include <stdio.h>

static int p[10];

static void swap(int i, int j) { int t = p[i]; p[i] = p[j]; p[j] = t; }

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%d", &p[i]);
    int i = n - 2;
    while (i >= 0 && p[i] >= p[i + 1]) i--;
    if (i < 0) {
        for (int l = 0, r = n - 1; l < r; l++, r--) swap(l, r);
    } else {
        int j = n - 1;
        while (p[j] <= p[i]) j--;
        swap(i, j);
        for (int l = i + 1, r = n - 1; l < r; l++, r--) swap(l, r);
    }
    for (int k = 0; k < n; k++) printf("%d%c", p[k], k + 1 == n ? '\\n' : ' ');
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<int> p(n);
    for (auto &v : p) cin >> v;
    // next_permutation 失败时会自动把序列排成最小排列，无需再反转
    next_permutation(p.begin(), p.end());
    for (int i = 0; i < n; i++) cout << p[i] << " \\n"[i + 1 == n];
    return 0;
}`,
  },
  {
    code: 'STL-PRINTER', title: '打印队列', difficulty: 58, score: 25,
    description: '**题型**：队列模拟\n\n打印机前有 n 个任务排成一队，第 i 个任务优先级为 p_i（输入顺序即初始队序，从 1 开始编号）。打印规则：每次看队首任务，如果它的优先级不小于队列中其他任何任务，就打印它；否则把它移到队尾。输出所有任务被打印的编号顺序。\n\n**样例说明**：优先级为 1 3 2 4 时，打印顺序是 4 2 3 1。',
    inputFormat: '第一行一个整数 n。第二行 n 个整数 p。',
    outputFormat: '一行，n 个编号按打印顺序输出，空格分隔。',
    hint: '队列里存编号，每次比较队首与队列中的最大优先级；移到队尾不改变优先级集合。',
    starter: 'from collections import deque\nn = int(input())\np = list(map(int, input().split()))\n',
    idea: '双端队列模拟：队首不是当前最大值就移到队尾，否则出队并记录编号。',
    complexity: 'O(n²)（n ≤ 2000）',
    basic: '保证 1 ≤ n ≤ 100，1 ≤ p ≤ 100',
    full: '保证 1 ≤ n ≤ 2000，1 ≤ p ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '4\n1 3 2 4\n' },
      { input: '1\n7\n' },
      { input: '2\n5 5\n' },
      { input: '3\n2 1 3\n' },
      { input: '5\n3 3 2 3 1\n' },
      { input: '6\n4 1 4 1 2 4\n' },
    ],
    python: `import sys
from collections import deque

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    tasks = deque((int(data[i + 1]), i + 1) for i in range(n))
    out = []
    while tasks:
        pri, idx = tasks[0]
        if any(t[0] > pri for t in tasks):
            tasks.rotate(-1)
        else:
            tasks.popleft()
            out.append(str(idx))
    print(' '.join(out))

main()`,
    c: `#include <stdio.h>

static long long pri[4005];
static int idxOf[4005];

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    int head = 0, tail = n;
    for (int i = 0; i < n; i++) {
        scanf("%lld", &pri[i]);
        idxOf[i] = i + 1;
    }
    int printed = 0;
    while (head < tail) {
        long long best = 0;
        for (int i = head; i < tail; i++) if (pri[i] > best) best = pri[i];
        if (pri[head] < best) {
            long long tp = pri[head]; int ti = idxOf[head];
            for (int i = head; i < tail - 1; i++) { pri[i] = pri[i + 1]; idxOf[i] = idxOf[i + 1]; }
            pri[tail - 1] = tp; idxOf[tail - 1] = ti;
        } else {
            printf("%d%c", idxOf[head], ++printed == n ? '\\n' : ' ');
            head++;
        }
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
    deque<pair<long long, int>> tasks;
    for (int i = 1; i <= n; i++) {
        long long p;
        cin >> p;
        tasks.emplace_back(p, i);
    }
    vector<int> order;
    while (!tasks.empty()) {
        long long best = 0;
        for (auto &[p, idx] : tasks) best = max(best, p);
        auto [p, idx] = tasks.front();
        tasks.pop_front();
        if (p < best) tasks.emplace_back(p, idx);
        else order.push_back(idx);
    }
    for (int i = 0; i < (int)order.size(); i++) cout << order[i] << " \\n"[i + 1 == (int)order.size()];
    return 0;
}`,
  },
  {
    code: 'STL-MULTISET-INTERSECT', title: '多重交集', difficulty: 61, score: 30,
    description: '**题型**：多重集合\n\n两个多重集合各有 n 个整数（同一集合内可能有重复值）。求它们的交集：每个值取两边出现次数的较小值，按值升序输出「值 个数」。\n若交集为空，输出 EMPTY。\n\n**样例说明**：值 2 两边各至少 2 个，输出「2 2」；值 5 只在一边，不输出。',
    inputFormat: '第一行一个整数 n。第二行集合 A 的 n 个整数，第三行集合 B 的 n 个整数。',
    outputFormat: '按值升序每行输出「值 个数」；为空输出一行 EMPTY。',
    hint: '两边分别计数（或排序后双指针），同一值取较小计数。',
    starter: 'n = int(input())\nfrom collections import Counter\n',
    idea: '分别统计两个多重集合的计数，对每个共同值取较小计数，按值升序输出。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，|值| ≤ 1000',
    full: '保证 1 ≤ n ≤ 200000，|值| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5\n1 2 2 3 5\n2 2 2 5 5\n' },
      { input: '2\n1 2\n3 4\n' },
      { input: '3\n7 7 7\n7 7 7\n' },
      { input: '4\n-1 -1 0 9\n-1 0 0 0\n' },
      { input: '3\n1000000000 1000000000 1\n1000000000 2 2\n' },
      { input: '6\n1 1 2 2 2 3\n1 2 2 2 2 9\n' },
    ],
    python: `import sys
from collections import Counter

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    ca = Counter(int(x) for x in data[1:1 + n])
    cb = Counter(int(x) for x in data[1 + n:1 + 2 * n])
    out = []
    for v in sorted(set(ca) & set(cb)):
        out.append(f'{v} {min(ca[v], cb[v])}')
    sys.stdout.write(('\\n'.join(out) if out else 'EMPTY') + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static long long x[200005], y[200005];

static int cmp(const void *p, const void *q) {
    long long a = *(const long long *)p, b = *(const long long *)q;
    return a < b ? -1 : a > b;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &x[i]);
    for (int i = 0; i < n; i++) scanf("%lld", &y[i]);
    qsort(x, n, sizeof(long long), cmp);
    qsort(y, n, sizeof(long long), cmp);
    int i = 0, j = 0, printed = 0;
    while (i < n && j < n) {
        if (x[i] == y[j]) {
            long long v = x[i];
            int ca = 0, cb = 0;
            while (i < n && x[i] == v) { ca++; i++; }
            while (j < n && y[j] == v) { cb++; j++; }
            printf("%lld %d\\n", v, ca < cb ? ca : cb);
            printed = 1;
        } else if (x[i] < y[j]) i++;
        else j++;
    }
    if (!printed) printf("EMPTY\\n");
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    map<long long, int> ca, cb;
    long long v;
    for (int i = 0; i < n; i++) { cin >> v; ca[v]++; }
    for (int i = 0; i < n; i++) { cin >> v; cb[v]++; }
    vector<pair<long long, int>> out;
    for (auto &[value, count] : ca) {
        if (cb.count(value)) out.emplace_back(value, min(count, cb[value]));
    }
    if (out.empty()) cout << "EMPTY\\n";
    else for (auto &[value, count] : out) cout << value << ' ' << count << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-LRU-CACHE', title: 'LRU 缓存', difficulty: 63, score: 30,
    description: '**题型**：设计模拟\n\n实现一个容量为 c 的 LRU（最近最少使用）缓存：\n- `put k v`：写入键 k 的值 v；若键已存在则更新值并视为刚使用；若不存在且缓存已满，先淘汰最久未使用的键；\n- `get k`：若键存在，输出其值并视为刚使用；否则输出 MISS。\n处理完所有操作后，按最近使用的顺序（最近使用的在前）输出缓存中所有键。\n\n**样例说明**：容量 2，put 1 后 put 2，get 1 把 1 提为最新，put 3 淘汰 2。',
    inputFormat: '第一行两个整数 c m。接下来 m 行，每行「put k v」或「get k」。',
    outputFormat: '对每个 get 输出一行（值或 MISS）；最后一行按最近使用顺序输出缓存键，空格分隔；缓存为空输出 EMPTY。',
    hint: 'Python 的 dict 按插入有序：命中时先取出再放回即可模拟「提到最新」；C 里手写双向链表 + 位置数组。',
    starter: 'c, m = map(int, input().split())\ncache = {}\n',
    idea: '有序字典/双向链表维护使用顺序：命中或更新就移到尾部（最新），淘汰时删头部（最旧）。',
    complexity: 'O(m)',
    basic: '保证 1 ≤ c ≤ 10，1 ≤ m ≤ 50，1 ≤ k ≤ 100，0 ≤ v ≤ 10^9',
    full: '保证 1 ≤ c ≤ 1000，1 ≤ m ≤ 200000，1 ≤ k ≤ 100000，0 ≤ v ≤ 10^9',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '2 6\nput 1 10\nput 2 20\nget 1\nput 3 30\nget 2\nget 3\n' },
      { input: '1 4\nput 5 1\nget 5\nput 6 2\nget 5\n' },
      { input: '2 3\nget 9\nput 9 8\nget 9\n' },
      { input: '3 7\nput 1 1\nput 2 2\nput 3 3\nget 1\nput 4 4\nget 2\nget 4\n' },
      { input: '2 8\nput 1 1\nput 2 2\nput 1 9\nget 1\nput 3 3\nget 2\nget 1\nget 3\n' },
      { input: '1 5\nput 100000 1\nget 100000\nput 999 2\nget 999\nget 100000\n' },
      { input: '3 9\nput 4 44\nput 5 55\nget 5\nput 6 66\nput 7 77\nget 4\nget 5\nget 6\nget 7\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    cap = int(data[0])
    m = int(data[1])
    cache = {}
    out = []
    idx = 2
    keys = 0
    for _ in range(m):
        op = data[idx].decode()
        idx += 1
        k = int(data[idx])
        idx += 1
        if op == 'put':
            v = int(data[idx])
            idx += 1
            if k in cache:
                cache.pop(k)
            elif len(cache) >= cap:
                cache.pop(next(iter(cache)))
            cache[k] = v
            keys = len(cache)
        else:
            if k in cache:
                v = cache.pop(k)
                cache[k] = v
                out.append(str(v))
            else:
                out.append('MISS')
    recents = list(cache.keys())[::-1]
    out.append(' '.join(map(str, recents)) if recents else 'EMPTY')
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAXKEY 100001

static long long value[MAXKEY];
static int prevN[MAXKEY], nextN[MAXKEY], present[MAXKEY];
static int head = -1, tail = -1, countN = 0, cap = 0;

static void detach(int k) {
    if (prevN[k] >= 0) nextN[prevN[k]] = nextN[k];
    else head = nextN[k];
    if (nextN[k] >= 0) prevN[nextN[k]] = prevN[k];
    else tail = prevN[k];
    countN--;
}

static void attachFront(int k) {
    prevN[k] = -1;
    nextN[k] = head;
    if (head >= 0) prevN[head] = k;
    head = k;
    if (tail < 0) tail = k;
    countN++;
}

int main(void) {
    int m;
    if (scanf("%d %d", &cap, &m) != 2) return 0;
    memset(present, 0, sizeof(present));
    char op[8];
    int printed = 0;
    while (m--) {
        scanf("%7s", op);
        long long k;
        scanf("%lld", &k);
        int key = (int)k;
        if (strcmp(op, "put") == 0) {
            long long v;
            scanf("%lld", &v);
            if (present[key]) {
                value[key] = v;
                detach(key);
                attachFront(key);
            } else {
                if (countN >= cap && tail >= 0) {
                    present[tail] = 0;
                    detach(tail);
                }
                present[key] = 1;
                value[key] = v;
                attachFront(key);
            }
        } else {
            if (present[key]) {
                printf("%lld\\n", value[key]);
                detach(key);
                attachFront(key);
            } else {
                printf("MISS\\n");
            }
            printed = 1;
        }
    }
    int cur = head;
    if (cur < 0) printf("EMPTY\\n");
    else {
        while (cur >= 0) {
            printf("%d%c", cur, nextN[cur] >= 0 ? ' ' : '\\n');
            cur = nextN[cur];
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int cap, m;
    cin >> cap >> m;
    list<long long> order;
    unordered_map<long long, pair<long long, list<long long>::iterator>> cache;
    string op;
    while (m--) {
        cin >> op;
        long long k;
        cin >> k;
        if (op == "put") {
            long long v;
            cin >> v;
            auto it = cache.find(k);
            if (it != cache.end()) {
                order.erase(it->second.second);
                cache.erase(it);
            } else if ((int)cache.size() >= cap) {
                cache.erase(order.back());
                order.pop_back();
            }
            order.push_front(k);
            cache[k] = {v, order.begin()};
        } else {
            auto it = cache.find(k);
            if (it != cache.end()) {
                cout << it->second.first << '\\n';
                order.erase(it->second.second);
                order.push_front(k);
                cache[k].second = order.begin();
            } else {
                cout << "MISS\\n";
            }
        }
    }
    if (order.empty()) cout << "EMPTY\\n";
    else {
        bool first = true;
        for (int key : order) {
            if (!first) cout << ' ';
            cout << key;
            first = false;
        }
        cout << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'STL-MEDIAN-QUERY', title: '区间中位数', difficulty: 65, score: 30,
    description: '**题型**：离线统计\n\n给定 n 个整数，回答 q 次询问：把区间 [l, r]（1 起，含端点）的数取出来排序，输出第 ⌈区间长度 / 2⌉ 小的数（下中位数）。\n\n**样例说明**：区间 [1,4] 排序后为 2 3 5 8，第 2 个是 3。',
    inputFormat: '第一行两个整数 n q。第二行 n 个整数。接下来 q 行，每行两个整数 l r。',
    outputFormat: '共 q 行，每行一个中位数。',
    hint: '每次询问取出区间排序后直接取位置即可；排序长度最大 1000，代价可以接受。',
    starter: 'n, q = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '每次询问取出区间元素排序，输出第 ⌈len/2⌉ 小。',
    complexity: 'O(q × n log n)',
    basic: '保证 1 ≤ n ≤ 50，1 ≤ q ≤ 50，|数值| ≤ 1000',
    full: '保证 1 ≤ n ≤ 1000，1 ≤ q ≤ 1000，|数值| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '4 2\n8 3 5 2\n1 4\n2 3\n' },
      { input: '1 1\n-7\n1 1\n' },
      { input: '5 3\n1 2 3 4 5\n1 5\n2 2\n4 5\n' },
      { input: '6 2\n9 1 9 1 9 1\n1 6\n2 4\n' },
      { input: '3 2\n-5 0 5\n1 2\n1 3\n' },
      { input: '4 1\n1000000000 -1000000000 0 123456789\n2 4\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    a = [int(x) for x in data[2:2 + n]]
    out = []
    idx = 2 + n
    for _ in range(q):
        l = int(data[idx]) - 1
        r = int(data[idx + 1])
        idx += 2
        seg = sorted(a[l:r])
        out.append(str(seg[(len(seg) + 1) // 2 - 1]))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static long long a[1005], seg[1005];

static int cmp(const void *x, const void *y) {
    long long p = *(const long long *)x, q = *(const long long *)y;
    return p < q ? -1 : p > q;
}

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    while (q--) {
        int l, r;
        scanf("%d %d", &l, &r);
        int len = r - l + 1;
        for (int i = 0; i < len; i++) seg[i] = a[l - 1 + i];
        qsort(seg, len, sizeof(long long), cmp);
        printf("%lld\\n", seg[(len + 1) / 2 - 1]);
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
        cin >> l >> r;
        vector<long long> seg(a.begin() + l - 1, a.begin() + r);
        sort(seg.begin(), seg.end());
        cout << seg[((int)seg.size() + 1) / 2 - 1] << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'STL-NEAREST-DIFF', title: '最接近查询', difficulty: 67, score: 30,
    description: '**题型**：有序集合维护\n\n初始集合为空。处理 n 条操作：\n- `add x`：把 x 加入集合（可重复，无输出）；\n- `ask x`：输出集合中与 x 不同的数与 x 的绝对差的最小值；若集合中没有与 x 不同的数（包括集合为空），输出 -1。\n\n**样例说明**：加入 5、7 后询问 6，与 5、7 的差都是 1，输出 1。',
    inputFormat: '第一行一个整数 n。接下来 n 行，每行「add x」或「ask x」。',
    outputFormat: '对每条 ask 输出一行结果。',
    hint: '维护有序数组，ask 时二分找插入位置，比较左右相邻元素；集合里可能有重复值，注意「不同」的判断。',
    starter: 'n = int(input())\nimport bisect\narr = []\n',
    idea: '有序数组二分定位，ask 时比较插入点两侧元素，并检查集合中是否存在与 x 相异的值。',
    complexity: 'O(n²)（n ≤ 5000）',
    basic: '保证 1 ≤ n ≤ 50，|x| ≤ 1000',
    full: '保证 1 ≤ n ≤ 5000，|x| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5\nadd 5\nadd 7\nask 6\nask 5\nask 100\n' },
      { input: '3\nask 1\nadd 4\nask 4\n' },
      { input: '5\nadd 3\nadd 3\nask 3\nadd 10\nask 3\n' },
      { input: '4\nadd -5\nask 0\nadd 5\nask 0\n' },
      { input: '6\nadd 1\nadd 3\nadd 3\nask 2\nask 3\nask 4\n' },
      { input: '7\nadd -1000000000\nadd 1000000000\nask 0\nadd 1\nask 2\nask -1000000000\nask 1000000000\n' },
    ],
    python: `import sys, bisect

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    arr = []
    out = []
    idx = 1
    for _ in range(n):
        op = data[idx].decode()
        x = int(data[idx + 1])
        idx += 2
        if op == 'add':
            bisect.insort(arr, x)
        else:
            pos = bisect.bisect_left(arr, x)
            up = pos
            while up < len(arr) and arr[up] == x:
                up += 1
            down = pos
            while down > 0 and arr[down - 1] == x:
                down -= 1
            best = -1
            if up < len(arr):
                best = arr[up] - x
            if down > 0:
                d = x - arr[down - 1]
                if best < 0 or d < best:
                    best = d
            out.append(str(best))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static long long arr[5005];
static int size = 0;

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    char op[8];
    while (n--) {
        scanf("%7s", op);
        long long x;
        scanf("%lld", &x);
        int lo = 0, hi = size;
        while (lo < hi) {
            int mid = (lo + hi) >> 1;
            if (arr[mid] < x) lo = mid + 1;
            else hi = mid;
        }
        if (op[0] == 'a' && op[1] == 'd') {
            for (int i = size; i > lo; i--) arr[i] = arr[i - 1];
            arr[lo] = x;
            size++;
        } else {
            int up = lo;
            while (up < size && arr[up] == x) up++;
            int down = lo;
            while (down > 0 && arr[down - 1] == x) down--;
            long long best = -1;
            if (up < size) best = arr[up] - x;
            if (down > 0) {
                long long d = x - arr[down - 1];
                if (best < 0 || d < best) best = d;
            }
            printf("%lld\\n", best);
        }
    }
    return 0;
}
`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    multiset<long long> bag;
    string op;
    while (n--) {
        cin >> op;
        long long x;
        cin >> x;
        if (op == "add") {
            bag.insert(x);
        } else {
            if (bag.empty()) { cout << -1 << '\\n'; continue; }
            auto it = bag.lower_bound(x);
            auto forward = it;
            while (forward != bag.end() && *forward == x) ++forward;
            long long best = -1;
            auto check = [&](long long v) {
                if (v == x) return;
                long long d = v > x ? v - x : x - v;
                if (best < 0 || d < best) best = d;
            };
            if (forward != bag.end()) check(*forward);
            if (it != bag.begin()) {
                auto backward = prev(it);
                while (backward != bag.begin() && *backward == x) --backward;
                if (*backward != x) check(*backward);
            }
            cout << best << '\\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'STL-ORDER-BOOK', title: '撮合订单', difficulty: 69, score: 30,
    description: '**题型**：撮合模拟\n\n交易所按时间顺序收到 n 条订单，每条为「B 价格 数量」（买入）或「S 价格 数量」（卖出）。规则：\n- 买单到达时，与卖盘上价格最低的卖单撮合；若价格相同时先撮合最早挂出的；成交价为卖单价格；\n- 卖单到达时，与买盘上价格最高的买单撮合；价格相同时先撮合最早的；成交价为买单价格；\n- 一次撮合成交数量为双方剩余数量的较小值，直到当前订单数量耗尽或对手盘不满足价格条件；\n- 每次成交输出一行「成交价 数量」；剩余数量进入对应买卖盘等待。\n\n**样例说明**：先挂卖 (10,5) 再来买单 (11,7)，以价 10 成交 5，剩余买量 7 挂入买盘。',
    inputFormat: '第一行一个整数 n。接下来 n 行，每行一个字符 B 或 S，加两个整数 价格 数量。',
    outputFormat: '每个成交事件一行「成交价 数量」；没有任何成交则输出 EMPTY。',
    hint: '卖盘用按价格升序（同价按时间）的队列，买盘用按价格降序（同价按时间）的队列；当前订单与队首比较价格条件。',
    starter: 'n = int(input())\nimport heapq\n',
    idea: '两个堆分别维护卖盘（价格升序、时间升序）与买盘（价格降序、时间升序），当前订单循环与对手堆顶撮合。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 50，1 ≤ 价格 ≤ 1000，1 ≤ 数量 ≤ 100',
    full: '保证 1 ≤ n ≤ 2000，1 ≤ 价格 ≤ 10^9，1 ≤ 数量 ≤ 10^6',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\nS 10 5\nB 11 7\nB 12 3\n' },
      { input: '2\nB 5 10\nS 6 10\n' },
      { input: '4\nS 10 5\nS 10 5\nB 10 8\nB 9 1\n' },
      { input: '3\nB 8 3\nS 8 3\nS 9 1\n' },
      { input: '5\nS 20 10\nS 15 10\nB 18 25\nB 14 5\nS 30 1\n' },
      { input: '6\nB 1000000000 1000000\nS 1 1000000\nS 1000000000 1000000\nB 1 1000000\nB 50 10\nS 60 10\n' },
    ],
    python: `import sys, heapq

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    sells = []
    buys = []
    trades = []
    idx = 1
    seq = 0
    for _ in range(n):
        side = data[idx].decode()
        price = int(data[idx + 1])
        qty = int(data[idx + 2])
        idx += 3
        seq += 1
        if side == 'B':
            while qty > 0 and sells and sells[0][0] <= price:
                sp, sseq, sqty = heapq.heappop(sells)
                deal = min(qty, sqty)
                trades.append((sp, deal))
                qty -= deal
                sqty -= deal
                if sqty > 0:
                    heapq.heappush(sells, (sp, sseq, sqty))
            if qty > 0:
                heapq.heappush(buys, (-price, seq, qty))
        else:
            while qty > 0 and buys and -buys[0][0] >= price:
                bp, bseq, bqty = heapq.heappop(buys)
                deal = min(qty, bqty)
                trades.append((-bp, deal))
                qty -= deal
                bqty -= deal
                if bqty > 0:
                    heapq.heappush(buys, (bp, bseq, bqty))
            if qty > 0:
                heapq.heappush(sells, (price, seq, qty))
    if trades:
        sys.stdout.write(''.join(f'{p} {q}\\n' for p, q in trades))
    else:
        print('EMPTY')

main()`,
    c: `#include <stdio.h>
#include <string.h>

typedef struct { long long price, seq, qty; } Order;

static Order sells[2005], buys[2005];
static int ns = 0, nb = 0;

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    int printed = 0;
    for (long long seq = 1; seq <= n; seq++) {
        char side[4];
        long long price, qty;
        scanf("%3s %lld %lld", side, &price, &qty);
        if (side[0] == 'B') {
            while (qty > 0 && ns > 0) {
                int best = 0;
                for (int i = 1; i < ns; i++) {
                    if (sells[i].price < sells[best].price ||
                        (sells[i].price == sells[best].price && sells[i].seq < sells[best].seq)) best = i;
                }
                if (sells[best].price > price) break;
                long long deal = qty < sells[best].qty ? qty : sells[best].qty;
                printf("%lld %lld\\n", sells[best].price, deal);
                printed = 1;
                qty -= deal;
                sells[best].qty -= deal;
                if (sells[best].qty == 0) sells[best] = sells[--ns];
            }
            if (qty > 0) { buys[nb].price = price; buys[nb].seq = seq; buys[nb].qty = qty; nb++; }
        } else {
            while (qty > 0 && nb > 0) {
                int best = 0;
                for (int i = 1; i < nb; i++) {
                    if (buys[i].price > buys[best].price ||
                        (buys[i].price == buys[best].price && buys[i].seq < buys[best].seq)) best = i;
                }
                if (buys[best].price < price) break;
                long long deal = qty < buys[best].qty ? qty : buys[best].qty;
                printf("%lld %lld\\n", buys[best].price, deal);
                printed = 1;
                qty -= deal;
                buys[best].qty -= deal;
                if (buys[best].qty == 0) buys[best] = buys[--nb];
            }
            if (qty > 0) { sells[ns].price = price; sells[ns].seq = seq; sells[ns].qty = qty; ns++; }
        }
    }
    if (!printed) printf("EMPTY\\n");
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    priority_queue<tuple<long long, long long, long long>> sells;
    priority_queue<tuple<long long, long long, long long>> buys;
    vector<pair<long long, long long>> trades;
    string side;
    long long price, qty;
    for (long long seq = 1; seq <= n; seq++) {
        cin >> side >> price >> qty;
        if (side == "B") {
            while (qty > 0 && !sells.empty()) {
                auto [sp, sseq, sqty] = sells.top();
                if (-sp > price) break;
                sells.pop();
                long long deal = min(qty, sqty);
                trades.emplace_back(-sp, deal);
                qty -= deal;
                sqty -= deal;
                if (sqty > 0) sells.emplace(sp, sseq, sqty);
            }
            if (qty > 0) buys.emplace(-price, seq, qty);
        } else {
            while (qty > 0 && !buys.empty()) {
                auto [bp, bseq, bqty] = buys.top();
                if (-bp < price) break;
                buys.pop();
                long long deal = min(qty, bqty);
                trades.emplace_back(-bp, deal);
                qty -= deal;
                bqty -= deal;
                if (bqty > 0) buys.emplace(bp, bseq, bqty);
            }
            if (qty > 0) sells.emplace(-price, seq, qty);
        }
    }
    if (trades.empty()) cout << "EMPTY\\n";
    else for (auto &[p, q] : trades) cout << p << ' ' << q << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-GRADE-HISTO', title: '分数直方图', difficulty: 61, score: 30,
    description: '**题型**：桶计数 + 中位数\n\n全班 n 个成绩（0～100 的整数）。输出：\n1. 十个分数段的计数，每段为一行「区间 计数」：0-9、10-19、…、80-89、90-100（最后一段含 100）；\n2. 中位数：把成绩升序排列后第 ⌊(n+1)/2⌋ 个。\n\n**样例说明**：五个成绩 55 60 72 88 95，各段计数如输出所示，中位数 72。',
    inputFormat: '第一行一个整数 n。第二行 n 个成绩。',
    outputFormat: '前 10 行为「区间 计数」（区间写作 0-9 等格式）；第 11 行输出「median 中位数」。',
    hint: '用 10 个桶计数；中位数排序后按位置取。',
    starter: 'n = int(input())\nscores = list(map(int, input().split()))\n',
    idea: '桶计数输出 10 段，排序后取第 ⌊(n+1)/2⌋ 个为中位数。',
    complexity: 'O(n log n)',
    basic: '保证 1 ≤ n ≤ 100，成绩为 0～100 的整数',
    full: '保证 1 ≤ n ≤ 200000，成绩为 0～100 的整数',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5\n55 60 72 88 95\n' },
      { input: '1\n0\n' },
      { input: '3\n100 100 90\n' },
      { input: '4\n1 21 41 61\n' },
      { input: '6\n0 10 20 30 40 50\n' },
      { input: '7\n5 15 25 35 45 55 100\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    scores = [int(x) for x in data[1:1 + n]]
    buckets = [0] * 10
    for s in scores:
        buckets[min(s // 10, 9)] += 1
    out = []
    for i in range(10):
        label = '90-100' if i == 9 else f'{i * 10}-{i * 10 + 9}'
        out.append(f'{label} {buckets[i]}')
    scores.sort()
    out.append('median ' + str(scores[(n + 1) // 2 - 1]))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

static int cmp(const void *a, const void *b) {
    return *(const int *)a - *(const int *)b;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    static int scores[200005];
    static int buckets[10] = {0};
    for (int i = 0; i < n; i++) {
        scanf("%d", &scores[i]);
        int b = scores[i] / 10;
        if (b > 9) b = 9;
        buckets[b]++;
    }
    for (int i = 0; i < 10; i++) {
        if (i == 9) printf("90-100 %d\\n", buckets[i]);
        else printf("%d-%d %d\\n", i * 10, i * 10 + 9, buckets[i]);
    }
    qsort(scores, n, sizeof(int), cmp);
    printf("median %d\\n", scores[(n + 1) / 2 - 1]);
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<int> scores(n);
    int buckets[10] = {0};
    for (auto &s : scores) {
        cin >> s;
        buckets[min(s / 10, 9)]++;
    }
    for (int i = 0; i < 10; i++) {
        if (i == 9) cout << "90-100 " << buckets[i] << '\\n';
        else cout << i * 10 << '-' << i * 10 + 9 << ' ' << buckets[i] << '\\n';
    }
    sort(scores.begin(), scores.end());
    cout << "median " << scores[(n + 1) / 2 - 1] << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-BOSS-STATS', title: '众数统计', difficulty: 74, score: 35,
    description: '**题型**：区间统计\n\n给定 n 个整数，回答 q 次询问：区间 [l, r]（1 起，含端点）中出现次数最多的数出现了多少次。\n\n**样例说明**：区间 [2,5] 内为 2 3 2 2，数 2 出现 3 次最多。',
    inputFormat: '第一行两个整数 n q。第二行 n 个整数。接下来 q 行，每行两个整数 l r。',
    outputFormat: '共 q 行，每行一个众数次数。',
    hint: '每次询问遍历区间，用「时间戳」数组计数避免清空；n、q 都不大，O(nq) 可以通过。',
    starter: 'n, q = map(int, input().split())\na = list(map(int, input().split()))\n',
    idea: '每次询问扫一遍区间，用标记数组（时间戳）统计出现次数取最大。',
    complexity: 'O(nq)',
    basic: '保证 1 ≤ n ≤ 50，1 ≤ q ≤ 50，|数值| ≤ 100',
    full: '保证 1 ≤ n ≤ 2000，1 ≤ q ≤ 2000，|数值| ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5 2\n1 2 3 2 2\n2 5\n1 3\n' },
      { input: '1 1\n9\n1 1\n' },
      { input: '4 2\n-1 -1 -1 5\n1 3\n3 4\n' },
      { input: '6 3\n4 4 5 5 5 6\n1 2\n3 5\n1 6\n' },
      { input: '3 1\n0 0 0\n1 3\n' },
      { input: '5 2\n-1000000000 7 7 -1000000000 7\n1 5\n2 4\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, q = int(data[0]), int(data[1])
    a = [int(x) for x in data[2:2 + n]]
    uniq = sorted(set(a))
    rankOf = {v: i for i, v in enumerate(uniq)}
    rank = [rankOf[v] for v in a]
    cnt = [0] * len(uniq)
    stamp = [0] * len(uniq)
    cur = 0
    out = []
    idx = 2 + n
    for _ in range(q):
        l = int(data[idx]) - 1
        r = int(data[idx + 1])
        idx += 2
        cur += 1
        best = 0
        for i in range(l, r):
            rk = rank[i]
            if stamp[rk] != cur:
                stamp[rk] = cur
                cnt[rk] = 0
            cnt[rk] += 1
            if cnt[rk] > best:
                best = cnt[rk]
        out.append(str(best))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

typedef struct { long long v; int idx; } Pair;

static Pair arr[2005];
static int cntOf[2005];
static long long stamp[2005];
static long long curStamp = 0;

static int cmp(const void *x, const void *y) {
    const Pair *p = x, *q = y;
    if (p->v != q->v) return p->v < q->v ? -1 : 1;
    return p->idx - q->idx;
}

int main(void) {
    int n, q;
    if (scanf("%d %d", &n, &q) != 2) return 0;
    for (int i = 0; i < n; i++) {
        scanf("%lld", &arr[i].v);
        arr[i].idx = i;
        stamp[i] = 0;
        cntOf[i] = 0;
    }
    /* 值可能很大：把值压缩成 0..n-1 的秩 */
    Pair sorted[2005];
    for (int i = 0; i < n; i++) sorted[i] = arr[i];
    qsort(sorted, n, sizeof(Pair), cmp);
    for (int i = 0; i < n; i++) {
        int lo = 0, hi = n;
        while (lo < hi) {
            int mid = (lo + hi) >> 1;
            if (sorted[mid].v < arr[i].v) lo = mid + 1;
            else hi = mid;
        }
        arr[i].idx = lo; /* 复用 idx 存值的秩 */
    }
    while (q--) {
        int l, r;
        scanf("%d %d", &l, &r);
        curStamp++;
        int best = 0;
        for (int i = l - 1; i < r; i++) {
            int rank = arr[i].idx;
            if (stamp[rank] != curStamp) { stamp[rank] = curStamp; cntOf[rank] = 0; }
            cntOf[rank]++;
            if (cntOf[rank] > best) best = cntOf[rank];
        }
        printf("%d\\n", best);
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
    vector<long long> sortedA = a;
    sort(sortedA.begin(), sortedA.end());
    sortedA.erase(unique(sortedA.begin(), sortedA.end()), sortedA.end());
    vector<int> rankOf(n);
    for (int i = 0; i < n; i++) {
        rankOf[i] = lower_bound(sortedA.begin(), sortedA.end(), a[i]) - sortedA.begin();
    }
    vector<int> cnt(sortedA.size(), 0), stamp(sortedA.size(), 0);
    while (q--) {
        int l, r;
        cin >> l >> r;
        int best = 0;
        for (int i = l - 1; i < r; i++) {
            int rank = rankOf[i];
            if (stamp[rank] != q) { stamp[rank] = q; cnt[rank] = 0; }
            best = max(best, ++cnt[rank]);
        }
        cout << best << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'STL-DYNAMIC-KTH', title: '动态第 k 小', difficulty: 77, score: 35,
    description: '**题型**：树状数组\n\n维护一个可重复的多重集合（初始为空），值域为 1..100000。处理 m 条操作：\n- `1 x`：加入一个 x（无输出）；\n- `2 x`：删除一个 x（不存在则忽略，无输出）；\n- `3 k`：输出当前第 k 小的数；若集合为空或 k 超过元素总数，输出 -1。\n\n**样例说明**：加入 5、3、5 后，第 1 小是 3，第 2 小是 5，第 4 小越界输出 -1。',
    inputFormat: '第一行一个整数 m。接下来 m 行，每行「1 x」「2 x」或「3 k」。',
    outputFormat: '对每条操作 3 输出一行结果。',
    hint: '树状数组按值域计数：插入 +1、删除 -1；第 k 小在树状数组上二分（倍增）。',
    starter: 'm = int(input())\nSIZE = 100000\n',
    idea: '树状数组维护值域计数，查询第 k 小时按二进制位从高到低走树。',
    complexity: 'O(m log V)',
    basic: '保证 1 ≤ m ≤ 50，1 ≤ x, k ≤ 100',
    full: '保证 1 ≤ m ≤ 200000，1 ≤ x ≤ 100000，1 ≤ k ≤ 10^9',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '7\n1 5\n1 3\n1 5\n3 1\n3 2\n3 4\n3 1\n' },
      { input: '4\n3 1\n1 2\n3 1\n3 2\n' },
      { input: '6\n1 4\n1 4\n2 4\n2 4\n2 4\n3 1\n' },
      { input: '8\n1 100000\n1 1\n3 1\n3 2\n2 1\n3 1\n3 2\n3 3\n' },
      { input: '9\n1 7\n1 7\n1 7\n2 7\n3 2\n1 2\n3 2\n3 3\n3 4\n' },
      { input: '10\n1 5\n1 6\n1 7\n2 6\n3 1\n3 2\n2 5\n3 1\n1 1\n3 3\n' },
      { input: '8\n1 99999\n1 100000\n3 1\n3 2\n2 100000\n3 2\n1 1\n3 3\n' },
    ],
    python: `import sys

SIZE = 100000
tree = [0] * (SIZE + 1)

def add(i, delta):
    while i <= SIZE:
        tree[i] += delta
        i += i & -i

def prefix(i):
    total = 0
    while i > 0:
        total += tree[i]
        i -= i & -i
    return total

def countOf(x):
    return prefix(x) - prefix(x - 1)

def kth(k):
    pos = 0
    log = 1 << 16
    while log:
        nxt = pos + log
        if nxt <= SIZE and tree[nxt] < k:
            pos = nxt
            k -= tree[nxt]
        log >>= 1
    return pos + 1

def main():
    data = sys.stdin.buffer.read().split()
    m = int(data[0])
    total = 0
    out = []
    idx = 1
    for _ in range(m):
        op = data[idx]
        x = int(data[idx + 1])
        idx += 2
        if op == b'1':
            add(x, 1)
            total += 1
        elif op == b'2':
            if countOf(x) > 0:
                add(x, -1)
                total -= 1
        else:
            out.append(str(kth(x)) if 1 <= x <= total else '-1')
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

#define SIZE 100000
static int tree[SIZE + 1];
static int present[SIZE + 1];
static long long total = 0;

static void add(int i, int delta) {
    for (; i <= SIZE; i += i & -i) tree[i] += delta;
}

static int countOf(int i) {
    int s = 0;
    for (; i > 0; i -= i & -i) s += tree[i];
    return s;
}

static int kth(long long k) {
    int pos = 0;
    for (int log = 1 << 16; log; log >>= 1) {
        if (pos + log <= SIZE && tree[pos + log] < k) {
            pos += log;
            k -= tree[pos];
        }
    }
    return pos + 1;
}

int main(void) {
    int m;
    if (scanf("%d", &m) != 1) return 0;
    while (m--) {
        int op;
        long long x;
        scanf("%d %lld", &op, &x);
        if (op == 1) {
            add((int)x, 1);
            present[x]++;
            total++;
        } else if (op == 2) {
            if (present[x] > 0) {
                add((int)x, -1);
                present[x]--;
                total--;
            }
        } else {
            if (x >= 1 && x <= total) printf("%d\\n", kth(x));
            else printf("-1\\n");
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

const int SIZE = 100000;
static int tree[SIZE + 1];
static int present_[SIZE + 1];
long long total = 0;

void add(int i, int delta) {
    for (; i <= SIZE; i += i & -i) tree[i] += delta;
}

int countOf(int i) {
    int s = 0;
    for (; i > 0; i -= i & -i) s += tree[i];
    return s;
}

int kth(long long k) {
    int pos = 0;
    for (int log = 1 << 16; log; log >>= 1) {
        if (pos + log <= SIZE && tree[pos + log] < k) {
            pos += log;
            k -= tree[pos];
        }
    }
    return pos + 1;
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int m;
    cin >> m;
    while (m--) {
        int op;
        long long x;
        cin >> op >> x;
        if (op == 1) {
            add((int)x, 1);
            present_[x]++;
            total++;
        } else if (op == 2) {
            if (present_[x] > 0) {
                add((int)x, -1);
                present_[x]--;
                total--;
            }
        } else {
            if (x >= 1 && x <= total) cout << kth(x) << '\\n';
            else cout << -1 << '\\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'STL-EVENT-MERGE', title: '事件日志合并', difficulty: 80, score: 40,
    description: '**题型**：多键归并\n\n两个系统各产生 n 条事件，每条包含时间 t、序号 s 与类型 c（0 或 1）。把两份日志合并成一条时间线：按时间升序，同一时刻 A 系统的事件排在 B 系统之前，同系统内按序号升序。\n输出合并后的每一行「t s c」，最后一行输出合并序列中相邻事件类型相同的最大连续长度（没有事件时输出 0）。\n\n**样例说明**：t=5 时 A 的 (5,2) 排在 B 的 (5,1) 之前。',
    inputFormat: '第一行一个整数 n。接下来 n 行每行两个整数 t s（A 系统）；再接下来 n 行每行两个整数 t s（B 系统）。',
    outputFormat: '合并后 2n 行「t s c」，A 系统事件的 c 为 0，B 系统为 1；最后一行输出最大连续相同类型长度（n = 0 时只输出 0）。',
    hint: '给事件附加来源标记后多键排序，再线性扫描统计连续段。',
    starter: 'n = int(input())\nevents = []\n',
    idea: '(时间, 来源优先级, 序号) 排序合并，线性扫描统计相邻同类型最大长度。',
    complexity: 'O(n log n)',
    basic: '保证 0 ≤ n ≤ 20，0 ≤ t ≤ 1000，0 ≤ s ≤ 1000，c 固定由来源决定',
    full: '保证 0 ≤ n ≤ 100000，0 ≤ t ≤ 10^9，0 ≤ s ≤ 10^9，c 固定由来源决定',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '2\n5 2\n3 1\n5 1\n4 9\n' },
      { input: '0\n' },
      { input: '1\n0 0\n0 0\n' },
      { input: '3\n1 1\n1 2\n1 3\n1 5\n2 1\n3 9\n' },
      { input: '2\n10 1\n10 2\n9 9\n10 3\n' },
      { input: '4\n2 1\n4 1\n6 1\n8 1\n2 1\n4 1\n6 1\n8 1\n' },
      { input: '3\n1000000000 1000000000\n0 5\n500000000 7\n1000000000 1\n0 3\n500000000 7\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    events = []
    idx = 1
    for i in range(n):
        t = int(data[idx]); s = int(data[idx + 1])
        idx += 2
        events.append((t, 0, s, 0))
    for i in range(n):
        t = int(data[idx]); s = int(data[idx + 1])
        idx += 2
        events.append((t, 1, s, 1))
    events.sort()
    out = []
    best = 0
    run = 0
    prevType = -1
    for t, src, s, c in events:
        out.append(f'{t} {s} {c}')
        if c == prevType:
            run += 1
        else:
            run = 1
        prevType = c
        if run > best:
            best = run
    if out:
        sys.stdout.write('\\n'.join(out) + '\\n')
    sys.stdout.write(str(best) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <stdlib.h>

typedef struct { long long t, s; int src; } Ev;

static Ev evs[200005];

static int cmp(const void *x, const void *y) {
    const Ev *p = x, *q = y;
    if (p->t != q->t) return p->t < q->t ? -1 : 1;
    if (p->src != q->src) return p->src - q->src;
    if (p->s != q->s) return p->s < q->s ? -1 : 1;
    return 0;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    int total = 2 * n;
    for (int i = 0; i < n; i++) {
        scanf("%lld %lld", &evs[i].t, &evs[i].s);
        evs[i].src = 0;
    }
    for (int i = 0; i < n; i++) {
        scanf("%lld %lld", &evs[n + i].t, &evs[n + i].s);
        evs[n + i].src = 1;
    }
    if (!total) { printf("0\\n"); return 0; }
    qsort(evs, total, sizeof(Ev), cmp);
    int best = 0, run = 0, prevType = -1;
    for (int i = 0; i < total; i++) {
        printf("%lld %lld %d\\n", evs[i].t, evs[i].s, evs[i].src);
        if (evs[i].src == prevType) run++;
        else run = 1;
        prevType = evs[i].src;
        if (run > best) best = run;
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
    vector<tuple<long long, int, long long, int>> evs;
    long long t, s;
    for (int i = 0; i < n; i++) { cin >> t >> s; evs.emplace_back(t, 0, s, 0); }
    for (int i = 0; i < n; i++) { cin >> t >> s; evs.emplace_back(t, 1, s, 1); }
    sort(evs.begin(), evs.end());
    int best = 0, run = 0, prevType = -1;
    for (auto &[tv, src, sv, c] : evs) {
        cout << tv << ' ' << sv << ' ' << c << '\\n';
        if (c == prevType) run++;
        else run = 1;
        prevType = c;
        best = max(best, run);
    }
    cout << best << '\\n';
    return 0;
}`,
  },
  {
    code: 'STL-BOOKSHELF', title: '书架整理', difficulty: 83, score: 40,
    description: '**题型**：序列重构\n\n书架上从左到右放着编号 1..n 的书。处理 m 条操作：\n- `1 l r`：把位置 l 到 r（1 起，含端点）的书整体取出，按原顺序放到书架最右端；\n- `2 p`：输出当前位置 p 上的书的编号。\n\n**样例说明**：初始 1 2 3 4 5，操作「1 2 3」后书架为 1 4 5 2 3，位置 5 是 3 号书。',
    inputFormat: '第一行两个整数 n m。接下来 m 行，每行「1 l r」或「2 p」。',
    outputFormat: '对每条操作 2 输出一行书的编号。',
    hint: '列表切片取段再拼接即可；注意 l、r 是位置而不是书的编号。',
    starter: 'n, m = map(int, input().split())\nshelf = list(range(1, n + 1))\n',
    idea: '列表切片：把 [l-1, r) 段取出拼到末尾；查询直接按位置取下标。',
    complexity: 'O(nm)',
    basic: '保证 1 ≤ n ≤ 20，1 ≤ m ≤ 20，1 ≤ l ≤ r ≤ 当前书数，1 ≤ p ≤ 当前书数',
    full: '保证 1 ≤ n ≤ 3000，1 ≤ m ≤ 3000，1 ≤ l ≤ r ≤ 当前书数，1 ≤ p ≤ 当前书数',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5 3\n1 2 3\n2 5\n2 1\n' },
      { input: '3 2\n1 1 3\n2 1\n' },
      { input: '4 4\n1 2 2\n2 2\n1 1 4\n2 4\n' },
      { input: '1 3\n2 1\n1 1 1\n2 1\n' },
      { input: '6 5\n1 3 4\n1 1 2\n2 3\n1 2 6\n2 6\n' },
      { input: '10 6\n1 5 6\n2 5\n1 1 9\n2 10\n1 7 8\n2 7\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    n, m = int(data[0]), int(data[1])
    shelf = list(range(1, n + 1))
    out = []
    idx = 2
    for _ in range(m):
        op = int(data[idx])
        if op == 1:
            l = int(data[idx + 1])
            r = int(data[idx + 2])
            idx += 3
            seg = shelf[l - 1:r]
            shelf = shelf[:l - 1] + shelf[r:] + seg
        else:
            p = int(data[idx + 1])
            idx += 2
            out.append(str(shelf[p - 1]))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static int shelf[3005];

int main(void) {
    int n, m;
    if (scanf("%d %d", &n, &m) != 2) return 0;
    for (int i = 0; i < n; i++) shelf[i] = i + 1;
    int len = n;
    while (m--) {
        int op;
        scanf("%d", &op);
        if (op == 1) {
            int l, r;
            scanf("%d %d", &l, &r);
            int segLen = r - l + 1;
            int seg[3005];
            for (int i = 0; i < segLen; i++) seg[i] = shelf[l - 1 + i];
            for (int i = r; i < len; i++) shelf[l - 1 + i - r] = shelf[i];
            for (int i = 0; i < segLen; i++) shelf[len - segLen + i] = seg[i];
        } else {
            int p;
            scanf("%d", &p);
            printf("%d\\n", shelf[p - 1]);
        }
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
    vector<int> shelf(n);
    for (int i = 0; i < n; i++) shelf[i] = i + 1;
    while (m--) {
        int op;
        cin >> op;
        if (op == 1) {
            int l, r;
            cin >> l >> r;
            vector<int> seg(shelf.begin() + l - 1, shelf.begin() + r);
            shelf.erase(shelf.begin() + l - 1, shelf.begin() + r);
            shelf.insert(shelf.end(), seg.begin(), seg.end());
        } else {
            int p;
            cin >> p;
            cout << shelf[p - 1] << '\\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'STL-COVER-LENGTH', title: '覆盖长度', difficulty: 86, score: 40,
    description: '**题型**：区间合并\n\n数轴上依次出现 n 个区间 [l, r]（按给出顺序加入）。每加入一个区间，输出当前已出现区间并集覆盖的总长度。\n\n**样例说明**：依次加入 [1,3]、[2,5]、[6,8]，覆盖长度依次为 3、5、8。',
    inputFormat: '第一行一个整数 n。接下来 n 行，每行两个整数 l r（l ≤ r）。',
    outputFormat: '共 n 行，第 i 行为前 i 个区间的并集覆盖长度。',
    hint: '维护一份「已合并的不相交区间」有序列表：新区间先减去与已有区间的重叠，再把剩余部分插入；总长度随之累加。',
    starter: 'n = int(input())\nmerged = []\n',
    idea: '维护有序不相交区间列表，插入时用 bisect 找重叠段并合并，增量维护覆盖总长。',
    complexity: 'O(n²)（n ≤ 5000）',
    basic: '保证 1 ≤ n ≤ 100，0 ≤ l ≤ r ≤ 1000',
    full: '保证 1 ≤ n ≤ 5000，0 ≤ l ≤ r ≤ 10^9',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '3\n1 3\n2 5\n6 8\n' },
      { input: '1\n0 0\n' },
      { input: '2\n5 5\n5 5\n' },
      { input: '4\n3 4\n1 2\n5 6\n1 6\n' },
      { input: '3\n1 10\n2 3\n4 5\n' },
      { input: '5\n0 1000000000\n1 2\n999999999 1000000000\n10 20\n30 40\n' },
    ],
    python: `import sys, bisect

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    merged = []
    starts = []
    total = 0
    out = []
    idx = 1
    for _ in range(n):
        l = int(data[idx]); r = int(data[idx + 1])
        idx += 2
        if l > r:
            l, r = r, l
        i = bisect.bisect_left(starts, l)
        if i > 0 and merged[i - 1][1] >= l:
            i -= 1
        j = i
        start, end = l, r
        absorbed = 0
        while j < len(merged) and merged[j][0] <= r:
            s, e = merged[j]
            start = min(start, s)
            end = max(end, e)
            absorbed += e - s + 1
            j += 1
        if j > i:
            del merged[i:j]
            del starts[i:j]
        merged.insert(i, (start, end))
        starts.insert(i, start)
        total += (end - start + 1) - absorbed
        out.append(str(total))
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>

static long long segL[5005], segR[5005], starts[5005];
static int countSeg = 0;

static int lowerStart(long long x) {
    int lo = 0, hi = countSeg;
    while (lo < hi) {
        int mid = (lo + hi) >> 1;
        if (starts[mid] < x) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    long long total = 0;
    while (n--) {
        long long l, r;
        scanf("%lld %lld", &l, &r);
        if (l > r) { long long t = l; l = r; r = t; }
        int i = lowerStart(l);
        if (i > 0 && segR[i - 1] >= l) i--;
        int j = i;
        long long start = l, end = r, absorbed = 0;
        while (j < countSeg && segL[j] <= r) {
            if (segL[j] < start) start = segL[j];
            if (segR[j] > end) end = segR[j];
            absorbed += segR[j] - segL[j] + 1;
            j++;
        }
        if (j > i) {
            for (int k = j; k < countSeg; k++) {
                segL[i + k - j] = segL[k];
                segR[i + k - j] = segR[k];
                starts[i + k - j] = starts[k];
            }
            countSeg -= j - i;
        }
        for (int k = countSeg; k > i; k--) {
            segL[k] = segL[k - 1];
            segR[k] = segR[k - 1];
            starts[k] = starts[k - 1];
        }
        segL[i] = start;
        segR[i] = end;
        starts[i] = start;
        countSeg++;
        total += (end - start + 1) - absorbed;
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
    map<long long, long long> merged;
    long long total = 0;
    for (int step = 0; step < n; step++) {
        long long l, r;
        cin >> l >> r;
        if (l > r) swap(l, r);
        long long start = l, end = r;
        auto it = merged.begin();
        vector<pair<long long, long long>> absorbed;
        while (it != merged.end()) {
            if (it->second < l || it->first > r) { ++it; continue; }
            start = min(start, it->first);
            end = max(end, it->second);
            absorbed.push_back(*it);
            it = merged.erase(it);
        }
        for (auto &[s, e] : absorbed) total -= e - s + 1;
        merged[start] = end;
        total += end - start + 1;
        cout << total << '\\n';
    }
    return 0;
}`,
  },
  {
    code: 'STL-WORD-TREND', title: '热词趋势', difficulty: 88, score: 45,
    description: '**题型**：堆 + 懒惰删除\n\n词流中依次出现 n 个词（不同词最多 300 个）。每读入一个词，输出当前出现次数最多的词；若多个词并列最多，输出字典序最小的。\n\n**样例说明**：依次读入 a a b b a，五步输出均为 a（第 4 步 b 与 a 并列 2 次，取字典序更小的 a）。',
    inputFormat: '第一行一个整数 n。第二行 n 个小写单词。',
    outputFormat: '共 n 行，每行一个词，为当前出现次数最多（并列取字典序最小）的词。',
    hint: '堆里存 (-次数, 词)，每次计数变化就压入新条目；弹出时若条目过期（次数与当前不符）就跳过。或者：不同词很少，直接线性扫描也可以。',
    starter: 'n = int(input())\nwords = input().split()\nfrom collections import Counter\n',
    idea: '词数少时每次插入后线性扫描所有词取最大；词数多时用懒惰删除堆维护最大值。',
    complexity: 'O(n × D)（D 为不同词数）',
    basic: '保证 1 ≤ n ≤ 50，单词由小写字母组成且长度不超过 10，不同词不超过 10',
    full: '保证 1 ≤ n ≤ 100000，单词由小写字母组成且长度不超过 20，不同词不超过 300',
    basicWeight: 30,
    fullCount: 1,
    tests: [
      { input: '5\na a b b a\n' },
      { input: '1\nzzz\n' },
      { input: '3\nb a b\n' },
      { input: '6\nc b a c b c\n' },
      { input: '4\nkiwi lemon lemon kiwi\n' },
      { input: '8\nd d d d c c c c\n' },
    ],
    python: `import sys, heapq
from collections import Counter

def main():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    words = [x.decode() for x in data[1:1 + n]]
    cnt = Counter()
    heap = []
    out = []
    for w in words:
        cnt[w] += 1
        heapq.heappush(heap, (-cnt[w], w))
        while heap:
            negc, word = heap[0]
            if cnt[word] == -negc:
                out.append(word)
                break
            heapq.heappop(heap)
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <string.h>

static char words[100005][24];
static char uniq[305][24];
static int cnt[305];
static int distinctN = 0;

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%23s", words[i]);
    for (int i = 0; i < n; i++) {
        int found = -1;
        for (int t = 0; t < distinctN; t++) {
            if (strcmp(uniq[t], words[i]) == 0) { found = t; break; }
        }
        if (found < 0) {
            strcpy(uniq[distinctN], words[i]);
            cnt[distinctN] = 0;
            found = distinctN;
            distinctN++;
        }
        cnt[found]++;
        int best = 0;
        for (int t = 1; t < distinctN; t++) {
            if (cnt[t] > cnt[best] || (cnt[t] == cnt[best] && strcmp(uniq[t], uniq[best]) < 0)) best = t;
        }
        printf("%s\\n", uniq[best]);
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
    map<string, int> cnt;
    priority_queue<tuple<int, string>, vector<tuple<int, string>>, greater<>> heap;
    string w;
    for (int i = 0; i < n; i++) {
        cin >> w;
        cnt[w]++;
        heap.emplace(-cnt[w], w);
        while (true) {
            auto [negc, word] = heap.top();
            if (cnt[word] == -negc) { cout << word << '\\n'; break; }
            heap.pop();
        }
    }
    return 0;
}`,
  },  {
    code: 'STL-MIN-QUEUE', title: '队列最小值', difficulty: 90, score: 45,
    description: '**题型**：双栈设计\n\n用一个先进先出队列做三件事，m 条操作：\n- `push x`：x 入队（无输出）；\n- `pop`：队首出队并输出它的值；队列为空输出 EMPTY；\n- `min`：输出当前队列中的最小值；队列为空输出 EMPTY。\n\n要求整体时间复杂度均摊 O(m)（数据范围按此设计），请使用两个栈实现队列的经典结构。\n\n**样例说明**：push 3、push 1、push 4 后 min 输出 1，pop 输出 3，min 输出 1。',
    inputFormat: '第一行一个整数 m。接下来 m 行，每行「push x」「pop」或「min」。',
    outputFormat: '对 pop / min 分别输出一行结果。',
    hint: '栈 A 负责入队并维护「栈内后缀最小值」，栈 B 负责出队并维护「栈内后缀最小值」；队列的最小值 = 两个栈最小值的较小者。',
    starter: 'm = int(input())\n',
    idea: '入队栈维护后缀最小，出队栈维护后缀最小，队列最小值取两者较小；均摊 O(1)。',
    complexity: 'O(m)',
    basic: '保证 1 ≤ m ≤ 100，|x| ≤ 1000',
    full: '保证 1 ≤ m ≤ 200000，|x| ≤ 10^9',
    basicWeight: 30,
    fullCount: 2,
    tests: [
      { input: '7\npush 3\npush 1\npush 4\nmin\npop\nmin\npop\n' },
      { input: '3\npop\nmin\npush 2\n' },
      { input: '6\npush 5\nmin\npush 5\npop\nmin\npop\n' },
      { input: '9\npush 2\npush 9\npush 1\nmin\npop\npop\nmin\npop\nmin\n' },
      { input: '8\npush -5\nmin\npush -5\nmin\npop\nmin\npop\nmin\n' },
      { input: '10\npush 1000000000\npush -1000000000\nmin\npop\nmin\npush 0\nmin\npop\nmin\npop\n' },
      { input: '12\npush 4\npush 3\npush 2\npush 1\nmin\npop\nmin\npop\nmin\npop\nmin\npop\n' },
    ],
    python: `import sys

def main():
    data = sys.stdin.buffer.read().split()
    m = int(data[0])
    inStack = []      # (value, minOfStack)
    outStack = []     # (value, minOfStack)
    out = []
    idx = 1
    for _ in range(m):
        op = data[idx].decode()
        idx += 1
        if op == 'push':
            x = int(data[idx])
            idx += 1
            cur = x if not inStack else min(x, inStack[-1][1])
            inStack.append((x, cur))
        elif op == 'pop':
            if not outStack:
                while inStack:
                    v, mn = inStack.pop()
                    cur = v if not outStack else min(v, outStack[-1][1])
                    outStack.append((v, cur))
            if outStack:
                out.append(str(outStack.pop()[0]))
            else:
                out.append('EMPTY')
        else:
            candidates = []
            if inStack:
                candidates.append(inStack[-1][1])
            if outStack:
                candidates.append(outStack[-1][1])
            out.append(str(min(candidates)) if candidates else 'EMPTY')
    sys.stdout.write('\\n'.join(out) + '\\n')

main()`,
    c: `#include <stdio.h>
#include <string.h>

#define CAP 200005
static long long inVal[CAP], inMin[CAP], outVal[CAP], outMin[CAP];
static int inTop = 0, outTop = 0;

int main(void) {
    int m;
    if (scanf("%d", &m) != 1) return 0;
    char op[8];
    while (m--) {
        scanf("%7s", op);
        if (strcmp(op, "push") == 0) {
            long long x;
            scanf("%lld", &x);
            inVal[inTop] = x;
            inMin[inTop] = inTop ? (x < inMin[inTop - 1] ? x : inMin[inTop - 1]) : x;
            inTop++;
        } else if (strcmp(op, "pop") == 0) {
            if (outTop == 0) {
                while (inTop > 0) {
                    inTop--;
                    long long v = inVal[inTop];
                    long long mn = outTop ? (v < outMin[outTop - 1] ? v : outMin[outTop - 1]) : v;
                    outVal[outTop] = v;
                    outMin[outTop] = mn;
                    outTop++;
                }
            }
            if (outTop) printf("%lld\\n", outVal[--outTop]);
            else printf("EMPTY\\n");
        } else {
            int any = (inTop > 0 || outTop > 0);
            long long best = 0;
            if (inTop) best = inMin[inTop - 1];
            if (outTop && (!inTop || outMin[outTop - 1] < best)) best = outMin[outTop - 1];
            if (any) printf("%lld\\n", best);
            else printf("EMPTY\\n");
        }
    }
    return 0;
}`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int m;
    cin >> m;
    vector<pair<long long, long long>> inSt, outSt;
    auto pushMin = [](vector<pair<long long, long long>> &st, long long v) {
        long long mn = st.empty() ? v : min(v, st.back().second);
        st.emplace_back(v, mn);
    };
    string op;
    while (m--) {
        cin >> op;
        if (op == "push") {
            long long x;
            cin >> x;
            pushMin(inSt, x);
        } else if (op == "pop") {
            if (outSt.empty()) {
                while (!inSt.empty()) {
                    pushMin(outSt, inSt.back().first);
                    inSt.pop_back();
                }
            }
            if (outSt.empty()) cout << "EMPTY\\n";
            else { cout << outSt.back().first << '\\n'; outSt.pop_back(); }
        } else {
            bool any = (!inSt.empty() || !outSt.empty());
            long long best = 0;
            if (!inSt.empty()) best = inSt.back().second;
            if (!outSt.empty() && (inSt.empty() || outSt.back().second < best)) best = outSt.back().second;
            if (any) cout << best << '\\n';
            else cout << "EMPTY\\n";
        }
    }
    return 0;
}`,
  },
];
