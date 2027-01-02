/**
 * 题库扩容 2028 · 专题七：网络流与二分图匹配（30 题）
 */
import { buildGroup, tok } from './extra-util.mjs';
import { lcg, ints } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'flow-matching', name: '网络流与二分图匹配', icon: '🔀', level: '进阶',
  description: '二分图最大匹配与覆盖、二分图染色、最大流与最小割、网络流建模，以及小规模匹配的状压 DP。',
};

const FLOWC = String.raw`
#define INF 1000000000000LL
static long long cap[80][80];
static int que[200];
static long long maxflow(int n, int s, int t) {
    (void)n;
    long long flow = 0;
    while (1) {
        int par[80]; for (int i = 0; i < 80; i++) par[i] = -1;
        int head = 0, tail = 0; que[tail++] = s; par[s] = s;
        while (head < tail) {
            int u = que[head++];
            for (int v = 0; v < 80; v++) if (cap[u][v] > 0 && par[v] == -1) { par[v] = u; que[tail++] = v; }
        }
        if (par[t] == -1) break;
        long long aug = INF;
        for (int v = t; v != s; v = par[v]) { long long c = cap[par[v]][v]; if (c < aug) aug = c; }
        for (int v = t; v != s; v = par[v]) { cap[par[v]][v] -= aug; cap[v][par[v]] += aug; }
        flow += aug;
    }
    return flow;
}
`;
const KUHNC = String.raw`
static int kadj[64][64], kmt[64], kvis[64], knr;
static int kdfs(int u) {
    for (int v = 0; v < knr; v++) if (kadj[u][v] && !kvis[v]) {
        kvis[v] = 1;
        if (kmt[v] == -1 || kdfs(kmt[v])) { kmt[v] = u; return 1; }
    }
    return 0;
}
static int kmatch(int nL, int nR) {
    knr = nR; for (int i = 0; i < nR; i++) kmt[i] = -1; int res = 0;
    for (int u = 0; u < nL; u++) { for (int i = 0; i < nR; i++) kvis[i] = 0; if (kdfs(u)) res++; }
    return res;
}
`;

