/**
 * 题库扩容 2028 · 专题一：高精度计算（30 题）
 */
import { buildGroup, tok } from './extra-util.mjs';

export const TOPIC = {
  key: 'bigint', name: '高精度计算', icon: '🧮', level: '入门 → 进阶',
  description: '大数加减乘除、比较、阶乘与幂、进制转换与数字统计，使用数组或字符串模拟超出内置整数范围的整数运算。',
};

const BIGC = String.raw`
typedef struct { int len; int d[1000]; } Big;
static void bset(Big *a, long long v) {
    a->len = 0;
    if (v == 0) { a->len = 1; a->d[0] = 0; return; }
    while (v > 0) { a->d[a->len++] = (int)(v % 10); v /= 10; }
}
static void bparse(Big *a, const char *s) {
    int n = (int)strlen(s);
    while (n > 1 && s[0] == '0') { s++; n--; }
    a->len = n;
    for (int i = 0; i < n; i++) a->d[i] = s[n - 1 - i] - '0';
    if (n == 0) { a->len = 1; a->d[0] = 0; }
}
static void bnorm(Big *a) { while (a->len > 1 && a->d[a->len - 1] == 0) a->len--; }
static int bzero(Big a) { return a.len == 1 && a.d[0] == 0; }
static int bcmp(Big a, Big b) {
    if (a.len != b.len) return a.len < b.len ? -1 : 1;
    for (int i = a.len - 1; i >= 0; i--) if (a.d[i] != b.d[i]) return a.d[i] < b.d[i] ? -1 : 1;
    return 0;
}
static Big badd(Big a, Big b) {
    Big c; int n = a.len > b.len ? a.len : b.len, carry = 0;
    for (int i = 0; i < n; i++) {
        int v = (i < a.len ? a.d[i] : 0) + (i < b.len ? b.d[i] : 0) + carry;
        c.d[i] = v % 10; carry = v / 10;
    }
    c.len = n; if (carry) c.d[c.len++] = carry;
    return c;
}
static Big bsub(Big a, Big b) {
    Big c; int borrow = 0;
    for (int i = 0; i < a.len; i++) {
        int v = a.d[i] - (i < b.len ? b.d[i] : 0) - borrow;
        if (v < 0) { v += 10; borrow = 1; } else borrow = 0;
        c.d[i] = v;
    }
    c.len = a.len; bnorm(&c);
    return c;
}
static Big bmul(Big a, Big b) {
    Big c; memset(&c, 0, sizeof(c)); c.len = a.len + b.len;
    for (int i = 0; i < a.len; i++) {
        int carry = 0;
        for (int j = 0; j < b.len; j++) {
            int v = c.d[i + j] + a.d[i] * b.d[j] + carry;
            c.d[i + j] = v % 10; carry = v / 10;
        }
        int k = i + b.len;
        while (carry) { int v = c.d[k] + carry; c.d[k] = v % 10; carry = v / 10; k++; }
    }
    bnorm(&c);
    return c;
}
static void bmul_small(Big *a, int m) {
    int carry = 0;
    for (int i = 0; i < a->len; i++) { int v = a->d[i] * m + carry; a->d[i] = v % 10; carry = v / 10; }
    while (carry) { a->d[a->len++] = carry % 10; carry /= 10; }
    bnorm(a);
}
static int bdiv_small(Big *a, int m) {
    int rem = 0;
    for (int i = a->len - 1; i >= 0; i--) { int cur = rem * 10 + a->d[i]; a->d[i] = cur / m; rem = cur % m; }
    bnorm(a);
    return rem;
}
static Big bmul_add(Big a, int base, int digit) {
    bmul_small(&a, base);
    Big t; bset(&t, digit);
    return badd(a, t);
}
static void bprint(Big a) {
    for (int i = a.len - 1; i >= 0; i--) putchar('0' + a.d[i]);
    putchar('\n');
}
`;

const group1Tests = mode => ({
  0: ['12345678901234567890 98765432109876543210', '0 0', '999 1', '999999999 1',
    '123456789012345678901234567890 987654321098765432109876543210',
    '999999999999999999999999999999 1'],
  1: ['98765432109876543210 12345678901234567890', '0 0', '1000 1', '1000000 999999',
    '987654321098765432109876543210 123456789012345678901234567890',
    '1000000000000000000000000000000 1'],
  2: ['123 456', '456 123', '123 123', '0 0', '99999999999999999999 100000000000000000000',
    '123456789012345678901234567890 123456789012345678901234567889'],
  3: ['123 456', '456 123', '123 123', '0 5', '999999999999999999999999 999999999999999999999998',
    '123456789012345678901234567890 9876543210'],
  4: ['12345678901234567890', '0', '9', '999999', '123456789012345678901234567890',
    '999999999999999999999999999999999999999999'],
}[mode].map(tok));

