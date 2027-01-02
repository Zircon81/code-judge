/**
 * 题库扩容 2028 · 专题四：解析器与小型解释器（30 题）
 */
import { buildGroup, tok } from './extra-util.mjs';

export const TOPIC = {
  key: 'parsers', name: '解析器与小型解释器', icon: '🧩', level: '入门 → 进阶',
  description: '词法切分、表达式求值、括号匹配、逆波兰与栈式虚拟机，以及 CSV、键值、INI、日志与区间文本解析。',
};

/* ---------- G1 词法切分 ---------- */
const g1Lines = [
  'alpha beta gamma', 'one two three four', 'a b a c b', 'z y x w', '10 20 -5 30', 'x 100 -7 y 42',
];
const g1Tests = mode => {
  const sets = {
    0: g1Lines,
    1: g1Lines,
    2: ['a b a c b d a', 'x y x z y', 'one two one', 'alpha beta alpha beta', '1 2 1 3 2', 'p q p q p'],
    3: ['banana apple cherry', 'delta alpha charlie bravo', '10 2 33 4', 'z y x', 'beta alpha gamma', 'b a c a'],
    4: ['10 20 x -5 30', 'a 1 b 2 c 3', 'x y z', '100 -200 300', '1 2 3 -4 -5', '42'],
    5: ['hi there', 'short longestword a', 'a bb ccc dddd', 'one two three', 'alpha beta a', 'small big medium'],
  };
  return sets[mode].map(tok);
};
const g1 = buildGroup({
  prefix: 'PARSE', kind: '词法切分', basic: '1 ≤ 词数 ≤ 20', full: '1 ≤ 词数 ≤ 10^5',
  input: '一行由空格分隔的若干 token（可见 ASCII 字符，不含空格）。', output: '见题目描述。',
  hint: '用空白把行切成 token 数组；反转、去重、排序与统计都在数组上进行，注意保持第一次出现的顺序。',
  variants: [
    { key: 'COUNT-TOKENS', title: '统计 token 个数', difficulty: 14, body: '输入一行以空格分隔的 token，输出 token 个数。', output: '一个整数。', explanation: 'alpha beta gamma 共 3 个 token。' },
    { key: 'REVERSE-TOKENS', title: '反转 token 顺序', difficulty: 16, body: '输出反转顺序后的 token，以单个空格分隔。', output: '一行 token。', explanation: 'a b c 输出 c b a。' },
    { key: 'UNIQUE-TOKENS', title: '按首次出现去重', difficulty: 22, body: '去除重复 token，只保留每个 token 第一次出现的位置，并按原顺序输出。', output: '一行去重后的 token。', explanation: 'a b a c b 输出 a b c。' },
    { key: 'SORT-TOKENS', title: '按字典序排序', difficulty: 18, body: '把全部 token 按 ASCII 字典序升序排列后输出，保留重复。', output: '一行排序后的 token。', explanation: 'b a c a 输出 a a b c。' },
    { key: 'SUM-INT-TOKENS', title: '整数 token 求和', difficulty: 24, body: '把所有形如可选负号加数字的整数 token 转成整数并求和，非整数 token 忽略。', output: '一个整数。', explanation: '10 20 x -5 30 中整数和为 55。' },
    { key: 'LONGEST-TOKEN', title: '最长 token', difficulty: 18, body: '输出最长 token 的长度和该 token（长度相同时取最先出现者），用空格分隔。', output: '长度 token。', explanation: 'a bb ccc 输出 3 ccc。' },
  ],
  tests: g1Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
s=sys.stdin.readline().strip()
t=s.split()
if MODE==0: print(len(t))
elif MODE==1: print(' '.join(t[::-1]))
elif MODE==2:
    seen=set(); out=[]
    for x in t:
        if x not in seen: seen.add(x); out.append(x)
    print(' '.join(out))
elif MODE==3: print(' '.join(sorted(t)))
elif MODE==4:
    ans=0
    for x in t:
        try: ans+=int(x)
        except ValueError: pass
    print(ans)
else:
    best=''
    for x in t:
        if len(x)>len(best): best=x
    print(len(best),best)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char s[200005], tok[100][100];
int main(void) {
    int mode = ${mode}; if (!fgets(s, sizeof(s), stdin)) return 0;
    int n = (int)strlen(s); while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
    char *p = s; int cnt = 0;
    while (*p) {
        while (*p == ' ') p++;
        if (!*p) break;
        int k = 0; while (*p && *p != ' ') { if (mode == 0) break; tok[cnt][k++] = *p++; }
        if (mode == 0) break;
        tok[cnt][k] = 0; cnt++;
    }
    if (mode == 0) { int c = 0; p = s; while (*p) { while (*p == ' ') p++; if (!*p) break; c++; while (*p && *p != ' ') p++; } printf("%d\n", c); return 0; }
    if (mode == 1) { for (int i = cnt - 1; i >= 0; i--) printf("%s%c", tok[i], i == 0 ? '\n' : ' '); }
    else if (mode == 2) {
        int printed = 0;
        for (int i = 0; i < cnt; i++) {
            int seen = 0; for (int j = 0; j < i; j++) if (strcmp(tok[i], tok[j]) == 0) seen = 1;
            if (!seen) { if (printed++) putchar(' '); printf("%s", tok[i]); }
        }
        putchar('\n');
    } else if (mode == 3) {
        for (int i = 0; i < cnt; i++) for (int j = i + 1; j < cnt; j++) if (strcmp(tok[i], tok[j]) > 0) { char t[100]; strcpy(t, tok[i]); strcpy(tok[i], tok[j]); strcpy(tok[j], t); }
        for (int i = 0; i < cnt; i++) printf("%s%c", tok[i], i + 1 == cnt ? '\n' : ' ');
    } else if (mode == 4) {
        long long sum = 0;
        for (int i = 0; i < cnt; i++) {
            int j = 0, ok = 1; if (tok[i][0] == '-') j = 1; if (!tok[i][j]) ok = 0;
            for (int k = j; tok[i][k]; k++) if (tok[i][k] < '0' || tok[i][k] > '9') ok = 0;
            if (ok) { long long v = 0; for (int k = j; tok[i][k]; k++) v = v * 10 + tok[i][k] - '0'; sum += tok[i][0] == '-' ? -v : v; }
        }
        printf("%lld\n", sum);
    } else {
        int bi = 0;
        for (int i = 1; i < cnt; i++) if (strlen(tok[i]) > strlen(tok[bi])) bi = i;
        printf("%d %s\n", (int)strlen(tok[bi]), tok[bi]);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string line; if (!getline(cin, line)) return 0;
    while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.pop_back();
    stringstream ss(line); vector<string> t; string w; while (ss >> w) t.push_back(w);
    if (mode == 0) cout << t.size() << '\n';
    else if (mode == 1) { for (int i = (int)t.size() - 1; i >= 0; i--) cout << t[i] << (i ? ' ' : '\n'); }
    else if (mode == 2) { set<string> seen; bool first = true; for (auto &x : t) if (seen.insert(x).second) { if (!first) cout << ' '; first = false; cout << x; } cout << '\n'; }
    else if (mode == 3) { sort(t.begin(), t.end()); for (size_t i = 0; i < t.size(); i++) cout << t[i] << (i + 1 == t.size() ? '\n' : ' '); }
    else if (mode == 4) {
        long long sum = 0;
        for (auto &x : t) { char *end; long long v = strtoll(x.c_str(), &end, 10); if (*end == 0 && !x.empty()) sum += v; }
        cout << sum << '\n';
    } else { string best; for (auto &x : t) if (x.size() > best.size()) best = x; cout << best.size() << ' ' << best << '\n'; }
    return 0;
}`,
  }),
});

/* ---------- G2 表达式求值 ---------- */
const g2Tests = mode => ({
  0: ['1+2','10-3+4','7','100-99','1+2+3+4+5','1234-234+1'],
  1: ['2+3*4','10-6/3','2*3+4*5','100/5/2','7*8-9','1+2*3*4-5'],
  2: ['(1+2)*3','10/(2+3)','2*(3+4*(5-1))','(100-20)/4','((1+2)*(3+4))','8-(3-1)*2'],
  3: ['-(1+2)','(-3)*4','10+(-2)*3','-(2*3+4)','(-5)-(-2)','2*(-3)+10'],
  4: ['3 4 +','5 1 2 + 4 * + 3 -','10 2 /','2 3 4 * +','7 8 * 2 /','100 20 5 / -'],
  5: ['1+2','2+3*4','(1+2)*3','10-6/3','2*(3+4*5)','8/(2+2)'],
}[mode].map(tok));

const PARSE_C = String.raw`
static char ex[20005], rpn[20005];
static int ep = 0, rn = 0;
static long long parse_expr(void);
static void emit(const char *t) { if (rn) rpn[rn++] = ' '; while (*t) rpn[rn++] = *t++; rpn[rn] = 0; }
static long long parse_factor(void) {
    while (ex[ep] == ' ') ep++;
    if (ex[ep] == '(') { ep++; long long v = parse_expr(); if (ex[ep] == ')') ep++; return v; }
    if (ex[ep] == '-') { ep++; long long v = parse_factor(); if (MODE == 5) emit("NEG"); return -v; }
    if (ex[ep] == '+') { ep++; return parse_factor(); }
    int st = ep; long long v = 0; while (ex[ep] >= '0' && ex[ep] <= '9') { v = v * 10 + ex[ep] - '0'; ep++; }
    if (MODE == 5) { char buf[64]; int n = ep - st; for (int i = 0; i < n; i++) buf[i] = ex[st + i]; buf[n] = 0; emit(buf); }
    return v;
}
static long long parse_term(void) {
    long long v = parse_factor();
    while (1) {
        while (ex[ep] == ' ') ep++;
        char op = ex[ep]; if (op != '*' && op != '/') break; ep++;
        long long r = parse_factor();
        if (MODE == 5) { char b[2] = {op, 0}; emit(b); }
        else if (op == '*') v *= r; else v /= r;
    }
    return v;
}
static long long parse_expr(void) {
    long long v = parse_term();
    while (1) {
        while (ex[ep] == ' ') ep++;
        char op = ex[ep]; if (op != '+' && op != '-') break; ep++;
        long long r = parse_term();
        if (MODE == 5) { char b[2] = {op, 0}; emit(b); }
        else if (op == '+') v += r; else v -= r;
    }
    return v;
}
`;

const g2 = buildGroup({
  prefix: 'PARSE', kind: '表达式求值', basic: '表达式长度 ≤ 20', full: '表达式长度 ≤ 10000',
  input: '一行表达式（中缀无空格或逆波兰以空格分隔），数字为非负整数。', output: '见题目描述。',
  hint: '中缀表达式用递归下降：expr 处理加减、term 处理乘除、factor 处理数字/括号/一元负号；逆波兰用栈依次处理。',
  variants: [
    { key: 'ADD-SUB', title: '仅加减表达式', difficulty: 18, body: '计算只含 +、- 与非负整数的表达式（无括号、无空格），输出结果。', output: '一个整数。', explanation: '10-3+4 按从左到右计算得 11。' },
    { key: 'FOUR-OPS', title: '四则运算（优先级）', difficulty: 26, body: '计算含 +、-、*、/ 与非负整数的表达式，乘除优先于加减，除法向下取整。', output: '一个整数。', explanation: '2+3*4 输出 14。' },
    { key: 'WITH-PAREN', title: '带括号的四则运算', difficulty: 30, body: '计算含 +、-、*、/ 与圆括号的表达式，乘法与除法优先于加减，括号优先，除法向下取整。', output: '一个整数。', explanation: '(1+2)*3 输出 9。' },
    { key: 'UNARY-MINUS', title: '一元负号表达式', difficulty: 32, body: '计算含一元负号、+、-、*、/、圆括号与非负整数的表达式，除法向下取整。', output: '一个整数。', explanation: '-(1+2) 输出 -3；10+(-2)*3 输出 4。' },
    { key: 'RPN-EVAL', title: '逆波兰表达式求值', difficulty: 24, body: '输入以空格分隔的后缀（逆波兰）表达式，数字与 +、-、*、/ 组成，计算其值（除法向下取整，输入保证合法）。', output: '一个整数。', explanation: '3 4 + 输出 7；5 1 2 + 4 * + 3 - 输出 14。' },
    { key: 'RPN-CONVERT', title: '中缀转逆波兰', difficulty: 34, score: 12, body: '把一行中缀表达式（含 + - * / 与圆括号、无空格、无一元负号）转换为后缀表达式，token 之间用单个空格分隔。', output: '一行逆波兰表达式。', explanation: '2+3*4 输出 2 3 4 * +；(1+2)*3 输出 1 2 + 3 *。' },
  ],
  tests: g2Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
line=sys.stdin.readline().strip()
if MODE==4:
    st=[]
    for t in line.split():
        if t in '+-*/':
            b=st.pop(); a=st.pop()
            st.append(a+b if t=='+' else a-b if t=='-' else a*b if t=='*' else a//b)
        else: st.append(int(t))
    print(st[-1])
else:
    p=0; out=[]
    def factor():
        global p
        while p<len(line) and line[p]==' ': p+=1
        if line[p]=='(':
            p+=1; v=expr()
            if p<len(line) and line[p]==')': p+=1
            return v
        if line[p]=='-':
            p+=1; v=factor()
            if MODE==5: out.append('NEG')
            return -v
        st=p
        while p<len(line) and line[p].isdigit(): p+=1
        if MODE==5: out.append(line[st:p])
        return int(line[st:p])
    def term():
        global p
        v=factor()
        while True:
            while p<len(line) and line[p]==' ': p+=1
            if p>=len(line) or line[p] not in '*/': break
            op=line[p]; p+=1; r=factor()
            if MODE==5: out.append(op)
            else: v=v*r if op=='*' else v//r
        return v
    def expr():
        global p
        v=term()
        while True:
            while p<len(line) and line[p]==' ': p+=1
            if p>=len(line) or line[p] not in '+-': break
            op=line[p]; p+=1; r=term()
            if MODE==5: out.append(op)
            else: v=v+r if op=='+' else v-r
        return v
    res=expr()
    print(' '.join(out) if MODE==5 else res)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#define MODE ${mode}
${PARSE_C}
int main(void) {
    if (MODE == 4) {
        char t[64]; long long st[20005]; int top = 0;
        while (scanf("%63s", t) == 1) {
            if (strlen(t) == 1 && strchr("+-*/", t[0])) {
                long long b = st[--top]; long long a = st[--top]; long long v;
                if (t[0] == '+') v = a + b; else if (t[0] == '-') v = a - b; else if (t[0] == '*') v = a * b; else v = a / b;
                st[top++] = v;
            } else st[top++] = atoll(t);
        }
        printf("%lld\n", st[top - 1]);
    } else {
        if (!fgets(ex, sizeof(ex), stdin)) return 0;
        int n = (int)strlen(ex); while (n > 0 && (ex[n - 1] == '\n' || ex[n - 1] == '\r')) ex[--n] = 0;
        long long ans = parse_expr();
        if (MODE == 5) printf("%s\n", rpn); else printf("%lld\n", ans);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
#define MODE ${mode}
${PARSE_C}
int main() {
    if (MODE == 4) {
        string t; vector<long long> st;
        while (cin >> t) {
            if (t == "+" || t == "-" || t == "*" || t == "/") {
                long long b = st.back(); st.pop_back(); long long a = st.back(); st.pop_back();
                st.push_back(t == "+" ? a + b : t == "-" ? a - b : t == "*" ? a * b : a / b);
            } else st.push_back(atoll(t.c_str()));
        }
        cout << st.back() << '\n';
    } else {
        string line; if (!getline(cin, line)) return 0;
        while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.pop_back();
        strncpy(ex, line.c_str(), sizeof(ex) - 1);
        long long ans = parse_expr();
        if (MODE == 5) cout << rpn << '\n'; else cout << ans << '\n';
    }
    return 0;
}`,
  }),
});

