/**
 * 题库扩容 2027 · 专题八：编码与校验（30 题）
 *
 * 进制转换、Base64/URL/Hex、校验码（和/异或/CRC32/Luhn/ISBN-13）、
 * 游程与变长编码、UTF-8/UTF-16 与莫斯/ROT13/BCD。
 */
import { spec } from './topics-2027-util.mjs';

export const TOPIC = {
  key: 'encoding',
  name: '编码与校验',
  icon: '🧬',
  level: '入门 → 进阶',
  description: '进制转换、Base64/URL/十六进制、常见校验码、游程与变长编码、UTF-8/UTF-16 与莫斯码等实用编码。',
};

const tok = s => `${s}\n`;
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const hexLower = s => Buffer.from(s, 'utf8').toString('hex');
const urlEncode = s => [...Buffer.from(s, 'utf8')].map(b => (
  (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b === 45 || b === 95 || b === 46 || b === 126
    ? String.fromCharCode(b)
    : '%' + b.toString(16).toUpperCase().padStart(2, '0')
)).join('');
const rleEncode = s => {
  let out = '';
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j < s.length && s[j] === s[i]) j += 1;
    out += s[i] + String(j - i);
    i = j;
  }
  return out;
};
const leb128 = n => {
  let v = BigInt(n);
  const parts = [];
  do {
    let b = Number(v & 0x7Fn);
    v >>= 7n;
    if (v) b |= 0x80;
    parts.push(b.toString(16).toUpperCase().padStart(2, '0'));
  } while (v);
  return parts.join(' ');
};
const MORSE_MAP = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---',
  K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-',
  U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
};
const morseEncode = s => s.split(' ').map(w => [...w].map(c => MORSE_MAP[c]).join(' ')).join(' / ');
const bcdEncode = s => {
  const out = [];
  for (let i = 0; i < s.length; i += 2) out.push(s[i] + (i + 1 < s.length ? s[i + 1] : 'F'));
  return out.join(' ');
};

function group({ prefix, tests, input, output, hint, basic, full, kind, variants, code, complexity = 'O(L)' }) {
  return variants.map((v, mode) => spec({
    code: `${prefix}-${v.key}`, title: v.title, difficulty: v.difficulty ?? 30, score: v.score ?? 10,
    kind, body: v.body, explanation: v.explanation, input: v.input || input, output: v.output || output,
    hint: v.hint || hint, basic: v.basic || basic, full: v.full || full, tests: tests(mode),
    ...code(mode), idea: v.idea || hint, complexity: v.complexity || complexity,
  }));
}

/* ① 进制转换 */
const baseTests = mode => ({
  0: ['101101', '0', '11111111', '1000000000000000000',
    '101010101010101010101010101010101010101010101010101010101',
    '111111111111111111111111111111111111111111111111111111111111'],
  1: ['45', '0', '255', '1000000000000000000', '1152921504606846975', '999999999999999999'],
  2: ['2D', '0', 'FF', '7FFFFFFF', 'FFFFFFFFFFFFFFFF', '123456789ABCDEF0'],
  3: ['45', '0', '255', '4294967295', '1000000000000000000', '1152921504606846975'],
  4: ['2 10 101101', '16 8 FF', '8 16 777', '36 10 Z',
    '10 2 1000000000000000000', '16 36 FFFFFFFFFFFFFFFF'],
}[mode].map(tok));

const baseConvert = group({
  prefix: 'ENC', kind: '进制转换', basic: '1 ≤ 数值规模 ≤ 60 位二进制', full: '数值不超过 2^64−1',
  input: '一行，格式见题目描述。', output: '见题目描述。',
  hint: '按位权展开或除基取余；注意 0 单独处理，十六进制及以上输出用大写字母。',
  variants: [
    { key: 'BIN-TO-DEC', title: '二进制转十进制', difficulty: 16, body: '输入一个不超过 60 位的二进制串（无前导零，"0" 除外），输出其十进制表示。', input: '一行一个二进制串 s（1 ≤ |s| ≤ 60）。', output: '一个十进制整数。', explanation: '101101 等于 32+8+4+1=45；"0" 输出 0。' },
    { key: 'DEC-TO-BIN', title: '十进制转二进制', difficulty: 18, body: '输入一个非负整数，输出其不含前导零的二进制表示。', input: '一行一个非负整数 n（0 ≤ n ≤ 10^18）。', output: '二进制串（0 输出 "0"）。', explanation: '45 输出 101101；255 输出 11111111。' },
    { key: 'HEX-TO-DEC', title: '十六进制转十进制', difficulty: 20, body: '输入一个十六进制串（可含大小写字母，无 0x 前缀），输出其十进制表示。', input: '一行一个十六进制串 s（1 ≤ |s| ≤ 16）。', output: '一个非负十进制整数（可能超过 64 位有符号数范围，但不超过 2^64−1）。', explanation: '2D 输出 45；FF 输出 255；FFFFFFFFFFFFFFFF 输出 18446744073709551615。' },
    { key: 'DEC-TO-HEX', title: '十进制转十六进制', difficulty: 20, body: '输入一个非负整数，输出其不含前导零的大写十六进制表示。', input: '一行一个非负整数 n（0 ≤ n ≤ 10^18）。', output: '大写十六进制串（0 输出 "0"）。', explanation: '45 输出 2D；255 输出 FF；4294967295 输出 FFFFFFFF。' },
    { key: 'RADIX-CONVERT', title: '任意进制转换', difficulty: 30, score: 12, body: '输入源进制、目标进制和一个源进制下的非负整数，将其转换为目标进制（大写字母表示 10–35）。', input: '一行三个 token：from target value（2 ≤ from, target ≤ 36；value 为 from 进制数，仅含 0–9 与 A–Z）。', output: '目标进制下的大写表示（0 输出 "0"）。', explanation: '2 10 101101 输出 45；16 8 FF 输出 377；36 10 Z 输出 35。' },
  ],
  tests: baseTests,
  code: mode => ({
    py: String.raw`import sys
MODE = ${mode}
s = sys.stdin.readline().strip()
if MODE == 0:
    print(int(s, 2))
elif MODE == 1:
    print(bin(int(s))[2:])
elif MODE == 2:
    print(int(s, 16))
elif MODE == 3:
    print(format(int(s), 'X'))
else:
    f, t, v = s.split()
    n = int(v, int(f))
    base = int(t)
    digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    out = ''
    if n == 0:
        out = '0'
    while n:
        out = digits[n % base] + out
        n //= base
    print(out)
`,
    c: String.raw`#include <stdio.h>
#include <stdlib.h>
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        char s[80]; if (scanf("%79s", s) != 1) return 0;
        unsigned long long v = 0;
        for (int i = 0; s[i]; i++) v = v * 2 + (unsigned long long)(s[i] - '0');
        printf("%llu\n", v);
    } else if (mode == 1) {
        unsigned long long n; if (scanf("%llu", &n) != 1) return 0;
        if (n == 0) { printf("0\n"); return 0; }
        char b[80]; int k = 0;
        while (n) { b[k++] = (char)('0' + (n & 1)); n >>= 1; }
        while (k--) putchar(b[k]);
        putchar('\n');
    } else if (mode == 2) {
        char s[40]; if (scanf("%39s", s) != 1) return 0;
        printf("%llu\n", strtoull(s, NULL, 16));
    } else if (mode == 3) {
        unsigned long long n; if (scanf("%llu", &n) != 1) return 0;
        if (n == 0) { printf("0\n"); return 0; }
        char b[40]; int k = 0;
        while (n) { int d = (int)(n % 16); b[k++] = (char)(d < 10 ? '0' + d : 'A' + d - 10); n /= 16; }
        while (k--) putchar(b[k]);
        putchar('\n');
    } else {
        int from, to; char s[80];
        if (scanf("%d %d %79s", &from, &to, s) != 3) return 0;
        unsigned long long v = strtoull(s, NULL, from);
        if (v == 0) { printf("0\n"); return 0; }
        char b[80]; int k = 0;
        while (v) { int d = (int)(v % (unsigned long long)to); b[k++] = (char)(d < 10 ? '0' + d : 'A' + d - 10); v /= (unsigned long long)to; }
        while (k--) putchar(b[k]);
        putchar('\n');
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode == 0) {
        string s; if (!(cin >> s)) return 0;
        unsigned long long v = 0;
        for (char c : s) v = v * 2 + (unsigned long long)(c - '0');
        cout << v << '\n';
    } else if (mode == 1) {
        unsigned long long n; if (!(cin >> n)) return 0;
        if (n == 0) { cout << "0\n"; return 0; }
        string b;
        while (n) { b += char('0' + (n & 1)); n >>= 1; }
        reverse(b.begin(), b.end());
        cout << b << '\n';
    } else if (mode == 2) {
        string s; if (!(cin >> s)) return 0;
        cout << stoull(s, nullptr, 16) << '\n';
    } else if (mode == 3) {
        unsigned long long n; if (!(cin >> n)) return 0;
        if (n == 0) { cout << "0\n"; return 0; }
        const char *digits = "0123456789ABCDEF";
        string b;
        while (n) { b += digits[n % 16]; n /= 16; }
        reverse(b.begin(), b.end());
        cout << b << '\n';
    } else {
        int from, to; string s;
        if (!(cin >> from >> to >> s)) return 0;
        unsigned long long v = stoull(s, nullptr, from);
        if (v == 0) { cout << "0\n"; return 0; }
        const char *digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        string b;
        while (v) { b += digits[v % (unsigned long long)to]; v /= (unsigned long long)to; }
        reverse(b.begin(), b.end());
        cout << b << '\n';
    }
    return 0;
}`,
  }),
});