const bigAddSub = buildGroup({
  prefix: 'BIG', kind: '大数加减与比较', basic: '1 ≤ 数字长度 ≤ 30', full: '1 ≤ 数字长度 ≤ 500',
  input: '一行，非负十进制整数（无前导零，0 写作 "0"）。', output: '见题目描述。',
  hint: '用数组或字符串按位存储，从低位向高位计算并处理进位/借位；比较先看长度再看高位。',
  variants: [
    { key: 'ADD', title: '高精度加法', difficulty: 20, body: '输入两个非负大整数 a 和 b（以空格分隔），输出 a+b。', input: '一行两个非负整数 a、b。', output: 'a+b 的十进制表示。', explanation: '123 与 456 相加输出 579。' },
    { key: 'SUB', title: '高精度减法', difficulty: 22, body: '输入两个非负大整数 a 和 b，保证 a≥b，输出 a−b。', input: '一行两个非负整数 a、b（a≥b）。', output: 'a−b 的十进制表示。', explanation: '1000−1 输出 999。' },
    { key: 'COMPARE', title: '高精度比较', difficulty: 18, body: '比较两个非负大整数 a 和 b 的大小，输出 "<"、" "=" 或 ">"（不含引号）。', output: '<、= 或 >。', explanation: '123 与 456 比较输出 <；123 与 123 输出 =。' },
    { key: 'MAX', title: '输出较大数', difficulty: 18, body: '输入两个非负大整数，输出其中较大的一个；相等时输出该数。', output: '较大的数。', explanation: '456 与 123 输出 456。' },
    { key: 'DIGIT-SUM', title: '大数各位数字和', difficulty: 16, body: '输入一个非负大整数，输出它各位数字之和。', input: '一行一个非负整数。', output: '一个整数。', explanation: '123456789 的各位和为 45。' },
  ],
  tests: group1Tests,
  code: mode => ({
    py: String.raw`MODE=${mode}
s=sys.stdin.readline().split()
if MODE==4:
    print(sum(int(c) for c in s[0]))
else:
    a,b=int(s[0]),int(s[1])
    if MODE==0: print(a+b)
    elif MODE==1: print(a-b)
    elif MODE==2: print('<' if a<b else '>' if a>b else '=')
    else: print(a if a>=b else b)
`.replace(/^/, 'import sys\n'),
    c: String.raw`#include <stdio.h>
#include <string.h>
${BIGC}
int main(void) {
    int mode = ${mode}; char x[2000], y[2000]; Big a, b;
    if (mode == 4) { if (scanf("%1999s", x) != 1) return 0; int sum = 0; for (int i = 0; x[i]; i++) sum += x[i] - '0'; printf("%d\n", sum); return 0; }
    if (scanf("%1999s %1999s", x, y) != 2) return 0;
    bparse(&a, x); bparse(&b, y);
    if (mode == 0) bprint(badd(a, b));
    else if (mode == 1) bprint(bsub(a, b));
    else if (mode == 2) printf("%s\n", bcmp(a, b) < 0 ? "<" : bcmp(a, b) > 0 ? ">" : "=");
    else bprint(bcmp(a, b) >= 0 ? a : b);
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${BIGC}
int main() {
    int mode = ${mode}; string x, y; Big a, b;
    if (mode == 4) { if (!(cin >> x)) return 0; int sum = 0; for (char c : x) sum += c - '0'; cout << sum << '\n'; return 0; }
    if (!(cin >> x >> y)) return 0;
    bparse(&a, x.c_str()); bparse(&b, y.c_str());
    if (mode == 0) bprint(badd(a, b));
    else if (mode == 1) bprint(bsub(a, b));
    else if (mode == 2) cout << (bcmp(a, b) < 0 ? "<" : bcmp(a, b) > 0 ? ">" : "=") << '\n';
    else bprint(bcmp(a, b) >= 0 ? a : b);
    return 0;
}`,
  }),
});

const group2Tests = mode => ({
  0: ['123 456', '0 999', '99 99', '1000 1000', '12345678901234567890 98765432109876543210', '99999999999999999999 99999999999999999999'],
  1: ['12345678901234567890 7', '0 9', '999 9', '100 0', '123456789012345678901234567890 6', '99999999999999999999 9'],
  2: ['12345678901234567890 7', '0 9', '100 7', '999 3', '123456789012345678901234567890 8', '99999999999999999999 9'],
  3: ['12345678901234567890 7', '0 9', '100 7', '999 3', '123456789012345678901234567890 8', '99999999999999999999 9'],
  4: ['12', '0', '99', '123456789', '12345678901234567890', '99999999999999999999'],
}[mode].map(tok));

