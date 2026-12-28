/**
 * 用 Python 参考解跑新增题的测试点。
 *
 * Node 那份参考解只证明了「expected 是自洽的」，
 * 还得证明「一段正常写出来的 Python 代码能跑出同样的结果」——
 * 否则学生按题面写对了却过不了，题就是废的。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const bank = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;
const byId = new Map(list.map(q => [q.id, q]));

/* ---------------- sz16：BOM 净需求 ---------------- */

const PY16 = `
import sys
from collections import deque

def main():
    data = sys.stdin.read().split('\\n')
    lines = [l.strip() for l in data if l.strip()]
    p = 0

    n, m = map(int, lines[p].split()); p += 1

    stock = [0] * (n + 1)
    lead = [0] * (n + 1)
    for i in range(1, n + 1):
        s, lt = map(int, lines[p].split()); p += 1
        stock[i] = s
        lead[i] = lt

    parents = [[] for _ in range(n + 1)]
    for _ in range(m):
        par, ch, qty = map(int, lines[p].split()); p += 1
        parents[ch].append((par, qty))

    k = int(lines[p]); p += 1
    cap = {}
    for _ in range(k):
        lv, c = map(int, lines[p].split()); p += 1
        cap[lv] = c

    d = int(lines[p]); p += 1
    demand = {}
    for _ in range(d):
        iid, qty = map(int, lines[p].split()); p += 1
        demand[iid] = demand.get(iid, 0) + qty

    children = [[] for _ in range(n + 1)]
    for c in range(1, n + 1):
        for par, _ in parents[c]:
            children[par].append(c)

    # 拓扑序 + 层级
    indeg = [0] * (n + 1)
    for c in range(1, n + 1):
        indeg[c] = len(parents[c])
    level = [0] * (n + 1)
    q = deque(i for i in range(1, n + 1) if indeg[i] == 0)
    topo = []
    while q:
        u = q.popleft()
        topo.append(u)
        for v in children[u]:
            level[v] = max(level[v], level[u] + 1)
            indeg[v] -= 1
            if indeg[v] == 0:
                q.append(v)

    gross = [0] * (n + 1)
    for i in range(1, n + 1):
        gross[i] = demand.get(i, 0)

    net = [0] * (n + 1)
    for u in topo:
        net[u] = max(0, gross[u] - stock[u])
        if net[u] <= 0:
            continue
        for v in children[u]:
            qty = sum(qq for pp, qq in parents[v] if pp == u)
            gross[v] += net[u] * qty

    rows = []
    over_by_level = {}
    for i in range(1, n + 1):
        if net[i] > 0:
            rows.append((i, net[i], lead[i], level[i]))

    if not rows:
        print(0)
        return

    print(len(rows))
    by_level = {}
    for i, qty, lt, lv in rows:
        print(i, qty, lt)
        by_level.setdefault(lv, 0)
        by_level[lv] += qty

    over = []
    for lv in sorted(by_level):
        if lv in cap and by_level[lv] > cap[lv]:
            over.append('%d:%d' % (lv, by_level[lv] - cap[lv]))
    if over:
        print('OVER ' + ' '.join(over))

main()
`;

/* ---------------- sz18：动态最短路 + 字典序 ---------------- */

const PY18 = `
import sys

def main():
    lines = [l.strip() for l in sys.stdin.read().split('\\n') if l.strip()]
    p = 0
    n, m, s = map(int, lines[p].split()); p += 1

    INF = float('inf')
    w = [[INF] * (n + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        w[i][i] = 0

    for _ in range(m):
        u, v, c = map(int, lines[p].split()); p += 1
        if u != v and c < w[u][v]:
            w[u][v] = c
            w[v][u] = c

    def trace(prev, x):
        path = []
        cur = x
        guard = 0
        while cur and guard <= n + 2:
            path.append(cur)
            if cur == s:
                break
            cur = prev[cur]
            guard += 1
        path.reverse()
        return path if path and path[0] == s else None

    def lex_less(a, b):
        for i in range(min(len(a), len(b))):
            if a[i] != b[i]:
                return a[i] < b[i]
        return len(a) < len(b)

    def dijkstra():
        dist = [INF] * (n + 1)
        prev = [0] * (n + 1)
        done = [False] * (n + 1)
        dist[s] = 0
        for _ in range(n):
            u = 0
            for i in range(1, n + 1):
                if not done[i] and dist[i] < INF and (u == 0 or dist[i] < dist[u]):
                    u = i
            if u == 0:
                break
            done[u] = True
            for v in range(1, n + 1):
                if done[v] or w[u][v] == INF:
                    continue
                nd = dist[u] + w[u][v]
                if nd < dist[v]:
                    dist[v] = nd
                    prev[v] = u
                elif nd == dist[v]:
                    cur = trace(prev, v)
                    via = trace(prev, u)
                    cand = (via + [v]) if via else None
                    if cand and (cur is None or lex_less(cand, cur)):
                        prev[v] = u
        return dist, prev

    q = int(lines[p]); p += 1
    out = []
    for _ in range(q):
        parts = lines[p].split(); p += 1
        if parts[0] == 'A':
            u, v, c = int(parts[1]), int(parts[2]), int(parts[3])
            if u != v and c < w[u][v]:
                w[u][v] = c
                w[v][u] = c
        else:
            x = int(parts[1])
            dist, prev = dijkstra()
            path = trace(prev, x) if dist[x] < INF else None
            if not path:
                out.append('-1')
            else:
                out.append(str(dist[x]) + ' ' + ' '.join(map(str, path)))

    print('\\n'.join(out) if out else '-1')

main()
`;