/* ② Base64 / URL / Hex */
const b64Source = [
  'Man', 'Hello, World!', 'abc', 'a',
  'The quick brown fox jumps over the lazy dog',
  'CodeJudge-Encoding-Test-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMNOPQRSTUVWXYZ',
];
const urlSource = [
  'hello world', 'a+b=c&d', 'https://example.com/a b?x=1&y=2', '~user_name-1.0', '100% done',
  'Code Judge 2027 / encoding?q=a b&flag=1#top',
];
const hexSource = [
  'ABC', 'Hello, World!', 'a', '0123456789', 'CodeJudge 2027',
  'Line1: abcXYZ 0123!@#',
];

const netTests = mode => ({
  0: b64Source.map(tok),
  1: b64Source.map(s => tok(b64(s))),
  2: urlSource.map(tok),
  3: urlSource.map(s => tok(urlEncode(s))),
  4: hexSource.map(tok),
  5: hexSource.map(s => tok(hexLower(s))),
}[mode]);

const netCodecs = group({
  prefix: 'ENC', kind: '文本编码', basic: '1 ≤ 行长 ≤ 80（可见 ASCII）', full: '1 ≤ 行长 ≤ 50000（可见 ASCII）',
  input: '一行待处理文本（不含换行）。', output: '见题目描述。',
  hint: 'Base64 每 3 字节一组转 4 个字符，不足补 =；URL 编码保留字母数字与 - _ . ~；十六进制每个字节两位。',
  variants: [
    { key: 'BASE64-ENCODE', title: 'Base64 编码', difficulty: 30, body: '把一行 ASCII 文本按标准 Base64（RFC 4648，含 = 填充、不使用换行）编码后输出。', output: '一行 Base64 字符串。', explanation: 'Man 编码为 TWFu；a 编码为 YQ==。' },
    { key: 'BASE64-DECODE', title: 'Base64 解码', difficulty: 30, body: '输入一行合法的标准 Base64 字符串，解码为原始 ASCII 文本并输出。', input: '一行标准 Base64 字符串（长度是 4 的倍数，仅 A–Z a–z 0–9 + / 与结尾 =）。', output: '一行解码后的文本。', explanation: 'TWFu 解码为 Man；YQ== 解码为 a。' },
    { key: 'URL-ENCODE', title: 'URL 百分号编码', difficulty: 24, body: '对文本做 URL 百分号编码：保留大小写字母、数字和 - _ . ~ 不变，其余每个字节（含空格）写成 % 加两位大写十六进制。', output: '一行编码结果。', explanation: 'hello world 输出 hello%20world；a+b=c&d 输出 a%2Bb%3Dc%26d。' },
    { key: 'URL-DECODE', title: 'URL 百分号解码', difficulty: 24, body: '把文本中的 %XX（十六进制，不区分大小写）还原为对应字节；其余字符（包括 +）按字面保留。', input: '一行合法的 URL 编码文本。', output: '一行解码后的文本。', explanation: 'hello%20world 输出 hello world；a%2Bb%3Dc%26d 输出 a+b=c&d。' },
    { key: 'HEX-ENCODE', title: '十六进制编码', difficulty: 16, body: '把文本每个字节编码为两位小写十六进制字符并连接输出。', output: '一行十六进制串（长度为原文字节数的 2 倍）。', explanation: 'ABC 输出 414243；a 输出 61。' },
    { key: 'HEX-DECODE', title: '十六进制解码', difficulty: 18, body: '把一行十六进制串（每两位表示一个字节）解码为文本并输出。', input: '一行十六进制串（长度为偶数，大小写均可）。', output: '一行解码后的文本。', explanation: '414243 输出 ABC；48656c6c6f 输出 Hello。' },
  ],
  tests: netTests,
  code: mode => ({
    py: String.raw`import sys, base64
MODE = ${mode}
s = sys.stdin.readline().rstrip('\r\n')
if MODE == 0:
    print(base64.b64encode(s.encode('latin-1')).decode())
elif MODE == 1:
    sys.stdout.write(base64.b64decode(s).decode('latin-1') + '\n')
elif MODE == 2:
    keep = set(b'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~')
    print(''.join(chr(b) if b in keep else '%%%02X' % b for b in s.encode('latin-1')))
elif MODE == 3:
    raw = bytearray()
    i = 0
    while i < len(s):
        if s[i] == '%' and i + 2 < len(s):
            raw.append(int(s[i+1:i+3], 16))
            i += 3
        else:
            raw.append(ord(s[i]))
            i += 1
    sys.stdout.write(raw.decode('latin-1') + '\n')
elif MODE == 4:
    print(s.encode('latin-1').hex())
else:
    sys.stdout.write(bytes.fromhex(s).decode('latin-1') + '\n')
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char s[200005], out[400005];
static int b64v(int c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return 0;
}
static int hexv(int c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}
int main(void) {
    int mode = ${mode};
    if (!fgets(s, sizeof(s), stdin)) return 0;
    int n = (int)strlen(s);
    while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
    if (mode == 0) {
        const char *tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        int k = 0;
        for (int i = 0; i < n; i += 3) {
            int a = (unsigned char)s[i];
            int b = i + 1 < n ? (unsigned char)s[i + 1] : 0;
            int c = i + 2 < n ? (unsigned char)s[i + 2] : 0;
            int v = (a << 16) | (b << 8) | c;
            out[k++] = tbl[(v >> 18) & 63];
            out[k++] = tbl[(v >> 12) & 63];
            out[k++] = i + 1 < n ? tbl[(v >> 6) & 63] : '=';
            out[k++] = i + 2 < n ? tbl[v & 63] : '=';
        }
        out[k] = 0; printf("%s\n", out);
    } else if (mode == 1) {
        int len = n;
        while (len > 0 && s[len - 1] == '=') len--;
        int k = 0;
        for (int i = 0; i < len; i += 4) {
            int v = 0, cnt = 0;
            for (int j = 0; j < 4; j++) {
                v = (v << 6) | (i + j < len ? b64v((unsigned char)s[i + j]) : 0);
                if (i + j < len) cnt++;
            }
            if (cnt > 1) out[k++] = (char)((v >> 16) & 255);
            if (cnt > 2) out[k++] = (char)((v >> 8) & 255);
            if (cnt > 3) out[k++] = (char)(v & 255);
        }
        out[k] = 0; printf("%s\n", out);
    } else if (mode == 2) {
        const char *hex = "0123456789ABCDEF";
        int k = 0;
        for (int i = 0; i < n; i++) {
            unsigned char c = (unsigned char)s[i];
            if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
                || c == '-' || c == '_' || c == '.' || c == '~') out[k++] = (char)c;
            else { out[k++] = '%'; out[k++] = hex[c >> 4]; out[k++] = hex[c & 15]; }
        }
        out[k] = 0; printf("%s\n", out);
    } else if (mode == 3) {
        int k = 0;
        for (int i = 0; i < n; i++) {
            if (s[i] == '%' && i + 2 < n && hexv((unsigned char)s[i + 1]) >= 0 && hexv((unsigned char)s[i + 2]) >= 0) {
                out[k++] = (char)(hexv((unsigned char)s[i + 1]) * 16 + hexv((unsigned char)s[i + 2]));
                i += 2;
            } else out[k++] = s[i];
        }
        out[k] = 0; printf("%s\n", out);
    } else if (mode == 4) {
        const char *hex = "0123456789abcdef";
        int k = 0;
        for (int i = 0; i < n; i++) {
            unsigned char c = (unsigned char)s[i];
            out[k++] = hex[c >> 4]; out[k++] = hex[c & 15];
        }
        out[k] = 0; printf("%s\n", out);
    } else {
        int k = 0;
        for (int i = 0; i + 1 < n; i += 2) {
            int hi = hexv((unsigned char)s[i]), lo = hexv((unsigned char)s[i + 1]);
            out[k++] = (char)(hi * 16 + lo);
        }
        out[k] = 0; printf("%s\n", out);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
static int b64v(char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return 0;
}
static int hexv(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}
int main() {
    int mode = ${mode};
    string s; if (!getline(cin, s)) return 0;
    while (!s.empty() && (s.back() == '\r' || s.back() == '\n')) s.pop_back();
    int n = (int)s.size();
    string out;
    if (mode == 0) {
        const string tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (int i = 0; i < n; i += 3) {
            int a = (unsigned char)s[i];
            int b = i + 1 < n ? (unsigned char)s[i + 1] : 0;
            int c = i + 2 < n ? (unsigned char)s[i + 2] : 0;
            int v = (a << 16) | (b << 8) | c;
            out += tbl[(v >> 18) & 63]; out += tbl[(v >> 12) & 63];
            out += i + 1 < n ? tbl[(v >> 6) & 63] : '=';
            out += i + 2 < n ? tbl[v & 63] : '=';
        }
    } else if (mode == 1) {
        int len = n; while (len > 0 && s[len - 1] == '=') len--;
        for (int i = 0; i < len; i += 4) {
            int v = 0, cnt = 0;
            for (int j = 0; j < 4; j++) {
                v = (v << 6) | (i + j < len ? b64v(s[i + j]) : 0);
                if (i + j < len) cnt++;
            }
            if (cnt > 1) out += char((v >> 16) & 255);
            if (cnt > 2) out += char((v >> 8) & 255);
            if (cnt > 3) out += char(v & 255);
        }
    } else if (mode == 2) {
        const char *hex = "0123456789ABCDEF";
        for (int i = 0; i < n; i++) {
            unsigned char c = (unsigned char)s[i];
            if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
                || c == '-' || c == '_' || c == '.' || c == '~') out += (char)c;
            else { out += '%'; out += hex[c >> 4]; out += hex[c & 15]; }
        }
    } else if (mode == 3) {
        for (int i = 0; i < n; i++) {
            if (s[i] == '%' && i + 2 < n && hexv(s[i + 1]) >= 0 && hexv(s[i + 2]) >= 0) {
                out += char(hexv(s[i + 1]) * 16 + hexv(s[i + 2]));
                i += 2;
            } else out += s[i];
        }
    } else if (mode == 4) {
        const char *hex = "0123456789abcdef";
        for (int i = 0; i < n; i++) {
            unsigned char c = (unsigned char)s[i];
            out += hex[c >> 4]; out += hex[c & 15];
        }
    } else {
        for (int i = 0; i + 1 < n; i += 2) out += char(hexv(s[i]) * 16 + hexv(s[i + 1]));
    }
    cout << out << '\n';
    return 0;
}`,
  }),
});

