/**
 * 题库扩容 2027 · 专题六：字典树与字符串结构（30 题）
 *
 * 输入统一为空白分隔的 token；题目覆盖字典查询、前缀统计、删除/插入、
 * 二进制 Trie（XOR）、通配/后缀与带权前缀聚合。
 */
import { spec, words, lcg } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'trie',
  name: '字典树与字符串结构',
  icon: '🌲',
  level: '进阶',
  description: 'Trie 插入/查询/前缀计数、删除与权重聚合、01 Trie 异或最值、通配与后缀匹配。',
};

const S = arr => arr.join(' ') + '\n';
const wordList = (seed, n) => words(seed, n, 2, 5);

function group({ prefix, tests, input, output, hint, basic, full, kind, variants, code, complexity = 'O(total length)' }) {
  return variants.map((v, mode) => spec({
    code: `${prefix}-${v.key}`, title: v.title, difficulty: v.difficulty ?? 30, score: v.score ?? 10,
    kind, body: v.body, explanation: v.explanation, input: v.input || input, output: v.output || output,
    hint: v.hint || hint, basic: v.basic || basic, full: v.full || full, tests: tests(mode),
    ...code(mode), idea: v.idea || hint, complexity: v.complexity || complexity,
  }));
}

/* ① 字典基础查询 */
const dictSets = [
  { words: ['apple', 'app', 'apricot', 'banana', 'band', 'bandana', 'cat', 'catalog'], extra: ['app', 'band'] },
  { words: ['a', 'ab', 'abc', 'abcd', 'b', 'bc', 'bcd', 'hello'], extra: ['ab', 'abc'] },
  { words: ['tree', 'trie', 'trick', 'trip', 'try', 'true', 'trust'], extra: ['try', 'tree'] },
  { words: ['go', 'gone', 'good', 'goodbye', 'g', 'golf', 'home'], extra: ['good', 'go'] },
  { words: ['x', 'xy', 'xyz', 'y', 'yz', 'zzz', 'xyzzy'], extra: ['xy', 'zzz'] },
  { words: ['mango', 'map', 'maple', 'mat', 'match', 'maybe', 'melon'], extra: ['map', 'mat', 'melon'] },
];
const dictTests = mode => dictSets.map((set, i) => {
  let dict = set.words.slice();
  if (mode === 3) dict = dict.concat(set.extra); // 词频题加入重复词
  if (mode === 4) dict = dict.concat(set.extra);
  if (mode === 0) {
    const qs = [set.words[i % set.words.length], set.words[(i + 2) % set.words.length], set.words[i % set.words.length].slice(0, 2), 'zzzz'];
    return `${dict.length} ${S(dict)}${qs.length} ${S(qs)}`;
  }
  if (mode === 1) {
    const qs = [set.words[i % set.words.length].slice(0, 2), 'zz'];
    qs.push(i % 2 ? set.words[(i + 1) % set.words.length].slice(0, 3) : 'qq');
    if (i % 3 === 0) qs.push(set.words[(i + 2) % set.words.length]);
    return `${dict.length} ${S(dict)}${qs.length} ${S(qs)}`;
  }
  if (mode === 2) {
    const qs = [set.words[i % set.words.length].slice(0, 2), set.words[(i + 1) % set.words.length].slice(0, 3), 'q', set.words[(i + 2) % set.words.length]];
    return `${dict.length} ${S(dict)}${qs.length} ${S(qs)}`;
  }
  if (mode === 3) {
    const qs = [set.extra[0], set.extra[1] || set.extra[0], 'none', set.words[i % set.words.length]];
    return `${dict.length} ${S(dict)}${qs.length} ${S(qs)}`;
  }
  return `${dict.length} ${S(dict)}`;
});
const dictBasic = group({
  prefix: 'TRIE', kind: '字典树基础', basic: '1 ≤ n, q ≤ 10，单词长度 1–8', full: '1 ≤ n, q ≤ 2000，总字符数 ≤ 10000',
  input: '按题目描述：先给出整数 n 与 n 个单词（空白分隔），再给出查询参数。', output: '见题目描述。',
  hint: '每个节点保存 26 个子节点指针；插入时沿路径把经过节点的计数加一，查询时沿字符走，走不通即不存在。',
  variants: [
    { key: 'SEARCH', title: '单词查询', difficulty: 26, body: '先给 n 个单词建立字典，再给 q 个查询单词：每个查询若在字典中出现过输出 YES，否则 NO。', output: 'q 行，每行 YES 或 NO。', explanation: '字典包含 apple 时查询 apple 输出 YES；查询 zzzz 输出 NO。' },
    { key: 'PREFIX-EXISTS', title: '前缀是否存在', difficulty: 26, body: '先给 n 个单词，再给 q 个前缀：若至少有一个单词以该前缀开头输出 YES，否则 NO。', output: 'q 行，每行 YES 或 NO。', explanation: '字典 apple、app 中前缀 ap 存在输出 YES；前缀 q 输出 NO。' },
    { key: 'PREFIX-COUNT', title: '前缀单词计数', difficulty: 30, body: '先给 n 个单词，再给 q 个前缀：输出以该前缀开头的单词数量（重复单词按出现次数计）。', output: 'q 行，每行一个整数。', explanation: '若以 ap 开头的单词有 apple、app、apricot，查询 ap 输出 3。' },
    { key: 'WORD-FREQ', title: '单词出现次数', difficulty: 28, body: '先给 n 个单词（可能重复），再给 q 个查询单词：输出每个查询单词在字典中出现的次数。', output: 'q 行，每行一个非负整数。', explanation: 'apple 出现两次时查询 apple 输出 2；未出现的单词输出 0。' },
    { key: 'DISTINCT-COUNT', title: '不同单词个数', difficulty: 24, body: '给 n 个单词（可能重复），输出其中不同单词的个数。', output: '一个整数。', explanation: 'a ab a ab b 中不同单词为 a、ab、b，共 3 个。' },
  ],
  tests: dictTests,
  code: mode => ({
    py: `import sys\nMODE = ${mode}\ndata = sys.stdin.read().split(); it = iter(data)\nn = int(next(it)); ws = [next(it) for _ in range(n)]\nif MODE == 4:\n    print(len(set(ws)))\nelse:\n    q = int(next(it)); qs = [next(it) for _ in range(q)]\n    if MODE == 0:\n        s = set(ws); print('\\n'.join('YES' if x in s else 'NO' for x in qs))\n    elif MODE == 1:\n        print('\\n'.join('YES' if any(w.startswith(x) for w in ws) else 'NO' for x in qs))\n    elif MODE == 2:\n        print('\\n'.join(str(sum(1 for w in ws if w.startswith(x))) for x in qs))\n    else:\n        from collections import Counter\n        c = Counter(ws); print('\\n'.join(str(c[x]) for x in qs))\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#define MAXN 40005
static int nxt[MAXN][26], pass[MAXN], term[MAXN], nodes = 1;
void insert(char *s) { int p = 0; pass[p]++; for (; *s; s++) { int c = *s - 'a'; if (!nxt[p][c]) nxt[p][c] = nodes++; p = nxt[p][c]; pass[p]++; } term[p]++; }
int wordCount(char *s) { int p = 0; for (; *s; s++) { int c = *s - 'a'; if (!nxt[p][c]) return 0; p = nxt[p][c]; } return term[p]; }
int prefixCount(char *s) { int p = 0; for (; *s; s++) { int c = *s - 'a'; if (!nxt[p][c]) return 0; p = nxt[p][c]; } return pass[p]; }
int main(void) {
    int n, mode = ${mode}; char w[100005]; if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) { scanf("%s", w); insert(w); }
    if (mode == 4) { int dist = 0; for (int i = 1; i < nodes; i++) if (term[i] > 0) dist++; printf("%d\n", dist); return 0; }
    int q; scanf("%d", &q);
    for (int i = 0; i < q; i++) {
        scanf("%s", w);
        if (mode == 0) printf("%s\n", wordCount(w) > 0 ? "YES" : "NO");
        else if (mode == 1) printf("%s\n", prefixCount(w) > 0 ? "YES" : "NO");
        else if (mode == 2) printf("%d\n", prefixCount(w));
        else printf("%d\n", wordCount(w));
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Trie {
    struct Node { int next[26]; int pass = 0, term = 0; Node() { fill(begin(next), end(next), 0); } };
    vector<Node> t{Node()};
    void insert(const string &s) { int p = 0; t[p].pass++; for (char ch : s) { int c = ch - 'a'; if (!t[p].next[c]) { t[p].next[c] = t.size(); t.emplace_back(); } p = t[p].next[c]; t[p].pass++; } t[p].term++; }
    int word(const string &s) const { int p = 0; for (char ch : s) { int c = ch - 'a'; if (!t[p].next[c]) return 0; p = t[p].next[c]; } return t[p].term; }
    int prefix(const string &s) const { int p = 0; for (char ch : s) { int c = ch - 'a'; if (!t[p].next[c]) return 0; p = t[p].next[c]; } return t[p].pass; }
    int distinct() const { int cnt = 0; for (auto &nd : t) if (nd.term > 0) cnt++; return cnt; }
};
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0; Trie tr; string w;
    for (int i = 0; i < n; i++) { cin >> w; tr.insert(w); }
    if (mode == 4) { cout << tr.distinct() << '\n'; return 0; }
    int q; cin >> q;
    while (q--) { cin >> w; if (mode == 0) cout << (tr.word(w) > 0 ? "YES" : "NO") << '\n'; else if (mode == 1) cout << (tr.prefix(w) > 0 ? "YES" : "NO") << '\n'; else if (mode == 2) cout << tr.prefix(w) << '\n'; else cout << tr.word(w) << '\n'; }
    return 0;
}`,
  }),
});

