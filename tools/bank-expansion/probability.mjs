/**
 * 题库扩容 2028 · 专题二：概率与期望（30 题）
 * 所有答案以模 1e9+7 的有理数表示：p/q 输出 p * q^{-1} mod MOD。
 */
import { buildGroup, tok } from './extra-util.mjs';

export const TOPIC = {
  key: 'probability', name: '概率与期望', icon: '🎲', level: '入门 → 进阶',
  description: '古典概型、条件概率与贝叶斯、期望的线性性、期望 DP、二项分布与常见随机过程，结果以模 1e9+7 的分数表示。',
};

const PMOD = String.raw`
#define MOD 1000000007LL
static long long mpow(long long a, long long e) {
    long long r = 1; a %= MOD; if (a < 0) a += MOD;
    while (e > 0) { if (e & 1) r = r * a % MOD; a = a * a % MOD; e >>= 1; }
    return r;
}
static long long minv(long long a) { return mpow(a, MOD - 2); }
static long long frac(long long p, long long q) { p %= MOD; q %= MOD; if (p < 0) p += MOD; if (q < 0) q += MOD; return p * minv(q) % MOD; }
`;

const g1Tests = mode => ({
  0: ['1','2','3','10','30','100'],
  1: ['2','5','7','9','10','12'],
  2: ['2','5','7','9','10','12'],
  3: ['1 1','3 2','10 5','99 1','100 100','12345 6789'],
  4: ['2 1','5 3','10 5','99 1','100 50','12345 6789'],
  5: ['1 1 2','2 1 3','5 1 2','10 2 3','30 1 6','100 1 10'],
}[mode].map(tok));