/* ③ 校验码 */
const checkStrings = ['ABC', 'hello', '12345', 'A', 'The quick brown fox jumps over the lazy dog', 'CodeJudge-Encoding-2027'];
const checkTests = mode => ({
  0: checkStrings.map(tok),
  1: checkStrings.map(tok),
  2: ['123456789', 'hello', 'ABC', '0', 'The quick brown fox jumps over the lazy dog', 'CodeJudge-Encoding-2027'].map(tok),
  3: ['79927398713', '79927398710', '0', '4111111111111111', '1234567812345670', '1234567890123452'].map(tok),
  4: ['9780306406157', '9783161484100', '9780306406158', '1234567890128', '0000000000000', '9781234567897'].map(tok),
}[mode]);

const checks = group({
  prefix: 'ENC', kind: '校验与检测', basic: '1 ≤ 行长 ≤ 80', full: '1 ≤ 行长 ≤ 50000',
  input: '一行待校验文本。', output: '见题目描述。',
  hint: '逐字符累加/异或/查表；Luhn 从右往左隔位翻倍；ISBN-13 交替乘 1 与 3。',
  variants: [
    { key: 'SUM-CHECK', title: '字节累加校验', difficulty: 18, body: '把一行文本各字符的字节值相加，取模 256，输出两位大写十六进制。', output: '两位大写十六进制数（不足两位前补 0）。', explanation: 'ABC 的字节和是 65+66+67=198，输出 C6；A 输出 41。' },
    { key: 'XOR-CHECK', title: '异或校验', difficulty: 18, body: '把一行文本各字符的字节值逐一异或，结果用两位大写十六进制输出。', output: '两位大写十六进制数。', explanation: 'A 的异或结果就是 41；ABC 输出 40（0x41^0x42^0x43=0x40）。' },
    { key: 'CRC32', title: 'CRC32 校验', difficulty: 34, score: 15, body: '计算文本的 CRC-32（IEEE 802.3：多项式 0xEDB88320 反射算法，初值与结果均异或 0xFFFFFFFF），输出 8 位小写十六进制。', output: '8 位小写十六进制数。', explanation: '123456789 的 CRC32 为 cbf43926；hello 为 3610a686。' },
    { key: 'LUHN-VALID', title: 'Luhn 校验', difficulty: 28, body: '判断一行数字串是否通过 Luhn 校验：从右往左，偶数位（从右数第 2、4…位）数字乘 2，若大于 9 则减 9，全部相加能被 10 整除则合法。输出 YES 或 NO。', input: '一行仅含数字的字符串（1 ≤ 长度 ≤ 30）。', output: 'YES 或 NO。', explanation: '79927398713 合法输出 YES；79927398710 输出 NO；0 输出 YES。' },
    { key: 'ISBN13-VALID', title: 'ISBN-13 校验', difficulty: 24, body: '判断一行 13 位数字是否为合法 ISBN-13：从左到右奇数位（1、3…13）乘 1、偶数位乘 3，总和能被 10 整除则为合法。输出 YES 或 NO。', input: '一行数字串（长度不一定是 13）。', output: 'YES 或 NO。', explanation: '9780306406157 合法输出 YES；9780306406158 输出 NO。' },
  ],
  tests: checkTests,
  code: mode => ({
    py: String.raw`import sys, zlib
MODE = ${mode}
s = sys.stdin.readline().rstrip('\r\n')
if MODE == 0:
    print('%02X' % (sum(s.encode('latin-1')) % 256))
elif MODE == 1:
    x = 0
    for b in s.encode('latin-1'):
        x ^= b
    print('%02X' % x)
elif MODE == 2:
    print('%08x' % (zlib.crc32(s.encode('latin-1')) & 0xffffffff))
elif MODE == 3:
    ok = len(s) > 0 and s.isdigit()
    total = 0
    for i, ch in enumerate(reversed(s)):
        d = ord(ch) - 48
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    print('YES' if ok and total % 10 == 0 else 'NO')
else:
    ok = len(s) == 13 and s.isdigit()
    total = sum((ord(ch) - 48) * (1 if i % 2 == 0 else 3) for i, ch in enumerate(s))
    print('YES' if ok and total % 10 == 0 else 'NO')
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char s[200005];
int main(void) {
    int mode = ${mode};
    if (!fgets(s, sizeof(s), stdin)) s[0] = 0;
    int n = (int)strlen(s);
    while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
    if (mode == 0) {
        unsigned sum = 0;
        for (int i = 0; i < n; i++) sum = (sum + (unsigned char)s[i]) & 255u;
        printf("%02X\n", sum);
    } else if (mode == 1) {
        unsigned x = 0;
        for (int i = 0; i < n; i++) x ^= (unsigned char)s[i];
        printf("%02X\n", x);
    } else if (mode == 2) {
        unsigned crc = 0xFFFFFFFFu;
        for (int i = 0; i < n; i++) {
            crc ^= (unsigned char)s[i];
            for (int b = 0; b < 8; b++) crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
        }
        crc ^= 0xFFFFFFFFu;
        printf("%08x\n", crc);
    } else if (mode == 3) {
        int sum = 0, ok = n > 0;
        for (int i = 0; i < n; i++) {
            if (s[i] < '0' || s[i] > '9') { ok = 0; break; }
            int d = s[i] - '0';
            if ((n - 1 - i) % 2 == 1) { d *= 2; if (d > 9) d -= 9; }
            sum += d;
        }
        printf("%s\n", ok && sum % 10 == 0 ? "YES" : "NO");
    } else {
        int sum = 0, ok = n == 13;
        if (ok) for (int i = 0; i < 13; i++) {
            if (s[i] < '0' || s[i] > '9') { ok = 0; break; }
            sum += (s[i] - '0') * (i % 2 == 0 ? 1 : 3);
        }
        printf("%s\n", ok && sum % 10 == 0 ? "YES" : "NO");
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    string s; if (!getline(cin, s)) return 0;
    while (!s.empty() && (s.back() == '\r' || s.back() == '\n')) s.pop_back();
    int n = (int)s.size();
    if (mode == 0) {
        unsigned sum = 0;
        for (unsigned char c : s) sum = (sum + c) & 255u;
        printf("%02X\n", sum);
    } else if (mode == 1) {
        unsigned x = 0;
        for (unsigned char c : s) x ^= c;
        printf("%02X\n", x);
    } else if (mode == 2) {
        unsigned crc = 0xFFFFFFFFu;
        for (unsigned char c : s) {
            crc ^= c;
            for (int b = 0; b < 8; b++) crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
        }
        crc ^= 0xFFFFFFFFu;
        printf("%08x\n", crc);
    } else if (mode == 3) {
        int sum = 0, ok = n > 0;
        for (int i = 0; i < n; i++) {
            if (!isdigit((unsigned char)s[i])) { ok = 0; break; }
            int d = s[i] - '0';
            if ((n - 1 - i) % 2 == 1) { d *= 2; if (d > 9) d -= 9; }
            sum += d;
        }
        cout << (ok && sum % 10 == 0 ? "YES" : "NO") << '\n';
    } else {
        int sum = 0, ok = n == 13;
        if (ok) for (int i = 0; i < 13; i++) {
            if (!isdigit((unsigned char)s[i])) { ok = 0; break; }
            sum += (s[i] - '0') * (i % 2 == 0 ? 1 : 3);
        }
        cout << (ok && sum % 10 == 0 ? "YES" : "NO") << '\n';
    }
    return 0;
}`,
  }),
});