/* ---------- G3 括号与嵌套 ---------- */
const br = ['()', '(())', '()()', '([]){}', 'abc(def)[ghi]', '((()))'];
const brInvalid = ['(]', '(()', '())', '[}', '{[}]', ']'];
const g3Tests = mode => ({
  0: ['()', '(())', '([]){}', '([)]', '((())', '(){[]}'],
  1: ['()', '((()))', '(()())', '[({})]', '()()()', '[[[]]]'],
  2: ['()', '((()))', '(()())', '()[]{}', '([{}])', '((())())'],
  3: ['()', '(]', '(()', '([)]', '((())', '){[()]}'],
  4: ['(', '((', '(()', '())', ')((', '()('],
  5: ['(())', '((()))', '()()', '(()', ')))((','(()())'],
}[mode].map(mode === 5 ? tok : tok).map(s => s));
const g3TestsWrap = mode => ({ ...{}, }[mode]) || ({
  0: ['()', '(())', '([]){}', '([)]', '((())', '(){[]}'],
  1: ['()', '((()))', '(()())', '[({})]', '()()()', '[[[]]]'],
  2: ['()', '((()))', '(()())', '()[]{}', '([{}])', '((())())'],
  3: ['()', '(]', '(()', '([)]', '((())', '){[()]}'],
  4: ['(', '((', '(()', '())', ')((', '()('],
  5: ['(())', '((()))', '()()', '(()', ')))((', '(()())'],
}[mode].map(tok));
void g3Tests; void g3TestsWrap;

