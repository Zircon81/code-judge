/**
 * 题库扩容 2027 · 专题二：结构体与自定义类型（30 题）
 */
import { spec, lcg } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'structs',
  name: '结构体与自定义类型',
  icon: '🧱',
  level: '入门 → 进阶',
  description: 'struct 嵌套、typedef、enum/union、记录排序与分组，以及结构体内存与位域直觉。',
};

function group({ prefix, tests, input, output, hint, basic, full, kind, variants, code, complexity = 'O(n log n)' }) {
  return variants.map((v, mode) => spec({
    code: `${prefix}-${v.key}`, title: v.title, difficulty: v.difficulty ?? 30, score: v.score ?? 10,
    kind, body: v.body, explanation: v.explanation, input: v.input || input, output: v.output || output,
    hint: v.hint || hint, basic: v.basic || basic, full: v.full || full, tests: tests(mode),
    ...code(mode), idea: v.idea || hint, complexity: v.complexity || complexity,
  }));
}

/* ① 点与向量 */
const point = group({
  prefix: 'STRUCT', kind: '结构体与几何', basic: '-1000 ≤ x, y ≤ 1000', full: '-10^5 ≤ x, y ≤ 10^5',
  input: '一行四个整数 x1 y1 x2 y2。', output: '见题目描述。',
  hint: '定义结构体 Point { long long x, y; } 保存两个点，再按公式计算。',
  variants: [
    { key: 'POINT-DIST2', title: '两点距离平方', difficulty: 18, body: '用结构体保存两个整点，输出它们欧氏距离的平方 (x1−x2)² + (y1−y2)²。', output: '一个整数：距离平方。', explanation: '输入 1 2 4 6，距离平方为 9 + 16 = 25。', complexity: 'O(1)' },
    { key: 'POINT-MANHATTAN', title: '曼哈顿距离', difficulty: 16, body: '用结构体保存两个点，输出曼哈顿距离 |x1−x2| + |y1−y2|。', output: '一个整数。', explanation: '输入 1 2 4 6，曼哈顿距离为 3 + 4 = 7。', complexity: 'O(1)' },
    { key: 'POINT-MID-TWICE', title: '中点坐标的两倍', difficulty: 16, body: '输出两点中点坐标的两倍：(x1+x2, y1+y2)。', output: '一行两个整数。', explanation: '输入 1 2 4 6，输出 5 8。', complexity: 'O(1)' },
    { key: 'POINT-DOT', title: '向量点积', difficulty: 18, body: '把两个点看作从原点出发的向量，输出它们的点积 x1·x2 + y1·y2。', output: '一个整数。', explanation: '输入 1 2 4 6，点积为 4 + 12 = 16。', complexity: 'O(1)' },
    { key: 'POINT-CROSS', title: '向量叉积', difficulty: 20, body: '把两个点看作向量，输出叉积 x1·y2 − y1·x2（可正可负）。', output: '一个整数。', explanation: '输入 1 2 4 6，叉积为 6 − 8 = -2。', complexity: 'O(1)' },
  ],
  tests: () => ['1 2 4 6\n', '-3 5 2 -1\n', '0 0 0 0\n', '10 -4 7 9\n', '1000 2000 3000 -500\n', '-12345 6789 9876 -4321\n'],
  code: mode => ({
    py: `MODE = ${mode}\nx1, y1, x2, y2 = map(int, input().split())\ndx, dy = x1 - x2, y1 - y2\nif MODE == 0: print(dx * dx + dy * dy)\nelif MODE == 1: print(abs(dx) + abs(dy))\nelif MODE == 2: print(x1 + x2, y1 + y2)\nelif MODE == 3: print(x1 * x2 + y1 * y2)\nelse: print(x1 * y2 - y1 * x2)\n`,
    c: String.raw`#include <stdio.h>
struct Point { long long x, y; };
int main(void) {
    struct Point a, b; int mode = ${mode};
    if (scanf("%lld %lld %lld %lld", &a.x, &a.y, &b.x, &b.y) != 4) return 0;
    long long dx = a.x - b.x, dy = a.y - b.y;
    if (mode == 0) printf("%lld\n", dx * dx + dy * dy);
    else if (mode == 1) { long long ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy; printf("%lld\n", ax + ay); }
    else if (mode == 2) printf("%lld %lld\n", a.x + b.x, a.y + b.y);
    else if (mode == 3) printf("%lld\n", a.x * b.x + a.y * b.y);
    else printf("%lld\n", a.x * b.y - a.y * b.x);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Point { long long x, y; };
int main() {
    Point a, b; int mode = ${mode}; if (!(cin >> a.x >> a.y >> b.x >> b.y)) return 0;
    long long dx = a.x - b.x, dy = a.y - b.y;
    if (mode == 0) cout << dx * dx + dy * dy << '\n';
    else if (mode == 1) cout << llabs(dx) + llabs(dy) << '\n';
    else if (mode == 2) cout << a.x + b.x << ' ' << a.y + b.y << '\n';
    else if (mode == 3) cout << a.x * b.x + a.y * b.y << '\n';
    else cout << a.x * b.y - a.y * b.x << '\n';
    return 0;
}`,
  }),
});

