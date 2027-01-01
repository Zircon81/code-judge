/**
 * 题库扩容 2027 · 专题七：正则表达式与文本处理（30 题）
 */
import { spec } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'regex',
  name: '正则表达式与文本处理',
  icon: '🔎',
  level: '入门 → 进阶',
  description: '字符类校验、锚点与子串计数、通配与日志/配置/CSV 解析，以及常见格式（邮箱/电话/日期/金额/颜色）校验。',
};

function group({ prefix, tests, input, output, hint, basic, full, kind, variants, code, complexity = 'O(L)' }) {
  return variants.map((v, mode) => spec({
    code: `${prefix}-${v.key}`, title: v.title, difficulty: v.difficulty ?? 30, score: v.score ?? 10,
    kind, body: v.body, explanation: v.explanation, input: v.input || input, output: v.output || output,
    hint: v.hint || hint, basic: v.basic || basic, full: v.full || full, tests: tests(mode),
    ...code(mode), idea: v.idea || hint, complexity: v.complexity || complexity,
  }));
}

const tok = s => `${s}\n`;

/* ① 字符分类 */
const clsTests = () => ['abc123', '12345', 'Hello9', 'a_b', 'ZZZ', '000'].map(tok);
const classify = group({
  prefix: 'REGEX', kind: '字符类匹配', basic: '1 ≤ |s| ≤ 10', full: '1 ≤ |s| ≤ 100000',
  input: '一行一个非空字符串 s（不含空白）。', output: '见题目描述。',
  hint: '把模式写清楚：数字是 [0-9]，字母是 [A-Za-z]。逐字符判断时注意提前返回与空串边界。',
  variants: [
    { key: 'ALL-DIGITS', title: '是否全为数字', difficulty: 16, body: '判断字符串是否非空且全部由数字 0–9 组成，是输出 YES，否则 NO。', output: 'YES 或 NO。', explanation: '12345 输出 YES；abc123 与 a_b 输出 NO。' },
    { key: 'ALL-LETTERS', title: '是否全为字母', difficulty: 16, body: '判断字符串是否非空且全部由英文字母（大小写均可）组成，是输出 YES，否则 NO。', output: 'YES 或 NO。', explanation: 'ZZZ 输出 YES；Hello9 与 abc123 输出 NO。' },
    { key: 'ALL-ALNUM', title: '是否全为字母或数字', difficulty: 18, body: '判断字符串是否非空且全部由英文字母或数字组成，是输出 YES，否则 NO。', output: 'YES 或 NO。', explanation: 'abc123 输出 YES；a_b 含有下划线，输出 NO。' },
    { key: 'COUNT-DIGITS', title: '统计数字字符个数', difficulty: 18, body: '输出字符串中数字字符 0–9 的个数。', output: '一个整数。', explanation: 'abc123 中有 3 个数字字符。' },
    { key: 'COUNT-LETTERS', title: '统计字母字符个数', difficulty: 18, body: '输出字符串中英文字母（大小写）的个数。', output: '一个整数。', explanation: 'Hello9 中有 5 个字母。' },
  ],
  tests: clsTests,
  code: mode => ({
    py: `MODE = ${mode}\ns = input().strip()\nif MODE == 0: print('YES' if s.isdigit() else 'NO')\nelif MODE == 1: print('YES' if s.isalpha() else 'NO')\nelif MODE == 2: print('YES' if s.isalnum() else 'NO')\nelif MODE == 3: print(sum(c.isdigit() for c in s))\nelse: print(sum(c.isalpha() for c in s))\n`,
    c: String.raw`#include <stdio.h>
#include <ctype.h>
#include <string.h>
int main(void) {
    char s[100005]; int mode = ${mode}; if (scanf("%s", s) != 1) return 0;
    int len = strlen(s), cnt = 0, ok = 1;
    if (mode == 0) { for (int i = 0; i < len; i++) if (!isdigit((unsigned char)s[i])) ok = 0; printf("%s\n", ok && len ? "YES" : "NO"); }
    else if (mode == 1) { for (int i = 0; i < len; i++) if (!isalpha((unsigned char)s[i])) ok = 0; printf("%s\n", ok && len ? "YES" : "NO"); }
    else if (mode == 2) { for (int i = 0; i < len; i++) if (!isalnum((unsigned char)s[i])) ok = 0; printf("%s\n", ok && len ? "YES" : "NO"); }
    else if (mode == 3) { for (int i = 0; i < len; i++) if (isdigit((unsigned char)s[i])) cnt++; printf("%d\n", cnt); }
    else { for (int i = 0; i < len; i++) if (isalpha((unsigned char)s[i])) cnt++; printf("%d\n", cnt); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    string s; int mode = ${mode}; if (!(cin >> s)) return 0;
    if (mode == 0) cout << (all_of(s.begin(), s.end(), ::isdigit) ? "YES" : "NO") << '\n';
    else if (mode == 1) cout << (all_of(s.begin(), s.end(), ::isalpha) ? "YES" : "NO") << '\n';
    else if (mode == 2) cout << (all_of(s.begin(), s.end(), ::isalnum) ? "YES" : "NO") << '\n';
    else if (mode == 3) cout << count_if(s.begin(), s.end(), ::isdigit) << '\n';
    else cout << count_if(s.begin(), s.end(), ::isalpha) << '\n';
    return 0;
}`,
  }),
});