/* ④ 游程与变长编码 */
const rleSource = [
  'aaabbc', 'abc', 'aaaa', 'aabbbbaa',
  'a'.repeat(60) + 'b'.repeat(40) + 'c'.repeat(20),
  'abcdefghij'.repeat(12),
];
const varintValues = ['0', '1', '127', '300', '624485', '1000000000000000000'];

const rleTests = mode => ({
  0: rleSource.map(tok),
  1: rleSource.map(s => tok(rleEncode(s))),
  2: varintValues.map(v => tok(v)),
  3: varintValues.map(v => tok(leb128(v))),
}[mode]);

const compCodes = group({
  prefix: 'ENC', kind: '压缩与变长编码', basic: '1 ≤ |s| ≤ 60 或数值 ≤ 10^6', full: '1 ≤ |s| ≤ 100000 或数值 ≤ 10^18',
  input: '一行，见题目描述。', output: '见题目描述。',
  hint: '游程编码按连续相同字符分组；LEB128 每字节低 7 位存数据，最高位表示是否还有后续字节。',
  variants: [
    { key: 'RLE-ENCODE', title: '游程编码', difficulty: 22, body: '输入一行仅由小写字母组成的字符串，按「字符+连续出现次数（十进制）」输出其游程编码，例如 aaabbc 编码为 a3b2c1。', input: '一行仅含小写字母的字符串 s（1 ≤ |s| ≤ 100000）。', output: '一行游程编码结果。', explanation: 'aaabbc 输出 a3b2c1；abc 输出 a1b1c1。' },
    { key: 'RLE-DECODE', title: '游程解码', difficulty: 22, body: '输入一行合法的游程编码（字母后跟十进制正整数次数，如 a3b2c1），还原原始字符串并输出。', input: '一行合法游程编码，解码后长度不超过 100000。', output: '一行原始字符串。', explanation: 'a3b2c1 输出 aaabbc；a1b1c1 输出 abc。' },
    { key: 'VARINT-ENCODE', title: 'LEB128 变长整数编码', difficulty: 32, body: '把非负整数按无符号 LEB128 编码为若干字节：每字节低 7 位为数据，若还有后续字节则最高位置 1。输出各字节的两位大写十六进制，空格分隔。', input: '一行一个非负整数 n（0 ≤ n ≤ 10^18）。', output: '一行若干两位大写十六进制字节，空格分隔。', explanation: '0 输出 00；127 输出 7F；300 输出 AC 02；1 输出 01。' },
    { key: 'VARINT-DECODE', title: 'LEB128 变长整数解码', difficulty: 32, body: '输入一行无符号 LEB128 字节序列（两位十六进制，空格分隔，合法编码且值不超过 10^18），输出其十进制值。', output: '一个十进制整数。', explanation: 'AC 02 解码为 300；E5 8E 26 解码为 624485。' },
  ],
  tests: rleTests,
  code: mode => ({
    py: String.raw`import sys
MODE = ${mode}
s = sys.stdin.readline().rstrip('\r\n')
if MODE == 0:
    out = []
    i = 0
    while i < len(s):
        j = i
        while j < len(s) and s[j] == s[i]:
            j += 1
        out.append(s[i] + str(j - i))
        i = j
    print(''.join(out))
elif MODE == 1:
    out = []
    i = 0
    while i < len(s):
        c = s[i]
        i += 1
        num = 0
        while i < len(s) and s[i].isdigit():
            num = num * 10 + (ord(s[i]) - 48)
            i += 1
        out.append(c * num)
    print(''.join(out))
elif MODE == 2:
    n = int(s)
    parts = []
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            b |= 0x80
        parts.append('%02X' % b)
        if not n:
            break
    print(' '.join(parts))
else:
    val = 0
    shift = 0
    for t in s.split():
        b = int(t, 16)
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            break
        shift += 7
    print(val)
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char s[200005];
int main(void) {
    int mode = ${mode};
    if (mode == 0 || mode == 1) {
        if (scanf("%199999s", s) != 1) return 0;
        int n = (int)strlen(s);
        if (mode == 0) {
            for (int i = 0; i < n;) {
                int j = i;
                while (j < n && s[j] == s[i]) j++;
                printf("%c%d", s[i], j - i);
                i = j;
            }
            printf("\n");
        } else {
            for (int i = 0; i < n;) {
                char c = s[i++];
                int cnt = 0;
                while (i < n && s[i] >= '0' && s[i] <= '9') {
                    cnt = cnt * 10 + (s[i] - '0');
                    i++;
                }
                for (int k = 0; k < cnt; k++) putchar(c);
            }
            printf("\n");
        }
    } else if (mode == 2) {
        unsigned long long n; if (scanf("%llu", &n) != 1) return 0;
        do {
            unsigned b = (unsigned)(n & 0x7F);
            n >>= 7;
            if (n) b |= 0x80;
            printf("%02X%s", b, n ? " " : "");
        } while (n);
        printf("\n");
    } else {
        unsigned b, shift = 0;
        unsigned long long val = 0;
        while (scanf("%x", &b) == 1) {
            val |= (unsigned long long)(b & 0x7F) << shift;
            if (!(b & 0x80)) break;
            shift += 7;
        }
        printf("%llu\n", val);
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode == 0 || mode == 1) {
        string s; if (!(cin >> s)) return 0;
        int n = (int)s.size();
        if (mode == 0) {
            for (int i = 0; i < n;) {
                int j = i;
                while (j < n && s[j] == s[i]) j++;
                cout << s[i] << (j - i);
                i = j;
            }
            cout << '\n';
        } else {
            for (int i = 0; i < n;) {
                char c = s[i++];
                int cnt = 0;
                while (i < n && isdigit((unsigned char)s[i])) { cnt = cnt * 10 + (s[i] - '0'); i++; }
                cout << string(cnt, c);
            }
            cout << '\n';
        }
    } else if (mode == 2) {
        unsigned long long n; if (!(cin >> n)) return 0;
        bool first = true;
        do {
            unsigned b = (unsigned)(n & 0x7F);
            n >>= 7;
            if (n) b |= 0x80;
            if (!first) cout << ' ';
            first = false;
            cout << hex << uppercase << setw(2) << setfill('0') << b;
            cout << dec;
        } while (n);
        cout << '\n';
    } else {
        unsigned b, shift = 0;
        unsigned long long val = 0;
        while (cin >> hex >> b) {
            val |= (unsigned long long)(b & 0x7F) << shift;
            if (!(b & 0x80)) break;
            shift += 7;
        }
        cout << val << '\n';
    }
    return 0;
}`,
  }),
});