const g1 = buildGroup({
  prefix: 'PROB', kind: '古典概型', basic: '1 ≤ 参数 ≤ 20', full: '参数 ≤ 10^4',
  input: '一行，见题目描述。', output: '一个模 1e9+7 的整数（表示最简概率 p/q 的 p×q^{-1}）。',
  hint: '先数样本空间大小与有利事件数，再相除；模意义下的除法用费马小定理求逆元：a^{-1} ≡ a^{MOD-2}。',
  variants: [
    { key: 'COIN-HEADS', title: '硬币全正面', difficulty: 18, body: '抛 n 枚公平硬币，求全部为正面的概率（模 1e9+7）。', input: '一行 n。', output: '概率模 1e9+7。', explanation: 'n=1 时为 1/2，即 500000004；n=2 时为 1/4。' },
    { key: 'DICE-SUM-EQ', title: '两骰子和为指定值', difficulty: 22, body: '掷两个六面骰子，求点数之和恰好为 s 的概率（模 1e9+7）。', input: '一行 s（2≤s≤12）。', output: '概率模 1e9+7。', explanation: 's=7 时有 6 种，概率 6/36=1/6。' },
    { key: 'DICE-SUM-LE', title: '两骰子和不超过', difficulty: 22, body: '掷两个六面骰子，求点数之和不超过 s 的概率（模 1e9+7）。', input: '一行 s（2≤s≤12）。', output: '概率模 1e9+7。', explanation: 's=2 时只有 (1,1) 一种，概率 1/36。' },
    { key: 'BAG-BLACK', title: '摸出黑球', difficulty: 18, body: '袋中有 r 个红球、b 个黑球，随机摸出一个，求摸出黑球的概率（模 1e9+7）。', input: '一行 r b（r+b≥1）。', output: '概率模 1e9+7。', explanation: 'r=3,b=2 时概率 2/5。' },
    { key: 'TWO-RED', title: '不放回摸两红球', difficulty: 26, body: '袋中有 r 个红球、b 个黑球，不放回依次摸出两个，求两个都是红球的概率（模 1e9+7）。', input: '一行 r b（r,b≥0）。', output: '概率模 1e9+7。', explanation: 'r=2,b=1 时概率 2/3×1/2=1/3。' },
    { key: 'AT-LEAST-ONE', title: '至少一次成功', difficulty: 24, body: '独立重复 n 次试验，每次成功概率为 p/q，求至少成功一次的概率（模 1e9+7）。', input: '一行 n p q（n≥1，1≤q，0≤p≤q）。', output: '概率模 1e9+7。', explanation: 'n=1 时答案就是 p/q；一般用 1−(1−p/q)^n。' },
  ],
  tests: g1Tests,
  code: mode => ({
    py: String.raw`import sys
MOD=1000000007
MODE=${mode}
def inv(x): return pow(x%MOD,MOD-2,MOD)
def frac(p,q): return (p%MOD)*inv(q)%MOD
a=list(map(int,sys.stdin.readline().split()))
if MODE==0: print(pow(2,a[0],MOD)*inv(1)%MOD if False else inv(pow(2,a[0],MOD)))
elif MODE==1:
    s=a[0]; cnt=sum(1 for i in range(1,7) for j in range(1,7) if i+j==s); print(frac(cnt,36))
elif MODE==2:
    s=a[0]; cnt=sum(1 for i in range(1,7) for j in range(1,7) if i+j<=s); print(frac(cnt,36))
elif MODE==3:
    r,b=a; print(frac(b,r+b))
elif MODE==4:
    r,b=a; print(0 if r<2 else frac(r*(r-1),(r+b)*(r+b-1)))
else:
    n,p,q=a; base=(1-frac(p,q))%MOD; print((1-pow(base,n,MOD))%MOD)
`,
    c: String.raw`#include <stdio.h>
${PMOD}
int main(void) {
    int mode = ${mode};
    if (mode == 0) { int n; if (scanf("%d", &n) != 1) return 0; printf("%lld\n", minv(mpow(2, n))); }
    else if (mode == 1 || mode == 2) {
        int s; if (scanf("%d", &s) != 1) return 0; int cnt = 0;
        for (int i = 1; i <= 6; i++) for (int j = 1; j <= 6; j++) if (mode == 1 ? i + j == s : i + j <= s) cnt++;
        printf("%lld\n", frac(cnt, 36));
    } else if (mode == 3) { long long r, b; if (scanf("%lld %lld", &r, &b) != 2) return 0; printf("%lld\n", frac(b, r + b)); }
    else if (mode == 4) {
        long long r, b; if (scanf("%lld %lld", &r, &b) != 2) return 0;
        if (r < 2) printf("0\n"); else printf("%lld\n", frac(r * (r - 1), (r + b) * (r + b - 1)));
    } else {
        long long n, p, q; if (scanf("%lld %lld %lld", &n, &p, &q) != 3) return 0;
        long long base = (1 - frac(p, q) + MOD) % MOD;
        printf("%lld\n", (1 - mpow(base, n) + MOD) % MOD);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${PMOD}
int main() {
    int mode = ${mode};
    if (mode == 0) { long long n; if (!(cin >> n)) return 0; cout << minv(mpow(2, n)) << '\n'; }
    else if (mode == 1 || mode == 2) {
        int s; if (!(cin >> s)) return 0; int cnt = 0;
        for (int i = 1; i <= 6; i++) for (int j = 1; j <= 6; j++) if (mode == 1 ? i + j == s : i + j <= s) cnt++;
        cout << frac(cnt, 36) << '\n';
    } else if (mode == 3) { long long r, b; if (!(cin >> r >> b)) return 0; cout << frac(b, r + b) << '\n'; }
    else if (mode == 4) {
        long long r, b; if (!(cin >> r >> b)) return 0;
        if (r < 2) cout << 0 << '\n'; else cout << frac(r * (r - 1), (r + b) * (r + b - 1)) << '\n';
    } else {
        long long n, p, q; if (!(cin >> n >> p >> q)) return 0;
        long long base = (1 - frac(p, q) + MOD) % MOD;
        cout << (1 - mpow(base, n) + MOD) % MOD << '\n';
    }
    return 0;
}`,
  }),
});

const g2Tests = mode => ({
  0: ['4','6','10','100','101','1000'],
  1: ['1 2','1 3','2 5','3 4','7 10','1 100'],
  2: ['1 1 2','5 1 3','10 3 4','20 2 5','100 1 10','1000 7 10'],
  3: ['2','4','6','10','100','1000'],
  4: ['2','3','4','6','10','20'],
  5: ['1 3','2 5','10 20','0 10','-5 5','100 200'],
}[mode].map(tok));