const bigMulDiv = buildGroup({
  prefix: 'BIG', kind: '大数乘除', basic: '1 ≤ 数字长度 ≤ 30', full: '1 ≤ 数字长度 ≤ 500',
  input: '一行，见题目描述。', output: '见题目描述。',
  hint: '乘法用逐位相乘并在结果对应位置累加进位；除以小数用从高位到低位的逐位除法。',
  variants: [
    { key: 'MUL', title: '高精度乘法', difficulty: 30, body: '输入两个非负大整数 a、b，输出 a×b。', input: '一行两个非负整数 a、b。', output: 'a×b 的十进制表示。', explanation: '12×34 输出 408；任意数与 0 相乘输出 0。' },
    { key: 'MUL-DIGIT', title: '大数乘一位数', difficulty: 20, body: '输入非负大整数 a 和一位整数 d（0≤d≤9），输出 a×d。', input: '一行 a 与 d。', output: '乘积。', explanation: '12345678901234567890 乘 7 输出 864197523086419764230。' },
    { key: 'DIV-DIGIT', title: '大数除以一位数', difficulty: 24, body: '输入非负大整数 a 和一位正整数 d（1≤d≤9），输出整数商和余数（空格分隔）。', input: '一行 a 与 d。', output: '商 余数。', explanation: '100 除以 7 输出 14 2。' },
    { key: 'MOD-DIGIT', title: '大数取模一位数', difficulty: 20, body: '输入非负大整数 a 和一位正整数 d（1≤d≤9），输出 a mod d。', input: '一行 a 与 d。', output: '一个整数。', explanation: '100 模 7 输出 2。' },
    { key: 'SQUARE', title: '高精度平方', difficulty: 28, body: '输入非负大整数 a，输出 a²。', input: '一行 a。', output: 'a² 的十进制表示。', explanation: '99² 输出 9801。' },
  ],
  tests: group2Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
s=sys.stdin.readline().split()
if MODE==0:
    print(int(s[0])*int(s[1]))
elif MODE==1:
    print(int(s[0])*int(s[1]))
elif MODE==2:
    print(int(s[0])//int(s[1]), int(s[0])%int(s[1]))
elif MODE==3:
    print(int(s[0])%int(s[1]))
else:
    print(int(s[0])*int(s[0]))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
${BIGC}
int main(void) {
    int mode = ${mode}; char x[2000]; Big a;
    if (mode == 4) { if (scanf("%1999s", x) != 1) return 0; bparse(&a, x); bprint(bmul(a, a)); return 0; }
    int d;
    if (mode == 0) { char y[2000]; if (scanf("%1999s %1999s", x, y) != 2) return 0; Big b; bparse(&a, x); bparse(&b, y); bprint(bmul(a, b)); }
    else if (scanf("%1999s %d", x, &d) != 2) return 0;
    else if (mode == 1) { bparse(&a, x); bmul_small(&a, d); bprint(a); }
    else if (mode == 2) { bparse(&a, x); int r = bdiv_small(&a, d); for (int i = a.len - 1; i >= 0; i--) putchar('0' + a.d[i]); printf(" %d\n", r); }
    else { bparse(&a, x); int r = bdiv_small(&a, d); printf("%d\n", r); }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${BIGC}
int main() {
    int mode = ${mode}; string x; Big a;
    if (mode == 4) { if (!(cin >> x)) return 0; bparse(&a, x.c_str()); bprint(bmul(a, a)); return 0; }
    if (mode == 0) { string y; if (!(cin >> x >> y)) return 0; Big b; bparse(&a, x.c_str()); bparse(&b, y.c_str()); bprint(bmul(a, b)); return 0; }
    int d; if (!(cin >> x >> d)) return 0; bparse(&a, x.c_str());
    if (mode == 1) { bmul_small(&a, d); bprint(a); }
    else if (mode == 2) { int r = bdiv_small(&a, d); for (int i = a.len - 1; i >= 0; i--) cout << char('0' + a.d[i]); cout << ' ' << r << '\n'; }
    else { int r = bdiv_small(&a, d); cout << r << '\n'; }
    return 0;
}`,
  }),
});

const group3Tests = mode => ({
  0: ['2 10', '10 5', '0 5', '123 4', '999 12', '1234567890 5'],
  1: ['0', '1', '5', '10', '50', '200'],
  2: ['0', '1', '2', '10', '50', '300'],
  3: ['0', '1', '2', '5', '10', '30'],
  4: ['0', '1', '10', '64', '100', '1000'],
}[mode].map(tok));

const bigRecur = buildGroup({
  prefix: 'BIG', kind: '高精度递推', basic: '1 ≤ n ≤ 50', full: 'n ≤ 1000',
  input: '一行，见题目描述。', output: '见题目描述。',
  hint: '阶乘、幂、斐波那契都可通过「大数乘小数」或「大数加大数」递推得到；Catalan 满足 C_n = C_{n-1}(4n-2)/(n+1)。',
  variants: [
    { key: 'POWER', title: '大数幂', difficulty: 32, body: '输入非负整数 a 和正整数 n，输出 a^n 的完整十进制表示。', input: '一行两个整数 a、n（0 ≤ a ≤ 10^6，1 ≤ n ≤ 30）。', output: 'a^n。', explanation: '2^10 输出 1024；10^5 输出 100000。' },
    { key: 'FACTORIAL', title: '阶乘', difficulty: 26, body: '输入非负整数 n，输出 n!。', input: '一行 n（0 ≤ n ≤ 400）。', output: 'n! 的十进制表示。', explanation: '5! 输出 120；0! 与 1! 输出 1。' },
    { key: 'FIB', title: '大数斐波那契', difficulty: 28, body: '定义 F(0)=0，F(1)=1，F(n)=F(n-1)+F(n-2)。输入 n，输出 F(n)。', input: '一行 n（0 ≤ n ≤ 1000）。', output: 'F(n) 的十进制表示。', explanation: 'F(10) 输出 55；F(50) 输出 12586269025。' },
    { key: 'CATALAN', title: '卡特兰数', difficulty: 34, score: 15, body: '输入非负整数 n，输出第 n 个卡特兰数 C_n = (2n)!/(n!(n+1)!)。', input: '一行 n（0 ≤ n ≤ 100）。', output: 'C_n 的十进制表示。', explanation: 'C(5) 输出 42；C(10) 输出 16796。' },
    { key: 'POW2', title: '2 的幂', difficulty: 22, body: '输入非负整数 n，输出 2^n 的完整十进制表示。', input: '一行 n（0 ≤ n ≤ 2000）。', output: '2^n。', explanation: '2^10 输出 1024；2^64 输出 18446744073709551616。' },
  ],
  tests: group3Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
s=sys.stdin.readline().split()
if MODE==0:
    print(int(s[0])**int(s[1]))
elif MODE==1:
    import math; print(math.factorial(int(s[0])))
elif MODE==2:
    n=int(s[0]); a,b=0,1
    for _ in range(n): a,b=b,a+b
    print(a)
elif MODE==3:
    n=int(s[0]); c=1
    for i in range(1,n+1): c=c*(4*i-2)//(i+1)
    print(c)
else:
    print(1<<int(s[0]))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
${BIGC}
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        long long a; int n; if (scanf("%lld %d", &a, &n) != 2) return 0;
        Big base, res; bset(&base, a); bset(&res, 1);
        for (int i = 0; i < n; i++) res = bmul(res, base);
        bprint(res);
    } else if (mode == 1) {
        int n; if (scanf("%d", &n) != 1) return 0;
        Big r; bset(&r, 1); for (int i = 2; i <= n; i++) bmul_small(&r, i); bprint(r);
    } else if (mode == 2) {
        int n; if (scanf("%d", &n) != 1) return 0;
        Big a, b, c; bset(&a, 0); bset(&b, 1);
        for (int i = 0; i < n; i++) { c = badd(a, b); a = b; b = c; }
        bprint(a);
    } else if (mode == 3) {
        int n; if (scanf("%d", &n) != 1) return 0;
        Big c; bset(&c, 1);
        for (int i = 1; i <= n; i++) { bmul_small(&c, 4 * i - 2); bdiv_small(&c, i + 1); }
        bprint(c);
    } else {
        int n; if (scanf("%d", &n) != 1) return 0;
        Big r; bset(&r, 1); for (int i = 0; i < n; i++) bmul_small(&r, 2); bprint(r);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${BIGC}
int main() {
    int mode = ${mode};
    if (mode == 0) {
        long long a; int n; if (!(cin >> a >> n)) return 0;
        Big base, res; bset(&base, a); bset(&res, 1);
        for (int i = 0; i < n; i++) res = bmul(res, base);
        bprint(res);
    } else if (mode == 1) {
        int n; if (!(cin >> n)) return 0; Big r; bset(&r, 1);
        for (int i = 2; i <= n; i++) bmul_small(&r, i);
        bprint(r);
    } else if (mode == 2) {
        int n; if (!(cin >> n)) return 0; Big a, b, c; bset(&a, 0); bset(&b, 1);
        for (int i = 0; i < n; i++) { c = badd(a, b); a = b; b = c; }
        bprint(a);
    } else if (mode == 3) {
        int n; if (!(cin >> n)) return 0; Big c; bset(&c, 1);
        for (int i = 1; i <= n; i++) { bmul_small(&c, 4 * i - 2); bdiv_small(&c, i + 1); }
        bprint(c);
    } else {
        int n; if (!(cin >> n)) return 0; Big r; bset(&r, 1);
        for (int i = 0; i < n; i++) bmul_small(&r, 2);
        bprint(r);
    }
    return 0;
}`,
  }),
});