/* ② 前缀统计与最短唯一前缀 */
const prefSets = [
  ['apple', 'app', 'apricot', 'banana', 'band', 'bandana', 'cat'],
  ['a', 'ab', 'abc', 'abcd', 'b', 'bc', 'bcd', 'hello'],
  ['tree', 'trie', 'trick', 'trip', 'try', 'true', 'trust'],
  ['go', 'gone', 'good', 'goodbye', 'g', 'golf', 'home'],
  ['mango', 'map', 'maple', 'mat', 'match', 'maybe', 'melon'],
  ['car', 'card', 'care', 'careful', 'cat', 'catalog', 'dog'],
];
const prefTests = mode => {
  if (mode === 0) return prefSets.map((ws, i) => { const sub = ws.slice(0, 6 + (i % 2)); return `${sub.length} ${S(sub)}`; });
  if (mode === 1) return prefSets.map((ws, i) => `${ws.length} ${S(ws)}`);
  if (mode === 2) return prefSets.map((ws, i) => `${ws.length}\n${ws.join('\n')}\n`);
  const qs = [['app', 'appl', 'ban', 'cat', 'dog'], ['abc', 'ab', 'bcd', 'h', 'zz'], ['trip', 'tri', 'true', 't', 'x'], ['good', 'go', 'golf', 'home', 'z'], ['map', 'mat', 'mango', 'med', 'x'], ['care', 'car', 'cat', 'dog', 'z']];
  if (mode === 3) return prefSets.map((ws, i) => `${ws.length} ${S(ws)}${qs[i].length} ${S(qs[i])}`);
  const q2 = [['apples', 'application', 'banana', 'catalog', 'zzz'], ['abcdef', 'ab', 'bcd', 'helloworld', 'x'], ['triplet', 'tricky', 'true', 'trusted', 'z'], ['goodnight', 'gone', 'golfing', 'home', 'z'], ['mapping', 'matches', 'maybe', 'mel', 'x'], ['carefully', 'card', 'catalog', 'dog', 'z']];
  return prefSets.map((ws, i) => `${ws.length} ${S(ws)}${q2[i].length} ${S(q2[i])}`);
};
const prefixStats = group({
  prefix: 'TRIE', kind: '字典树统计', basic: '1 ≤ n, q ≤ 10，单词长度 1–8', full: '1 ≤ n, q ≤ 2000，总字符数 ≤ 10000',
  input: '按题目描述：先给整数 n 与 n 个单词，再按需给整数 q 与 q 个查询串。', output: '见题目描述。',
  hint: '沿 Trie 路径统计经过次数 pass（用于前缀计数/去重唯一前缀）与终止标记 term（用于判断单词）。',
  variants: [
    { key: 'DISTINCT-PREFIXES', title: '不同前缀总数', difficulty: 30, body: '给 n 个单词，输出所有非空前缀中不同字符串的个数。', output: '一个整数。', explanation: '单词 a、ab 的非空前缀有 a、ab，共 2 个。', idea: 'Trie 中除根以外的节点数就是不同非空前缀总数。' },
    { key: 'LONGEST-COMMON-PREFIX', title: '最长公共前缀', difficulty: 28, body: '给 n 个单词，输出它们的最长公共前缀；若不存在非空公共前缀输出 -。', output: '一行字符串。', explanation: 'apple、app、apricot 的最长公共前缀为 ap；cat、dog 输出 -。' },
    { key: 'SHORTEST-UNIQUE', title: '最短唯一前缀', difficulty: 38, score: 15, body: '给 n 个互不相同的单词（每行一个），对每个单词输出能唯一标识它的最短前缀；若整个单词仍是其他单词前缀，则输出完整的单词本身。', input: '第一行 n，接下来 n 行每行一个单词。', output: 'n 行，每行一个前缀。', explanation: '单词 apple、app、banana 中，app 与 apple 需要走到 app 与 appl 才能区分，输出 app 与 appl；banana 输出 b。', idea: '每个节点统计经过次数 pass；从根沿单词下行，第一个 pass==1 的节点处停止，前缀即最短唯一前缀。' },
    { key: 'COUNT-PREFIX-QUERY', title: '查询串中包含的字典前缀', difficulty: 36, score: 15, body: '先给 n 个字典单词，再给 q 个查询串。对每个查询串，统计有多少个字典单词是它的前缀（按字典中不同单词计）。', output: 'q 行，每行一个整数。', explanation: '字典 apple、app 中，查询 apples 的路径经过 app 与 appl，其中终端节点只有 app，输出 1。', idea: '沿查询串在 Trie 中下行，累加路径上节点的 term 标记，走不通即停止。' },
    { key: 'SHORTEST-MATCH', title: '最短字典前缀', difficulty: 34, body: '先给 n 个字典单词，再给 q 个查询串。对每个查询串输出最短的、同时是字典单词的前缀；若不存在输出 -1。', output: 'q 行，每行一个单词或 -1。', explanation: '字典 app、apple 中查询 apples 时最短匹配前缀为 app；查询 banana 输出 -1。', idea: '沿查询串下行，遇到第一个 term>0 的节点就停止并输出已走过的前缀。' },
  ],
  tests: prefTests,
  code: mode => ({
    py: `import sys\nMODE = ${mode}\ndata = sys.stdin.read().split(); it = iter(data)\nn = int(next(it))\nif MODE == 2:\n    ws = [next(it) for _ in range(n)]\n    prefix_set = set()\n    for w in ws:\n        for i in range(1, len(w) + 1): prefix_set.add(w[:i])\n    for w in ws:\n        ans = w\n        for i in range(1, len(w) + 1):\n            p = w[:i]\n            if sum(1 for x in ws if x.startswith(p)) == 1: ans = p; break\n        print(ans)\nelse:\n    ws = [next(it) for _ in range(n)]\n    if MODE == 0:\n        st = set()\n        for w in ws:\n            for i in range(1, len(w) + 1): st.add(w[:i])\n        print(len(st))\n    elif MODE == 1:\n        pre = ws[0]\n        for w in ws[1:]:\n            k = 0\n            while k < len(pre) and k < len(w) and pre[k] == w[k]: k += 1\n            pre = pre[:k]\n        print(pre if pre else '-')\n    else:\n        q = int(next(it)); qs = [next(it) for _ in range(q)]\n        if MODE == 3:\n            for x in qs:\n                cnt = 0\n                for w in ws:\n                    if len(w) <= len(x) and x.startswith(w): cnt += 1\n                print(cnt)\n        else:\n            ws_sorted = sorted(ws, key=lambda w: len(w))\n            for x in qs:\n                ans = '-1'\n                for w in ws_sorted:\n                    if len(w) <= len(x) and x.startswith(w): ans = w; break\n                print(ans)\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#define MAXN 40005
static int nxt[MAXN][26], pass[MAXN], term[MAXN], nodes = 1;
void insert(char *s) { int p = 0; pass[p]++; for (; *s; s++) { int c = *s - 'a'; if (!nxt[p][c]) nxt[p][c] = nodes++; p = nxt[p][c]; pass[p]++; } term[p]++; }
int main(void) {
    int n, mode = ${mode}; char ws[1005][64]; char buf[100005]; if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) { scanf("%s", ws[i]); insert(ws[i]); }
    if (mode == 0) { int dist = 0; for (int i = 1; i < nodes; i++) dist++; printf("%d\n", dist); }
    else if (mode == 1) {
        char pre[64]; strcpy(pre, ws[0]);
        for (int i = 1; i < n; i++) { int k = 0; while (pre[k] && ws[i][k] == pre[k]) k++; pre[k] = 0; }
        printf("%s\n", pre[0] ? pre : "-");
    } else if (mode == 2) {
        for (int i = 0; i < n; i++) {
            int p = 0; char ans[64]; int alen = 0;
            for (int j = 0; ws[i][j]; j++) { int c = ws[i][j] - 'a'; p = nxt[p][c]; ans[alen++] = ws[i][j]; if (pass[p] == 1) break; }
            ans[alen] = 0; printf("%s\n", ans);
        }
    } else {
        int q; scanf("%d", &q);
        for (int i = 0; i < q; i++) {
            scanf("%s", buf); int p = 0; long long cnt = 0; int firstLen = -1;
            for (int j = 0; buf[j]; j++) {
                int c = buf[j] - 'a'; if (!nxt[p][c]) break; p = nxt[p][c];
                if (term[p] > 0) { cnt += term[p]; if (firstLen < 0) firstLen = j + 1; }
            }
            if (mode == 3) printf("%lld\n", cnt);
            else if (firstLen < 0) printf("-1\n");
            else { buf[firstLen] = 0; printf("%s\n", buf); }
        }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Trie {
    struct Node { int next[26]; int pass = 0, term = 0; Node() { fill(begin(next), end(next), 0); } };
    vector<Node> t{Node()};
    void insert(const string &s) { int p = 0; t[p].pass++; for (char ch : s) { int c = ch - 'a'; if (!t[p].next[c]) { t[p].next[c] = t.size(); t.emplace_back(); } p = t[p].next[c]; t[p].pass++; } t[p].term++; }
    int distinctPrefixes() const { return (int)t.size() - 1; }
};
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0; vector<string> ws(n); Trie tr;
    for (auto &w : ws) { cin >> w; tr.insert(w); }
    if (mode == 0) cout << tr.distinctPrefixes() << '\n';
    else if (mode == 1) { string pre = ws[0]; for (int i = 1; i < n; i++) { int k = 0; while (k < (int)pre.size() && k < (int)ws[i].size() && pre[k] == ws[i][k]) k++; pre = pre.substr(0, k); } cout << (pre.empty() ? "-" : pre) << '\n'; }
    else if (mode == 2) {
        for (auto &w : ws) { int p = 0; string ans; for (char ch : w) { ans += ch; p = tr.t[p].next[ch - 'a']; if (tr.t[p].pass == 1) break; } cout << ans << '\n'; }
    } else {
        int q; cin >> q;
        while (q--) {
            string x; cin >> x; int p = 0; long long cnt = 0; string first;
            for (int j = 0; j < (int)x.size(); j++) { int c = x[j] - 'a'; if (!tr.t[p].next[c]) break; p = tr.t[p].next[c]; cnt += tr.t[p].term; if (first.empty() && tr.t[p].term > 0) first = x.substr(0, j + 1); }
            if (mode == 3) cout << cnt << '\n'; else cout << (first.empty() ? "-1" : first) << '\n';
        }
    }
    return 0;
}`,
  }),
});

