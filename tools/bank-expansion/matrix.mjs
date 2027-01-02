/**
 * 题库扩容 2028 · 专题三：矩阵与线性代数（30 题）
 */
import { buildGroup, tok } from './extra-util.mjs';
import { ints } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'matrix', name: '矩阵与线性代数', icon: '✖️', level: '入门 → 进阶',
  description: '矩阵加减、乘法与快速幂、递推加速、行列式、高斯消元求秩与模逆元、旋转与边界统计。',
};

const mat = (n, m, seed, lo = 0, hi = 9) => ints(seed, n * m, lo, hi);
const line = (n, m, a) => `${n} ${m}\n` + Array.from({ length: n }, (_, i) => a.slice(i * m, i * m + m).join(' ')).join('\n') + '\n';
const sq = (n, a) => `${n}\n` + Array.from({ length: n }, (_, i) => a.slice(i * n, i * n + n).join(' ')).join('\n') + '\n';

const g1Tests = mode => {
  if (mode === 0) return [line(2, 3, mat(2, 3, 11)), line(3, 2, mat(3, 2, 12)), line(1, 1, [7]), line(2, 2, [1, 2, 3, 4]), line(4, 3, mat(4, 3, 13)), line(3, 4, mat(3, 4, 14))].map(tok);
  if (mode === 1) return [[2, 3, 2], [3, 2, -3], [1, 1, 0], [2, 2, 5], [2, 3, 11], [3, 3, -2]].map(([n, m, k], i) => tok(`${n} ${m} ${k}\n` + Array.from({ length: n }, (_, r) => mat(n, m, 20 + i * 7 + r, 0, 9).slice(r * m, r * m + m).join(' ')).join('\n')));
  if (mode === 2 || mode === 3) return [0, 1, 2, 3, 4, 5].map(i => {
    const n = 2 + (i % 2), m = 2 + ((i + 1) % 3);
    return tok(`${n} ${m}\n${line(n, m, mat(n, m, 30 + i * 5, 0, 9)).split('\n').slice(1).join('\n')}${line(n, m, mat(n, m, 40 + i * 5, 0, 9)).split('\n').slice(1).join('\n')}`);
  });
  if (mode === 4) return [sq(2, [1, 2, 3, 4]), sq(3, mat(3, 3, 50)), sq(1, [9]), sq(2, [5, -1, 2, 8]), sq(4, mat(4, 4, 51)), sq(3, mat(3, 3, 52))].map(tok);
  return [line(2, 2, [0, -1, -2, 3]), line(2, 3, [1, 2, 3, 4, 5, 6]), line(3, 2, [-1, -2, 0, 0, 1, -3]), line(1, 4, [0, 0, 0, 0]), line(3, 3, mat(3, 3, 60, -5, 5)), line(4, 2, mat(4, 2, 61, -9, 9))].map(tok);
};

const g1 = buildGroup({
  prefix: 'MAT', kind: '矩阵基础运算', basic: '1 ≤ n,m ≤ 3', full: '1 ≤ n,m ≤ 20',
  input: '一行或矩阵输入，见题目描述（矩阵元素为绝对值不超过 100 的整数）。', output: '见题目描述。',
  hint: '用二维数组存矩阵，双重循环按行列处理；矩阵转置输出时交换行列下标，注意空格与换行格式。',
  variants: [
    { key: 'TRANSPOSE', title: '矩阵转置', difficulty: 16, body: '输入 n 行 m 列整数矩阵 A，输出它的转置（m 行 n 列）。', input: '第一行 n m，接下来 n 行每行 m 个整数。', output: '转置后的 m 行，每行 n 个整数，空格分隔。', explanation: '2×3 矩阵转置后为 3×2 矩阵。' },
    { key: 'SCALE', title: '矩阵数乘', difficulty: 16, body: '输入 n 行 m 列矩阵 A 和整数 k，输出 kA。', input: '第一行 n m k，接下来 n 行每行 m 个整数。', output: 'n 行每行 m 个整数。', explanation: '每个元素都乘以 k。' },
    { key: 'ADD', title: '矩阵加法', difficulty: 18, body: '输入两个 n 行 m 列矩阵 A、B，输出 A+B。', input: '第一行 n m，接下来 n 行为 A，再接下来 n 行为 B。', output: '结果矩阵 n 行。', explanation: '对应位置元素相加。' },
    { key: 'SUB', title: '矩阵减法', difficulty: 18, body: '输入两个 n 行 m 列矩阵 A、B，输出 A−B。', input: '第一行 n m，接下来 n 行为 A，再接下来 n 行为 B。', output: '结果矩阵 n 行。', explanation: '对应位置元素相减。' },
    { key: 'TRACE', title: '矩阵的迹', difficulty: 16, body: '输入一个 n 阶方阵，输出主对角线元素之和（迹）。', input: '第一行 n，接下来 n 行每行 n 个整数。', output: '一个整数。', explanation: '迹为 A[1][1]+A[2][2]+…+A[n][n]。' },
    { key: 'NEGATIVE-COUNT', title: '统计负元素', difficulty: 16, body: '输入 n 行 m 列矩阵，输出其中严格小于 0 的元素个数。', input: '第一行 n m，接下来 n 行每行 m 个整数。', output: '一个整数。', explanation: '0 既不是正数也不是负数。' },
  ],
  tests: g1Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
def rd(n,m): return [[next(it) for _ in range(m)] for _ in range(n)]
if MODE==0:
    n,m=next(it),next(it); a=rd(n,m)
    for j in range(m): print(' '.join(str(a[i][j]) for i in range(n)))
elif MODE==1:
    n,m,k=next(it),next(it),next(it); a=rd(n,m)
    for row in a: print(' '.join(str(x*k) for x in row))
elif MODE in (2,3):
    n,m=next(it),next(it); a=rd(n,m); b=rd(n,m); s=1 if MODE==2 else -1
    for i in range(n): print(' '.join(str(a[i][j]+s*b[i][j]) for j in range(m)))
elif MODE==4:
    n=next(it); a=rd(n,n); print(sum(a[i][i] for i in range(n)))
else:
    n,m=next(it),next(it); a=rd(n,m); print(sum(1 for row in a for x in row if x<0))
`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int mode = ${mode}; long long a[25][25], b[25][25];
    if (mode == 0) {
        int n, m; if (scanf("%d %d", &n, &m) != 2) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) scanf("%lld", &a[i][j]);
        for (int j = 0; j < m; j++) for (int i = 0; i < n; i++) printf("%lld%c", a[i][j], i + 1 == n ? '\n' : ' ');
    } else if (mode == 1) {
        int n, m; long long k; if (scanf("%d %d %lld", &n, &m, &k) != 3) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) { scanf("%lld", &a[i][j]); printf("%lld%c", a[i][j] * k, j + 1 == m ? '\n' : ' '); }
    } else if (mode == 2 || mode == 3) {
        int n, m; if (scanf("%d %d", &n, &m) != 2) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) scanf("%lld", &a[i][j]);
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) scanf("%lld", &b[i][j]);
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) printf("%lld%c", a[i][j] + (mode == 2 ? b[i][j] : -b[i][j]), j + 1 == m ? '\n' : ' ');
    } else if (mode == 4) {
        int n; if (scanf("%d", &n) != 1) return 0; long long s = 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) { long long x; scanf("%lld", &x); if (i == j) s += x; }
        printf("%lld\n", s);
    } else {
        int n, m; if (scanf("%d %d", &n, &m) != 2) return 0; int cnt = 0;
        for (int i = 0; i < n * m; i++) { long long x; scanf("%lld", &x); if (x < 0) cnt++; }
        printf("%d\n", cnt);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; long long a[25][25], b[25][25];
    if (mode == 0) {
        int n, m; if (!(cin >> n >> m)) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) cin >> a[i][j];
        for (int j = 0; j < m; j++) for (int i = 0; i < n; i++) cout << a[i][j] << (i + 1 == n ? '\n' : ' ');
    } else if (mode == 1) {
        int n, m; long long k; if (!(cin >> n >> m >> k)) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) { cin >> a[i][j]; cout << a[i][j] * k << (j + 1 == m ? '\n' : ' '); }
    } else if (mode == 2 || mode == 3) {
        int n, m; if (!(cin >> n >> m)) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) cin >> a[i][j];
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) cin >> b[i][j];
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) cout << a[i][j] + (mode == 2 ? b[i][j] : -b[i][j]) << (j + 1 == m ? '\n' : ' ');
    } else if (mode == 4) {
        int n; if (!(cin >> n)) return 0; long long s = 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) { long long x; cin >> x; if (i == j) s += x; }
        cout << s << '\n';
    } else {
        int n, m; if (!(cin >> n >> m)) return 0; int cnt = 0;
        for (int i = 0; i < n * m; i++) { long long x; cin >> x; if (x < 0) cnt++; }
        cout << cnt << '\n';
    }
    return 0;
}`,
  }),
});

