/**
 * 学生名单（roster）的 CSV 导入导出。
 *
 * 一份 CSV 同时承载「创建账号」和「分班」两件事：
 *
 *   用户名,姓名,初始密码,班级
 *   zhangsan,张三,,软件1班
 *   lisi,李四,,软件1班
 *   wangwu,王五,,软件2班
 *
 * 老师用 Excel / WPS 就能编辑，比 JSON 友好得多。
 *
 * 导入的语义：
 *   · 「班级」列同名自动归并 —— 不用先手动建班，导入即分班
 *   · 用户名已存在则跳过（不覆盖密码，避免把改过的密码打回默认）
 *   · 初始密码至少 8 位，留空或过短则跳过该行；「姓名」是昵称
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR } from './config.js';

const CLASSES_FILE = path.join(DATA_DIR, 'classes.json');

/* ---------------- CSV 解析 ---------------- */

/**
 * 把 CSV 文本解析成二维数组。
 *
 * 支持：逗号/制表符分隔、双引号包裹（内含逗号换行）、首行 BOM。
 * 不引入完整 CSV 库 —— 名单就是四列简单数据，够用即可，
 * 但「引号里的逗号」这种 Excel 会真实产出的情况必须处理。
 */
export function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];

    if (inQuotes) {
      if (ch === '"') {
        /* 双引号转义："" 表示一个引号字符 */
        if (src[i + 1] === '"') { cell += '"'; i += 1; }
        else inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === '\t') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      /* 空行跳过 */
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some(c => c !== '')) rows.push(row);

  return rows;
}

/**
 * 转义一个 CSV 单元格：
 *   · 以 = + @ 或制表符/回车开头、或形如 -数字 的内容会被 Excel 当公式执行，
 *     前面补一个单引号（与成绩导出的转义口径一致）；
 *   · 含逗号、引号或换行时用双引号包起来。
 */
function esc(cell) {
  let s = String(cell ?? '');
  if (/^[=+@\t\r]/.test(s) || /^-\d/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/**
 * 二维数组 → CSV 文本。带 UTF-8 BOM，否则 Excel / WPS 打开中文是乱码；
 * 再次导入时 parseCsv 会自动跳过 BOM，往返一致。
 */
export function toCsv(rows) {
  return '\uFEFF' + rows.map(r => r.map(esc).join(',')).join('\r\n');
}

/** 还原导出时加在公式前缀前的单引号（导入回写/再编辑时与原始值一致）。 */
function unescapeCell(value) {
  const s = String(value ?? '').trim();
  return /^'[=+@\t\r]|^'-\d/.test(s) ? s.slice(1) : s;
}

/* ---------------- 名单导出（服务端读班级文件） ---------------- */

async function readClasses() {
  try {
    const parsed = JSON.parse(await readFile(CLASSES_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * 生成班级名单 CSV。
 *
 * 每班一块：一个空行分隔，前面是班名，下面是该班成员。
 * 这样一张表就能看出「谁在哪个班」，不用按班导出多个文件。
 *
 * @param {object[]} users 全体用户
 * @param {object[]} [classes] 班级；缺省时从文件读
 */
export function rosterCsv(users = [], classes = null) {
  const byId = new Map(users.map(u => [u.id, u]));
  const list = classes || [];

  const rows = [
    ['用户名', '姓名', '初始密码', '班级'],
  ];

  /* 不在任何班的人放最后一块「未分班」 */
  const unassigned = [];

  for (const cls of list) {
    rows.push(['', '', '', cls.name]);
    const members = (cls.members || [])
      .map(id => byId.get(id))
      .filter(Boolean);
    for (const m of members) {
      rows.push([m.username, m.nickname || m.username, '', cls.name]);
    }
    if (!members.length) rows.push(['', '（无成员）', '', '']);
  }

  for (const u of users) {
    const inAny = list.some(c => (c.members || []).includes(u.id));
    if (!inAny) unassigned.push(u);
  }

  if (unassigned.length) {
    rows.push(['', '', '', '未分班']);
    for (const u of unassigned) {
      rows.push([u.username, u.nickname || u.username, '', '未分班']);
    }
  }

  return toCsv(rows);
}

/** 导入模板：表头 + 三行示例。 */
export function rosterTemplate() {
  return toCsv([
    ['用户名', '姓名', '初始密码', '班级'],
    ['zhangsan', '张三', '', '软件1班'],
    ['lisi', '李四', '', '软件1班'],
    ['wangwu', '王五', '', '软件2班'],
  ]);
}

/**
 * 解析一份名单 CSV，产出「要创建的账号」和「班级分组」。
 *
 * @returns {{ accounts: Array, classes: Map<string, string[]>, errors: string[] }}
 *          classes 是「班名 → 用户名数组」
 */
export function parseRoster(text) {
  const rows = parseCsv(text);
  if (!rows.length) {
    return { accounts: [], classes: new Map(), errors: ['文件是空的'] };
  }

  const [header] = rows;
  const col = name => header.findIndex(h => h === name);

  const iUser = col('用户名');
  const iName = col('姓名');
  const iPass = col('初始密码');
  const iClass = col('班级');

  if (iUser < 0) {
    return {
      accounts: [],
      classes: new Map(),
      errors: ['缺少「用户名」列。请用导出的模板填写'],
    };
  }

  const accounts = [];
  const classes = new Map();
  const errors = [];

  const seenUser = new Set();

  rows.slice(1).forEach((r, idx) => {
    const lineNo = idx + 2;   // 表头占第一行
    const username = unescapeCell(r[iUser] || '');

    if (!username) return;   // 空行

    /* 用户名合法性粗筛 */
    if (!/^[a-zA-Z0-9_.-]{1,32}$/.test(username)) {
      errors.push(`第 ${lineNo} 行：用户名「${username}」只能含字母数字和 . _ -`);
      return;
    }

    if (seenUser.has(username)) {
      errors.push(`第 ${lineNo} 行：用户名「${username}」重复，已跳过`);
      return;
    }
    const password = unescapeCell(r[iPass] || '');
    if (password.trim().length < 8) {
      errors.push('第 ' + lineNo + ' 行：初始密码至少需要 8 位，已跳过');
      return;
    }
    seenUser.add(username);

    accounts.push({
      username,
      nickname: unescapeCell(r[iName] || '') || username,
      password,
    });

    const cls = unescapeCell(iClass >= 0 ? (r[iClass] || '') : '');
    if (cls) {
      if (!classes.has(cls)) classes.set(cls, []);
      classes.get(cls).push(username);
    }
  });

  return { accounts, classes, errors };
}

/* ---------------- 文件写回辅助（导入时可能新建班级） ---------------- */

async function writeClasses(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = CLASSES_FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, CLASSES_FILE);
}

/** 确保一批班级存在，并把用户加进去（导入名单时用）。 */
export async function ensureClassesWithMembers(nameToUsers, userByName) {
  const list = await readClasses();
  const created = [];
  const added = new Set();

  for (const [name, usernames] of nameToUsers) {
    let cls = list.find(c => c.name === name);
    if (!cls) {
      cls = {
        id: 'cls' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        name,
        note: '',
        members: [],
        createdAt: Date.now(),
        createdBy: 'import',
      };
      list.push(cls);
      created.push(name);
    }

    for (const uname of usernames) {
      const u = userByName.get(uname);
      if (!u) continue;
      if (!(cls.members || []).includes(u.id)) {
        cls.members = cls.members || [];
        cls.members.push(u.id);
        added.add(uname);
      }
    }
  }

  if (created.length || added.size) await writeClasses(list);

  return { created, addedCount: added.size };
}
