/**
 * 题库扩容 2028 · 专题五：字符串匹配与自动机（30 题）
 */
import { buildGroup, tok } from './extra-util.mjs';

export const TOPIC = {
  key: 'string-matching', name: '字符串匹配与自动机', icon: '🔤', level: '入门 → 进阶',
  description: '子串匹配、前缀函数与 Z 函数、回文半径、多模式匹配、字符串哈希、公共子串/子序列与滑动窗口。',
};

const pairs = [
  ['abababa', 'aba'], ['aaaaa', 'aa'], ['hello world', 'o w'], ['abcdef', 'gh'],
  ['abcabcabc', 'abcabc'], ['the quick brown fox', 'quick'],
];
const g1Tests = mode => {
  if (mode === 5) return [['abcdef','abcxyz'],['hello','hallo'],['abc','ab'],['aaaa','aaa'],['prefix','pre'],['xyz','xyzw']].map(([a,b]) => tok(`${a}\n${b}`));
  if (mode === 3) return [['abab','baba'],['abc','acb'],['aaaa','aaaa'],['hello','elloh'],['abcde','cdeab'],['12345','23451']].map(([a,b]) => tok(`${a}\n${b}`));
  if (mode === 4) return [['abcde','ace'],['abcde','aec'],['aaaa','aaa'],['hello','hlo'],['xyz','xyza'],['subsequence','sbt']].map(([a,b]) => tok(`${a}\n${b}`));
  return pairs.map(([a,b]) => tok(`${a}\n${b}`));
};
const g1 = buildGroup({
  prefix: 'SMAT', kind: '子串匹配基础', basic: '1 ≤ 串长 ≤ 30', full: '1 ≤ 串长 ≤ 500',
  input: '两行字符串（第一行主串 s，第二行模式串 p；具体以题目描述为准）。', output: '见题目描述。',
  hint: '逐位置比较或使用 KMP；计数不重叠时匹配成功后跳过整个模式长度，判断旋转用 b 是否为 a+a 的子串。',
  variants: [
    { key: 'COUNT-OVERLAP', title: '可重叠出现次数', difficulty: 22, body: '输入主串 s 与模式串 p（非空），输出 p 在 s 中可重叠出现的次数。', input: '第一行 s，第二行 p。', output: '一个整数。', explanation: 'aaaaa 中 aa 可重叠出现 4 次。' },
    { key: 'COUNT-NONOVERLAP', title: '不重叠出现次数', difficulty: 20, body: '输出 p 在 s 中不重叠出现的最大次数（从左到右匹配后跳过 |p| 个字符）。', input: '第一行 s，第二行 p。', output: '一个整数。', explanation: 'aaaaa 中 aa 不重叠出现 2 次。' },
    { key: 'FIRST-INDEX', title: '首次出现位置', difficulty: 18, body: '输出 p 在 s 中第一次出现的起始下标（从 0 开始），不存在输出 -1。', input: '第一行 s，第二行 p。', output: '一个整数。', explanation: 'abababa 中 aba 首次出现在下标 0。' },
    { key: 'IS-ROTATION', title: '循环移位判定', difficulty: 24, body: '输入字符串 a 和 b，判断 b 是否能由 a 循环移位得到（长度不同直接 NO），输出 YES 或 NO。', input: '第一行 a，第二行 b。', output: 'YES 或 NO。', explanation: 'abab 与 baba 互为循环移位，输出 YES。' },
    { key: 'IS-SUBSEQUENCE', title: '子序列判定', difficulty: 20, body: '输入字符串 s 与 p，判断 p 是否为 s 的子序列（不要求连续），输出 YES 或 NO。', input: '第一行 s，第二行 p。', output: 'YES 或 NO。', explanation: 'ace 是 abcde 的子序列，输出 YES；aec 不是。' },
    { key: 'LONGEST-COMMON-PREFIX', title: '最长公共前缀长度', difficulty: 16, body: '输入两个字符串 a、b，输出它们最长公共前缀的长度。', input: '第一行 a，第二行 b。', output: '一个整数。', explanation: 'abcdef 与 abcxyz 的最长公共前缀为 abc，长度 3。' },
  ],
  tests: g1Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
lines=sys.stdin.read().splitlines()
a=lines[0]; b=lines[1]
if MODE==0:
    cnt=i=0
    while True:
        j=a.find(b,i)
        if j<0: break
        cnt+=1; i=j+1
    print(cnt)
elif MODE==1:
    cnt=i=0
    while True:
        j=a.find(b,i)
        if j<0: break
        cnt+=1; i=j+len(b)
    print(cnt)
elif MODE==2: print(a.find(b))
elif MODE==3: print('YES' if len(a)==len(b) and b in a+a else 'NO')
elif MODE==4:
    j=0
    for c in a:
        if j<len(b) and c==b[j]: j+=1
    print('YES' if j==len(b) else 'NO')
else:
    k=0
    while k<len(a) and k<len(b) and a[k]==b[k]: k+=1
    print(k)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char a[20005], b[20005], dbl[40005];
static int findp(const char *s, const char *p, int from) {
    int n = (int)strlen(s), m = (int)strlen(p);
    for (int i = from; i + m <= n; i++) if (strncmp(s + i, p, m) == 0) return i;
    return -1;
}
int main(void) {
    int mode = ${mode}; if (!fgets(a, sizeof(a), stdin)) return 0;
    int na = (int)strlen(a); while (na > 0 && (a[na - 1] == '\n' || a[na - 1] == '\r')) a[--na] = 0;
    if (!fgets(b, sizeof(b), stdin)) return 0;
    int nb = (int)strlen(b); while (nb > 0 && (b[nb - 1] == '\n' || b[nb - 1] == '\r')) b[--nb] = 0;
    if (mode == 0) { int cnt = 0, pos = 0, j; while ((j = findp(a, b, pos)) >= 0) { cnt++; pos = j + 1; } printf("%d\n", cnt); }
    else if (mode == 1) { int cnt = 0, pos = 0, j; while ((j = findp(a, b, pos)) >= 0) { cnt++; pos = j + nb; } printf("%d\n", cnt); }
    else if (mode == 2) printf("%d\n", findp(a, b, 0));
    else if (mode == 3) {
        if (na != nb) { printf("NO\n"); return 0; }
        strcpy(dbl, a); strcat(dbl, a); printf("%s\n", findp(dbl, b, 0) >= 0 ? "YES" : "NO");
    } else if (mode == 4) {
        int j = 0; for (int i = 0; i < na && j < nb; i++) if (a[i] == b[j]) j++;
        printf("%s\n", j == nb ? "YES" : "NO");
    } else {
        int k = 0; while (k < na && k < nb && a[k] == b[k]) k++; printf("%d\n", k);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string a, b; if (!getline(cin, a)) return 0; if (!getline(cin, b)) return 0;
    auto trim = [](string &s) { while (!s.empty() && (s.back() == '\r' || s.back() == '\n')) s.pop_back(); };
    trim(a); trim(b);
    int na = a.size(), nb = b.size();
    if (mode == 0) { int cnt = 0, pos = 0; while (true) { size_t j = a.find(b, pos); if (j == string::npos) break; cnt++; pos = (int)j + 1; } cout << cnt << '\n'; }
    else if (mode == 1) { int cnt = 0, pos = 0; while (true) { size_t j = a.find(b, pos); if (j == string::npos) break; cnt++; pos = (int)j + nb; } cout << cnt << '\n'; }
    else if (mode == 2) { size_t j = a.find(b); cout << (j == string::npos ? -1 : (int)j) << '\n'; }
    else if (mode == 3) cout << (na == nb && (a + a).find(b) != string::npos ? "YES" : "NO") << '\n';
    else if (mode == 4) { int j = 0; for (char c : a) if (j < nb && c == b[j]) j++; cout << (j == nb ? "YES" : "NO") << '\n'; }
    else { int k = 0; while (k < na && k < nb && a[k] == b[k]) k++; cout << k << '\n'; }
    return 0;
}`,
  }),
});

const g2Strs = ['a', 'aaaa', 'ababab', 'abcab', 'aaaaa', 'abacaba'];
const g2Tests = mode => {
  const long = 'ab' .repeat(30) + 'a';
  const base = mode === 0 || mode === 1 ? ['a', 'aaaa', 'ababab', 'abcab', 'abcabcabc', 'abacaba',
    mode === 0 || mode === 1 ? long : 'x'] : g2Strs;
  return base.slice(0, 6).map(tok);
};
const g2 = buildGroup({
  prefix: 'SMAT', kind: '前缀函数与 Z 函数', basic: '1 ≤ |s| ≤ 20', full: '|s| ≤ 2000',
  input: '一行非空小写字母串 s。', output: '见题目描述。',
  hint: '前缀函数 pi[i] 为 s[0..i] 的最长真 border；Z[i] 为 s 与 s[i..] 的最长公共前缀；两者都能刻画所有 border 与周期。',
  variants: [
    { key: 'PREFIX-ARRAY', title: '前缀函数数组', difficulty: 28, body: '输出字符串 s 的前缀函数数组 pi[0..n−1]，以单个空格分隔。', output: 'n 个整数。', explanation: 'pi[0]=0；ababab 的 pi 为 0 0 1 2 3 4。' },
    { key: 'Z-ARRAY', title: 'Z 函数数组', difficulty: 30, body: '输出字符串 s 的 Z 数组 z[0..n−1]（z[i] 为 s 与 s[i..] 的最长公共前缀长度，规定 z[0]=0），以单个空格分隔。', output: 'n 个整数。', explanation: 'aaaa 的 Z 数组为 0 3 2 1。' },
    { key: 'SHORTEST-PERIOD', title: '最短周期长度', difficulty: 30, body: '求字符串 s 的最小正周期长度 p，使得 s 是某个长度为 p 的前缀重复若干次得到。', output: '一个整数。', explanation: 'ababab 的周期为 2；abacaba 的周期为 7。' },
    { key: 'COUNT-BORDERS', title: '真 border 数量', difficulty: 28, body: '统计 s 的非空真前缀同时是后缀的不同长度个数（不含整个串本身）。', output: '一个整数。', explanation: 'ababab 的真 border 为 abab、ab，共 2 个。' },
    { key: 'BORDER-SUM', title: '真 border 长度和', difficulty: 30, body: '计算 s 的所有非空真 border 长度之和。', output: '一个整数。', explanation: 'aaaa 的真 border 长度 1,2,3，和为 6。' },
    { key: 'DISTINCT-SUBSTRINGS', title: '不同子串个数', difficulty: 34, score: 12, body: '输出字符串 s 的不同非空子串数量。', output: '一个整数。', explanation: '不同子串数 = n(n+1)/2 − ∑pi[i]；aaaa 有 4 个不同子串。' },
  ],
  tests: g2Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
s=sys.stdin.readline().strip(); n=len(s)
if MODE==0 or MODE==2 or MODE==3 or MODE==4 or MODE==5:
    pi=[0]*n
    for i in range(1,n):
        j=pi[i-1]
        while j>0 and s[i]!=s[j]: j=pi[j-1]
        if s[i]==s[j]: j+=1
        pi[i]=j
    if MODE==0: print(' '.join(map(str,pi)))
    elif MODE==2:
        p=n-pi[-1]; print(p if n%p==0 else n)
    elif MODE==3:
        c=0; k=pi[-1]
        while k>0: c+=1; k=pi[k-1]
        print(c)
    elif MODE==4:
        tot=0; k=pi[-1]
        while k>0: tot+=k; k=pi[k-1]
        print(tot)
    else: print(n*(n+1)//2-sum(pi))
else:
    z=[0]*n; l=r=0
    for i in range(1,n):
        if i<=r: z[i]=min(r-i+1,z[i-l])
        while i+z[i]<n and s[z[i]]==s[i+z[i]]: z[i]+=1
        if i+z[i]-1>r: l=i; r=i+z[i]-1
    print(' '.join(map(str,z)))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char s[20005]; static int pi[20005], z[20005];
int main(void) {
    int mode = ${mode}; if (scanf("%20000s", s) != 1) return 0; int n = (int)strlen(s);
    if (mode == 1) {
        int l = 0, r = 0;
        for (int i = 1; i < n; i++) {
            if (i <= r) z[i] = z[i - l] < r - i + 1 ? z[i - l] : r - i + 1;
            while (i + z[i] < n && s[z[i]] == s[i + z[i]]) z[i]++;
            if (i + z[i] - 1 > r) { l = i; r = i + z[i] - 1; }
        }
        for (int i = 0; i < n; i++) printf("%d%c", z[i], i + 1 == n ? '\n' : ' ');
        return 0;
    }
    for (int i = 1; i < n; i++) {
        int j = pi[i - 1];
        while (j > 0 && s[i] != s[j]) j = pi[j - 1];
        if (s[i] == s[j]) j++;
        pi[i] = j;
    }
    if (mode == 0) { for (int i = 0; i < n; i++) printf("%d%c", pi[i], i + 1 == n ? '\n' : ' '); }
    else if (mode == 2) { int p = n - pi[n - 1]; printf("%d\n", n % p == 0 ? p : n); }
    else if (mode == 3) { int c = 0, k = pi[n - 1]; while (k > 0) { c++; k = pi[k - 1]; } printf("%d\n", c); }
    else if (mode == 4) { long long sum = 0; int k = pi[n - 1]; while (k > 0) { sum += k; k = pi[k - 1]; } printf("%lld\n", sum); }
    else { long long sum = 0; for (int i = 0; i < n; i++) sum += pi[i]; printf("%lld\n", (long long)n * (n + 1) / 2 - sum); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string s; if (!(cin >> s)) return 0; int n = s.size();
    if (mode == 1) {
        vector<int> z(n); int l = 0, r = 0;
        for (int i = 1; i < n; i++) {
            if (i <= r) z[i] = min(r - i + 1, z[i - l]);
            while (i + z[i] < n && s[z[i]] == s[i + z[i]]) z[i]++;
            if (i + z[i] - 1 > r) { l = i; r = i + z[i] - 1; }
        }
        for (int i = 0; i < n; i++) cout << z[i] << (i + 1 == n ? '\n' : ' ');
        return 0;
    }
    vector<int> pi(n);
    for (int i = 1; i < n; i++) {
        int j = pi[i - 1];
        while (j > 0 && s[i] != s[j]) j = pi[j - 1];
        if (s[i] == s[j]) j++;
        pi[i] = j;
    }
    if (mode == 0) { for (int i = 0; i < n; i++) cout << pi[i] << (i + 1 == n ? '\n' : ' '); }
    else if (mode == 2) { int p = n - pi[n - 1]; cout << (n % p == 0 ? p : n) << '\n'; }
    else if (mode == 3) { int c = 0, k = pi[n - 1]; while (k > 0) { c++; k = pi[k - 1]; } cout << c << '\n'; }
    else if (mode == 4) { long long sum = 0; int k = pi[n - 1]; while (k > 0) { sum += k; k = pi[k - 1]; } cout << sum << '\n'; }
    else { long long sum = 0; for (int x : pi) sum += x; cout << (long long)n * (n + 1) / 2 - sum << '\n'; }
    return 0;
}`,
  }),
});