/* ② 基础格式校验 */
const fmtTests = mode => ({
  0: ['abc', '_x1', '1abc', 'a-b', 'A_9', 'if'],
  1: ['1aF', '0', 'GG', '1234567890abcdef', '12z', 'ABCDEF'],
  2: ['1010', '102', '0', '1111', 'abc', '010'],
  3: ['192.168.1.1', '0.0.0.0', '255.255.255.255', '256.1.1.1', '1.2.3', '01.2.3.4'],
  4: ['00:00', '23:59', '24:00', '12:60', '9:30', '07:08'],
}[mode].map(tok));
const formats = group({
  prefix: 'REGEX', kind: '格式校验', basic: '1 ≤ 字符串长度 ≤ 20', full: '1 ≤ 字符串长度 ≤ 1000',
  input: '一行一个字符串 s（不含空白）。', output: '符合格式输出 YES，否则 NO。',
  hint: '逐字符检查长度、字符集与各段取值范围；注意 IP 各段不能有前导零（0 本身除外）。',
  variants: [
    { key: 'VALID-IDENT', title: '合法标识符', difficulty: 24, body: '判断 s 是否为合法 C 标识符：首字符是字母或下划线，其余字符是字母、数字或下划线。', output: 'YES 或 NO。', explanation: '_x1 与 abc 合法输出 YES；1abc 与 a-b 输出 NO。' },
    { key: 'VALID-HEX', title: '合法十六进制串', difficulty: 22, body: '判断 s 是否仅由十六进制数字 0–9、a–f、A–F 组成（长度至少 1）。', output: 'YES 或 NO。', explanation: '1aF 与 ABCDEF 输出 YES；GG 与 12z 输出 NO。' },
    { key: 'VALID-BINARY', title: '合法二进制串', difficulty: 20, body: '判断 s 是否仅由字符 0 和 1 组成（长度至少 1）。', output: 'YES 或 NO。', explanation: '1010 与 0 输出 YES；102 与 abc 输出 NO。' },
    { key: 'VALID-IPV4', title: '合法 IPv4 地址', difficulty: 36, score: 15, body: '判断 s 是否为合法 IPv4 点分十进制地址：恰好四段，每段是 0–255 的十进制数，且除 "0" 外不能有前导零。', output: 'YES 或 NO。', explanation: '192.168.1.1 与 0.0.0.0 输出 YES；256.1.1.1、1.2.3 与 01.2.3.4 输出 NO。' },
    { key: 'VALID-TIME', title: '合法 24 小时时间', difficulty: 28, body: '判断 s 是否为 HH:MM 形式的合法时间：恰好 5 个字符，前两位 00–23，冒号，后两位 00–59。', output: 'YES 或 NO。', explanation: '00:00 与 23:59 输出 YES；24:00、12:60 与 9:30 输出 NO。' },
  ],
  tests: fmtTests,
  code: mode => ({
    py: `MODE = ${mode}\ns = input().strip()\nif MODE == 0: ok = len(s) >= 1 and (s[0].isalpha() or s[0] == '_') and all(c.isalnum() or c == '_' for c in s[1:])\nelif MODE == 1: ok = len(s) >= 1 and all(c in '0123456789abcdefABCDEF' for c in s)\nelif MODE == 2: ok = len(s) >= 1 and all(c in '01' for c in s)\nelif MODE == 3:\n    parts = s.split('.')\n    ok = len(parts) == 4 and all(p.isdigit() and (p == '0' or p[0] != '0') and int(p) <= 255 for p in parts)\nelse:\n    ok = len(s) == 5 and s[2] == ':' and s[:2].isdigit() and s[3:].isdigit() and 0 <= int(s[:2]) <= 23 and 0 <= int(s[3:]) <= 59\nprint('YES' if ok else 'NO')\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <ctype.h>
int main(void) {
    char s[1005]; int mode = ${mode}; if (scanf("%s", s) != 1) return 0;
    int len = strlen(s), ok = 1;
    if (mode == 0) { if (!(isalpha((unsigned char)s[0]) || s[0] == '_')) ok = 0; for (int i = 1; i < len && ok; i++) if (!(isalnum((unsigned char)s[i]) || s[i] == '_')) ok = 0; }
    else if (mode == 1) { for (int i = 0; i < len && ok; i++) if (!isxdigit((unsigned char)s[i])) ok = 0; }
    else if (mode == 2) { for (int i = 0; i < len && ok; i++) if (s[i] != '0' && s[i] != '1') ok = 0; }
    else if (mode == 3) {
        int dots = 0, num = 0, digits = 0, partOk = 1;
        for (int i = 0; i <= len; i++) {
            if (i == len || s[i] == '.') {
                if (digits == 0 || num > 255 || (digits > 1 && s[i - digits] == '0')) partOk = 0;
                if (i < len) dots++;
                num = 0; digits = 0;
            } else if (isdigit((unsigned char)s[i])) { num = num * 10 + (s[i] - '0'); digits++; }
            else partOk = 0;
        }
        ok = partOk && dots == 3;
    } else {
        ok = len == 5 && s[2] == ':' && isdigit((unsigned char)s[0]) && isdigit((unsigned char)s[1]) && isdigit((unsigned char)s[3]) && isdigit((unsigned char)s[4]);
        if (ok) { int hh = (s[0] - '0') * 10 + (s[1] - '0'), mm = (s[3] - '0') * 10 + (s[4] - '0'); ok = hh <= 23 && mm <= 59; }
    }
    printf("%s\n", ok ? "YES" : "NO");
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    string s; int mode = ${mode}; if (!(cin >> s)) return 0; bool ok = true;
    if (mode == 0) { ok = !s.empty() && (isalpha((unsigned char)s[0]) || s[0] == '_'); for (int i = 1; i < (int)s.size() && ok; i++) ok = isalnum((unsigned char)s[i]) || s[i] == '_'; }
    else if (mode == 1) { ok = !s.empty() && all_of(s.begin(), s.end(), [](char c) { return isxdigit((unsigned char)c); }); }
    else if (mode == 2) { ok = !s.empty() && all_of(s.begin(), s.end(), [](char c) { return c == '0' || c == '1'; }); }
    else if (mode == 3) {
        vector<string> p; string cur;
        for (char c : s) { if (c == '.') { p.push_back(cur); cur.clear(); } else cur += c; }
        p.push_back(cur);
        if (p.size() != 4) ok = false;
        else for (auto &x : p) { if (x.empty() || !all_of(x.begin(), x.end(), ::isdigit) || (x.size() > 1 && x[0] == '0') || stoi(x) > 255) ok = false; }
    } else {
        ok = s.size() == 5 && s[2] == ':' && isdigit((unsigned char)s[0]) && isdigit((unsigned char)s[1]) && isdigit((unsigned char)s[3]) && isdigit((unsigned char)s[4]);
        if (ok) { int hh = (s[0] - '0') * 10 + (s[1] - '0'), mm = (s[3] - '0') * 10 + (s[4] - '0'); ok = hh <= 23 && mm <= 59; }
    }
    cout << (ok ? "YES" : "NO") << '\n';
    return 0;
}`,
  }),
});