const bipCases = [
  '3 3 4\n1 1\n1 2\n2 2\n3 3',
  '2 3 2\n1 1\n2 1',
  '3 3 4\n1 1\n1 2\n2 1\n2 2',
  '4 4 5\n1 1\n1 2\n2 3\n3 4\n4 4',
  '5 5 5\n1 2\n2 3\n3 4\n4 5\n5 1',
  '3 2 3\n1 1\n2 2\n3 2',
];
const g1Tests = mode => bipCases.map(tok);
const g1 = buildGroup({
  prefix: 'FLOW', kind: '二分图最大匹配', basic: 'n,m ≤ 8', full: 'n,m ≤ 200',
  input: '第一行 nL nR m，接下来 m 行每行一条边 u v（左部编号 1..nL，右部编号 1..nR）。', output: '见题目描述。',
  hint: '匈牙利算法：依次为每个左部顶点用 DFS 找增广路，记录右部顶点匹配的左部编号并递归尝试挪动匹配。',
  variants: [
    { key: 'MAX-MATCHING', title: '最大匹配数', difficulty: 26, body: '求给定二分图的最大匹配边数。', output: '一个整数。', explanation: '最大匹配大小等于最大匹配方案使用的边数。' },
    { key: 'PERFECT-LEFT', title: '是否覆盖全部左部', difficulty: 24, body: '判断是否存在匹配覆盖左部所有顶点，输出 YES 或 NO。', output: 'YES 或 NO。', explanation: '最大匹配数等于左部顶点数即 YES。' },
    { key: 'UNMATCHED-LEFT', title: '未匹配的左部顶点数', difficulty: 24, body: '输出在最大匹配下仍未匹配的左部顶点个数。', output: '一个整数。', explanation: '等于 nL − 最大匹配数。' },
    { key: 'MIN-VERTEX-COVER', title: '最小点覆盖大小', difficulty: 34, score: 15, body: '求二分图最小点覆盖（选最少的顶点使每条边至少有一个端点被选中）的大小。', output: '一个整数。', explanation: '由 König 定理，二分图最小点覆盖大小等于最大匹配数。' },
    { key: 'MAX-INDEPENDENT-SET', title: '最大独立集大小', difficulty: 32, body: '求二分图最大独立集（选最多顶点使任意两点间无边）的大小。', output: '一个整数。', explanation: '最大独立集 = 顶点总数 − 最小点覆盖 = nL+nR−最大匹配。' },
    { key: 'MIN-EDGE-COVER', title: '最小边覆盖大小', difficulty: 30, body: '给定无孤立点的二分图，求最小边覆盖（选最少的边使每个顶点至少与一条选中的边关联）的边数。', output: '一个整数。', explanation: '无孤立点图的最小边覆盖 = 顶点数 − 最大匹配数。' },
  ],
  tests: g1Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
nL=next(it); nR=next(it); m=next(it); adj=[[] for _ in range(nL)]
for _ in range(m): u=next(it)-1; v=next(it)-1; adj[u].append(v)
mt=[-1]*nR
def dfs(u,vis):
    for v in adj[u]:
        if vis[v]: continue
        vis[v]=True
        if mt[v]==-1 or dfs(mt[v],vis): mt[v]=u; return True
    return False
sz=0
for u in range(nL):
    if dfs(u,[False]*nR): sz+=1
if MODE==0 or MODE==3: print(sz)
elif MODE==1: print('YES' if sz==nL else 'NO')
elif MODE==2: print(nL-sz)
elif MODE==4: print(nL+nR-sz)
else: print(nL+nR-sz)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
${KUHNC}
int main(void){
    int mode=${mode},nL,nR,m; if(scanf("%d %d %d",&nL,&nR,&m)!=3)return 0;
    memset(kadj,0,sizeof(kadj));
    for(int i=0;i<m;i++){int u,v;scanf("%d %d",&u,&v);kadj[u-1][v-1]=1;}
    int sz=kmatch(nL,nR);
    if(mode==0||mode==3)printf("%d\n",sz);
    else if(mode==1)printf("%s\n",sz==nL?"YES":"NO");
    else if(mode==2)printf("%d\n",nL-sz);
    else printf("%d\n",nL+nR-sz);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main(){
    int mode=${mode},nL,nR,m; if(!(cin>>nL>>nR>>m))return 0; vector<vector<int>> adj(nL);
    for(int i=0;i<m;i++){int u,v;cin>>u>>v;adj[u-1].push_back(v-1);} vector<int> mt(nR,-1);
    function<bool(int,vector<int>&)> dfs=[&](int u,vector<int>& vis){for(int v:adj[u]){if(vis[v])continue;vis[v]=1;if(mt[v]==-1||dfs(mt[v],vis)){mt[v]=u;return true;}}return false;};
    int sz=0; for(int u=0;u<nL;u++){vector<int> vis(nR);if(dfs(u,vis))sz++;}
    if(mode==0||mode==3)cout<<sz<<'\n';
    else if(mode==1)cout<<(sz==nL?"YES":"NO")<<'\n';
    else if(mode==2)cout<<nL-sz<<'\n';
    else cout<<nL+nR-sz<<'\n';
    return 0;
}`,
  }),
});

const colorCases = [
  '3 2\n1 2\n2 3',
  '4 2\n1 3\n2 4',
  '3 3\n1 2\n2 3\n3 1',
  '4 4\n1 2\n2 3\n3 4\n4 1',
  '5 4\n1 2\n2 3\n3 1\n4 5',
  '4 1\n1 2',
];
const g2Tests = mode => colorCases.map(tok);
const g2 = buildGroup({
  prefix: 'FLOW', kind: '二分图判定与染色', basic: 'n ≤ 8', full: 'n ≤ 500',
  input: '第一行 n m，接下来 m 行每行一条无向边 u v（顶点编号 1..n）。', output: '见题目描述。',
  hint: '从每个未染色顶点出发 BFS/DFS 交替染 0/1；遇到同色相邻顶点说明不是二分图，即存在奇环。',
  variants: [
    { key: 'IS-BIPARTITE', title: '二分图判定', difficulty: 24, body: '判断给定无向图是否为二分图，输出 YES 或 NO。', output: 'YES 或 NO。', explanation: '能二染色则 YES；含奇环则 NO。' },
    { key: 'SIDE-COUNTS', title: '两个颜色类的大小', difficulty: 30, body: '若图是二分图，每个连通分量取编号最小的顶点染 0，输出全图颜色 0 与颜色 1 的顶点数（空格分隔）；不是二分图输出 NONE。', output: '两个整数或 NONE。', explanation: '按连通分量定向后分别统计两种颜色数量。' },
    { key: 'COMPONENT-COUNT', title: '二分图连通分量数', difficulty: 26, body: '若图为二分图，输出连通分量个数；否则输出 -1。', output: '一个整数。', explanation: '每次从未访问顶点开始染色即为一个分量。' },
    { key: 'ODD-CYCLE', title: '是否存在奇环', difficulty: 22, body: '判断图中是否存在长度为奇数的环，存在输出 YES，否则输出 NO。', output: 'YES 或 NO。', explanation: '无向图含奇环等价于不是二分图。' },
    { key: 'COLOR0-COUNT', title: '颜色 0 顶点数', difficulty: 30, body: '若图为二分图，按上述定向规则统计颜色 0 的顶点数；不是输出 -1。', output: '一个整数。', explanation: '每个分量编号最小的顶点染 0 后累计。' },
    { key: 'MAX-SIDE', title: '最大颜色类大小', difficulty: 28, body: '若图为二分图，在保证每个分量最小顶点染 0 的意义下，输出两个颜色类中较大的那一类的顶点数；不是二分图输出 -1。', output: '一个整数。', explanation: '分别统计两种颜色总数后取较大值。' },
  ],
  tests: g2Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
n=next(it); m=next(it); adj=[[] for _ in range(n)]
for _ in range(m): u=next(it)-1; v=next(it)-1; adj[u].append(v); adj[v].append(u)
col=[-1]*n; c0=0; c1=0; comps=0; ok=True
for s in range(n):
    if col[s]!=-1: continue
    comps+=1; col[s]=0; q=[s]; qi=0
    while qi<len(q):
        u=q[qi]; qi+=1
        if col[u]==0: c0+=1
        else: c1+=1
        for v in adj[u]:
            if col[v]==-1: col[v]=1-col[u]; q.append(v)
            elif col[v]==col[u]: ok=False
if MODE==0: print('YES' if ok else 'NO')
elif MODE==1: print(f'{c0} {c1}' if ok else 'NONE')
elif MODE==2: print(comps if ok else -1)
elif MODE==3: print('NO' if ok else 'YES')
elif MODE==4: print(c0 if ok else -1)
else: print(max(c0,c1) if ok else -1)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static int adj[605][605], deg[605], col[605], q[605];
int main(void){
    int mode=${mode},n,m; if(scanf("%d %d",&n,&m)!=2)return 0; memset(deg,0,sizeof(deg));
    for(int i=0;i<m;i++){int u,v;scanf("%d %d",&u,&v);u--;v--;adj[u][deg[u]++]=v;adj[v][deg[v]++]=u;}
    for(int i=0;i<n;i++)col[i]=-1; int ok=1,comps=0,c0=0,c1=0;
    for(int s=0;s<n;s++) if(col[s]==-1){
        comps++; col[s]=0; int head=0,tail=0; q[tail++]=s;
        while(head<tail){int u=q[head++];if(col[u]==0)c0++;else c1++;for(int k=0;k<deg[u];k++){int v=adj[u][k];if(col[v]==-1){col[v]=1-col[u];q[tail++]=v;}else if(col[v]==col[u])ok=0;}}
    }
    if(mode==0)printf("%s\n",ok?"YES":"NO");
    else if(mode==1){if(ok)printf("%d %d\n",c0,c1);else printf("NONE\n");}
    else if(mode==2)printf("%d\n",ok?comps:-1);
    else if(mode==3)printf("%s\n",ok?"NO":"YES");
    else if(mode==4)printf("%d\n",ok?c0:-1);
    else printf("%d\n",ok?(c0>c1?c0:c1):-1);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main(){
    int mode=${mode},n,m; if(!(cin>>n>>m))return 0; vector<vector<int>> adj(n);
    for(int i=0;i<m;i++){int u,v;cin>>u>>v;u--;v--;adj[u].push_back(v);adj[v].push_back(u);}
    vector<int> col(n,-1); bool ok=true; int comps=0,c0=0,c1=0;
    for(int s=0;s<n;s++) if(col[s]==-1){comps++;col[s]=0;queue<int>q;q.push(s);while(!q.empty()){int u=q.front();q.pop();if(col[u]==0)c0++;else c1++;for(int v:adj[u]){if(col[v]==-1){col[v]=1-col[u];q.push(v);}else if(col[v]==col[u])ok=false;}}}
    if(mode==0)cout<<(ok?"YES":"NO")<<'\n';
    else if(mode==1){if(ok)cout<<c0<<' '<<c1<<'\n';else cout<<"NONE\n";}
    else if(mode==2)cout<<(ok?comps:-1)<<'\n';
    else if(mode==3)cout<<(ok?"NO":"YES")<<'\n';
    else if(mode==4)cout<<(ok?c0:-1)<<'\n';
    else cout<<(ok?max(c0,c1):-1)<<'\n';
    return 0;
}`,
  }),
});

