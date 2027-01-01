/**
 * 题库扩容 · 专题三：文件操作 · 高级组（下，6 题）
 * 定长记录批量更新、二进制分块复制、倒排索引、INI 配置改写、
 * 二进制矩阵转置、日志与快照小型数据库。
 */
const raw = String.raw;

export const ADV2 = [
  {
    code: 'FILEIO-FIXED-UPDATE', title: '定长记录批量更新', difficulty: 74, score: 25,
    description: '**题型**：定长记录遍历与原地更新\n\n输入文件名、记录数 n、阈值 T 和奖励分 B，以及 n 条记录 `编号 分数`。每条记录按两个 4 字节整数连续写入二进制文件。重新打开文件，依次读取每条记录：若分数小于 T，则把该记录的分数原地加上 B（其他记录不变）。最后读回文件并输出全部记录。\n\n**样例说明**：第 1 条分数 50 小于阈值 60，加 10 变为 60，其余记录不变。',
    inputFormat: '第一行是文件名、n、T、B；接下来 n 行每行两个整数 `编号 分数`。',
    outputFormat: 'n 行，每行 `编号:分数`（更新后的结果）。',
    hint: '遍历记录时用 fseek 回到当前记录的分数位置写回新值；不要破坏相邻记录。',
    starter: 'name, n, t, b = input().split()\n',
    idea: '顺序读取定长记录，满足条件时定位回分数字段原地加上奖励分，最后重新读回输出。',
    complexity: 'O(n)',
    basic: '1 ≤ n ≤ 4，分数与阈值较小',
    full: '1 ≤ n ≤ 1000，部分记录恰好等于阈值',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'fu1.dat 3 60 10\n1 50\n2 60\n3 80\n' },
      { input: 'fu2.dat 2 100 5\n10 99\n20 100\n' },
      { input: 'fu3.dat 4 50 20\n1 10\n2 49\n3 50\n4 70\n' },
      { input: 'fu4.dat 1 0 7\n9 0\n' },
      { input: 'fu5.dat 5 75 15\n1 74\n2 75\n3 76\n4 10\n5 100\n' },
      { input: 'fu6.dat 3 90 25\n101 89\n102 91\n103 45\n' },
    ],
    python: raw`import struct
import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

name, n, t, b = line().split()
n, t, b = int(n), int(t), int(b)
recs = []
for _ in range(n):
    a, c = map(int, line().split())
    recs.append((a, c))
with open(name, 'wb') as f:
    for a, c in recs:
        f.write(struct.pack('<ii', a, c))
with open(name, 'r+b') as f:
    for i in range(n):
        base = i * 8
        f.seek(base)
        a, c = struct.unpack('<ii', f.read(8))
        if c < t:
            c += b
            f.seek(base + 4)
            f.write(struct.pack('<i', c))
with open(name, 'rb') as f:
    data = f.read()
for i in range(n):
    a, c = struct.unpack('<ii', data[i * 8:i * 8 + 8])
    print(str(a) + ':' + str(c))`,
    c: raw`#include <stdio.h>

int main(void) {
    char name[100];
    int n, t, b;
    if (scanf("%99s %d %d %d", name, &n, &t, &b) != 4) return 0;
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
    for (int i = 0; i < n; i++) {
        long base = (long)i * 2L * (long)sizeof(int);
        int rec[2];
        fseek(fp, base, SEEK_SET);
        fread(rec, sizeof(int), 2, fp);
        if (rec[1] < t) {
            rec[1] += b;
            fseek(fp, base + (long)sizeof(int), SEEK_SET);
            fwrite(&rec[1], sizeof(int), 1, fp);
        }
    }
    fclose(fp);

    fp = fopen(name, "rb");
    if (!fp) return 1;
    for (int i = 0; i < n; i++) {
        int rec[2];
        fread(rec, sizeof(int), 2, fp);
        printf("%d:%d\n", rec[0], rec[1]);
    }
    fclose(fp);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string name;
    int n = 0, t = 0, b = 0;
    if (!(cin >> name >> n >> t >> b)) return 0;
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
        for (int i = 0; i < n; i++) {
            long long base = (long long)i * 2 * (long long)sizeof(int);
            int buf[2];
            io.seekg(base, ios::beg);
            io.read(reinterpret_cast<char *>(buf), 2 * (streamsize)sizeof(int));
            if (buf[1] < t) {
                buf[1] += b;
                io.seekp(base + (long long)sizeof(int), ios::beg);
                io.write(reinterpret_cast<const char *>(&buf[1]), sizeof(int));
            }
        }
    }
    {
        ifstream in(name, ios::binary);
        for (int i = 0; i < n; i++) {
            int buf[2];
            in.read(reinterpret_cast<char *>(buf), 2 * (streamsize)sizeof(int));
            cout << buf[0] << ':' << buf[1] << '\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'FILEIO-BINARY-COPY', title: '二进制分块复制', difficulty: 76, score: 25,
    description: '**题型**：按块复制二进制文件\n\n输入源文件名、目标文件名、整数 n 与 n 个整数。先把整数以 4 字节二进制写入源文件，再以固定 16 字节缓冲区循环读取源文件并写入目标文件（注意处理最后不足 16 字节的部分）。最后读回目标文件，输出整数个数、目标文件字节数、总和、第一个数和最后一个数。\n\n**样例说明**：4 个整数复制后目标文件 16 字节，总和 10，第一个数 1，最后一个数 4。',
    inputFormat: '第一行是源文件名、目标文件名和整数 n；第二行是 n 个整数。',
    outputFormat: '一行五个整数：个数、目标文件字节数、总和、第一个数、最后一个数。',
    hint: '读写都用二进制模式，循环 read 16 字节、写出实际读到的字节数，直到读不到数据。',
    starter: 'src, dst, n = input().split()\n',
    idea: '写入源二进制文件后按 16 字节分块复制到目标文件，再读回目标文件统计。',
    complexity: 'O(n)',
    basic: 'n 为 4 的倍数，元素非负',
    full: 'n 不必为 4 的倍数，元素可正可负',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'bc1.dat bc1_out.dat 4\n1 2 3 4\n' },
      { input: 'bc2.dat bc2_out.dat 1\n7\n' },
      { input: 'bc3.dat bc3_out.dat 5\n10 20 30 40 50\n' },
      { input: 'bc4.dat bc4_out.dat 7\n-1 -2 -3 4 5 6 7\n' },
      { input: 'bc5.dat bc5_out.dat 10\n100 200 -300 400 0 6 7 8 9 10\n' },
      { input: 'bc6.dat bc6_out.dat 3\n-9 0 9\n' },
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
    while True:
        chunk = fin.read(16)
        if not chunk:
            break
        fout.write(chunk)
with open(dst, 'rb') as f:
    data = f.read()
size = len(data)
got = list(struct.unpack('<' + 'i' * n, data))
print(n, size, sum(got), got[0], got[-1])`,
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
    unsigned char buf[16];
    size_t got;
    while ((got = fread(buf, 1, sizeof buf, fin)) > 0) {
        fwrite(buf, 1, got, fout);
    }
    fclose(fin);
    fclose(fout);

    fp = fopen(dst, "rb");
    if (!fp) return 1;
    fseek(fp, 0, SEEK_END);
    long size = ftell(fp);
    rewind(fp);
    int out[2000];
    fread(out, sizeof(int), (size_t)n, fp);
    fclose(fp);
    long long sum = 0;
    for (int i = 0; i < n; i++) sum += out[i];
    printf("%d %ld %lld %d %d\n", n, size, sum, out[0], out[n - 1]);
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
        char buf[16];
        while (true) {
            in.read(buf, sizeof buf);
            streamsize got = in.gcount();
            if (got <= 0) break;
            out.write(buf, got);
        }
    }
    long long size = 0;
    vector<int> got(n);
    {
        ifstream in(dst, ios::binary | ios::ate);
        size = (long long)in.tellg();
        in.seekg(0, ios::beg);
        in.read(reinterpret_cast<char *>(got.data()), (streamsize)n * sizeof(int));
    }
    long long sum = 0;
    for (int v : got) sum += v;
    cout << n << ' ' << size << ' ' << sum << ' ' << got.front() << ' ' << got.back() << '\n';
    return 0;
}`,
  },
  {
    code: 'FILEIO-INVERT-INDEX', title: '文件倒排索引', difficulty: 78, score: 25,
    description: '**题型**：多文件处理与排序\n\n输入源文件名、索引文件名和 n 行文本（每行若干小写英文单词，以空格分隔）。先把文本写入源文件，再逐行读取建立倒排索引：每个单词记录它出现的行号（行号从 1 开始，同一行内重复出现的单词只记一次）。把索引按单词字典序写入索引文件，每行格式 `单词:行号1,行号2,...`，最后读回索引文件并输出。\n\n**样例说明**：hello 出现在第 1、2 行，world 只在第 1 行，file 只在第 2 行，按字典序输出。',
    inputFormat: '第一行是源文件名、索引文件名和整数 n；接下来 n 行是单词文本。',
    outputFormat: '输出索引文件的全部行（按单词字典序）。',
    hint: '逐行读取时按空格分词，行号去重后加入该词的列表；所有行读完后按单词排序写索引文件。',
    starter: 'src, idx, n = input().split()\n',
    idea: '逐行分词建立单词到行号的映射，按单词字典序写入索引文件再读回输出。',
    complexity: 'O(总词数 + W log W)',
    basic: '1 ≤ n ≤ 3，单词少且不重复',
    full: '1 ≤ n ≤ 30，同一行可重复单词，跨行重复',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'ix1.txt ix1.idx 2\nhello world\nhello file\n' },
      { input: 'ix2.txt ix2.idx 1\na b a c\n' },
      { input: 'ix3.txt ix3.idx 3\nred green\nblue red\ngreen blue red\n' },
      { input: 'ix4.txt ix4.idx 2\nx y\nz x\n' },
      { input: 'ix5.txt ix5.idx 4\nfile read\nfile write\nfile append\nread write\n' },
      { input: 'ix6.txt ix6.idx 3\ncat dog\ndog no dog\ncat\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

src, idx, n = line().split()
n = int(n)
rows = [line() for _ in range(n)]
with open(src, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(rows) + '\n')

index = {}
with open(src, 'r', encoding='utf-8') as f:
    for lineno, rawline in enumerate(f, 1):
        s = rawline.rstrip('\r\n')
        seen = set()
        for word in s.split():
            if word in seen:
                continue
            seen.add(word)
            index.setdefault(word, []).append(lineno)
with open(idx, 'w', encoding='utf-8', newline='\n') as f:
    for word in sorted(index):
        f.write(word + ':' + ','.join(str(x) for x in index[word]) + '\n')
with open(idx, 'r', encoding='utf-8') as f:
    for rawline in f:
        print(rawline.rstrip('\r\n'))`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