/* ⑤ UTF-8 与 UTF-16 */
const utf8EncodeCases = ['65', '233', '8364', '128512', '0', '1114111'];
const utf8DecodeCases = ['41', 'C3 A9', 'E2 82 AC', 'F0 9F 98 80', '00', 'F4 8F BF BF'];
const utf8LengthCases = ['0', '127', '128', '2047', '2048', '65535', '65536', '1114111'];
const utf8ValidCases = ['C3 A9', 'E4 B8 AD', 'F0 9F 98 80', '41', 'C0 80', 'ED A0 80', 'F4 90 80 80', 'E4 B8'];
const surrogateCases = ['65', '20013', '128512', '65536', '65535', '1114111'];

const unicodeTests = mode => ({
  0: utf8EncodeCases.map(tok),
  1: utf8DecodeCases.map(tok),
  2: utf8LengthCases.map(tok),
  3: utf8ValidCases.map(tok),
  4: surrogateCases.map(tok),
}[mode]);

const unicodeCodes = group({
  prefix: 'ENC', kind: 'Unicode 编码', basic: '码点 1 ≤ U+007F 或 1–4 字节序列', full: '码点不超过 U+10FFFF',
  input: '一行，见题目描述。', output: '见题目描述。',
  hint: 'UTF-8 按码点范围决定 1–4 字节，续字节以 10 开头；增补平面用代理对表示，高代理 D800–DBFF、低代理 DC00–DFFF。',
  variants: [
    { key: 'UTF8-ENCODE', title: '码点转 UTF-8', difficulty: 32, body: '输入一个 Unicode 码点的十进制值，输出其 UTF-8 编码的各字节（两位大写十六进制，空格分隔）。', input: '一行一个整数 cp（0 ≤ cp ≤ 1114111）。', output: '一行 1–4 个两位大写十六进制字节，空格分隔。', explanation: '65 输出 41；8364（€）输出 E2 82 AC；128512（😀）输出 F0 9F 98 80。' },
    { key: 'UTF8-DECODE', title: 'UTF-8 转码点', difficulty: 32, body: '输入一行合法的 UTF-8 字节序列（两位十六进制，空格分隔），解码出对应的 Unicode 码点，按 U+XXXX 形式输出（至少 4 位十六进制，大写）。', input: '一行 1–4 个两位十六进制字节，空格分隔。', output: 'U+XXXX 形式。', explanation: '41 输出 U+0041；E2 82 AC 输出 U+20AC；F0 9F 98 80 输出 U+1F600。' },
    { key: 'UTF8-LENGTH', title: 'UTF-8 字节长度', difficulty: 20, body: '输入一个 Unicode 码点（十进制），输出它按 UTF-8 编码需要的字节数。', input: '一行一个整数 cp（0 ≤ cp ≤ 1114111）。', output: '一个整数（1–4）。', explanation: '0 与 127 输出 1；128 与 2047 输出 2；2048 与 65535 输出 3；65536 输出 4。' },
    { key: 'UTF8-VALID', title: 'UTF-8 合法性校验', difficulty: 38, score: 15, body: '输入一行字节序列（两位十六进制，空格分隔），判断它是否为合法 UTF-8 编码：拒绝过长编码、代理码点、超过 U+10FFFF 的码点与截断序列。输出 YES 或 NO。', input: '一行 1–8 个两位十六进制字节，空格分隔。', output: 'YES 或 NO。', explanation: 'C3 A9 与 E4 B8 AD 合法输出 YES；C0 80（过长编码）、ED A0 80（代理码点）、F4 90 80 80（超出范围）输出 NO。' },
    { key: 'UTF16-SURROGATE', title: 'UTF-16 码元编码', difficulty: 30, body: '输入一个 Unicode 码点（十进制），输出其 UTF-16 编码的码元（4 位大写十六进制）。BMP 内输出 1 个码元；增补平面输出高、低代理两个码元，空格分隔。', input: '一行一个整数 cp（0 ≤ cp ≤ 1114111）。', output: '1 个或 2 个四位大写十六进制码元。', explanation: '20013（中）输出 4E2D；128512（😀）输出 D83D DE00；65536 输出 D800 DC00。' },
  ],
  tests: unicodeTests,
  code: mode => ({
    py: String.raw`import sys
MODE = ${mode}
s = sys.stdin.readline().strip()
if MODE == 0:
    cp = int(s)
    if cp <= 0x7F:
        bs = [cp]
    elif cp <= 0x7FF:
        bs = [0xC0 | (cp >> 6), 0x80 | (cp & 0x3F)]
    elif cp <= 0xFFFF:
        bs = [0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F)]
    else:
        bs = [0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F)]
    print(' '.join('%02X' % b for b in bs))
elif MODE == 1:
    bs = [int(x, 16) for x in s.split()]
    if bs[0] <= 0x7F:
        cp = bs[0]
    elif bs[0] >> 5 == 0b110:
        cp = ((bs[0] & 0x1F) << 6) | (bs[1] & 0x3F)
    elif bs[0] >> 4 == 0b1110:
        cp = ((bs[0] & 0x0F) << 12) | ((bs[1] & 0x3F) << 6) | (bs[2] & 0x3F)
    else:
        cp = ((bs[0] & 0x07) << 18) | ((bs[1] & 0x3F) << 12) | ((bs[2] & 0x3F) << 6) | (bs[3] & 0x3F)
    print('U+%04X' % cp)
elif MODE == 2:
    cp = int(s)
    print(1 if cp <= 0x7F else 2 if cp <= 0x7FF else 3 if cp <= 0xFFFF else 4)
elif MODE == 3:
    try:
        bs = bytes(int(x, 16) for x in s.split())
        if not bs:
            raise ValueError
        bs.decode('utf-8')
        print('YES')
    except (ValueError, UnicodeDecodeError):
        print('NO')
else:
    cp = int(s)
    if cp <= 0xFFFF:
        print('%04X' % cp)
    else:
        v = cp - 0x10000
        print('%04X %04X' % (0xD800 + (v >> 10), 0xDC00 + (v & 0x3FF)))
`,
    c: String.raw`#include <stdio.h>
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        unsigned cp; if (scanf("%u", &cp) != 1) return 0;
        if (cp <= 0x7F) printf("%02X\n", cp);
        else if (cp <= 0x7FF) printf("%02X %02X\n", 0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
        else if (cp <= 0xFFFF) printf("%02X %02X %02X\n", 0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
        else printf("%02X %02X %02X %02X\n", 0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
    } else if (mode == 1) {
        int b[8], n = 0, x;
        while (scanf("%x", &x) == 1 && n < 8) b[n++] = x;
        unsigned cp;
        if (b[0] <= 0x7F) cp = (unsigned)b[0];
        else if ((b[0] >> 5) == 6) cp = ((unsigned)(b[0] & 0x1F) << 6) | (unsigned)(b[1] & 0x3F);
        else if ((b[0] >> 4) == 14) cp = ((unsigned)(b[0] & 0x0F) << 12) | ((unsigned)(b[1] & 0x3F) << 6) | (unsigned)(b[2] & 0x3F);
        else cp = ((unsigned)(b[0] & 0x07) << 18) | ((unsigned)(b[1] & 0x3F) << 12) | ((unsigned)(b[2] & 0x3F) << 6) | (unsigned)(b[3] & 0x3F);
        printf("U+%04X\n", cp);
    } else if (mode == 2) {
        unsigned cp; if (scanf("%u", &cp) != 1) return 0;
        int len = cp <= 0x7F ? 1 : cp <= 0x7FF ? 2 : cp <= 0xFFFF ? 3 : 4;
        printf("%d\n", len);
    } else if (mode == 3) {
        int b[16], n = 0, x;
        while (scanf("%x", &x) == 1 && n < 16) b[n++] = x;
        int ok = n > 0, i = 0;
        while (ok && i < n) {
            int c = b[i];
            if (c <= 0x7F) i += 1;
            else if (c >= 0xC2 && c <= 0xDF) {
                if (i + 1 < n && b[i + 1] >= 0x80 && b[i + 1] <= 0xBF) i += 2; else ok = 0;
            } else if (c >= 0xE0 && c <= 0xEF) {
                if (i + 2 < n) {
                    int c1 = b[i + 1], c2 = b[i + 2];
                    int c1ok = c == 0xE0 ? (c1 >= 0xA0 && c1 <= 0xBF)
                        : c == 0xED ? (c1 >= 0x80 && c1 <= 0x9F)
                        : (c1 >= 0x80 && c1 <= 0xBF);
                    if (c1ok && c2 >= 0x80 && c2 <= 0xBF) i += 3; else ok = 0;
                } else ok = 0;
            } else if (c >= 0xF0 && c <= 0xF4) {
                if (i + 3 < n) {
                    int c1 = b[i + 1];
                    int c1ok = c == 0xF0 ? (c1 >= 0x90 && c1 <= 0xBF)
                        : c == 0xF4 ? (c1 >= 0x80 && c1 <= 0x8F)
                        : (c1 >= 0x80 && c1 <= 0xBF);
                    if (c1ok && b[i + 2] >= 0x80 && b[i + 2] <= 0xBF && b[i + 3] >= 0x80 && b[i + 3] <= 0xBF) i += 4; else ok = 0;
                } else ok = 0;
            } else ok = 0;
        }
        printf("%s\n", ok ? "YES" : "NO");
    } else {
        unsigned cp; if (scanf("%u", &cp) != 1) return 0;
        if (cp <= 0xFFFF) printf("%04X\n", cp);
        else {
            unsigned v = cp - 0x10000u;
            printf("%04X %04X\n", 0xD800u + (v >> 10), 0xDC00u + (v & 0x3FFu));
        }
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
int main() {
    int mode = ${mode};
    if (mode == 0) {
        unsigned cp; if (!(cin >> cp)) return 0;
        vector<unsigned> b;
        if (cp <= 0x7F) b = {cp};
        else if (cp <= 0x7FF) b = {0xC0u | (cp >> 6), 0x80u | (cp & 0x3Fu)};
        else if (cp <= 0xFFFF) b = {0xE0u | (cp >> 12), 0x80u | ((cp >> 6) & 0x3Fu), 0x80u | (cp & 0x3Fu)};
        else b = {0xF0u | (cp >> 18), 0x80u | ((cp >> 12) & 0x3Fu), 0x80u | ((cp >> 6) & 0x3Fu), 0x80u | (cp & 0x3Fu)};
        for (size_t i = 0; i < b.size(); i++) { if (i) cout << ' '; printf("%02X", b[i]); }
        cout << '\n';
    } else if (mode == 1) {
        vector<int> b; int x;
        while (cin >> hex >> x) b.push_back(x);
        unsigned cp;
        if (b[0] <= 0x7F) cp = (unsigned)b[0];
        else if ((b[0] >> 5) == 6) cp = ((unsigned)(b[0] & 0x1F) << 6) | (unsigned)(b[1] & 0x3F);
        else if ((b[0] >> 4) == 14) cp = ((unsigned)(b[0] & 0x0F) << 12) | ((unsigned)(b[1] & 0x3F) << 6) | (unsigned)(b[2] & 0x3F);
        else cp = ((unsigned)(b[0] & 0x07) << 18) | ((unsigned)(b[1] & 0x3F) << 12) | ((unsigned)(b[2] & 0x3F) << 6) | (unsigned)(b[3] & 0x3F);
        printf("U+%04X\n", cp);
    } else if (mode == 2) {
        unsigned cp; if (!(cin >> cp)) return 0;
        cout << (cp <= 0x7F ? 1 : cp <= 0x7FF ? 2 : cp <= 0xFFFF ? 3 : 4) << '\n';
    } else if (mode == 3) {
        vector<int> b; int x;
        while (cin >> hex >> x) b.push_back(x);
        int n = (int)b.size(), ok = n > 0;
        for (int i = 0; ok && i < n;) {
            int c = b[i];
            if (c <= 0x7F) i += 1;
            else if (c >= 0xC2 && c <= 0xDF) { if (i + 1 < n && b[i + 1] >= 0x80 && b[i + 1] <= 0xBF) i += 2; else ok = 0; }
            else if (c >= 0xE0 && c <= 0xEF) {
                if (i + 2 < n) {
                    int c1 = b[i + 1], c2 = b[i + 2];
                    bool c1ok = c == 0xE0 ? (c1 >= 0xA0 && c1 <= 0xBF)
                        : c == 0xED ? (c1 >= 0x80 && c1 <= 0x9F) : (c1 >= 0x80 && c1 <= 0xBF);
                    if (c1ok && c2 >= 0x80 && c2 <= 0xBF) i += 3; else ok = 0;
                } else ok = 0;
            } else if (c >= 0xF0 && c <= 0xF4) {
                if (i + 3 < n) {
                    int c1 = b[i + 1];
                    bool c1ok = c == 0xF0 ? (c1 >= 0x90 && c1 <= 0xBF)
                        : c == 0xF4 ? (c1 >= 0x80 && c1 <= 0x8F) : (c1 >= 0x80 && c1 <= 0xBF);
                    if (c1ok && b[i + 2] >= 0x80 && b[i + 2] <= 0xBF && b[i + 3] >= 0x80 && b[i + 3] <= 0xBF) i += 4; else ok = 0;
                } else ok = 0;
            } else ok = 0;
        }
        cout << (ok ? "YES" : "NO") << '\n';
    } else {
        unsigned cp; if (!(cin >> cp)) return 0;
        if (cp <= 0xFFFF) printf("%04X\n", cp);
        else {
            unsigned v = cp - 0x10000u;
            printf("%04X %04X\n", 0xD800u + (v >> 10), 0xDC00u + (v & 0x3FFu));
        }
    }
    return 0;
}`,
  }),
});