const g2 = buildGroup({
  prefix: 'PROB', kind: '数学期望', basic: '1 ≤ 参数 ≤ 100', full: '参数 ≤ 10^4',
  input: '一行，见题目描述。', output: '期望值模 1e9+7（分数 p/q 表示为 p×q^{-1}）。',
  hint: '离散型期望 E=∑x·P(x)；利用期望的线性性把复杂随机变量拆成简单变量之和，再逐项求期望。',
  variants: [
    { key: 'EXP-DIE', title: '公平骰子期望', difficulty: 18, body: '掷一个 s 面公平骰子（点数 1…s），求点数期望（模 1e9+7）。', input: '一行 s。', output: '期望模 1e9+7。', explanation: 's=6 时期望为 (1+2+…+6)/6=7/2。' },
    { key: 'EXP-GEOMETRIC', title: '首次成功的期望次数', difficulty: 24, body: '每次独立试验成功概率为 p/q，求第一次成功所需的期望试验次数（模 1e9+7）。', input: '一行 p q（q≥1，0<p≤q）。', output: '期望模 1e9+7。', explanation: 'p/q=1/2 时期望为 2。' },
    { key: 'EXP-BINOMIAL', title: '二项期望', difficulty: 20, body: '进行 n 次独立试验，每次成功概率为 p/q，求成功次数的期望（模 1e9+7）。', input: '一行 n p q。', output: '期望模 1e9+7。', explanation: '期望为 n·p/q。' },
    { key: 'EXP-SUM-DICE', title: '两骰子点数和期望', difficulty: 18, body: '掷两个 s 面公平骰子，求点数之和的期望（模 1e9+7）。', input: '一行 s。', output: '期望模 1e9+7。', explanation: '两个公平骰子的期望和等于各自期望之和，即 s+1。' },
    { key: 'EXP-MAX-TWO-DICE', title: '两骰子最大值的期望', difficulty: 28, body: '掷两个 s 面公平骰子，求两者点数最大值的期望（模 1e9+7）。', input: '一行 s。', output: '期望模 1e9+7。', explanation: '最大值为 k 的情形有 k²-(k-1)²=2k-1 种，按 ∑k(2k-1)/s² 计算。' },
    { key: 'EXP-RANGE-UNIFORM', title: '区间随机数期望', difficulty: 16, body: '从整数 l,l+1,…,r 中等概率选一个数，求其期望（模 1e9+7）。', input: '一行 l r（l≤r，可含负数）。', output: '期望模 1e9+7。', explanation: '[1,3] 的期望为 2；[l,r] 的期望为 (l+r)/2。' },
  ],
  tests: g2Tests,
  code: mode => ({
    py: String.raw`import sys
MOD=1000000007
MODE=${mode}
def inv(x): return pow(x%MOD,MOD-2,MOD)
def frac(p,q): return (p%MOD)*inv(q)%MOD
a=list(map(int,sys.stdin.readline().split()))
if MODE==0: print(frac(a[0]+1,2))
elif MODE==1: print(frac(a[1],a[0]))
elif MODE==2: print(frac(a[0]*a[1],a[2]))
elif MODE==3: print((a[0]+1)%MOD)
elif MODE==4:
    s=a[0]; total=sum(k*(2*k-1) for k in range(1,s+1)); print(frac(total,s*s))
else:
    l,r=a; print(frac(l+r,2))
`,
    c: String.raw`#include <stdio.h>
${PMOD}
int main(void) {
    int mode = ${mode};
    if (mode == 0) { long long s; if (scanf("%lld", &s) != 1) return 0; printf("%lld\n", frac(s + 1, 2)); }
    else if (mode == 1) { long long p, q; if (scanf("%lld %lld", &p, &q) != 2) return 0; printf("%lld\n", frac(q, p)); }
    else if (mode == 2) { long long n, p, q; if (scanf("%lld %lld %lld", &n, &p, &q) != 3) return 0; printf("%lld\n", frac(n * p, q)); }
    else if (mode == 3) { long long s; if (scanf("%lld", &s) != 1) return 0; printf("%lld\n", (s + 1) % MOD); }
    else if (mode == 4) {
        long long s; if (scanf("%lld", &s) != 1) return 0; long long total = 0;
        for (long long k = 1; k <= s; k++) total = (total + k * (2 * k - 1)) % MOD;
        printf("%lld\n", frac(total, s * s));
    } else { long long l, r; if (scanf("%lld %lld", &l, &r) != 2) return 0; printf("%lld\n", frac(l + r, 2)); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${PMOD}
int main() {
    int mode = ${mode};
    if (mode == 0) { long long s; if (!(cin >> s)) return 0; cout << frac(s + 1, 2) << '\n'; }
    else if (mode == 1) { long long p, q; if (!(cin >> p >> q)) return 0; cout << frac(q, p) << '\n'; }
    else if (mode == 2) { long long n, p, q; if (!(cin >> n >> p >> q)) return 0; cout << frac(n * p, q) << '\n'; }
    else if (mode == 3) { long long s; if (!(cin >> s)) return 0; cout << (s + 1) % MOD << '\n'; }
    else if (mode == 4) {
        long long s; if (!(cin >> s)) return 0; long long total = 0;
        for (long long k = 1; k <= s; k++) total = (total + k * (2 * k - 1)) % MOD;
        cout << frac(total, s * s) << '\n';
    } else { long long l, r; if (!(cin >> l >> r)) return 0; cout << frac(l + r, 2) << '\n'; }
    return 0;
}`,
  }),
});