const g3 = buildGroup({
  prefix: 'PARSE', kind: '括号匹配解析', basic: '1 ≤ 长度 ≤ 20', full: '1 ≤ 长度 ≤ 100000',
  input: '一行由括号字符组成的字符串（具体字符集见题目描述）。', output: '见题目描述。',
  hint: '使用栈保存尚未匹配的左括号；遇到右括号先看栈顶类型是否匹配；统计未匹配数量时最后栈大小即为剩余左括号数。',
  variants: [
    { key: 'VALID-PARENS', title: '括号串合法性', difficulty: 22, body: '输入仅含 ()[]{} 的字符串，判断是否括号完全匹配（类型与嵌套顺序均正确），输出 YES 或 NO。', output: 'YES 或 NO。', explanation: '([]){} 输出 YES；([)] 输出 NO。' },
    { key: 'MAX-DEPTH', title: '最大嵌套深度', difficulty: 18, body: '输入一个合法括号串，输出最大嵌套深度（空串深度为 0）。', output: '一个整数。', explanation: '((())) 深度为 3；()()() 深度为 1。' },
    { key: 'MATCH-COUNT', title: '匹配括号对数', difficulty: 16, body: '输入一个合法括号串，输出匹配的左右括号对数。', output: '一个整数。', explanation: '(()()) 有 3 对。' },
    { key: 'MIN-REMOVALS', title: '最少删除次数', difficulty: 30, body: '输入一个括号串，每次删除一个字符，求最少删除多少个字符可使其成为合法括号串。', output: '一个整数。', explanation: '保留尽可能多合法匹配；剩余未匹配字符数即为答案。' },
    { key: 'UNMATCHED-OPEN', title: '未匹配的左括号数', difficulty: 26, body: '按顺序扫描括号串，能匹配的右括号立即匹配；输出最后仍未匹配的左括号数量。', output: '一个整数。', explanation: '扫描 "(()" 后栈中剩 1 个左括号。' },
    { key: 'ONLY-PARENS', title: '圆括号余额', difficulty: 14, body: '输入仅含 ( 和 ) 的字符串，输出把 ( 看作 +1、) 看作 -1 后的最终和。', output: '一个整数（可为负）。', explanation: '()) 的余额为 -1；((())) 为 0。' },
  ],
  tests: g3TestsWrap,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
s=sys.stdin.readline().strip()
if MODE==5:
    print(sum(1 if c=='(' else -1 for c in s)); raise SystemExit
st=[]; pairs={'(':')','[':']','{':'}'}; depth=0; mx=0; ok_pairs=0; bad=0
for c in s:
    if c in pairs:
        st.append(c); depth+=1; mx=max(mx,depth)
    else:
        if st and pairs[st[-1]]==c:
            st.pop(); depth-=1; ok_pairs+=1
        else:
            bad+=1
if MODE==0: print('YES' if not st and bad==0 else 'NO')
elif MODE==1: print(mx)
elif MODE==2: print(ok_pairs)
elif MODE==3: print(len(st)+bad)
else: print(len(st))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char s[200005], st[200005];
int main(void) {
    int mode = ${mode}; if (!fgets(s, sizeof(s), stdin)) return 0;
    int n = (int)strlen(s); while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
    if (mode == 5) { int bal = 0; for (int i = 0; i < n; i++) bal += s[i] == '(' ? 1 : -1; printf("%d\n", bal); return 0; }
    int top = 0, depth = 0, mx = 0, pairs = 0, bad = 0;
    for (int i = 0; i < n; i++) {
        char c = s[i];
        if (c == '(' || c == '[' || c == '{') { st[top++] = c; depth++; if (depth > mx) mx = depth; }
        else {
            char need = c == ')' ? '(' : c == ']' ? '[' : '{';
            if (top > 0 && st[top - 1] == need) { top--; depth--; pairs++; }
            else bad++;
        }
    }
    if (mode == 0) printf("%s\n", top == 0 && bad == 0 ? "YES" : "NO");
    else if (mode == 1) printf("%d\n", mx);
    else if (mode == 2) printf("%d\n", pairs);
    else if (mode == 3) printf("%d\n", top + bad);
    else printf("%d\n", top);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string s; if (!(cin >> s)) return 0;
    if (mode == 5) { int bal = 0; for (char c : s) bal += c == '(' ? 1 : -1; cout << bal << '\n'; return 0; }
    vector<char> st; int depth = 0, mx = 0, pairs = 0, bad = 0;
    for (char c : s) {
        if (c == '(' || c == '[' || c == '{') { st.push_back(c); depth++; mx = max(mx, depth); }
        else {
            char need = c == ')' ? '(' : c == ']' ? '[' : '{';
            if (!st.empty() && st.back() == need) { st.pop_back(); depth--; pairs++; }
            else bad++;
        }
    }
    if (mode == 0) cout << (st.empty() && bad == 0 ? "YES" : "NO") << '\n';
    else if (mode == 1) cout << mx << '\n';
    else if (mode == 2) cout << pairs << '\n';
    else if (mode == 3) cout << (int)st.size() + bad << '\n';
    else cout << st.size() << '\n';
    return 0;
}`,
  }),
});

/* ---------- G4 栈式虚拟机 ---------- */
const vmProgs = [
  '3\nPUSH 1\nPUSH 2\nADD',
  '3\nPUSH 5\nPUSH 3\nSUB',
  '3\nPUSH 2\nDUP\nMUL',
  '4\nPUSH 10\nPUSH 20\nSWAP\nSUB',
  '3\nPUSH 1\nPUSH 2\nPUSH 3',
  '4\nPUSH -5\nPUSH 7\nPUSH 0\nPUSH 2',
].map(tok);
const g4Tests = () => vmProgs;
const g4 = buildGroup({
  prefix: 'PARSE', kind: '栈式虚拟机', basic: '1 ≤ 指令数 ≤ 30', full: '1 ≤ 指令数 ≤ 100000',
  input: '第一行整数 n，接下来 n 行每条指令为 PUSH x、ADD、SUB、MUL、DUP、SWAP、POP 或 NEG。', output: '见题目描述（所有运算使用 64 位整数）。',
  hint: '用一个数组模拟栈；二元运算 pop 两次再 push 结果，DUP 复制栈顶，SWAP 交换栈顶两元素；PUSH 后读整数参数。',
  variants: [
    { key: 'VM-TOP', title: '虚拟机栈顶', difficulty: 22, body: '执行指令序列，输出结束后栈顶的值（保证结束时栈非空）。', output: '一个整数。', explanation: 'PUSH 1; PUSH 2; ADD 结束后栈顶为 3。' },
    { key: 'VM-SUM', title: '虚拟机栈元素和', difficulty: 24, body: '执行指令序列，输出结束后栈中所有元素之和。', output: '一个整数。', explanation: '栈中元素求和，空栈和为 0。' },
    { key: 'VM-MAX', title: '虚拟机栈最大值', difficulty: 24, body: '执行指令序列，输出结束后栈中所有元素的最大值（保证结束时栈非空）。', output: '一个整数。', explanation: '最大值为栈中各元素的最大者（不是栈顶）。' },
    { key: 'VM-MIN', title: '虚拟机栈最小值', difficulty: 24, body: '执行指令序列，输出结束后栈中所有元素的最小值（保证结束时栈非空）。', output: '一个整数。', explanation: '注意负数也比大小。' },
    { key: 'VM-DEPTH', title: '虚拟机栈深度', difficulty: 18, body: '执行指令序列，输出结束后栈中元素个数。', output: '一个非负整数。', explanation: '统计栈中剩余元素数量。' },
    { key: 'VM-POS-COUNT', title: '虚拟机正元素个数', difficulty: 22, body: '执行指令序列，输出结束后栈中严格大于 0 的元素个数。', output: '一个整数。', explanation: '0 不是正数。' },
  ],
  tests: g4Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
lines=sys.stdin.read().splitlines(); n=int(lines[0]); st=[]
for line in lines[1:1+n]:
    p=line.split(); op=p[0]
    if op=='PUSH': st.append(int(p[1]))
    elif op=='DUP': st.append(st[-1])
    elif op=='POP': st.pop()
    elif op=='SWAP': st[-1],st[-2]=st[-2],st[-1]
    elif op=='NEG': st[-1]=-st[-1]
    else:
        b=st.pop(); a=st.pop()
        st.append(a+b if op=='ADD' else a-b if op=='SUB' else a*b)
if MODE==0: print(st[-1])
elif MODE==1: print(sum(st))
elif MODE==2: print(max(st))
elif MODE==3: print(min(st))
elif MODE==4: print(len(st))
else: print(sum(1 for x in st if x>0))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
int main(void) {
    int mode = ${mode}, n; if (scanf("%d", &n) != 1) return 0;
    long long st[200005]; int top = 0; char op[16];
    for (int i = 0; i < n; i++) {
        if (scanf("%15s", op) != 1) break;
        if (strcmp(op, "PUSH") == 0) { long long x; scanf("%lld", &x); st[top++] = x; }
        else if (strcmp(op, "DUP") == 0) st[top] = st[top - 1], top++;
        else if (strcmp(op, "POP") == 0) top--;
        else if (strcmp(op, "SWAP") == 0) { long long t = st[top - 1]; st[top - 1] = st[top - 2]; st[top - 2] = t; }
        else if (strcmp(op, "NEG") == 0) st[top - 1] = -st[top - 1];
        else { long long b = st[--top]; long long a = st[--top]; long long v; if (strcmp(op, "ADD") == 0) v = a + b; else if (strcmp(op, "SUB") == 0) v = a - b; else v = a * b; st[top++] = v; }
    }
    if (mode == 0) printf("%lld\n", st[top - 1]);
    else if (mode == 1) { long long s = 0; for (int i = 0; i < top; i++) s += st[i]; printf("%lld\n", s); }
    else if (mode == 2) { long long m = st[0]; for (int i = 1; i < top; i++) if (st[i] > m) m = st[i]; printf("%lld\n", m); }
    else if (mode == 3) { long long m = st[0]; for (int i = 1; i < top; i++) if (st[i] < m) m = st[i]; printf("%lld\n", m); }
    else if (mode == 4) printf("%d\n", top);
    else { int c = 0; for (int i = 0; i < top; i++) if (st[i] > 0) c++; printf("%d\n", c); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}, n; if (!(cin >> n)) return 0; vector<long long> st; string op;
    for (int i = 0; i < n; i++) {
        cin >> op;
        if (op == "PUSH") { long long x; cin >> x; st.push_back(x); }
        else if (op == "DUP") st.push_back(st.back());
        else if (op == "POP") st.pop_back();
        else if (op == "SWAP") swap(st[st.size() - 1], st[st.size() - 2]);
        else if (op == "NEG") st.back() = -st.back();
        else { long long b = st.back(); st.pop_back(); long long a = st.back(); st.pop_back(); st.push_back(op == "ADD" ? a + b : op == "SUB" ? a - b : a * b); }
    }
    if (mode == 0) cout << st.back() << '\n';
    else if (mode == 1) { long long s = 0; for (auto x : st) s += x; cout << s << '\n'; }
    else if (mode == 2) cout << *max_element(st.begin(), st.end()) << '\n';
    else if (mode == 3) cout << *min_element(st.begin(), st.end()) << '\n';
    else if (mode == 4) cout << st.size() << '\n';
    else { int c = 0; for (auto x : st) if (x > 0) c++; cout << c << '\n'; }
    return 0;
}`,
  }),
});