/* ③ 删除与插入后的查询 */
const modifyCases = mode => {
  const base = [
    '5 apple app banana band cat 2 app banana 4 app ban cat dog'.split(' '),
    '4 a ab abc b 2 a ab 4 a ab abc bc'.split(' '),
    '5 tree trie trip try true 2 trip true 4 tr tri true x'.split(' '),
    '4 go gone good golf 1 good 4 go gone golf x'.split(' '),
    '5 map mat match maybe mango 2 match map 4 ma map mat x'.split(' '),
    '6 car card care cat catalog dog 2 car dog 4 ca car cat z'.split(' '),
  ];
  return base.map(caseStr => {
    // 不需要依赖原字符串，直接构造
    return null;
  });
};
const modSets = [
  { init: ['apple', 'app', 'banana', 'band', 'cat'], ops: ['app', 'banana'], queries: ['app', 'ban', 'cat', 'dog'], ins: ['pear', 'app'], qpre: ['ap', 'pe', 'c', 'z'], extra: ['app', 'app'] },
  { init: ['a', 'ab', 'abc', 'b'], ops: ['a', 'ab'], queries: ['a', 'ab', 'abc', 'bc'], ins: ['ab', 'c'], qpre: ['a', 'ab', 'bc', 'c'], extra: ['abc', 'abc'] },
  { init: ['tree', 'trie', 'trip', 'try', 'true'], ops: ['trip', 'true'], queries: ['tr', 'trie', 'true', 'x'], ins: ['tr', 'trip'], qpre: ['tr', 'tri', 'true', 'x'], extra: ['trie', 'trie'] },
  { init: ['go', 'gone', 'good', 'golf'], ops: ['good'], queries: ['go', 'gone', 'good', 'x'], ins: ['good', 'go'], qpre: ['go', 'gon', 'good', 'z'], extra: ['go', 'go'] },
  { init: ['map', 'mat', 'match', 'maybe', 'mango'], ops: ['match', 'map'], queries: ['ma', 'map', 'match', 'x'], ins: ['mango', 'mat'], qpre: ['ma', 'map', 'mat', 'z'], extra: ['mat', 'mat'] },
  { init: ['car', 'card', 'care', 'cat', 'catalog', 'dog'], ops: ['car', 'dog'], queries: ['ca', 'car', 'cat', 'x'], ins: ['care', 'car'], qpre: ['ca', 'car', 'cat', 'z'], extra: ['cat', 'cat'] },
];
const modifyTests = mode => modSets.map((set, i) => {
  if (mode === 0) return `${set.init.length} ${S(set.init)}${set.ops.length} ${S(set.ops)}${set.queries.length} ${S(set.queries)}`;
  if (mode === 1) return `${set.init.length} ${S(set.init)}${set.ops.length} ${S(set.ops)}${set.qpre.length} ${S(set.qpre)}`;
  if (mode === 2) return `${set.init.length} ${S(set.init)}${set.ins.length} ${S(set.ins)}${set.queries.length} ${S(set.queries)}`;
  if (mode === 3) return `${set.init.length} ${S(set.init)}${set.ins.length} ${S(set.ins)}${set.qpre.length} ${S(set.qpre)}`;
  return `${set.init.length} ${S(set.init)}${set.ops.length} ${S(set.ops)}`;
});
const modify = group({
  prefix: 'TRIE', kind: '字典树动态维护', basic: '1 ≤ n, m, q ≤ 10，单词长度 1–8', full: '1 ≤ n, m, q ≤ 2000，总字符数 ≤ 10000',
  input: '先给 n 与 n 个初始单词，再给 m 与 m 个操作单词，最后给 q 与 q 个查询串（最后一题只有操作，没有查询）。', output: '见题目描述。',
  hint: '删除单词时沿路径把 pass 减一、终止节点 term 减一（仅当单词存在时）；插入则相反。',
  variants: [
    { key: 'DELETE-SEARCH', title: '删除后查询单词', difficulty: 30, body: '先给 n 个初始单词，再给 m 个要删除的单词（不存在则忽略），最后给 q 个查询单词：输出每个查询单词是否仍存在（YES/NO）。', output: 'q 行 YES/NO。', explanation: '初始含 app、banana，删除 app、banana 后查询 app 输出 NO，查询 cat 仍为 YES。' },
    { key: 'DELETE-PREFIX-COUNT', title: '删除后前缀计数', difficulty: 34, body: '先给 n 个初始单词，再给 m 个要删除的单词（不存在则忽略），最后给 q 个前缀：输出删除后以每个前缀开头的单词数量。', output: 'q 行整数。', explanation: '删除部分单词后，前缀 ap 的计数等于剩余以 ap 开头的单词数。' },
    { key: 'INSERT-SEARCH', title: '插入后查询单词', difficulty: 28, body: '先给 n 个初始单词，再给 m 个要插入的单词，最后给 q 个查询单词：输出每个查询单词是否存在于最终字典中（YES/NO）。', output: 'q 行 YES/NO。', explanation: '插入 pear 后查询 pear 输出 YES；未插入过的 dog 输出 NO。' },
    { key: 'INSERT-PREFIX-COUNT', title: '插入后前缀计数', difficulty: 32, body: '先给 n 个初始单词，再给 m 个要插入的单词，最后给 q 个前缀：输出插入后以每个前缀开头的单词数量。', output: 'q 行整数。', explanation: '插入新词后统计以给定前缀开头的单词数。' },
    { key: 'DELETE-COUNT', title: '删除后剩余单词种数', difficulty: 28, body: '先给 n 个初始单词，再给 m 个要删除的单词（不存在则忽略），输出删除后字典中不同单词的个数。', output: '一个整数。', explanation: '只统计最终仍存在的不同单词数量。' },
  ],
  tests: modifyTests,
  code: mode => ({
    py: `import sys\nfrom collections import Counter\nMODE = ${mode}\ndata = sys.stdin.read().split(); it = iter(data)\nn = int(next(it)); c = Counter(next(it) for _ in range(n))\nm = int(next(it)); ops = [next(it) for _ in range(m)]\nif MODE in (0, 1) or MODE == 4:\n    for x in ops:\n        if c[x] > 0: c[x] -= 1\nelse:\n    for x in ops: c[x] += 1\nif MODE == 4:\n    print(sum(1 for v in c.values() if v > 0))\nelse:\n    q = int(next(it)); qs = [next(it) for _ in range(q)]\n    if MODE == 0 or MODE == 2:\n        print('\\n'.join('YES' if c[x] > 0 else 'NO' for x in qs))\n    else:\n        print('\\n'.join(str(sum(v for w, v in c.items() if v > 0 and w.startswith(x))) for x in qs))\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#define MAXN 40005
static int nxt[MAXN][26], pass[MAXN], term[MAXN], nodes = 1;
void insert(char *s) { int p = 0; pass[p]++; for (; *s; s++) { int c = *s - 'a'; if (!nxt[p][c]) nxt[p][c] = nodes++; p = nxt[p][c]; pass[p]++; } term[p]++; }
int exists(char *s) { int p = 0; for (; *s; s++) { int c = *s - 'a'; if (!nxt[p][c]) return 0; p = nxt[p][c]; } return term[p] > 0; }
void removeWord(char *s) { if (!exists(s)) return; int p = 0; pass[p]--; for (; *s; s++) { int c = *s - 'a'; p = nxt[p][c]; pass[p]--; } term[p]--; }
int prefixCount(char *s) { int p = 0; for (; *s; s++) { int c = *s - 'a'; if (!nxt[p][c]) return 0; p = nxt[p][c]; } return pass[p]; }
int main(void) {
    int n, mode = ${mode}; char w[100005]; if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) { scanf("%s", w); insert(w); }
    int m; scanf("%d", &m);
    for (int i = 0; i < m; i++) { scanf("%s", w); if (mode <= 1 || mode == 4) removeWord(w); else insert(w); }
    if (mode == 4) { int cnt = 0; for (int i = 1; i < nodes; i++) if (term[i] > 0) cnt++; printf("%d\n", cnt); return 0; }
    int q; scanf("%d", &q);
    for (int i = 0; i < q; i++) {
        scanf("%s", w);
        if (mode == 0 || mode == 2) printf("%s\n", exists(w) ? "YES" : "NO");
        else printf("%d\n", prefixCount(w));
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
struct Trie {
    struct Node { int next[26]; int pass = 0, term = 0; Node() { fill(begin(next), end(next), 0); } };
    vector<Node> t{Node()};
    void insert(const string &s) { int p = 0; t[p].pass++; for (char ch : s) { int c = ch - 'a'; if (!t[p].next[c]) { t[p].next[c] = t.size(); t.emplace_back(); } p = t[p].next[c]; t[p].pass++; } t[p].term++; }
    bool exists(const string &s) const { int p = 0; for (char ch : s) { int c = ch - 'a'; if (!t[p].next[c]) return false; p = t[p].next[c]; } return t[p].term > 0; }
    void removeWord(const string &s) { if (!exists(s)) return; int p = 0; t[p].pass--; for (char ch : s) { p = t[p].next[ch - 'a']; t[p].pass--; } t[p].term--; }
    int prefix(const string &s) const { int p = 0; for (char ch : s) { int c = ch - 'a'; if (!t[p].next[c]) return 0; p = t[p].next[c]; } return t[p].pass; }
    int distinct() const { int c = 0; for (auto &nd : t) if (nd.term > 0) c++; return c; }
};
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0; Trie tr; string w;
    for (int i = 0; i < n; i++) { cin >> w; tr.insert(w); }
    int m; cin >> m;
    for (int i = 0; i < m; i++) { cin >> w; if (mode <= 1 || mode == 4) tr.removeWord(w); else tr.insert(w); }
    if (mode == 4) { cout << tr.distinct() << '\n'; return 0; }
    int q; cin >> q;
    while (q--) { cin >> w; if (mode == 0 || mode == 2) cout << (tr.exists(w) ? "YES" : "NO") << '\n'; else cout << tr.prefix(w) << '\n'; }
    return 0;
}`,
  }),
});