const g3Tests = mode => ({
  0: ['1','2','3','5','10','100'],
  1: ['1','2','3','5','10','100'],
  2: ['1','2','3','5','10','30'],
  3: ['1','2','5','10','50','1000'],
  4: ['2 1','5 2','10 3','10 5','100 1','100 50'],
  5: ['1 1','2 2','5 3','10 4','30 5','100 10'],
}[mode].map(tok));

const g3 = buildGroup({
  prefix: 'PROB', kind: '期望与随机过程', basic: '1 ≤ 参数 ≤ 100', full: '参数 ≤ 1000',
  input: '一行，见题目描述。', output: '期望模 1e9+7。',
  hint: '递推期望时先写清状态转移 E(i)=1+∑P(i→j)E(j)；若状态图是线性的可从边界倒推或用线性性。',
  variants: [
    { key: 'EXP-STAIRS', title: '随机上楼梯', difficulty: 32, body: '从第 0 级出发，每次等概率向上走 1 级或 2 级；到达或超过第 n 级时停止。求步数期望（模 1e9+7）。', input: '一行 n。', output: '期望模 1e9+7。', explanation: 'E(i)=1+(E(i+1)+E(i+2))/2，越界状态 E=0，从后往前算。' },
    { key: 'COUPON-ALL', title: '集齐全部种类', difficulty: 32, body: '每次随机获得 n 种物品之一（等概率），求集齐全部 n 种所需次数的期望（模 1e9+7）。', input: '一行 n。', output: '期望模 1e9+7。', explanation: '已有 k 种时获得新种类的概率为 (n−k)/n，期望时间为 n/(n−k)，总和为 n·H_n。' },
    { key: 'CONSECUTIVE-HEADS', title: '连续 k 次正面的期望', difficulty: 36, score: 15, body: '不断抛公平硬币直到首次出现连续 k 次正面，求抛掷次数的期望（模 1e9+7）。', input: '一行 k。', output: '期望模 1e9+7。', explanation: '经典结论为 2^{k+1}−2；例如 k=2 时是 6。' },
    { key: 'EXP-ABS-DIFF', title: '两随机数差的期望', difficulty: 28, body: '独立地从 1…n 中等概率各取一个整数 X、Y，求 |X−Y| 的期望（模 1e9+7）。', input: '一行 n。', output: '期望模 1e9+7。', explanation: '∑|i−j|/n² = (n²−1)/(3n)。' },
    { key: 'EXP-NONEMPTY-BINS', title: '非空盒子期望数', difficulty: 30, body: '把 n 个球独立等概率放入 m 个盒子，求非空盒子数的期望（模 1e9+7）。', input: '一行 n m（m≥1）。', output: '期望模 1e9+7。', explanation: '对每个盒子用线性性：它非空的概率为 1−(1−1/m)^n，共 m 个盒子。' },
    { key: 'EXP-ABSORB-WALK', title: '随机游走吸收时间', difficulty: 40, score: 15, body: '在 0,1,…,n 上做对称随机游走，起点为 k（0≤k≤n），到达 0 或 n 时停止。求期望步数（模 1e9+7）。', input: '一行 n k。', output: '期望模 1e9+7。', explanation: '到达两端的期望步数为 k(n−k)。' },
  ],
  tests: g3Tests,
  code: mode => ({
    py: String.raw`import sys
MOD=1000000007
MODE=${mode}
def inv(x): return pow(x%MOD,MOD-2,MOD)
def frac(p,q): return (p%MOD)*inv(q)%MOD
a=list(map(int,sys.stdin.readline().split()))
if MODE==0:
    n=a[0]; e=[0]*(n+3)
    for i in range(n-1,-1,-1): e[i]=(1+frac(e[i+1]+e[i+2],2))%MOD
    print(e[0])
elif MODE==1:
    n=a[0]; print((n*sum(inv(k) for k in range(1,n+1)))%MOD)
elif MODE==2:
    k=a[0]; print((pow(2,k+1,MOD)-2)%MOD)
elif MODE==3:
    n=a[0]; print(frac(n*n-1,3*n))
elif MODE==4:
    n,k=a; print((k*(n-k))%MOD)
else:
    n,m=a; base=(1-frac(1,m))%MOD; print((m*(1-pow(base,n,MOD)))%MOD)
`,
    c: String.raw`#include <stdio.h>
${PMOD}
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        int n; if (scanf("%d", &n) != 1) return 0; long long e[2005]; e[n] = e[n + 1] = 0;
        for (int i = n - 1; i >= 0; i--) e[i] = (1 + frac(e[i + 1] + e[i + 2], 2)) % MOD;
        printf("%lld\n", e[0]);
    } else if (mode == 1) {
        int n; if (scanf("%d", &n) != 1) return 0; long long h = 0;
        for (int k = 1; k <= n; k++) h = (h + minv(k)) % MOD;
        printf("%lld\n", n * h % MOD);
    } else if (mode == 2) { int k; if (scanf("%d", &k) != 1) return 0; printf("%lld\n", (mpow(2, k + 1) - 2 + MOD) % MOD); }
    else if (mode == 3) { long long n; if (scanf("%lld", &n) != 1) return 0; printf("%lld\n", frac(n * n - 1, 3 * n)); }
    else if (mode == 4) { long long n, k; if (scanf("%lld %lld", &n, &k) != 2) return 0; printf("%lld\n", k * (n - k) % MOD); }
    else {
        long long n, m; if (scanf("%lld %lld", &n, &m) != 2) return 0;
        long long base = (1 - frac(1, m) + MOD) % MOD;
        printf("%lld\n", m * ((1 - mpow(base, n) + MOD) % MOD) % MOD);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${PMOD}
int main() {
    int mode = ${mode};
    if (mode == 0) {
        int n; if (!(cin >> n)) return 0; vector<long long> e(n + 3, 0);
        for (int i = n - 1; i >= 0; i--) e[i] = (1 + frac(e[i + 1] + e[i + 2], 2)) % MOD;
        cout << e[0] << '\n';
    } else if (mode == 1) {
        long long n; if (!(cin >> n)) return 0; long long h = 0;
        for (int k = 1; k <= n; k++) h = (h + minv(k)) % MOD;
        cout << n * h % MOD << '\n';
    } else if (mode == 2) { long long k; if (!(cin >> k)) return 0; cout << (mpow(2, k + 1) - 2 + MOD) % MOD << '\n'; }
    else if (mode == 3) { long long n; if (!(cin >> n)) return 0; cout << frac(n * n - 1, 3 * n) << '\n'; }
    else if (mode == 4) { long long n, k; if (!(cin >> n >> k)) return 0; cout << k % MOD * ((n - k) % MOD) % MOD << '\n'; }
    else {
        long long n, m; if (!(cin >> n >> m)) return 0;
        long long base = (1 - frac(1, m) + MOD) % MOD;
        cout << m * ((1 - mpow(base, n) + MOD) % MOD) % MOD << '\n';
    }
    return 0;
}`,
  }),
});