/* ③ 文本变换与统计 */
const transformTests = mode => ({
  0: ['a1b2c3', 'no digits here', '12345', 'x9', 'hello 2026 world', 'A1B2'],
  1: ['a   b   c', '  hello   world  ', 'single', 'a b', 'x     y', 'many   spaces   here'],
  2: ['hello world', 'AEIOU', 'bcdfg', 'Programming', 'a1e2i3', 'xyz'],
  3: ['a12b3', 'no numbers', '1 2 3', 'x001y20', 'abc', '99abc100'],
  4: ['camelCase', 'helloWorldAgain', 'simple', 'ABC', 'aB', 'test123Case'],
}[mode].map(tok));
const transforms = group({
  prefix: 'REGEX', kind: '文本变换', basic: '1 ≤ 行长 ≤ 30', full: '1 ≤ 行长 ≤ 100000',
  input: '一行字符串 s（可含空格，不含换行）。', output: '见题目描述。',
  hint: '用正则替换或循环扫描：删除类操作一边读一边写，空白压缩要跳过连续空白并去掉首尾。',
  variants: [
    { key: 'REMOVE-DIGITS', title: '删除所有数字', difficulty: 18, body: '删除字符串中的所有数字字符 0–9，输出剩余内容（可能为空行）。', output: '一行字符串。', explanation: 'a1b2c3 删除数字后输出 abc。' },
    { key: 'COLLAPSE-SPACES', title: '压缩空白', difficulty: 24, body: '把字符串中连续的空格/制表符压缩为一个空格，并去掉首尾空白后输出。', output: '一行字符串。', explanation: 'a   b   c 输出 a b c；多个空格与边界空白都被处理。' },
    { key: 'REMOVE-VOWELS', title: '删除元音字母', difficulty: 22, body: '删除所有元音字母 a、e、i、o、u（不区分大小写），输出剩余内容。', output: '一行字符串。', explanation: 'hello world 输出 hll wrld。' },
    { key: 'SUM-NUMBERS', title: '提取并求整数和', difficulty: 30, body: '把字符串中每一段连续数字字符看作一个非负整数（可含前导零），输出它们的和；没有数字输出 0。', output: '一个整数。', explanation: 'a12b3 中数字段为 12 与 3，和为 15。' },
    { key: 'CAMEL-TO-SNAKE', title: '驼峰转下划线', difficulty: 28, body: '把驼峰命名（字母与数字组成）转成小写加下划线：大写字母前加下划线并转小写，首字符若为大写不加前导下划线。', output: '一行转换后的字符串。', explanation: 'camelCase 输出 camel_case；helloWorldAgain 输出 hello_world_again。' },
  ],
  tests: transformTests,
  code: mode => ({
    py: `import re, sys\nMODE = ${mode}\ns = sys.stdin.readline().rstrip('\\n')\nif MODE == 0: print(re.sub(r'[0-9]', '', s))\nelif MODE == 1: print(re.sub(r'\\s+', ' ', s).strip())\nelif MODE == 2: print(re.sub(r'[aeiouAEIOU]', '', s))\nelif MODE == 3: print(sum(int(x) for x in re.findall(r'[0-9]+', s)))\nelse:\n    out = []\n    for i, c in enumerate(s):\n        if c.isupper():\n            if i > 0: out.append('_')\n            out.append(c.lower())\n        else: out.append(c)\n    print(''.join(out))\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <ctype.h>
int main(void) {
    char s[100005]; int mode = ${mode}; if (!fgets(s, sizeof(s), stdin)) return 0;
    s[strcspn(s, "\r\n")] = 0; int len = strlen(s);
    if (mode == 0) { char *w = s; for (char *p = s; *p; p++) if (!isdigit((unsigned char)*p)) *w++ = *p; *w = 0; printf("%s\n", s); }
    else if (mode == 1) {
        char out[100005]; int k = 0, i = 0;
        while (i < len) { if (isspace((unsigned char)s[i])) { while (i < len && isspace((unsigned char)s[i])) i++; if (k > 0 && i < len) out[k++] = ' '; } else out[k++] = s[i++]; }
        out[k] = 0; printf("%s\n", out);
    } else if (mode == 2) {
        char *w = s; for (char *p = s; *p; p++) { char c = (char)tolower((unsigned char)*p); if (c != 'a' && c != 'e' && c != 'i' && c != 'o' && c != 'u') *w++ = *p; } *w = 0; printf("%s\n", s);
    } else if (mode == 3) {
        long long sum = 0, cur = 0; int have = 0;
        for (int i = 0; i < len; i++) { if (isdigit((unsigned char)s[i])) { cur = cur * 10 + (s[i] - '0'); have = 1; } else if (have) { sum += cur; cur = 0; have = 0; } }
        if (have) sum += cur; printf("%lld\n", sum);
    } else {
        for (int i = 0; i < len; i++) { if (isupper((unsigned char)s[i])) { if (i > 0) putchar('_'); putchar(tolower((unsigned char)s[i])); } else putchar(s[i]); }
        putchar('\n');
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    string s; int mode = ${mode}; if (!getline(cin, s)) return 0;
    if (!s.empty() && s.back() == '\r') s.pop_back();
    if (mode == 0) { string t; for (char c : s) if (!isdigit((unsigned char)c)) t += c; cout << t << '\n'; }
    else if (mode == 1) {
        string t; bool space = false; for (char c : s) { if (isspace((unsigned char)c)) { if (!t.empty()) space = true; } else { if (space) t += ' '; t += c; space = false; } } cout << t << '\n';
    } else if (mode == 2) { string t; for (char c : s) { char l = (char)tolower((unsigned char)c); if (l != 'a' && l != 'e' && l != 'i' && l != 'o' && l != 'u') t += c; } cout << t << '\n'; }
    else if (mode == 3) { long long sum = 0, cur = 0; bool have = false; for (char c : s) { if (isdigit((unsigned char)c)) { cur = cur * 10 + (c - '0'); have = true; } else if (have) { sum += cur; cur = 0; have = false; } } if (have) sum += cur; cout << sum << '\n'; }
    else { string t; for (size_t i = 0; i < s.size(); i++) { char c = s[i]; if (isupper((unsigned char)c)) { if (i > 0) t += '_'; t += (char)tolower((unsigned char)c); } else t += c; } cout << t << '\n'; }
    return 0;
}`,
  }),
});