const g2Tests = mode => {
  if (mode === 0) return [0, 1, 2, 3, 4, 5].map(i => {
    const n = 2 + (i % 2), m = 2 + ((i + 1) % 2), k = 2 + (i % 3);
    const A = mat(n, m, 100 + i, -3, 5), B = mat(m, k, 200 + i, -3, 5);
    return tok(`${n} ${m} ${k}\n${line(n, m, A).split('\n').slice(1).join('\n')}${line(m, k, B).split('\n').slice(1).join('\n')}`);
  });
  if (mode === 1) return [[2, 0], [2, 1], [2, 3], [3, 2], [3, 5], [2, 10]].map(([n, p], i) => tok(`${n} ${p}\n${sq(n, mat(n, n, 300 + i, 0, 5)).split('\n').slice(1).join('\n')}`));
  if (mode === 2 || mode === 3) return ['0', '1', '2', '6', '20', '50'].map(tok);
  if (mode === 4) return [0, 1, 2, 3, 4, 5].map(i => { const n = 2 + (i % 2), k = 1 + i; return tok(`${n} ${k}\n${sq(n, mat(n, n, 400 + i, 0, 1)).split('\n').slice(1).join('\n')}`); });
  return [0, 1, 2, 3, 4, 5].map(i => { const n = 2 + (i % 2), k = 1 + i; return tok(`${n} ${k}\n${sq(n, mat(n, n, 500 + i, 0, 1)).split('\n').slice(1).join('\n')}`); });
};

const MATLIB = String.raw`
#define MODM 1000000007LL
typedef long long Mat[6][6];
static int N;
static void mmul(Mat A, Mat B, Mat C) {
    for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) {
        long long s = 0;
        for (int k = 0; k < N; k++) s = (s + A[i][k] * B[k][j]) % MODM;
        C[i][j] = s;
    }
}
static void mpower(Mat A, long long e, Mat R) {
    for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) R[i][j] = (i == j);
    Mat T, U;
    for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) T[i][j] = A[i][j] % MODM;
    while (e > 0) {
        if (e & 1) { mmul(R, T, U); memcpy(R, U, sizeof(U)); }
        mmul(T, T, U); memcpy(T, U, sizeof(U)); e >>= 1;
    }
}
`;

const g2TestsArr = g2Tests;
void g2TestsArr;