/* ---------------- sz17：任务调度 ---------------- */

const PY17 = `
import sys

def main():
    lines = [l.strip() for l in sys.stdin.read().split('\\n') if l.strip()]
    p = 0
    slots, n = map(int, lines[p].split()); p += 1

    tasks = []
    for _ in range(n):
        parts = lines[p].split(); p += 1
        tid = parts[0]
        arrive = int(parts[1])
        dur = int(parts[2])
        prio = int(parts[3])
        deps = [] if parts[4] == '-' else parts[4].split(',')
        tasks.append({'id': tid, 'arrive': arrive, 'dur': dur, 'prio': prio,
                      'deps': deps, 'left': dur, 'done': False, 'start': -1, 'end': -1})

    by_id = {t['id']: t for t in tasks}
    running = []
    now = 0
    finished = 0
    limit = sum(t['dur'] + t['arrive'] for t in tasks) + slots + 10

    while finished < len(tasks) and now <= limit:
        for i in range(len(running) - 1, -1, -1):
            if running[i]['left'] == 0:
                t = running.pop(i)
                t['done'] = True
                t['end'] = now
                finished += 1

        while len(running) < slots:
            ready = []
            for t in tasks:
                if t['done'] or t['left'] != t['dur'] or t['arrive'] > now:
                    continue
                if all(by_id.get(d) is not None and by_id[d]['done'] for d in t['deps']):
                    ready.append(t)
            if not ready:
                break
            ready.sort(key=lambda t: (-t['prio'], t['arrive'], t['id']))
            t = ready[0]
            if t['start'] < 0:
                t['start'] = now
            running.append(t)

        for t in running:
            t['left'] = max(0, t['left'] - 1)

        if not running and finished < len(tasks):
            fut = [t['arrive'] for t in tasks if not t['done'] and t['left'] == t['dur'] and t['arrive'] > now]
            now = min(fut) if fut else now + 1
        else:
            now += 1

    done = [t for t in tasks if t['done']]
    if len(done) < len(tasks):
        stuck = sorted(t['id'] for t in tasks if not t['done'])
        print('DEADLOCK ' + ' '.join(stuck))
        return

    done.sort(key=lambda t: (t['start'], t['id']))
    print('\\n'.join('%s %d %d' % (t['id'], t['start'], t['end']) for t in done))

main()
`;

/* ---------------- sz19：拣货路径 ---------------- */

const PY19 = `
import sys
from collections import deque

def main():
    lines = [l.rstrip('\\n') for l in sys.stdin.read().split('\\n')]
    lines = [l for l in lines if l.strip()]
    p = 0

    rows, cols = map(int, lines[p].split()); p += 1
    grid = [list(lines[p + i]) for i in range(rows)]
    p += rows

    capacity = int(lines[p]); p += 1
    k = int(lines[p]); p += 1
    orders = []
    for _ in range(k):
        parts = lines[p].split(); p += 1
        orders.append((parts[0], int(parts[1])))

    start = None
    picks = []
    for r in range(rows):
        for c in range(cols):
            if grid[r][c] == 'S':
                start = (r, c)
            elif grid[r][c] == 'P':
                picks.append((r, c))

    if start is None:
        print('NO-START'); return
    if not picks:
        print('NO-PICK'); return

    def bfs(sr, sc):
        d = [[-1] * cols for _ in range(rows)]
        d[sr][sc] = 0
        q = deque([(sr, sc)])
        while q:
            r, c = q.popleft()
            for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nr, nc = r + dr, c + dc
                if 0 <= nr < rows and 0 <= nc < cols and grid[nr][nc] != '#' and d[nr][nc] == -1:
                    d[nr][nc] = d[r][c] + 1
                    q.append((nr, nc))
        return d

    d0 = bfs(start[0], start[1])
    reach = [pk for pk in picks if d0[pk[0]][pk[1]] != -1]
    if not reach:
        print('NO-PICK'); return
    reach.sort(key=lambda pk: (d0[pk[0]][pk[1]], pk[0], pk[1]))

    batches = []
    cur = {'items': [], 'qty': 0}
    for o in orders:
        if cur['qty'] + o[1] > capacity and cur['items']:
            batches.append(cur)
            cur = {'items': [], 'qty': 0}
        cur['items'].append(o)
        cur['qty'] += o[1]
    if cur['items']:
        batches.append(cur)

    out = []
    for bi, b in enumerate(batches):
        total = 0
        pos = start
        missing = []
        for o in b['items']:
            target = reach[(bi + len(missing)) % len(reach)]
            d = bfs(pos[0], pos[1])[target[0]][target[1]]
            if d == -1:
                missing.append(o[0])
                continue
            total += d
            pos = target
        back = bfs(pos[0], pos[1])[start[0]][start[1]]
        if back > 0:
            total += back
        out.append('B%d %d %d' % (bi + 1, len(b['items']), total))
        if missing:
            out.append('MISS ' + ' '.join(missing))

    print('\\n'.join(out))

main()
`;