/* ② 矩形结构体 */
const rectTests = () => [
  '0 0 4 3 2 1 6 5\n',
  '0 0 2 2 3 3 5 5\n',
  '2 2 4 4 0 0 10 10\n',
  '1 1 5 5 5 5 8 8\n',
  '0 0 100000 100000 50000 50000 150000 150000\n',
  '-50000 -60000 70000 80000 10000 -20000 90000 50000\n',
];
const rect = group({
  prefix: 'STRUCT', kind: '结构体与几何', basic: '-100 ≤ 坐标 ≤ 100，x1 ≤ x2，y1 ≤ y2', full: '-10^5 ≤ 坐标 ≤ 10^5，x1 ≤ x2，y1 ≤ y2',
  input: '一行八个整数 x1 y1 x2 y2 x3 y3 x4 y4，分别表示两个矩形的左下角与右上角（保证 x1≤x2、y1≤y2、x3≤x4、y3≤y4）。',
  output: '见题目描述。',
  hint: '定义 Rect 结构体，用 min/max 求交叠区间宽度与高度，宽高都为正才有交叠。',
  variants: [
    { key: 'RECT-OVERLAP-AREA', title: '两矩形交叠面积', difficulty: 30, score: 15, body: '求两个轴对齐矩形交叠部分的面积；没有交叠输出 0。', output: '一个非负整数。', explanation: '矩形 [0,4]×[0,3] 与 [2,6]×[1,5] 交叠为 [2,4]×[1,3]，面积 4。' },
    { key: 'RECT-UNION-AREA', title: '两矩形并集面积', difficulty: 34, score: 15, body: '求两个轴对齐矩形覆盖区域的总面积（并集，重叠部分只算一次）。', output: '一个整数。', explanation: '两个矩形面积分别为 12 与 20，交叠面积为 4，并集面积为 28。' },
    { key: 'RECT-INTERSECTS', title: '判断是否相交', difficulty: 24, body: '若两个矩形有面积大于 0 的公共区域输出 YES，否则输出 NO。', output: 'YES 或 NO。', explanation: '给定两个矩形有正面积交叠时输出 YES；仅边或点接触不算相交。' },
    { key: 'RECT-CONTAINS', title: '判断包含关系', difficulty: 26, body: '判断第一个矩形是否被第二个矩形完全包含（含边界），是输出 YES，否则输出 NO。', output: 'YES 或 NO。', explanation: '第二个矩形覆盖第一个矩形的全部四个边界时输出 YES。' },
    { key: 'RECT-MAX-AREA', title: '较大矩形的面积', difficulty: 20, body: '输出两个矩形中面积较大的那个矩形的面积。', output: '一个整数。', explanation: '比较两个矩形的宽乘高，输出较大值。' },
  ],
  tests: rectTests,
  code: mode => ({
    py: `MODE = ${mode}\nx1, y1, x2, y2, x3, y3, x4, y4 = map(int, input().split())\na1 = (x2 - x1) * (y2 - y1)\na2 = (x4 - x3) * (y4 - y3)\nix = min(x2, x4) - max(x1, x3)\niy = min(y2, y4) - max(y1, y3)\nov = ix * iy if ix > 0 and iy > 0 else 0\nif MODE == 0: print(ov)\nelif MODE == 1: print(a1 + a2 - ov)\nelif MODE == 2: print('YES' if ov > 0 else 'NO')\nelif MODE == 3: print('YES' if x3 <= x1 and x2 <= x4 and y3 <= y1 and y2 <= y4 else 'NO')\nelse: print(max(a1, a2))\n`,
    c: String.raw`#include <stdio.h>
struct Rect { long long x1, y1, x2, y2; };
long long area(struct Rect r) { return (r.x2 - r.x1) * (r.y2 - r.y1); }
long long overlap(struct Rect a, struct Rect b) {
    long long x1 = a.x1 > b.x1 ? a.x1 : b.x1, x2 = a.x2 < b.x2 ? a.x2 : b.x2;
    long long y1 = a.y1 > b.y1 ? a.y1 : b.y1, y2 = a.y2 < b.y2 ? a.y2 : b.y2;
    if (x2 <= x1 || y2 <= y1) return 0;
    return (x2 - x1) * (y2 - y1);
}
int main(void) {
    struct Rect a, b; int mode = ${mode};
    if (scanf("%lld %lld %lld %lld %lld %lld %lld %lld", &a.x1, &a.y1, &a.x2, &a.y2, &b.x1, &b.y1, &b.x2, &b.y2) != 8) return 0;
    long long ov = overlap(a, b);
    if (mode == 0) printf("%lld\n", ov);
    else if (mode == 1) printf("%lld\n", area(a) + area(b) - ov);
    else if (mode == 2) printf("%s\n", ov > 0 ? "YES" : "NO");
    else if (mode == 3) printf("%s\n", b.x1 <= a.x1 && a.x2 <= b.x2 && b.y1 <= a.y1 && a.y2 <= b.y2 ? "YES" : "NO");
    else printf("%lld\n", area(a) > area(b) ? area(a) : area(b));
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Rect { long long x1, y1, x2, y2; };
long long area(const Rect &r) { return (r.x2 - r.x1) * (r.y2 - r.y1); }
long long overlap(const Rect &a, const Rect &b) {
    long long ix = min(a.x2, b.x2) - max(a.x1, b.x1);
    long long iy = min(a.y2, b.y2) - max(a.y1, b.y1);
    return ix > 0 && iy > 0 ? ix * iy : 0;
}
int main() {
    Rect a, b; int mode = ${mode};
    if (!(cin >> a.x1 >> a.y1 >> a.x2 >> a.y2 >> b.x1 >> b.y1 >> b.x2 >> b.y2)) return 0;
    long long ov = overlap(a, b);
    if (mode == 0) cout << ov << '\n';
    else if (mode == 1) cout << area(a) + area(b) - ov << '\n';
    else if (mode == 2) cout << (ov > 0 ? "YES" : "NO") << '\n';
    else if (mode == 3) cout << (b.x1 <= a.x1 && a.x2 <= b.x2 && b.y1 <= a.y1 && a.y2 <= b.y2 ? "YES" : "NO") << '\n';
    else cout << max(area(a), area(b)) << '\n';
    return 0;
}`,
  }),
});