/* ④ 锚点与子串计数 */
const anchorTests = mode => {
  if (mode === 0) return ['hello he lo', 'abc a c', 'abc a b', 'test t st', 'a a a', 'banana ba na'].map(tok);
  if (mode === 1) return ['abababa aba', 'aaaa aa', 'hello ll', 'abc d', 'mississippi issi', 'aaaaa a'].map(tok);
  if (mode === 2) return ['abababa aba', 'aaaa aa', 'hello ll', 'abc d', 'mississippi issi', 'aaaaa a'].map(tok);
  if (mode === 3) return ['he hello', 'hello he', 'abc abc', 'a b', 'pre prefix', 'x yz'].map(tok);
  return ['lo hello', 'he hello', 'abc abc', 'a b', 'fix prefix', 'x yz'].map(tok);
};
const anchors = group({
  prefix: 'REGEX', kind: '锚点与子串', basic: '1 ≤ 串长 ≤ 30', full: '1 ≤ 串长 ≤ 100000',
  input: '一行两到三个字符串（空格分隔，不含空白）。', output: '见题目描述。',
  hint: '前缀用 ^ 锚定、后缀用 $ 锚定；统计子串出现次数时从每个位置尝试匹配，是否重叠决定下一次起点移动 1 还是 len(p)。',
  variants: [
    { key: 'STARTS-ENDS', title: '同时匹配开头与结尾', difficulty: 26, body: '输入 s、a、b 三个字符串，判断 s 是否以 a 开头且以 b 结尾，是输出 YES，否则 NO。', output: 'YES 或 NO。', explanation: 'hello 以 he 开头、以 lo 结尾，输出 YES；abc 以 a 开头但不以 b 结尾，输出 NO。' },
    { key: 'COUNT-SUBSTR', title: '不重叠子串计数', difficulty: 28, body: '输入 s 与 p，统计 p 在 s 中作为不重叠子串出现的次数（p 非空）。', output: '一个整数。', explanation: 'aaaa 中不重叠子串 aa 出现 2 次；abababa 中 aba 不重叠出现 2 次（位置 0 与 4）。' },
    { key: 'COUNT-OVERLAP', title: '可重叠子串计数', difficulty: 30, body: '输入 s 与 p，统计 p 在 s 中作为子串出现的次数（允许重叠，p 非空）。', output: '一个整数。', explanation: 'aaaa 中 aa 可重叠出现 3 次（位置 0、1、2）。' },
    { key: 'IS-PREFIX', title: '判断前缀', difficulty: 20, body: '输入 a 与 b，判断 a 是否为 b 的前缀（a 等于 b 也算），是输出 YES，否则 NO。', output: 'YES 或 NO。', explanation: 'he 是 hello 的前缀输出 YES；hello 不是 he 的前缀输出 NO。' },
    { key: 'IS-SUFFIX', title: '判断后缀', difficulty: 20, body: '输入 a 与 b，判断 a 是否为 b 的后缀（a 等于 b 也算），是输出 YES，否则 NO。', output: 'YES 或 NO。', explanation: 'lo 是 hello 的后缀输出 YES；he 不是 hello 的后缀输出 NO。' },
  ],
  tests: anchorTests,
  code: mode => ({
    py: `MODE = ${mode}\nparts = input().split()\nif MODE == 0:\n    s, a, b = parts; print('YES' if s.startswith(a) and s.endswith(b) else 'NO')\nelif MODE == 1 or MODE == 2:\n    s, p = parts; cnt = 0; i = 0\n    while i <= len(s) - len(p):\n        if s.startswith(p, i): cnt += 1; i += len(p) if MODE == 1 else 1\n        else: i += 1\n    print(cnt)\nelif MODE == 3:\n    a, b = parts; print('YES' if b.startswith(a) else 'NO')\nelse:\n    a, b = parts; print('YES' if b.endswith(a) else 'NO')\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
int main(void) {
    char a[100005], b[100005], c[100005]; int mode = ${mode};
    if (mode == 0) {
        if (scanf("%s %s %s", a, b, c) != 3) return 0;
        int la = strlen(a), lb = strlen(b), lc = strlen(c);
        int ok = lb <= la && strncmp(a, b, lb) == 0 && lc <= la && strcmp(a + la - lc, c) == 0;
        printf("%s\n", ok ? "YES" : "NO");
    } else if (mode == 1 || mode == 2) {
        if (scanf("%s %s", a, b) != 2) return 0;
        int la = strlen(a), lb = strlen(b), cnt = 0, i = 0;
        while (i + lb <= la) { if (strncmp(a + i, b, lb) == 0) { cnt++; i += mode == 1 ? lb : 1; } else i++; }
        printf("%d\n", cnt);
    } else {
        if (scanf("%s %s", a, b) != 2) return 0;
        int la = strlen(a), lb = strlen(b), ok;
        if (mode == 3) ok = la <= lb && strncmp(a, b, la) == 0;
        else ok = la <= lb && strcmp(b + lb - la, a) == 0;
        printf("%s\n", ok ? "YES" : "NO");
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string a, b, c;
    if (mode == 0) { cin >> a >> b >> c; bool ok = a.rfind(b, 0) == 0 && a.size() >= c.size() && a.compare(a.size() - c.size(), c.size(), c) == 0; cout << (ok ? "YES" : "NO") << '\n'; }
    else if (mode == 1 || mode == 2) {
        cin >> a >> b; int cnt = 0; size_t i = 0;
        while (i + b.size() <= a.size()) { if (a.compare(i, b.size(), b) == 0) { cnt++; i += mode == 1 ? b.size() : 1; } else i++; }
        cout << cnt << '\n';
    } else {
        cin >> a >> b; bool ok = mode == 3 ? (a.size() <= b.size() && b.rfind(a, 0) == 0) : (a.size() <= b.size() && b.compare(b.size() - a.size(), a.size(), a) == 0);
        cout << (ok ? "YES" : "NO") << '\n';
    }
    return 0;
}`,
  }),
});