const g2 = buildGroup({
  prefix: 'MAT', kind: '矩阵乘法与快速幂', basic: '1 ≤ n ≤ 3，指数 ≤ 5', full: 'n ≤ 5，指数 ≤ 10^9',
  input: '一行或矩阵输入，见题目描述。', output: '见题目描述（涉及取模的题模 10^9+7）。',
  hint: '矩阵乘法三层循环按定义累加；求 A^p 用二进制快速幂，单位矩阵作为结果初值；递推与路径计数可构造转移矩阵。',
  variants: [
    { key: 'MULTIPLY', title: '矩阵乘法', difficulty: 24, body: '输入矩阵 A（n×m）与 B（m×k），输出 C=A×B。', input: '第一行 n m k，接下来 n 行为 A，再接下来 m 行为 B。', output: 'n 行 k 列结果矩阵（精确整数）。', explanation: 'C[i][j]=∑ A[i][p]×B[p][j]。' },
    { key: 'POWER', title: '矩阵快速幂', difficulty: 34, score: 15, body: '输入 n 阶方阵 A 与非负整数 p，输出 A^p 模 10^9+7；p=0 时为单位矩阵。', input: '第一行 n p，接下来 n 行矩阵。', output: 'n 行结果矩阵。', explanation: '使用二进制快速幂，余数均为模 10^9+7 的非负数。' },
    { key: 'FIBONACCI', title: '斐波那契第 n 项', difficulty: 26, body: '输入非负整数 n，输出 F(n) mod 10^9+7，其中 F(0)=0，F(1)=1。', input: '一行 n（0≤n≤10^9）。', output: '一个整数。', explanation: '可用矩阵 [[1,1],[1,0]] 的快速幂，也可用迭代。' },
    { key: 'FIB-SUM', title: '斐波那契前缀和', difficulty: 28, body: '输入非负整数 n，输出 ∑_{i=0}^{n} F(i) mod 10^9+7。', input: '一行 n（0≤n≤10^9）。', output: '一个整数。', explanation: '前缀和满足 S(n)=F(n+2)−1，可用矩阵递推。' },
    { key: 'COUNT-PATHS', title: '定长路径计数', difficulty: 36, score: 15, body: '输入 n 个顶点的有向图邻接矩阵 A 与正整数 k，求从顶点 1 到顶点 n 长度恰好为 k 的路径数 mod 10^9+7。', input: '第一行 n k，接下来 n 行 n 列 0/1 矩阵。', output: '一个整数。', explanation: 'A^k 的第 (1,n) 项即为长度为 k 的路径数。' },
    { key: 'TOTAL-WALKS', title: '所有起点终点的定长路径数', difficulty: 34, body: '输入 n 个顶点的有向图邻接矩阵 A 与正整数 k，求所有有序对 (u,v) 之间长度恰好为 k 的路径总数 mod 10^9+7。', input: '第一行 n k，接下来 n 行 n 列 0/1 矩阵。', output: '一个整数。', explanation: 'A^k 所有元素之和。' },
  ],
  tests: g2Tests,
  code: mode => ({
    py: String.raw`import sys
MOD=1000000007
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
def matmul(A,B):
    n=len(A); m=len(B); k=len(B[0]); C=[[0]*k for _ in range(n)]
    for i in range(n):
        for p in range(m):
            if A[i][p]:
                for j in range(k): C[i][j]=(C[i][j]+A[i][p]*B[p][j])%MOD
    return C
if MODE==0:
    n,m,k=next(it),next(it),next(it); A=[[next(it) for _ in range(m)] for _ in range(n)]; B=[[next(it) for _ in range(k)] for _ in range(m)]
    C=[[sum(A[i][p]*B[p][j] for p in range(m)) for j in range(k)] for i in range(n)]
    for row in C: print(' '.join(map(str,row)))
elif MODE==1 or MODE==4 or MODE==5:
    n=next(it); p=next(it); A=[[next(it)%MOD for _ in range(n)] for _ in range(n)]
    R=[[1 if i==j else 0 for j in range(n)] for i in range(n)]
    while p:
        if p&1: R=matmul(R,A)
        A=matmul(A,A); p//=2
    if MODE==1:
        for row in R: print(' '.join(map(str,row)))
    elif MODE==4:
        print(R[0][n-1])
    else:
        print(sum(sum(row) for row in R)%MOD)
elif MODE==2:
    n=next(it)
    A=[[1,1],[1,0]]; R=[[1,0],[0,1]]
    while n:
        if n&1: R=matmul(R,A)
        A=matmul(A,A); n//=2
    print(R[0][1])
else:
    n=next(it)
    A=[[1,1],[1,0]]; R=[[1,0],[0,1]]; e=n+2
    while e:
        if e&1: R=matmul(R,A)
        A=matmul(A,A); e//=2
    print((R[0][1]-1)%MOD)
`.replace('def matmul', 'def matmul'),
    c: String.raw`#include <stdio.h>
#include <string.h>
${MATLIB}
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        int n, m, k; if (scanf("%d %d %d", &n, &m, &k) != 3) return 0;
        long long A[6][6], B[6][6], C[6][6]={0};
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) scanf("%lld", &A[i][j]);
        for (int i = 0; i < m; i++) for (int j = 0; j < k; j++) scanf("%lld", &B[i][j]);
        for (int i = 0; i < n; i++) for (int j = 0; j < k; j++) for (int p = 0; p < m; p++) C[i][j] += A[i][p] * B[p][j];
        for (int i = 0; i < n; i++) for (int j = 0; j < k; j++) printf("%lld%c", C[i][j], j + 1 == k ? '\n' : ' ');
    } else if (mode == 1 || mode == 4 || mode == 5) {
        int n; long long p; if (scanf("%d %lld", &n, &p) != 2) return 0; N = n; Mat A, R;
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) scanf("%lld", &A[i][j]);
        mpower(A, p, R);
        if (mode == 1) { for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) printf("%lld%c", (R[i][j] % MODM + MODM) % MODM, j + 1 == n ? '\n' : ' '); }
        else if (mode == 4) printf("%lld\n", (R[0][n - 1] % MODM + MODM) % MODM);
        else { long long s = 0; for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) s = (s + R[i][j]) % MODM; printf("%lld\n", s); }
    } else if (mode == 2) {
        long long n; if (scanf("%lld", &n) != 1) return 0; N = 3; Mat A = {{1, 1, 0, 0, 0, 0}, {1, 0, 0, 0, 0, 0}, {0, 0, 1, 0, 0, 0}}, R;
        mpower(A, n, R); printf("%lld\n", R[0][1]);
    } else {
        long long n; if (scanf("%lld", &n) != 1) return 0; N = 2; Mat A = {{1, 1}, {1, 0}}, R;
        mpower(A, n + 2, R); printf("%lld\n", (R[0][1] - 1 + MODM) % MODM);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${MATLIB}
int main() {
    int mode = ${mode};
    if (mode == 0) {
        int n, m, k; if (!(cin >> n >> m >> k)) return 0;
        long long A[6][6], B[6][6], C[6][6] = {};
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) cin >> A[i][j];
        for (int i = 0; i < m; i++) for (int j = 0; j < k; j++) cin >> B[i][j];
        for (int i = 0; i < n; i++) for (int j = 0; j < k; j++) for (int p = 0; p < m; p++) C[i][j] += A[i][p] * B[p][j];
        for (int i = 0; i < n; i++) for (int j = 0; j < k; j++) cout << C[i][j] << (j + 1 == k ? '\n' : ' ');
    } else if (mode == 1 || mode == 4 || mode == 5) {
        int n; long long p; if (!(cin >> n >> p)) return 0; N = n; Mat A, R;
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) cin >> A[i][j];
        mpower(A, p, R);
        if (mode == 1) { for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) cout << (R[i][j] % MODM + MODM) % MODM << (j + 1 == n ? '\n' : ' '); }
        else if (mode == 4) cout << (R[0][n - 1] % MODM + MODM) % MODM << '\n';
        else { long long s = 0; for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) s = (s + R[i][j]) % MODM; cout << s << '\n'; }
    } else if (mode == 2) {
        long long n; if (!(cin >> n)) return 0; N = 3; Mat A = {{1, 1, 0}, {1, 0, 0}, {0, 0, 1}}, R;
        mpower(A, n, R); cout << R[0][1] << '\n';
    } else {
        long long n; if (!(cin >> n)) return 0; N = 2; Mat A = {{1, 1}, {1, 0}}, R;
        mpower(A, n + 2, R); cout << (R[0][1] - 1 + MODM) % MODM << '\n';
    }
    return 0;
}`,
  }),
});

