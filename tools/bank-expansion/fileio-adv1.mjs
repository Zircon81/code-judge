/**
 * 题库扩容 · 专题三：文件操作 · 高级组（上，7 题）
 * 去重、日志分级报告、二进制整数读写、二进制倒序、末尾 K 行（二进制）、
 * 临时文件替换、定长记录随机读写。
 */
const raw = String.raw;

export const ADV1 = [
  {
    code: 'FILEIO-DEDUP-FILE', title: '文件去重写入', difficulty: 60, score: 20,
    description: '**题型**：读取后去重写入新文件\n\n输入源文件名、目标文件名和 n 行文本。先写入源文件，再逐行读取源文件，按**首次出现顺序**去除重复行，写入目标文件，最后输出目标文件的内容和统计信息。\n\n**样例说明**：a、b、a、c、b 去重后保留 a、b、c，丢弃 2 行重复内容。',
    inputFormat: '第一行是源文件名、目标文件名和整数 n；接下来 n 行是文本。',
    outputFormat: '先输出目标文件的每一行，最后一行输出 `kept=保留行数 removed=删除行数`。',
    hint: '用集合或列表记录已经出现过的行；只有第一次出现的行才写入目标文件。',
    starter: 'src, dst, n = input().split()\nn = int(n)\nlines = [input() for _ in range(n)]\n',
    idea: '写源文件后逐行读回，按首次出现保留并写入目标文件。',
    complexity: 'O(n × 行数比较)',
    basic: '1 ≤ n ≤ 5，每行长度 ≤ 15',
    full: '1 ≤ n ≤ 100，可包含大量重复行',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'dd1.txt dd1_out.txt 5\na\nb\na\nc\nb\n' },
      { input: 'dd2.txt dd2_out.txt 3\nx\nx\nx\n' },
      { input: 'dd3.txt dd3_out.txt 3\np\nq\nr\n' },
      { input: 'dd4.txt dd4_out.txt 6\none\ntwo\none\nthree\ntwo\nfour\n' },
      { input: 'dd5.txt dd5_out.txt 4\n\n\nk\n\n' },
      { input: 'dd6.txt dd6_out.txt 5\nhello world\nhello world\nhello\nworld\nhello\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

head = line().split()
src, dst, n = head[0], head[1], int(head[2])
rows = [line() for _ in range(n)]
with open(src, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

seen = set()
kept = []
with open(src, 'r', encoding='utf-8') as f:
    for rawline in f:
        s = rawline.rstrip('\r\n')
        if s not in seen:
            seen.add(s)
            kept.append(s)
with open(dst, 'w', encoding='utf-8', newline='\n') as f:
    for s in kept:
        f.write(s + '\n')
with open(dst, 'r', encoding='utf-8') as f:
    out = [rawline.rstrip('\r\n') for rawline in f]
for s in out:
    print(s)
print('kept=' + str(len(out)) + ' removed=' + str(n - len(out)))`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    static char uniq[500][256];
    char src[100], dst[100], buf[512];
    int n;
    if (!fgets(src, sizeof src, stdin)) return 0;
    strip(src);
    char *p = strtok(src, " ");
    if (!p) return 0;
    char srcName[100];
    strcpy(srcName, p);
    p = strtok(NULL, " ");
    if (!p) return 0;
    strcpy(dst, p);
    p = strtok(NULL, " ");
    n = p ? atoi(p) : 0;
    FILE *fp = fopen(srcName, "w");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fp, "%s\n", buf);
    }
    fclose(fp);

    int kept = 0;
    fp = fopen(srcName, "r");
    if (!fp) return 1;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        int found = 0;
        for (int j = 0; j < kept; j++) {
            if (strcmp(uniq[j], buf) == 0) { found = 1; break; }
        }
        if (!found && kept < 500) {
            strcpy(uniq[kept], buf);
            kept++;
        }
    }
    fclose(fp);
    fp = fopen(dst, "w");
    if (!fp) return 1;
    for (int j = 0; j < kept; j++) fprintf(fp, "%s\n", uniq[j]);
    fclose(fp);

    fp = fopen(dst, "r");
    if (!fp) return 1;
    int outCount = 0;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        printf("%s\n", buf);
        outCount++;
    }
    fclose(fp);
    printf("kept=%d removed=%d\n", outCount, n - outCount);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string src, dst;
    int n = 0;
    {
        string head;
        getline(cin, head);
        if (!head.empty() && head.back() == '\r') head.pop_back();
        istringstream iss(head);
        iss >> src >> dst >> n;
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
    set<string> seen;
    vector<string> kept;
    {
        ifstream in(src);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            if (seen.insert(s).second) kept.push_back(s);
        }
    }
    {
        ofstream out(dst);
        for (auto &s : kept) out << s << '\n';
    }
    vector<string> out;
    {
        ifstream in(dst);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            out.push_back(s);
        }
    }
    for (auto &s : out) cout << s << '\n';
    cout << "kept=" << out.size() << " removed=" << (n - (int)out.size()) << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-LOG-LEVEL-COUNT', title: '日志分级统计报告', difficulty: 62, score: 20,
    description: '**题型**：日志文件解析并生成报告文件\n\n输入日志文件名、报告文件名和 n 行日志。每行格式为 `日期 级别 消息`（级别为 INFO、WARN 或 ERROR，消息可含空格）。请把原始日志写入日志文件，再读取它统计各等级行数，把统计结果写入报告文件：`INFO=数量`、`WARN=数量`、`ERROR=数量`、`TOTAL=总行数`，最后读回报告文件并输出。\n\n**样例说明**：3 条日志分别为 INFO、WARN、ERROR 各 1 条，报告共 3 行并含 TOTAL=3。',
    inputFormat: '第一行是日志文件名、报告文件名和整数 n；接下来 n 行是日志文本。',
    outputFormat: '输出报告文件的四行内容。',
    hint: '每行按空白切分，第二个词就是级别；统计后写入报告文件再读回输出。',
    starter: 'log, report, n = input().split()\n',
    idea: '写入日志后按行读取，根据第二个字段统计等级并写入报告文件。',
    complexity: 'O(n × 行长)',
    basic: '1 ≤ n ≤ 4，日志格式规整',
    full: '1 ≤ n ≤ 200，消息中含空格与符号',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'lg1.txt rp1.txt 3\n2026-01-01 INFO start\n2026-01-01 WARN low disk\n2026-01-01 ERROR failed\n' },
      { input: 'lg2.txt rp2.txt 2\n2026-01-01 INFO a\n2026-01-01 INFO b\n' },
      { input: 'lg3.txt rp3.txt 4\n2026-01-01 ERROR x\n2026-01-01 ERROR y\n2026-01-01 WARN z\n2026-01-01 INFO ok\n' },
      { input: 'lg4.txt rp4.txt 1\n2026-01-01 WARN only warn\n' },
      { input: 'lg5.txt rp5.txt 5\n2026-01-02 INFO boot\n2026-01-02 INFO load\n2026-01-02 WARN retry 3 times\n2026-01-02 ERROR timeout after 5s\n2026-01-02 INFO done\n' },
      { input: 'lg6.txt rp6.txt 4\n2026-01-03 WARN a b c\n2026-01-03 WARN d e\n2026-01-03 INFO f\n2026-01-03 INFO g\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

head = line().split()
logname, report, n = head[0], head[1], int(head[2])
rows = [line() for _ in range(n)]
with open(logname, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

counts = {'INFO': 0, 'WARN': 0, 'ERROR': 0}
with open(logname, 'r', encoding='utf-8') as f:
    for rawline in f:
        s = rawline.rstrip('\r\n')
        parts = s.split()
        if len(parts) >= 2 and parts[1] in counts:
            counts[parts[1]] += 1
with open(report, 'w', encoding='utf-8', newline='\n') as f:
    f.write('INFO=' + str(counts['INFO']) + '\n')
    f.write('WARN=' + str(counts['WARN']) + '\n')
    f.write('ERROR=' + str(counts['ERROR']) + '\n')
    f.write('TOTAL=' + str(n) + '\n')
with open(report, 'r', encoding='utf-8') as f:
    for rawline in f:
        print(rawline.rstrip('\r\n'))`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char logname[100], report[100], buf[1024];
    int n;
    if (!fgets(logname, sizeof logname, stdin)) return 0;
    strip(logname);
    char *p = strtok(logname, " ");
    if (!p) return 0;
    char logName[100];
    strcpy(logName, p);
    p = strtok(NULL, " ");
    if (!p) return 0;
    strcpy(report, p);
    p = strtok(NULL, " ");
    n = p ? atoi(p) : 0;
    FILE *fp = fopen(logName, "w");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fp, "%s\n", buf);
    }
    fclose(fp);

    int info = 0, warn = 0, error = 0;
    fp = fopen(logName, "r");
    if (!fp) return 1;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        char copy[1024];
        strcpy(copy, buf);
        char *tok = strtok(copy, " \t");
        if (!tok) continue;
        tok = strtok(NULL, " \t");
        if (!tok) continue;
        if (strcmp(tok, "INFO") == 0) info++;
        else if (strcmp(tok, "WARN") == 0) warn++;
        else if (strcmp(tok, "ERROR") == 0) error++;
    }
    fclose(fp);
    fp = fopen(report, "w");
    if (!fp) return 1;
    fprintf(fp, "INFO=%d\nWARN=%d\nERROR=%d\nTOTAL=%d\n", info, warn, error, n);
    fclose(fp);

    fp = fopen(report, "r");
    if (!fp) return 1;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        printf("%s\n", buf);
    }
    fclose(fp);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string logname, report;
    int n = 0;
    {
        string head;
        getline(cin, head);
        if (!head.empty() && head.back() == '\r') head.pop_back();
        istringstream iss(head);
        iss >> logname >> report >> n;
    }
    vector<string> rows(n);
    for (int i = 0; i < n; i++) {
        getline(cin, rows[i]);
        if (!rows[i].empty() && rows[i].back() == '\r') rows[i].pop_back();
    }
    {
        ofstream out(logname);
        for (auto &r : rows) out << r << '\n';
    }
    map<string, int> counts{{"INFO", 0}, {"WARN", 0}, {"ERROR", 0}};
    {
        ifstream in(logname);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            istringstream iss(s);
            string date, level;
            if (iss >> date >> level) {
                auto it = counts.find(level);
                if (it != counts.end()) it->second++;
            }
        }
    }
    {
        ofstream out(report);
        out << "INFO=" << counts["INFO"] << '\n';
        out << "WARN=" << counts["WARN"] << '\n';
        out << "ERROR=" << counts["ERROR"] << '\n';
        out << "TOTAL=" << n << '\n';
    }
    {
        ifstream in(report);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            cout << s << '\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'FILEIO-BINARY-INTS', title: '二进制整数读写', difficulty: 64, score: 20,
    description: '**题型**：二进制文件读写\n\n输入文件名、整数 n 与 n 个整数。把这 n 个整数以二进制模式写入文件（每个整数占 4 字节，采用本机 int 表示），关闭后用二进制方式读回，输出个数、文件字节数、总和、最大值和最小值。\n\n**样例说明**：3 个 4 字节整数共 12 字节，总和 6，最大值 3，最小值 1。',
    inputFormat: '第一行是文件名和整数 n；第二行是 n 个整数。',
    outputFormat: '一行五个整数：个数、文件字节数、总和、最大值、最小值。',
    hint: '用二进制模式按 int 写出每个数；读回时可先获取文件大小再逐个读出。',
    starter: 'name, n = input().split()\nn = int(n)\n',
    idea: '以 4 字节二进制写出整数数组，再读回并统计字节数、和与极值。',
    complexity: 'O(n)',
    basic: '1 ≤ n ≤ 4，数值在 0~100 之间',
    full: '1 ≤ n ≤ 1000，数值可正可负（在 32 位整数范围内）',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'bin1.dat 3\n1 2 3\n' },
      { input: 'bin2.dat 1\n42\n' },
      { input: 'bin3.dat 5\n-1 10 -3 4 0\n' },
      { input: 'bin4.dat 4\n100000 -200000 3 4\n' },
      { input: 'bin5.dat 8\n7 -8 9 -10 11 -12 13 -14\n' },
      { input: 'bin6.dat 2\n-2147483647 2147483647\n' },
    ],
    python: raw`import struct
import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

head = line().split()
name, n = head[0], int(head[1])
vals = list(map(int, sys.stdin.read().split()))[:n]
with open(name, 'wb') as f:
    for v in vals:
        f.write(struct.pack('<i', v))
with open(name, 'rb') as f:
    data = f.read()
size = len(data)
got = list(struct.unpack('<' + 'i' * n, data))
print(n, size, sum(got), max(got), min(got))`,
    c: raw`#include <stdio.h>

int main(void) {
    char name[100];
    int n;
    if (scanf("%99s %d", name, &n) != 2) return 0;
    int vals[2000];
    for (int i = 0; i < n; i++) scanf("%d", &vals[i]);
    FILE *fp = fopen(name, "wb");
    if (!fp) return 1;
    fwrite(vals, sizeof(int), (size_t)n, fp);
    fclose(fp);

    fp = fopen(name, "rb");
    if (!fp) return 1;
    fseek(fp, 0, SEEK_END);
    long size = ftell(fp);
    rewind(fp);
    int got[2000];
    fread(got, sizeof(int), (size_t)n, fp);
    fclose(fp);
    long long sum = 0;
    int mx = got[0], mn = got[0];
    for (int i = 0; i < n; i++) {
        sum += got[i];
        if (got[i] > mx) mx = got[i];
        if (got[i] < mn) mn = got[i];
    }
    printf("%d %ld %lld %d %d\n", n, size, sum, mx, mn);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    int n = 0;
    if (!(cin >> name >> n)) return 0;
    vector<int> vals(n);
    for (int i = 0; i < n; i++) cin >> vals[i];
    {
        ofstream out(name, ios::binary);
        out.write(reinterpret_cast<const char *>(vals.data()), (streamsize)n * sizeof(int));
    }
    vector<int> got(n);
    long long size = 0;
    {
        ifstream in(name, ios::binary | ios::ate);
        size = (long long)in.tellg();
        in.seekg(0, ios::beg);
        in.read(reinterpret_cast<char *>(got.data()), (streamsize)n * sizeof(int));
    }
    long long sum = 0;
    int mx = got[0], mn = got[0];
    for (int v : got) {
        sum += v;
        mx = max(mx, v);
        mn = min(mn, v);
    }
    cout << n << ' ' << size << ' ' << sum << ' ' << mx << ' ' << mn << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-BINARY-REVERSE', title: '二进制倒序重排', difficulty: 66, score: 20,
    description: '**题型**：二进制文件随机访问\n\n输入源文件名、目标文件名、整数 n 与 n 个整数。把整数依次以 4 字节二进制写入源文件，再从源文件**倒序**读取每个整数（通过定位读取）写入目标文件，最后顺序读回目标文件并输出这 n 个整数。\n\n**样例说明**：把 1、2、3 按倒序写入目标文件，读回结果为 3 2 1。',
    inputFormat: '第一行是源文件名、目标文件名和整数 n；第二行是 n 个整数。',
    outputFormat: '一行 n 个整数（原序列的倒序），以空格分隔。',
    hint: '每个整数占 4 字节，第 i 个整数的偏移是 i×4；从 n−1 到 0 依次定位读取并写入目标文件。',
    starter: 'src, dst, n = input().split()\nn = int(n)\n',
    idea: '写入二进制数组后，按逆序偏移逐一读取写入目标文件，再顺序读回输出。',
    complexity: 'O(n)',
    basic: '1 ≤ n ≤ 4',
    full: '1 ≤ n ≤ 1000',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'br1.dat br1_out.dat 3\n1 2 3\n' },
      { input: 'br2.dat br2_out.dat 1\n9\n' },
      { input: 'br3.dat br3_out.dat 4\n10 20 30 40\n' },
      { input: 'br4.dat br4_out.dat 5\n-5 -4 -3 -2 -1\n' },
      { input: 'br5.dat br5_out.dat 6\n3 1 4 1 5 9\n' },
      { input: 'br6.dat br6_out.dat 2\n100 -100\n' },
    ],
    python: raw`import struct