/* ③ 学生成绩记录（结构体排序/统计） */
const students = (seed, n) => {
  const r = lcg(seed);
  const rows = [];
  for (let i = 0; i < n; i += 1) rows.push(`s${String.fromCharCode(97 + (i % 26))}${i} ${Math.floor(r() * 101)}`);
  return `${n}\n${rows.join('\n')}\n`;
};
const stuTests = mode => [
  '3\nalice 90\nbob 75\ncarol 60\n',
  '4\ndave 50\nerin 70\nfrank 70\ngrace 55\n',
  '1\nzoe 100\n',
  '5\nli 59\nmo 61\nna 80\nom 40\npi 95\n',
  students(300 + mode, 25),
  students(700 + mode, 40),
];
const studentsG = group({
  prefix: 'STRUCT', kind: '结构体排序', basic: '1 ≤ n ≤ 10，0 ≤ 成绩 ≤ 100', full: '1 ≤ n ≤ 1000，0 ≤ 成绩 ≤ 100，姓名仅小写字母与数字',
  input: '第一行整数 n，接下来 n 行每行一个姓名（不含空格）和一个整数成绩。', output: '见题目描述。',
  hint: '定义 Student 结构体保存姓名与成绩；排序时先比较成绩，再比较姓名字典序。',
  variants: [
    { key: 'SORT-SCORE-DESC', title: '按成绩降序排名', difficulty: 28, body: '按成绩从高到低排序，成绩相同时按姓名字典序升序，输出排序后的姓名，每行一个。', output: 'n 行，每行一个姓名。', explanation: '成绩高的排在前面，同分时姓名字典序小的在前。' },
    { key: 'SORT-SCORE-ASC-LINES', title: '按成绩升序输出', difficulty: 28, body: '按成绩从低到高排序，成绩相同时按姓名字典序升序，每行输出“姓名 成绩”。', output: 'n 行，每行“姓名 成绩”。', explanation: '按成绩升序排列后逐行输出姓名与成绩。' },
    { key: 'TOP-STUDENT', title: '第一名是谁', difficulty: 20, body: '输出成绩最高的学生姓名；若并列最高，输出姓名按字典序最小的那个。', output: '一个姓名。', explanation: '最高分若有并列，取姓名较小者。' },
    { key: 'COUNT-PASS', title: '及格人数统计', difficulty: 18, body: '统计成绩不低于 60 分的学生人数。', output: '一个整数。', explanation: '遍历所有记录，统计 score ≥ 60 的条数。' },
    { key: 'AVG-SCORE', title: '平均分（向下取整）', difficulty: 22, body: '输出所有学生成绩之和除以人数的整数部分（向下取整）。', output: '一个整数。', explanation: '总分 225、3 人时，平均分整数部分为 75。' },
  ],
  tests: stuTests,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\nrows = []\nfor _ in range(n):\n    name, score = input().split(); rows.append((name, int(score)))\nif MODE == 0:\n    rows.sort(key=lambda x: (-x[1], x[0]))\n    print('\\n'.join(name for name, _ in rows))\nelif MODE == 1:\n    rows.sort(key=lambda x: (x[1], x[0]))\n    print('\\n'.join(f'{name} {score}' for name, score in rows))\nelif MODE == 2:\n    rows.sort(key=lambda x: (-x[1], x[0])); print(rows[0][0])\nelif MODE == 3:\n    print(sum(1 for _, s in rows if s >= 60))\nelse:\n    print(sum(s for _, s in rows) // n)\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>
struct Stu { char name[40]; int score; };
static int gmode;
int cmp(const void *pa, const void *pb) {
    const struct Stu *a = (const struct Stu *)pa, *b = (const struct Stu *)pb;
    if (gmode == 0) { if (a->score != b->score) return b->score - a->score; return strcmp(a->name, b->name); }
    if (gmode == 1) { if (a->score != b->score) return a->score - b->score; return strcmp(a->name, b->name); }
    return 0;
}
int main(void) {
    int n, mode = ${mode}; gmode = mode == 2 ? 0 : mode;
    if (scanf("%d", &n) != 1) return 0;
    struct Stu *a = (struct Stu *)malloc(sizeof(struct Stu) * n);
    for (int i = 0; i < n; i++) scanf("%s %d", a[i].name, &a[i].score);
    if (mode == 0 || mode == 1) {
        qsort(a, n, sizeof(struct Stu), cmp);
        for (int i = 0; i < n; i++) {
            if (mode == 0) printf("%s\n", a[i].name);
            else printf("%s %d\n", a[i].name, a[i].score);
        }
    } else if (mode == 2) {
        qsort(a, n, sizeof(struct Stu), cmp);
        printf("%s\n", a[0].name);
    } else if (mode == 3) {
        int cnt = 0; for (int i = 0; i < n; i++) if (a[i].score >= 60) cnt++;
        printf("%d\n", cnt);
    } else {
        long long sum = 0; for (int i = 0; i < n; i++) sum += a[i].score;
        printf("%lld\n", sum / n);
    }
    free(a);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Stu { string name; int score; };
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<Stu> a(n); for (auto &s : a) cin >> s.name >> s.score;
    if (mode == 0) {
        sort(a.begin(), a.end(), [](const Stu &x, const Stu &y) { return x.score != y.score ? x.score > y.score : x.name < y.name; });
        for (auto &s : a) cout << s.name << '\n';
    } else if (mode == 1) {
        sort(a.begin(), a.end(), [](const Stu &x, const Stu &y) { return x.score != y.score ? x.score < y.score : x.name < y.name; });
        for (auto &s : a) cout << s.name << ' ' << s.score << '\n';
    } else if (mode == 2) {
        auto best = min_element(a.begin(), a.end(), [](const Stu &x, const Stu &y) { return x.score != y.score ? x.score > y.score : x.name < y.name; });
        cout << best->name << '\n';
    } else if (mode == 3) {
        int cnt = 0; for (auto &s : a) if (s.score >= 60) cnt++; cout << cnt << '\n';
    } else {
        long long sum = 0; for (auto &s : a) sum += s.score; cout << sum / n << '\n';
    }
    return 0;
}`,
  }),
});

/* ④ 分数与复数 */
const fracTests = () => ['1 2 1 3\n', '-1 2 1 4\n', '2 3 -2 3\n', '3 4 5 6\n', '123456 789 -345678 912\n', '-100000 3 99999 7\n'];
const frac = group({
  prefix: 'STRUCT', kind: '自定义类型', basic: '-100 ≤ 分子/分母 ≤ 100，分母 > 0', full: '-10^9 ≤ 分子 ≤ 10^9，1 ≤ 分母 ≤ 10^9',
  input: '一行四个整数 a b c d（b > 0，d > 0）。', output: '见题目描述。', complexity: 'O(log M)',
  hint: '分数用结构体保存分子和分母；加法后除以 gcd 约分，比较用交叉相乘。',
  variants: [
    { key: 'FRACTION-ADD', title: '分数加法与约分', difficulty: 36, score: 15, body: '计算 a/b + c/d，并将结果约分为最简分数，输出“分子/分母”（分母恒为正）。', output: '一行 p/q。', explanation: '1/2 + 1/3 = 5/6，输出 5/6。' },
    { key: 'FRACTION-COMPARE', title: '比较两个分数', difficulty: 28, body: '比较 a/b 与 c/d 的大小：第一个更小输出 -1，相等输出 0，更大输出 1。', output: '-1、0 或 1。', explanation: '交叉相乘比较 a·d 与 c·b，无需浮点运算。' },
    { key: 'COMPLEX-ADD', title: '复数加法', difficulty: 20, body: '把 (a + b·i) 与 (c + d·i) 相加，输出实部与虚部。', output: '一行两个整数。', explanation: '实部相加，虚部相加，输出 a+c b+d。' },
    { key: 'COMPLEX-MUL', title: '复数乘法', difficulty: 26, body: '计算 (a + b·i) × (c + d·i)，输出实部与虚部。', output: '一行两个整数。', explanation: '实部为 a·c − b·d，虚部为 a·d + b·c。' },
    { key: 'COMPLEX-MOD2', title: '复数模的平方', difficulty: 18, body: '输出第一个复数 a + b·i 的模的平方 a² + b²。', output: '一个整数。', explanation: '忽略后两个输入 c、d，计算 a² + b²。' },
  ],
  tests: fracTests,
  code: mode => ({
    py: `import math\nMODE = ${mode}\na, b, c, d = map(int, input().split())\nif MODE == 0:\n    p, q = a * d + c * b, b * d\n    g = math.gcd(abs(p), q); p //= g; q //= g\n    print(f'{p}/{q}')\nelif MODE == 1:\n    x, y = a * d, c * b\n    print(-1 if x < y else (0 if x == y else 1))\nelif MODE == 2: print(a + c, b + d)\nelif MODE == 3: print(a * c - b * d, a * d + b * c)\nelse: print(a * a + b * b)\n`,
    c: String.raw`#include <stdio.h>
struct Frac { long long p, q; };
long long gcdll(long long a, long long b) { if (a < 0) a = -a; if (b < 0) b = -b; while (b) { long long t = a % b; a = b; b = t; } return a; }
int main(void) {
    struct Frac x, y; int mode = ${mode};
    if (scanf("%lld %lld %lld %lld", &x.p, &x.q, &y.p, &y.q) != 4) return 0;
    if (mode == 0) {
        long long p = x.p * y.q + y.p * x.q, q = x.q * y.q, g = gcdll(p, q);
        if (g) { p /= g; q /= g; }
        if (q < 0) { p = -p; q = -q; }
        printf("%lld/%lld\n", p, q);
    } else if (mode == 1) {
        long long l = x.p * y.q, r = y.p * x.q;
        printf("%d\n", l < r ? -1 : (l == r ? 0 : 1));
    } else if (mode == 2) printf("%lld %lld\n", x.p + y.p, x.q + y.q);
    else if (mode == 3) printf("%lld %lld\n", x.p * y.p - x.q * y.q, x.p * y.q + x.q * y.p);
    else printf("%lld\n", x.p * x.p + x.q * x.q);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Frac { long long p, q; };
int main() {
    Frac x, y; int mode = ${mode};
    if (!(cin >> x.p >> x.q >> y.p >> y.q)) return 0;
    if (mode == 0) {
        long long p = x.p * y.q + y.p * x.q, q = x.q * y.q, g = gcd(llabs(p), llabs(q));
        p /= g; q /= g; if (q < 0) { p = -p; q = -q; }
        cout << p << '/' << q << '\n';
    } else if (mode == 1) {
        long long l = x.p * y.q, r = y.p * x.q;
        cout << (l < r ? -1 : (l == r ? 0 : 1)) << '\n';
    } else if (mode == 2) cout << x.p + y.p << ' ' << x.q + y.q << '\n';
    else if (mode == 3) cout << x.p * y.p - x.q * y.q << ' ' << x.p * y.q + x.q * y.p << '\n';
    else cout << x.p * x.p + x.q * x.q << '\n';
    return 0;
}`,
  }),
});