const group4Tests = mode => ({
  0: ['0', '1', '10', '255', '1000000000000000000', '123456789012345678901234567890'],
  1: ['0', '1', '1010', '11111111', '110111100000101101101011001110100111011001000000000000000000',
    '100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'],
  2: ['0', '1', '10', '255', '4294967295', '123456789012345678901234567890'],
  3: ['0', '1', 'A', 'FF', 'FFFFFFFF', '1A2B3C4D5E6F708192A3B4C5D6E7F809'],
  4: ['1 1', '101 11', '1111 1', '101010 10101', '1111111111111111111111111111111111111111 1',
    '101010101010101010101010101010101010101010101010101010101010 1010101010101010101010101010101'],
}[mode].map(tok));

const digit = c => c <= '9' ? c.charCodeAt(0) - 48 : c.toUpperCase().charCodeAt(0) - 55;

const bigRadix = buildGroup({
  prefix: 'BIG', kind: '大数进制转换', basic: '1 ≤ 位数 ≤ 60（结果不超过 200 位）', full: '结果不超过 2000 位',
  input: '一行，见题目描述。', output: '见题目描述。',
  hint: '十进制转其他进制：反复对十进制大数除以基数取余；其他进制转十进制：从高位到低位「乘基数加当前位」。',
  variants: [
    { key: 'DEC-TO-BIN', title: '大数十进制转二进制', difficulty: 30, body: '输入一个非负十进制大整数，输出它的二进制表示（无前导零）。', input: '一行十进制非负整数。', output: '二进制串。', explanation: '255 输出 11111111；0 输出 0。' },
    { key: 'BIN-TO-DEC', title: '大数二进制转十进制', difficulty: 28, body: '输入一个二进制串（可能很长），输出它的十进制表示。', input: '一行二进制串（无前导零，"0" 除外）。', output: '十进制整数。', explanation: '1010 输出 10；11111111 输出 255。' },
    { key: 'DEC-TO-HEX', title: '大数十进制转十六进制', difficulty: 30, body: '输入一个非负十进制大整数，输出它的大写十六进制表示（无前导零）。', input: '一行十进制非负整数。', output: '大写十六进制串。', explanation: '255 输出 FF；0 输出 0。' },
    { key: 'HEX-TO-DEC', title: '大数十六进制转十进制', difficulty: 28, body: '输入一个十六进制串（大小写均可），输出它的十进制表示。', input: '一行十六进制串（无前导零，"0" 除外）。', output: '十进制整数。', explanation: 'FF 输出 255；A 输出 10。' },
    { key: 'BIN-ADD', title: '二进制大数加法', difficulty: 32, body: '输入两个二进制串（空格分隔），输出它们的和（二进制，无前导零）。', input: '一行两个二进制串。', output: '和的二进制表示。', explanation: '101 与 11 相加输出 1000；1 与 1 输出 10。' },
  ],
  tests: group4Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
s=sys.stdin.readline().split()
if MODE==0:
    print(bin(int(s[0],10))[2:])
elif MODE==1:
    print(int(s[0],2))
elif MODE==2:
    print(format(int(s[0],10),'X'))
elif MODE==3:
    print(int(s[0],16))
else:
    print(bin(int(s[0],2)+int(s[1],2))[2:])
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
${BIGC}
static void to_base(Big a, int base, int upper) {
    if (bzero(a)) { printf("0\n"); return; }
    char out[4000]; int n = 0;
    while (!bzero(a)) {
        int r = bdiv_small(&a, base);
        out[n++] = (char)(r < 10 ? '0' + r : (upper ? 'A' : 'a') + r - 10);
    }
    while (n--) putchar(out[n]);
    putchar('\n');
}
int main(void) {
    int mode = ${mode}; char x[4000], y[4000];
    if (mode == 4) {
        if (scanf("%3999s %3999s", x, y) != 2) return 0;
        Big a, b, c; bparse(&a, x);
        // parse binary
        bset(&a, 0); for (int i = 0; x[i]; i++) a = bmul_add(a, 2, x[i] - '0');
        bset(&b, 0); for (int i = 0; y[i]; i++) b = bmul_add(b, 2, y[i] - '0');
        c = badd(a, b); to_base(c, 2, 0); return 0;
    }
    if (scanf("%3999s", x) != 1) return 0;
    Big a; bset(&a, 0);
    if (mode == 1) { for (int i = 0; x[i]; i++) a = bmul_add(a, 2, x[i] - '0'); bprint(a); }
    else if (mode == 3) { for (int i = 0; x[i]; i++) a = bmul_add(a, 16, digit_val(x[i])); bprint(a); }
    else { bparse(&a, x); to_base(a, mode == 0 ? 2 : 16, mode == 2); }
    return 0;
}`.replace('digit_val(x[i])', '(x[i] <= \'9\' ? x[i] - \'0\' : (x[i] >= \'a\' ? x[i] - \'a\' + 10 : x[i] - \'A\' + 10))'),
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${BIGC}
static void to_base(Big a, int base, bool upper) {
    if (bzero(a)) { cout << "0\n"; return; }
    string out;
    while (!bzero(a)) { int r = bdiv_small(&a, base); out += char(r < 10 ? '0' + r : (upper ? 'A' : 'a') + r - 10); }
    reverse(out.begin(), out.end());
    cout << out << '\n';
}
static int dv(char c) { return c <= '9' ? c - '0' : (c >= 'a' ? c - 'a' + 10 : c - 'A' + 10); }
int main() {
    int mode = ${mode}; string x, y;
    if (mode == 4) {
        if (!(cin >> x >> y)) return 0;
        Big a, b; bset(&a, 0); for (char c : x) a = bmul_add(a, 2, c - '0');
        bset(&b, 0); for (char c : y) b = bmul_add(b, 2, c - '0');
        Big c = badd(a, b); to_base(c, 2, false); return 0;
    }
    if (!(cin >> x)) return 0; Big a; bset(&a, 0);
    if (mode == 1) { for (char c : x) a = bmul_add(a, 2, c - '0'); bprint(a); }
    else if (mode == 3) { for (char c : x) a = bmul_add(a, 16, dv(c)); bprint(a); }
    else { bparse(&a, x.c_str()); to_base(a, mode == 0 ? 2 : 16, mode == 2); }
    return 0;
}`,
  }),
});