const flowCases = [
  '4 5 1 4\n1 2 3\n1 3 2\n2 3 1\n2 4 2\n3 4 4',
  '3 2 1 3\n1 2 5\n2 3 3',
  '5 6 1 5\n1 2 4\n1 3 2\n2 4 3\n3 4 3\n4 5 2\n3 5 5',
  '2 1 1 2\n1 2 7',
  '5 7 1 5\n1 2 2\n1 3 3\n2 4 2\n3 4 1\n2 5 2\n4 5 4\n3 5 2',
  '4 4 1 4\n1 2 1\n1 3 1\n2 4 1\n3 4 1',
];
const g3Tests = mode => {
  if (mode === 3) return flowCases.map(s => { const p = s.split('\n'); p[0] += ' ' + (mode === 3 ? 4 : 0); return tok(p.join('\n')); });
  if (mode === 4) return flowCases.map(s => tok(s.split('\n').map((line, i) => i === 0 ? line : line.split(' ').slice(0, 2).join(' ')).join('\n')));
  if (mode === 5) return flowCases.map(s => { const lines = s.split('\n'); const first = lines[0].split(' '); const n = first[0], m = first[1], s0 = first[2], t = first[3]; return tok(`${n} ${m} 1 ${t}\n${s0}\n${lines.slice(1).join('\n')}`); });
  return flowCases.map(tok);
};
const g3 = buildGroup({
  prefix: 'FLOW', kind: '最大流与最小割', basic: 'n ≤ 6，容量 ≤ 9', full: 'n ≤ 30',
  input: '第一行 n m s t（或按题目说明的扩展格式），接下来 m 行 u v c 表示有向边容量。', output: '见题目描述。',
  hint: 'Edmonds-Karp 用 BFS 反复寻找增广路直到不存在；最大流等于最小割容量；源点可达点集由残量网络 DFS/BFS 得到。',
  variants: [
    { key: 'MAX-FLOW', title: '最大流', difficulty: 32, body: '输入 n 个顶点、m 条有向边、源点 s 与汇点 t，求 s 到 t 的最大流。', input: '第一行 n m s t，接下来 m 行 u v c（容量 c≥0）。', output: '一个整数。', explanation: '不断沿增广路增广直到无可行增广路。' },
    { key: 'MIN-CUT', title: '最小割容量', difficulty: 30, body: '求同一张有向图从 s 到 t 的最小割的容量。', input: '第一行 n m s t，接下来 m 行 u v c。', output: '一个整数。', explanation: '由最大流最小割定理，答案等于最大流。' },
    { key: 'SOURCE-SIDE-COUNT', title: '最小割源侧顶点数', difficulty: 36, score: 15, body: '先求最大流，再输出在最终残量网络中从 s 可到达的顶点个数（这是最小割的源点侧）。', input: '第一行 n m s t，接下来 m 行 u v c。', output: '一个整数。', explanation: '残量网络中从 s 出发沿正容量边可达的点集构成最小割源侧。' },
    { key: 'FLOW-AT-LEAST-K', title: '最大流是否至少为 K', difficulty: 32, body: '输入图与整数 K，判断 s 到 t 的最大流是否不小于 K，输出 YES 或 NO。', input: '第一行 n m s t K，接下来 m 行 u v c。', output: 'YES 或 NO。', explanation: '求最大流后与 K 比较。' },
    { key: 'EDGE-DISJOINT-PATHS', title: '边不相交路径数', difficulty: 34, score: 15, body: '输入无权有向图与 s、t，求从 s 到 t 的边不相交有向路径的最大条数（每条边最多使用一次）。', input: '第一行 n m s t，接下来 m 行 u v（每条边容量为 1）。', output: '一个整数。', explanation: '把每条边看作容量 1 的流网络，最大流即为答案。' },
    { key: 'MULTI-SOURCE-FLOW', title: '多源最大流', difficulty: 38, score: 15, body: '输入图、一个源点集合与汇点 t，求从所有源点出发能送达 t 的最大总流量。', input: '第一行 n m q t，第二行 q 个源点编号，接下来 m 行 u v c。', output: '一个整数。', explanation: '建立超级源向每个源点连容量无穷大的边，再求超级源到 t 的最大流。' },
  ],
  tests: g3Tests,
  code: mode => ({
    py: String.raw`import sys
from collections import deque
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
n=next(it); m=next(it)
if MODE==5:
    q=next(it); t=next(it); sources=[next(it) for _ in range(q)]
    edges=[(next(it),next(it),next(it)) for _ in range(m)]
    S=0; N=n+1; T=t; cap=[[0]*(N+1) for _ in range(N+1)]
    for u in sources: cap[S][u]=10**15
    for u,v,c in edges: cap[u][v]+=c
elif MODE==4:
    s=next(it); t=next(it); edges=[(next(it),next(it),1) for _ in range(m)]
    S=s; N=n; T=t; cap=[[0]*(N+1) for _ in range(N+1)]
    for u,v,c in edges: cap[u][v]+=c
else:
    s=next(it); t=next(it)
    if MODE==3: K=next(it)
    edges=[(next(it),next(it),next(it)) for _ in range(m)]
    S=s; N=n; T=t; cap=[[0]*(N+1) for _ in range(N+1)]
    for u,v,c in edges: cap[u][v]+=c
def bfs():
    par=[-1]*(N+1); par[S]=S; q=deque([S])
    while q:
        u=q.popleft()
        for v in range(1,N+1):
            if cap[u][v]>0 and par[v]==-1: par[v]=u; q.append(v)
    return par
flow=0
while True:
    par=bfs()
    if par[T]==-1: break
    aug=10**18; v=T
    while v!=S: aug=min(aug,cap[par[v]][v]); v=par[v]
    v=T
    while v!=S: cap[par[v]][v]-=aug; cap[v][par[v]]+=aug; v=par[v]
    flow+=aug
if MODE==0 or MODE==1 or MODE==5: print(flow)
elif MODE==2:
    vis=[False]*(N+1); vis[S]=True; q=deque([S])
    while q:
        u=q.popleft()
        for v in range(1,N+1):
            if cap[u][v]>0 and not vis[v]: vis[v]=True; q.append(v)
    print(sum(vis))
elif MODE==3: print('YES' if flow>=K else 'NO')
else: print(flow)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
${FLOWC}
int main(void){
    int mode=${mode},n,m; if(scanf("%d %d",&n,&m)!=2)return 0;
    memset(cap,0,sizeof(cap));
    int S,T,t; int q; int K=0;
    if(mode==5){
        if(scanf("%d %d",&q,&t)!=2)return 0; S=0; T=t;
        for(int i=0;i<q;i++){int x;scanf("%d",&x);cap[S][x]=INF;}
        for(int i=0;i<m;i++){int u,v;long long c;scanf("%d %d %lld",&u,&v,&c);cap[u][v]+=c;}
        printf("%lld\n",maxflow(n+1,S,T)); return 0;
    }
    int s; if(scanf("%d %d",&s,&t)!=2)return 0; S=s; T=t;
    if(mode==3){if(scanf("%d",&K)!=1)return 0;}
    for(int i=0;i<m;i++){int u,v;if(mode==4){scanf("%d %d",&u,&v);cap[u][v]+=1;}else{long long c;scanf("%d %d %lld",&u,&v,&c);cap[u][v]+=c;}}
    long long f=maxflow(n,S,T);
    if(mode==0||mode==1)printf("%lld\n",f);
    else if(mode==2){
        int vis[80]={0},qarr[80],h=0,tl=0;vis[S]=1;qarr[tl++]=S;
        while(h<tl){int u=qarr[h++];for(int v=1;v<=n;v++)if(cap[u][v]>0&&!vis[v]){vis[v]=1;qarr[tl++]=v;}}
        int c=0;for(int i=1;i<=n;i++)c+=vis[i];printf("%d\n",c);
    } else if(mode==3)printf("%s\n",f>=K?"YES":"NO");
    else printf("%lld\n",f);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
#define INFLL 1000000000000LL
int main(){
    int mode=${mode},n,m; if(!(cin>>n>>m))return 0; int S=0,T=0,K=0;
    vector<vector<long long>> cap;
    if(mode==5){
        int q,t;cin>>q>>t;S=0;T=t;cap.assign(n+1,vector<long long>(n+1));for(int i=0;i<q;i++){int x;cin>>x;cap[S][x]=INFLL;}
        for(int i=0;i<m;i++){int u,v;long long c;cin>>u>>v>>c;cap[u][v]+=c;}
    } else {
        int s,t;cin>>s>>t;S=s;T=t;cap.assign(n+1,vector<long long>(n+1));if(mode==3)cin>>K;
        for(int i=0;i<m;i++){int u,v;if(mode==4){cin>>u>>v;cap[u][v]+=1;}else{long long c;cin>>u>>v>>c;cap[u][v]+=c;}}
    }
    long long flow=0;
    while(true){
        vector<int> par(n+1,-1); par[S]=S; queue<int> q; q.push(S);
        while(!q.empty()){int u=q.front();q.pop();for(int v=1;v<=n;v++)if(cap[u][v]>0&&par[v]==-1){par[v]=u;q.push(v);}}
        if(par[T]==-1)break; long long aug=INFLL; for(int v=T;v!=S;v=par[v])aug=min(aug,cap[par[v]][v]);
        for(int v=T;v!=S;v=par[v]){cap[par[v]][v]-=aug;cap[v][par[v]]+=aug;} flow+=aug;
    }
    if(mode==0||mode==1||mode==5)cout<<flow<<'\n';
    else if(mode==2){vector<int> vis(n+1);vis[S]=1;queue<int> q;q.push(S);while(!q.empty()){int u=q.front();q.pop();for(int v=1;v<=n;v++)if(cap[u][v]>0&&!vis[v]){vis[v]=1;q.push(v);}}cout<<accumulate(vis.begin()+1,vis.end(),0)<<'\n';}
    else if(mode==3)cout<<(flow>=K?"YES":"NO")<<'\n';
    else cout<<flow<<'\n';
    return 0;
}`,
  }),
});