const g3Tests = mode => {
  if (mode === 0) return ['1 2 3 4','0 1 1 0','5 7 2 3','10 -2 3 -4','99 1 2 3','123 456 7 89'].map(tok);
  if (mode === 1) return ['1 2 3 0 1 4 5 6 0','2 0 0 0 3 0 0 0 4','1 2 3 4 5 6 7 8 9','3 1 2 0 4 1 0 0 2','5 5 5 5 5 5 5 5 5','2 3 4 5 6 7 8 9 10'].map(tok);
  if (mode === 2) return [0,1,2,3,4,5].map(i => { const n = 2 + (i % 3), m = 2 + ((i + 1) % 3); return tok(`${n} ${m}\n${Array.from({length:n},(_,r)=>mat(n,m,700+i*3+r,0,3).slice(r*m,r*m+m).join(' ')).join('\n')}`); });
  if (mode === 3) return ['1 1 1 2 3 5','2 1 1 1 3 1','1 -2 3 4 0 10','3 2 1 1 3 2','2 3 4 5 2 6','5 4 3 2 13 5'].map(tok);
  if (mode === 4) return ['1 2 3 4','1 0 0 1','2 1 1 3','3 1 2 4','5 7 2 3','1 2 2 5'].map(tok);
  return [0,1,2,3,4,5].map(i => { const n = 2 + (i % 3); return tok(`${n}\n${Array.from({length:n},(_,r)=>mat(n,n,800+i*5+r,0,5).slice(r*n,r*n+n).join(' ')).join('\n')}\n`); });
};