/* ⑥ 莫斯码 / ROT13 / BCD */
const morseSource = ['SOS', 'HELLO WORLD', 'ABC 123', 'A', 'THE QUICK BROWN FOX', 'CODE JUDGE 2027'];
const rotSource = ['Hello, World!', 'abc', 'XYZ', 'The Quick Brown Fox 123!', 'uryyb', 'aA zZ'];
const bcdSource = ['1234', '123', '0', '9', '999999', '100000000000000000'];

const practicalTests = mode => ({
  0: morseSource.map(tok),
  1: morseSource.map(s => tok(morseEncode(s))),
  2: rotSource.map(tok),
  3: bcdSource.map(tok),
  4: bcdSource.map(s => tok(bcdEncode(s))),
}[mode]);

const practicalCodes = group({
  prefix: 'ENC', kind: '实用编码', basic: '1 ≤ 行长 ≤ 30', full: '1 ≤ 行长 ≤ 100000；整数不超过 20 位',
  input: '一行，见题目描述。', output: '见题目描述。',
  hint: '莫斯码用固定码表逐字符替换，单词用 / 分隔；ROT13 只把字母后移 13 位；BCD 每两位数字压成一个字节，奇数位补 F。',
  variants: [
    { key: 'MORSE-ENCODE', title: '莫斯码编码', difficulty: 24, body: '输入一行由大写字母和数字组成的单词（单词间单个空格），把每个字符转换为标准国际莫斯码，同一单词内码之间用单个空格分隔，单词之间用 " / "（空格斜杠空格）分隔。', input: '一行 1–20 个单词，每个单词仅含 A–Z 与 0–9，单词间单个空格。', output: '一行莫斯码，字母码间一个空格，单词间 " / "。', explanation: 'SOS 输出 ... --- ...；ABC 123 输出 .- -... -.-. / .---- ..--- ...--。' },
    { key: 'MORSE-DECODE', title: '莫斯码解码', difficulty: 24, body: '输入一行合法的莫斯码（字母码之间单个空格，单词间用 / 分隔），还原为大写字母和数字组成的原文，单词之间用一个空格分隔。', input: '一行合法莫斯码。', output: '一行解码后的原文。', explanation: '... --- ... 解码为 SOS；... --- ... / --- -.- 解码为 SOS OK。' },
    { key: 'ROT13', title: 'ROT13 文本变换', difficulty: 18, body: '把文本中的英文字母按字母表循环后移 13 位（大小写各自循环），非字母字符原样输出。', input: '一行可含空格与标点的 ASCII 文本。', output: '一行变换后的文本。', explanation: 'Hello, World! 输出 Uryyb, Jbeyq!；abc 输出 nop。' },
    { key: 'BCD-ENCODE', title: '压缩 BCD 编码', difficulty: 26, body: '把十进制数字串每两位压缩为一个字节：前一位在高 4 位，后一位在低 4 位；位数为奇数时最后一位在高 4 位，低 4 位补 F。输出各字节的两位大写十六进制，空格分隔。', input: '一行非负十进制整数串（1 ≤ 长度 ≤ 20）。', output: '一行若干两位大写十六进制字节，空格分隔。', explanation: '1234 输出 12 34；123 输出 12 3F；0 输出 0F。' },
    { key: 'BCD-DECODE', title: '压缩 BCD 解码', difficulty: 26, body: '输入一行压缩 BCD 字节序列（两位大写十六进制，空格分隔，奇数位编码的低半字节为 F），还原十进制数字串并输出。', input: '一行若干两位十六进制字节，空格分隔。', output: '一行十进制数字串。', explanation: '12 34 输出 1234；12 3F 输出 123；0F 输出 0。' },
  ],
  tests: practicalTests,
  code: mode => ({
    py: String.raw`import sys, codecs
MODE = ${mode}
s = sys.stdin.readline().rstrip('\r\n')
MORSE = {
    'A': '.-', 'B': '-...', 'C': '-.-.', 'D': '-..', 'E': '.', 'F': '..-.', 'G': '--.', 'H': '....',
    'I': '..', 'J': '.---', 'K': '-.-', 'L': '.-..', 'M': '--', 'N': '-.', 'O': '---', 'P': '.--.',
    'Q': '--.-', 'R': '.-.', 'S': '...', 'T': '-', 'U': '..-', 'V': '...-', 'W': '.--', 'X': '-..-',
    'Y': '-.--', 'Z': '--..', '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-',
    '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
}
REV = {v: k for k, v in MORSE.items()}
if MODE == 0:
    print(' / '.join(' '.join(MORSE[ch] for ch in w) for w in s.split()))
elif MODE == 1:
    out = []
    for t in s.split():
        out.append(' ' if t == '/' else REV[t])
    print(''.join(out))
elif MODE == 2:
    print(codecs.decode(s, 'rot13'))
elif MODE == 3:
    parts = []
    for i in range(0, len(s), 2):
        hi = s[i]
        lo = s[i + 1] if i + 1 < len(s) else 'F'
        parts.append((hi + lo).upper())
    print(' '.join(parts))
else:
    out = []
    for t in s.split():
        b = int(t, 16)
        hi = (b >> 4) & 15
        lo = b & 15
        if hi <= 9:
            out.append(str(hi))
        if lo != 15:
            out.append(str(lo) if lo <= 9 else '0')
    print(''.join(out))
`,
    c: String.raw`#include <stdio.h>
#include <string.h>
static char s[200005];
static const char *MORSE[36] = {
    ".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---", "-.-", ".-..", "--", "-.", "---", ".--.",
    "--.-", ".-.", "...", "-", "..-", "...-", ".--", "-..-", "-.--", "--..",
    "-----", ".----", "..---", "...--", "....-", ".....", "-....", "--...", "---..", "----."
};
static void readline(void) {
    if (!fgets(s, sizeof(s), stdin)) s[0] = 0;
    int n = (int)strlen(s);
    while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}
int main(void) {
    int mode = ${mode};
    if (mode == 0) {
        readline();
        char *p = s; int firstWord = 1;
        while (*p) {
            while (*p == ' ') p++;
            if (!*p) break;
            if (!firstWord) printf(" / ");
            firstWord = 0;
            int firstLetter = 1;
            while (*p && *p != ' ') {
                if (!firstLetter) putchar(' ');
                char c = *p;
                int idx = (c >= 'A' && c <= 'Z') ? c - 'A' : 26 + (c - '0');
                printf("%s", MORSE[idx]);
                firstLetter = 0;
                p++;
            }
        }
        printf("\n");
    } else if (mode == 1) {
        readline();
        char *tok = strtok(s, " ");
        while (tok) {
            if (strcmp(tok, "/") == 0) putchar(' ');
            else {
                int idx = -1;
                for (int i = 0; i < 36; i++) if (strcmp(MORSE[i], tok) == 0) { idx = i; break; }
                if (idx >= 0) putchar(idx < 26 ? 'A' + idx : '0' + idx - 26);
            }
            tok = strtok(NULL, " ");
        }
        printf("\n");
    } else if (mode == 2) {
        readline();
        for (int i = 0; s[i]; i++) {
            char c = s[i];
            if (c >= 'A' && c <= 'Z') putchar((char)('A' + (c - 'A' + 13) % 26));
            else if (c >= 'a' && c <= 'z') putchar((char)('a' + (c - 'a' + 13) % 26));
            else putchar(c);
        }
        printf("\n");
    } else if (mode == 3) {
        if (scanf("%199999s", s) != 1) return 0;
        int n = (int)strlen(s);
        for (int i = 0; i < n; i += 2) {
            int hi = s[i] - '0';
            int lo = i + 1 < n ? s[i + 1] - '0' : 15;
            if (i) putchar(' ');
            printf("%02X", (hi << 4) | lo);
        }
        printf("\n");
    } else {
        int b, first = 1;
        while (scanf("%x", &b) == 1) {
            (void)first;
            int hi = (b >> 4) & 15, lo = b & 15;
            if (hi <= 9) putchar('0' + hi);
            if (lo != 15) putchar(lo <= 9 ? '0' + lo : '0');
            first = 0;
        }
        printf("\n");
    }
    return 0;
}`,
    cpp: String.raw`#include <bits/stdc++.h>
using namespace std;
static const char *MORSE[36] = {
    ".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---", "-.-", ".-..", "--", "-.", "---", ".--.",
    "--.-", ".-.", "...", "-", "..-", "...-", ".--", "-..-", "-.--", "--..",
    "-----", ".----", "..---", "...--", "....-", ".....", "-....", "--...", "---..", "----."
};
int main() {
    int mode = ${mode};
    if (mode == 0) {
        string line; if (!getline(cin, line)) return 0;
        while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.pop_back();
        stringstream ss(line); string w; bool firstWord = true;
        while (ss >> w) {
            if (!firstWord) cout << " / ";
            firstWord = false;
            for (size_t i = 0; i < w.size(); i++) {
                if (i) cout << ' ';
                char c = w[i];
                int idx = (c >= 'A' && c <= 'Z') ? c - 'A' : 26 + (c - '0');
                cout << MORSE[idx];
            }
        }
        cout << '\n';
    } else if (mode == 1) {
        string line; if (!getline(cin, line)) return 0;
        stringstream ss(line); string t;
        while (ss >> t) {
            if (t == "/") cout << ' ';
            else {
                int idx = -1;
                for (int i = 0; i < 36; i++) if (t == MORSE[i]) { idx = i; break; }
                if (idx >= 0) cout << char(idx < 26 ? 'A' + idx : '0' + idx - 26);
            }
        }
        cout << '\n';
    } else if (mode == 2) {
        string line; if (!getline(cin, line)) return 0;
        for (char c : line) {
            if (c >= 'A' && c <= 'Z') cout << char('A' + (c - 'A' + 13) % 26);
            else if (c >= 'a' && c <= 'z') cout << char('a' + (c - 'a' + 13) % 26);
            else cout << c;
        }
        cout << '\n';
    } else if (mode == 3) {
        string t; if (!(cin >> t)) return 0;
        for (size_t i = 0; i < t.size(); i += 2) {
            int hi = t[i] - '0';
            int lo = i + 1 < t.size() ? t[i + 1] - '0' : 15;
            if (i) cout << ' ';
            printf("%02X", (hi << 4) | lo);
        }
        cout << '\n';
    } else {
        int b;
        while (cin >> hex >> b) {
            int hi = (b >> 4) & 15, lo = b & 15;
            if (hi <= 9) cout << char('0' + hi);
            if (lo != 15) cout << char(lo <= 9 ? '0' + lo : '0');
        }
        cout << '\n';
    }
    return 0;
}`,
  }),
});

export const QUESTIONS = [
  ...baseConvert, ...netCodecs, ...checks, ...compCodes, ...unicodeCodes, ...practicalCodes,
];