/* ---------- G5 文本格式解析 ---------- */
const g5Tests = mode => ({
  0: ['a,b,c', 'a,"b,c",d', 'one', '"x,y","z,w",1,2', '1,2,3,4,5', 'a,"b,c,d",e,"f"'],
  1: ['1,2,3', '-1,5,-2,8', '10,20', '0,0,0', '100,-50,25,-25', '7,8,9,10,11,12'],
  2: ['3\na=1\nb=2\nc=3', '2\nx=10\ny=-4', '1\nk=0', '4\na=5\na=7\nb=1\nc=2', '2\nx=100\ny=200', '3\np=1\nq=2\nr=3'],
  3: ['b\n3\na=1\nb=2\nc=3', 'z\n2\na=1\nb=2', 'k\n1\nk=hello', 'b\n3\na=1\nb=first\nb=second', 'x\n2\ny=9\nx=7', 'q\n2\np=1\nq=42'],
  4: ['3\n[INFO] start\n[WARN] low\n[INFO] done', '2\n[ERROR] bad\n[WARN] hmm', '1\n[INFO] ok', '4\n[INFO] a\n[WARN] b\n[ERROR] c\n[INFO] d', '2\n[INFO] x\n[INFO] y', '3\n[ERROR] e1\n[ERROR] e2\n[WARN] w'],
  5: ['1-3,5,7-9', '1,2,3', '2-4,4-6', '1-1', '10-12,1-2,5', '3-6,8-8'],
}[mode].map(tok));

