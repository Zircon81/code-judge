/**
 * 题库扩容 2028 · 专题六：树状数组与线段树（30 题）
 */
import { buildGroup, tok } from './extra-util.mjs';
import { lcg, ints } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'segment-tree', name: '树状数组与线段树', icon: '🌲', level: '进阶',
  description: '树状数组、单点修改与区间查询、懒标记区间修改、离散化扫描线，以及最大子段和与最长连续段等线段树进阶应用。',
};

const randOps = (mode, seed, n, q) => {
  const r = lcg(seed); const arr = ints(seed + 7, n, 0, 9); const lines = [`${n} ${q}`, arr.join(' ')]; const cur = [...arr];
  for (let t = 0; t < q; t++) {
    const a = 1 + Math.floor(r() * n), b = 1 + Math.floor(r() * n);
    const l = Math.min(a, b), rr = Math.max(a, b);
    if (mode === 0) { if (r() < 0.5) { const i = 1 + Math.floor(r() * n); lines.push(`1 ${i} ${1 + Math.floor(r() * 9)}`); } else lines.push(`2 ${1 + Math.floor(r() * n)}`); }
    else if (mode === 1) { if (r() < 0.5) { const i = 1 + Math.floor(r() * n); lines.push(`1 ${i} ${1 + Math.floor(r() * 9)}`); } else lines.push(`2 ${l} ${rr}`); }
    else if (mode === 2) { if (r() < 0.5) { lines.push(`1 ${l} ${rr} ${1 + Math.floor(r() * 5)}`); } else lines.push(`2 ${1 + Math.floor(r() * n)}`); }
    else if (mode === 3) { if (r() < 0.5) lines.push(`1 ${l} ${rr} ${1 + Math.floor(r() * 5)}`); else lines.push(`2 ${l} ${rr}`); }
    else { if (r() < 0.5) lines.push(`1 ${1 + Math.floor(r() * n)} ${1 + Math.floor(r() * 4)}`); else lines.push(`2 ${1 + Math.floor(r() * n)}`); }
  }
  return lines.join('\n') + '\n';
};
const bitArrays = mode => {
  const list = [
    randOps(mode, 11, 4, 5), randOps(mode, 12, 5, 6), randOps(mode, 13, 6, 6), randOps(mode, 14, 5, 5),
    randOps(mode, 15, 20, 25), randOps(mode, 16, 30, 35),
  ];
  return list.map(tok);
};
const g1Tests = mode => {
  if (mode === 5) return [['3 3 1 2'],['5 5 4 3 2 1'],['4 1 2 2 3'],['4 5 1 1 1'],['10 10 9 8 7 6 5 4 3 2 1'],['10 1 2 3 4 5 6 7 8 9 10']].map(a => tok(a.join(' ') + '\n'));
  if (mode === 4) {
    // counts array and lower_bound queries
    const r = (seed, n, q) => { const a = ints(seed, n, 1, 3); const lines = [`${n} ${q}`, a.join(' ')]; let sum = a.reduce((x, y) => x + y, 0); const lr = lcg(seed + 3);
      for (let t = 0; t < q; t++) { if (t % 2 === 0) { const k = 1 + Math.floor(lr() * sum); lines.push(`2 ${k}`); } else { const i = 1 + Math.floor(lr() * n); const v = 1 + Math.floor(lr() * 3); lines.push(`1 ${i} ${v}`); sum += v; } }
      return lines.join('\n') + '\n'; };
    return [r(21, 4, 4), r(22, 5, 5), r(23, 6, 5), r(24, 5, 4), r(25, 12, 12), r(26, 15, 14)].map(tok);
  }
  return bitArrays(mode);
};
const g1 = buildGroup({
  prefix: 'SEG', kind: '树状数组基础', basic: '1 ≤ n,q ≤ 10', full: '1 ≤ n,q ≤ 10^4',
  input: '第一行 n q，第二行 n 个整数，接下来 q 行操作（见题目描述，下标从 1 开始）。', output: '对每个查询输出一行结果。',
  hint: '树状数组 bit[i] 维护区间 (i−lowbit(i), i] 的和：修改时 i+=lowbit(i)，前缀查询时 i−=lowbit(i)；区间加需要维护差分数组。',
  variants: [
    { key: 'PREFIX-SUM', title: '单点加与前缀和', difficulty: 24, body: '初始数组 a1…an；操作 `1 i x` 令 ai 增加 x，操作 `2 i` 查询 a1+…+ai，输出每个查询结果。', input: '第一行 n q，第二行数组，接下来 q 行操作。', output: '每次查询一行。', explanation: '用树状数组维护前缀和。' },
    { key: 'RANGE-SUM', title: '单点加与区间和', difficulty: 26, body: '操作 `1 i x` 令 ai 增加 x，操作 `2 l r` 查询 al+…+ar，输出每个查询结果。', input: '第一行 n q，第二行数组，接下来 q 行操作。', output: '每次查询一行。', explanation: '区间和等于两个前缀和之差。' },
    { key: 'RANGE-ADD-POINT', title: '区间加与单点查询', difficulty: 28, body: '操作 `1 l r x` 令 al…ar 都增加 x，操作 `2 i` 查询 ai，输出每个查询结果。', input: '第一行 n q，第二行数组，接下来 q 行操作。', output: '每次查询一行。', explanation: '用差分数组上的树状数组维护区间加的差分。' },
    { key: 'RANGE-ADD-SUM', title: '区间加与区间和', difficulty: 38, score: 15, body: '操作 `1 l r x` 令 al…ar 都增加 x，操作 `2 l r` 查询 al+…+ar，输出每个查询结果。', input: '第一行 n q，第二行数组，接下来 q 行操作。', output: '每次查询一行。', explanation: '需要两个树状数组维护前缀和的前缀。' },
    { key: 'LOWER-BOUND', title: '树状数组二分', difficulty: 34, score: 15, body: '初始有 n 个正整数 a1…an。操作 `1 i x` 令 ai 增加 x；操作 `2 k` 求最小的下标 i 使 a1+…+ai ≥ k（保证 k 不超过当前总和），输出 i。', input: '第一行 n q，第二行正整数数组，接下来 q 行操作。', output: '每次查询输出一行。', explanation: '利用树状数组的二进制倍增从高位向低位定位第一个前缀和 ≥k 的位置。' },
    { key: 'INVERSION-COUNT', title: '逆序对计数', difficulty: 30, body: '输入 n 个整数，输出满足 i<j 且 ai>aj 的对数。', input: '第一行 n，第二行 n 个整数。', output: '一个整数。', explanation: '可用树状数组配合离散化统计每个数右侧比它小的个数。' },
  ],
  tests: g1Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
data=list(map(int,sys.stdin.buffer.read().split())); it=iter(data)
if MODE==5:
    n=next(it); a=[next(it) for _ in range(n)]; print(sum(1 for i in range(n) for j in range(i+1,n) if a[i]>a[j]))
else:
    n=next(it); q=next(it); a=[0]+[next(it) for _ in range(n)]
    bit=[0]*(n+3); bit2=[0]*(n+3)
    def add(B,i,v):
        while i<=n: B[i]+=v; i+=i&-i
    def pref(B,i):
        s=0
        while i>0: s+=B[i]; i-=i&-i
        return s
    if MODE in (0,1,2,3):
        for i in range(1,n+1):
            if MODE in (0,1): add(bit,i,a[i])
            else:
                d=a[i]-a[i-1]; add(bit,i,d); add(bit2,i,d*(i-1))
    else:
        for i in range(1,n+1): add(bit,i,a[i])
    out=[]
    for _ in range(q):
        op=next(it)
        if MODE==4:
            if op==1:
                i=next(it); x=next(it); add(bit,i,x)
            else:
                k=next(it); idx=0; acc=0; pw=1
                while (pw<<1)<=n: pw<<=1
                step=pw
                while step:
                    nxt=idx+step
                    if nxt<=n and acc+bit[nxt]<k: idx=nxt; acc+=bit[nxt]
                    step>>=1
                out.append(str(idx+1))
        elif MODE==0:
            if op==1:
                i=next(it); x=next(it); add(bit,i,x)
            else:
                i=next(it); out.append(str(pref(bit,i)))
        elif MODE==1:
            if op==1: i=next(it); x=next(it); add(bit,i,x)
            else: l=next(it); r=next(it); out.append(str(pref(bit,r)-pref(bit,l-1)))
        elif MODE==2:
            if op==1:
                l=next(it); r=next(it); x=next(it); add(bit,l,x); add(bit,r+1,-x)
            else: i=next(it); out.append(str(pref(bit,i)))
        else:
            if op==1:
                l=next(it); r=next(it); x=next(it); add(bit,l,x); add(bit,r+1,-x); add(bit2,l,x*(l-1)); add(bit2,r+1,-x*r)
            else:
                l=next(it); r=next(it)
                sr=pref(bit,r)*r-pref(bit2,r); sl=pref(bit,l-1)*(l-1)-pref(bit2,l-1); out.append(str(sr-sl))
    print('\n'.join(out) if out else '')
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static long long bit[20005], bit2[20005], arr[20005]; static int N;
static void add(long long *B, int i, long long v) { for (; i <= N; i += i & -i) B[i] += v; }
static long long pref(long long *B, int i) { long long s = 0; for (; i > 0; i -= i & -i) s += B[i]; return s; }
int main(void) {
    int mode = ${mode};
    if (mode == 5) {
        int n; if (scanf("%d", &n) != 1) return 0; for (int i = 0; i < n; i++) scanf("%lld", &arr[i]);
        long long cnt = 0; for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) if (arr[i] > arr[j]) cnt++; printf("%lld\n", cnt); return 0;
    }
    int q; if (scanf("%d %d", &N, &q) != 2) return 0;
    for (int i = 1; i <= N; i++) scanf("%lld", &arr[i]);
    if (mode == 0 || mode == 1) { for (int i = 1; i <= N; i++) add(bit, i, arr[i]); }
    else if (mode == 2 || mode == 3) { for (int i = 1; i <= N; i++) { long long d = arr[i] - arr[i - 1]; add(bit, i, d); add(bit2, i, d * (i - 1)); } }
    else { for (int i = 1; i <= N; i++) add(bit, i, arr[i]); }
    for (int t = 0; t < q; t++) {
        int op; scanf("%d", &op);
        if (mode == 4) {
            if (op == 1) { int i; long long x; scanf("%d %lld", &i, &x); add(bit, i, x); }
            else { long long k; scanf("%lld", &k); int idx = 0; long long acc = 0; int step = 1; while ((step << 1) <= N) step <<= 1; for (; step; step >>= 1) { int nxt = idx + step; if (nxt <= N && acc + bit[nxt] < k) { idx = nxt; acc += bit[nxt]; } } printf("%d\n", idx + 1); }
        } else if (mode == 0) {
            if (op == 1) { int i; long long x; scanf("%d %lld", &i, &x); add(bit, i, x); }
            else { int i; scanf("%d", &i); printf("%lld\n", pref(bit, i)); }
        } else if (mode == 1) {
            if (op == 1) { int i; long long x; scanf("%d %lld", &i, &x); add(bit, i, x); }
            else { int l, r; scanf("%d %d", &l, &r); printf("%lld\n", pref(bit, r) - pref(bit, l - 1)); }
        } else if (mode == 2) {
            if (op == 1) { int l, r; long long x; scanf("%d %d %lld", &l, &r, &x); add(bit, l, x); add(bit, r + 1, -x); }
            else { int i; scanf("%d", &i); printf("%lld\n", pref(bit, i)); }
        } else if (mode == 3) {
            if (op == 1) { int l, r; long long x; scanf("%d %d %lld", &l, &r, &x); add(bit, l, x); add(bit, r + 1, -x); add(bit2, l, x * (l - 1)); add(bit2, r + 1, -x * r); }
            else { int l, r; scanf("%d %d", &l, &r); long long sr = pref(bit, r) * r - pref(bit2, r), sl = pref(bit, l - 1) * (l - 1) - pref(bit2, l - 1); printf("%lld\n", sr - sl); }
        } else {
            if (op == 1) { int l, r; long long x; scanf("%d %d %lld", &l, &r, &x); add(bit, l, x); add(bit, r + 1, -x); add(bit2, l, x * (l - 1)); add(bit2, r + 1, -x * r); }
            else { int l, r; scanf("%d %d", &l, &r); long long sr = pref(bit, r) * r - pref(bit2, r), sl = pref(bit, l - 1) * (l - 1) - pref(bit2, l - 1); printf("%lld\n", sr - sl); }
        }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode == 5) { int n; if (!(cin >> n)) return 0; vector<long long> a(n); for (auto &x : a) cin >> x; long long c = 0; for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) if (a[i] > a[j]) c++; cout << c << '\n'; return 0; }
    int n, q; if (!(cin >> n >> q)) return 0; vector<long long> a(n + 1), bit(n + 3), bit2(n + 3);
    for (int i = 1; i <= n; i++) cin >> a[i];
    auto add = [&](vector<long long> &B, int i, long long v) { for (; i <= n; i += i & -i) B[i] += v; };
    auto pref = [&](vector<long long> &B, int i) { long long s = 0; for (; i > 0; i -= i & -i) s += B[i]; return s; };
    if (mode == 0 || mode == 1) for (int i = 1; i <= n; i++) add(bit, i, a[i]);
    else if (mode == 2 || mode == 3) for (int i = 1; i <= n; i++) { long long d = a[i] - a[i - 1]; add(bit, i, d); add(bit2, i, d * (i - 1)); }
    else for (int i = 1; i <= n; i++) add(bit, i, a[i]);
    while (q--) {
        int op; cin >> op;
        if (mode == 4) {
            if (op == 1) { int i; long long x; cin >> i >> x; add(bit, i, x); }
            else { long long k; cin >> k; int idx = 0; long long acc = 0; int step = 1; while ((step << 1) <= n) step <<= 1; for (; step; step >>= 1) { int nxt = idx + step; if (nxt <= n && acc + bit[nxt] < k) { idx = nxt; acc += bit[nxt]; } } cout << idx + 1 << '\n'; }
        } else if (mode == 0) { if (op == 1) { int i; long long x; cin >> i >> x; add(bit, i, x); } else { int i; cin >> i; cout << pref(bit, i) << '\n'; } }
        else if (mode == 1) { if (op == 1) { int i; long long x; cin >> i >> x; add(bit, i, x); } else { int l, r; cin >> l >> r; cout << pref(bit, r) - pref(bit, l - 1) << '\n'; } }
        else if (mode == 2) { if (op == 1) { int l, r; long long x; cin >> l >> r >> x; add(bit, l, x); add(bit, r + 1, -x); } else { int i; cin >> i; cout << pref(bit, i) << '\n'; } }
        else { if (op == 1) { int l, r; long long x; cin >> l >> r >> x; add(bit, l, x); add(bit, r + 1, -x); add(bit2, l, x * (l - 1)); add(bit2, r + 1, -x * r); } else { int l, r; cin >> l >> r; long long sr = pref(bit, r) * r - pref(bit2, r), sl = pref(bit, l - 1) * (l - 1) - pref(bit2, l - 1); cout << sr - sl << '\n'; } }
    }
    return 0;
}`,
  }),
});


/* G2 单点修改与区间查询（规模较小，直接扫描区间） */
const pointOps = (seed, n, q) => {
  const r = lcg(seed); const a = ints(seed + 1, n, 1, 9); const lines = [`${n} ${q}`, a.join(' ')];
  for (let t = 0; t < q; t++) {
    if (r() < 0.5) lines.push(`1 ${1 + Math.floor(r() * n)} ${1 + Math.floor(r() * 9)}`);
    else { const x = 1 + Math.floor(r() * n), y = 1 + Math.floor(r() * n); lines.push(`2 ${Math.min(x, y)} ${Math.max(x, y)}`); }
  }
  return lines.join('\n') + '\n';
};
const g2Tests = mode => [pointOps(31, 4, 5), pointOps(32, 5, 6), pointOps(33, 6, 6), pointOps(34, 5, 5), pointOps(35, 20, 20), pointOps(36, 25, 25)].map(tok);
const g2 = buildGroup({
  prefix: 'SEG', kind: '单点修改与区间查询', basic: '1 ≤ n,q ≤ 10', full: '1 ≤ n,q ≤ 500',
  input: '第一行 n q，第二行 n 个整数，接下来 q 行操作：`1 i x` 把 ai 改为 x，`2 l r` 查询区间 [l,r]。', output: '每个查询输出一行结果。',
  hint: '本题数据规模适中，可用循环扫描区间；若 n,q 很大可改用线段树把单次查询降到 O(log n)。',
  variants: [
    { key: 'SET-RANGE-SUM', title: '区间求和', difficulty: 20, body: '操作 `1 i x` 把 ai 修改为 x；操作 `2 l r` 输出 al+…+ar。', output: '整数。', explanation: '逐个累加 [l,r]。' },
    { key: 'RANGE-MIN', title: '区间最小值', difficulty: 20, body: '操作 `1 i x` 修改 ai；操作 `2 l r` 输出区间最小值。', output: '整数。', explanation: '扫描区间取最小值。' },
    { key: 'RANGE-MAX', title: '区间最大值', difficulty: 20, body: '操作 `1 i x` 修改 ai；操作 `2 l r` 输出区间最大值。', output: '整数。', explanation: '扫描区间取最大值。' },
    { key: 'RANGE-GCD', title: '区间最大公约数', difficulty: 28, body: '操作 `1 i x` 修改 ai；操作 `2 l r` 输出区间所有数的最大公约数。', output: '整数。', explanation: '逐个与当前结果求 gcd。' },
    { key: 'RANGE-XOR', title: '区间异或和', difficulty: 22, body: '操作 `1 i x` 修改 ai；操作 `2 l r` 输出区间的异或和。', output: '整数。', explanation: '逐个异或。' },
    { key: 'RANGE-EVEN', title: '区间偶数个数', difficulty: 20, body: '操作 `1 i x` 修改 ai；操作 `2 l r` 输出区间中偶数的个数。', output: '整数。', explanation: '注意 0 也是偶数。' },
  ],
  tests: g2Tests,
  code: mode => ({
    py: String.raw`import sys, math