const g4Tests = mode => ({
  0: ['1','2','3','4','10','50'],
  1: ['2','5','7','9','10','12'],
  2: ['1 2 1 3','1 3 1 4','2 5 1 2','3 4 2 3','7 10 3 10','1 100 1 100'],
  3: ['1 2 1 3','1 3 1 4','2 5 1 2','3 4 2 3','7 10 3 10','1 100 1 100'],
  4: ['2','5','7','9','10','12'],
  5: ['1','2','3','5','10','50'],
}[mode].map(tok));

const g4 = buildGroup({
  prefix: 'PROB', kind: '条件概率与贝叶斯', basic: '1 ≤ 参数 ≤ 20', full: '参数 ≤ 100',
  input: '一行，见题目描述。', output: '概率模 1e9+7。',
  hint: '条件概率 P(A|B)=P(AB)/P(B)；贝叶斯公式把先验与似然相乘后归一化，注意分母不为 0。',
  variants: [
    { key: 'COND-FIRST-HEAD', title: '已知有正面时首次为正面', difficulty: 26, body: '抛 n 枚公平硬币，已知至少出现一次正面，求第一枚是正面的概率（模 1e9+7）。', input: '一行 n。', output: '概率模 1e9+7。', explanation: 'P(第一枚正)=1/2，P(至少一正)=1−2^{-n}，相除即可。' },
    { key: 'COND-DICE-EVEN', title: '两骰子和为偶数', difficulty: 24, body: '掷两个六面骰子，已知点数之和至少为 k，求点数之和为偶数的条件概率（模 1e9+7）。', input: '一行 k（2≤k≤12）。', output: '概率模 1e9+7。', explanation: '统计满足和≥k的 36 个结果中，和为偶数的个数相除。' },
    { key: 'BAYES-PRIOR-HALF', title: '等先验贝叶斯', difficulty: 30, body: '两个来源 A、B 先验概率各为 1/2，事件 D 在 A 下概率为 p1/q1、在 B 下为 p2/q2。求 P(A|D)（模 1e9+7）。', input: '一行四个整数 p1 q1 p2 q2。', output: '条件概率模 1e9+7。', explanation: 'P(A|D)=P(D|A)/(P(D|A)+P(D|B))（先验相等时约掉）。' },
    { key: 'TOTAL-PROB', title: '全概率', difficulty: 26, body: '同上一题条件：两个来源先验各 1/2，P(D|A)=p1/q1，P(D|B)=p2/q2。求 P(D)（模 1e9+7）。', input: '一行四个整数 p1 q1 p2 q2。', output: '概率模 1e9+7。', explanation: 'P(D)=1/2·P(D|A)+1/2·P(D|B)。' },
    { key: 'COND-DICE-PARITY', title: '已知和为偶数且不小于 k', difficulty: 28, body: '掷两个六面骰子，已知点数和为偶数，求点数和至少为 k 的条件概率（模 1e9+7）。', input: '一行 k（2≤k≤12）。', output: '概率模 1e9+7。', explanation: '和为偶数的结果有 18 个，其中和≥k 的个数除以 18。' },
    { key: 'COND-EXACTLY-ONE-SIX', title: '已知有六时恰好一个六', difficulty: 34, score: 12, body: '掷 n 个六面骰子，已知至少出现一个 6，求恰好出现一个 6 的条件概率（模 1e9+7）。', input: '一行 n。', output: '概率模 1e9+7。', explanation: 'P(恰一六)=n·(1/6)·(5/6)^{n-1}，P(至少一六)=1−(5/6)^n，相除。' },
  ],
  tests: g4Tests,
  code: mode => ({
    py: String.raw`import sys
MOD=1000000007
MODE=${mode}
def inv(x): return pow(x%MOD,MOD-2,MOD)
def frac(p,q): return (p%MOD)*inv(q)%MOD
a=list(map(int,sys.stdin.readline().split()))
if MODE==0:
    n=a[0]; print(frac(1,2)*inv((1-inv(pow(2,n,MOD)))%MOD)%MOD)
elif MODE==1 or MODE==4:
    k=a[0]; ev=sum(1 for i in range(1,7) for j in range(1,7) if i+j>=k and (i+j)%2==0)
    den=sum(1 for i in range(1,7) for j in range(1,7) if i+j>=k) if MODE==1 else 18
    print(frac(ev,den))
elif MODE==2 or MODE==3:
    p1,q1,p2,q2=a; d1=frac(p1,q1); d2=frac(p2,q2)
    if MODE==2: print(d1*inv((d1+d2)%MOD)%MOD)
    else: print(frac(d1+d2,2))
else:
    n=a[0]; one=frac(n*pow(5,n-1,MOD),pow(6,n,MOD)); atleast=(1-frac(pow(5,n,MOD),pow(6,n,MOD)))%MOD
    print(one*inv(atleast)%MOD)
`,
    c: String.raw`#include <stdio.h>
${PMOD}
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        int n; if (scanf("%d", &n) != 1) return 0; long long den = (1 - minv(mpow(2, n)) + MOD) % MOD;
        printf("%lld\n", frac(1, 2) * minv(den) % MOD);
    } else if (mode == 1 || mode == 4) {
        int k; if (scanf("%d", &k) != 1) return 0; int ev = 0, den = 0;
        for (int i = 1; i <= 6; i++) for (int j = 1; j <= 6; j++) {
            if (i + j >= k && (i + j) % 2 == 0) ev++;
            if (i + j >= k) den++;
        }
        if (mode == 4) den = 18;
        printf("%lld\n", frac(ev, den));
    } else if (mode == 2 || mode == 3) {
        long long p1, q1, p2, q2; if (scanf("%lld %lld %lld %lld", &p1, &q1, &p2, &q2) != 4) return 0;
        long long d1 = frac(p1, q1), d2 = frac(p2, q2);
        if (mode == 2) printf("%lld\n", d1 * minv((d1 + d2) % MOD) % MOD);
        else printf("%lld\n", frac(d1 + d2, 2));
    } else {
        int n; if (scanf("%d", &n) != 1) return 0;
        long long one = frac((long long)n * mpow(5, n - 1) % MOD, mpow(6, n));
        long long atleast = (1 - frac(mpow(5, n), mpow(6, n)) + MOD) % MOD;
        printf("%lld\n", one * minv(atleast) % MOD);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${PMOD}
int main() {
    int mode = ${mode};
    if (mode == 0) {
        long long n; if (!(cin >> n)) return 0; long long den = (1 - minv(mpow(2, n)) + MOD) % MOD;
        cout << frac(1, 2) * minv(den) % MOD << '\n';
    } else if (mode == 1 || mode == 4) {
        int k; if (!(cin >> k)) return 0; int ev = 0, den = 0;
        for (int i = 1; i <= 6; i++) for (int j = 1; j <= 6; j++) {
            if (i + j >= k && (i + j) % 2 == 0) ev++;
            if (i + j >= k) den++;
        }
        if (mode == 4) den = 18;
        cout << frac(ev, den) << '\n';
    } else if (mode == 2 || mode == 3) {
        long long p1, q1, p2, q2; if (!(cin >> p1 >> q1 >> p2 >> q2)) return 0;
        long long d1 = frac(p1, q1), d2 = frac(p2, q2);
        if (mode == 2) cout << d1 * minv((d1 + d2) % MOD) % MOD << '\n';
        else cout << frac(d1 + d2, 2) << '\n';
    } else {
        long long n; if (!(cin >> n)) return 0;
        long long one = frac(n * mpow(5, n - 1) % MOD, mpow(6, n));
        long long atleast = (1 - frac(mpow(5, n), mpow(6, n)) + MOD) % MOD;
        cout << one * minv(atleast) % MOD << '\n';
    }
    return 0;
}`,
  }),
});