/* ⑤ 日期结构体 */
const isLeapY = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const dimY = (y, m) => [31, isLeapY(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
const dateTests = mode => (mode === 0
  ? ['2024 2 28\n', '2023 2 29\n', '2024 13 1\n', '2020 1 1\n', '2100 2 29\n', '2000 2 29\n']
  : ['2024 2 28\n', '2023 12 31\n', '2024 2 29\n', '2020 1 1\n', '2100 2 28\n', '2000 2 29\n']);
const dates = group({
  prefix: 'STRUCT', kind: '自定义类型', basic: '1 ≤ 年 ≤ 9999，1 ≤ 月 ≤ 12，1 ≤ 日 ≤ 31', full: '1 ≤ 年 ≤ 9999 的合法或边界日期',
  input: '一行三个整数 y m d。', output: '见题目描述。',
  hint: '定义 Date 结构体；闰年判定为 (y%4==0 && y%100!=0) || y%400==0，各月天数用数组保存。',
  variants: [
    { key: 'DATE-VALID', title: '日期是否合法', difficulty: 26, body: '判断 y-m-d 是否为公历合法日期（年份 1–9999，月份 1–12，日期不超过当月天数，闰年 2 月 29 天）。合法输出 YES，否则 NO。', output: 'YES 或 NO。', explanation: '2024 是闰年，2 月 29 日合法输出 YES；平年 2 月 29 日输出 NO。' },
    { key: 'DATE-LEAP', title: '闰年判断', difficulty: 18, body: '判断年份 y 是否为闰年，是输出 YES，否则 NO。', output: 'YES 或 NO。', explanation: '能被 4 整除但不能被 100 整除，或能被 400 整除的年份是闰年。' },
    { key: 'DATE-DAYS-IN-MONTH', title: '当月天数', difficulty: 22, body: '输出年份 y 第 m 月的天数；若月份非法输出 0。', output: '一个整数。', explanation: '2024 年 2 月有 29 天，2023 年 2 月有 28 天。' },
    { key: 'DATE-DAY-OF-YEAR', title: '这一天是第几天', difficulty: 28, body: '假设输入是合法日期，输出它是当年第几天（1 月 1 日为第 1 天）。', output: '一个整数。', explanation: '2024-03-01 是闰年第 61 天。' },
    { key: 'DATE-NEXT-DAY', title: '日期的下一天', difficulty: 34, body: '假设输入是合法日期，输出它的下一天（处理月末和年末进位），格式 y m d。', output: '一行三个整数。', explanation: '2023-12-31 的下一天是 2024-01-01。' },
  ],
  tests: dateTests,
  code: mode => ({
    py: `MODE = ${mode}\ny, m, d = map(int, input().split())\ndef leap(v): return (v % 4 == 0 and v % 100 != 0) or v % 400 == 0\ndays = [31, 29 if leap(y) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]\nif MODE == 0:\n    ok = 1 <= y <= 9999 and 1 <= m <= 12 and 1 <= d <= days[m - 1] if 1 <= m <= 12 else False\n    print('YES' if ok else 'NO')\nelif MODE == 1: print('YES' if leap(y) else 'NO')\nelif MODE == 2: print(days[m - 1] if 1 <= m <= 12 else 0)\nelif MODE == 3: print(sum(days[:m - 1]) + d)\nelse:\n    if d < days[m - 1]: d += 1\n    elif m < 12: m += 1; d = 1\n    else: y += 1; m = 1; d = 1\n    print(y, m, d)\n`,
    c: String.raw`#include <stdio.h>
struct Date { int y, m, d; };
int leap(int y) { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0; }
int dim(int y, int m) { static const int d[12] = {31,28,31,30,31,30,31,31,30,31,30,31}; if (m < 1 || m > 12) return 0; return m == 2 && leap(y) ? 29 : d[m - 1]; }
int main(void) {
    struct Date x; int mode = ${mode};
    if (scanf("%d %d %d", &x.y, &x.m, &x.d) != 3) return 0;
    if (mode == 0) {
        int ok = x.y >= 1 && x.y <= 9999 && x.m >= 1 && x.m <= 12 && x.d >= 1 && x.d <= dim(x.y, x.m);
        printf("%s\n", ok ? "YES" : "NO");
    } else if (mode == 1) printf("%s\n", leap(x.y) ? "YES" : "NO");
    else if (mode == 2) printf("%d\n", dim(x.y, x.m));
    else if (mode == 3) {
        int sum = x.d; for (int i = 1; i < x.m; i++) sum += dim(x.y, i);
        printf("%d\n", sum);
    } else {
        if (x.d < dim(x.y, x.m)) x.d++;
        else if (x.m < 12) { x.m++; x.d = 1; }
        else { x.y++; x.m = 1; x.d = 1; }
        printf("%d %d %d\n", x.y, x.m, x.d);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Date { int y, m, d; };
bool leap(int y) { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0; }
int dim(int y, int m) { static const int d[12] = {31,28,31,30,31,30,31,31,30,31,30,31}; if (m < 1 || m > 12) return 0; return m == 2 && leap(y) ? 29 : d[m - 1]; }
int main() {
    Date x; int mode = ${mode}; if (!(cin >> x.y >> x.m >> x.d)) return 0;
    if (mode == 0) cout << (x.y >= 1 && x.y <= 9999 && x.m >= 1 && x.m <= 12 && x.d >= 1 && x.d <= dim(x.y, x.m) ? "YES" : "NO") << '\n';
    else if (mode == 1) cout << (leap(x.y) ? "YES" : "NO") << '\n';
    else if (mode == 2) cout << dim(x.y, x.m) << '\n';
    else if (mode == 3) { int sum = x.d; for (int i = 1; i < x.m; i++) sum += dim(x.y, i); cout << sum << '\n'; }
    else { if (x.d < dim(x.y, x.m)) x.d++; else if (x.m < 12) { x.m++; x.d = 1; } else { x.y++; x.m = 1; x.d = 1; } cout << x.y << ' ' << x.m << ' ' << x.d << '\n'; }
    return 0;
}`,
  }),
});

/* ⑥ 分组记录 */
const keysPool = ['alpha', 'beta', 'gamma', 'delta', 'omega'];
const groupTests = mode => {
  const cases = [];
  const r = lcg(500 + mode * 13);
  for (const n of [3, 4, 5, 6, 35, 50]) {
    const rows = [];
    for (let i = 0; i < n; i += 1) {
      const k = keysPool[Math.floor(r() * keysPool.length)];
      const v = Math.floor(r() * 41) - 10;
      rows.push(`${k} ${v}`);
    }
    cases.push(`${n}\n${rows.join('\n')}\n`);
  }
  return cases;
};
const groups = group({
  prefix: 'STRUCT', kind: '结构体分组', basic: '1 ≤ n ≤ 10，键为小写字母串，-100 ≤ 值 ≤ 100', full: '1 ≤ n ≤ 1000，-10^5 ≤ 值 ≤ 10^5',
  input: '第一行整数 n，接下来 n 行每行一个键（小写字母）和一个整数。', output: '见题目描述。',
  hint: '把每条记录放进结构体数组，按键聚合；结果按键的字典序升序输出。',
  variants: [
    { key: 'GROUP-SUM', title: '按组合计', difficulty: 34, score: 15, body: '把相同键的数值相加，按键字典序升序，每行输出“键 合计”。', output: '若干行，每行“键 合计”。', explanation: '把所有同键记录的值累加后排序输出。' },
    { key: 'GROUP-MAX', title: '按组最大值', difficulty: 34, score: 15, body: '求每个键对应的最大值，按键字典序升序，每行输出“键 最大值”。', output: '若干行，每行“键 最大值”。', explanation: '同键记录中取最大数值后排序输出。' },
    { key: 'GROUP-COUNT', title: '按组计数', difficulty: 28, body: '统计每个键出现的次数，按键字典序升序，每行输出“键 次数”。', output: '若干行，每行“键 次数”。', explanation: '统计每个键出现的记录条数。' },
    { key: 'SUM-POSITIVE', title: '正数之和', difficulty: 22, body: '输出所有严格大于 0 的数值之和。', output: '一个整数。', explanation: '忽略非正数，只累加正数值。' },
    { key: 'MAX-VALUE-KEY', title: '最大值及其键', difficulty: 28, body: '输出数值最大的那条记录的键与数值；若最大值有并列，输出最先出现的那条。', output: '一行“键 数值”。', explanation: '扫描时只在遇到严格更大的值时更新答案。' },
  ],
  tests: groupTests,
  code: mode => ({
    py: `MODE = ${mode}\nn = int(input())\nrows = [input().split() for _ in range(n)]\nrows = [(k, int(v)) for k, v in rows]\nif MODE == 0:\n    d = {}\n    for k, v in rows: d[k] = d.get(k, 0) + v\n    for k in sorted(d): print(k, d[k])\nelif MODE == 1:\n    d = {}\n    for k, v in rows: d[k] = max(d[k], v) if k in d else v\n    for k in sorted(d): print(k, d[k])\nelif MODE == 2:\n    d = {}\n    for k, v in rows: d[k] = d.get(k, 0) + 1\n    for k in sorted(d): print(k, d[k])\nelif MODE == 3: print(sum(v for _, v in rows if v > 0))\nelse:\n    best = rows[0]\n    for row in rows[1:]:\n        if row[1] > best[1]: best = row\n    print(best[0], best[1])\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>
struct Rec { char key[32]; long long val; long long agg; int cnt; };
int cmpKey(const void *a, const void *b) { return strcmp(((const struct Rec *)a)->key, ((const struct Rec *)b)->key); }
int main(void) {
    int n, mode = ${mode}; if (scanf("%d", &n) != 1) return 0;
    struct Rec *rows = (struct Rec *)malloc(sizeof(struct Rec) * n);
    for (int i = 0; i < n; i++) scanf("%s %lld", rows[i].key, &rows[i].val);
    if (mode == 3) {
        long long s = 0; for (int i = 0; i < n; i++) if (rows[i].val > 0) s += rows[i].val;
        printf("%lld\n", s);
    } else if (mode == 4) {
        int best = 0; for (int i = 1; i < n; i++) if (rows[i].val > rows[best].val) best = i;
        printf("%s %lld\n", rows[best].key, rows[best].val);
    } else {
        struct Rec *uniq = (struct Rec *)malloc(sizeof(struct Rec) * n); int m = 0;
        for (int i = 0; i < n; i++) {
            int idx = -1;
            for (int j = 0; j < m; j++) if (strcmp(uniq[j].key, rows[i].key) == 0) { idx = j; break; }
            if (idx == -1) { strcpy(uniq[m].key, rows[i].key); uniq[m].agg = rows[i].val; uniq[m].cnt = 1; m++; }
            else { if (mode == 0) uniq[idx].agg += rows[i].val; else if (mode == 1 && rows[i].val > uniq[idx].agg) uniq[idx].agg = rows[i].val; uniq[idx].cnt++; }
        }
        qsort(uniq, m, sizeof(struct Rec), cmpKey);
        for (int i = 0; i < m; i++) printf("%s %lld\n", uniq[i].key, mode == 2 ? uniq[i].cnt : uniq[i].agg);
        free(uniq);
    }
    free(rows);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Rec { string key; long long val; };
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    vector<Rec> rows(n); for (auto &r : rows) cin >> r.key >> r.val;
    if (mode == 3) { long long s = 0; for (auto &r : rows) if (r.val > 0) s += r.val; cout << s << '\n'; }
    else if (mode == 4) { int best = 0; for (int i = 1; i < n; i++) if (rows[i].val > rows[best].val) best = i; cout << rows[best].key << ' ' << rows[best].val << '\n'; }
    else {
        map<string, long long> agg; map<string, int> cnt;
        for (auto &r : rows) {
            cnt[r.key]++;
            if (!agg.count(r.key)) agg[r.key] = r.val;
            else if (mode == 0) agg[r.key] += r.val;
            else if (mode == 1) agg[r.key] = max(agg[r.key], r.val);
        }
        for (auto &[k, v] : agg) cout << k << ' ' << (mode == 2 ? cnt[k] : v) << '\n';
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...point, ...rect, ...studentsG, ...frac, ...dates, ...groups];