MOD=1000000007
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
n=next(it); q=next(it); a=[next(it) for _ in range(n)]; out=[]
for _ in range(q):
    op=next(it)
    if op==1:
        i=next(it); x=next(it); a[i-1]=x
    else:
        l=next(it); r=next(it); seg=a[l-1:r]
        if MODE==0: out.append(str(sum(seg)))
        elif MODE==1: out.append(str(min(seg)))
        elif MODE==2: out.append(str(max(seg)))
        elif MODE==3:
            g=0
            for v in seg: g=math.gcd(g,v)
            out.append(str(g))
        elif MODE==4:
            x=0
            for v in seg: x^=v
            out.append(str(x))
        else: out.append(str(sum(1 for v in seg if v%2==0)))
print('\n'.join(out))
`,
    c: String.raw`#include <stdio.h>
static int a[1005];
static int gcd(int x,int y){while(y){int t=x%y;x=y;y=t;}return x;}
int main(void){
    int mode=${mode},n,q; if(scanf("%d %d",&n,&q)!=2)return 0; for(int i=0;i<n;i++)scanf("%d",&a[i]);
    for(int t=0;t<q;t++){
        int op; scanf("%d",&op);
        if(op==1){int i,x;scanf("%d %d",&i,&x);a[i-1]=x;}
        else{
            int l,r;scanf("%d %d",&l,&r);
            if(mode==0){long long s=0;for(int i=l-1;i<r;i++)s+=a[i];printf("%lld\n",s);}
            else if(mode==1){int m=a[l-1];for(int i=l;i<r;i++)if(a[i]<m)m=a[i];printf("%d\n",m);}
            else if(mode==2){int m=a[l-1];for(int i=l;i<r;i++)if(a[i]>m)m=a[i];printf("%d\n",m);}
            else if(mode==3){int g=0;for(int i=l-1;i<r;i++)g=gcd(g,a[i]);printf("%d\n",g);}
            else if(mode==4){int x=0;for(int i=l-1;i<r;i++)x^=a[i];printf("%d\n",x);}
            else{int c=0;for(int i=l-1;i<r;i++)if(a[i]%2==0)c++;printf("%d\n",c);}
        }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main(){
    int mode=${mode},n,q; if(!(cin>>n>>q))return 0; vector<int> a(n); for(auto &x:a)cin>>x;
    while(q--){
        int op;cin>>op;
        if(op==1){int i,x;cin>>i>>x;a[i-1]=x;}
        else{
            int l,r;cin>>l>>r;
            if(mode==0){long long s=0;for(int i=l-1;i<r;i++)s+=a[i];cout<<s<<'\n';}
            else if(mode==1)cout<<*min_element(a.begin()+l-1,a.begin()+r)<<'\n';
            else if(mode==2)cout<<*max_element(a.begin()+l-1,a.begin()+r)<<'\n';
            else if(mode==3){int g=0;for(int i=l-1;i<r;i++)g=std::gcd(g,a[i]);cout<<g<<'\n';}
            else if(mode==4){int x=0;for(int i=l-1;i<r;i++)x^=a[i];cout<<x<<'\n';}
            else{int c=0;for(int i=l-1;i<r;i++)if(a[i]%2==0)c++;cout<<c<<'\n';}
        }
    }
    return 0;
}`,
  }),
});

/* G3 区间修改与区间查询 */
const rangeOps = (mode, seed, n, q) => {
  const r = lcg(seed); const a = mode === 4 ? ints(seed + 1, n, 0, 1) : ints(seed + 1, n, 0, 5); const lines = [`${n} ${q}`, a.join(' ')];
  for (let t = 0; t < q; t++) {
    const x = 1 + Math.floor(r() * n), y = 1 + Math.floor(r() * n); const l = Math.min(x, y), rr = Math.max(x, y);
    if (r() < 0.5) lines.push(`1 ${l} ${rr} ${mode === 4 ? 1 : 1 + Math.floor(r() * 4)}`); else lines.push(`2 ${l} ${rr}`);
  }
  return lines.join('\n') + '\n';
};
const g3Tests = mode => [rangeOps(mode, 41, 4, 5), rangeOps(mode, 42, 5, 6), rangeOps(mode, 43, 6, 6), rangeOps(mode, 44, 5, 5), rangeOps(mode, 45, 25, 25), rangeOps(mode, 46, 30, 30)].map(tok);
const g3 = buildGroup({
  prefix: 'SEG', kind: '区间更新与区间查询', basic: '1 ≤ n,q ≤ 10', full: '1 ≤ n,q ≤ 500',
  input: '第一行 n q，第二行 n 个整数，接下来 q 行操作：`1 l r x` 对区间做更新，`2 l r` 查询区间。', output: '每个查询输出一行结果。',
  hint: '小规模可直接修改区间并扫描统计；大规模时使用懒标记线段树，把整段更新的标记暂存到节点上。',
  variants: [
    { key: 'ADD-SUM', title: '区间加与区间和', difficulty: 26, body: '操作 `1 l r x` 令 al…ar 都加上 x；操作 `2 l r` 输出区间和。', output: '整数。', explanation: '逐项加 x，查询时求和。' },
    { key: 'ASSIGN-SUM', title: '区间赋值与区间和', difficulty: 26, body: '操作 `1 l r x` 令 al…ar 都变为 x；操作 `2 l r` 输出区间和。', output: '整数。', explanation: '逐项赋值为 x。' },
    { key: 'ADD-MIN', title: '区间加与区间最小值', difficulty: 28, body: '操作 `1 l r x` 令 al…ar 都加上 x；操作 `2 l r` 输出区间最小值。', output: '整数。', explanation: '逐项加 x，查询取最小。' },
    { key: 'ASSIGN-MAX', title: '区间赋值与区间最大值', difficulty: 28, body: '操作 `1 l r x` 令 al…ar 都变为 x；操作 `2 l r` 输出区间最大值。', output: '整数。', explanation: '逐项赋值后取最大。' },
    { key: 'FLIP-SUM', title: '区间翻转与区间和', difficulty: 30, body: '初始数组仅含 0 和 1；操作 `1 l r x`（x 任意）把区间内 0/1 翻转（0 变 1、1 变 0）；操作 `2 l r` 输出区间中 1 的个数。', input: '第一行 n q，第二行 0/1 数组，接下来 q 行操作。', output: '整数。', explanation: '翻转即逐项异或 1。' },
    { key: 'ADD-SUM-SQ', title: '区间加与平方和', difficulty: 32, body: '操作 `1 l r x` 令区间每个数加上 x；操作 `2 l r` 输出区间所有数的平方和。', output: '整数（结果不超过 64 位整数范围）。', explanation: '逐项更新并累加平方（或用懒标记维护平方和）。' },
  ],
  tests: g3Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
n=next(it); q=next(it); a=[next(it) for _ in range(n)]; out=[]
for _ in range(q):
    op=next(it); l=next(it); r=next(it)
    if op==1:
        x=next(it)
        for i in range(l-1,r):
            if MODE in (0,2,5): a[i]+=x
            elif MODE in (1,3): a[i]=x
            else: a[i]^=1
    else:
        seg=a[l-1:r]
        if MODE in (0,1,4): out.append(str(sum(seg)))
        elif MODE==2: out.append(str(min(seg)))
        elif MODE==3: out.append(str(max(seg)))
        else: out.append(str(sum(v*v for v in seg)))
print('\n'.join(out))
`,
    c: String.raw`#include <stdio.h>
static long long a[1005];
int main(void){
    int mode=${mode},n,q; if(scanf("%d %d",&n,&q)!=2)return 0; for(int i=0;i<n;i++)scanf("%lld",&a[i]);
    for(int t=0;t<q;t++){
        int op,l,r;scanf("%d %d %d",&op,&l,&r);
        if(op==1){
            long long x;scanf("%lld",&x);
            for(int i=l-1;i<r;i++){ if(mode==0||mode==2||mode==5)a[i]+=x; else if(mode==1||mode==3)a[i]=x; else a[i]^=1; }
        } else {
            if(mode==0||mode==1||mode==4){long long s=0;for(int i=l-1;i<r;i++)s+=a[i];printf("%lld\n",s);}
            else if(mode==2){long long m=a[l-1];for(int i=l;i<r;i++)if(a[i]<m)m=a[i];printf("%lld\n",m);}
            else if(mode==3){long long m=a[l-1];for(int i=l;i<r;i++)if(a[i]>m)m=a[i];printf("%lld\n",m);}
            else {long long s=0;for(int i=l-1;i<r;i++)s+=a[i]*a[i];printf("%lld\n",s);}
        }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main(){
    int mode=${mode},n,q; if(!(cin>>n>>q))return 0; vector<long long> a(n); for(auto &x:a)cin>>x;
    while(q--){
        int op,l,r;cin>>op>>l>>r;
        if(op==1){
            long long x;cin>>x;
            for(int i=l-1;i<r;i++){ if(mode==0||mode==2||mode==5)a[i]+=x; else if(mode==1||mode==3)a[i]=x; else a[i]^=1; }
        } else {
            long long ans=0;
            if(mode==0||mode==1||mode==4){for(int i=l-1;i<r;i++)ans+=a[i];}
            else if(mode==2){ans=LLONG_MAX;for(int i=l-1;i<r;i++)ans=min(ans,a[i]);}
            else if(mode==3){ans=LLONG_MIN;for(int i=l-1;i<r;i++)ans=max(ans,a[i]);}
            else {for(int i=l-1;i<r;i++)ans+=a[i]*a[i];}
            cout<<ans<<'\n';
        }
    }
    return 0;
}`,
  }),
});