const g3 = buildGroup({
  prefix: 'MAT', kind: '行列式与线性方程组', basic: 'n ≤ 3，数值 ≤ 20', full: 'n ≤ 5',
  input: '一行或矩阵输入，见题目描述。', output: '见题目描述（模运算题输出 0…10^9+6）。',
  hint: '2/3 阶行列式用对角线公式；高阶行列式在模 10^9+7 下用高斯消元：主元求逆后消去下方行，交换两行改变符号。',
  variants: [
    { key: 'DET2', title: '二阶行列式', difficulty: 16, body: '输入二阶方阵 a b / c d 的四个整数 a、b、c、d，输出 ad−bc。', input: '一行四个整数 a b c d。', output: '一个整数。', explanation: '[[1,2],[3,4]] 的行列式为 1×4−2×3=−2。' },
    { key: 'DET3', title: '三阶行列式', difficulty: 22, body: '输入 3×3 矩阵的 9 个整数（按行排列），输出行列式。', input: '一行 9 个整数。', output: '一个整数。', explanation: '可用对角线法则展开。' },
    { key: 'RANK-MOD', title: '矩阵的秩（模素数）', difficulty: 34, score: 12, body: '输入 n 行 m 列矩阵（元素 0…9），求它在模 10^9+7 下的秩。', input: '第一行 n m，接下来 n 行矩阵。', output: '一个整数。', explanation: '对矩阵做模 10^9+7 的高斯消元，非零主元个数即秩。' },
    { key: 'SOLVE-2X2', title: '解二元一次方程组', difficulty: 28, body: '输入整数 a、b、c、d、e、f，解方程组 ax+by=e、cx+dy=f。保证有唯一整数解，输出 x y。', input: '一行六个整数。', output: '两个整数 x y。', explanation: '由克拉默法则 x=(ed−bf)/(ad−bc)，y=(af−ec)/(ad−bc)。' },
    { key: 'INVERSE-MOD-2X2', title: '二阶矩阵求逆（模）', difficulty: 32, body: '输入 2×2 矩阵四个整数 a、b、c、d，保证行列式在模 10^9+7 下非零，输出其逆矩阵 mod 10^9+7（按行输出四个数）。', input: '一行四个整数 a b c d。', output: '一行四个整数，表示逆矩阵的四个元素。', explanation: 'A^{-1}=det^{-1}·[[d,−b],[−c,a]] mod 10^9+7。' },
    { key: 'DET-MOD', title: '方阵行列式（模）', difficulty: 36, score: 15, body: '输入 n 阶方阵（元素非负且小于 10^9+7），求其行列式 mod 10^9+7。', input: '第一行 n，接下来 n 行矩阵。', output: '一个整数。', explanation: '模素数下高斯消元求行列式，注意记录行交换次数带来的符号。' },
  ],
  tests: g3Tests,
  code: mode => ({
    py: String.raw`import sys
MOD=1000000007
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
def inv(x): return pow(x%MOD,MOD-2,MOD)
if MODE==0:
    a,b,c,e=next(it),next(it),next(it),next(it); print(a*e-b*c)
elif MODE==1:
    m=[[next(it) for _ in range(3)] for _ in range(3)]
    print(m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]))
elif MODE==2 or MODE==5:
    if MODE==2:
        n,m=next(it),next(it); a=[[next(it)%MOD for _ in range(m)] for _ in range(n)]
    else:
        n=next(it); a=[[next(it)%MOD for _ in range(n)] for _ in range(n)]; m=n
    rank=0; det=1
    for col in range(m):
        piv=-1
        for r in range(rank,n):
            if a[r][col]%MOD: piv=r; break
        if piv<0: continue
        if piv!=rank:
            a[rank],a[piv]=a[piv],a[rank]; det=-det
        det=det*a[rank][col]%MOD
        iv=inv(a[rank][col])
        for r in range(rank+1,n):
            if a[r][col]:
                f=a[r][col]*iv%MOD
                for c in range(col,m): a[r][c]=(a[r][c]-f*a[rank][c])%MOD
        rank+=1
    print(rank%MOD if MODE==2 else det%MOD)
elif MODE==3:
    a,b,c,e,f,g=next(it),next(it),next(it),next(it),next(it),next(it)
    det=a*e-b*c; x=(f*e-b*g)//det; y=(a*g-f*c)//det; print(x,y)
else:
    a,b,c,e=next(it),next(it),next(it),next(it); det=(a*e-b*c)%MOD; iv=inv(det)
    print(e*iv%MOD, (-b)*iv%MOD, (-c)*iv%MOD, a*iv%MOD)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#define MODM 1000000007LL
typedef long long Mat[8][8];
static int N;
static void mmul(Mat A, Mat B, Mat C) {}
static long long mpow(long long a, long long e) { long long r = 1; a %= MODM; if (a < 0) a += MODM; while (e) { if (e & 1) r = r * a % MODM; a = a * a % MODM; e >>= 1; } return r; }
static long long minv(long long a) { return mpow(a, MODM - 2); }
int main(void) {
    int mode = ${mode};
    if (mode == 0) { long long a, b, c, d; if (scanf("%lld %lld %lld %lld", &a, &b, &c, &d) != 4) return 0; printf("%lld\n", a * d - b * c); }
    else if (mode == 1) {
        long long m[3][3]; for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) scanf("%lld", &m[i][j]);
        printf("%lld\n", m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]));
    } else if (mode == 2 || mode == 5) {
        int n, m; if (mode == 2) { if (scanf("%d %d", &n, &m) != 2) return 0; } else { if (scanf("%d", &n) != 1) return 0; m = n; }
        long long a[8][8];
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) { scanf("%lld", &a[i][j]); a[i][j] %= MODM; }
        int rank = 0; long long det = 1;
        for (int col = 0; col < m; col++) {
            int piv = -1;
            for (int r = rank; r < n; r++) if (a[r][col] != 0) { piv = r; break; }
            if (piv < 0) { if (mode == 5) det = 0; continue; }
            if (piv != rank) { for (int c = 0; c < m; c++) { long long t = a[rank][c]; a[rank][c] = a[piv][c]; a[piv][c] = t; } det = (MODM - det) % MODM; }
            det = det * a[rank][col] % MODM;
            long long iv = minv(a[rank][col]);
            for (int r = rank + 1; r < n; r++) if (a[r][col] != 0) {
                long long f = a[r][col] * iv % MODM;
                for (int c = col; c < m; c++) a[r][c] = (a[r][c] - f * a[rank][c]) % MODM;
            }
            rank++;
        }
        if (mode == 2) printf("%d\n", rank); else printf("%lld\n", (det % MODM + MODM) % MODM);
    } else if (mode == 3) {
        long long a, b, c, d, e, f; if (scanf("%lld %lld %lld %lld %lld %lld", &a, &b, &c, &d, &e, &f) != 6) return 0;
        long long det = a * d - b * c; printf("%lld %lld\n", (e * d - b * f) / det, (a * f - e * c) / det);
    } else {
        long long a, b, c, d; if (scanf("%lld %lld %lld %lld", &a, &b, &c, &d) != 4) return 0;
        long long det = (a * d - b * c) % MODM; long long iv = minv(det);
        printf("%lld %lld %lld %lld\n", d * iv % MODM, ((MODM - b) % MODM) * iv % MODM, ((MODM - c) % MODM) * iv % MODM, a * iv % MODM);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
#define MODM 1000000007LL
static long long mpow(long long a, long long e) { long long r = 1; a %= MODM; if (a < 0) a += MODM; while (e) { if (e & 1) r = r * a % MODM; a = a * a % MODM; e >>= 1; } return r; }
static long long minv(long long a) { return mpow(a, MODM - 2); }
int main() {
    int mode = ${mode};
    if (mode == 0) { long long a, b, c, d; if (!(cin >> a >> b >> c >> d)) return 0; cout << a * d - b * c << '\n'; }
    else if (mode == 1) {
        long long m[3][3]; for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) cin >> m[i][j];
        cout << m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]) << '\n';
    } else if (mode == 2 || mode == 5) {
        int n, m; if (mode == 2) { if (!(cin >> n >> m)) return 0; } else { if (!(cin >> n)) return 0; m = n; }
        vector<vector<long long>> a(n, vector<long long>(m));
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) { cin >> a[i][j]; a[i][j] %= MODM; }
        int rank = 0; long long det = 1;
        for (int col = 0; col < m; col++) {
            int piv = -1;
            for (int r = rank; r < n; r++) if (a[r][col] != 0) { piv = r; break; }
            if (piv < 0) { if (mode == 5) det = 0; continue; }
            if (piv != rank) { swap(a[rank], a[piv]); det = (MODM - det) % MODM; }
            det = det * a[rank][col] % MODM; long long iv = minv(a[rank][col]);
            for (int r = rank + 1; r < n; r++) if (a[r][col] != 0) {
                long long f = a[r][col] * iv % MODM;
                for (int c = col; c < m; c++) a[r][c] = (a[r][c] - f * a[rank][c]) % MODM;
            }
            rank++;
        }
        if (mode == 2) cout << rank << '\n'; else cout << (det % MODM + MODM) % MODM << '\n';
    } else if (mode == 3) {
        long long a, b, c, d, e, f; if (!(cin >> a >> b >> c >> d >> e >> f)) return 0;
        long long det = a * d - b * c; cout << (e * d - b * f) / det << ' ' << (a * f - e * c) / det << '\n';
    } else {
        long long a, b, c, d; if (!(cin >> a >> b >> c >> d)) return 0;
        long long det = (a * d - b * c) % MODM; long long iv = minv(det);
        cout << d * iv % MODM << ' ' << ((MODM - b) % MODM) * iv % MODM << ' ' << ((MODM - c) % MODM) * iv % MODM << ' ' << a * iv % MODM << '\n';
    }
    return 0;
}`,
  }),
});

const g4Tests = mode => {
  if (mode === 0 || mode === 1 || mode === 2 || mode === 3) return [0,1,2,3,4,5].map(i => {
    const n = 2 + (i % 2), m = 2 + ((i + 1) % 3);
    return tok(`${n} ${m}\n${Array.from({length:n},(_,r)=>mat(n,m,900+i*5+r,0,9).slice(r*m,r*m+m).join(' ')).join('\n')}`);
  });
  return [0,1,2,3,4,5].map(i => { const n = 2 + (i % 3); return tok(sq(n, mat(n, n, 950 + i, 0, 9))); });
};