/* ⑤ 文本解析 */
const parseTests = mode => ({
  0: ['a12b3', 'no digits', 'x001y20', '1 22 333', 'abc', 'a0b00'],
  1: ['hello world', 'abc123def', '!!!', 'one', 'a b c d', '12345'],
  2: ['host 2 host=localhost port=80', 'port 2 host=localhost port=80', 'missing 2 a=1 b=2', 'a 1 b=2', 'name 2 name=alice name=bob', 'x 3 y=1 x=42 z=3'],
  3: ['4 INFO ERROR WARN ERROR', '1 ERROR', '3 INFO WARN DEBUG', '5 ERROR ERROR ERROR ERROR ERROR', '2 ERROR INFO', '3 warn error ERROR'],
  4: ['a,b,c', 'a', 'a,b,c,d,e', 'a,,c', 'a,b', 'x'],
}[mode].map(tok));
const parsing = group({
  prefix: 'REGEX', kind: '文本解析', basic: '1 ≤ 行长 ≤ 50', full: '1 ≤ 数据量 ≤ 2000',
  input: '见题目描述。', output: '见题目描述。',
  hint: '先明确 token 的推导规则（最长数字段、连续字母、key=value），再线性扫描；注意空段与缺失键。',
  variants: [
    { key: 'EXTRACT-NUMBERS', title: '提取全部整数段', difficulty: 28, body: '输入一行文本，按出现顺序提取所有连续数字段（保留前导零），用空格分隔输出；没有数字输出 EMPTY。', input: '一行字符串。', output: '一行数字段或 EMPTY。', explanation: 'a12b3 提取为 12 3；x001y20 提取为 001 20。' },
    { key: 'COUNT-WORDS', title: '统计英文单词数', difficulty: 26, body: '输入一行文本，单词定义为连续英文字母串（大小写均可）；输出单词个数。', input: '一行字符串。', output: '一个整数。', explanation: 'abc123def 中数字分隔出 abc 与 def 两个单词，输出 2。' },
    { key: 'CONFIG-VALUE', title: '读取配置项', difficulty: 30, body: '输入由空白分隔的 token：第一个是待查键 key，第二个是整数 n，接下来 n 个 token 均为 k=v 形式。输出第一个键等于 key 的值（等号后的部分）；若不存在输出 MISSING。', input: '一行若干个 token。', output: '一个字符串或 MISSING。', explanation: 'key 为 host、配置含 host=localhost 时输出 localhost；找不到键输出 MISSING。' },
    { key: 'LOG-ERRORS', title: '统计 ERROR 日志', difficulty: 22, body: '输入若干个空白分隔的日志级别 token：第一个是整数 n，接下来 n 个 token；统计其中严格等于 ERROR 的个数。', input: '一行：n 与 n 个级别 token。', output: '一个整数。', explanation: '4 INFO ERROR WARN ERROR 中 ERROR 出现 2 次。' },
    { key: 'CSV-FIELDS', title: 'CSV 字段计数', difficulty: 20, body: '输入一个不含空白的 CSV 行（逗号分隔），输出字段个数（允许空字段，例如 a,,c 有 3 个字段）。', input: '一行字符串（不含空白）。', output: '一个整数。', explanation: 'a,b,c 有 3 个字段；a,,c 也有 3 个字段；a 只有 1 个。' },
  ],
  tests: parseTests,
  code: mode => ({
    py: `import re, sys\nMODE = ${mode}\nline = sys.stdin.readline().rstrip('\\n')\nif MODE == 0:\n    nums = re.findall(r'[0-9]+', line); print(' '.join(nums) if nums else 'EMPTY')\nelif MODE == 1: print(len(re.findall(r'[A-Za-z]+', line)))\nelif MODE == 4: print(line.count(',') + 1)\nelse:\n    t = line.split()\n    if MODE == 2:\n        key = t[0]; n = int(t[1]); ans = 'MISSING'\n        for item in t[2:2 + n]:\n            k, _, v = item.partition('=')\n            if k == key: ans = v; break\n        print(ans)\n    else:\n        n = int(t[0]); print(sum(1 for x in t[1:1 + n] if x == 'ERROR'))\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <ctype.h>
int main(void) {
    int mode = ${mode};
    if (mode == 0 || mode == 1 || mode == 4) {
        char s[100005]; if (!fgets(s, sizeof(s), stdin)) return 0; s[strcspn(s, "\r\n")] = 0; int len = strlen(s);
        if (mode == 4) { int cnt = 0; for (int i = 0; i < len; i++) if (s[i] == ',') cnt++; printf("%d\n", cnt + 1); }
        else if (mode == 0) {
            int i = 0, first = 1;
            while (i < len) { if (isdigit((unsigned char)s[i])) { int j = i; while (j < len && isdigit((unsigned char)s[j])) j++; if (!first) putchar(' '); for (int k = i; k < j; k++) putchar(s[k]); first = 0; i = j; } else i++; }
            if (first) printf("EMPTY"); printf("\n");
        } else {
            int cnt = 0, in = 0; for (int i = 0; i < len; i++) { if (isalpha((unsigned char)s[i])) { if (!in) cnt++; in = 1; } else in = 0; } printf("%d\n", cnt);
        }
    } else {
        char key[256], tok[512]; int n;
        if (mode == 2) { if (scanf("%255s %d", key, &n) != 2) return 0; int found = 0; for (int i = 0; i < n; i++) { scanf("%511s", tok); if (found) continue; char *eq = strchr(tok, '='); if (eq && (size_t)(eq - tok) == strlen(key) && strncmp(tok, key, eq - tok) == 0) { printf("%s\n", eq + 1); found = 1; } } if (!found) printf("MISSING\n"); }
        else { if (scanf("%d", &n) != 1) return 0; int cnt = 0; for (int i = 0; i < n; i++) { scanf("%511s", tok); if (strcmp(tok, "ERROR") == 0) cnt++; } printf("%d\n", cnt); }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string line;
    if (mode == 0 || mode == 1 || mode == 4) {
        if (!getline(cin, line)) return 0; if (!line.empty() && line.back() == '\r') line.pop_back();
        if (mode == 4) { cout << count(line.begin(), line.end(), ',') + 1 << '\n'; }
        else if (mode == 0) { bool first = true; for (size_t i = 0; i < line.size();) { if (isdigit((unsigned char)line[i])) { size_t j = i; while (j < line.size() && isdigit((unsigned char)line[j])) j++; if (!first) cout << ' '; cout << line.substr(i, j - i); first = false; i = j; } else i++; } if (first) cout << "EMPTY"; cout << '\n'; }
        else { int cnt = 0; bool in = false; for (char c : line) { if (isalpha((unsigned char)c)) { if (!in) cnt++; in = true; } else in = false; } cout << cnt << '\n'; }
    } else if (mode == 2) {
        string key, tok; int n; cin >> key >> n; bool found = false;
        for (int i = 0; i < n; i++) { cin >> tok; auto pos = tok.find('='); if (!found && pos != string::npos && tok.substr(0, pos) == key) { cout << tok.substr(pos + 1) << '\n'; found = true; } }
        if (!found) cout << "MISSING\n";
    } else {
        int n; cin >> n; string tok; int cnt = 0; for (int i = 0; i < n; i++) { cin >> tok; if (tok == "ERROR") cnt++; } cout << cnt << '\n';
    }
    return 0;
}`,
  }),
});