/* G4 离散化与扫描线 */
const g4Cases = {
  0: ['5\n10 3 10 7 3', '4\n1 2 3 4', '6\n5 1 5 2 2 1', '1\n9', '5\n-1 0 -1 2 0', '8\n8 3 8 1 3 2 8 1'],
  1: ['4\n1 2 3 4', '5\n5 4 3 2 1', '5\n1 1 1 1 1', '5\n2 4 1 3 5', '6\n3 1 2 6 5 4', '8\n2 5 1 5 2 8 1 3'],
  2: ['3\n1 5\n2 3\n4 6', '2\n1 10\n10 20', '4\n1 2\n3 4\n5 6\n7 8', '3\n1 10\n2 5\n7 9', '2\n5 5\n5 5', '4\n1 3\n2 4\n3 5\n4 6'],
  3: ['3\n1 5\n2 3\n4 6', '2\n1 10\n10 20', '4\n1 2\n3 4\n5 6\n7 8', '3\n1 10\n2 5\n7 9', '2\n5 5\n5 5', '4\n1 3\n2 4\n3 5\n4 6'],
  4: ['2\n0 0 2 2\n1 1 3 3', '1\n0 0 5 5', '3\n0 0 2 2\n2 2 4 4\n1 1 3 3', '2\n0 0 1 3\n1 0 2 3', '2\n-1 -1 1 1\n0 0 2 2', '3\n0 0 10 2\n0 2 5 4\n6 0 10 4'],
  5: ['2 3\n1 5\n2 4\n1 2 3', '3 2\n1 10\n5 15\n10 20\n5 15', '2 1\n1 3\n1 2\n5 6 7', '3 3\n1 2\n3 4\n5 6\n2 4 6', '2 2\n1 1\n1 1\n1 2', '2 4\n1 2\n2 3\n1 2 3 4'],
};
const g4Tests = mode => g4Cases[mode].map(tok);
const g4 = buildGroup({
  prefix: 'SEG', kind: '离散化与扫描线', basic: 'n ≤ 8，坐标 ≤ 20', full: 'n ≤ 500',
  input: '按题目格式输入。', output: '见题目描述。',
  hint: '坐标范围大时先离散化；统计覆盖可把线段拆成事件按左端点排序，或用坐标压缩后逐格统计；区间并/矩形并常配合线段树维护覆盖长度。',
  variants: [
    { key: 'COMPRESS-RANK', title: '坐标离散化排名', difficulty: 22, body: '输入 n 个整数，按互异值从小到大编号（从 1 开始），相同值编号相同，按原顺序输出每个元素的编号。', explanation: '10 映射到最大编号，3 映射到最小。' },
    { key: 'COUNT-PREV-LEQ', title: '前面不大于它的个数', difficulty: 24, body: '输入 n 个整数，统计有多少对 (i,j) 满足 1≤i<j≤n 且 ai≤aj。', explanation: '对每个 j 统计前面不超过它的元素数并求和。' },
    { key: 'MAX-OVERLAP', title: '区间最大重叠数', difficulty: 26, body: '输入 n 个闭区间 [l,r]，求任意实数点上被覆盖的最大区间个数。', explanation: '端点处覆盖数最大；例如 [1,3] 与 [3,5] 在 3 处重叠为 2。' },
    { key: 'UNION-LENGTH', title: '区间并集长度', difficulty: 28, body: '输入 n 个闭区间 [l,r]（整数端点），求它们并集所包含的整数个数。', explanation: '重叠区间只计算一次。' },
    { key: 'RECT-UNION-AREA', title: '矩形并面积', difficulty: 38, score: 15, body: '输入 n 个矩形 x1 y1 x2 y2（左下角与右上角，x1<x2、y1<y2），求并集面积。', explanation: '坐标压缩后判断每个小格是否被至少一个矩形覆盖。' },
    { key: 'POINT-COVERAGE', title: '点被区间覆盖次数', difficulty: 26, body: '输入 n 个闭区间与 q 个查询点，对每个点输出覆盖它的区间个数（空格分隔）。', input: '第一行 n q，接下来 n 行 l r，最后一行 q 个整数 x。', explanation: '逐区间判断 l≤x≤r。' },
  ],
  tests: g4Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
if MODE==0 or MODE==1:
    n=next(it); a=[next(it) for _ in range(n)]
    if MODE==0:
        vals=sorted(set(a)); mp={v:i+1 for i,v in enumerate(vals)}; print(' '.join(str(mp[v]) for v in a))
    else: print(sum(1 for i in range(n) for j in range(i+1,n) if a[i]<=a[j]))
elif MODE==2:
    n=next(it); segs=[(next(it),next(it)) for _ in range(n)]; best=0
    for x,_ in segs:
        c=sum(1 for l,r in segs if l<=x<=r); best=max(best,c)
    print(best)
elif MODE==3 or MODE==4:
    n=next(it)
    if MODE==3:
        xs=[]; segs=[]
        for _ in range(n): l=next(it); r=next(it); segs.append((l,r)); xs+= [l,r+1]
        xs=sorted(set(xs)); area=0
        for i in range(len(xs)-1):
            if any(l<=xs[i] and xs[i+1]-1<=r for l,r in segs): area+=xs[i+1]-xs[i]
        print(area)
    else:
        rects=[]; xs=[]; ys=[]
        for _ in range(n):
            x1=next(it); y1=next(it); x2=next(it); y2=next(it); rects.append((x1,y1,x2,y2)); xs+=[x1,x2]; ys+=[y1,y2]
        xs=sorted(set(xs)); ys=sorted(set(ys)); area=0
        for i in range(len(xs)-1):
            for j in range(len(ys)-1):
                if any(a<=xs[i] and xs[i+1]<=c and b<=ys[j] and ys[j+1]<=d for a,b,c,d in rects): area+=(xs[i+1]-xs[i])*(ys[j+1]-ys[j])
        print(area)
else:
    n=next(it); q=next(it); segs=[(next(it),next(it)) for _ in range(n)]; pts=[next(it) for _ in range(q)]
    print(' '.join(str(sum(1 for l,r in segs if l<=x<=r)) for x in pts))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>
static long long a[2005], xs[2005], ys[2005];
static int cmp(const void *p,const void *q){long long x=*(const long long*)p,y=*(const long long*)q;return x<y?-1:x>y?1:0;}
int main(void){
    int mode=${mode};
    if(mode==0||mode==1){
        int n; if(scanf("%d",&n)!=1)return 0; for(int i=0;i<n;i++)scanf("%lld",&a[i]);
        if(mode==0){
            long long v[2005]; for(int i=0;i<n;i++)v[i]=a[i]; qsort(v,n,sizeof(long long),cmp);
            int m=0; for(int i=0;i<n;i++) if(i==0||v[i]!=v[i-1]) v[m++]=v[i];
            for(int i=0;i<n;i++){int lo=0,hi=m-1;while(lo<hi){int mid=(lo+hi)/2;if(v[mid]<a[i])lo=mid+1;else hi=mid;}printf("%d%c",lo+1,i+1==n?'\n':' ');}
        } else { long long c=0; for(int i=0;i<n;i++)for(int j=i+1;j<n;j++) if(a[i]<=a[j])c++; printf("%lld\n",c); }
    } else if(mode==2){
        int n; scanf("%d",&n); long long l[2005],r[2005]; for(int i=0;i<n;i++)scanf("%lld %lld",&l[i],&r[i]);
        int best=0; for(int i=0;i<n;i++){int c=0;for(int j=0;j<n;j++)if(l[j]<=l[i]&&l[i]<=r[j])c++;if(c>best)best=c;} printf("%d\n",best);
    } else if(mode==3){
        int n; scanf("%d",&n); long long l[2005],r[2005]; int m=0;
        for(int i=0;i<n;i++){scanf("%lld %lld",&l[i],&r[i]);xs[m++]=l[i];xs[m++]=r[i]+1;}
        qsort(xs,m,sizeof(long long),cmp); long long area=0;
        for(int i=0;i+1<m;i++){int cover=0;for(int j=0;j<n;j++)if(l[j]<=xs[i]&&xs[i+1]-1<=r[j]||l[j]<=xs[i]&&xs[i]<=r[j]){cover=1;break;}if(xs[i]<xs[i+1]&&cover)area+=xs[i+1]-xs[i];}
        printf("%lld\n",area);
    } else if(mode==4){
        int n; scanf("%d",&n); long long x1[1005],y1[1005],x2[1005],y2[1005]; int nx=0,ny=0;
        for(int i=0;i<n;i++){scanf("%lld %lld %lld %lld",&x1[i],&y1[i],&x2[i],&y2[i]);xs[nx++]=x1[i];xs[nx++]=x2[i];ys[ny++]=y1[i];ys[ny++]=y2[i];}
        qsort(xs,nx,sizeof(long long),cmp); qsort(ys,ny,sizeof(long long),cmp);
        long long area=0;
        for(int i=0;i+1<nx;i++)for(int j=0;j+1<ny;j++){
            if(xs[i]==xs[i+1]||ys[j]==ys[j+1])continue; int cov=0;
            for(int k=0;k<n;k++)if(x1[k]<=xs[i]&&xs[i+1]<=x2[k]&&y1[k]<=ys[j]&&ys[j+1]<=y2[k]){cov=1;break;}
            if(cov)area+=(xs[i+1]-xs[i])*(ys[j+1]-ys[j]);
        }
        printf("%lld\n",area);
    } else {
        int n,q; scanf("%d %d",&n,&q); long long l[2005],r[2005]; for(int i=0;i<n;i++)scanf("%lld %lld",&l[i],&r[i]);
        for(int i=0;i<q;i++){long long x;scanf("%lld",&x);int c=0;for(int j=0;j<n;j++)if(l[j]<=x&&x<=r[j])c++;printf("%d%c",c,i+1==q?'\n':' ');}
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main(){
    int mode=${mode};
    if(mode==0||mode==1){
        int n; if(!(cin>>n))return 0; vector<long long> a(n); for(auto &x:a)cin>>x;
        if(mode==0){ vector<long long> v=a; sort(v.begin(),v.end()); v.erase(unique(v.begin(),v.end()),v.end()); for(int i=0;i<n;i++){cout<<lower_bound(v.begin(),v.end(),a[i])-v.begin()+1<<(i+1==n?'\n':' ');} }
        else { long long c=0; for(int i=0;i<n;i++)for(int j=i+1;j<n;j++)if(a[i]<=a[j])c++; cout<<c<<'\n'; }
    } else if(mode==2){
        int n; if(!(cin>>n))return 0; vector<pair<long long,long long>> s(n); for(auto &p:s)cin>>p.first>>p.second; int best=0;
        for(auto &p:s){int c=0;for(auto &q:s)if(q.first<=p.first&&p.first<=q.second)c++;best=max(best,c);} cout<<best<<'\n';
    } else if(mode==3){
        int n; if(!(cin>>n))return 0; vector<pair<long long,long long>> s(n); vector<long long> xs;
        for(auto &p:s){cin>>p.first>>p.second;xs.push_back(p.first);xs.push_back(p.second+1);} sort(xs.begin(),xs.end()); xs.erase(unique(xs.begin(),xs.end()),xs.end());
        long long area=0; for(size_t i=0;i+1<xs.size();i++){if(xs[i]==xs[i+1])continue;bool cov=false;for(auto &p:s)if(p.first<=xs[i]&&xs[i+1]-1<=p.second)cov=true;if(cov)area+=xs[i+1]-xs[i];} cout<<area<<'\n';
    } else if(mode==4){
        int n; if(!(cin>>n))return 0; vector<array<long long,4>> r(n); vector<long long> xs,ys;
        for(auto &q:r){cin>>q[0]>>q[1]>>q[2]>>q[3];xs.push_back(q[0]);xs.push_back(q[2]);ys.push_back(q[1]);ys.push_back(q[3]);}
        sort(xs.begin(),xs.end()); xs.erase(unique(xs.begin(),xs.end()),xs.end()); sort(ys.begin(),ys.end()); ys.erase(unique(ys.begin(),ys.end()),ys.end());
        long long area=0; for(size_t i=0;i+1<xs.size();i++)for(size_t j=0;j+1<ys.size();j++){bool cov=false;for(auto &q:r)if(q[0]<=xs[i]&&xs[i+1]<=q[2]&&q[1]<=ys[j]&&ys[j+1]<=q[3]){cov=true;break;}if(cov)area+=(xs[i+1]-xs[i])*(ys[j+1]-ys[j]);} cout<<area<<'\n';
    } else {
        int n,q; if(!(cin>>n>>q))return 0; vector<pair<long long,long long>> s(n); for(auto &p:s)cin>>p.first>>p.second;
        for(int i=0;i<q;i++){long long x;cin>>x;int c=0;for(auto &p:s)if(p.first<=x&&x<=p.second)c++;cout<<c<<(i+1==q?'\n':' ');}
    }
    return 0;
}`,
  }),
});

/* G5 线段树进阶应用 */
const advOps = (mode, seed, n, q) => {
  const r = lcg(seed); const arr = mode === 1 ? ints(seed + 1, n, 0, 1) : ints(seed + 1, n, 1, 9); const lines = [`${n} ${q}`, arr.join(' ')];
  for (let t = 0; t < q; t++) {
    if (r() < 0.5) {
      if (mode === 1) lines.push(`1 ${1 + Math.floor(r() * n)}`);
      else lines.push(`1 ${1 + Math.floor(r() * n)} ${1 + Math.floor(r() * 9)}`);
    } else {
      const x = 1 + Math.floor(r() * n), y = 1 + Math.floor(r() * n); const l = Math.min(x, y), rr = Math.max(x, y);
      if (mode === 2) lines.push(`2 ${l} ${rr} ${1 + Math.floor(r() * 9)}`);
      else if (mode === 4) { const k = 1 + Math.floor(r() * (rr - l + 1)); lines.push(`2 ${l} ${rr} ${k}`); }
      else lines.push(`2 ${l} ${rr}`);
    }
  }
  return lines.join('\n') + '\n';
};
const g5Tests = mode => [advOps(mode, 51, 4, 5), advOps(mode, 52, 5, 6), advOps(mode, 53, 6, 6), advOps(mode, 54, 5, 5), advOps(mode, 55, 18, 18), advOps(mode, 56, 22, 22)].map(tok);
const g5 = buildGroup({
  prefix: 'SEG', kind: '线段树进阶应用', basic: '1 ≤ n,q ≤ 10', full: '1 ≤ n,q ≤ 500',
  input: '第一行 n q，第二行数组，接下来 q 行操作（见题目描述，下标从 1 开始）。', output: '每个查询输出一行结果。',
  hint: '数据规模适中时可逐区间扫描；大规模时用线段树维护区间信息：最大子段和需要 sum/pref/suff/best，最长连续 1 需要 len/pref/suff/best。',
  variants: [
    { key: 'MAX-SUBARRAY', title: '区间最大子段和', difficulty: 34, score: 15, body: '操作 `1 i x` 修改 ai 为 x；操作 `2 l r` 求子数组 a[l..r] 内的最大非空连续子段和。', explanation: '在 [l,r] 内用 Kadane 算法或线段树合并左右信息。' },
    { key: 'LONGEST-ONES', title: '区间最长连续 1', difficulty: 34, score: 15, body: '初始为 0/1 数组；操作 `1 i` 翻转 ai；操作 `2 l r` 输出 [l,r] 内最长连续 1 的长度。', explanation: '在线段树中维护前后缀连续 1 的长度与答案。' },
    { key: 'FIRST-GREATER', title: '区间首个不小于 x 的位置', difficulty: 28, body: '操作 `1 i x` 修改 ai；操作 `2 l r x` 找出 [l,r] 中第一个满足 ai≥x 的下标，不存在输出 -1。', explanation: '从左到右扫描区间。' },
    { key: 'MIN-COUNT', title: '区间最小值及其个数', difficulty: 28, body: '操作 `1 i x` 修改 ai；操作 `2 l r` 输出区间最小值与出现次数（空格分隔）。', explanation: '扫描区间统计最小值与频次。' },
    { key: 'KTH-SMALLEST', title: '区间第 k 小', difficulty: 32, body: '操作 `1 i x` 修改 ai；操作 `2 l r k` 输出区间 [l,r] 中第 k 小的数（重复按多个计算）。', explanation: '复制区间排序后取第 k 个，或用主席树/线段树。' },
    { key: 'RANGE-PRODUCT', title: '区间乘积', difficulty: 26, body: '操作 `1 i x` 修改 ai；操作 `2 l r` 输出区间所有元素乘积 mod 10^9+7。', explanation: '逐项相乘并取模。' },
  ],
  tests: g5Tests,
  code: mode => ({
    py: String.raw`import sys, math
MOD=1000000007
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
n=next(it); q=next(it); a=[next(it) for _ in range(n)]; out=[]
for _ in range(q):
    op=next(it)
    if op==1:
        i=next(it)
        if MODE==1: a[i-1]^=1
        else: a[i-1]=next(it)
    else:
        l=next(it); r=next(it); seg=a[l-1:r]
        if MODE==0:
            best=cur=seg[0]
            for v in seg[1:]:
                cur=max(v,cur+v); best=max(best,cur)
            out.append(str(best))
        elif MODE==1:
            best=cur=0
            for v in seg:
                cur=cur+1 if v==1 else 0; best=max(best,cur)
            out.append(str(best))
        elif MODE==2:
            x=next(it); ans=-1
            for i,v in enumerate(seg,1):
                if v>=x: ans=l+i-1; break
            out.append(str(ans))
        elif MODE==3:
            m=min(seg); out.append(f"{m} {seg.count(m)}")
        elif MODE==4:
            k=next(it); out.append(str(sorted(seg)[k-1]))
        else:
            p=1
            for v in seg: p=p*v%MOD
            out.append(str(p))
print('\n'.join(out))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#define MODM 1000000007LL
static long long a[2005], tmp[2005];
static int cmpll(const void *p,const void *q){long long x=*(const long long*)p,y=*(const long long*)q;return x<y?-1:x>y?1:0;}
int main(void){
    int mode=${mode},n,q; if(scanf("%d %d",&n,&q)!=2)return 0; for(int i=0;i<n;i++)scanf("%lld",&a[i]);
    for(int t=0;t<q;t++){
        int op; scanf("%d",&op);
        if(op==1){int i;scanf("%d",&i);if(mode==1)a[i-1]^=1;else{scanf("%lld",&a[i-1]);}}
        else{
            int l,r;scanf("%d %d",&l,&r);
            if(mode==0){
                long long best=a[l-1],cur=a[l-1]; for(int i=l;i<r;i++){cur=cur+a[i]>a[i]?cur+a[i]:a[i];if(cur>best)best=cur;} printf("%lld\n",best);
            } else if(mode==1){
                long long best=0,cur=0; for(int i=l-1;i<r;i++){if(a[i]==1)cur++;else cur=0;if(cur>best)best=cur;} printf("%lld\n",best);
            } else if(mode==2){
                long long x;scanf("%lld",&x); int ans=-1; for(int i=l-1;i<r;i++)if(a[i]>=x){ans=i+1;break;} printf("%d\n",ans);
            } else if(mode==3){
                long long mn=a[l-1]; int c=1; for(int i=l;i<r;i++){if(a[i]<mn){mn=a[i];c=1;}else if(a[i]==mn)c++;} printf("%lld %d\n",mn,c);
            } else if(mode==4){
                int k;scanf("%d",&k); int len=r-l+1; for(int i=0;i<len;i++)tmp[i]=a[l-1+i]; qsort(tmp,len,sizeof(long long),cmpll); printf("%lld\n",tmp[k-1]);
            } else {
                long long p=1; for(int i=l-1;i<r;i++)p=p*(a[i]%MODM)%MODM; printf("%lld\n",p);
            }
        }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
#define MODM 1000000007LL
int main(){
    int mode=${mode},n,q; if(!(cin>>n>>q))return 0; vector<long long> a(n); for(auto &x:a)cin>>x;
    while(q--){
        int op;cin>>op;
        if(op==1){int i;cin>>i;if(mode==1)a[i-1]^=1;else cin>>a[i-1];}
        else{
            int l,r;cin>>l>>r;
            if(mode==0){long long best=a[l-1],cur=a[l-1];for(int i=l;i<r;i++){cur=max(a[i],cur+a[i]);best=max(best,cur);}cout<<best<<'\n';}
            else if(mode==1){long long best=0,cur=0;for(int i=l-1;i<r;i++){if(a[i]==1)cur++;else cur=0;best=max(best,cur);}cout<<best<<'\n';}
            else if(mode==2){long long x;cin>>x;int ans=-1;for(int i=l-1;i<r;i++)if(a[i]>=x){ans=i+1;break;}cout<<ans<<'\n';}
            else if(mode==3){long long mn=*min_element(a.begin()+l-1,a.begin()+r);cout<<mn<<' '<<count(a.begin()+l-1,a.begin()+r,mn)<<'\n';}
            else if(mode==4){int k;cin>>k;vector<long long> t(a.begin()+l-1,a.begin()+r);nth_element(t.begin(),t.begin()+k-1,t.end());cout<<t[k-1]<<'\n';}
            else{long long p=1;for(int i=l-1;i<r;i++)p=p*(a[i]%MODM)%MODM;cout<<p<<'\n';}
        }
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...g1, ...g2, ...g3, ...g4, ...g5];