/* ---------------- sz20：多式联运 MCMF ---------------- */

const PY20 = `
import sys
from collections import deque

def main():
    lines = [l.strip() for l in sys.stdin.read().split('\\n') if l.strip()]
    p = 0
    city_count, route_count, s_city, t_city, deadline = map(int, lines[p].split()); p += 1
    demand = int(lines[p]); p += 1

    routes = []
    for _ in range(route_count):
        parts = lines[p].split(); p += 1
        routes.append({
            'u': int(parts[0]), 'v': int(parts[1]),
            'dep': int(parts[3]), 'dur': int(parts[4]),
            'cap': int(parts[5]), 'cost': int(parts[6]),
        })

    times = {0, deadline}
    for r in routes:
        times.add(r['dep'])
        times.add(r['dep'] + r['dur'])
    tlist = sorted(t for t in times if t <= deadline)
    tindex = {t: i for i, t in enumerate(tlist)}
    T = len(tlist)

    def nid(city, t):
        return (city - 1) * T + tindex[t]

    N = city_count * T
    head = [-1] * N
    to, cap, cost, nxt = [], [], [], []

    def add(a, b, c, w):
        to.append(b); cap.append(c); cost.append(w); nxt.append(head[a]); head[a] = len(to) - 1
        to.append(a); cap.append(0); cost.append(-w); nxt.append(head[b]); head[b] = len(to) - 1

    for city in range(1, city_count + 1):
        for i in range(T - 1):
            add(nid(city, tlist[i]), nid(city, tlist[i + 1]), 10 ** 9, 0)

    for r in routes:
        arrive = r['dep'] + r['dur']
        if arrive > deadline:
            continue
        if r['dep'] not in tindex or arrive not in tindex:
            continue
        add(nid(r['u'], r['dep']), nid(r['v'], arrive), r['cap'], r['cost'])

    s = nid(s_city, 0)
    t = nid(t_city, deadline)

    INF = float('inf')
    flow = 0
    total = 0

    while flow < demand:
        dist = [INF] * N
        inq = [False] * N
        pre = [-1] * N
        dist[s] = 0
        q = deque([s])
        inq[s] = True
        while q:
            u = q.popleft()
            inq[u] = False
            e = head[u]
            while e != -1:
                if cap[e] > 0:
                    v = to[e]
                    if dist[u] + cost[e] < dist[v]:
                        dist[v] = dist[u] + cost[e]
                        pre[v] = e
                        if not inq[v]:
                            inq[v] = True
                            q.append(v)
                e = nxt[e]

        if dist[t] == INF:
            break

        push = demand - flow
        v = t
        while v != s:
            e = pre[v]
            push = min(push, cap[e])
            v = to[e ^ 1]

        v = t
        while v != s:
            e = pre[v]
            cap[e] -= push
            cap[e ^ 1] += push
            v = to[e ^ 1]

        flow += push
        total += push * dist[t]

    if flow >= demand:
        print(total)
    else:
        print('SHORT %d' % (demand - flow))

main()
`;

const SOLUTIONS = { sz16: PY16, sz17: PY17, sz18: PY18, sz19: PY19, sz20: PY20 };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pyverify-'));
const out = {};

for (const [id, code] of Object.entries(SOLUTIONS)) {
  const q = byId.get(id);
  if (!q) { out[id] = { error: '题目不存在' }; continue; }

  const file = path.join(tmp, id + '.py');
  fs.writeFileSync(file, code, 'utf8');

  const results = [];
  for (const t of q.tests) {
    const r = spawnSync('python', [file], {
      input: t.input,
      encoding: 'utf8',
      timeout: 10000,
    });

    /*
     * 比较前统一换行符。
     *
     * Windows 上 Python 的 print 输出 \r\n，而 expected 里存的是 \n ——
     * 不规范化的话每一题都会「失败」，但内容其实一模一样。
     * 判题器那边也做同样的规范化（见 normalize 的实现）。
     */
    const norm = s => String(s || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();

    const got = norm(r.stdout);
    const want = norm(t.expected);
    results.push({
      ok: got === want,
      /* 只在失败时保留内容，避免日志过长 */
      ...(got === want ? {} : { got, want, stderr: (r.stderr || '').slice(0, 200) }),
    });
  }

  out[id] = {
    total: results.length,
    passed: results.filter(r => r.ok).length,
    failures: results.filter(r => !r.ok),
  };
}

fs.rmSync(tmp, { recursive: true, force: true });

const allOk = Object.values(out).every(r => r.total && r.passed === r.total);
console.log(JSON.stringify(out, null, 1));
console.log(allOk ? '\n  全部通过' : '\n  [FAIL] 有测试点不通过');
if (!allOk) process.exitCode = 1;