const g4Modes = {
  0: ['4 3\n1 2\n2 3\n3 4', '4 2\n1 2\n3 4', '5 4\n1 2\n1 3\n2 4\n4 5', '3 1\n1 3', '6 5\n1 2\n2 3\n4 5\n5 6\n3 4', '3 0'],
  1: ['3 1\n5 -2 3\n1 2', '2 1\n-5 -3\n1 2', '3 2\n4 3 -10\n1 3\n2 3', '2 1\n5 4\n1 2', '4 3\n6 -2 -3 7\n1 3\n2 3\n4 2', '3 2\n10 10 -5\n1 3\n2 3'],
  2: ['3 3\n5 0 -5\n1 2 5\n2 3 5\n3 1 1', '2 1\n5 -5\n1 2 4', '3 2\n3 2 -5\n1 3 3\n2 3 2', '4 3\n4 0 0 -4\n1 2 3\n2 3 3\n3 4 3', '2 1\n5 -5\n1 2 5', '3 2\n0 0 0\n1 2 2\n2 3 2'],
  3: ['4 3 1 4\n1 2\n2 3\n3 4', '5 6 1 5\n1 2\n2 4\n4 5\n1 3\n3 5\n2 3', '3 2 1 3\n1 2\n2 3', '4 4 1 4\n1 2\n2 3\n3 4\n2 4', '5 5 1 5\n1 2\n2 5\n1 3\n3 4\n4 5', '6 6 1 6\n1 2\n2 3\n3 6\n1 4\n4 5\n5 6'],
  4: ['4 4 1 4\n1 2 3\n2 4 2\n1 3 2\n3 4 4', '3 3 1 3\n1 2 5\n2 3 3\n1 3 2', '3 2 1 3\n1 2 4\n2 3 6', '2 1 1 2\n1 2 7', '5 5 1 5\n1 2 2\n2 5 3\n1 3 3\n3 4 2\n4 5 2', '4 5 1 4\n1 2 2\n2 3 2\n3 4 2\n1 4 3\n2 4 1'],
};
const g4Tests = mode => g4Modes[mode].map(tok);
const g4 = buildGroup({
  prefix: 'FLOW', kind: '网络流建模', basic: 'n ≤ 5', full: 'n ≤ 100',
  input: '按题目描述输入。', output: '见题目描述。',
  hint: '把问题化为最小割或最大流：最大权闭合子图用正收益连源、负收益连汇、依赖连无穷大；点容量问题拆点；路径覆盖 = 顶点数 − 二分图最大匹配。',
  variants: [
    { key: 'MIN-PATH-COVER', title: 'DAG 最小路径覆盖', difficulty: 36, score: 15, body: '给定 DAG，用最少的顶点不相交简单路径覆盖所有顶点，输出路径条数。', input: '第一行 n m，接下来 m 行有向边 u v。', output: '一个整数。', explanation: '拆点建立二分图求最大匹配，答案 = n − 最大匹配。' },
    { key: 'MAX-CLOSURE-PROFIT', title: '项目最大利润', difficulty: 40, score: 15, body: '有 n 个项目，第 i 个项目利润为 pi（可为负），另有 m 个依赖 a b 表示选 a 必须先选 b。求可选项目集合的最大总利润（空集利润 0）。', input: '第一行 n m，第二行 n 个整数利润，接下来 m 行 a b。', output: '一个整数。', explanation: '最大权闭合子图：正利润连源、负利润连汇、依赖边容量无穷大，答案 = 正利润和 − 最小割。' },
    { key: 'SUPPLY-FEASIBLE', title: '供需平衡可行性', difficulty: 36, score: 15, body: 'n 个节点，每个节点供给为正、需求为负，0 表示中转；m 条有向边容量 c。判断是否存在方案把所有供给运到需求点（总量需相等），输出 YES 或 NO。', input: '第一行 n m，第二行 n 个整数，接下来 m 行 u v c。', output: 'YES 或 NO。', explanation: '建超级源连供给点、需求点连超级汇，判断最大流是否等于总供给。' },
    { key: 'MIN-VERTEX-CUT', title: '最小点割', difficulty: 40, score: 15, body: '给定无向图与 s、t，删除最少的非 s、t 顶点使 s 与 t 不连通，求最少删除数（保证存在且 s、t 不相邻）。', input: '第一行 n m s t，接下来 m 行无向边 u v。', output: '一个整数。', explanation: '把每个顶点拆成入点与出点，中间连容量 1 的边，s/t 连无穷大，原边连无穷大，最小割即最小点割。' },
    { key: 'MIN-UNDIRECTED-CUT', title: '无向图最小割', difficulty: 34, body: '给定带容量无向图与 s、t，求把 s 与 t 分开的最小割容量。', input: '第一行 n m s t，接下来 m 行 u v c 表示无向边容量 c。', output: '一个整数。', explanation: '每条无向边视为两个方向容量均为 c 的有向边，求 s 到 t 的最大流。' },
  ],
  tests: g4Tests,
  code: mode => ({
    py: String.raw`import sys
from collections import deque
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
def maxflow(N,S,T,cap):
    flow=0
    while True:
        par=[-1]*N; par[S]=S; q=deque([S])
        while q:
            u=q.popleft()
            for v in range(N):
                if cap[u][v]>0 and par[v]==-1: par[v]=u; q.append(v)
        if par[T]==-1: break
        aug=10**18; v=T
        while v!=S: aug=min(aug,cap[par[v]][v]); v=par[v]
        v=T
        while v!=S: cap[par[v]][v]-=aug; cap[v][par[v]]+=aug; v=par[v]
        flow+=aug
    return flow
if MODE==0:
    n=next(it); m=next(it); adj=[[] for _ in range(n)]
    for _ in range(m): u=next(it)-1; v=next(it)-1; adj[u].append(v)
    mt=[-1]*n
    def dfs(u,vis):
        for v in adj[u]:
            if vis[v]: continue
            vis[v]=True
            if mt[v]==-1 or dfs(mt[v],vis): mt[v]=u; return True
        return False
    sz=0
    for u in range(n):
        if dfs(u,[False]*n): sz+=1
    print(n-sz)
elif MODE==1:
    n=next(it); m=next(it); p=[next(it) for _ in range(n)]; deps=[(next(it)-1,next(it)-1) for _ in range(m)]
    S=n; T=n+1; cap=[[0]*(n+2) for _ in range(n+2)]; pos=0
    for i,v in enumerate(p):
        if v>0: cap[S][i]=v; pos+=v
        elif v<0: cap[i][T]=-v
    for a,b in deps: cap[a][b]=10**15
    print(pos-maxflow(n+2,S,T,cap))
elif MODE==2:
    n=next(it); m=next(it); val=[next(it) for _ in range(n)]; edges=[(next(it)-1,next(it)-1,next(it)) for _ in range(m)]
    S=n; T=n+1; cap=[[0]*(n+2) for _ in range(n+2)]; total=0
    for i,v in enumerate(val):
        if v>0: cap[S][i]=v; total+=v
        elif v<0: cap[i][T]=-v
    for u,v,c in edges: cap[u][v]+=c
    print('YES' if maxflow(n+2,S,T,cap)==total else 'NO')
elif MODE==3:
    n=next(it); m=next(it); s=next(it)-1; t=next(it)-1; edges=[(next(it)-1,next(it)-1) for _ in range(m)]
    N=2*n; S=n+s; T=t; cap=[[0]*N for _ in range(N)]
    for v in range(n):
        if v!=s and v!=t: cap[v][n+v]=1
        else: cap[v][n+v]=10**15
    for u,v in edges:
        cap[n+u][v]=10**15; cap[n+v][u]=10**15
    print(maxflow(N,S,T,cap))
else:
    n=next(it); m=next(it); s=next(it)-1; t=next(it)-1; edges=[(next(it)-1,next(it)-1,next(it)) for _ in range(m)]
    cap=[[0]*n for _ in range(n)]
    for u,v,c in edges: cap[u][v]+=c; cap[v][u]+=c
    print(maxflow(n,s,t,cap))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
${FLOWC}
${KUHNC}
int main(void){
    int mode=${mode}; memset(cap,0,sizeof(cap));
    if(mode==0){
        int n,m;scanf("%d %d",&n,&m);memset(kadj,0,sizeof(kadj));
        for(int i=0;i<m;i++){int u,v;scanf("%d %d",&u,&v);kadj[u-1][v-1]=1;}
        printf("%d\n",n-kmatch(n,n)); return 0;
    }
    if(mode==1){
        int n,m;scanf("%d %d",&n,&m); long long p[64],pos=0; for(int i=0;i<n;i++){scanf("%lld",&p[i]);if(p[i]>0)pos+=p[i];}
        int S=n,T=n+1;
        for(int i=0;i<n;i++){if(p[i]>0)cap[S][i]=p[i];else if(p[i]<0)cap[i][T]=-p[i];}
        for(int i=0;i<m;i++){int a,b;scanf("%d %d",&a,&b);cap[a-1][b-1]=INF;}
        printf("%lld\n",pos-maxflow(n+2,S,T)); return 0;
    }
    if(mode==2){
        int n,m;scanf("%d %d",&n,&m);long long total=0;int S=n,T=n+1;
        for(int i=0;i<n;i++){long long v;scanf("%lld",&v);if(v>0){cap[S][i]=v;total+=v;}else if(v<0)cap[i][T]=-v;}
        for(int i=0;i<m;i++){int u,v;long long c;scanf("%d %d %lld",&u,&v,&c);cap[u-1][v-1]+=c;}
        printf("%s\n",maxflow(n+2,S,T)==total?"YES":"NO"); return 0;
    }
    if(mode==3){
        int n,m,s,t;scanf("%d %d %d %d",&n,&m,&s,&t);s--;t--;int N=2*n;
        for(int v=0;v<n;v++)cap[v][n+v]=(v==s||v==t)?INF:1;
        for(int i=0;i<m;i++){int u,v;scanf("%d %d",&u,&v);u--;v--;cap[n+u][v]=INF;cap[n+v][u]=INF;}
        printf("%lld\n",maxflow(N,n+s,t)); return 0;
    }
    int n,m,s,t;scanf("%d %d %d %d",&n,&m,&s,&t);s--;t--;
    for(int i=0;i<m;i++){int u,v;long long c;scanf("%d %d %lld",&u,&v,&c);u--;v--;cap[u][v]+=c;cap[v][u]+=c;}
    printf("%lld\n",maxflow(n,s,t)); return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
using ll=long long; const ll INF=1e15;
ll maxflow(vector<vector<ll>> cap,int n,int s,int t){ll f=0;while(true){vector<int>par(n,-1);par[s]=s;queue<int>q;q.push(s);while(!q.empty()){int u=q.front();q.pop();for(int v=0;v<n;v++)if(cap[u][v]>0&&par[v]==-1){par[v]=u;q.push(v);}}if(par[t]==-1)break;ll a=INF;for(int v=t;v!=s;v=par[v])a=min(a,cap[par[v]][v]);for(int v=t;v!=s;v=par[v]){cap[par[v]][v]-=a;cap[v][par[v]]+=a;}f+=a;}return f;}
int main(){
    int mode=${mode};
    if(mode==0){int n,m;cin>>n>>m;vector<vector<int>> adj(n);for(int i=0;i<m;i++){int u,v;cin>>u>>v;adj[u-1].push_back(v-1);}vector<int> mt(n,-1);function<bool(int,vector<int>&)> dfs=[&](int u,vector<int>&vis){for(int v:adj[u]){if(vis[v])continue;vis[v]=1;if(mt[v]==-1||dfs(mt[v],vis)){mt[v]=u;return true;}}return false;};int sz=0;for(int u=0;u<n;u++){vector<int>vis(n);if(dfs(u,vis))sz++;}cout<<n-sz<<'\n';return 0;}
    if(mode==1){int n,m;cin>>n>>m;vector<ll> p(n);ll pos=0;for(auto &x:p){cin>>x;if(x>0)pos+=x;}vector<vector<ll>> cap(n+2,vector<ll>(n+2));for(int i=0;i<n;i++){if(p[i]>0)cap[n][i]=p[i];else if(p[i]<0)cap[i][n+1]=-p[i];}for(int i=0;i<m;i++){int a,b;cin>>a>>b;cap[a-1][b-1]=INF;}cout<<pos-maxflow(cap,n+2,n,n+1)<<'\n';return 0;}
    if(mode==2){int n,m;cin>>n>>m;vector<vector<ll>> cap(n+2,vector<ll>(n+2));ll tot=0;for(int i=0;i<n;i++){ll v;cin>>v;if(v>0){cap[n][i]=v;tot+=v;}else if(v<0)cap[i][n+1]=-v;}for(int i=0;i<m;i++){int u,v;ll c;cin>>u>>v>>c;cap[u-1][v-1]+=c;}cout<<(maxflow(cap,n+2,n,n+1)==tot?"YES":"NO")<<'\n';return 0;}
    if(mode==3){int n,m,s,t;cin>>n>>m>>s>>t;s--;t--;int N=2*n;vector<vector<ll>> cap(N,vector<ll>(N));for(int v=0;v<n;v++)cap[v][n+v]=(v==s||v==t)?INF:1;for(int i=0;i<m;i++){int u,v;cin>>u>>v;u--;v--;cap[n+u][v]=INF;cap[n+v][u]=INF;}cout<<maxflow(cap,N,n+s,t)<<'\n';return 0;}
    int n,m,s,t;cin>>n>>m>>s>>t;s--;t--;vector<vector<ll>> cap(n,vector<ll>(n));for(int i=0;i<m;i++){int u,v;ll c;cin>>u>>v>>c;u--;v--;cap[u][v]+=c;cap[v][u]+=c;}cout<<maxflow(cap,n,s,t)<<'\n';return 0;
}`,
  }),
});