const g4 = buildGroup({
  prefix: 'MAT', kind: '矩阵统计与变换', basic: '1 ≤ n,m ≤ 3', full: '1 ≤ n,m ≤ 50',
  input: '第一行 n m（方阵题第一行 n），接下来 n 行每行 m 个整数。', output: '见题目描述。',
  hint: '按行列遍历统计；旋转 90 度顺时针有 out[j][n-1-i]=a[i][j]；双对角线求和时中心元素不要重复计算。',
  variants: [
    { key: 'ROW-SUM', title: '各行元素和', difficulty: 16, body: '输出矩阵每一行元素之和（每行一个数）。', output: '一行或 n 个数，空格分隔。', explanation: '逐行累加即可。' },
    { key: 'COL-SUM', title: '各列元素和', difficulty: 16, body: '输出矩阵每一列元素之和（每列一个数）。', output: 'm 个数，空格分隔。', explanation: '逐列累加即可。' },
    { key: 'ROW-MAX', title: '各行最大值', difficulty: 16, body: '输出矩阵每一行的最大值。', output: 'n 个数，空格分隔。', explanation: '每行取 max。' },
    { key: 'BOUNDARY-SUM', title: '矩阵边界和', difficulty: 20, body: '输出矩阵最外一圈（第一行、最后一行、第一列、最后一列）不重复计算后的元素总和。', output: '一个整数。', explanation: 'n=1 或 m=1 时按单行/单列处理，避免重复加。' },
    { key: 'ROTATE-90', title: '方阵顺时针旋转 90 度', difficulty: 22, body: '输入 n 阶方阵，输出顺时针旋转 90 度后的矩阵。', input: '第一行 n，接下来 n 行每行 n 个整数。', output: 'n 行旋转后的矩阵。', explanation: '原第 i 行第 j 列元素移动到新矩阵第 j 行第 n−1−i 列。' },
    { key: 'DIAGONAL-SUM', title: '两条对角线元素和', difficulty: 20, body: '输入 n 阶方阵，输出主对角线与副对角线所有元素之和，中心元素只计算一次。', input: '第一行 n，接下来 n 行每行 n 个整数。', output: '一个整数。', explanation: '奇数阶中心元素同时属于两条对角线，需减掉重复加的一次。' },
  ],
  tests: g4Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
n=next(it)
if MODE==4 or MODE==5:
    a=[[next(it) for _ in range(n)] for _ in range(n)]
    if MODE==4:
        for j in range(n): print(' '.join(str(a[n-1-i][j]) for i in range(n)))
    else:
        s=sum(a[i][i]+a[i][n-1-i] for i in range(n))
        if n%2: s-=a[n//2][n//2]
        print(s)
else:
    m=next(it); a=[[next(it) for _ in range(m)] for _ in range(n)]
    if MODE==0: print(' '.join(str(sum(row)) for row in a))
    elif MODE==1: print(' '.join(str(sum(a[i][j] for i in range(n))) for j in range(m)))
    elif MODE==2: print(' '.join(str(max(row)) for row in a))
    else: print(sum(a[i][j] for i in range(n) for j in range(m) if i in (0,n-1) or j in (0,m-1)))
`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int mode = ${mode}, a[55][55];
    if (mode == 4 || mode == 5) {
        int n; if (scanf("%d", &n) != 1) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) scanf("%d", &a[i][j]);
        if (mode == 4) { for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) printf("%d%c", a[n - 1 - i][j], i + 1 == n ? '\n' : ' '); }
        else {
            long long s = 0;
            for (int i = 0; i < n; i++) { s += a[i][i]; if (i != n - 1 - i) s += a[i][n - 1 - i]; }
            printf("%lld\n", s);
        }
    } else {
        int n, m; if (scanf("%d %d", &n, &m) != 2) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) scanf("%d", &a[i][j]);
        if (mode == 0) { for (int i = 0; i < n; i++) { long long s = 0; for (int j = 0; j < m; j++) s += a[i][j]; printf("%lld%c", s, i + 1 == n ? '\n' : ' '); } }
        else if (mode == 1) { for (int j = 0; j < m; j++) { long long s = 0; for (int i = 0; i < n; i++) s += a[i][j]; printf("%lld%c", s, j + 1 == m ? '\n' : ' '); } }
        else if (mode == 2) { for (int i = 0; i < n; i++) { int mx = a[i][0]; for (int j = 1; j < m; j++) if (a[i][j] > mx) mx = a[i][j]; printf("%d%c", mx, i + 1 == n ? '\n' : ' '); } }
        else { long long s = 0; for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) if (i == 0 || i == n - 1 || j == 0 || j == m - 1) s += a[i][j]; printf("%lld\n", s); }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; int a[55][55];
    if (mode == 4 || mode == 5) {
        int n; if (!(cin >> n)) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) cin >> a[i][j];
        if (mode == 4) { for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) cout << a[n - 1 - i][j] << (i + 1 == n ? '\n' : ' '); }
        else { long long s = 0; for (int i = 0; i < n; i++) { s += a[i][i]; if (i != n - 1 - i) s += a[i][n - 1 - i]; } cout << s << '\n'; }
    } else {
        int n, m; if (!(cin >> n >> m)) return 0;
        for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) cin >> a[i][j];
        if (mode == 0) { for (int i = 0; i < n; i++) { long long s = 0; for (int j = 0; j < m; j++) s += a[i][j]; cout << s << (i + 1 == n ? '\n' : ' '); } }
        else if (mode == 1) { for (int j = 0; j < m; j++) { long long s = 0; for (int i = 0; i < n; i++) s += a[i][j]; cout << s << (j + 1 == m ? '\n' : ' '); } }
        else if (mode == 2) { for (int i = 0; i < n; i++) { int mx = a[i][0]; for (int j = 1; j < m; j++) mx = max(mx, a[i][j]); cout << mx << (i + 1 == n ? '\n' : ' '); } }
        else { long long s = 0; for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) if (i == 0 || i == n - 1 || j == 0 || j == m - 1) s += a[i][j]; cout << s << '\n'; }
    }
    return 0;
}`,
  }),
});