const group5Tests = mode => ({
  0: ['0', '9', '99', '1999', '999999999999999999999999999999', '123456789012345678901234567890'],
  1: ['12345', '1200', '1000', '0', '98765432109876543210', '100000000000000000000000000000'],
  2: ['12321', '12345', '0', '11', '1001', '12345678901234567890123456789012345678901234567890'],
  3: ['0', '9', '123456789', '999999999999999999999999', '123456789012345678901234567890', '199999999999999999999999999999'],
  4: ['0', '7', '1234567890', '999999999999999999999999999999', '100000000000000000000000000000', '1234567890123456789012345678901234567890'],
}[mode].map(tok));

const bigMisc = buildGroup({
  prefix: 'BIG', kind: '大数数字操作', basic: '1 ≤ 数字长度 ≤ 30', full: '1 ≤ 数字长度 ≤ 500',
  input: '一行一个非负十进制整数（无前导零，0 写作 "0"）。', output: '见题目描述。',
  hint: '按字符串或数组从低位开始处理；反转后注意去掉前导零，数字根可由各位和反复求或直接取模 9。',
  variants: [
    { key: 'ADD-ONE', title: '大数加一', difficulty: 16, body: '输入非负大整数 a，输出 a+1。', output: 'a+1。', explanation: '99 加一输出 100；0 加一输出 1。' },
    { key: 'REVERSE', title: '大数数字反转', difficulty: 18, body: '输入非负大整数 a，把它的十进制数字反转后去掉前导零输出（全为 0 输出 0）。', output: '反转后的数。', explanation: '1200 输出 21；12345 输出 54321。' },
    { key: 'PALINDROME', title: '大数回文判断', difficulty: 16, body: '判断非负大整数的十进制表示是否为回文，输出 YES 或 NO。', output: 'YES 或 NO。', explanation: '12321 输出 YES；12345 输出 NO。' },
    { key: 'DIGITAL-ROOT', title: '大数数字根', difficulty: 20, body: '反复把数字替换为其各位数字之和，直到得到一位数，输出最终结果；0 的数字根为 0。', output: '一个 0–9 的整数。', explanation: '9 的数字根是 9；123456789 的数字根是 9。' },
    { key: 'COUNT-DIGITS', title: '大数位数', difficulty: 14, body: '输入非负大整数，输出它的十进制位数（不含前导零，0 视为 1 位）。', output: '一个整数。', explanation: '0 输出 1；1234567890 输出 10。' },
  ],
  tests: group5Tests,
  code: mode => ({
    py: String.raw`import sys
MODE=${mode}
s=sys.stdin.readline().strip()
if MODE==0:
    print(int(s)+1)
elif MODE==1:
    print(str(int(s))[::-1].lstrip('0') or '0')
elif MODE==2:
    t=s.lstrip('0') or '0'; print('YES' if t==t[::-1] else 'NO')
elif MODE==3:
    total=sum(ord(c)-48 for c in s)
    print(0 if total==0 else (total-1)%9+1)
else:
    print(len(s.lstrip('0') or '0'))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
int main(void) {
    int mode = ${mode}; char s[2000]; if (scanf("%1999s", s) != 1) return 0;
    int n = (int)strlen(s);
    if (mode == 0) {
        char out[2000]; int i = n - 1, k = 0, carry = 1;
        while (i >= 0) { int v = s[i] - '0' + carry; out[k++] = (char)('0' + v % 10); carry = v / 10; i--; }
        if (carry) out[k++] = '1';
        while (k--) putchar(out[k]);
        putchar('\n');
    } else if (mode == 1) {
        int i = n - 1; while (i >= 0 && s[i] == '0') i--;
        if (i < 0) { printf("0\n"); return 0; }
        for (; i >= 0; i--) putchar(s[i]);
        putchar('\n');
    } else if (mode == 2) {
        int l = 0, r = n - 1; while (l < r && s[l] == '0') l++;
        int ok = 1; while (l < r) { if (s[l] != s[r]) { ok = 0; break; } l++; r--; }
        printf("%s\n", ok ? "YES" : "NO");
    } else if (mode == 3) {
        int total = 0; for (int i = 0; i < n; i++) total += s[i] - '0';
        printf("%d\n", total == 0 ? 0 : (total - 1) % 9 + 1);
    } else {
        int i = 0; while (i < n - 1 && s[i] == '0') i++;
        printf("%d\n", n - i);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode}; string s; if (!(cin >> s)) return 0;
    int n = (int)s.size();
    if (mode == 0) {
        string out; int carry = 1;
        for (int i = n - 1; i >= 0; i--) { int v = s[i] - '0' + carry; out += char('0' + v % 10); carry = v / 10; }
        if (carry) out += '1';
        reverse(out.begin(), out.end()); cout << out << '\n';
    } else if (mode == 1) {
        reverse(s.begin(), s.end());
        size_t p = s.find_first_not_of('0');
        cout << (p == string::npos ? "0" : s.substr(p)) << '\n';
    } else if (mode == 2) {
        size_t p = s.find_first_not_of('0'); string t = p == string::npos ? "0" : s.substr(p);
        string u = t; reverse(u.begin(), u.end());
        cout << (t == u ? "YES" : "NO") << '\n';
    } else if (mode == 3) {
        int total = 0; for (char c : s) total += c - '0';
        cout << (total == 0 ? 0 : (total - 1) % 9 + 1) << '\n';
    } else {
        size_t p = s.find_first_not_of('0');
        cout << (p == string::npos ? 1 : (int)s.size() - (int)p) << '\n';
    }
    return 0;
}`,
  }),
});