import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

head = line().split()
src, dst, n = head[0], head[1], int(head[2])
vals = list(map(int, sys.stdin.read().split()))[:n]
with open(src, 'wb') as f:
    for v in vals:
        f.write(struct.pack('<i', v))
with open(src, 'rb') as fin, open(dst, 'wb') as fout:
    for i in range(n - 1, -1, -1):
        fin.seek(i * 4)
        chunk = fin.read(4)
        fout.write(chunk)
with open(dst, 'rb') as f:
    raw = f.read()
got = list(struct.unpack('<' + 'i' * n, raw))
print(' '.join(str(x) for x in got))`,
    c: raw`#include <stdio.h>

int main(void) {
    char src[100], dst[100];
    int n;
    if (scanf("%99s %99s %d", src, dst, &n) != 3) return 0;
    int vals[2000];
    for (int i = 0; i < n; i++) scanf("%d", &vals[i]);
    FILE *fp = fopen(src, "wb");
    if (!fp) return 1;
    fwrite(vals, sizeof(int), (size_t)n, fp);
    fclose(fp);

    FILE *fin = fopen(src, "rb");
    FILE *fout = fopen(dst, "wb");
    if (!fin || !fout) return 1;
    for (int i = n - 1; i >= 0; i--) {
        int v;
        fseek(fin, (long)i * (long)sizeof(int), SEEK_SET);
        fread(&v, sizeof(int), 1, fin);
        fwrite(&v, sizeof(int), 1, fout);
    }
    fclose(fin);
    fclose(fout);

    fp = fopen(dst, "rb");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        int v;
        fread(&v, sizeof(int), 1, fp);
        if (i) putchar(' ');
        printf("%d", v);
    }
    putchar('\n');
    fclose(fp);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string src, dst;
    int n = 0;
    if (!(cin >> src >> dst >> n)) return 0;
    vector<int> vals(n);
    for (int i = 0; i < n; i++) cin >> vals[i];
    {
        ofstream out(src, ios::binary);
        out.write(reinterpret_cast<const char *>(vals.data()), (streamsize)n * sizeof(int));
    }
    {
        ifstream in(src, ios::binary);
        ofstream out(dst, ios::binary);
        for (int i = n - 1; i >= 0; i--) {
            int v;
            in.seekg((streamoff)i * (streamoff)sizeof(int), ios::beg);
            in.read(reinterpret_cast<char *>(&v), sizeof(int));
            out.write(reinterpret_cast<const char *>(&v), sizeof(int));
        }
    }
    {
        ifstream in(dst, ios::binary);
        for (int i = 0; i < n; i++) {
            int v;
            in.read(reinterpret_cast<char *>(&v), sizeof(int));
            if (i) cout << ' ';
            cout << v;
        }
        cout << '\n';
    }
    return 0;
}`,
  },
  {
    code: 'FILEIO-TAIL-FSEEK', title: '二进制末尾 K 行', difficulty: 68, score: 20,
    description: '**题型**：二进制模式文件与末尾定位\n\n输入文件名、n、k 和 n 行文本。请以**二进制模式**把这些行写入文件（每行以单个 `\n` 结尾），然后以二进制模式读回，输出文件的字节数，以及最后 k 行的内容。\n\n**样例说明**：三行文本共 17 字节，从末尾定位取最后 1 行输出 gamma。',
    inputFormat: '第一行是文件名；第二行是两个整数 n 和 k；接下来 n 行是纯 ASCII 文本。',
    outputFormat: '第一行输出 `size=字节数`；接下来输出最后 k 行。',
    hint: '二进制写入保证字节数在不同系统一致；可从文件末尾向前找换行符定位最后 k 行的起点。',
    starter: 'name = input().strip()\nn, k = map(int, input().split())\n',
    idea: '以二进制模式写入固定换行，读回时统计字节数并从末尾定位最后 k 行。',
    complexity: 'O(文件大小)',
    basic: '1 ≤ n ≤ 5，k = 1，每行短',
    full: '1 ≤ n ≤ 300，1 ≤ k ≤ n',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'tf1.txt\n3 1\nalpha\nbeta\ngamma\n' },
      { input: 'tf2.txt\n4 2\nl1\nl2\nl3\nl4\n' },
      { input: 'tf3.txt\n2 2\none\ntwo\n' },
      { input: 'tf4.txt\n5 3\na\nb\nc\nd\ne\n' },
      { input: 'tf5.txt\n6 4\nr1\nr2\nr3\nr4\nr5\nr6\n' },
      { input: 'tf6.txt\n5 5\np\nq\nr\ns\nt\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
n, k = map(int, line().split())
rows = [line() for _ in range(n)]
data = ''.join(r + '\n' for r in rows).encode('ascii')
with open(name, 'wb') as f:
    f.write(data)
with open(name, 'rb') as f:
    raw = f.read()
print('size=' + str(len(raw)))
text = raw.decode('ascii')
lines = text.splitlines()
for s in lines[-k:]:
    print(s)`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char name[100], buf[1024];
    int n, k;
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (scanf("%d %d", &n, &k) != 2) return 0;
    int ch;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    FILE *fp = fopen(name, "wb");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        size_t len;
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        len = strlen(buf);
        while (len && (buf[len - 1] == '\n' || buf[len - 1] == '\r')) buf[--len] = 0;
        fwrite(buf, 1, len, fp);
        fputc('\n', fp);
    }
    fclose(fp);

    fp = fopen(name, "rb");
    if (!fp) return 1;
    fseek(fp, 0, SEEK_END);
    long size = ftell(fp);
    printf("size=%ld\n", size);
    long end = size;
    if (size > 0) {
        fseek(fp, size - 1, SEEK_SET);
        if (fgetc(fp) == '\n') end = size - 1;
    }
    long start = 0;
    if (k > 0) {
        int nl = 0;
        for (long pos = end - 1; pos >= 0; pos--) {
            fseek(fp, pos, SEEK_SET);
            if (fgetc(fp) == '\n') {
                nl++;
                if (nl == k) {
                    start = pos + 1;
                    break;
                }
            }
        }
    }
    fseek(fp, start, SEEK_SET);
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        printf("%s\n", buf);
    }
    fclose(fp);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
    int n = 0, k = 0;
    {
        string s;
        getline(cin, s);
        istringstream iss(s);
        iss >> n >> k;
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
    long long size = 0;
    vector<string> lines;
    {
        ifstream in(name, ios::binary | ios::ate);
        size = (long long)in.tellg();
        in.seekg(0, ios::beg);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            lines.push_back(s);
        }
    }
    cout << "size=" << size << '\n';
    int start = max(0, (int)lines.size() - k);
    for (int i = start; i < (int)lines.size(); i++) cout << lines[i] << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-TEMP-ATOMIC', title: '临时文件替换目标', difficulty: 70, score: 20,
    description: '**题型**：临时文件与替换\n\n输入目标文件名、旧内容和新内容（各一行）。按以下步骤操作：把旧内容写入目标文件；把新内容写入临时文件 `目标文件名.tmp`；删除目标文件；把临时文件重命名为目标文件；最后读取目标文件，检查临时文件是否已不存在，并输出结果。\n\n**样例说明**：删除旧文件并把临时文件改名为目标文件后内容为 new v2，临时文件已不存在，目标文件存在。',
    inputFormat: '第一行是目标文件名；第二行是旧内容；第三行是新内容。',
    outputFormat: '三行：`content=目标文件当前内容`、`tmp=0或1`（临时文件是否存在）、`file=0或1`（目标文件是否存在）。',
    hint: '先写临时文件再替换，可避免写到一半破坏原文件；替换前需要先删除旧目标以兼容不同系统。',
    starter: 'name = input().strip()\nold = input()\nnew = input()\n',
    idea: '写旧文件，写临时文件，删除旧文件后重命名临时文件，再检查两个文件状态。',
    complexity: 'O(L)',
    basic: '内容为简短英文单行',
    full: '内容可含空格与符号，长度 ≤ 100',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'ta1.txt\nold v1\nnew v2\n' },
      { input: 'ta2.txt\na\nb\n' },
      { input: 'ta3.txt\nversion 1\nversion 2 final\n' },
      { input: 'ta4.txt\n123\n456\n' },
      { input: 'ta5.txt\ntemp replace test\natomic replace ok\n' },
      { input: 'ta6.txt\nx y z\np q\n' },
    ],
    python: raw`import os
import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
old = line()
new = line()
tmp = name + '.tmp'
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write(old + '\n')
with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
    f.write(new + '\n')
os.remove(name)
os.rename(tmp, name)
with open(name, 'r', encoding='utf-8') as f:
    got = f.readline().rstrip('\r\n')
print('content=' + got)
print('tmp=' + ('1' if os.path.exists(tmp) else '0'))
print('file=' + ('1' if os.path.exists(name) else '0'))`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

