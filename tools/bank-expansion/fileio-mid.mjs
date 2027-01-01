/**
 * 题库扩容 · 专题三：文件操作 · 进阶组（10 题）
 * 行号写回、倒序重写、单词统计、双文件合并、重命名删除、查找替换、
 * CSV 列求和、末尾 K 行、成绩汇总写回、多次追加统计。
 */
const raw = String.raw;

export const MID = [
  {
    code: 'FILEIO-NUMBER-LINES', title: '行号写回', difficulty: 40, score: 15,
    description: '**题型**：读取后写入新文件\n\n输入源文件名、目标文件名和 n 行文本。先写入源文件，再逐行读取源文件，在每行前加上「从 1 开始的行号 + 冒号 + 空格」写入目标文件，最后读回目标文件并输出全部内容。\n\n**样例说明**：三行分别加上 1:、2:、3: 前缀写入目标文件后读回输出。',
    inputFormat: '第一行是源文件名和目标文件名；第二行是整数 n；接下来 n 行是文本。',
    outputFormat: '输出目标文件的 n 行，每行形如 `1: 文本`。',
    hint: '读取源文件时维护行号计数器，边读边把格式化后的行写入目标文件。',
    starter: 'src, dst = input().split()\nn = int(input())\nlines = [input() for _ in range(n)]\n',
    idea: '写源文件后逐行读取并编号写入目标文件，再读取目标文件输出。',
    complexity: 'O(总字符数)',
    basic: '1 ≤ n ≤ 3，每行长度 ≤ 15',
    full: '1 ≤ n ≤ 40，每行长度 ≤ 100',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'nl1.txt nl1_out.txt\n3\napple\nbanana\ncherry\n' },
      { input: 'nl2.txt nl2_out.txt\n1\nsingle\n' },
      { input: 'nl3.txt nl3_out.txt\n4\na\nb\nc\nd\n' },
      { input: 'nl4.txt nl4_out.txt\n2\nhello world\nsecond line\n' },
      { input: 'nl5.txt nl5_out.txt\n5\none\ntwo\nthree\nfour\nfive\n' },
      { input: 'nl6.txt nl6_out.txt\n3\nx y\nz\nend\n' },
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
    idx = 0
    for rawline in fin:
        idx += 1
        fout.write(str(idx) + ': ' + rawline.rstrip('\r\n') + '\n')

with open(dst, 'r', encoding='utf-8') as f:
    for rawline in f:
        print(rawline.rstrip('\r\n'))`,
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
    int idx = 0;
    while (fgets(buf, sizeof buf, fs)) {
        strip(buf);
        idx++;
        fprintf(fd, "%d: %s\n", idx, buf);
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
    {
        ifstream in(src);
        ofstream out(dst);
        string s;
        int idx = 0;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            idx++;
            out << idx << ": " << s << '\n';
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
    return 0;
}`,
  },
  {
    code: 'FILEIO-REVERSE-LINES', title: '倒序重写', difficulty: 42, score: 15,
    description: '**题型**：读入内存后重写同一文件\n\n输入文件名和 n 行文本。先写入文件，再读出全部行，按**倒序**重新写回同一个文件（覆盖原内容），最后读回并输出。\n\n**样例说明**：文件原为 a、b、c 三行，倒序重写并读回得到 c、b、a。',
    inputFormat: '第一行是文件名；第二行是整数 n；接下来 n 行是文本。',
    outputFormat: 'n 行，为原文本行的倒序。',
    hint: '先把各行读到列表里，关闭写入后的文件，再用覆盖模式打开写回倒序结果。',
    starter: 'name = input().strip()\nn = int(input())\nlines = [input() for _ in range(n)]\n',
    idea: '读取全部行后逆序写回同一文件并重新读取输出。',
    complexity: 'O(n + 总字符数)',
    basic: '1 ≤ n ≤ 3，每行长度 ≤ 20',
    full: '1 ≤ n ≤ 50，每行长度 ≤ 100',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'rv1.txt\n3\na\nb\nc\n' },
      { input: 'rv2.txt\n1\nx\n' },
      { input: 'rv3.txt\n4\none\ntwo\nthree\nfour\n' },
      { input: 'rv4.txt\n2\nfirst\nsecond\n' },
      { input: 'rv5.txt\n5\n1\n2\n3\n4\n5\n' },
      { input: 'rv6.txt\n3\nhello\nworld\ntail\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
n = int(line())
rows = [line() for _ in range(n)]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

with open(name, 'r', encoding='utf-8') as f:
    data = [rawline.rstrip('\r\n') for rawline in f]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    for s in reversed(data):
        f.write(s + '\n')
with open(name, 'r', encoding='utf-8') as f:
    for rawline in f:
        print(rawline.rstrip('\r\n'))`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    static char rows[200][512];
    char name[100];
    int n;
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (scanf("%d", &n) != 1) return 0;
    int ch;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        if (!fgets(rows[i], sizeof rows[i], stdin)) rows[i][0] = 0;
        strip(rows[i]);
        fprintf(fp, "%s\n", rows[i]);
    }
    fclose(fp);

    fp = fopen(name, "r");
    if (!fp) return 1;
    int cnt = 0;
    while (cnt < 200 && fgets(rows[cnt], sizeof rows[cnt], fp)) {
        strip(rows[cnt]);
        cnt++;
    }
    fclose(fp);

    fp = fopen(name, "w");
    if (!fp) return 1;
    for (int i = cnt - 1; i >= 0; i--) fprintf(fp, "%s\n", rows[i]);
    fclose(fp);

    fp = fopen(name, "r");
    if (!fp) return 1;
    while (fgets(rows[0], sizeof rows[0], fp)) {
        strip(rows[0]);
        printf("%s\n", rows[0]);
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
        ofstream out(name);
        for (auto &r : rows) out << r << '\n';
    }
    vector<string> data;
    {
        ifstream in(name);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            data.push_back(s);
        }
    }
    {
        ofstream out(name);
        for (auto it = data.rbegin(); it != data.rend(); ++it) out << *it << '\n';
    }
    {
        ifstream in(name);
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
    code: 'FILEIO-WORD-COUNT', title: '单词统计', difficulty: 44, score: 15,
    description: '**题型**：分组读取\n\n输入文件名与 n 行文本。写入文件后从文件中按空白字符分割读取单词，统计：单词总数、不同单词数（区分大小写）以及最长单词的长度。\n\n**样例说明**：两行共 4 个单词，去重后为 3 个（hello 重复一次），最长单词 hello 长度 5。',
    inputFormat: '第一行是文件名；第二行是整数 n；接下来 n 行是英文单词与空格组成的文本。',
    outputFormat: '一行三个整数：单词总数、不同单词数、最长单词长度。',
    hint: '按空白读单词，用集合统计不同单词，记录最长单词长度。',
    starter: 'name = input().strip()\nn = int(input())\nlines = [input() for _ in range(n)]\n',
    idea: '写入后用空格切分读取单词，统计总数、去重数量与最大长度。',
    complexity: 'O(总字符数)',
    basic: '1 ≤ n ≤ 3，每行至多 5 个单词',
    full: '1 ≤ n ≤ 20，每行至多 10 个单词，单词长度 ≤ 30',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'wc1.txt\n2\nhello world\nhello file\n' },
      { input: 'wc2.txt\n1\na b c\n' },
      { input: 'wc3.txt\n1\none two three\n' },
      { input: 'wc4.txt\n2\nfile file file\nx y\n' },
      { input: 'wc5.txt\n3\nalpha beta\ngamma delta\nbeta epsilon\n' },
      { input: 'wc6.txt\n2\nabcde a\nab abc\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
n = int(line())
rows = [line() for _ in range(n)]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

total = 0
unique = set()
longest = 0
with open(name, 'r', encoding='utf-8') as f:
    for token in f.read().split():
        total += 1
        unique.add(token)
        if len(token) > longest:
            longest = len(token)
print(total, len(unique), longest)`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    static char uniq[2048][128];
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
    int total = 0, uniqCount = 0, longest = 0;
    char word[256];
    while (fscanf(fp, "%255s", word) == 1) {
        total++;
        int len = (int)strlen(word);
        if (len > longest) longest = len;
        int found = 0;
        for (int i = 0; i < uniqCount; i++) {
            if (strcmp(uniq[i], word) == 0) { found = 1; break; }
        }
        if (!found && uniqCount < 2048) {
            strcpy(uniq[uniqCount], word);
            uniqCount++;
        }
    }
    fclose(fp);
    printf("%d %d %d\n", total, uniqCount, longest);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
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
        ofstream out(name);
        for (auto &r : rows) out << r << '\n';
    }
    int total = 0, longest = 0;
    set<string> uniq;
    {
        ifstream in(name);
        string word;
        while (in >> word) {
            total++;
            uniq.insert(word);
            if ((int)word.size() > longest) longest = (int)word.size();
        }
    }
    cout << total << ' ' << uniq.size() << ' ' << longest << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-MERGE-FILES', title: '双文件交替合并', difficulty: 46, score: 15,
    description: '**题型**：双文件读写\n\n输入两个文件名与各自的若干行文本。先把两组文本分别写入两个文件，再交替读取两个文件（A 第一行、B 第一行、A 第二行、B 第二行……先读完的一个文件不再读取），把结果写入当前目录下的 `merged.txt`，最后读回 `merged.txt` 并输出全部行。\n\n**样例说明**：A 文件为 a1、a2，B 文件为 b1、b2，交替合并后为 a1、b1、a2、b2。',
    inputFormat: '第一行是两个文件名（空格分隔）；第二行是 nA；接下来 nA 行是 A 的内容；下一行是 nB；接下来 nB 行是 B 的内容。',
    outputFormat: '输出 `merged.txt` 的全部行，每行一个。',
    hint: '同时打开两个输入文件，循环各读一行依次写入 merged.txt，直到两个文件都读完。',
    starter: 'a, b = input().split()\nna = int(input())\nlines_a = [input() for _ in range(na)]\n',
    idea: '分别写文件后交替读取两个文件写入 merged.txt，再读回输出。',
    complexity: 'O(nA + nB + 总字符数)',
    basic: '1 ≤ nA, nB ≤ 3，行内容简短',
    full: '1 ≤ nA, nB ≤ 40，两文件行数不相等',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'm1a.txt m1b.txt\n2\na1\na2\n2\nb1\nb2\n' },
      { input: 'm2a.txt m2b.txt\n1\na1\n1\nb1\n' },
      { input: 'm3a.txt m3b.txt\n2\na1\na2\n3\nb1\nb2\nb3\n' },
      { input: 'm4a.txt m4b.txt\n3\na1\na2\na3\n1\nb1\n' },
      { input: 'm5a.txt m5b.txt\n4\nx1\nx2\nx3\nx4\n4\ny1\ny2\ny3\ny4\n' },
      { input: 'm6a.txt m6b.txt\n1\nonlya\n4\nb1\nb2\nb3\nb4\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

a, b = line().split()
na = int(line())
la = [line() for _ in range(na)]
nb = int(line())
lb = [line() for _ in range(nb)]
with open(a, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(la) + '\n')
with open(b, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(lb) + '\n')

ra = open(a, 'r', encoding='utf-8')
rb = open(b, 'r', encoding='utf-8')
with open('merged.txt', 'w', encoding='utf-8', newline='\n') as out:
    while True:
        sa = ra.readline()
        sb = rb.readline()
        if not sa and not sb:
            break
        if sa:
            out.write(sa.rstrip('\r\n') + '\n')
        if sb:
            out.write(sb.rstrip('\r\n') + '\n')
ra.close()
rb.close()
with open('merged.txt', 'r', encoding='utf-8') as f:
    for rawline in f:
        print(rawline.rstrip('\r\n'))`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char a[100], b[100], buf[1024], sa[1024], sb[1024];
    int na, nb;
    if (!fgets(a, sizeof a, stdin)) return 0;
    strip(a);
    char *sp = strchr(a, ' ');
    if (!sp) return 0;
    *sp = 0;
    strcpy(b, sp + 1);
    if (scanf("%d", &na) != 1) return 0;
    int ch;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    FILE *fa = fopen(a, "w");
    for (int i = 0; i < na; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fa, "%s\n", buf);
    }
    fclose(fa);
    if (scanf("%d", &nb) != 1) return 0;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    FILE *fb = fopen(b, "w");
    for (int i = 0; i < nb; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fb, "%s\n", buf);
    }
    fclose(fb);

    fa = fopen(a, "r");
    fb = fopen(b, "r");
    FILE *fm = fopen("merged.txt", "w");
    if (!fa || !fb || !fm) return 1;
    while (1) {
        int ga = fgets(sa, sizeof sa, fa) != NULL;
        int gb = fgets(sb, sizeof sb, fb) != NULL;
        if (!ga && !gb) break;
        if (ga) {
            strip(sa);
            fprintf(fm, "%s\n", sa);
        }
        if (gb) {
            strip(sb);
            fprintf(fm, "%s\n", sb);
        }
    }
    fclose(fa);
    fclose(fb);
    fclose(fm);

    fm = fopen("merged.txt", "r");
    if (!fm) return 1;
    while (fgets(buf, sizeof buf, fm)) {
        strip(buf);
        printf("%s\n", buf);
    }
    fclose(fm);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string head;
    if (!getline(cin, head)) return 0;
    if (!head.empty() && head.back() == '\r') head.pop_back();
    string a, b;
    {
        istringstream iss(head);
        iss >> a >> b;
    }
    int na = 0, nb = 0;
    {
        string s;
        getline(cin, s);
        na = stoi(s);
    }
    vector<string> la(na);
    for (int i = 0; i < na; i++) {
        getline(cin, la[i]);
        if (!la[i].empty() && la[i].back() == '\r') la[i].pop_back();
    }
    {
        string s;
        getline(cin, s);
        nb = stoi(s);
    }
    vector<string> lb(nb);
    for (int i = 0; i < nb; i++) {
        getline(cin, lb[i]);
        if (!lb[i].empty() && lb[i].back() == '\r') lb[i].pop_back();
    }
    {
        ofstream out(a);
        for (auto &s : la) out << s << '\n';
    }
    {
        ofstream out(b);
        for (auto &s : lb) out << s << '\n';
    }
    {
        ifstream fa(a), fb(b);
        ofstream fm("merged.txt");
        string sa, sb;
        while (true) {
            bool ga = static_cast<bool>(getline(fa, sa));
            bool gb = static_cast<bool>(getline(fb, sb));
            if (!ga && !gb) break;
            if (ga) {
                if (!sa.empty() && sa.back() == '\r') sa.pop_back();
                fm << sa << '\n';
            }
            if (gb) {
                if (!sb.empty() && sb.back() == '\r') sb.pop_back();
                fm << sb << '\n';
            }
        }
    }
    {
        ifstream fm("merged.txt");
        string s;
        while (getline(fm, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            cout << s << '\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'FILEIO-RENAME-DELETE', title: '重命名与删除', difficulty: 48, score: 15,
    description: '**题型**：文件重命名与删除\n\n输入旧文件名、新文件名和一行文本。写入旧文件后将其重命名为新文件名，检查旧文件已不存在、新文件存在并读出新文件内容，最后删除新文件并再次检查。\n\n**样例说明**：重命名后旧文件不存在（old=0）、新文件存在（new=1），读出 hello，删除后 after=0。',
    inputFormat: '第一行是旧文件名和新文件名（空格分隔）；第二行是一行文本。',
    outputFormat: '四行：`old=0/1`、`new=0/1`、`text=读出的内容`、`after=0/1`（0 表示不存在，1 表示存在）。',
    hint: '重命名后旧名应不存在；删除新文件后再次检查存在性。',
    starter: 'old, new = input().split()\ntext = input()\n',
    idea: '写入旧文件后重命名，读取新文件内容，再删除并验证。',
    complexity: 'O(L)，L 为文本长度',
    basic: '文本只含字母数字',
    full: '文本可含空格与符号',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'rn1_old.txt rn1_new.txt\nhello\n' },
      { input: 'rn2_old.txt rn2_new.txt\nx\n' },
      { input: 'rn3_old.txt rn3_new.txt\nrename me please\n' },
      { input: 'rn4_old.txt rn4_new.txt\n123 456\n' },
      { input: 'rn5_old.txt rn5_new.txt\nabc-def_ghi\n' },
      { input: 'rn6_old.txt rn6_new.txt\nlast check\n' },
    ],
    python: raw`import os
import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

old, new = line().split()
text = line()
with open(old, 'w', encoding='utf-8', newline='\n') as f:
    f.write(text + '\n')
os.rename(old, new)
print('old=' + str(1 if os.path.exists(old) else 0))
print('new=' + str(1 if os.path.exists(new) else 0))
with open(new, 'r', encoding='utf-8') as f:
    got = f.readline().rstrip('\r\n')
print('text=' + got)
os.remove(new)
print('after=' + str(1 if os.path.exists(new) else 0))`,
    c: raw`#include <stdio.h>
#include <string.h>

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
    char oldn[100], newn[100], text[1024], back[1024];
    if (!fgets(oldn, sizeof oldn, stdin)) return 0;
    strip(oldn);
    char *sp = strchr(oldn, ' ');
    if (!sp) return 0;
    *sp = 0;
    strcpy(newn, sp + 1);
    if (!fgets(text, sizeof text, stdin)) text[0] = 0;
    strip(text);
    FILE *fp = fopen(oldn, "w");
    if (!fp) return 1;
    fprintf(fp, "%s\n", text);
    fclose(fp);
    rename(oldn, newn);
    printf("old=%d\n", exists(oldn));
    printf("new=%d\n", exists(newn));
    fp = fopen(newn, "r");
    if (!fp) return 1;
    if (!fgets(back, sizeof back, fp)) back[0] = 0;
    fclose(fp);
    strip(back);
    printf("text=%s\n", back);
    remove(newn);
    printf("after=%d\n", exists(newn));
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

static bool exists(const string &name) {
    ifstream in(name);
    return in.good();
}

int main() {
    string head;
    if (!getline(cin, head)) return 0;
    if (!head.empty() && head.back() == '\r') head.pop_back();
    string oldn, newn;
    {
        istringstream iss(head);
        iss >> oldn >> newn;
    }
    string text;
    getline(cin, text);
    if (!text.empty() && text.back() == '\r') text.pop_back();
    {
        ofstream out(oldn, ios::binary);
        out << text << '\n';
    }
    rename(oldn.c_str(), newn.c_str());
    cout << "old=" << (exists(oldn) ? 1 : 0) << '\n';
    cout << "new=" << (exists(newn) ? 1 : 0) << '\n';
    string got;
    {
        ifstream in(newn, ios::binary);
        getline(in, got);
        if (!got.empty() && got.back() == '\r') got.pop_back();
    }
    cout << "text=" << got << '\n';
    remove(newn.c_str());
    cout << "after=" << (exists(newn) ? 1 : 0) << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-REPLACE-TEXT', title: '查找替换写回', difficulty: 50, score: 15,
    description: '**题型**：读改写同一文件\n\n输入文件名、旧词、新词和 n 行文本。写入文件后逐行读取，把每行中所有出现的旧词（不重叠）替换成新词，同时统计替换次数，把替换后的内容写回同一文件，最后输出文件内容以及 `count=替换次数`。\n\n**样例说明**：两行中 cat 共出现 3 次，全部替换为 dog 并写回，输出 count=3。',
    inputFormat: '第一行是文件名；第二行是旧词；第三行是新词；第四行是整数 n；接下来 n 行是文本。旧词、新词均不含空格且非空。',
    outputFormat: '先输出替换后的 n 行内容，最后一行输出 `count=替换次数`。',
    hint: '从左到右查找旧词并拼接新词，替换完所有行后覆盖写回文件。',
    starter: 'name = input().strip()\nold = input()\nnew = input()\nn = int(input())\n',
    idea: '逐行做非重叠子串替换并计数，写回同一文件后重新读取输出。',
    complexity: 'O(总字符数 × 词长)',
    basic: '1 ≤ n ≤ 3，每行出现次数少',
    full: '1 ≤ n ≤ 40，包含重叠模式与未命中行',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'rp1.txt\ncat\ndog\n2\ncat sat\ncat cat\n' },
      { input: 'rp2.txt\na\naa\n1\nbanana\n' },
      { input: 'rp3.txt\nfoo\nbar\n3\nfoo\nxfoo y\nnothing\n' },
      { input: 'rp4.txt\n12\ntwelve\n2\na12b12\n1212\n' },
      { input: 'rp5.txt\nxx\ny\n3\nxxxx\nxx xx\nabc\n' },
      { input: 'rp6.txt\nred\nblue\n2\nred red red\nno match here\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
old = line()
new = line()
n = int(line())
rows = [line() for _ in range(n)]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

count = 0
out = []
with open(name, 'r', encoding='utf-8') as f:
    for rawline in f:
        s = rawline.rstrip('\r\n')
        count += s.count(old)
        out.append(s.replace(old, new))
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    for s in out:
        f.write(s + '\n')
with open(name, 'r', encoding='utf-8') as f:
    for rawline in f:
        print(rawline.rstrip('\r\n'))
print('count=' + str(count))`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

static int replace_all(const char *src, const char *oldw, const char *rep, char *dst) {
    size_t ol = strlen(oldw);
    size_t rl = strlen(rep);
    const char *p = src;
    char *q = dst;
    int count = 0;
    while (*p) {
        const char *m = strstr(p, oldw);
        if (m) {
            size_t seg = (size_t)(m - p);
            memcpy(q, p, seg);
            q += seg;
            memcpy(q, rep, rl);
            q += rl;
            count++;
            p = m + ol;
        } else {
            size_t rest = strlen(p);
            memcpy(q, p, rest);
            q += rest;
            break;
        }
    }
    *q = 0;
    return count;
}

int main(void) {
    static char rows[300][1024];
    char name[100], oldw[128], neww[128], outbuf[2048];
    int n;
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (!fgets(oldw, sizeof oldw, stdin)) return 0;
    strip(oldw);
    if (!fgets(neww, sizeof neww, stdin)) return 0;
    strip(neww);
    if (scanf("%d", &n) != 1) return 0;
    int ch;
    while ((ch = getchar()) != '\n' && ch != EOF) {}
    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        if (!fgets(rows[i], sizeof rows[i], stdin)) rows[i][0] = 0;
        strip(rows[i]);
        fprintf(fp, "%s\n", rows[i]);
    }
    fclose(fp);

    fp = fopen(name, "r");
    if (!fp) return 1;
    int cnt = 0, total = 0;
    char lines[300][2048];
    while (cnt < 300 && fgets(rows[0], sizeof rows[0], fp)) {
        strip(rows[0]);
        total += replace_all(rows[0], oldw, neww, lines[cnt]);
        cnt++;
    }
    fclose(fp);

    fp = fopen(name, "w");
    if (!fp) return 1;
    for (int i = 0; i < cnt; i++) fprintf(fp, "%s\n", lines[i]);
    fclose(fp);

    fp = fopen(name, "r");
    if (!fp) return 1;
    while (fgets(outbuf, sizeof outbuf, fp)) {
        strip(outbuf);
        printf("%s\n", outbuf);
    }
    fclose(fp);
    printf("count=%d\n", total);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name, oldw, neww;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
    getline(cin, oldw); if (!oldw.empty() && oldw.back() == '\r') oldw.pop_back();
    getline(cin, neww); if (!neww.empty() && neww.back() == '\r') neww.pop_back();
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
        ofstream out(name);
        for (auto &r : rows) out << r << '\n';
    }
    int total = 0;
    vector<string> outRows;
    {
        ifstream in(name);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            string res;
            size_t pos = 0;
            while (true) {
                size_t hit = s.find(oldw, pos);
                if (hit == string::npos) {
                    res += s.substr(pos);
                    break;
                }
                res += s.substr(pos, hit - pos);
                res += neww;
                total++;
                pos = hit + oldw.size();
            }
            outRows.push_back(res);
        }
    }
    {
        ofstream out(name);
        for (auto &r : outRows) out << r << '\n';
    }
    {
        ifstream in(name);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            cout << s << '\n';
        }
    }
    cout << "count=" << total << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-CSV-COL-SUM', title: 'CSV 列求和', difficulty: 52, score: 15,
    description: '**题型**：CSV 文件解析\n\n输入文件名、行数 R、列数 C，以及 R 行逗号分隔的整数（每行 C 个数）。先把原始行写入文件，再逐行读取并按逗号拆分解析，输出每一列所有数的和。\n\n**样例说明**：三行数据按列求和：(1+4+7)=12、(2+5+8)=15、(3+6+9)=18。',
    inputFormat: '第一行是文件名、R、C；接下来 R 行，每行 C 个以逗号分隔的整数。',
    outputFormat: '一行 C 个整数，依次为第 1 列到第 C 列的和，以空格分隔。',
    hint: '逐行读取后按逗号拆分，累加到长度为 C 的列和数组中。',
    starter: 'name, r, c = input().split()\n',
    idea: '写入 CSV 行后逐行读取，按逗号切分并把每个数累加到对应列。',
    complexity: 'O(R × C)',
    basic: '1 ≤ R, C ≤ 3，元素非负且 ≤ 100',
    full: '1 ≤ R, C ≤ 20，元素可正可负',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'csv1.txt 3 3\n1,2,3\n4,5,6\n7,8,9\n' },
      { input: 'csv2.txt 1 1\n42\n' },
      { input: 'csv3.txt 2 4\n1,2,3,4\n5,6,7,8\n' },
      { input: 'csv4.txt 3 2\n-1,10\n2,-3\n4,5\n' },
      { input: 'csv5.txt 4 3\n10,20,30\n1,2,3\n5,5,5\n-2,0,9\n' },
      { input: 'csv6.txt 2 5\n1,2,3,4,5\n6,7,8,9,10\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

head = line().split()
name = head[0]
r = int(head[1])
c = int(head[2])
rows = [line() for _ in range(r)]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

sums = [0] * c
with open(name, 'r', encoding='utf-8') as f:
    for rawline in f:
        s = rawline.rstrip('\r\n')
        if not s:
            continue
        parts = s.split(',')
        for j in range(c):
            sums[j] += int(parts[j])
print(' '.join(str(x) for x in sums))`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char name[100], buf[4096];
    int r, c;
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    char *sp = strchr(name, ' ');
    if (!sp) return 0;
    *sp = 0;
    r = atoi(sp + 1);
    char *sp2 = strchr(sp + 1, ' ');
    if (!sp2) return 0;
    c = atoi(sp2 + 1);
    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    for (int i = 0; i < r; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fp, "%s\n", buf);
    }
    fclose(fp);

    long long sums[64] = {0};
    fp = fopen(name, "r");
    if (!fp) return 1;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        if (!buf[0]) continue;
        char *tok = strtok(buf, ",");
        int j = 0;
        while (tok && j < c) {
            sums[j] += atoll(tok);
            j++;
            tok = strtok(NULL, ",");
        }
    }
    fclose(fp);
    for (int j = 0; j < c; j++) {
        if (j) putchar(' ');
        printf("%lld", sums[j]);
    }
    putchar('\n');
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    int r = 0, c = 0;
    {
        string head;
        getline(cin, head);
        if (!head.empty() && head.back() == '\r') head.pop_back();
        istringstream iss(head);
        iss >> name >> r >> c;
    }
    vector<string> rows(r);
    for (int i = 0; i < r; i++) {
        getline(cin, rows[i]);
        if (!rows[i].empty() && rows[i].back() == '\r') rows[i].pop_back();
    }
    {
        ofstream out(name);
        for (auto &row : rows) out << row << '\n';
    }
    vector<long long> sums(c, 0);
    {
        ifstream in(name);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            if (s.empty()) continue;
            istringstream row(s);
            string cell;
            int j = 0;
            while (getline(row, cell, ',') && j < c) {
                sums[j] += stoll(cell);
                j++;
            }
        }
    }
    for (int j = 0; j < c; j++) {
        if (j) cout << ' ';
        cout << sums[j];
    }
    cout << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-TAIL-LINES', title: '读取末尾 K 行', difficulty: 54, score: 15,
    description: '**题型**：读取文件尾部\n\n输入文件名、总行数 n 和 k，以及 n 行文本。写入文件后读取全部内容，输出最后 k 行（k ≤ n）。\n\n**样例说明**：文件共 3 行，取末尾 1 行输出 c。',
    inputFormat: '第一行是文件名；第二行是两个整数 n 和 k；接下来 n 行是文本。',
    outputFormat: '最后 k 行，每行一个。',
    hint: '读入所有行后取末尾 k 行；也可以维护大小为 k 的队列。',
    starter: 'name = input().strip()\nn, k = map(int, input().split())\n',
    idea: '写入文件后读取所有行，输出末尾 k 行。',
    complexity: 'O(n + 总字符数)',
    basic: '1 ≤ n ≤ 5，k = 1',
    full: '1 ≤ n ≤ 200，1 ≤ k ≤ n',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'tl1.txt\n3 1\na\nb\nc\n' },
      { input: 'tl2.txt\n4 2\nl1\nl2\nl3\nl4\n' },
      { input: 'tl3.txt\n2 2\nx\ny\n' },
      { input: 'tl4.txt\n5 3\na\nb\nc\nd\ne\n' },
      { input: 'tl5.txt\n6 4\n1\n2\n3\n4\n5\n6\n' },
      { input: 'tl6.txt\n5 5\np\nq\nr\ns\nt\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name = line()
n, k = map(int, line().split())
rows = [line() for _ in range(n)]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')
with open(name, 'r', encoding='utf-8') as f:
    data = [rawline.rstrip('\r\n') for rawline in f]
for s in data[-k:]:
    print(s)`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    static char lines[2000][512];
    char name[100], buf[512];
    int n, k;
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (scanf("%d %d", &n, &k) != 2) return 0;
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
    int cnt = 0;
    while (cnt < 2000 && fgets(lines[cnt], sizeof lines[cnt], fp)) {
        strip(lines[cnt]);
        cnt++;
    }
    fclose(fp);
    int start = cnt - k;
    if (start < 0) start = 0;
    for (int i = start; i < cnt; i++) printf("%s\n", lines[i]);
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
        ofstream out(name);
        for (auto &r : rows) out << r << '\n';
    }
    vector<string> data;
    {
        ifstream in(name);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            data.push_back(s);
        }
    }
    int start = max(0, (int)data.size() - k);
    for (int i = start; i < (int)data.size(); i++) cout << data[i] << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-CSV-AVG', title: '成绩汇总写回', difficulty: 56, score: 20,
    description: '**题型**：CSV 处理与写回结果文件\n\n输入源文件名、目标文件名、学生人数 R 和科目数 K，以及 R 行逗号分隔的数据，每行格式为 `姓名,成绩1,...,成绩K`。先把原始行写入源文件，再读取源文件解析每行，计算总分与平均分（非负整数成绩，整除取整），把 `姓名:总分:平均分` 写入目标文件，最后读回目标文件并输出。\n\n**样例说明**：alice 总分 170、平均 85；bob 总分 130、平均 65，分别写入结果文件。',
    inputFormat: '第一行是源文件名、目标文件名、R、K；接下来 R 行是逗号分隔的数据。',
    outputFormat: '输出目标文件的 R 行，每行 `姓名:总分:平均分`。',
    hint: '按逗号拆分姓名和各科成绩，累加求和后整数除以 K 得到平均分。',
    starter: 'src, dst, r, k = input().split()\n',
    idea: '写源文件后逐行读取解析，计算总分与整除平均分，写入目标文件并读回输出。',
    complexity: 'O(R × K)',
    basic: '1 ≤ R, K ≤ 3，成绩 0~100',
    full: '1 ≤ R ≤ 100，1 ≤ K ≤ 10，成绩 0~100',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'av1.txt av1_out.txt 2 2\nalice,80,90\nbob,70,60\n' },
      { input: 'av2.txt av2_out.txt 1 1\nsolo,100\n' },
      { input: 'av3.txt av3_out.txt 3 3\nann,90,80,70\nben,60,60,60\ncarl,100,0,50\n' },
      { input: 'av4.txt av4_out.txt 2 4\ndan,10,20,30,40\neve,50,50,50,51\n' },
      { input: 'av5.txt av5_out.txt 3 2\nzoe,0,1\nmax,99,98\nlee,88,77\n' },
      { input: 'av6.txt av6_out.txt 2 3\nqq,1,2,3\nww,9,8,7\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

head = line().split()
src, dst = head[0], head[1]
r, k = int(head[2]), int(head[3])
rows = [line() for _ in range(r)]
with open(src, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

with open(src, 'r', encoding='utf-8') as fin, open(dst, 'w', encoding='utf-8', newline='\n') as fout:
    for rawline in fin:
        s = rawline.rstrip('\r\n')
        if not s:
            continue
        parts = s.split(',')
        name = parts[0]
        total = sum(int(x) for x in parts[1:1 + k])
        fout.write(name + ':' + str(total) + ':' + str(total // k) + '\n')

with open(dst, 'r', encoding='utf-8') as f:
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
    char head[256], buf[4096];
    if (!fgets(head, sizeof head, stdin)) return 0;
    strip(head);
    char *p = strtok(head, " ");
    char *src = p;
    p = strtok(NULL, " ");
    char *dst = p;
    p = strtok(NULL, " ");
    int r = p ? atoi(p) : 0;
    p = strtok(NULL, " ");
    int k = p ? atoi(p) : 0;
    FILE *fp = fopen(src, "w");
    if (!fp) return 1;
    for (int i = 0; i < r; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fp, "%s\n", buf);
    }
    fclose(fp);

    FILE *fs = fopen(src, "r");
    FILE *fd = fopen(dst, "w");
    if (!fs || !fd) return 1;
    while (fgets(buf, sizeof buf, fs)) {
        strip(buf);
        if (!buf[0]) continue;
        char *name = strtok(buf, ",");
        long long total = 0;
        int cnt = 0;
        char *tok;
        while ((tok = strtok(NULL, ",")) != NULL && cnt < k) {
            total += atoll(tok);
            cnt++;
        }
        fprintf(fd, "%s:%lld:%lld\n", name, total, cnt ? total / cnt : 0);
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
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string src, dst;
    int r = 0, k = 0;
    {
        string head;
        getline(cin, head);
        if (!head.empty() && head.back() == '\r') head.pop_back();
        istringstream iss(head);
        iss >> src >> dst >> r >> k;
    }
    vector<string> rows(r);
    for (int i = 0; i < r; i++) {
        getline(cin, rows[i]);
        if (!rows[i].empty() && rows[i].back() == '\r') rows[i].pop_back();
    }
    {
        ofstream out(src);
        for (auto &row : rows) out << row << '\n';
    }
    {
        ifstream in(src);
        ofstream out(dst);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            if (s.empty()) continue;
            istringstream row(s);
            string name, cell;
            getline(row, name, ',');
            long long total = 0;
            int cnt = 0;
            while (cnt < k && getline(row, cell, ',')) {
                total += stoll(cell);
                cnt++;
            }
            out << name << ':' << total << ':' << (cnt ? total / cnt : 0) << '\n';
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
    return 0;
}`,
  },
  {
    code: 'FILEIO-MULTI-APPEND', title: '多次追加统计', difficulty: 58, score: 20,
    description: '**题型**：多次打开追加与统计\n\n输入文件名和 n 行文本。请先以覆盖模式写入第一行并关闭；对其余每一行，都重新以**追加模式**打开文件、写入并关闭。最后读取该文件，输出行数、字符总数（不含换行）、第一行和最后一行。\n\n**样例说明**：三次打开写入后共 3 行、字符总数 6，首行 a、末行 ccc。',
    inputFormat: '第一行是文件名；第二行是整数 n；接下来 n 行是文本。',
    outputFormat: '第一行输出 `行数 字符总数`；第二行 `first=第一行`；第三行 `last=最后一行`。',
    hint: '每写一行都重新打开关闭一次文件，全部写完后统一读回统计。',
    starter: 'name = input().strip()\nn = int(input())\nlines = [input() for _ in range(n)]\n',
    idea: '首行覆盖写、其余逐行追加，最后读回统计行数、字符数及首末行。',
    complexity: 'O(n + 总字符数)',
    basic: '1 ≤ n ≤ 3，每行长度 ≤ 15',
    full: '1 ≤ n ≤ 40，每行长度 ≤ 100',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'ma1.txt\n3\na\nbb\nccc\n' },
      { input: 'ma2.txt\n1\nonly\n' },
      { input: 'ma3.txt\n4\none\ntwo\nthree\nfour\n' },
      { input: 'ma4.txt\n2\nhello world\nbye\n' },
      { input: 'ma5.txt\n5\n1\n22\n333\n4444\n55555\n' },
      { input: 'ma6.txt\n3\nfirst\nsecond\nthird\n' },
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
chars = sum(len(x) for x in data)
print(len(data), chars)
print('first=' + data[0])
print('last=' + data[-1])`,
    c: raw`#include <stdio.h>
#include <string.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char name[100], buf[1024], first[1024], last[1024];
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
    int count = 0, chars = 0;
    first[0] = 0;
    last[0] = 0;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        if (count == 0) strcpy(first, buf);
        strcpy(last, buf);
        count++;
        chars += (int)strlen(buf);
    }
    fclose(fp);
    printf("%d %d\n", count, chars);
    printf("first=%s\n", first);
    printf("last=%s\n", last);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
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
    for (int i = 0; i < n; i++) {
        ofstream out(name, i == 0 ? ios::out : ios::app);
        out << rows[i] << '\n';
    }
    vector<string> data;
    {
        ifstream in(name);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            data.push_back(s);
        }
    }
    int chars = 0;
    for (auto &s : data) chars += (int)s.size();
    cout << data.size() << ' ' << chars << '\n';
    cout << "first=" << data.front() << '\n';
    cout << "last=" << data.back() << '\n';
    return 0;
}`,
  },
];