const group6Tests = mode => ({
  0: ['1 5', '1 10', '3 8', '5 5', '10 20', '1 50'],
  1: ['0', '1', '2', '10', '50', '200'],
  2: ['1', '2', '5', '9', '19', '51'],
  3: ['100 200 250 50', '999 1 1000 0', '0 0 0 0', '12345678901234567890 1 12345678901234567889 2',
    '999999999999999999999999999999 1 1000000000000000000000000000000 0',
    '123456789012345678901234567890 987654321098765432109876543210 1111111111111111111111111111111 222222222222222222222222222222'],
  4: ['0', '1', '5', '10', '50', '200'],
}[mode].map(tok));

const bigComposite = buildGroup({
  prefix: 'BIG', kind: '高精度综合', basic: '1 ≤ 规模 ≤ 50', full: '规模 ≤ 200',
  input: '一行，见题目描述。', output: '见题目描述。',
  hint: '把问题拆成已有的大数运算：区间乘积逐项乘小数，斐波那契和可用公式或逐项累加，双阶乘只乘同奇偶性的数。',
  variants: [
    { key: 'PRODUCT-RANGE', title: '区间乘积', difficulty: 26, body: '输入整数 l 和 r，输出 l×(l+1)×…×r 的精确值。', input: '一行两个整数 l、r（1 ≤ l ≤ r ≤ 100）。', output: '区间乘积的十进制表示。', explanation: '3 到 8 的乘积输出 20160。' },
    { key: 'FIB-SUM', title: '斐波那契前缀和', difficulty: 30, body: '计算 F(0)+F(1)+…+F(n) 的精确值（F(0)=0，F(1)=1）。', input: '一行 n（0 ≤ n ≤ 500）。', output: '前缀和的十进制表示。', explanation: 'n=10 时和为 143（0+1+1+2+3+5+8+13+21+34+55）。' },
    { key: 'DOUBLE-FACTORIAL', title: '双阶乘', difficulty: 26, body: '输入正整数 n，输出 n!! = n×(n−2)×(n−4)×…（直到 1 或 2）。', input: '一行 n（1 ≤ n ≤ 201）。', output: 'n!! 的十进制表示。', explanation: '5!! 输出 15；6!! 输出 48。' },
    { key: 'COMPARE-SUMS', title: '比较两数之和', difficulty: 24, body: '输入四个非负大整数 a、b、c、d，比较 a+b 与 c+d 的大小，输出 "<"、" "=" 或 ">"。', input: '一行四个非负整数 a、b、c、d。', output: '<、= 或 >。', explanation: '100 200 250 50 输出 =；其余按大小比较。' },
    { key: 'FACTORIAL-DIGITS', title: '阶乘的位数', difficulty: 28, body: '输入非负整数 n，输出 n! 的十进制位数（0! 为 1 位）。', input: '一行 n（0 ≤ n ≤ 500）。', output: '一个整数。', explanation: '10! = 3628800，输出 7；5! 输出 3。' },
  ],
  tests: group6Tests,
  code: mode => ({
    py: String.raw`import sys, math
MODE=${mode}
s=sys.stdin.readline().split()
if MODE==0:
    l,r=int(s[0]),int(s[1]); p=1
    for i in range(l,r+1): p*=i
    print(p)
elif MODE==1:
    n=int(s[0]); a,b,total=0,1,0
    for i in range(n+1):
        total+=a; a,b=b,a+b
    print(total)
elif MODE==2:
    n=int(s[0]); p=1
    for i in range(n,0,-2): p*=i
    print(p)
elif MODE==3:
    a,b,c,d=map(int,s); x,y=a+b,c+d
    print('<' if x<y else '>' if x>y else '=')
else:
    print(len(str(math.factorial(int(s[0])))))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
${BIGC}
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        int l, r; if (scanf("%d %d", &l, &r) != 2) return 0;
        Big p; bset(&p, 1); for (int i = l; i <= r; i++) bmul_small(&p, i); bprint(p);
    } else if (mode == 1) {
        int n; if (scanf("%d", &n) != 1) return 0;
        Big a, b, sum, c; bset(&a, 0); bset(&b, 1); bset(&sum, 0);
        for (int i = 0; i <= n; i++) { sum = badd(sum, a); c = badd(a, b); a = b; b = c; }
        bprint(sum);
    } else if (mode == 2) {
        int n; if (scanf("%d", &n) != 1) return 0;
        Big p; bset(&p, 1); for (int i = n; i >= 1; i -= 2) bmul_small(&p, i); bprint(p);
    } else if (mode == 3) {
        char x[2000], y[2000], z[2000], w[2000];
        if (scanf("%1999s %1999s %1999s %1999s", x, y, z, w) != 4) return 0;
        Big a, b, c, d; bparse(&a, x); bparse(&b, y); bparse(&c, z); bparse(&d, w);
        int cmp = bcmp(badd(a, b), badd(c, d));
        printf("%s\n", cmp < 0 ? "<" : cmp > 0 ? ">" : "=");
    } else {
        int n; if (scanf("%d", &n) != 1) return 0;
        Big r; bset(&r, 1); for (int i = 2; i <= n; i++) bmul_small(&r, i); printf("%d\n", r.len);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
${BIGC}
int main() {
    int mode = ${mode};
    if (mode == 0) {
        int l, r; if (!(cin >> l >> r)) return 0; Big p; bset(&p, 1);
        for (int i = l; i <= r; i++) bmul_small(&p, i); bprint(p);
    } else if (mode == 1) {
        int n; if (!(cin >> n)) return 0; Big a, b, sum, c; bset(&a, 0); bset(&b, 1); bset(&sum, 0);
        for (int i = 0; i <= n; i++) { sum = badd(sum, a); c = badd(a, b); a = b; b = c; }
        bprint(sum);
    } else if (mode == 2) {
        int n; if (!(cin >> n)) return 0; Big p; bset(&p, 1);
        for (int i = n; i >= 1; i -= 2) bmul_small(&p, i); bprint(p);
    } else if (mode == 3) {
        string x, y, z, w; if (!(cin >> x >> y >> z >> w)) return 0;
        Big a, b, c, d; bparse(&a, x.c_str()); bparse(&b, y.c_str()); bparse(&c, z.c_str()); bparse(&d, w.c_str());
        int cmp = bcmp(badd(a, b), badd(c, d));
        cout << (cmp < 0 ? "<" : cmp > 0 ? ">" : "=") << '\n';
    } else {
        int n; if (!(cin >> n)) return 0; Big r; bset(&r, 1);
        for (int i = 2; i <= n; i++) bmul_small(&r, i); cout << r.len << '\n';
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [...bigAddSub, ...bigMulDiv, ...bigRecur, ...bigRadix, ...bigMisc, ...bigComposite];