const palStrs = ['abba', 'aaaa', 'abccba', 'abcd', 'racecar', 'aabbaa'];
const g3Tests = mode => palStrs.map(s => tok(s));
const g3 = buildGroup({
  prefix: 'SMAT', kind: '回文算法', basic: '1 ≤ |s| ≤ 20', full: '|s| ≤ 500',
  input: '一行非空小写字母串 s。', output: '一个整数。',
  hint: '枚举回文中心向两边扩展：奇数长度中心在字符上，偶数长度中心在字符间隙；统计总个数时每个半径都贡献一个回文。',
  variants: [
    { key: 'LONGEST-ODD', title: '最长奇回文长度', difficulty: 22, body: '输出字符串中最长奇数长度回文子串的长度。', explanation: 'racecar 的最长奇回文长度为 7。' },
    { key: 'LONGEST-EVEN', title: '最长偶回文长度', difficulty: 22, body: '输出字符串中最长偶数长度回文子串的长度（不存在输出 0）。', explanation: 'abba 的最长偶回文长度为 4。' },
    { key: 'LONGEST-OVERALL', title: '最长回文子串长度', difficulty: 24, body: '输出字符串中最长回文子串的长度（奇偶均可）。', explanation: 'aabbaa 的最长回文为整个串，长度 6。' },
    { key: 'COUNT-PAL-SUBSTR', title: '回文子串出现总数', difficulty: 28, body: '统计所有回文子串的出现次数之和（相同内容出现在不同位置分别计数）。', explanation: 'aa 有 3 个回文子串（两个 a 与一个 aa）。' },
    { key: 'LONGEST-PAL-PREFIX', title: '最长回文前缀', difficulty: 24, body: '输出字符串最长的回文前缀长度。', explanation: 'abba... 的前缀 abba 是回文，长度 4。' },
    { key: 'LONGEST-PAL-SUFFIX', title: '最长回文后缀', difficulty: 24, body: '输出字符串最长的回文后缀长度。', explanation: 'aabbaa 的后缀 aabbaa 本身是回文，长度 6。' },
  ],
  tests: g3Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
s=sys.stdin.readline().strip(); n=len(s)
def odd(c):
    k=0
    while c-k>=0 and c+k<n and s[c-k]==s[c+k]: k+=1
    return k
def even(c):
    k=0
    while c-k>=0 and c+k+1<n and s[c-k]==s[c+k+1]: k+=1
    return k
if MODE==0: print(max(2*odd(c)-1 for c in range(n)))
elif MODE==1: print(max(2*even(c) for c in range(n)))
elif MODE==2: print(max(max(2*odd(c)-1 for c in range(n)),max(2*even(c) for c in range(n))))
elif MODE==3: print(sum(odd(c) for c in range(n))+sum(even(c) for c in range(n)))
elif MODE==4:
    best=1
    for L in range(1,n+1):
        if s[:L]==s[:L][::-1]: best=L
    print(best)
else:
    best=1
    for L in range(1,n+1):
        if s[n-L:]==s[n-L:][::-1]: best=L
    print(best)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char s[20005];
int main(void) {
    int mode = ${mode}; if (scanf("%20000s", s) != 1) return 0; int n = (int)strlen(s);
    int bestOdd = 0, bestEven = 0; long long total = 0;
    for (int c = 0; c < n; c++) {
        int k = 0; while (c - k >= 0 && c + k < n && s[c - k] == s[c + k]) k++;
        bestOdd = k > bestOdd ? k : bestOdd; total += k;
    }
    for (int c = 0; c + 1 < n; c++) {
        int k = 0; while (c - k >= 0 && c + k + 1 < n && s[c - k] == s[c + k + 1]) k++;
        bestEven = k > bestEven ? k : bestEven; total += k;
    }
    if (mode == 0) printf("%d\n", 2 * bestOdd - 1);
    else if (mode == 1) printf("%d\n", 2 * bestEven);
    else if (mode == 2) { int a = 2 * bestOdd - 1, b = 2 * bestEven; printf("%d\n", a > b ? a : b); }
    else if (mode == 3) printf("%lld\n", total);
    else if (mode == 4) {
        int ans = 1; for (int L = 1; L <= n; L++) { int ok = 1; for (int i = 0; i < L / 2; i++) if (s[i] != s[L - 1 - i]) ok = 0; if (ok) ans = L; } printf("%d\n", ans);
    } else {
        int ans = 1; for (int L = 1; L <= n; L++) { int ok = 1; for (int i = 0; i < L / 2; i++) if (s[n - L + i] != s[n - 1 - i]) ok = 0; if (ok) ans = L; } printf("%d\n", ans);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string s; if (!(cin >> s)) return 0; int n = s.size();
    int bestOdd = 0, bestEven = 0; long long total = 0;
    for (int c = 0; c < n; c++) { int k = 0; while (c - k >= 0 && c + k < n && s[c - k] == s[c + k]) k++; bestOdd = max(bestOdd, k); total += k; }
    for (int c = 0; c + 1 < n; c++) { int k = 0; while (c - k >= 0 && c + k + 1 < n && s[c - k] == s[c + k + 1]) k++; bestEven = max(bestEven, k); total += k; }
    if (mode == 0) cout << 2 * bestOdd - 1 << '\n';
    else if (mode == 1) cout << 2 * bestEven << '\n';
    else if (mode == 2) cout << max(2 * bestOdd - 1, 2 * bestEven) << '\n';
    else if (mode == 3) cout << total << '\n';
    else if (mode == 4) { int ans = 1; for (int L = 1; L <= n; L++) { bool ok = true; for (int i = 0; i < L / 2; i++) if (s[i] != s[L - 1 - i]) ok = false; if (ok) ans = L; } cout << ans << '\n'; }
    else { int ans = 1; for (int L = 1; L <= n; L++) { bool ok = true; for (int i = 0; i < L / 2; i++) if (s[n - L + i] != s[n - 1 - i]) ok = false; if (ok) ans = L; } cout << ans << '\n'; }
    return 0;
}`,
  }),
});

const multiCases = [
  ['2\nhe\nshe\nushers'], ['3\nab\nbc\nabc\nabcabc'],
  ['2\nxyz\nxy\nxyxyxy'], ['3\ncat\nat\nc\nthecatsat'],
  ['2\na\nb\ncccc'], ['3\nfoo\nbar\nbaz\nfoobarfoobaz'],
];
const g4Tests = mode => multiCases.map(tok);
const g4 = buildGroup({
  prefix: 'SMAT', kind: '多模式匹配', basic: '模式数 ≤ 3，文本长度 ≤ 20', full: '模式数 ≤ 6，文本长度 ≤ 200',
  input: '第一行 m，接下来 m 行每行一个非空小写字母模式串，最后一行是文本串。', output: '见题目描述。',
  hint: '对每个模式在主串中扫描；若需同时处理多个模式可用 Trie/AC 自动机。统计出现次数时注意可重叠。',
  variants: [
    { key: 'MULTI-EXISTS', title: '是否存在任一模式', difficulty: 22, body: '判断至少一个模式串在文本中出现，输出 YES 或 NO。', output: 'YES 或 NO。', explanation: '模式 he、she 在 ushers 中出现，输出 YES。' },
    { key: 'MULTI-TOTAL-COUNT', title: '所有模式出现次数总和', difficulty: 26, body: '统计每个模式在文本中可重叠出现的次数，输出它们的总和。', output: '一个整数。', explanation: '对每个模式分别统计可重叠次数再相加。' },
    { key: 'MULTI-FIRST-POS', title: '最早匹配位置', difficulty: 24, body: '输出任意模式在文本中首次出现的起始下标（0 开始），没有匹配输出 -1。', output: '一个整数。', explanation: '多个模式匹配时取最早开始的。' },
    { key: 'MULTI-WHICH', title: '哪些模式出现', difficulty: 24, body: '输出所有出现过的模式编号（1 开始，按输入顺序升序，空格分隔）；都没有出现输出 NONE。', output: '一行编号或 NONE。', explanation: '输入 2 个模式，若第 1 个出现输出 1。' },
    { key: 'MULTI-LONGEST', title: '最长匹配模式', difficulty: 28, body: '输出出现过的模式中长度最长的那个模式串（长度相同取输入编号最小者）；都没有出现输出 NONE。', output: '模式串或 NONE。', explanation: '多个模式都出现时选最长的一个。' },
    { key: 'MULTI-START-COUNT', title: '出现位置去重计数', difficulty: 30, body: '统计文本中有多少个不同的起始下标 i，使得至少一个模式从 i 开始匹配。', output: '一个整数。', explanation: '多个模式在同一位置开始只算一次。' },
  ],
  tests: g4Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
lines=sys.stdin.read().splitlines(); m=int(lines[0]); pats=lines[1:1+m]; text=lines[1+m]
def occ(t,p):
    res=[]; i=0
    while True:
        j=t.find(p,i)
        if j<0: break
        res.append(j); i=j+1
    return res
if MODE==0: print('YES' if any(p in text for p in pats) else 'NO')
elif MODE==1: print(sum(len(occ(text,p)) for p in pats))
elif MODE==2:
    ans=[j for p in pats for j in occ(text,p)]; print(min(ans) if ans else -1)
elif MODE==3:
    ids=[str(i+1) for i,p in enumerate(pats) if p in text]; print(' '.join(ids) if ids else 'NONE')
elif MODE==4:
    best=None
    for i,p in enumerate(pats):
        if p in text and (best is None or len(p)>len(best)): best=p
    print(best if best is not None else 'NONE')
else:
    pos=set()
    for p in pats: pos.update(occ(text,p))
    print(len(pos))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char pats[10][1005], text[20005];
static int occurs(const char *p) {
    int n = (int)strlen(text), m = (int)strlen(p), cnt = 0;
    for (int i = 0; i + m <= n; i++) if (strncmp(text + i, p, m) == 0) { cnt++; break; }
    return cnt > 0;
}
static int countocc(const char *p) {
    int n = (int)strlen(text), m = (int)strlen(p), cnt = 0;
    for (int i = 0; i + m <= n; i++) if (strncmp(text + i, p, m) == 0) cnt++;
    return cnt;
}
static int firstpos(const char *p) {
    int n = (int)strlen(text), m = (int)strlen(p);
    for (int i = 0; i + m <= n; i++) if (strncmp(text + i, p, m) == 0) return i;
    return -1;
}
int main(void) {
    int mode = ${mode}, m; if (scanf("%d", &m) != 1) return 0;
    for (int i = 0; i < m; i++) scanf("%999s", pats[i]);
    scanf("%20000s", text);
    if (mode == 0) { int ok = 0; for (int i = 0; i < m; i++) if (occurs(pats[i])) ok = 1; printf("%s\n", ok ? "YES" : "NO"); }
    else if (mode == 1) { int s = 0; for (int i = 0; i < m; i++) s += countocc(pats[i]); printf("%d\n", s); }
    else if (mode == 2) { int best = -1; for (int i = 0; i < m; i++) { int p = firstpos(pats[i]); if (p >= 0 && (best < 0 || p < best)) best = p; } printf("%d\n", best); }
    else if (mode == 3) { int first = 1, any = 0; for (int i = 0; i < m; i++) if (occurs(pats[i])) { if (!first) putchar(' '); printf("%d", i + 1); first = 0; any = 1; } printf("%s\n", any ? "" : "NONE"); }
    else if (mode == 4) { int bi = -1; for (int i = 0; i < m; i++) if (occurs(pats[i]) && (bi < 0 || strlen(pats[i]) > strlen(pats[bi]))) bi = i; printf("%s\n", bi < 0 ? "NONE" : pats[bi]); }
    else { int n = (int)strlen(text); char pos[20005] = {0}; for (int i = 0; i < m; i++) { int len = (int)strlen(pats[i]); for (int j = 0; j + len <= n; j++) if (strncmp(text + j, pats[i], len) == 0) pos[j] = 1; } int cnt = 0; for (int i = 0; i < n; i++) cnt += pos[i]; printf("%d\n", cnt); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}, m; if (!(cin >> m)) return 0;
    vector<string> p(m); for (auto &x : p) cin >> x; string t; cin >> t;
    auto occ = [&](const string &q) { vector<int> r; size_t pos = t.find(q); while (pos != string::npos) { r.push_back((int)pos); pos = t.find(q, pos + 1); } return r; };
    if (mode == 0) { bool ok = false; for (auto &q : p) if (t.find(q) != string::npos) ok = true; cout << (ok ? "YES" : "NO") << '\n'; }
    else if (mode == 1) { long long s = 0; for (auto &q : p) s += occ(q).size(); cout << s << '\n'; }
    else if (mode == 2) { int best = -1; for (auto &q : p) { auto r = occ(q); if (!r.empty() && (best < 0 || r[0] < best)) best = r[0]; } cout << best << '\n'; }
    else if (mode == 3) { bool any = false; for (int i = 0; i < m; i++) if (t.find(p[i]) != string::npos) { if (any) cout << ' '; cout << i + 1; any = true; } cout << (any ? "" : "NONE") << '\n'; }
    else if (mode == 4) { int bi = -1; for (int i = 0; i < m; i++) if (t.find(p[i]) != string::npos && (bi < 0 || p[i].size() > p[bi].size())) bi = i; cout << (bi < 0 ? "NONE" : p[bi]) << '\n'; }
    else { set<int> pos; for (auto &q : p) for (int x : occ(q)) pos.insert(x); cout << pos.size() << '\n'; }
    return 0;
}`,
  }),
});