const g5 = buildGroup({
  prefix: 'PARSE', kind: '文本格式解析', basic: '1 ≤ 行数 ≤ 10', full: '1 ≤ 规模 ≤ 1000',
  input: '按题目格式输入。', output: '见题目描述。',
  hint: '按分隔符逐字符或逐行扫描；CSV 引号内的逗号不是分隔符；键值对按第一个 = 切分；区间解析用逗号分段后再按 - 拆分。',
  variants: [
    { key: 'CSV-COUNT-FIELDS', title: 'CSV 字段计数', difficulty: 24, body: '输入一行 CSV，字段用逗号分隔，字段可用双引号包裹（引号内的逗号属于字段内容，不支持转义引号），输出字段个数。', output: '一个整数。', explanation: 'a,"b,c",d 有 3 个字段。' },
    { key: 'CSV-SUM', title: 'CSV 整数求和', difficulty: 18, body: '输入一行用逗号分隔的整数，输出它们的和。', output: '一个整数。', explanation: '1,2,3 输出 6。' },
    { key: 'KEYVALUE-SUM', title: '键值对数值求和', difficulty: 20, body: '第一行 n，接下来 n 行每行形如 key=value，其中 value 是整数；输出所有 value 之和。', input: '第一行 n，接下来 n 行 key=value。', output: '一个整数。', explanation: 'a=1、b=2、c=3 的和为 6。' },
    { key: 'INI-GET', title: 'INI 键值查找', difficulty: 22, body: '第一行是查询键 key，第二行是 n，接下来 n 行 key=value。输出匹配键对应的值（重复键取最后一次出现的值），不存在输出 MISSING。', input: '第一行 key，第二行 n，接下来 n 行 key=value（值不含空格）。', output: '值或 MISSING。', explanation: '查找 b 时，b=2 返回 2。' },
    { key: 'LOG-LEVEL-COUNT', title: '日志级别统计', difficulty: 20, body: '第一行 n，接下来 n 行日志形如 [LEVEL] message；统计 INFO、WARN、ERROR 出现次数，按 `INFO=x WARN=y ERROR=z` 格式输出。', input: '第一行 n，接下来 n 行日志。', output: '一行统计结果。', explanation: '每行开头方括号内的级别才计数。' },
    { key: 'RANGE-PARSE', title: '区间并集元素计数', difficulty: 28, body: '输入一行由逗号分隔的区间，每段形如 a-b（闭区间，a≤b）或单个整数 x；输出所有区间覆盖的不重复整数个数。', input: '一行区间描述，数值不超过 10000。', output: '一个整数。', explanation: '1-3,5,7-9 覆盖 1,2,3,5,7,8,9 共 7 个整数；重叠区间只算一次。' },
  ],
  tests: g5Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
lines=sys.stdin.read().splitlines()
if MODE==0:
    s=lines[0]; cnt=1 if s else 0; inq=False
    for i,c in enumerate(s):
        if c=='"': inq=not inq
        elif c==',' and not inq: cnt+=1
    print(cnt)
elif MODE==1:
    print(sum(int(x) for x in lines[0].split(',') if x!=''))
elif MODE==2:
    n=int(lines[0]); print(sum(int(lines[i].split('=',1)[1]) for i in range(1,1+n)))
elif MODE==3:
    key=lines[0]; n=int(lines[1]); ans=None
    for i in range(2,2+n):
        k,v=lines[i].split('=',1)
        if k==key: ans=v
    print(ans if ans is not None else 'MISSING')
elif MODE==4:
    n=int(lines[0]); cnt={'INFO':0,'WARN':0,'ERROR':0}
    for i in range(1,1+n):
        s=lines[i]
        if s.startswith('[') and ']' in s:
            lv=s[1:s.index(']')]
            if lv in cnt: cnt[lv]+=1
    print(f"INFO={cnt['INFO']} WARN={cnt['WARN']} ERROR={cnt['ERROR']}")
else:
    seen=set()
    for part in lines[0].split(','):
        if '-' in part:
            a,b=part.split('-'); a=int(a); b=int(b)
        else: a=b=int(part)
        for x in range(a,b+1): seen.add(x)
    print(len(seen))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>
static char line[200005];
static void trim(char *s) { int n = (int)strlen(s); while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0; }
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        if (!fgets(line, sizeof(line), stdin)) return 0; trim(line);
        int cnt = line[0] ? 1 : 0, inq = 0;
        for (int i = 0; line[i]; i++) { if (line[i] == '"') inq = !inq; else if (line[i] == ',' && !inq) cnt++; }
        printf("%d\n", cnt);
    } else if (mode == 1) {
        if (!fgets(line, sizeof(line), stdin)) return 0; trim(line);
        long long sum = 0, cur = 0; int sign = 1, has = 0;
        for (int i = 0; ; i++) {
            char c = line[i];
            if (c == '-' && !has) { sign = -1; has = 1; }
            else if (c >= '0' && c <= '9') { cur = cur * 10 + c - '0'; has = 1; }
            else { if (has) { sum += sign * cur; } cur = 0; sign = 1; has = 0; if (c == 0) break; }
        }
        printf("%lld\n", sum);
    } else if (mode == 2) {
        int n; if (scanf("%d", &n) != 1) return 0; fgets(line, sizeof(line), stdin); long long sum = 0;
        for (int i = 0; i < n; i++) { if (!fgets(line, sizeof(line), stdin)) break; trim(line); char *eq = strchr(line, '='); if (eq) sum += atoll(eq + 1); }
        printf("%lld\n", sum);
    } else if (mode == 3) {
        if (!fgets(line, sizeof(line), stdin)) return 0; trim(line); char key[1000]; strcpy(key, line);
        int n; if (scanf("%d", &n) != 1) return 0; fgets(line, sizeof(line), stdin); char ans[2000]; int found = 0;
        for (int i = 0; i < n; i++) {
            if (!fgets(line, sizeof(line), stdin)) break; trim(line); char *eq = strchr(line, '='); if (!eq) continue;
            *eq = 0; if (strcmp(line, key) == 0) { strcpy(ans, eq + 1); found = 1; }
        }
        printf("%s\n", found ? ans : "MISSING");
    } else if (mode == 4) {
        int n; if (scanf("%d", &n) != 1) return 0; fgets(line, sizeof(line), stdin); int ci = 0, cw = 0, ce = 0;
        for (int i = 0; i < n; i++) {
            if (!fgets(line, sizeof(line), stdin)) break; trim(line);
            char *r = strchr(line, ']'); if (line[0] != '[' || !r) continue; *r = 0;
            if (strcmp(line + 1, "INFO") == 0) ci++; else if (strcmp(line + 1, "WARN") == 0) cw++; else if (strcmp(line + 1, "ERROR") == 0) ce++;
        }
        printf("INFO=%d WARN=%d ERROR=%d\n", ci, cw, ce);
    } else {
        if (!fgets(line, sizeof(line), stdin)) return 0; trim(line);
        int seen[10005] = {0}; char *part = strtok(line, ",");
        while (part) {
            char *dash = strchr(part, '-');
            if (dash) { *dash = 0; int a = atoi(part), b = atoi(dash + 1); for (int x = a; x <= b && x <= 10000; x++) seen[x] = 1; }
            else { int x = atoi(part); if (x <= 10000) seen[x] = 1; }
            part = strtok(NULL, ",");
        }
        int cnt = 0; for (int i = 0; i <= 10000; i++) cnt += seen[i]; printf("%d\n", cnt);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string line;
    if (mode == 0) {
        if (!getline(cin, line)) return 0; int cnt = line.empty() ? 0 : 1, inq = 0;
        for (char c : line) { if (c == '"') inq = !inq; else if (c == ',' && !inq) cnt++; }
        cout << cnt << '\n';
    } else if (mode == 1) {
        if (!getline(cin, line)) return 0; stringstream ss(line); string t; long long sum = 0;
        while (getline(ss, t, ',')) if (!t.empty()) sum += atoll(t.c_str()); cout << sum << '\n';
    } else if (mode == 2) {
        int n; if (!(cin >> n)) return 0; string k, v; long long sum = 0; getline(cin, line);
        for (int i = 0; i < n; i++) { getline(cin, line); auto p = line.find('='); if (p != string::npos) sum += atoll(line.substr(p + 1).c_str()); }
        cout << sum << '\n';
    } else if (mode == 3) {
        string key; if (!getline(cin, key)) return 0; int n; if (!(cin >> n)) return 0; string ans; bool found = false; getline(cin, line);
        for (int i = 0; i < n; i++) { getline(cin, line); auto p = line.find('='); if (p != string::npos && line.substr(0, p) == key) { ans = line.substr(p + 1); found = true; } }
        cout << (found ? ans : "MISSING") << '\n';
    } else if (mode == 4) {
        int n; if (!(cin >> n)) return 0; int ci = 0, cw = 0, ce = 0; getline(cin, line);
        for (int i = 0; i < n; i++) { getline(cin, line); auto r = line.find(']'); if (line.empty() || line[0] != '[' || r == string::npos) continue; string lv = line.substr(1, r - 1); if (lv == "INFO") ci++; else if (lv == "WARN") cw++; else if (lv == "ERROR") ce++; }
        cout << "INFO=" << ci << " WARN=" << cw << " ERROR=" << ce << '\n';
    } else {
        if (!getline(cin, line)) return 0; vector<int> seen(10005, 0); stringstream ss(line); string p;
        while (getline(ss, p, ',')) { auto d = p.find('-'); int a, b; if (d != string::npos) { a = atoi(p.substr(0, d).c_str()); b = atoi(p.substr(d + 1).c_str()); } else a = b = atoi(p.c_str()); for (int x = a; x <= b && x <= 10000; x++) seen[x] = 1; }
        cout << count(seen.begin(), seen.end(), 1) << '\n';
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...g1, ...g2, ...g3, ...g4, ...g5];