const g5Tests = mode => ({
  0: ['4 2','5 0','6 3','10 5','30 10','100 50'],
  1: ['4 2','5 0','6 3','10 5','30 10','100 50'],
  2: ['1 2 1','2 3 2','1 2 3','3 4 2','2 5 5','5 6 4'],
  3: ['1','2','3','10','50','100'],
  4: ['1 365','2 365','5 365','10 365','23 365','50 1000'],
  5: ['1','2','3','10','50','100'],
}[mode].map(tok));

const g5 = buildGroup({
  prefix: 'PROB', kind: '二项分布与应用', basic: '1 ≤ 参数 ≤ 30', full: '参数 ≤ 1000',
  input: '一行，见题目描述。', output: '概率模 1e9+7。',
  hint: '二项分布概率为 C(n,k)(1/2)^n 或 C(n,k)p^k(1−p)^{n−k}；组合数用阶乘或 Pascal 递推，注意取模与逆元。',
  variants: [
    { key: 'BINOMIAL-EXACT', title: '恰好 k 次正面', difficulty: 24, body: '抛 n 枚公平硬币，求恰好出现 k 次正面的概率（模 1e9+7）。', input: '一行 n k（0≤k≤n）。', output: '概率模 1e9+7。', explanation: '概率为 C(n,k)/2^n。' },
    { key: 'BINOMIAL-AT-LEAST', title: '至少 k 次正面', difficulty: 28, body: '抛 n 枚公平硬币，求至少出现 k 次正面的概率（模 1e9+7）。', input: '一行 n k（0≤k≤n）。', output: '概率模 1e9+7。', explanation: '对 i=k…n 累加 C(n,i)/2^n。' },
    { key: 'FIRST-TO-K', title: '抢 k 胜制', difficulty: 38, score: 15, body: '甲乙比赛，每局甲胜概率为 p/q，先赢 k 局者获胜。求甲最终获胜的概率（模 1e9+7）。', input: '一行 p q k（0<p≤q，1≤k≤10）。', output: '概率模 1e9+7。', explanation: '甲在第 k+i 局结束获胜的概率为 C(k−1+i,i)(p/q)^k(1−p/q)^i，对 i=0…k−1 求和。' },
    { key: 'AT-LEAST-ONE-SIX', title: '至少出现一个六', difficulty: 20, body: '掷 n 个六面骰子，求至少出现一个 6 的概率（模 1e9+7）。', input: '一行 n。', output: '概率模 1e9+7。', explanation: '用对立事件 1−(5/6)^n。' },
    { key: 'BIRTHDAY-COLLISION', title: '生日碰撞', difficulty: 32, body: 'n 个人各自等概率出生在 d 天中的一天，求至少两人同一天生日的概率（模 1e9+7）。', input: '一行 n d（1≤n≤d）。', output: '概率模 1e9+7。', explanation: '无人同天的概率为 d(d−1)…(d−n+1)/d^n，取补集。' },
    { key: 'AT-LEAST-ONE-EVEN', title: '至少一个偶数点', difficulty: 20, body: '掷 n 个公平六面骰子，求至少出现一个偶数点数的概率（模 1e9+7）。', input: '一行 n。', output: '概率模 1e9+7。', explanation: '每次出现奇数的概率为 1/2，用 1−(1/2)^n。' },
  ],
  tests: g5Tests,
  code: mode => ({
    py: String.raw`import sys, math
MOD=1000000007
MODE=${mode}
def inv(x): return pow(x%MOD,MOD-2,MOD)
def frac(p,q): return (p%MOD)*inv(q)%MOD
a=list(map(int,sys.stdin.readline().split()))
if MODE==0:
    n,k=a; print(frac(math.comb(n,k),pow(2,n,MOD)))
elif MODE==1:
    n,k=a; print(frac(sum(math.comb(n,i) for i in range(k,n+1)),pow(2,n,MOD)))
elif MODE==2:
    p,q,k=a; pa=frac(p,q); pb=(1-pa)%MOD; ans=0
    for i in range(k):
        ans=(ans+math.comb(k-1+i,i)*pow(pa,k,MOD)%MOD*pow(pb,i,MOD))%MOD
    print(ans)
elif MODE==3:
    n=a[0]; print((1-frac(pow(5,n,MOD),pow(6,n,MOD)))%MOD)
elif MODE==4:
    n,d=a; p=1
    for i in range(n): p=p*frac(d-i,d)%MOD
    print((1-p)%MOD)
else:
    n=a[0]; print((1-inv(pow(2,n,MOD)))%MOD)
`,
    c: String.raw`#include <stdio.h>
${PMOD}
static long long comb(int n, int k) {
    if (k < 0 || k > n) return 0;
    long long num = 1, den = 1;
    for (int i = 1; i <= k; i++) { num = num * (n - k + i) % MOD; den = den * i % MOD; }
    return num * minv(den) % MOD;
}
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        int n, k; if (scanf("%d %d", &n, &k) != 2) return 0; printf("%lld\n", comb(n, k) * minv(mpow(2, n)) % MOD);
    } else if (mode == 1) {
        int n, k; if (scanf("%d %d", &n, &k) != 2) return 0; long long s = 0;
        for (int i = k; i <= n; i++) s = (s + comb(n, i)) % MOD;
        printf("%lld\n", s * minv(mpow(2, n)) % MOD);
    } else if (mode == 2) {
        long long p, q; int k; if (scanf("%lld %lld %d", &p, &q, &k) != 3) return 0;
        long long pa = frac(p, q), pb = (1 - pa + MOD) % MOD, ans = 0;
        for (int i = 0; i < k; i++) ans = (ans + comb(k - 1 + i, i) * mpow(pa, k) % MOD * mpow(pb, i)) % MOD;
        printf("%lld\n", ans);
    } else if (mode == 3) { int n; if (scanf("%d", &n) != 1) return 0; printf("%lld\n", (1 - frac(mpow(5, n), mpow(6, n)) + MOD) % MOD); }
    else if (mode == 4) {
        int n, d; if (scanf("%d %d", &n, &d) != 2) return 0; long long p = 1;
        for (int i = 0; i < n; i++) p = p * frac(d - i, d) % MOD;
        printf("%lld\n", (1 - p + MOD) % MOD);
    } else { int n; if (scanf("%d", &n) != 1) return 0; printf("%lld\n", (1 - minv(mpow(2, n)) + MOD) % MOD); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${PMOD}
static long long comb(int n, int k) {
    if (k < 0 || k > n) return 0;
    long long num = 1, den = 1;
    for (int i = 1; i <= k; i++) { num = num * (n - k + i) % MOD; den = den * i % MOD; }
    return num * minv(den) % MOD;
}
int main() {
    int mode = ${mode};
    if (mode == 0) {
        int n, k; if (!(cin >> n >> k)) return 0; cout << comb(n, k) * minv(mpow(2, n)) % MOD << '\n';
    } else if (mode == 1) {
        int n, k; if (!(cin >> n >> k)) return 0; long long s = 0;
        for (int i = k; i <= n; i++) s = (s + comb(n, i)) % MOD;
        cout << s * minv(mpow(2, n)) % MOD << '\n';
    } else if (mode == 2) {
        long long p, q; int k; if (!(cin >> p >> q >> k)) return 0;
        long long pa = frac(p, q), pb = (1 - pa + MOD) % MOD, ans = 0;
        for (int i = 0; i < k; i++) ans = (ans + comb(k - 1 + i, i) * mpow(pa, k) % MOD * mpow(pb, i)) % MOD;
        cout << ans << '\n';
    } else if (mode == 3) { int n; if (!(cin >> n)) return 0; cout << (1 - frac(mpow(5, n), mpow(6, n)) + MOD) % MOD << '\n'; }
    else if (mode == 4) {
        int n, d; if (!(cin >> n >> d)) return 0; long long p = 1;
        for (int i = 0; i < n; i++) p = p * frac(d - i, d) % MOD;
        cout << (1 - p + MOD) % MOD << '\n';
    } else { int n; if (!(cin >> n)) return 0; cout << (1 - minv(mpow(2, n)) + MOD) % MOD << '\n'; }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...g1, ...g2, ...g3, ...g4, ...g5];
