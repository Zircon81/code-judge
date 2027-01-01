/**
 * 题库扩容 · 专题三：文件操作 · 基础组（7 题）
 *
 * 约定同 stl.mjs / prefix.mjs：期望输出由 python 标程实跑生成，
 * 三语言标程必须通过全部测试点。所有题目的文件操作都在当前工作目录内，
 * 测试点使用互不相同的文件名，避免同一判题目录里跨用例残留文件干扰。
 */
const raw = String.raw;

export const BASIC = [
  {
    code: 'FILEIO-WRITE-READ', title: '写入并读回', difficulty: 26, score: 10,
    description: '**题型**：文件写入与读取\n\n输入一个文件名和一行文本。请把文本**覆盖写入**该文件（写入后以换行结尾并关闭），然后重新打开文件读回这一行，输出读回的内容以及字符数（不含换行）。\n\n**样例说明**：样例把 `hello world` 写入 `f1.txt` 后读回，输出原内容与字符数 11（不含换行）。',
    inputFormat: '第一行是文件名（不含空格）；第二行是一行文本（可含空格，长度 ≥ 1）。',
    outputFormat: '第一行是读回的内容；第二行是字符数。',
    hint: '用 "w" 模式打开写入并关闭，再用 "r" 模式打开读取第一行。',
    starter: 'name = input().strip()\ntext = input()\n',
    idea: '覆盖写入一行后重新读取，统计读出字符串的长度。',
    complexity: 'O(L)，L 为文本长度',
    basic: '1 ≤ 文本长度 ≤ 20，文件名为简单英文名',
    full: '1 ≤ 文本长度 ≤ 200，可包含空格与数字',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'f1.txt\nhello world\n' },
      { input: 'note.txt\nPython3\n' },
      { input: 'a.txt\nA B C\n' },
      { input: 'z.txt\n12345\n' },
      { input: 'data5.txt\nFile operations\n' },
      { input: 'x.txt\nabcXYZ09\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
text = line()
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write(text + '\n')
with open(name, 'r', encoding='utf-8') as f:
    got = f.readline().rstrip('\r\n')
print(got)
print(len(got))`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char name[100], text[1024], back[1024];
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (!fgets(text, sizeof text, stdin)) text[0] = 0;
    strip(text);

    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    fprintf(fp, "%s\n", text);
    fclose(fp);

    fp = fopen(name, "r");
    if (!fp) return 1;
    if (!fgets(back, sizeof back, fp)) back[0] = 0;
    fclose(fp);
    strip(back);

    printf("%s\n%d\n", back, (int)strlen(back));
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name, text;
    if (!getline(cin, name)) return 0;
    if (!getline(cin, text)) text = "";
    if (!name.empty() && name.back() == '\r') name.pop_back();
    if (!text.empty() && text.back() == '\r') text.pop_back();

    {
        ofstream out(name, ios::binary);
        out << text << '\n';
    }
    string got;
    {
        ifstream in(name, ios::binary);
        getline(in, got);
        if (!got.empty() && got.back() == '\r') got.pop_back();
    }
    cout << got << '\n' << got.size() << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-LINE-COUNT', title: '文件行数统计', difficulty: 28, score: 10,
    description: '**题型**：逐行读取与统计\n\n输入文件名与若干行文本。请先把这些行写入文件（每行以换行结尾），再逐行读取该文件，统计行数、所有行的字符总数（不含换行符）以及最长一行的长度。\n\n**样例说明**：三行 hello、file、world 共 3 行，字符总数 5+4+5=14，最长一行 5 个字符。',
    inputFormat: '第一行是文件名；第二行是整数 n；接下来 n 行是文本（允许空行）。',
    outputFormat: '一行三个整数：行数、字符总数、最长行长度。',
    hint: '写入时用换行分隔，读取时逐行去掉行尾换行再统计长度。',
    starter: 'name = input().strip()\nn = int(input())\nlines = [input() for _ in range(n)]\n',
    idea: '写入后逐行读回，累计行数、字符数与最大行长度。',
    complexity: 'O(总字符数)',
    basic: '1 ≤ n ≤ 5，每行长度 ≤ 20',
    full: '1 ≤ n ≤ 50，每行长度 ≤ 200，可含空行',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'lc1.txt\n3\nhello\nfile\nworld\n' },
      { input: 'lc2.txt\n1\na\n' },
      { input: 'lc3.txt\n4\nab\n\ncde\n\n' },
      { input: 'lc4.txt\n2\n12 34\n5678\n' },
      { input: 'lc5.txt\n5\nalpha\nbeta\ngamma\ndelta\nepsilon\n' },
      { input: 'lc6.txt\n2\n\n\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
n = int(line())
rows = [line() for _ in range(n)]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

count = chars = longest = 0
with open(name, 'r', encoding='utf-8') as f:
    for rawline in f:
        s = rawline.rstrip('\r\n')
        count += 1
        chars += len(s)
        if len(s) > longest:
            longest = len(s)
print(count, chars, longest)`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char name[100], buf[1024];
    int n;
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (scanf("%d", &n) != 1) return 0;
    int ch;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fp, "%s\n", buf);
    }
    fclose(fp);

    fp = fopen(name, "r");
    if (!fp) return 1;
    int count = 0, chars = 0, longest = 0;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        int len = (int)strlen(buf);
        count++;
        chars += len;
        if (len > longest) longest = len;
    }
    fclose(fp);
    printf("%d %d %d\n", count, chars, longest);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
    int n;
    {
        string first;
        getline(cin, first);
        if (!first.empty() && first.back() == '\r') first.pop_back();
        n = stoi(first);
    }
    vector<string> rows(n);
    for (int i = 0; i < n; i++) {
        getline(cin, rows[i]);
        if (!rows[i].empty() && rows[i].back() == '\r') rows[i].pop_back();
    }
    {
        ofstream out(name, ios::binary);
        for (auto &r : rows) out << r << '\n';
    }
    int count = 0, chars = 0, longest = 0;
    {
        ifstream in(name, ios::binary);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            count++;
            chars += (int)s.size();
            if ((int)s.size() > longest) longest = (int)s.size();
        }
    }
    cout << count << ' ' << chars << ' ' << longest << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-APPEND-FILE', title: '追加写入', difficulty: 32, score: 10,
    description: '**题型**：追加模式\n\n输入文件名与 n 行文本。请用覆盖模式写入第一行，再逐行用**追加模式**（每次重新打开文件）写入其余各行，最后读取整个文件，输出总行数和最后一行。\n\n**样例说明**：先覆盖写入 A，再分两次追加 B、C，最终共 3 行，末行为 C。',
    inputFormat: '第一行是文件名；第二行是整数 n；接下来 n 行是文本（每行非空）。',
    outputFormat: '第一行是总行数；第二行是最后一行的内容。',
    hint: '第一行用 "w"，之后每行用 "a" 追加；每次写完记得关闭文件。',
    starter: 'name = input().strip()\nn = int(input())\nlines = [input() for _ in range(n)]\n',
    idea: '先覆盖写入首行，再逐行以追加模式写入，统计最终行数与末行。',
    complexity: 'O(总字符数 + n)',
    basic: '1 ≤ n ≤ 4，每行长度 ≤ 20',
    full: '1 ≤ n ≤ 30，每行长度 ≤ 100',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'ap1.txt\n3\nA\nB\nC\n' },
      { input: 'ap2.txt\n1\nonly\n' },
      { input: 'ap3.txt\n4\none\ntwo\nthree\nfour\n' },
      { input: 'ap4.txt\n2\nx\ny\n' },
      { input: 'ap5.txt\n5\na\nb\nc\nd\ne\n' },
      { input: 'ap6.txt\n3\nfirst line\nsecond line\nthird line\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
n = int(line())
rows = [line() for _ in range(n)]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write(rows[0] + '\n')
for r in rows[1:]:
    with open(name, 'a', encoding='utf-8', newline='\n') as f:
        f.write(r + '\n')

data = []
with open(name, 'r', encoding='utf-8') as f:
    for rawline in f:
        data.append(rawline.rstrip('\r\n'))
print(len(data))
print(data[-1])`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char name[100], buf[1024], last[1024];
    int n;
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (scanf("%d", &n) != 1) return 0;
    int ch;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    for (int i = 0; i < n; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        FILE *fp = fopen(name, i == 0 ? "w" : "a");
        if (!fp) return 1;
        fprintf(fp, "%s\n", buf);
        fclose(fp);
    }
    FILE *fp = fopen(name, "r");
    if (!fp) return 1;
    int count = 0;
    last[0] = 0;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        count++;
        strcpy(last, buf);
    }
    fclose(fp);
    printf("%d\n%s\n", count, last);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
    int n;
    {
        string first;
        getline(cin, first);
        n = stoi(first);
    }
    vector<string> rows(n);
    for (int i = 0; i < n; i++) {
        getline(cin, rows[i]);
        if (!rows[i].empty() && rows[i].back() == '\r') rows[i].pop_back();
    }
    for (int i = 0; i < n; i++) {
        ofstream out(name, i == 0 ? ios::out : ios::app);
        out << rows[i] << '\n';
    }
    int count = 0;
    string last, s;
    ifstream in(name);
    while (getline(in, s)) {
        if (!s.empty() && s.back() == '\r') s.pop_back();
        count++;
        last = s;
    }
    cout << count << '\n' << last << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-CHAR-STATS', title: '字符分类统计', difficulty: 35, score: 12,
    description: '**题型**：逐字符读取\n\n输入文件名和一行文本。把该行写入文件后重新打开，逐字符读取并统计英文字母、数字、空格和其它字符的个数。\n\n**样例说明**：`Hello World 123!` 中字母 10 个、数字 3 个、空格 2 个、其它字符 1 个。',
    inputFormat: '第一行是文件名；第二行是一行文本（ASCII 字符，长度 ≥ 1）。',
    outputFormat: '一行四个整数：字母数、数字数、空格数、其它字符数。',
    hint: '把读回的整行逐字符判断类别：字母、数字、空格，其余归入其它。',
    starter: 'name = input().strip()\ntext = input()\n',
    idea: '写入后读回整行，逐字符按类别计数。',
    complexity: 'O(L)，L 为文本长度',
    basic: '文本只含字母、数字、空格',
    full: '文本可含标点符号等其它字符，长度 ≤ 200',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'cs1.txt\nHello World 123!\n' },
      { input: 'cs2.txt\nabc\n' },
      { input: 'cs3.txt\n12345\n' },
      { input: 'cs4.txt\na1 b2!\n' },
      { input: 'cs5.txt\nA-B_C 9\n' },
      { input: 'cs6.txt\n  \n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
text = line()
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write(text + '\n')
with open(name, 'r', encoding='utf-8') as f:
    data = f.readline().rstrip('\r\n')
letters = digits = spaces = others = 0
for ch in data:
    if ch.isalpha():
        letters += 1
    elif ch.isdigit():
        digits += 1
    elif ch == ' ':
        spaces += 1
    else:
        others += 1
print(letters, digits, spaces, others)`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <ctype.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char name[100], text[1024], back[1024];
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (!fgets(text, sizeof text, stdin)) text[0] = 0;
    strip(text);
    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    fprintf(fp, "%s\n", text);
    fclose(fp);
    fp = fopen(name, "r");
    if (!fp) return 1;
    if (!fgets(back, sizeof back, fp)) back[0] = 0;
    fclose(fp);
    strip(back);
    int letters = 0, digits = 0, spaces = 0, others = 0;
    for (int i = 0; back[i]; i++) {
        unsigned char ch = (unsigned char)back[i];
        if (isalpha(ch)) letters++;
        else if (isdigit(ch)) digits++;
        else if (ch == ' ') spaces++;
        else others++;
    }
    printf("%d %d %d %d\n", letters, digits, spaces, others);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name, text;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
    if (!getline(cin, text)) text = "";
    if (!text.empty() && text.back() == '\r') text.pop_back();
    {
        ofstream out(name, ios::binary);
        out << text << '\n';
    }
    string back;
    {
        ifstream in(name, ios::binary);
        getline(in, back);
        if (!back.empty() && back.back() == '\r') back.pop_back();
    }
    int letters = 0, digits = 0, spaces = 0, others = 0;
    for (unsigned char ch : back) {
        if (isalpha(ch)) letters++;
        else if (isdigit(ch)) digits++;
        else if (ch == ' ') spaces++;
        else others++;
    }
    cout << letters << ' ' << digits << ' ' << spaces << ' ' << others << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-COPY-UPPER', title: '复制并转大写', difficulty: 36, score: 12,
    description: '**题型**：文件复制与转换\n\n输入源文件名、目标文件名和 n 行文本。先把文本写入源文件，再逐行读取源文件、转换为大写后写入目标文件，最后读回目标文件，输出目标文件的首行、末行和行数。\n\n**样例说明**：三行经大写转换后写入目标文件，首行 APPLE、末行 CHERRY、共 3 行。',
    inputFormat: '第一行是源文件名和目标文件名（空格分隔）；第二行是整数 n；接下来 n 行是英文文本。',
    outputFormat: '三行：目标文件首行、末行、行数。',
    hint: '先写源文件，再一边读源文件一边写目标文件，转换仅对英文字母生效。',
    starter: 'src, dst = input().split()\nn = int(input())\nlines = [input() for _ in range(n)]\n',
    idea: '写源文件后逐行读取，转大写写入目标文件，再读回核对。',
    complexity: 'O(总字符数)',
    basic: '1 ≤ n ≤ 3，每行只含小写字母',
    full: '1 ≤ n ≤ 30，可含大写字母、数字、符号与空格',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'in1.txt out1.txt\n3\napple\nbanana\ncherry\n' },
      { input: 'in2.txt out2.txt\n1\nabc\n' },
      { input: 'in3.txt out3.txt\n2\nHello World\nC++ 2026\n' },
      { input: 'in4.txt out4.txt\n4\none\ntwo\nthree\nfour\n' },
      { input: 'in5.txt out5.txt\n2\nfile_ops\nread-write\n' },
      { input: 'in6.txt out6.txt\n3\nmix Case\nnumbers 123\nend!\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

src, dst = line().split()
n = int(line())
rows = [line() for _ in range(n)]
with open(src, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

with open(src, 'r', encoding='utf-8') as fin, open(dst, 'w', encoding='utf-8', newline='\n') as fout:
    for rawline in fin:
        s = rawline.rstrip('\r\n')
        fout.write(s.upper() + '\n')

data = []
with open(dst, 'r', encoding='utf-8') as f:
    for rawline in f:
        data.append(rawline.rstrip('\r\n'))
print(data[0])
print(data[-1])
print(len(data))`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <ctype.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char src[100], dst[100], buf[1024];
    int n;
    if (!fgets(src, sizeof src, stdin)) return 0;
    strip(src);
    char *sp = strchr(src, ' ');
    if (!sp) return 0;
    *sp = 0;
    strcpy(dst, sp + 1);
    if (scanf("%d", &n) != 1) return 0;
    int ch;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    FILE *fs = fopen(src, "w");
    if (!fs) return 1;
    for (int i = 0; i < n; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fs, "%s\n", buf);
    }
    fclose(fs);

    fs = fopen(src, "r");
    FILE *fd = fopen(dst, "w");
    if (!fs || !fd) return 1;
    while (fgets(buf, sizeof buf, fs)) {
        strip(buf);
        for (int i = 0; buf[i]; i++) buf[i] = (char)toupper((unsigned char)buf[i]);
        fprintf(fd, "%s\n", buf);
    }
    fclose(fs);
    fclose(fd);

    fd = fopen(dst, "r");
    if (!fd) return 1;
    char first[1024], last[1024];
    int count = 0;
    while (fgets(buf, sizeof buf, fd)) {
        strip(buf);
        if (count == 0) strcpy(first, buf);
        strcpy(last, buf);
        count++;
    }
    fclose(fd);
    printf("%s\n%s\n%d\n", first, last, count);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string head;
    if (!getline(cin, head)) return 0;
    if (!head.empty() && head.back() == '\r') head.pop_back();
    string src, dst, extra;
    {
        istringstream iss(head);
        iss >> src >> dst;
        getline(iss, extra);
    }
    int n = 0;
    {
        string s;
        getline(cin, s);
        n = stoi(s);
    }
    vector<string> rows(n);
    for (int i = 0; i < n; i++) {
        getline(cin, rows[i]);
        if (!rows[i].empty() && rows[i].back() == '\r') rows[i].pop_back();
    }
    {
        ofstream out(src);
        for (auto &r : rows) out << r << '\n';
    }
    {
        ifstream in(src);
        ofstream out(dst);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            for (char &ch : s) ch = (char)toupper((unsigned char)ch);
            out << s << '\n';
        }
    }
    vector<string> got;
    {
        ifstream in(dst);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            got.push_back(s);
        }
    }
    cout << got.front() << '\n' << got.back() << '\n' << got.size() << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-SKIP-EMPTY', title: '过滤空行写入', difficulty: 38, score: 12,
    description: '**题型**：逐行筛选\n\n输入源文件、目标文件名和 n 行文本。先把这些行原样写入源文件，再逐行读取源文件，只把**非空行**（去掉换行后长度大于 0）写入目标文件，最后输出目标文件的内容以及被跳过的空行数。\n\n**样例说明**：4 行中有 2 个空行被跳过，目标文件只留下 alpha、beta、gamma，输出 skipped=2。',
    inputFormat: '第一行是源文件名和目标文件名（空格分隔）；第二行是整数 n；接下来 n 行是文本（允许空行）。',
    outputFormat: '先输出目标文件的每一行，最后一行输出 `skipped=空行数`。',
    hint: '读到一行后去掉换行，长度为 0 就跳过并计数，否则写入目标文件。',
    starter: 'src, dst = input().split()\nn = int(input())\nlines = [input() for _ in range(n)]\n',
    idea: '先写源文件，再过滤空行写入目标文件并统计跳过数量。',
    complexity: 'O(总字符数)',
    basic: '1 ≤ n ≤ 4，文本只含字母数字',
    full: '1 ≤ n ≤ 40，含多个空行',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'se1.txt se1_out.txt\n4\nalpha\n\nbeta\n\ngamma\n' },
      { input: 'se2.txt se2_out.txt\n3\nx\ny\nz\n' },
      { input: 'se3.txt se3_out.txt\n3\n\n\n\n' },
      { input: 'se4.txt se4_out.txt\n5\none\n\ntwo\n\nthree\n' },
      { input: 'se5.txt se5_out.txt\n4\n\nfirst\n\nlast\n' },
      { input: 'se6.txt se6_out.txt\n2\nkeep\n\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

src, dst = line().split()
n = int(line())
rows = [line() for _ in range(n)]
with open(src, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

skipped = 0
kept = []
with open(src, 'r', encoding='utf-8') as fin:
    for rawline in fin:
        s = rawline.rstrip('\r\n')
        if s:
            kept.append(s)
        else:
            skipped += 1
with open(dst, 'w', encoding='utf-8', newline='\n') as fout:
    for s in kept:
        fout.write(s + '\n')
with open(dst, 'r', encoding='utf-8') as f:
    for rawline in f:
        print(rawline.rstrip('\r\n'))
print('skipped=' + str(skipped))`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char src[100], dst[100], buf[1024];
    int n;
    if (!fgets(src, sizeof src, stdin)) return 0;
    strip(src);
    char *sp = strchr(src, ' ');
    if (!sp) return 0;
    *sp = 0;
    strcpy(dst, sp + 1);
    if (scanf("%d", &n) != 1) return 0;
    int ch;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    FILE *fs = fopen(src, "w");
    if (!fs) return 1;
    for (int i = 0; i < n; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fs, "%s\n", buf);
    }
    fclose(fs);

    fs = fopen(src, "r");
    FILE *fd = fopen(dst, "w");
    if (!fs || !fd) return 1;
    int skipped = 0;
    while (fgets(buf, sizeof buf, fs)) {
        strip(buf);
        if (buf[0] == 0) {
            skipped++;
        } else {
            fprintf(fd, "%s\n", buf);
        }
    }
    fclose(fs);
    fclose(fd);

    fd = fopen(dst, "r");
    if (!fd) return 1;
    while (fgets(buf, sizeof buf, fd)) {
        strip(buf);
        printf("%s\n", buf);
    }
    fclose(fd);
    printf("skipped=%d\n", skipped);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string head;
    if (!getline(cin, head)) return 0;
    if (!head.empty() && head.back() == '\r') head.pop_back();
    string src, dst;
    {
        istringstream iss(head);
        iss >> src >> dst;
    }
    int n = 0;
    {
        string s;
        getline(cin, s);
        n = stoi(s);
    }
    vector<string> rows(n);
    for (int i = 0; i < n; i++) {
        getline(cin, rows[i]);
        if (!rows[i].empty() && rows[i].back() == '\r') rows[i].pop_back();
    }
    {
        ofstream out(src);
        for (auto &r : rows) out << r << '\n';
    }
    int skipped = 0;
    {
        ifstream in(src);
        ofstream out(dst);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            if (s.empty()) {
                skipped++;
            } else {
                out << s << '\n';
            }
        }
    }
    {
        ifstream in(dst);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            cout << s << '\n';
        }
    }
    cout << "skipped=" << skipped << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-FILE-EXISTS', title: '文件存在与删除', difficulty: 39, score: 12,
    description: '**题型**：文件存在性检查与删除\n\n输入文件名和一行文本。请写入该文件并关闭，检查文件是否存在（输出 `EXISTS 字符数`），然后删除该文件，再次检查并输出 `MISSING`（若仍存在则输出 `STILL`）。\n\n**样例说明**：写入 hello（5 个字符）后输出 EXISTS 5，删除文件后再检查输出 MISSING。',
    inputFormat: '第一行是文件名；第二行是一行文本（长度 ≥ 1）。',
    outputFormat: '第一行 `EXISTS 字符数`；第二行是删除后的检查结果。',
    hint: '写入关闭后再判断存在性并删除；删除后再次判断。',
    starter: 'name = input().strip()\ntext = input()\n',
    idea: '写入并关闭文件，检查存在后删除，再确认文件已不存在。',
    complexity: 'O(L)，L 为文本长度',
    basic: '文本只含字母数字，长度 ≤ 20',
    full: '文本可含空格与符号，长度 ≤ 100',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'ex1.txt\nhello\n' },
      { input: 'ex2.txt\na\n' },
      { input: 'ex3.txt\nfile exists check\n' },
      { input: 'ex4.txt\n1234567890\n' },
      { input: 'ex5.txt\nhello world again\n' },
      { input: 'ex6.txt\nZZZ-000\n' },
    ],
    python: raw`import os
import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
text = line()
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write(text + '\n')
if os.path.exists(name):
    print('EXISTS', len(text))
else:
    print('MISSING')
os.remove(name)
print('MISSING' if not os.path.exists(name) else 'STILL')`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

static int exists(const char *name) {
    FILE *fp = fopen(name, "r");
    if (fp) {
        fclose(fp);
        return 1;
    }
    return 0;
}

int main(void) {
    char name[100], text[1024];
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (!fgets(text, sizeof text, stdin)) text[0] = 0;
    strip(text);
    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    fprintf(fp, "%s\n", text);
    fclose(fp);
    if (exists(name)) printf("EXISTS %d\n", (int)strlen(text));
    else printf("MISSING\n");
    remove(name);
    printf("%s\n", exists(name) ? "STILL" : "MISSING");
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

static bool exists(const string &name) {
    ifstream in(name);
    return in.good();
}

int main() {
    string name, text;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
    if (!getline(cin, text)) text = "";
    if (!text.empty() && text.back() == '\r') text.pop_back();
    {
        ofstream out(name, ios::binary);
        out << text << '\n';
    }
    if (exists(name)) cout << "EXISTS " << text.size() << '\n';
    else cout << "MISSING\n";
    remove(name.c_str());
    cout << (exists(name) ? "STILL" : "MISSING") << '\n';
    return 0;
}`,
  },
];