/* ④ 01 Trie 异或 */
const xorTests = mode => {
  const r = lcg(800 + mode * 5);
  const mkCase = (n, q, queries) => {
    const nums = Array.from({ length: n }, () => Math.floor(r() * 1024));
    if (mode === 3 || mode === 4) return `${n} ${S(nums)}`;
    const qs = [];
    for (let i = 0; i < q; i += 1) {
      if (mode === 2) qs.push(`${Math.floor(r() * 1024)} ${Math.floor(r() * 1024)}`);
      else qs.push(String(Math.floor(r() * 1024)));
    }
    return `${n} ${S(nums)}${q} ${S(qs)}`;
  };
  return mode === 3 || mode === 4
    ? [mkCase(4, 0), mkCase(2, 0), mkCase(5, 0), mkCase(6, 0), mkCase(80, 0), mkCase(100, 0)]
    : [mkCase(4, 3), mkCase(1, 2), mkCase(5, 2), mkCase(6, 4), mkCase(80, 30), mkCase(100, 40)];
};
const xor = group({
  prefix: 'TRIE', kind: '01 Trie 异或', basic: '1 ≤ n, q ≤ 10，0 ≤ 数值 < 1024', full: '1 ≤ n, q ≤ 1000，0 ≤ 数值 < 2^30',
  input: '先给 n 与 n 个非负整数；部分题目再给 q 与 q 个查询数（或 x k 数对）。', output: '见题目描述。',
  hint: '把整数按二进制位从高到低插入 01 Trie，查询时贪心选择相反位以获得最大异或、相同位以获得最小异或。',
  variants: [
    { key: 'MAX-XOR', title: '最大异或查询', difficulty: 38, score: 15, body: '给 n 个非负整数与 q 个查询 x，对每个 x 输出 max(a[i] XOR x)。', output: 'q 行，每行一个整数。', explanation: '数组含 3（011）时，查询 x=4（100）得 3 XOR 4 = 7，是所有元素中的最大值。' },
    { key: 'MIN-XOR', title: '最小异或查询', difficulty: 38, score: 15, body: '给 n 个非负整数与 q 个查询 x，对每个 x 输出 min(a[i] XOR x)。', output: 'q 行，每行一个整数。', explanation: '数组 1、2 中查询 x=3，1 XOR 3 = 2、2 XOR 3 = 1，输出最小值 1。' },
    { key: 'COUNT-LESS-XOR', title: '异或小于 k 的计数', difficulty: 44, score: 15, body: '给 n 个非负整数与 q 组查询 (x, k)，对每组输出满足 (a[i] XOR x) < k 的 a[i] 个数。', output: 'q 行，每行一个整数。', explanation: '数组 1、2 中 x=3、k=2：1 XOR 3=2 不小于 2，2 XOR 3=1 小于 2，输出 1。' },
    { key: 'MAX-XOR-PAIR', title: '最大异或数对', difficulty: 36, body: '给 n 个非负整数，任选两个不同元素，输出它们的最大异或值。', output: '一个整数。', explanation: '数组 3、4、5 中最大异或为 3 XOR 4 = 7。' },
    { key: 'MIN-XOR-PAIR', title: '最小异或数对', difficulty: 38, score: 15, body: '给 n 个非负整数（n ≥ 2），任选两个不同元素，输出它们的最小异或值。', output: '一个整数。', explanation: '数组 4、5、9 中最小异或为 4 XOR 5 = 1。' },
  ],
  tests: xorTests,
  code: mode => ({
    py: `MODE = ${mode}\nimport sys\ndata = list(map(int, sys.stdin.read().split())); idx = 0\nn = data[idx]; idx += 1; a = data[idx:idx + n]; idx += n\nif MODE == 3: print(max(a[i] ^ a[j] for i in range(n) for j in range(i + 1, n)))\nelif MODE == 4: print(min(a[i] ^ a[j] for i in range(n) for j in range(i + 1, n)))\nelse:\n    q = data[idx]; idx += 1\n    if MODE == 2:\n        for _ in range(q):\n            x, k = data[idx], data[idx + 1]; idx += 2\n            print(sum(1 for v in a if (v ^ x) < k))\n    elif MODE == 0:\n        for _ in range(q): x = data[idx]; idx += 1; print(max(v ^ x for v in a))\n    else:\n        for _ in range(q): x = data[idx]; idx += 1; print(min(v ^ x for v in a))\n`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int n, mode = ${mode}; long long a[1005]; if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
    if (mode == 3) { long long best = -1; for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) { long long v = a[i] ^ a[j]; if (v > best) best = v; } printf("%lld\n", best); }
    else if (mode == 4) { long long best = -1; for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) { long long v = a[i] ^ a[j]; if (best < 0 || v < best) best = v; } printf("%lld\n", best); }
    else {
        int q; scanf("%d", &q);
        for (int t = 0; t < q; t++) {
            if (mode == 2) {
                long long x, k; scanf("%lld %lld", &x, &k); int cnt = 0; for (int i = 0; i < n; i++) if ((a[i] ^ x) < k) cnt++; printf("%d\n", cnt);
            } else {
                long long x; scanf("%lld", &x); long long best = a[0] ^ x;
                for (int i = 1; i < n; i++) { long long v = a[i] ^ x; if (mode == 0 ? v > best : v < best) best = v; }
                printf("%lld\n", best);
            }
        }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0; vector<long long> a(n); for (auto &v : a) cin >> v;
    if (mode == 3) { long long best = 0; for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) best = max(best, a[i] ^ a[j]); cout << best << '\n'; }
    else if (mode == 4) { long long best = LLONG_MAX; for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) best = min(best, a[i] ^ a[j]); cout << best << '\n'; }
    else {
        int q; cin >> q;
        while (q--) {
            if (mode == 2) { long long x, k; cin >> x >> k; int cnt = 0; for (auto v : a) if ((v ^ x) < k) cnt++; cout << cnt << '\n'; }
            else { long long x; cin >> x; long long best = a[0] ^ x; for (size_t i = 1; i < a.size(); i++) best = mode == 0 ? max(best, a[i] ^ x) : min(best, a[i] ^ x); cout << best << '\n'; }
        }
    }
    return 0;
}`,
  }),
});

/* ⑤ 通配与后缀 */
const wildSets = [
  { words: ['cat', 'car', 'cart', 'dog', 'dot', 'card'], q0: ['c.t', 'c..', 'd.g', 'x..'], q1: ['c.t', '...', 'ca.', 'x..'], q2: ['at', 'art', 'og', 'z'], q3: ['at', 'og', 'xyz'], q4: ['cat', 't', 'og', 'xyz'] },
  { words: ['bat', 'bad', 'bed', 'bet', 'big', 'bag'], q0: ['b.t', 'b..', 'x..'], q1: ['b.t', 'b.d', '...', 'x.x'], q2: ['at', 'ed', 'ig', 'z'], q3: ['at', 'ig', 'zz'], q4: ['cat', 'bad', 'at', 'zzz'] },
  { words: ['tree', 'trie', 'true', 'trip', 'try', 'tee'], q0: ['tr.e', 't...', 'try', 'x..x'], q1: ['tr.e', 't...', 'tr..', 'x...'], q2: ['ee', 'ip', 'ue', 'z'], q3: ['ee', 'ip', 'z'], q4: ['street', 'true', 'trip', 'zzz'] },
  { words: ['go', 'gone', 'good', 'golf', 'gold'], q0: ['g..d', 'go.e', 'g..f', 'x..'], q1: ['g..d', 'g...', 'go..', 'x..'], q2: ['od', 'lf', 'ne', 'z'], q3: ['od', 'ne', 'zz'], q4: ['good', 'gone', 'golf', 'bad'] },
  { words: ['mango', 'map', 'maple', 'mat', 'match', 'man'], q0: ['ma..', 'map.e', 'm.tch', 'x..'], q1: ['ma..', 'm...', 'map.e', 'x...'], q2: ['at', 'ple', 'ngo', 'z'], q3: ['ple', 'ngo', 'zz'], q4: ['maple', 'match', 'mango', 'zoo'] },
  { words: ['car', 'card', 'care', 'cat', 'catalog', 'cap'], q0: ['ca.', 'car.', 'c..', 'x..'], q1: ['ca.', 'car.', 'c...', 'x..'], q2: ['ar', 'rd', 'at', 'z'], q3: ['ar', 'at', 'zz'], q4: ['scar', 'card', 'catalog', 'zzz'] },
];
const wildTests = mode => wildSets.map((set, i) => {
  const words = set.words;
  if (mode === 0) return `${words.length} ${S(words)}${set.q0.length} ${S(set.q0)}`;
  if (mode === 1) return `${words.length} ${S(words)}${set.q1.length} ${S(set.q1)}`;
  if (mode === 2) return `${words.length} ${S(words)}${set.q2.length} ${S(set.q2)}`;
  if (mode === 3) { const qs = [set.q3[0], i % 2 ? set.q3[2] : 'zz']; if (i % 3 === 0) qs.push(set.q3[1]); return `${words.length} ${S(words)}${qs.length} ${S(qs)}`; }
  return `${words.length} ${S(words)}${set.q4.length} ${S(set.q4)}`;
});
const wild = group({
  prefix: 'TRIE', kind: '通配与后缀', basic: '1 ≤ n, q ≤ 10，单词长度 1–8', full: '1 ≤ n, q ≤ 2000，总字符数 ≤ 10000',
  input: '先给 n 与 n 个单词，再给 q 与 q 个模式串/查询串。', output: '见题目描述。',
  hint: '通配符 . 在 Trie 上需要同时对多个子节点回溯；后缀查询可以把单词反转后建 Trie，或逐词比较后缀。',
  variants: [
    { key: 'WILDCARD-EXISTS', title: '通配匹配是否存在', difficulty: 38, score: 15, body: '通配模式中字符 . 可以匹配任意一个小写字母。给 n 个单词与 q 个模式串，对每个模式串判断是否存在等长单词与之匹配（YES/NO）。', output: 'q 行 YES/NO。', explanation: '单词 cat、car 存在时，模式 c.t 匹配 cat，输出 YES；x.. 无匹配输出 NO。' },
    { key: 'WILDCARD-COUNT', title: '通配匹配计数', difficulty: 40, score: 15, body: '通配模式中 . 匹配任意一个小写字母。给 n 个单词与 q 个模式串，输出每个模式串能匹配的单词数量。', output: 'q 行整数。', explanation: '单词 cat、car 中模式 c.t 只能匹配 cat，输出 1。' },
    { key: 'SUFFIX-COUNT', title: '后缀计数', difficulty: 32, body: '给 n 个单词与 q 个后缀串，输出以每个后缀结尾的单词数量。', output: 'q 行整数。', explanation: '单词 cat、car 中后缀 at 只匹配 cat，输出 1。' },
    { key: 'SUFFIX-EXISTS', title: '后缀是否存在', difficulty: 30, body: '给 n 个单词与 q 个后缀串，判断是否有单词以该后缀结尾（YES/NO）。', output: 'q 行 YES/NO。', explanation: '后缀 at 存在于 cat 中输出 YES；后缀 zz 输出 NO。' },
    { key: 'LONGEST-SUFFIX', title: '最长匹配后缀词', difficulty: 38, score: 15, body: '给 n 个单词与 q 个查询串，对每个查询串输出最长的、是查询串后缀的字典单词；若没有输出 -1（保证答案唯一）。', output: 'q 行，每行一个单词或 -1。', explanation: '字典含 car、card 时查询 scar 匹配 car，输出 car；查询 card 输出 card。' },
  ],
  tests: wildTests,
  code: mode => ({
    py: `import sys\nMODE = ${mode}\ndata = sys.stdin.read().split(); it = iter(data)\nn = int(next(it)); ws = [next(it) for _ in range(n)]; q = int(next(it)); qs = [next(it) for _ in range(q)]\ndef match(pat, w):\n    if len(pat) != len(w): return False\n    for a, b in zip(pat, w):\n        if a != '.' and a != b: return False\n    return True\nif MODE == 0: print('\\n'.join('YES' if any(match(p, w) for w in ws) else 'NO' for p in qs))\nelif MODE == 1: print('\\n'.join(str(sum(1 for w in ws if match(p, w))) for p in qs))\nelif MODE == 2: print('\\n'.join(str(sum(1 for w in ws if w.endswith(s))) for s in qs))\nelif MODE == 3: print('\\n'.join('YES' if any(w.endswith(s) for w in ws) else 'NO' for s in qs))\nelse:\n    for s in qs:\n        c = [w for w in ws if s.endswith(w)]\n        print(max(c, key=len) if c else -1)\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