const g5Tests = mode => ({
  0: ['0','1','2','3','10','50'],
  1: ['1','2','3','4','10','50'],
  2: ['1','2','3','4','10','50'],
  3: ['1 1 1 1 0','1 1 0 1 5','2 1 0 1 6','2 3 1 0 10','1 2 0 1 20','3 2 1 2 30'],
  4: ['0','1','2','3','10','50'],
  5: ['0','1','2','5','10','100'],
}[mode].map(tok));

const g5 = buildGroup({
  prefix: 'MAT', kind: '矩阵递推与计数', basic: 'n ≤ 10', full: 'n ≤ 100',
  input: '一行，见题目描述。', output: '结果模 10^9+7。',
  hint: '线性递推可写成矩阵幂，也可按定义滚动递推；模意义下注意不要溢出，使用 long long 并逐步取模。',
  variants: [
    { key: 'TRIBONACCI', title: '三项递推', difficulty: 24, body: '定义 T(0)=0，T(1)=0，T(2)=1，T(n)=T(n−1)+T(n−2)+T(n−3)（n≥3）。输入 n，输出 T(n) mod 10^9+7。', input: '一行 n（0≤n≤10^9）。', output: '一个整数。', explanation: '前三项 0,0,1，之后为三项和；可用 3×3 矩阵快速幂。' },
    { key: 'STAIRS-3', title: '三步上楼梯方案数', difficulty: 22, body: '有 n 级台阶，每次可跨 1、2 或 3 级，求走到顶部的不同方案数 mod 10^9+7。', input: '一行 n（1≤n≤10^9）。', output: '一个整数。', explanation: 'f(0)=1，f(n)=f(n−1)+f(n−2)+f(n−3)。' },
    { key: 'DOMINO-TILING', title: '2×n 多米诺骨牌覆盖', difficulty: 22, body: '用 1×2 与 2×1 的多米诺骨牌铺满 2×n 的棋盘，求方案数 mod 10^9+7。', input: '一行 n（1≤n≤10^9）。', output: '一个整数。', explanation: '方案数满足 Fibonacci 递推 f(n)=f(n−1)+f(n−2)，f(1)=1,f(2)=2。' },
    { key: 'RECURRENCE-2', title: '二阶线性递推', difficulty: 26, body: '给定整数 a、b、x0、x1、n，定义 x_i=a·x_{i−1}+b·x_{i−2}（i≥2），输出 x_n mod 10^9+7。', input: '一行 a b x0 x1 n（n≥0，参数绝对值 ≤ 100）。', output: '一个整数。', explanation: 'n=0/1 直接输出；否则用转移矩阵 [[a,b],[1,0]] 快速幂。' },
    { key: 'LUCAS', title: '卢卡斯数列', difficulty: 24, body: '定义 L(0)=2，L(1)=1，L(n)=L(n−1)+L(n−2)（n≥2）。输入 n，输出 L(n) mod 10^9+7。', input: '一行 n（0≤n≤10^9）。', output: '一个整数。', explanation: '与 Fibonacci 相同的转移矩阵，只是初值不同。' },
    { key: 'CATALAN-MOD', title: '卡特兰数（取模）', difficulty: 30, body: '输入非负整数 n，输出第 n 个卡特兰数 C_n mod 10^9+7。', input: '一行 n（0≤n≤500）。', output: '一个整数。', explanation: 'C_n=C(2n,n)−C(2n,n+1)，用阶乘与逆元计算组合数。' },
  ],
  tests: g5Tests,
  code: mode => ({
    py: String.raw`import sys
MOD=1000000007
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
def mul(A,B):
    n=len(A); m=len(B); k=len(B[0]); C=[[0]*k for _ in range(n)]
    for i in range(n):
        for p in range(m):
            if A[i][p]:
                for j in range(k): C[i][j]=(C[i][j]+A[i][p]*B[p][j])%MOD
    return C
def mpow(A,e):
    n=len(A); R=[[1 if i==j else 0 for j in range(n)] for i in range(n)]
    while e:
        if e&1: R=mul(R,A)
        A=mul(A,A); e//=2
    return R
if MODE==0:
    n=next(it)
    if n<3: print([0,0,1][n])
    else:
        A=[[1,1,1],[1,0,0],[0,1,0]]; R=mpow(A,n-2); print(R[0][0])
elif MODE==1:
    n=next(it)
    if n==0: print(1)
    elif n==1: print(1)
    elif n==2: print(2)
    else:
        A=[[1,1,1],[1,0,0],[0,1,0]]; R=mpow(A,n-2); print((2*R[0][0]+R[0][1]+R[0][2])%MOD)
elif MODE==2:
    n=next(it)
    if n==1: print(1)
    else:
        A=[[1,1],[1,0]]; R=mpow(A,n-2); print((2*R[0][0]+R[0][1])%MOD)
elif MODE==3:
    a,b,x0,x1,n=next(it),next(it),next(it),next(it),next(it)
    if n==0: print(x0%MOD)
    elif n==1: print(x1%MOD)
    else:
        R=mpow([[a%MOD,b%MOD],[1,0]],n-1); print((R[0][0]*x1+R[0][1]*x0)%MOD)
elif MODE==4:
    n=next(it); A=[[1,1],[1,0]]; R=mpow(A,n); print((R[0][0]*1+R[0][1]*2)%MOD)
else:
    n=next(it); f=[1]*(2*n+1)
    for i in range(1,2*n+1): f[i]=f[i-1]*i%MOD
    c=f[2*n]*pow(f[n]*f[n]%MOD,MOD-2,MOD)%MOD; print(c*pow(n+1,MOD-2,MOD)%MOD)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#define MODM 1000000007LL
static long long mpowmod(long long a, long long e) { long long r = 1; a %= MODM; if (a < 0) a += MODM; while (e) { if (e & 1) r = r * a % MODM; a = a * a % MODM; e >>= 1; } return r; }
static void mul2(long long A[3][3], long long B[3][3], long long C[3][3], int n) {
    for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) { long long s = 0; for (int k = 0; k < n; k++) s = (s + A[i][k] * B[k][j]) % MODM; C[i][j] = s; }
}
static void pown(long long A[3][3], long long e, long long R[3][3], int n) {
    long long T[3][3]; for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) { R[i][j] = (i == j); T[i][j] = A[i][j] % MODM; }
    long long U[3][3];
    while (e) { if (e & 1) { mul2(R, T, U, n); memcpy(R, U, sizeof(U)); } mul2(T, T, U, n); memcpy(T, U, sizeof(U)); e >>= 1; }
}
int main(void) {
    int mode = ${mode};
    long long A[3][3] = {{0}}, R[3][3] = {{0}};
    if (mode == 0) {
        long long n; if (scanf("%lld", &n) != 1) return 0;
        if (n < 3) { printf("%lld\n", n == 2 ? 1 : 0); return 0; }
        A[0][0]=1; A[0][1]=1; A[0][2]=1; A[1][0]=1; A[2][1]=1; pown(A, n - 2, R, 3); printf("%lld\n", R[0][0]);
    } else if (mode == 1) {
        long long n; if (scanf("%lld", &n) != 1) return 0;
        if (n <= 2) { printf("%lld\n", n == 2 ? 2 : 1); return 0; }
        A[0][0]=1; A[0][1]=1; A[0][2]=1; A[1][0]=1; A[2][1]=1; pown(A, n - 2, R, 3);
        printf("%lld\n", (2 * R[0][0] + R[0][1] + R[0][2]) % MODM);
    } else if (mode == 2) {
        long long n; if (scanf("%lld", &n) != 1) return 0;
        if (n == 1) { printf("1\n"); return 0; }
        A[0][0]=1; A[0][1]=1; A[1][0]=1; pown(A, n - 2, R, 2);
        printf("%lld\n", (2 * R[0][0] + R[0][1]) % MODM);
    } else if (mode == 3) {
        long long a, b, x0, x1, n; if (scanf("%lld %lld %lld %lld %lld", &a, &b, &x0, &x1, &n) != 5) return 0;
        if (n == 0) { printf("%lld\n", ((x0 % MODM) + MODM) % MODM); return 0; }
        if (n == 1) { printf("%lld\n", ((x1 % MODM) + MODM) % MODM); return 0; }
        A[0][0] = ((a % MODM) + MODM) % MODM; A[0][1] = ((b % MODM) + MODM) % MODM; A[1][0] = 1;
        pown(A, n - 1, R, 2);
        long long ans = (R[0][0] * (((x1 % MODM) + MODM) % MODM) + R[0][1] * (((x0 % MODM) + MODM) % MODM)) % MODM;
        printf("%lld\n", ans);
    } else if (mode == 4) {
        long long n; if (scanf("%lld", &n) != 1) return 0; A[0][0]=1; A[0][1]=1; A[1][0]=1; pown(A, n, R, 2); printf("%lld\n", (R[0][0] + 2 * R[0][1]) % MODM);
    } else {
        int n; if (scanf("%d", &n) != 1) return 0; long long f[1005]; f[0] = 1;
        for (int i = 1; i <= 2 * n; i++) f[i] = f[i - 1] * i % MODM;
        long long c = f[2 * n] * mpowmod(f[n] * f[n] % MODM, MODM - 2) % MODM;
        printf("%lld\n", c * mpowmod(n + 1, MODM - 2) % MODM);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
#define MODM 1000000007LL
static long long mpowmod(long long a, long long e) { long long r = 1; a %= MODM; if (a < 0) a += MODM; while (e) { if (e & 1) r = r * a % MODM; a = a * a % MODM; e >>= 1; } return r; }
using M3 = array<array<long long,3>,3>;
static M3 mul3(M3 A, M3 B) { M3 C{}; for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) for (int k = 0; k < 3; k++) C[i][j] = (C[i][j] + A[i][k] * B[k][j]) % MODM; return C; }
static M3 pow3(M3 A, long long e) { M3 R{}; for (int i = 0; i < 3; i++) R[i][i] = 1; while (e) { if (e & 1) R = mul3(R, A); A = mul3(A, A); e >>= 1; } return R; }
int main() {
    int mode = ${mode};
    if (mode == 0 || mode == 1) {
        long long n; if (!(cin >> n)) return 0;
        if (mode == 0) {
            if (n < 3) { cout << (n == 2 ? 1 : 0) << '\n'; return 0; }
            M3 A{}; A[0][0]=A[0][1]=A[0][2]=1; A[1][0]=1; A[2][1]=1; cout << pow3(A, n - 2)[0][0] << '\n';
        } else {
            if (n <= 2) { cout << (n == 2 ? 2 : 1) << '\n'; return 0; }
            M3 A{}; A[0][0]=A[0][1]=A[0][2]=1; A[1][0]=1; A[2][1]=1; M3 R = pow3(A, n - 2);
            cout << (2 * R[0][0] + R[0][1] + R[0][2]) % MODM << '\n';
        }
    } else if (mode == 2) {
        long long n; if (!(cin >> n)) return 0;
        if (n == 1) { cout << 1 << '\n'; return 0; }
        M3 A{}; A[0][0]=A[0][1]=1; A[1][0]=1; M3 R = pow3(A, n - 2);
        cout << (2 * R[0][0] + R[0][1]) % MODM << '\n';
    } else if (mode == 3) {
        long long a, b, x0, x1, n; if (!(cin >> a >> b >> x0 >> x1 >> n)) return 0;
        if (n == 0) { cout << ((x0 % MODM) + MODM) % MODM << '\n'; return 0; }
        if (n == 1) { cout << ((x1 % MODM) + MODM) % MODM << '\n'; return 0; }
        M3 A{}; A[0][0] = ((a % MODM) + MODM) % MODM; A[0][1] = ((b % MODM) + MODM) % MODM; A[1][0] = 1;
        M3 R = pow3(A, n - 1);
        cout << (R[0][0] * (((x1 % MODM) + MODM) % MODM) + R[0][1] * (((x0 % MODM) + MODM) % MODM)) % MODM << '\n';
    } else if (mode == 4) {
        long long n; if (!(cin >> n)) return 0; M3 A{}; A[0][0]=A[0][1]=1; A[1][0]=1; M3 R = pow3(A, n);
        cout << (R[0][0] + 2 * R[0][1]) % MODM << '\n';
    } else {
        int n; if (!(cin >> n)) return 0; vector<long long> f(2 * n + 1, 1);
        for (int i = 1; i <= 2 * n; i++) f[i] = f[i - 1] * i % MODM;
        long long c = f[2 * n] * mpowmod(f[n] * f[n] % MODM, MODM - 2) % MODM;
        cout << c * mpowmod(n + 1, MODM - 2) % MODM << '\n';
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...g1, ...g2, ...g3, ...g4, ...g5];