/* G5 匹配计数与小规模优化（状压 DP） */
const makeMat = (n, seed, lo, hi) => { const a = ints(seed, n * n, lo, hi); return Array.from({ length: n }, (_, i) => a.slice(i * n, i * n + n).join(' ')).join('\n'); };
const g5Cases = {
  0: [2, 3, 4, 5, 6, 7].map((n, i) => `${n}\n${makeMat(n, 61 + i, 1, 9)}\n`),
  1: [2, 3, 4, 5, 6, 7].map((n, i) => `${n}\n${makeMat(n, 71 + i, 1, 9)}\n`),
  2: ['2\n1 1\n1 1', '3\n1 1 1\n1 1 1\n1 1 1', '3\n1 0 0\n0 1 0\n0 0 1', '4\n1 1 1 1\n1 1 1 1\n1 1 1 1\n1 1 1 1', '4\n1 1 0 0\n1 1 0 0\n0 0 1 1\n0 0 1 1', '2\n1 0\n0 1'],
  3: [2, 3, 4, 5, 6, 7].map((n, i) => `${n}\n${makeMat(n, 81 + i, 1, 9)}\n`),
  4: ['2\n1 1\n1 1', '3\n1 1 1\n1 1 1\n1 1 1', '3\n1 1 0\n1 0 1\n0 1 1', '4\n1 1 0 0\n1 1 0 0\n0 0 1 1\n0 0 1 1', '4\n1 1 1 1\n1 1 1 1\n1 1 1 1\n1 1 1 1', '5\n1 1 0 1 0\n0 1 1 0 1\n1 0 1 1 0\n0 1 0 1 1\n1 0 1 0 1'],
  5: ['2', '3', '4', '5', '6', '7'].map(tok),
  6: ['2 1\n1 1\n1 1', '3 2\n1 1 1\n1 1 0\n1 0 1', '3 1\n1 1 1\n1 1 1\n1 1 1', '4 2\n1 1 1 1\n1 1 1 1\n1 1 1 1\n1 1 1 1', '4 3\n1 0 1 1\n0 1 1 0\n1 1 1 1\n1 1 0 1', '3 0\n1 1 1\n1 1 1\n1 1 1'],
};
const g5Tests = mode => g5Cases[mode].map(tok);
const g5 = buildGroup({
  prefix: 'FLOW', kind: '匹配计数与状压 DP', basic: 'n ≤ 4', full: 'n ≤ 8',
  input: '按题目描述输入矩阵或整数 n（矩阵元素为整数）。', output: '见题目描述。',
  hint: 'n 较小时用二进制状态压缩：dp[mask] 表示前若干行已占用右侧列集合 mask 的最优值/方案数，逐行转移时决定匹配哪一列或跳过。',
  variants: [
    { key: 'ASSIGN-MIN-COST', title: '最小代价指派', difficulty: 34, score: 15, body: 'n 个人与 n 项任务，代价矩阵 c[i][j] 给定，求完美指派的最小总代价。', input: '第一行 n，接下来 n 行每行 n 个整数。', output: '一个整数。', explanation: '状压 DP 逐行分配列。' },
    { key: 'ASSIGN-MAX-PROFIT', title: '最大收益指派', difficulty: 34, score: 15, body: 'n 个人与 n 项任务，收益矩阵给定，求完美指派的最大总收益。', input: '第一行 n，接下来 n 行每行 n 个整数。', output: '一个整数。', explanation: '同最小指派，把 min 换成 max。' },
    { key: 'COUNT-PERFECT-MATCHINGS', title: '完美匹配方案数', difficulty: 32, body: '给定 n×n 的 0/1 邻接矩阵，求左部到右部的完美匹配方案数。', input: '第一行 n，接下来 n 行 0/1 矩阵。', output: '一个整数。', explanation: '状压 DP 逐行统计匹配列集。' },
    { key: 'MAX-WEIGHT-MATCHING', title: '最大权匹配', difficulty: 34, body: '给定 n×n 非负权重矩阵，求任意大小匹配的最大总权重（可不匹配某些人，也可留空）。', input: '第一行 n，接下来 n 行整数权值。', output: '一个整数。', explanation: 'DP 时允许跳过当前行与不选列。' },
    { key: 'COUNT-ALL-MATCHINGS', title: '所有匹配方案数', difficulty: 34, body: '给定 n×n 的 0/1 邻接矩阵，求大小任意的匹配总数（包含空匹配）。', input: '第一行 n，接下来 n 行 0/1 矩阵。', output: '一个整数。', explanation: '逐行决定跳过或与某个可用的右部顶点匹配。' },
    { key: 'COUNT-DERANGEMENTS', title: '错排数', difficulty: 26, body: '输入 n，输出 1..n 的排列中没有任何元素在原位置的排列数。', input: '一行 n。', output: '一个整数。', explanation: '状压 DP 分配位置且禁止固定点。' },
    { key: 'COUNT-SIZE-K', title: '指定大小匹配数', difficulty: 36, score: 15, body: '给定 n×n 的 0/1 邻接矩阵与整数 k，求大小为 k 的匹配方案数（选择 k 行与 k 列配对）。', input: '第一行 n k，接下来 n 行 0/1 矩阵。', output: '一个整数。', explanation: '逐行跳过或匹配，最后统计使用了恰好 k 列的方案数。' },
  ],
  tests: g5Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
d=list(map(int,sys.stdin.buffer.read().split())); it=iter(d)
if MODE==5:
    n=next(it); N=1<<n; dp=[0]*N; dp[0]=1
    for mask in range(N):
        i=mask.bit_count()
        if i>=n: continue
        for j in range(n):
            if not (mask>>j)&1 and j!=i: dp[mask|1<<j]+=dp[mask]
    print(dp[N-1])
else:
    n=next(it); k=next(it) if MODE==6 else 0
    w=[[next(it) for _ in range(n)] for _ in range(n)]
    N=1<<n
    if MODE in (0,1,2,6):
        best=[None]*N; best[0]=1 if MODE in (2,6) else 0
        for i in range(n):
            nb=[None]*N
            if MODE==6:
                for m in range(N):
                    if best[m] is not None:
                        nb[m]=(nb[m] or 0)+best[m]
            for mask in range(N):
                if best[mask] is None: continue
                for j in range(n):
                    if (mask>>j)&1 or (MODE in (2,6) and w[i][j]==0): continue
                    nm=mask|1<<j
                    if MODE==0: cand=best[mask]+w[i][j]; nb[nm]=cand if nb[nm] is None else min(nb[nm],cand)
                    elif MODE==1: cand=best[mask]+w[i][j]; nb[nm]=cand if nb[nm] is None else max(nb[nm],cand)
                    else: nb[nm]=(nb[nm] or 0)+best[mask]
            best=nb
        if MODE==6: print(sum(best[m] for m in range(N) if m.bit_count()==k and best[m] is not None))
        else: print(best[N-1])
    elif MODE==3:
        dp=[0]*N
        for i in range(n):
            ndp=dp[:]
            for mask in range(N):
                for j in range(n):
                    if (mask>>j)&1: continue
                    nm=mask|1<<j; cand=dp[mask]+w[i][j]
                    if cand>ndp[nm]: ndp[nm]=cand
            dp=ndp
        print(max(dp))
    else:
        dp=[0]*N; dp[0]=1
        for i in range(n):
            ndp=[0]*N
            for mask in range(N):
                ndp[mask]+=dp[mask]
                for j in range(n):
                    if (mask>>j)&1 or w[i][j]==0: continue
                    ndp[mask|1<<j]+=dp[mask]
            dp=ndp
        print(sum(dp))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static long long w[10][10], dp[260], ndp[260];
int main(void){
    int mode=${mode},n,k=0; if(scanf("%d",&n)!=1)return 0; if(mode==6)scanf("%d",&k);
    if(mode==5){
        int N=1<<n; memset(dp,0,sizeof(dp)); dp[0]=1;
        for(int mask=0;mask<N;mask++){int i=__builtin_popcount(mask);if(i>=n)continue;for(int j=0;j<n;j++)if(!((mask>>j)&1)&&j!=i)dp[mask|(1<<j)]+=dp[mask];}
        printf("%lld\n",dp[N-1]); return 0;
    }
    for(int i=0;i<n;i++)for(int j=0;j<n;j++)scanf("%lld",&w[i][j]);
    int N=1<<n; memset(dp,0,sizeof(dp));
    if(mode==0||mode==1||mode==2||mode==6){
        for(int i=0;i<N;i++)dp[i]=(mode==2||mode==6?0:-1); dp[0]=(mode==2||mode==6?1:0);
        for(int i=0;i<n;i++){
            memset(ndp,0,sizeof(ndp));
            if(mode==6) for(int m=0;m<N;m++) ndp[m]=dp[m];
            for(int mask=0;mask<N;mask++){
                if(mode!=2&&mode!=6&&dp[mask]<0)continue;
                if((mode==2||mode==6)&&dp[mask]==0)continue;
                for(int j=0;j<n;j++){
                    if((mask>>j)&1)continue; if((mode==2||mode==6)&&w[i][j]==0)continue;
                    int nm=mask|(1<<j);
                    if(mode==0){long long c=dp[mask]+w[i][j]; if(ndp[nm]==0||c<ndp[nm])ndp[nm]=c;}
                    else if(mode==1){long long c=dp[mask]+w[i][j]; if(c>ndp[nm])ndp[nm]=c;}
                    else ndp[nm]+=dp[mask];
                }
            }
            memcpy(dp,ndp,sizeof(dp));
        }
        if(mode==6){long long ans=0;for(int m=0;m<N;m++)if(__builtin_popcount(m)==k)ans+=dp[m];printf("%lld\n",ans);}
        else printf("%lld\n",dp[N-1]);
    } else if(mode==3){
        memset(dp,0,sizeof(dp));
        for(int i=0;i<n;i++){
            for(int m=0;m<N;m++)ndp[m]=dp[m];
            for(int mask=0;mask<N;mask++)for(int j=0;j<n;j++)if(!((mask>>j)&1)){long long c=dp[mask]+w[i][j];if(c>ndp[mask|(1<<j)])ndp[mask|(1<<j)]=c;}
            memcpy(dp,ndp,sizeof(dp));
        }
        long long best=0;for(int m=0;m<N;m++)if(dp[m]>best)best=dp[m];printf("%lld\n",best);
    } else {
        memset(dp,0,sizeof(dp)); dp[0]=1;
        for(int i=0;i<n;i++){
            memset(ndp,0,sizeof(ndp));
            for(int mask=0;mask<N;mask++){
                ndp[mask]+=dp[mask];
                for(int j=0;j<n;j++)if(!((mask>>j)&1)&&w[i][j]!=0)ndp[mask|(1<<j)]+=dp[mask];
            }
            memcpy(dp,ndp,sizeof(dp));
        }
        long long ans=0;for(int m=0;m<N;m++)ans+=dp[m];printf("%lld\n",ans);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main(){
    int mode=${mode},n,k=0; if(!(cin>>n))return 0; if(mode==6)cin>>k;
    if(mode==5){int N=1<<n; vector<long long> dp(N);dp[0]=1;for(int mask=0;mask<N;mask++){int i=__builtin_popcount(mask);if(i>=n)continue;for(int j=0;j<n;j++)if(!(mask>>j&1)&&j!=i)dp[mask|1<<j]+=dp[mask];}cout<<dp[N-1]<<'\n';return 0;}
    vector<vector<long long>> w(n,vector<long long>(n)); for(auto &r:w)for(auto &x:r)cin>>x; int N=1<<n;
    if(mode==0||mode==1||mode==2||mode==6){
        vector<long long> dp(N, (mode==2||mode==6)?0:-1); dp[0]=(mode==2||mode==6)?1:0;
        for(int i=0;i<n;i++){vector<long long> ndp(N,0); if(mode==6)ndp=dp;for(int mask=0;mask<N;mask++){if((mode==2||mode==6)?dp[mask]==0:dp[mask]<0)continue;for(int j=0;j<n;j++){if(mask>>j&1)continue;if((mode==2||mode==6)&&w[i][j]==0)continue;int nm=mask|1<<j;if(mode==0){long long c=dp[mask]+w[i][j];if(ndp[nm]==0||c<ndp[nm])ndp[nm]=c;}else if(mode==1){long long c=dp[mask]+w[i][j];if(c>ndp[nm])ndp[nm]=c;}else ndp[nm]+=dp[mask];}} dp=ndp;}
        if(mode==6){long long ans=0;for(int m=0;m<N;m++)if(__builtin_popcount(m)==k)ans+=dp[m];cout<<ans<<'\n';}else cout<<dp[N-1]<<'\n';
    } else if(mode==3){vector<long long> dp(N,0);for(int i=0;i<n;i++){vector<long long> ndp=dp;for(int mask=0;mask<N;mask++)for(int j=0;j<n;j++)if(!(mask>>j&1))ndp[mask|1<<j]=max(ndp[mask|1<<j],dp[mask]+w[i][j]);dp=ndp;}cout<<*max_element(dp.begin(),dp.end())<<'\n';}
    else {vector<long long> dp(N,0);dp[0]=1;for(int i=0;i<n;i++){vector<long long> ndp(N,0);for(int mask=0;mask<N;mask++){ndp[mask]+=dp[mask];for(int j=0;j<n;j++)if(!(mask>>j&1)&&w[i][j]!=0)ndp[mask|1<<j]+=dp[mask];}dp=ndp;}cout<<accumulate(dp.begin(),dp.end(),0LL)<<'\n';}
    return 0;
}`,
  }),
});

export const QUESTIONS = [...g1, ...g2, ...g3, ...g4, ...g5];