int matchWild(const char *p, const char *w) {
    if (strlen(p) != strlen(w)) return 0;
    for (int i = 0; p[i]; i++) if (p[i] != '.' && p[i] != w[i]) return 0;
    return 1;
}
int endsWith(const char *w, const char *s) { int lw = strlen(w), ls = strlen(s); if (ls > lw) return 0; return strcmp(w + lw - ls, s) == 0; }
int main(void) {
    int n, mode = ${mode}; char ws[1005][64], q[64]; if (scanf("%d", &n) != 1) return 0;
    for (int i = 0; i < n; i++) scanf("%s", ws[i]);
    int qn; scanf("%d", &qn);
    for (int t = 0; t < qn; t++) {
        scanf("%s", q);
        if (mode == 0) { int ok = 0; for (int i = 0; i < n; i++) if (matchWild(q, ws[i])) { ok = 1; break; } printf("%s\n", ok ? "YES" : "NO"); }
        else if (mode == 1) { int cnt = 0; for (int i = 0; i < n; i++) if (matchWild(q, ws[i])) cnt++; printf("%d\n", cnt); }
        else if (mode == 2) { int cnt = 0; for (int i = 0; i < n; i++) if (endsWith(ws[i], q)) cnt++; printf("%d\n", cnt); }
        else if (mode == 3) { int ok = 0; for (int i = 0; i < n; i++) if (endsWith(ws[i], q)) { ok = 1; break; } printf("%s\n", ok ? "YES" : "NO"); }
        else { int best = -1; for (int i = 0; i < n; i++) if (endsWith(q, ws[i]) && (best < 0 || strlen(ws[i]) > strlen(ws[best]))) best = i; if (best < 0) printf("-1\n"); else printf("%s\n", ws[best]); }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
bool matchWild(const string &p, const string &w) { if (p.size() != w.size()) return false; for (size_t i = 0; i < p.size(); i++) if (p[i] != '.' && p[i] != w[i]) return false; return true; }
bool endsWith(const string &w, const string &s) { return w.size() >= s.size() && w.compare(w.size() - s.size(), s.size(), s) == 0; }
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0; vector<string> ws(n); for (auto &w : ws) cin >> w;
    int q; cin >> q;
    while (q--) {
        string x; cin >> x;
        if (mode == 0) { bool ok = false; for (auto &w : ws) if (matchWild(x, w)) ok = true; cout << (ok ? "YES" : "NO") << '\n'; }
        else if (mode == 1) { int c = 0; for (auto &w : ws) if (matchWild(x, w)) c++; cout << c << '\n'; }
        else if (mode == 2) { int c = 0; for (auto &w : ws) if (endsWith(w, x)) c++; cout << c << '\n'; }
        else if (mode == 3) { bool ok = false; for (auto &w : ws) if (endsWith(w, x)) ok = true; cout << (ok ? "YES" : "NO") << '\n'; }
        else { string best; for (auto &w : ws) if (endsWith(x, w) && w.size() > best.size()) best = w; cout << (best.empty() ? "-1" : best) << '\n'; }
    }
    return 0;
}`,
  }),
});

/* ⑥ 权重/排序/前缀对 */
const weightSets = [
  ['apple', 'app', 'banana', 'band', 'cat', 'catalog'],
  ['a', 'ab', 'abc', 'abcd', 'b', 'bc'],
  ['tree', 'trie', 'trick', 'trip', 'try', 'true'],
  ['go', 'gone', 'good', 'goodbye', 'golf', 'home'],
  ['mango', 'map', 'maple', 'mat', 'match', 'melon'],
  ['car', 'card', 'care', 'cat', 'catalog', 'dog'],
];
const weightTests = mode => weightSets.map((ws, i) => {
  if (mode === 0) {
    const arr = ws.flatMap((w, j) => [w, String((j + 1) * (i + 2))]);
    const pre = ['a', 'ap', 'ban', 'c', 'ma', 'tr'];
    return `${ws.length} ${S(arr)}3 ${S([pre[i], pre[(i + 2) % pre.length], pre[(i + 4) % pre.length]])}`;
  }
  if (mode === 1) return `${ws.length} ${S(ws.slice().reverse())}`;
  if (mode === 2) {
    const qs = [ws[i].slice(0, 2), ws[(i + 1) % ws.length].slice(0, 1), 'zz', ws[(i + 2) % ws.length]];
    return `${ws.length} ${S(ws)}${qs.length} ${S(qs)}`;
  }
  if (mode === 3) return `${ws.length} ${S(ws)}`;
  const qs = [ws[i], ws[i].slice(0, 2), 'x', 'ca'];
  return `${ws.length} ${S(ws)}${qs.length} ${S(qs)}`;
});
const weighted = group({
  prefix: 'TRIE', kind: '带权字典树', basic: '1 ≤ n, q ≤ 10，单词长度 1–8', full: '1 ≤ n, q ≤ 2000，总字符数 ≤ 10000',
  input: '按题目描述：先给 n，再给 n 个单词（或 单词 权重 交替的序列），最后按需给 q 个查询串。', output: '见题目描述。',
  hint: '带权前缀和在 Trie 每个节点累加权重；排序输出可按字典序遍历 Trie 或直接对单词排序。',
  variants: [
    { key: 'WEIGHT-PREFIX-SUM', title: '前缀权重和', difficulty: 38, score: 15, body: '给 n 组（单词，权重），权重为整数。再给 q 个前缀，输出以每个前缀开头的单词的权重之和。', output: 'q 行，每行一个整数。', explanation: 'apple 权重 2、app 权重 3 时，查询前缀 ap 输出 5。' },
    { key: 'SORT-WORDS', title: '字典序排序', difficulty: 22, body: '给 n 个单词，按字典序升序输出，每行一个。', output: 'n 行单词。', explanation: '按字母序从小到大输出全部单词。' },
    { key: 'FIRST-WORD-PREFIX', title: '前缀下最小单词', difficulty: 34, body: '给 n 个单词与 q 个前缀，输出以该前缀开头且字典序最小的单词；若不存在输出 -1。', output: 'q 行，每行一个单词或 -1。', explanation: '单词 apple、app、apricot 中前缀 ap 对应的最小单词是 app。' },
    { key: 'COUNT-PREFIX-PAIRS', title: '前缀词对计数', difficulty: 40, score: 15, body: '给 n 个互不相同的单词，统计无序下标对 (i, j)（i < j）中，满足其中一个单词是另一个单词前缀的对数。', output: '一个整数。', explanation: '单词 a、ab、abc 中 (a,ab)、(a,abc)、(ab,abc) 三对满足前缀关系，输出 3。' },
    { key: 'COUNT-STRICT-PREFIX', title: '严格前缀单词数', difficulty: 30, body: '给 n 个单词与 q 个前缀，输出以该前缀开头且长度严格大于前缀长度的单词数量（不计恰好等于前缀的单词）。', output: 'q 行整数。', explanation: '单词 app、apple 中前缀 app 的严格前缀单词只有 apple，输出 1。' },
  ],
  tests: weightTests,
  code: mode => ({
    py: `import sys\nMODE = ${mode}\ndata = sys.stdin.read().split(); it = iter(data)\nn = int(next(it))\nif MODE == 0:\n    pairs = [(next(it), int(next(it))) for _ in range(n)]\n    q = int(next(it))\n    for _ in range(q):\n        p = next(it); print(sum(w for s, w in pairs if s.startswith(p)))\nelif MODE == 1:\n    ws = [next(it) for _ in range(n)]; print('\\n'.join(sorted(ws)))\nelif MODE == 3:\n    ws = [next(it) for _ in range(n)]; cnt = 0\n    for i in range(n):\n        for j in range(i + 1, n):\n            if ws[i].startswith(ws[j]) or ws[j].startswith(ws[i]): cnt += 1\n    print(cnt)\nelse:\n    ws = [next(it) for _ in range(n)]; q = int(next(it))\n    for _ in range(q):\n        p = next(it)\n        if MODE == 2:\n            c = [w for w in ws if w.startswith(p)]; print(min(c) if c else -1)\n        else:\n            print(sum(1 for w in ws if w.startswith(p) and len(w) > len(p)))\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>
struct W { char s[64]; long long w; };
int cmpW(const void *a, const void *b) { return strcmp(((const struct W *)a)->s, ((const struct W *)b)->s); }
int main(void) {
    int n, mode = ${mode}; struct W ws[1005]; char q[64]; if (scanf("%d", &n) != 1) return 0;
    if (mode == 0) {
        for (int i = 0; i < n; i++) scanf("%s %lld", ws[i].s, &ws[i].w);
        int qn; scanf("%d", &qn);
        for (int t = 0; t < qn; t++) { scanf("%s", q); long long sum = 0; int lq = strlen(q); for (int i = 0; i < n; i++) if (strncmp(ws[i].s, q, lq) == 0) sum += ws[i].w; printf("%lld\n", sum); }
    } else if (mode == 1) {
        for (int i = 0; i < n; i++) scanf("%s", ws[i].s);
        qsort(ws, n, sizeof(struct W), cmpW); for (int i = 0; i < n; i++) printf("%s\n", ws[i].s);
    } else if (mode == 3) {
        for (int i = 0; i < n; i++) scanf("%s", ws[i].s);
        long long cnt = 0; for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) { int li = strlen(ws[i].s), lj = strlen(ws[j].s); if (strncmp(ws[i].s, ws[j].s, lj) == 0 || strncmp(ws[j].s, ws[i].s, li) == 0) cnt++; }
        printf("%lld\n", cnt);
    } else {
        for (int i = 0; i < n; i++) scanf("%s", ws[i].s);
        int qn; scanf("%d", &qn);
        for (int t = 0; t < qn; t++) {
            scanf("%s", q); int lq = strlen(q);
            if (mode == 2) { int best = -1; for (int i = 0; i < n; i++) if (strncmp(ws[i].s, q, lq) == 0 && (best < 0 || strcmp(ws[i].s, ws[best].s) < 0)) best = i; if (best < 0) printf("-1\n"); else printf("%s\n", ws[best].s); }
            else { int cnt = 0; for (int i = 0; i < n; i++) if (strncmp(ws[i].s, q, lq) == 0 && (int)strlen(ws[i].s) > lq) cnt++; printf("%d\n", cnt); }
        }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, mode = ${mode}; if (!(cin >> n)) return 0;
    if (mode == 0) {
        vector<pair<string, long long>> a(n); for (auto &[s, w] : a) cin >> s >> w;
        int q; cin >> q;
        while (q--) { string p; cin >> p; long long sum = 0; for (auto &[s, w] : a) if (s.rfind(p, 0) == 0) sum += w; cout << sum << '\n'; }
    } else if (mode == 1) {
        vector<string> ws(n); for (auto &w : ws) cin >> w; sort(ws.begin(), ws.end()); for (auto &w : ws) cout << w << '\n';
    } else if (mode == 3) {
        vector<string> ws(n); for (auto &w : ws) cin >> w; long long cnt = 0;
        for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) if (ws[i].rfind(ws[j], 0) == 0 || ws[j].rfind(ws[i], 0) == 0) cnt++;
        cout << cnt << '\n';
    } else {
        vector<string> ws(n); for (auto &w : ws) cin >> w; int q; cin >> q;
        while (q--) {
            string p; cin >> p;
            if (mode == 2) { string best; for (auto &w : ws) if (w.rfind(p, 0) == 0 && (best.empty() || w < best)) best = w; cout << (best.empty() ? "-1" : best) << '\n'; }
            else { int cnt = 0; for (auto &w : ws) if (w.rfind(p, 0) == 0 && w.size() > p.size()) cnt++; cout << cnt << '\n'; }
        }
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...dictBasic, ...prefixStats, ...modify, ...xor, ...wild, ...weighted];