/* ⑥ 常见格式校验 */
const valTests = mode => ({
  0: ['user@example.com', 'a.b@sub.domain.org', 'bad@', '@x.com', 'no-at.com', 'user@domain'],
  1: ['13800138000', '19912345678', '12800138000', '1380013800', '138001380000', '1380013800a'],
  2: ['2024-02-29', '2023-02-29', '2024-13-01', '2000-02-29', '2024-1-1', '2024-12-31'],
  3: ['123', '-12.5', '0.50', '.5', '12.', '12.345'],
  4: ['#A1b2C3', '#ffffff', '#fff', 'A1B2C3', '#12345G', '#000000'],
}[mode].map(tok));
const validators = group({
  prefix: 'REGEX', kind: '格式校验', basic: '1 ≤ 字符串长度 ≤ 30', full: '1 ≤ 字符串长度 ≤ 1000',
  input: '一行一个字符串 s（不含空白）。', output: '符合格式输出 YES，否则 NO。',
  hint: '逐段验证并注意锚点：整串必须匹配（开头到结尾），不能只匹配其中一部分；日期注意闰年，金额注意小数点两侧。',
  variants: [
    { key: 'VALID-EMAIL', title: '邮箱格式校验', difficulty: 38, score: 15, body: '简单邮箱校验：恰好一个 @；local 非空且只含字母、数字、点、下划线、连字符；domain 非空、只含字母数字点与连字符、至少含一个点、不以点开头或结尾、不含连续点，且最后一段（顶级域）至少 2 个字母。', output: 'YES 或 NO。', explanation: 'user@example.com 输出 YES；no-at.com、bad@ 与 user@domain 输出 NO。' },
    { key: 'VALID-PHONE', title: '手机号格式校验', difficulty: 24, body: '判断 s 是否为中国大陆手机号格式：恰好 11 位数字，第一位是 1，第二位是 3–9。', output: 'YES 或 NO。', explanation: '13800138000 输出 YES；12800138000 第二位为 2 输出 NO。' },
    { key: 'VALID-DATE', title: 'YYYY-MM-DD 日期校验', difficulty: 36, score: 15, body: '判断 s 是否为合法日期：严格 YYYY-MM-DD（共 10 个字符，4 位年-2 位月-2 位日），月份 01–12，日期在当月范围内，闰年 2 月有 29 天。', output: 'YES 或 NO。', explanation: '2024-02-29 是闰年合法日期输出 YES；2023-02-29 与 2024-1-1 输出 NO。' },
    { key: 'VALID-AMOUNT', title: '金额格式校验', difficulty: 30, body: '判断 s 是否为合法十进制金额：可选一个负号；至少 1 位数字；可选小数部分，小数点后恰好 1–2 位数字；不允许加号、前导小数点或末尾悬空小数点。', output: 'YES 或 NO。', explanation: '123、-12.5 与 0.50 输出 YES；.5、12. 与 12.345 输出 NO。' },
    { key: 'VALID-COLOR', title: '#RRGGBB 颜色校验', difficulty: 22, body: '判断 s 是否为合法的 6 位十六进制颜色值：以 # 开头，后跟恰好 6 个十六进制字符（0–9、a–f、A–F）。', output: 'YES 或 NO。', explanation: '#A1b2C3 与 #ffffff 输出 YES；#fff 与 #12345G 输出 NO。' },
  ],
  tests: valTests,
  code: mode => ({
    py: `import re, datetime\nMODE = ${mode}\ns = input().strip()\nif MODE == 0:\n    ok = bool(re.fullmatch(r'[A-Za-z0-9._-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}', s)) and s.count('@') == 1 and '..' not in s\n    if ok:\n        dom = s.split('@')[1]\n        ok = all(seg and not seg.startswith('-') and not seg.endswith('-') for seg in dom.split('.'))\nelif MODE == 1: ok = bool(re.fullmatch(r'1[3-9][0-9]{9}', s))\nelif MODE == 2:\n    ok = bool(re.fullmatch(r'\\d{4}-\\d{2}-\\d{2}', s))\n    if ok:\n        try: datetime.date(int(s[0:4]), int(s[5:7]), int(s[8:10]))\n        except ValueError: ok = False\nelif MODE == 3: ok = bool(re.fullmatch(r'-?[0-9]+(\\.[0-9]{1,2})?', s))\nelse: ok = bool(re.fullmatch(r'#[0-9a-fA-F]{6}', s))\nprint('YES' if ok else 'NO')\n`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <ctype.h>
#include <stdlib.h>
int validEmail(const char *s) {
    int at = -1, len = strlen(s);
    for (int i = 0; i < len; i++) if (s[i] == '@') { if (at >= 0) return 0; at = i; }
    if (at <= 0 || at == len - 1) return 0;
    for (int i = 0; i < at; i++) { char c = s[i]; if (!(isalnum((unsigned char)c) || c == '.' || c == '_' || c == '-')) return 0; }
    const char *dom = s + at + 1; int dl = len - at - 1; if (dom[0] == '.' || dom[dl - 1] == '.') return 0;
    int dots = 0;
    for (int i = 0; i < dl; i++) { char c = dom[i]; if (c == '.') { dots++; if (i == 0 || dom[i + 1] == '.') return 0; } else if (!(isalnum((unsigned char)c) || c == '-')) return 0; }
    if (dots < 1) return 0;
    const char *last = strrchr(dom, '.') + 1; int ll = strlen(last); if (ll < 2) return 0;
    for (int i = 0; i < ll; i++) if (!isalpha((unsigned char)last[i])) return 0;
    return 1;
}
int main(void) {
    char s[1005]; int mode = ${mode}; if (scanf("%s", s) != 1) return 0; int len = strlen(s), ok = 1;
    if (mode == 0) ok = validEmail(s);
    else if (mode == 1) { if (len != 11) ok = 0; if (ok && (s[0] != '1' || s[1] < '3' || s[1] > '9')) ok = 0; for (int i = 0; i < len && ok; i++) if (!isdigit((unsigned char)s[i])) ok = 0; }
    else if (mode == 2) {
        ok = len == 10 && s[4] == '-' && s[7] == '-';
        if (ok) { for (int i = 0; i < 10; i++) if (i != 4 && i != 7 && !isdigit((unsigned char)s[i])) ok = 0; }
        if (ok) {
            int y = atoi(s), m = (s[5] - '0') * 10 + (s[6] - '0'), d = (s[8] - '0') * 10 + (s[9] - '0');
            int dim = (m == 2) ? (((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) ? 29 : 28) : ((m == 4 || m == 6 || m == 9 || m == 11) ? 30 : 31);
            if (m < 1 || m > 12 || d < 1 || d > dim) ok = 0;
        }
    } else if (mode == 3) {
        int i = 0; if (s[0] == '-') i = 1; int start = i; while (s[i] && isdigit((unsigned char)s[i])) i++; if (i == start) ok = 0;
        if (ok && s[i] == '.') { i++; int frac = 0; while (s[i] && isdigit((unsigned char)s[i])) { i++; frac++; } if (frac < 1 || frac > 2) ok = 0; }
        if (ok && s[i] != 0) ok = 0;
    } else { ok = len == 7 && s[0] == '#'; if (ok) for (int i = 1; i < 7; i++) if (!isxdigit((unsigned char)s[i])) ok = 0; }
    printf("%s\n", ok ? "YES" : "NO");
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    string s; int mode = ${mode}; if (!(cin >> s)) return 0; bool ok = true;
    if (mode == 0) {
        int at = -1; for (int i = 0; i < (int)s.size(); i++) { if (s[i] == '@') { if (at >= 0) ok = false; at = i; } }
        if (at <= 0 || at == (int)s.size() - 1) ok = false;
        if (ok) {
            for (int i = 0; i < at; i++) if (!(isalnum((unsigned char)s[i]) || s[i] == '.' || s[i] == '_' || s[i] == '-')) ok = false;
            string dom = s.substr(at + 1);
            if (dom.front() == '.' || dom.back() == '.') ok = false;
            int dots = 0; for (int i = 0; i < (int)dom.size(); i++) { if (dom[i] == '.') { dots++; if (i == 0 || dom[i + 1] == '.') ok = false; } else if (!(isalnum((unsigned char)dom[i]) || dom[i] == '-')) ok = false; }
            if (dots < 1) ok = false;
            string tld = dom.substr(dom.rfind('.') + 1); if (tld.size() < 2 || !all_of(tld.begin(), tld.end(), ::isalpha)) ok = false;
        }
    } else if (mode == 1) {
        ok = regex_match(s, regex("1[3-9][0-9]{9}"));
    } else if (mode == 2) {
        ok = regex_match(s, regex("[0-9]{4}-[0-9]{2}-[0-9]{2}"));
        if (ok) { int y = stoi(s.substr(0, 4)), m = stoi(s.substr(5, 2)), d = stoi(s.substr(8, 2)); if (m < 1 || m > 12) ok = false; else { int dim = m == 2 ? (((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) ? 29 : 28) : ((m == 4 || m == 6 || m == 9 || m == 11) ? 30 : 31); if (d < 1 || d > dim) ok = false; } }
    } else if (mode == 3) ok = regex_match(s, regex("-?[0-9]+(\\.[0-9]{1,2})?"));
    else ok = regex_match(s, regex("#[0-9a-fA-F]{6}"));
    cout << (ok ? "YES" : "NO") << '\n';
    return 0;
}`,
  }),
});

export const QUESTIONS = [...classify, ...formats, ...transforms, ...anchors, ...parsing, ...validators];