static int exists(const char *name) {
    FILE *fp = fopen(name, "r");
    if (fp) { fclose(fp); return 1; }
    return 0;
}

int main(void) {
    char name[100], tmp[120], oldv[1024], newv[1024], back[1024];
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (!fgets(oldv, sizeof oldv, stdin)) oldv[0] = 0;
    strip(oldv);
    if (!fgets(newv, sizeof newv, stdin)) newv[0] = 0;
    strip(newv);
    snprintf(tmp, sizeof tmp, "%s.tmp", name);

    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    fprintf(fp, "%s\n", oldv);
    fclose(fp);
    fp = fopen(tmp, "w");
    if (!fp) return 1;
    fprintf(fp, "%s\n", newv);
    fclose(fp);

    remove(name);
    rename(tmp, name);

    fp = fopen(name, "r");
    if (!fp) return 1;
    if (!fgets(back, sizeof back, fp)) back[0] = 0;
    fclose(fp);
    strip(back);
    printf("content=%s\n", back);
    printf("tmp=%d\n", exists(tmp));
    printf("file=%d\n", exists(name));
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

static bool exists(const string &name) {
    ifstream in(name);
    return in.good();
}

int main() {
    string name, oldv, newv;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
    getline(cin, oldv); if (!oldv.empty() && oldv.back() == '\r') oldv.pop_back();
    getline(cin, newv); if (!newv.empty() && newv.back() == '\r') newv.pop_back();
    string tmp = name + ".tmp";
    {
        ofstream out(name, ios::binary);
        out << oldv << '\n';
    }
    {
        ofstream out(tmp, ios::binary);
        out << newv << '\n';
    }
    remove(name.c_str());
    rename(tmp.c_str(), name.c_str());
    string got;
    {
        ifstream in(name, ios::binary);
        getline(in, got);
        if (!got.empty() && got.back() == '\r') got.pop_back();
    }
    cout << "content=" << got << '\n';
    cout << "tmp=" << (exists(tmp) ? 1 : 0) << '\n';
    cout << "file=" << (exists(name) ? 1 : 0) << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-SEEK-FIXED', title: '定长记录随机读写', difficulty: 72, score: 25,
    description: '**题型**：定长二进制记录与定位更新\n\n输入文件名、记录数 n、位置 p 和新分数 S，以及 n 条记录 `编号 分数`。每条记录由两个 4 字节整数组成并连续写入二进制文件（每条 8 字节）。请定位到第 p 条记录（1 起），只修改它的分数为 S，然后顺序读回所有记录并输出。\n\n**样例说明**：定位到第 1 条记录把分数改为 99，读回全部记录为 1 99、2 20、3 30。',
    inputFormat: '第一行是文件名、n、p、S；接下来 n 行每行两个整数 `编号 分数`。',
    outputFormat: 'n 行，每行 `编号 分数`（更新后的记录）。',
    hint: '每条记录占 8 字节，第 p 条记录的分数偏移是 (p−1)×8+4；定位后写入新分数即可。',
    starter: 'name, n, p, s = input().split()\n',
    idea: '写入定长二进制记录，用 fseek 定位到指定记录的分数字段改写，再全部读回。',
    complexity: 'O(n)',
    basic: '1 ≤ n ≤ 4，p = 1',
    full: '1 ≤ n ≤ 1000，1 ≤ p ≤ n',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'sf1.dat 3 1 99\n1 10\n2 20\n3 30\n' },
      { input: 'sf2.dat 2 2 0\n5 50\n6 60\n' },
      { input: 'sf3.dat 4 3 77\n1 11\n2 22\n3 33\n4 44\n' },
      { input: 'sf4.dat 5 5 100\n10 1\n20 2\n30 3\n40 4\n50 5\n' },
      { input: 'sf5.dat 1 1 42\n7 7\n' },
      { input: 'sf6.dat 6 4 88\n1 10\n2 20\n3 30\n4 40\n5 50\n6 60\n' },
    ],
    python: raw`import struct
import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name, n, p, s = line().split()
n, p, s = int(n), int(p), int(s)
recs = []
for _ in range(n):
    a, b = map(int, line().split())
    recs.append((a, b))
with open(name, 'wb') as f:
    for a, b in recs:
        f.write(struct.pack('<ii', a, b))
with open(name, 'r+b') as f:
    f.seek((p - 1) * 8 + 4)
    f.write(struct.pack('<i', s))
with open(name, 'rb') as f:
    data = f.read()
for i in range(n):
    a, b = struct.unpack('<ii', data[i * 8:i * 8 + 8])
    print(a, b)`,
    c: raw`#include <stdio.h>

int main(void) {
    char name[100];
    int n, p, s;
    if (scanf("%99s %d %d %d", name, &n, &p, &s) != 4) return 0;
    int ids[2000], scores[2000];
    for (int i = 0; i < n; i++) scanf("%d %d", &ids[i], &scores[i]);
    FILE *fp = fopen(name, "wb");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        int rec[2];
        rec[0] = ids[i];
        rec[1] = scores[i];
        fwrite(rec, sizeof(int), 2, fp);
    }
    fclose(fp);

    fp = fopen(name, "r+b");
    if (!fp) return 1;
    long offset = (long)(p - 1) * 2L * (long)sizeof(int) + (long)sizeof(int);
    fseek(fp, offset, SEEK_SET);
    fwrite(&s, sizeof(int), 1, fp);
    fclose(fp);

    fp = fopen(name, "rb");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        int rec[2];
        fread(rec, sizeof(int), 2, fp);
        printf("%d %d\n", rec[0], rec[1]);
    }
    fclose(fp);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    int n = 0, p = 0, s = 0;
    if (!(cin >> name >> n >> p >> s)) return 0;
    vector<pair<int, int>> recs(n);
    for (int i = 0; i < n; i++) cin >> recs[i].first >> recs[i].second;
    {
        ofstream out(name, ios::binary);
        for (auto &r : recs) {
            int buf[2] = {r.first, r.second};
            out.write(reinterpret_cast<const char *>(buf), 2 * (streamsize)sizeof(int));
        }
    }
    {
        fstream io(name, ios::in | ios::out | ios::binary);
        long long offset = (long long)(p - 1) * 2 * (long long)sizeof(int) + (long long)sizeof(int);
        io.seekp(offset, ios::beg);
        io.write(reinterpret_cast<const char *>(&s), sizeof(int));
    }
    {
        ifstream in(name, ios::binary);
        for (int i = 0; i < n; i++) {
            int buf[2];
            in.read(reinterpret_cast<char *>(buf), 2 * (streamsize)sizeof(int));
            cout << buf[0] << ' ' << buf[1] << '\n';
        }
    }
    return 0;
}`,
  },
];