typedef struct {
    char word[64];
    int lines[64];
    int count;
} Entry;

static Entry entries[400];
static int entryCount = 0;

static int cmpEntry(const void *a, const void *b) {
    const Entry *ea = (const Entry *)a;
    const Entry *eb = (const Entry *)b;
    return strcmp(ea->word, eb->word);
}

int main(void) {
    char src[100], idx[100], buf[4096];
    int n;
    if (!fgets(src, sizeof src, stdin)) return 0;
    strip(src);
    char *p = strtok(src, " ");
    if (!p) return 0;
    char srcName[100];
    strcpy(srcName, p);
    p = strtok(NULL, " ");
    if (!p) return 0;
    strcpy(idx, p);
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

    fp = fopen(srcName, "r");
    if (!fp) return 1;
    int lineno = 0;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        lineno++;
        char *tok = strtok(buf, " \t");
        while (tok) {
            int found = -1;
            for (int i = 0; i < entryCount; i++) {
                if (strcmp(entries[i].word, tok) == 0) { found = i; break; }
            }
            if (found < 0 && entryCount < 400) {
                found = entryCount++;
                memset(&entries[found], 0, sizeof(Entry));
                strncpy(entries[found].word, tok, sizeof(entries[found].word) - 1);
            }
            if (found >= 0) {
                Entry *e = &entries[found];
                if (e->count == 0 || e->lines[e->count - 1] != lineno) {
                    if (e->count < 64) e->lines[e->count++] = lineno;
                }
            }
            tok = strtok(NULL, " \t");
        }
    }
    fclose(fp);

    qsort(entries, (size_t)entryCount, sizeof(Entry), cmpEntry);
    fp = fopen(idx, "w");
    if (!fp) return 1;
    for (int i = 0; i < entryCount; i++) {
        fprintf(fp, "%s:", entries[i].word);
        for (int j = 0; j < entries[i].count; j++) {
            if (j) fputc(',', fp);
            fprintf(fp, "%d", entries[i].lines[j]);
        }
        fputc('\n', fp);
    }
    fclose(fp);

    fp = fopen(idx, "r");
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
    string src, idx;
    int n = 0;
    {
        string head;
        getline(cin, head);
        if (!head.empty() && head.back() == '\r') head.pop_back();
        istringstream iss(head);
        iss >> src >> idx >> n;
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
    map<string, vector<int>> index;
    {
        ifstream in(src);
        string s;
        int lineno = 0;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            lineno++;
            istringstream iss(s);
            string word;
            set<string> seen;
            while (iss >> word) {
                if (!seen.insert(word).second) continue;
                index[word].push_back(lineno);
            }
        }
    }
    {
        ofstream out(idx);
        for (auto &kv : index) {
            out << kv.first << ':';
            for (size_t j = 0; j < kv.second.size(); j++) {
                if (j) out << ',';
                out << kv.second[j];
            }
            out << '\n';
        }
    }
    {
        ifstream in(idx);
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
    code: 'FILEIO-CONFIG-INI', title: '配置文件解析与改写', difficulty: 80, score: 30,
    description: '**题型**：配置文件的读取与改写\n\n输入配置文件名、初始条目数 m、m 行 `键=值`，再输入更新次数 q 与 q 行 `键=值`。先把初始配置写入配置文件，读回解析；按顺序应用每条更新：已存在的键更新其值，不存在的键追加到末尾；把结果写回配置文件，最后读回并输出全部配置。\n\n**样例说明**：初始 3 项配置，port 更新为 8080、追加 mode=fast，最终按原顺序与追加顺序输出 4 行。',
    inputFormat: '第一行是配置文件名；第二行是整数 m；接下来 m 行初始配置；下一行是整数 q；接下来 q 行更新项。键和值均不含空格，且每行恰有一个 `=`。',
    outputFormat: '输出最终配置文件的全部行（每行 `键=值`）。',
    hint: '按第一个等号拆成键和值；更新已有键时保持原有顺序，新键追加到末尾。',
    starter: 'name = input().strip()\nm = int(input())\n',
    idea: '写入初始配置后解析为键值对，顺序应用更新，重写文件并读回输出。',
    complexity: 'O(m + q)',
    basic: '1 ≤ m, q ≤ 3，键值简短',
    full: '1 ≤ m, q ≤ 100，含新增键与重复更新',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'cfg1.ini\n3\nhost=localhost\nport=80\ndebug=0\n2\nport=8080\nmode=fast\n' },
      { input: 'cfg2.ini\n2\nname=test\nvalue=1\n1\nvalue=2\n' },
      { input: 'cfg3.ini\n3\na=1\nb=2\nc=3\n3\nb=20\nd=4\na=10\n' },
      { input: 'cfg4.ini\n1\nkey=old\n1\nkey=new\n' },
      { input: 'cfg5.ini\n4\nx=1\ny=2\nz=3\nw=4\n2\nz=30\nv=5\n' },
      { input: 'cfg6.ini\n2\nitem=alpha\ncount=0\n4\ncount=1\nitem=beta\ncount=2\nnew=yes\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

def parse(s):
    pos = s.find('=')
    if pos < 0:
        return None
    return s[:pos], s[pos + 1:]

name = line()
m = int(line())
orig = [line() for _ in range(m)]
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(orig) + '\n')