const g5StrPairs = [['banana','ana'],['abcde','bcd'],['hello','world'],['abcdef','ace'],['mississippi','issi'],['level','eve']];
const g5Tests = mode => {
  if (mode === 0) return ['abc','hello','a','zzzz','banana','mississippi'].map(tok);
  if (mode === 1) return ['abcabc\n3\n0 1 3 4\n0 2 3 5\n1 2 4 5\n', 'banana\n3\n0 2 1 3\n0 2 0 2\n1 3 2 4\n', 'aaaa\n2\n0 1 2 3\n0 0 1 1\n', 'abcdef\n3\n0 2 3 5\n0 5 0 5\n1 3 2 4\n', 'mississippi\n2\n0 3 6 9\n2 5 1 4\n', 'xyz\n2\n0 0 2 2\n0 2 0 2\n'].map(tok);
  if (mode === 4) return ['listen\nsilent\n','hello\nworld\n','abc\nacb\n','aab\nabb\n','abcdef\nfedcba\n','xyz\nxyz\n'].map(tok);
  if (mode === 5) return ['ADOBECODEBANC\nABC\n','a\nb\n','aaab\nab\n','xyz\nxyz\n','abcabc\nbca\n','zzz\nzz\n'].map(tok);
  return g5StrPairs.map(([a,b]) => tok(`${a}\n${b}`));
};
const g5 = buildGroup({
  prefix: 'SMAT', kind: '字符串算法应用', basic: '串长 ≤ 20', full: '串长 ≤ 500',
  input: '一行或多行，见题目描述（均为小写字母串，除非另有说明）。', output: '见题目描述。',
  hint: '字符串哈希用 h=h·base+c 并取模；子串相等可直接比较或哈希；最长公共子串用二维 DP；变位词统计字母频次；最短覆盖窗口用双指针。',
  variants: [
    { key: 'STRING-HASH', title: '字符串多项式哈希', difficulty: 20, body: '定义字符串 s 的哈希 h = (((c0×131+c1)×131+c2)…) mod 10^9+7，其中 ci 为字符 ASCII 码；输出 h。', input: '一行字符串 s。', output: '一个整数。', explanation: '逐步乘 131 加当前字符 ASCII，每一步取模 10^9+7。' },
    { key: 'SUBSTR-EQUAL', title: '子串相等查询', difficulty: 24, body: '第一行 s，第二行 q，接下来 q 行每行四个整数 l1 r1 l2 r2（均从 0 开始且 0≤l≤r<|s|）；依次判断 s[l1..r1] 与 s[l2..r2] 是否相等，输出 YES 或 NO（每行一个）。', input: '见题目描述。', output: 'q 行 YES/NO。', explanation: '长度不同直接 NO，否则逐字符比较（或使用哈希/后缀数组）。' },
    { key: 'LONGEST-COMMON-SUBSTRING', title: '最长公共连续子串', difficulty: 30, body: '输入两个字符串 a、b，输出它们最长公共连续子串的长度。', input: '第一行 a，第二行 b。', output: '一个整数。', explanation: 'dp[i][j] 表示以 a[i-1]、b[j-1] 结尾的最长公共子串长度，字符相同时 dp[i][j]=dp[i-1][j-1]+1。' },
    { key: 'LONGEST-COMMON-SUBSEQUENCE', title: '最长公共子序列', difficulty: 30, body: '输入两个字符串 a、b，输出它们最长公共子序列的长度（不要求连续）。', input: '第一行 a，第二行 b。', output: '一个整数。', explanation: '经典二维 DP：字符相同取左上角 +1，否则取上方与左方的最大值。' },
    { key: 'ANAGRAM-EQUAL', title: '变位词判定', difficulty: 18, body: '判断两个字符串 a、b 是否互为字母重排（每个字符出现次数相同），输出 YES 或 NO。', input: '第一行 a，第二行 b。', output: 'YES 或 NO。', explanation: 'listen 与 silent 字母频次相同，输出 YES。' },
    { key: 'MIN-WINDOW-LEN', title: '最短覆盖子串长度', difficulty: 36, score: 15, body: '输入字符串 s 与目标串 t（t 可能含重复字符），求 s 中最短连续子串的长度，使其包含 t 中所有字符且每个字符出现次数不少于 t 中次数；不存在输出 -1。', input: '第一行 s（可含大写字母），第二行 t。', output: '一个整数。', explanation: '使用滑动窗口维护窗口内字符计数与已满足的字符种数。' },
  ],
  tests: g5Tests,
  code: mode => ({
    py: String.raw`import sys
MOD=1000000007
MODE=${mode}
lines=sys.stdin.read().splitlines()
if MODE==0:
    h=0
    for c in lines[0]: h=(h*131+ord(c))%MOD
    print(h)
elif MODE==1:
    s=lines[0]; q=int(lines[1]); out=[]
    for i in range(q):
        l1,r1,l2,r2=map(int,lines[2+i].split())
        out.append('YES' if s[l1:r1+1]==s[l2:r2+1] else 'NO')
    print('\n'.join(out))
elif MODE==2:
    a,b=lines[0],lines[1]; dp=[0]*(len(b)+1); best=0
    for c in a:
        cur=[0]*(len(b)+1)
        for j,d in enumerate(b,1):
            if c==d: cur[j]=dp[j-1]+1; best=max(best,cur[j])
        dp=cur
    print(best)
elif MODE==3:
    a,b=lines[0],lines[1]; dp=[0]*(len(b)+1)
    for c in a:
        prev=0
        for j,d in enumerate(b,1):
            old=dp[j]
            if c==d: dp[j]=prev+1
            else: dp[j]=max(dp[j],dp[j-1])
            prev=old
    print(dp[-1])
elif MODE==4:
    a,b=lines[0],lines[1]; print('YES' if sorted(a)==sorted(b) else 'NO')
else:
    s,t=lines[0],lines[1]; need=[0]*128
    for c in t: need[ord(c)]+=1
    have=[0]*128; required=sum(1 for x in need if x>0); formed=0; l=0; ans=10**9
    for r,c in enumerate(s):
        have[ord(c)]+=1
        if need[ord(c)] and have[ord(c)]==need[ord(c)]: formed+=1
        while l<=r and formed==required:
            ans=min(ans,r-l+1); b=s[l]; have[ord(b)]-=1
            if need[ord(b)] and have[ord(b)]<need[ord(b)]: formed-=1
            l+=1
    print(-1 if ans==10**9 else ans)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
#include <ctype.h>
#define MOD 1000000007LL
static char a[20005], b[20005];
static int lines[100][4];
int main(void) {
    int mode = ${mode};
    if (mode == 0) { if (scanf("%20000s", a) != 1) return 0; long long h = 0; for (int i = 0; a[i]; i++) h = (h * 131 + (unsigned char)a[i]) % MOD; printf("%lld\n", h); }
    else if (mode == 1) {
        if (scanf("%20000s", a) != 1) return 0; int q; if (scanf("%d", &q) != 1) return 0;
        for (int i = 0; i < q; i++) { int l1, r1, l2, r2; scanf("%d %d %d %d", &l1, &r1, &l2, &r2); int len = r1 - l1 + 1; printf("%s\n", len == r2 - l2 + 1 && strncmp(a + l1, a + l2, len) == 0 ? "YES" : "NO"); }
    } else if (mode == 2) {
        if (scanf("%20000s %20000s", a, b) != 2) return 0; int n = (int)strlen(a), m = (int)strlen(b), best = 0; static int dp[20005];
        for (int i = 1; i <= n; i++) { int prev = 0; for (int j = 1; j <= m; j++) { int old = dp[j]; if (a[i - 1] == b[j - 1]) { dp[j] = prev + 1; if (dp[j] > best) best = dp[j]; } else dp[j] = 0; prev = old; } }
        printf("%d\n", best);
    } else if (mode == 3) {
        if (scanf("%20000s %20000s", a, b) != 2) return 0; int n = (int)strlen(a), m = (int)strlen(b); static int dp[20005];
        for (int i = 1; i <= n; i++) { int prev = 0; for (int j = 1; j <= m; j++) { int old = dp[j]; if (a[i - 1] == b[j - 1]) dp[j] = prev + 1; else if (dp[j - 1] > dp[j]) dp[j] = dp[j - 1]; prev = old; } }
        printf("%d\n", dp[m]);
    } else if (mode == 4) {
        if (scanf("%20000s %20000s", a, b) != 2) return 0; int ca[128] = {0}, cb[128] = {0}; for (int i = 0; a[i]; i++) ca[(unsigned char)a[i]]++; for (int i = 0; b[i]; i++) cb[(unsigned char)b[i]]++;
        int ok = 1; for (int i = 0; i < 128; i++) if (ca[i] != cb[i]) ok = 0; printf("%s\n", ok ? "YES" : "NO");
    } else {
        if (scanf("%20000s %20000s", a, b) != 2) return 0; int need[128] = {0}, have[128] = {0}; int required = 0;
        for (int i = 0; b[i]; i++) { unsigned char c = b[i]; if (need[c]++ == 0) required++; }
        int n = (int)strlen(a), l = 0, formed = 0, ans = 1000000000;
        for (int r = 0; r < n; r++) {
            unsigned char c = a[r]; have[c]++;
            if (need[c] && have[c] == need[c]) formed++;
            while (l <= r && formed == required) {
                if (r - l + 1 < ans) ans = r - l + 1;
                unsigned char d = a[l]; have[d]--;
                if (need[d] && have[d] < need[d]) formed--;
                l++;
            }
        }
        printf("%d\n", ans == 1000000000 ? -1 : ans);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
#define MOD 1000000007LL
int main() {
    int mode = ${mode}; string a, b;
    if (mode == 0) { cin >> a; long long h = 0; for (char c : a) h = (h * 131 + (unsigned char)c) % MOD; cout << h << '\n'; }
    else if (mode == 1) {
        cin >> a; int q; cin >> q;
        while (q--) { int l1, r1, l2, r2; cin >> l1 >> r1 >> l2 >> r2; string x = a.substr(l1, r1 - l1 + 1), y = a.substr(l2, r2 - l2 + 1); cout << (x == y ? "YES" : "NO") << '\n'; }
    } else if (mode == 2) {
        cin >> a >> b; int n = a.size(), m = b.size(), best = 0; vector<int> dp(m + 1, 0);
        for (int i = 1; i <= n; i++) { int prev = 0; for (int j = 1; j <= m; j++) { int old = dp[j]; if (a[i - 1] == b[j - 1]) { dp[j] = prev + 1; best = max(best, dp[j]); } else dp[j] = 0; prev = old; } }
        cout << best << '\n';
    } else if (mode == 3) {
        cin >> a >> b; int n = a.size(), m = b.size(); vector<int> dp(m + 1, 0);
        for (int i = 1; i <= n; i++) { int prev = 0; for (int j = 1; j <= m; j++) { int old = dp[j]; if (a[i - 1] == b[j - 1]) dp[j] = prev + 1; else dp[j] = max(dp[j], dp[j - 1]); prev = old; } }
        cout << dp[m] << '\n';
    } else if (mode == 4) {
        cin >> a >> b; array<int,256> ca{}, cb{}; for (unsigned char c : a) ca[c]++; for (unsigned char c : b) cb[c]++; cout << (ca == cb ? "YES" : "NO") << '\n';
    } else {
        cin >> a >> b; array<int,128> need{}, have{}; int required = 0;
        for (unsigned char c : b) if (need[c]++ == 0) required++;
        int l = 0, formed = 0, ans = INT_MAX;
        for (int r = 0; r < (int)a.size(); r++) {
            unsigned char c = a[r]; have[c]++;
            if (need[c] && have[c] == need[c]) formed++;
            while (l <= r && formed == required) {
                ans = min(ans, r - l + 1); unsigned char d = a[l++]; have[d]--;
                if (need[d] && have[d] < need[d]) formed--;
            }
        }
        cout << (ans == INT_MAX ? -1 : ans) << '\n';
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...g1, ...g2, ...g3, ...g4, ...g5];