items = []
with open(name, 'r', encoding='utf-8') as f:
    for rawline in f:
        kv = parse(rawline.rstrip('\r\n'))
        if kv:
            items.append([kv[0], kv[1]])
q = int(line())
for _ in range(q):
    kv = parse(line())
    if not kv:
        continue
    key, val = kv
    hit = False
    for item in items:
        if item[0] == key:
            item[1] = val
            hit = True
            break
    if not hit:
        items.append([key, val])
with open(name, 'w', encoding='utf-8', newline='\n') as f:
    for key, val in items:
        f.write(key + '=' + val + '\n')
with open(name, 'r', encoding='utf-8') as f:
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
    static char keys[400][64];
    static char vals[400][128];
    int cnt = 0;
    char name[100], buf[1024];
    if (!fgets(name, sizeof name, stdin)) return 0;
    strip(name);
    if (!fgets(buf, sizeof buf, stdin)) return 0;
    int m = atoi(buf);
    FILE *fp = fopen(name, "w");
    if (!fp) return 1;
    for (int i = 0; i < m; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(fp, "%s\n", buf);
    }
    fclose(fp);

    fp = fopen(name, "r");
    if (!fp) return 1;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        char *eq = strchr(buf, '=');
        if (!eq) continue;
        *eq = 0;
        if (cnt < 400) {
            strncpy(keys[cnt], buf, sizeof(keys[cnt]) - 1);
            keys[cnt][sizeof(keys[cnt]) - 1] = 0;
            strncpy(vals[cnt], eq + 1, sizeof(vals[cnt]) - 1);
            vals[cnt][sizeof(vals[cnt]) - 1] = 0;
            cnt++;
        }
    }
    fclose(fp);

    if (!fgets(buf, sizeof buf, stdin)) return 0;
    int q = atoi(buf);
    for (int i = 0; i < q; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        char *eq = strchr(buf, '=');
        if (!eq) continue;
        *eq = 0;
        char *key = buf;
        char *val = eq + 1;
        int found = -1;
        for (int j = 0; j < cnt; j++) {
            if (strcmp(keys[j], key) == 0) { found = j; break; }
        }
        if (found >= 0) {
            strncpy(vals[found], val, sizeof(vals[found]) - 1);
            vals[found][sizeof(vals[found]) - 1] = 0;
        } else if (cnt < 400) {
            strncpy(keys[cnt], key, sizeof(keys[cnt]) - 1);
            keys[cnt][sizeof(keys[cnt]) - 1] = 0;
            strncpy(vals[cnt], val, sizeof(vals[cnt]) - 1);
            vals[cnt][sizeof(vals[cnt]) - 1] = 0;
            cnt++;
        }
    }
    fp = fopen(name, "w");
    if (!fp) return 1;
    for (int i = 0; i < cnt; i++) fprintf(fp, "%s=%s\n", keys[i], vals[i]);
    fclose(fp);

    fp = fopen(name, "r");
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
    string name;
    if (!getline(cin, name)) return 0;
    if (!name.empty() && name.back() == '\r') name.pop_back();
    int m = 0;
    {
        string s;
        getline(cin, s);
        if (!s.empty() && s.back() == '\r') s.pop_back();
        m = stoi(s);
    }
    vector<pair<string, string>> items;
    for (int i = 0; i < m; i++) {
        string s;
        getline(cin, s);
        if (!s.empty() && s.back() == '\r') s.pop_back();
        size_t pos = s.find('=');
        if (pos != string::npos) items.push_back({s.substr(0, pos), s.substr(pos + 1)});
    }
    {
        ofstream out(name);
        for (auto &kv : items) out << kv.first << '=' << kv.second << '\n';
    }
    items.clear();
    {
        ifstream in(name);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            size_t pos = s.find('=');
            if (pos != string::npos) items.push_back({s.substr(0, pos), s.substr(pos + 1)});
        }
    }
    int q = 0;
    {
        string s;
        getline(cin, s);
        if (!s.empty() && s.back() == '\r') s.pop_back();
        q = stoi(s);
    }
    for (int i = 0; i < q; i++) {
        string s;
        getline(cin, s);
        if (!s.empty() && s.back() == '\r') s.pop_back();
        size_t pos = s.find('=');
        if (pos == string::npos) continue;
        string key = s.substr(0, pos), val = s.substr(pos + 1);
        bool hit = false;
        for (auto &kv : items) {
            if (kv.first == key) {
                kv.second = val;
                hit = true;
                break;
            }
        }
        if (!hit) items.push_back({key, val});
    }
    {
        ofstream out(name);
        for (auto &kv : items) out << kv.first << '=' << kv.second << '\n';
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
    code: 'FILEIO-MATRIX-TRANSPOSE', title: '二进制矩阵转置', difficulty: 84, score: 30,
    description: '**题型**：二进制随机读写与矩阵转置\n\n输入源文件名、目标文件名、行数 R、列数 C，以及 R×C 个整数。把矩阵按行优先顺序以 4 字节二进制写入源文件；再通过定位读取源文件中的元素，把转置后的矩阵（C 行 R 列）顺序写入目标文件；最后顺序读回目标文件并输出转置矩阵。\n\n**样例说明**：2×3 矩阵 1 2 3 / 4 5 6 转置后为 3×2 矩阵：1 4 / 2 5 / 3 6。',
    inputFormat: '第一行是源文件名、目标文件名、R、C；接下来是 R×C 个整数（可分布在多行）。',
    outputFormat: '输出 C 行，每行 R 个整数，以空格分隔（转置后的矩阵）。',
    hint: '源文件第 i 行第 j 列元素位于 (i×C+j)×4 处；按列优先顺序读取写入目标文件就得到转置矩阵。',
    starter: 'src, dst, r, c = input().split()\n',
    idea: '按行优先写二进制矩阵，再按列优先定位读取写入目标文件，最后读回转置矩阵输出。',
    complexity: 'O(R × C)',
    basic: '1 ≤ R, C ≤ 3，值较小',
    full: '1 ≤ R, C ≤ 50，R 与 C 不相等',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'mt1.dat mt1_out.dat 2 3\n1 2 3 4 5 6\n' },
      { input: 'mt2.dat mt2_out.dat 1 1\n7\n' },
      { input: 'mt3.dat mt3_out.dat 3 2\n1 2\n3 4\n5 6\n' },
      { input: 'mt4.dat mt4_out.dat 2 2\n1 2 3 4\n' },
      { input: 'mt5.dat mt5_out.dat 3 4\n-1 0 1 2 3 4 5 6 7 8 9 10\n' },
      { input: 'mt6.dat mt6_out.dat 4 1\n9 8 7 6\n' },
    ],
    python: raw`import struct
import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

head = line().split()
src, dst, r, c = head[0], head[1], int(head[2]), int(head[3])
vals = list(map(int, sys.stdin.read().split()))[:r * c]
with open(src, 'wb') as f:
    for v in vals:
        f.write(struct.pack('<i', v))
with open(src, 'rb') as fin, open(dst, 'wb') as fout:
    for j in range(c):
        for i in range(r):
            fin.seek((i * c + j) * 4)
            fout.write(fin.read(4))
with open(dst, 'rb') as f:
    raw = f.read()
got = list(struct.unpack('<' + 'i' * (r * c), raw))
for j in range(c):
    print(' '.join(str(got[j * r + i]) for i in range(r)))`,
    c: raw`#include <stdio.h>
#include <stdlib.h>

int main(void) {
    char src[100], dst[100];
    int r, c;
    if (scanf("%99s %99s %d %d", src, dst, &r, &c) != 4) return 0;
    int total = r * c;
    int *vals = (int *)malloc(sizeof(int) * (size_t)total);
    if (!vals) return 1;
    for (int i = 0; i < total; i++) scanf("%d", &vals[i]);
    FILE *fp = fopen(src, "wb");
    if (!fp) return 1;
    fwrite(vals, sizeof(int), (size_t)total, fp);
    fclose(fp);

    FILE *fin = fopen(src, "rb");
    FILE *fout = fopen(dst, "wb");
    if (!fin || !fout) return 1;
    for (int j = 0; j < c; j++) {
        for (int i = 0; i < r; i++) {
            int v;
            long offset = (long)(i * c + j) * (long)sizeof(int);
            fseek(fin, offset, SEEK_SET);
            fread(&v, sizeof(int), 1, fin);
            fwrite(&v, sizeof(int), 1, fout);
        }
    }
    fclose(fin);
    fclose(fout);

    fp = fopen(dst, "rb");
    if (!fp) return 1;
    for (int j = 0; j < c; j++) {
        for (int i = 0; i < r; i++) {
            int v;
            fread(&v, sizeof(int), 1, fp);
            if (i) putchar(' ');
            printf("%d", v);
        }
        putchar('\n');
    }
    fclose(fp);
    free(vals);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string src, dst;
    int r = 0, c = 0;
    if (!(cin >> src >> dst >> r >> c)) return 0;
    int total = r * c;
    vector<int> vals(total);
    for (int i = 0; i < total; i++) cin >> vals[i];
    {
        ofstream out(src, ios::binary);
        out.write(reinterpret_cast<const char *>(vals.data()), (streamsize)total * sizeof(int));
    }
    {
        ifstream in(src, ios::binary);
        ofstream out(dst, ios::binary);
        for (int j = 0; j < c; j++) {
            for (int i = 0; i < r; i++) {
                int v;
                long long offset = (long long)(i * c + j) * (long long)sizeof(int);
                in.seekg(offset, ios::beg);
                in.read(reinterpret_cast<char *>(&v), sizeof(int));
                out.write(reinterpret_cast<const char *>(&v), sizeof(int));
            }
        }
    }
    {
        ifstream in(dst, ios::binary);
        for (int j = 0; j < c; j++) {
            for (int i = 0; i < r; i++) {
                int v;
                in.read(reinterpret_cast<char *>(&v), sizeof(int));
                if (i) cout << ' ';
                cout << v;
            }
            cout << '\n';
        }
    }
    return 0;
}`,
  },
  {
    code: 'FILEIO-MINI-DB', title: '日志与快照小型数据库', difficulty: 86, score: 35,
    description: '**题型**：日志追加与快照持久化\n\n输入快照文件名、日志文件名和操作数 q，接下来 q 条操作：`SET 编号 名字`（新增或修改）、`DEL 编号`（删除，不存在则忽略）、`GET 编号`（查询）。请按顺序执行操作：每条操作都以一行原样**追加**到日志文件；`GET` 立即输出名字，不存在输出 `NONE`；所有操作完成后，把当前记录按编号升序写入快照文件，每行 `编号=名字`，再读回快照文件并输出其内容，最后输出日志文件的行数 `log=行数`。\n\n**样例说明**：4 条操作依次执行：GET 1 输出 alice、GET 2 输出 bob；快照按编号排序为 1=alice、2=bob，日志共 4 行。',
    inputFormat: '第一行是快照文件名和日志文件名；第二行是整数 q；接下来 q 行，每行是一条操作（编号为整数，名字不含空格）。',
    outputFormat: '先按执行顺序输出每个 GET 的结果（每行一个）；再输出快照文件的每一行；最后一行 `log=日志行数`。',
    hint: '用映射保存编号到名字，操作逐条追加到日志；结束后排序写入快照文件并读回。',
    starter: 'snap, log = input().split()\nq = int(input())\n',
    idea: '按序执行 SET/DEL/GET，逐条追加日志，最终排序写快照并读回统计日志行数。',
    complexity: 'O(q log q)',
    basic: '1 ≤ q ≤ 4，只含 SET 与 GET',
    full: '1 ≤ q ≤ 200，含重复 SET、删除不存在的编号与多次查询',
    basicWeight: 30, fullCount: 2,
    tests: [
      { input: 'db1.txt db1.log\n4\nSET 1 alice\nGET 1\nSET 2 bob\nGET 2\n' },
      { input: 'db2.txt db2.log\n5\nSET 3 carol\nSET 3 dave\nGET 3\nDEL 3\nGET 3\n' },
      { input: 'db3.txt db3.log\n4\nGET 9\nSET 9 zoe\nGET 9\nDEL 8\n' },
      { input: 'db4.txt db4.log\n6\nSET 10 x\nSET 2 y\nSET 5 z\nGET 2\nDEL 10\nGET 10\n' },
      { input: 'db5.txt db5.log\n5\nSET 1 one\nSET 2 two\nDEL 1\nGET 1\nGET 2\n' },
      { input: 'db6.txt db6.log\n6\nSET 7 seven\nSET 8 eight\nSET 7 seven2\nDEL 8\nGET 7\nGET 8\n' },
    ],
    python: raw`import sys

def line():
    return sys.stdin.readline().rstrip('\r\n')

snap, log = line().split()
q = int(line())
data = {}
lf = open(log, 'a', encoding='utf-8', newline='\n')
for _ in range(q):
    op = line()
    lf.write(op + '\n')
    parts = op.split()
    if not parts:
        continue
    if parts[0] == 'SET':
        data[int(parts[1])] = parts[2]
    elif parts[0] == 'DEL':
        data.pop(int(parts[1]), None)
    elif parts[0] == 'GET':
        print(data.get(int(parts[1]), 'NONE'))
lf.close()
with open(snap, 'w', encoding='utf-8', newline='\n') as f:
    for key in sorted(data):
        f.write(str(key) + '=' + data[key] + '\n')
with open(snap, 'r', encoding='utf-8') as f:
    for rawline in f:
        print(rawline.rstrip('\r\n'))
with open(log, 'r', encoding='utf-8') as f:
    loglines = sum(1 for _ in f)
print('log=' + str(loglines))`,
    c: raw`#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static void strip(char *s) {
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = 0;
}

int main(void) {
    char snap[100], log[100], buf[512], copy[512];
    int q;
    if (!fgets(snap, sizeof snap, stdin)) return 0;
    strip(snap);
    char *sp = strchr(snap, ' ');
    if (!sp) return 0;
    *sp = 0;
    strcpy(log, sp + 1);
    if (!fgets(buf, sizeof buf, stdin)) return 0;
    q = atoi(buf);

    int ids[500];
    char names[500][64];
    int cnt = 0;
    FILE *lf = fopen(log, "a");
    if (!lf) return 1;
    for (int i = 0; i < q; i++) {
        if (!fgets(buf, sizeof buf, stdin)) buf[0] = 0;
        strip(buf);
        fprintf(lf, "%s\n", buf);
        strcpy(copy, buf);
        char *op = strtok(copy, " ");
        if (!op) continue;
        if (strcmp(op, "SET") == 0) {
            char *idStr = strtok(NULL, " ");
            char *nm = strtok(NULL, " ");
            if (!idStr || !nm) continue;
            int id = atoi(idStr);
            int found = -1;
            for (int j = 0; j < cnt; j++) if (ids[j] == id) { found = j; break; }
            if (found < 0 && cnt < 500) {
                found = cnt++;
                ids[found] = id;
            }
            if (found >= 0) {
                strncpy(names[found], nm, sizeof(names[found]) - 1);
                names[found][sizeof(names[found]) - 1] = 0;
            }
        } else if (strcmp(op, "DEL") == 0) {
            char *idStr = strtok(NULL, " ");
            if (!idStr) continue;
            int id = atoi(idStr);
            for (int j = 0; j < cnt; j++) {
                if (ids[j] == id) {
                    for (int k = j; k < cnt - 1; k++) {
                        ids[k] = ids[k + 1];
                        strcpy(names[k], names[k + 1]);
                    }
                    cnt--;
                    break;
                }
            }
        } else if (strcmp(op, "GET") == 0) {
            char *idStr = strtok(NULL, " ");
            int id = idStr ? atoi(idStr) : 0;
            int found = -1;
            for (int j = 0; j < cnt; j++) if (ids[j] == id) { found = j; break; }
            printf("%s\n", found >= 0 ? names[found] : "NONE");
        }
    }
    fclose(lf);

    for (int i = 0; i < cnt; i++) {
        for (int j = i + 1; j < cnt; j++) {
            if (ids[j] < ids[i]) {
                int ti = ids[i]; ids[i] = ids[j]; ids[j] = ti;
                char tn[64];
                strcpy(tn, names[i]);
                strcpy(names[i], names[j]);
                strcpy(names[j], tn);
            }
        }
    }
    FILE *fp = fopen(snap, "w");
    if (!fp) return 1;
    for (int i = 0; i < cnt; i++) fprintf(fp, "%d=%s\n", ids[i], names[i]);
    fclose(fp);

    fp = fopen(snap, "r");
    if (!fp) return 1;
    while (fgets(buf, sizeof buf, fp)) {
        strip(buf);
        printf("%s\n", buf);
    }
    fclose(fp);

    fp = fopen(log, "r");
    if (!fp) return 1;
    int loglines = 0;
    while (fgets(buf, sizeof buf, fp)) loglines++;
    fclose(fp);
    printf("log=%d\n", loglines);
    return 0;
}`,
    cpp: raw`#include <bits/stdc++.h>
using namespace std;

int main() {
    string snap, log;
    {
        string head;
        getline(cin, head);
        if (!head.empty() && head.back() == '\r') head.pop_back();
        istringstream iss(head);
        iss >> snap >> log;
    }
    int q = 0;
    {
        string s;
        getline(cin, s);
        if (!s.empty() && s.back() == '\r') s.pop_back();
        q = stoi(s);
    }
    map<int, string> data;
    ofstream lf(log, ios::app);
    for (int i = 0; i < q; i++) {
        string op;
        getline(cin, op);
        if (!op.empty() && op.back() == '\r') op.pop_back();
        lf << op << '\n';
        istringstream iss(op);
        string kind;
        if (!(iss >> kind)) continue;
        if (kind == "SET") {
            int id;
            string name;
            if (iss >> id >> name) data[id] = name;
        } else if (kind == "DEL") {
            int id;
            if (iss >> id) data.erase(id);
        } else if (kind == "GET") {
            int id;
            if (iss >> id) {
                auto it = data.find(id);
                cout << (it == data.end() ? "NONE" : it->second) << '\n';
            }
        }
    }
    lf.close();
    {
        ofstream out(snap);
        for (auto &kv : data) out << kv.first << '=' << kv.second << '\n';
    }
    {
        ifstream in(snap);
        string s;
        while (getline(in, s)) {
            if (!s.empty() && s.back() == '\r') s.pop_back();
            cout << s << '\n';
        }
    }
    int loglines = 0;
    {
        ifstream in(log);
        string s;
        while (getline(in, s)) loglines++;
    }
    cout << "log=" << loglines << '\n';
    return 0;
}`,
  },
];
