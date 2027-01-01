/**
 * 面向对象建模静态分析（Python / C++ / C）。
 *
 * 目标：
 *   · 正确检测并识别封装、继承、多态等面向对象特性；
 *   · 依据题面「建模要求」逐项判定（类名 / 方法名 / 访问控制 / 抽象基类 / 派生类数量 / 动态分派）；
 *   · 避免误判（注释与字符串里的 class、enum class、模板参数 class、友元/前置声明、函数重载当作运行时多态）、
 *     错判（C++ struct 不等于「没用类」，Python 无强制访问控制不等于「没封装」，C 结构体 + 函数模拟
 *     不等于「没做面向对象」）与漏判（未写 virtual 但重写了基类虚函数、Python @abstractmethod /
 *     raise NotImplementedError / super()、typedef 匿名结构体、类外定义成员函数）；
 *   · 纯静态规则、不执行代码，不改变判题得分，供学生自检与 AI 评审引用证据。
 */

const LANGUAGE_LABELS = { python: 'Python', cpp: 'C++', c: 'C' };

export function normalizeOopLanguage(language) {
  const lang = String(language || '').toLowerCase();
  if (lang === 'cpp' || lang === 'c++' || lang === 'cxx') return 'cpp';
  if (lang === 'c') return 'c';
  return 'python';
}

/* ==========================================================================
 * 1. 注释 / 字符串清洗（保持字符位置与换行不变，避免误判）
 * ========================================================================== */

function sanitize(code, lang) {
  const src = String(code || '');
  const out = src.split('');
  const n = src.length;
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k++) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
  };
  let i = 0;
  if (lang === 'python') {
    while (i < n) {
      const ch = src[i];
      if (ch === '#') {
        let j = i;
        while (j < n && src[j] !== '\n') j++;
        blank(i, j);
        i = j;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const triple = src.startsWith(ch.repeat(3), i);
        let j = i + (triple ? 3 : 1);
        while (j < n) {
          if (src[j] === '\\') { j += 2; continue; }
          if (triple) {
            if (src.startsWith(ch.repeat(3), j)) { j += 3; break; }
            j++;
          } else {
            if (src[j] === ch) { j++; break; }
            if (src[j] === '\n') break;
            j++;
          }
        }
        blank(i, Math.min(j, n));
        i = j;
        continue;
      }
      i++;
    }
    return out.join('');
  }

  // C / C++
  while (i < n) {
    const ch = src[i];
    if (ch === '/' && src[i + 1] === '/') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      let j = i + 2;
      while (j < n && !(src[j] === '*' && src[j + 1] === '/')) j++;
      j = Math.min(n, j + 2);
      blank(i, j);
      i = j;
      continue;
    }
    // C++14 数字分隔符 1'000'000：单引号不是字符字面量
    if (ch === "'" && /[0-9A-Fa-f]/.test(src[i - 1] || '') && /[0-9A-Fa-f]/.test(src[i + 1] || '')) {
      i++;
      continue;
    }
    if (ch === '"') {
      // C++ 原始字符串 R"(...)" / R"delim(...)delim" 及带编码前缀的变体
      let back = i - 1;
      while (back >= 0 && /[A-Za-z0-9_]/.test(src[back])) back--;
      const prefix = src.slice(back + 1, i);
      if (['R', 'LR', 'uR', 'UR', 'u8R'].includes(prefix)) {
        let d = i + 1;
        let delim = '';
        while (d < n && d - (i + 1) <= 16 && src[d] !== '(' && !/\s/.test(src[d]) && src[d] !== '\\' && src[d] !== ')') {
          delim += src[d];
          d++;
        }
        if (src[d] === '(') {
          const closer = ')' + delim + '"';
          const end = src.indexOf(closer, d + 1);
          if (end >= 0) {
            blank(i, end + closer.length);
            i = end + closer.length;
            continue;
          }
        }
      }
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '"') { j++; break; }
        if (src[j] === '\n') break;
        j++;
      }
      blank(i, Math.min(j, n));
      i = j;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === "'") { j++; break; }
        if (src[j] === '\n') break;
        j++;
      }
      blank(i, Math.min(j, n));
      i = j;
      continue;
    }
    i++;
  }
  return out.join('');
}

/* ==========================================================================
 * 2. Python：缩进结构 + 类/方法/字段/装饰器
 * ========================================================================== */

const PY_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue',
  'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in',
  'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
  'match', 'case',
]);

function indentWidth(line) {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') width++;
    else if (ch === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}

function hasTopLevelColon(text) {
  let paren = 0, bracket = 0;
  for (const ch of text) {
    if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    else if (ch === ':' && paren <= 0 && bracket <= 0) return true;
  }
  return false;
}

function parsePyBases(headerText) {
  // headerText: 类名之后直到冒号的文本，如 " (ABC, Mixin)" 或 "[T](Base)"
  let text = headerText;
  const bracket = text.indexOf('[');
  if (bracket >= 0) {
    let depth = 0, end = -1;
    for (let i = bracket; i < text.length; i++) {
      if (text[i] === '[') depth++;
      else if (text[i] === ']') { depth--; if (depth === 0) { end = i; break; } }
    }
    if (end > bracket) text = text.slice(0, bracket) + text.slice(end + 1);
  }
  let inner = '';
  const open = text.indexOf('(');
  if (open >= 0) {
    let depth = 0, close = -1;
    for (let i = open; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') { depth--; if (depth === 0) { close = i; break; } }
    }
    if (close > open) inner = text.slice(open + 1, close);
  }
  const bases = [];
  const parts = [];
  let depth = 0, current = '';
  for (const ch of inner) {
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; }
    else current += ch;
  }
  if (current.trim()) parts.push(current);
  let metaclass = '';
  for (let part of parts) {
    part = part.trim();
    if (!part) continue;
    if (/^metaclass\s*=/.test(part)) { metaclass = part.split('=')[1] || ''; continue; }
    if (part.startsWith('*') || part.startsWith('**')) continue;
    part = part.replace(/<[\s\S]*$/, '').trim();
    if (!part) continue;
    const clean = part.replace(/\s+/g, '');
    const name = clean.split('.').pop();
    if (!name || name === 'object') continue;
    bases.push({ raw: clean, name, access: 'public', virtual: false });
  }
  return { bases, metaclass };
}

function pyMethodBody(lines, defLine, defIndent) {
  const body = [];
  let end = defLine;
  for (let k = defLine; k < lines.length; k++) {
    if (k === defLine) { body.push(lines[k]); continue; }
    if (!lines[k].trim()) { body.push(lines[k]); continue; }
    const ind = indentWidth(lines[k]);
    if (ind <= defIndent) break;
    body.push(lines[k]);
    end = k;
  }
  return { text: body.join('\n'), endLine: end };
}

function visibilityOfPyName(name) {
  if (/^__[A-Za-z0-9_]+__$/.test(name)) return 'public'; // dunder 视为公开协议
  if (name.startsWith('__')) return 'private';          // 名称改写（name mangling）
  if (name.startsWith('_')) return 'protected';         // 约定受保护
  return 'public';
}

function mergeEvidence(list, item, max = 6) {
  if (!item || !item.text) return;
  if (list.length >= max) return;
  if (list.some(existing => existing.text === item.text && existing.line === item.line)) return;
  list.push(item);
}

function analyzePython(code) {
  const src = sanitize(code, 'python');
  const lines = src.split('\n');
  const classes = [];
  const notes = [];

  for (let i = 0; i < lines.length; i++) {
    const head = /^([ \t]*)class[ \t]+([A-Za-z_]\w*)/.exec(lines[i]);
    if (!head) continue;
    const indent = indentWidth(head[1]);
    const name = head[2];
    let headerText = lines[i].slice(head[0].length);
    let headerEnd = i;
    let guard = 0;
    while (!hasTopLevelColon(headerText) && headerEnd + 1 < lines.length && guard < 6) {
      headerEnd++;
      guard++;
      headerText += '\n' + lines[headerEnd];
    }
    if (!hasTopLevelColon(headerText)) continue;
    headerText = headerText.slice(0, headerText.indexOf(':'));
    const { bases, metaclass } = parsePyBases(headerText);

    // 类体范围：缩进严格大于 class 的后续行
    let bodyEnd = i;
    for (let k = i + 1; k < lines.length; k++) {
      if (!lines[k].trim()) continue;
      if (indentWidth(lines[k]) <= indent) break;
      bodyEnd = k;
    }
    let baseIndent = null;
    for (let k = i + 1; k <= bodyEnd; k++) {
      if (!lines[k].trim()) continue;
      const ind = indentWidth(lines[k]);
      if (ind > indent) { baseIndent = ind; break; }
    }

    const cls = {
      name, aliases: [], kind: 'class', line: i + 1, endLine: bodyEnd + 1, bases,
      methods: [], fields: [],
      hasSlots: false, hasProperty: false, hasAbstractDecorator: false,
      abstractKind: 'none', isAbstract: false, hasSuper: false,
      duckTyping: false, encapsulated: 'none', isFinal: false,
      rawLine: head[0].trim(),
    };
    if (/\bmetaclass\s*=\s*(?:abc\.)?ABCMeta/.test(headerText)) cls.metaclass = 'ABCMeta';

    if (baseIndent != null) {
      // 第一遍：类级属性
      for (let k = i + 1; k <= bodyEnd; k++) {
        const line = lines[k];
        if (!line.trim()) continue;
        if (indentWidth(line) !== baseIndent) continue;
        const trimmed = line.trim();
        if (/^(?:@|def\b|async\s+def\b|class\b|if\b|elif\b|else\b|for\b|while\b|try\b|except\b|finally\b|with\b|return\b|raise\b|pass\b|import\b|from\b|assert\b|global\b|nonlocal\b|del\b)/.test(trimmed)) continue;
        if (/^__slots__\s*=/.test(trimmed)) { cls.hasSlots = true; continue; }
        const m = /^([A-Za-z_]\w*)\s*(?::[^=\n]+)?(?:=(?!=)|$)/.exec(trimmed);
        if (m && !PY_KEYWORDS.has(m[1])) {
          const fname = m[1];
          if (!cls.fields.some(f => f.name === fname)) {
            cls.fields.push({ name: fname, line: k + 1, visibility: visibilityOfPyName(fname), source: 'class' });
          }
        }
      }

      // 第二遍：方法
      for (let k = i + 1; k <= bodyEnd; k++) {
        const line = lines[k];
        if (!line.trim() || indentWidth(line) !== baseIndent) continue;
        const m = /^(?:async[ \t]+)?def[ \t]+([A-Za-z_]\w*)[ \t]*\(/.exec(line.trim());
        if (!m) continue;
        const methodName = m[1];
        const { text: bodyText, endLine } = pyMethodBody(lines, k, baseIndent);
        // 收集紧邻的装饰器
        const decorators = [];
        for (let d = k - 1; d > i; d--) {
          if (!lines[d].trim()) continue;
          if (indentWidth(lines[d]) !== baseIndent) break;
          const t = lines[d].trim();
          if (t.startsWith('@')) decorators.push(t);
          else break;
        }
        const decoratorText = decorators.join(' ');
        const isStatic = /@staticmethod\b/.test(decoratorText);
        const isClassMethod = /@classmethod\b/.test(decoratorText);
        const isProperty = /@property\b|\.setter\b/.test(decoratorText);
        const isAbstractMethod = /(?:^|[^A-Za-z_])(?:abc\.)?abstractmethod\b/.test(decoratorText);
        const bodyLines = bodyText.split('\n').slice(1);
        const meaningful = bodyLines.map(l => l.trim()).filter(Boolean);
        const raisesNotImplemented = meaningful.length >= 1 && meaningful.length <= 2
          && meaningful.some(l => /^raise\s+NotImplementedError\b/.test(l));
        const hasSuper = /\bsuper\s*\(\s*\)/.test(bodyText) || /\bsuper\s*\([^)]*\)/.test(bodyText);
        if (hasSuper) cls.hasSuper = true;
        const isDunder = /^__[A-Za-z0-9_]+__$/.test(methodName);
        const method = {
          name: methodName, line: k + 1, visibility: visibilityOfPyName(methodName),
          isStatic, isClassMethod, isProperty, isAbstractDecorator: isAbstractMethod,
          raisesNotImplemented, isContract: raisesNotImplemented && !isAbstractMethod,
          isConstructor: methodName === '__init__' || methodName === '__new__',
          isDestructor: methodName === '__del__',
          isDunder, isOverride: false, isOverrideCandidate: false,
          paramCount: null,
        };
        cls.methods.push(method);

        // self.<name> 状态字段（赋值、增量赋值、类型注解）
        if (!isStatic && baseIndent != null) {
          const assignRe = /\bself\.([A-Za-z_]\w*)\s*(?::[^=\n]+?)?(\+=|-=|\*=|\/=|\/\/=|%=|\|=|&=|\^=|:=|\+=|=)(?!=)/g;
          let am;
          while ((am = assignRe.exec(bodyText))) {
            const fname = am[1];
            if (!cls.fields.some(f => f.name === fname)) {
              cls.fields.push({ name: fname, line: k + 1, visibility: visibilityOfPyName(fname), source: 'instance' });
            }
          }
          // 注解但未赋值：self.x: int
          const annotRe = /\bself\.([A-Za-z_]\w*)\s*:\s*[A-Za-z_][\w\[\], .|]*$/gm;
          let an;
          while ((an = annotRe.exec(bodyText))) {
            const fname = an[1];
            if (!cls.fields.some(f => f.name === fname)) {
              cls.fields.push({ name: fname, line: k + 1, visibility: visibilityOfPyName(fname), source: 'instance' });
            }
          }
        }
        k = Math.max(k, endLine);
      }
    }

    cls.hasProperty = cls.methods.some(m => m.isProperty);
    cls.hasAbstractDecorator = cls.methods.some(m => m.isAbstractDecorator);
    const hasContract = cls.methods.some(m => m.isContract);
    const isAbcBase = bases.some(b => ['ABC', 'Protocol'].includes(b.name)) || cls.metaclass === 'ABCMeta';
    if (cls.hasAbstractDecorator && (isAbcBase || true)) {
      // @abstractmethod 只有配合 ABC/ABCMeta 才真正使类不可实例化，但意图明确；
      // 没有 ABC 基类时按「仅装饰器」记录，判定抽象基类要求时降级为 partial。
      cls.abstractKind = isAbcBase ? 'abc' : 'decorator-only';
      cls.isAbstract = isAbcBase;
    } else if (hasContract) {
      cls.abstractKind = 'contract';
      cls.isAbstract = true;
    }
    // 若继承自本地抽象类但未实现全部抽象方法，同样抽象：稍后统一计算
    classes.push(cls);
  }

  // 继承解析、重写、多态、抽象传播
  const byName = new Map();
  for (const cls of classes) {
    byName.set(cls.name, cls);
    for (const alias of cls.aliases) byName.set(alias, cls);
  }
  for (const cls of classes) {
    for (const base of cls.bases) {
      base.local = byName.get(base.name) || null;
    }
  }
  const ancestorMethods = (cls, seen = new Set()) => {
    const map = new Map();
    if (seen.has(cls.name)) return map;
    seen.add(cls.name);
    for (const base of cls.bases) {
      if (!base.local) continue;
      for (const m of ancestorMethods(base.local, seen).values()) map.set(m.name, m);
      for (const m of base.local.methods) {
        if (m.isConstructor || m.isDestructor || m.isDunder) continue;
        map.set(m.name, m);
      }
    }
    return map;
  };
  for (const cls of classes) {
    const inherited = ancestorMethods(cls);
    for (const method of cls.methods) {
      if (method.isConstructor || method.isDestructor || method.isDunder) continue;
      const baseMethod = inherited.get(method.name);
      if (baseMethod) {
        method.isOverride = true;
        method.isOverrideCandidate = true;
        method.overridesBase = baseMethod.name;
      }
      // 若基类方法在本地基类中不抽象，仍算重写；只有抽象方法实现才使类可实例化
    }
    // 抽象传播：本地抽象基类的抽象方法未被实现 → 子类仍抽象
    if (!cls.isAbstract) {
      for (const base of cls.bases) {
        if (!base.local) continue;
        const abstractNames = new Set();
        for (const m of base.local.methods) {
          if ((m.isAbstractDecorator || m.isContract) && !m.isDunder) abstractNames.add(m.name);
        }
        for (const m of base.local.methods) {
          if (m.isAbstract) abstractNames.add(m.name);
        }
        for (const name of abstractNames) {
          if (!cls.methods.some(m => m.name === name && !m.isConstructor)) {
            cls.isAbstract = true;
            cls.abstractKind = base.local.abstractKind === 'abc' ? 'abc' : 'contract';
            break;
          }
        }
      }
    }
  }
  // 鸭子类型：多个无继承关系的类实现同名非 dunder 方法
  const methodOwners = new Map();
  for (const cls of classes) {
    for (const m of cls.methods) {
      if (m.isConstructor || m.isDestructor || m.isDunder || m.isStatic) continue;
      if (!methodOwners.has(m.name)) methodOwners.set(m.name, new Set());
      methodOwners.get(m.name).add(cls.name);
    }
  }
  for (const cls of classes) {
    for (const m of cls.methods) {
      if (m.isOverride) continue;
      const owners = methodOwners.get(m.name);
      if (owners && owners.size >= 2) {
        // 仅当这些类没有继承关系时才算鸭子类型候选
        const unrelated = [...owners].some(other => other !== cls.name && !ancestorRelation(byName.get(other), cls));
        if (unrelated) { cls.duckTyping = true; m.duckTyping = true; }
      }
    }
  }

  const features = buildFeatures(classes, 'python', notes);
  rulesPython(classes, features);
  return { language: 'python', ok: true, classes, features, notes };
}

function ancestorRelation(candidate, cls) {
  if (!candidate || !cls) return false;
  // candidate 是否是 cls 的祖先或后代
  const visit = (node, target, seen = new Set()) => {
    if (!node || seen.has(node.name)) return false;
    seen.add(node.name);
    for (const b of node.bases) {
      if (!b.local) continue;
      if (b.local === target || visit(b.local, target, seen)) return true;
    }
    return false;
  };
  return visit(candidate, cls) || visit(cls, candidate);
}

function rulesPython(classes, features) {
  const conventionEv = [];
  const behavioralEv = [];
  for (const cls of classes) {
    const stateFields = cls.fields.filter(f => !/^__\w+__$/.test(f.name));
    const ops = cls.methods.filter(m => !m.isConstructor && !m.isDestructor && !m.isDunder);
    const privateish = stateFields.filter(f => f.visibility !== 'public');
    if (stateFields.length && ops.length) {
      if (privateish.length || cls.hasProperty || cls.hasSlots) {
        cls.encapsulated = 'convention';
        mergeEvidence(conventionEv, { text: `类 ${cls.name} 以命名约定/属性保护状态（${(privateish[0] || stateFields[0]).name}${cls.hasProperty ? '、@property' : ''}${cls.hasSlots ? '、__slots__' : ''}）`, line: cls.line });
      } else {
        cls.encapsulated = 'behavioral';
        mergeEvidence(behavioralEv, { text: `类 ${cls.name} 的数据成员与成员方法封装在一起（Python 无强制访问控制）`, line: cls.line });
      }
    }
  }
  if (conventionEv.length) {
    features.encapsulation.detected = true;
    features.encapsulation.level = 'convention';
    features.encapsulation.evidence = conventionEv;
  } else if (behavioralEv.length) {
    features.encapsulation.detected = true;
    features.encapsulation.level = 'behavioral';
    features.encapsulation.evidence = behavioralEv;
  }

  // 继承
  const edges = [];
  for (const cls of classes) {
    for (const base of cls.bases) {
      edges.push({ from: cls.name, to: base.name, local: !!base.local, access: base.access || 'public', line: cls.line });
    }
  }
  features.inheritance.detected = edges.length > 0;
  features.inheritance.edges = edges;
  features.inheritance.evidence = edges.slice(0, 5).map(e => ({
    text: `class ${e.from}(${e.to})${e.local ? '' : '（外部基类）'}`,
    line: e.line,
  }));

  // 多态：本地基类方法被重写 / super() 调用 / 鸭子类型候选
  const overrides = [];
  for (const cls of classes) {
    for (const m of cls.methods) {
      if (m.isOverride) overrides.push({ cls: cls.name, method: m.name, line: m.line });
    }
  }
  const duck = [...new Set(classes.filter(c => c.duckTyping).map(c => c.name))];
  const superUsers = classes.filter(c => c.hasSuper).map(c => ({ text: `类 ${c.name} 使用 super() 调用父类方法`, line: c.line }));
  features.polymorphism.kinds = [];
  if (overrides.length) features.polymorphism.kinds.push('override');
  if (classes.some(c => c.isAbstract)) features.polymorphism.kinds.push('abstract');
  if (duck.length) features.polymorphism.kinds.push('duck-typing');
  features.polymorphism.detected = overrides.length > 0;
  features.polymorphism.dynamic = overrides.length > 0;
  features.polymorphism.duckTyping = duck.length > 0 && overrides.length === 0;
  const polyEv = [];
  for (const o of overrides.slice(0, 4)) mergeEvidence(polyEv, { text: `类 ${o.cls} 重写方法 ${o.method}()`, line: o.line });
  for (const s of superUsers.slice(0, 2)) mergeEvidence(polyEv, s);
  if (!overrides.length && duck.length) {
    mergeEvidence(polyEv, { text: `多个类实现同名方法（鸭子类型候选）：${duck.slice(0, 4).join('、')}`, line: classes.find(c => c.name === duck[0])?.line || 1 });
  }
  features.polymorphism.evidence = polyEv;
}

/* ==========================================================================
 * 3. C / C++ 词法与结构扫描
 * ========================================================================== */

const CPP_KEYWORDS = new Set([
  'alignas', 'alignof', 'and', 'asm', 'auto', 'bool', 'break', 'case', 'catch', 'char', 'char8_t',
  'char16_t', 'char32_t', 'class', 'const', 'consteval', 'constexpr', 'constinit', 'const_cast',
  'continue', 'co_await', 'co_return', 'co_yield', 'decltype', 'default', 'delete', 'do', 'double',
  'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for', 'friend',
  'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new', 'noexcept', 'nullptr',
  'operator', 'private', 'protected', 'public', 'register', 'reinterpret_cast', 'requires', 'return',
  'short', 'signed', 'sizeof', 'static', 'static_assert', 'static_cast', 'struct', 'switch',
  'template', 'this', 'thread_local', 'throw', 'true', 'try', 'typedef', 'typeid', 'typename',
  'union', 'unsigned', 'using', 'virtual', 'void', 'volatile', 'wchar_t', 'while',
]);

function tokenizeCpp(src) {
  const tokens = [];
  let i = 0, line = 1;
  const n = src.length;
  let lineStart = true;
  while (i < n) {
    const ch = src[i];
    if (ch === '\n') { line++; i++; lineStart = true; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') { i++; continue; }
    if (ch === '#' && lineStart) {
      let j = i;
      while (j < n) {
        if (src[j] === '\n') {
          if (src[j - 1] === '\\') { line++; j++; continue; }
          break;
        }
        j++;
      }
      i = j;
      lineStart = false;
      continue;
    }
    lineStart = false;
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
      tokens.push({ v: src.slice(i, j), line, kind: 'id' });
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < n) {
        if (/[A-Za-z0-9_.]/.test(src[j])) { j++; continue; }
        if (src[j] === "'" && /[0-9A-Fa-f]/.test(src[j - 1] || '') && /[0-9A-Fa-f]/.test(src[j + 1] || '')) { j++; continue; }
        break;
      }
      tokens.push({ v: src.slice(i, j), line, kind: 'num' });
      i = j;
      continue;
    }
    if (ch === ':' && src[i + 1] === ':') { tokens.push({ v: '::', line, kind: 'p' }); i += 2; continue; }
    if (ch === '-' && src[i + 1] === '>') { tokens.push({ v: '->', line, kind: 'p' }); i += 2; continue; }
    if (ch === '.' && src[i + 1] === '.' && src[i + 2] === '.') { tokens.push({ v: '...', line, kind: 'p' }); i += 3; continue; }
    tokens.push({ v: ch, line, kind: 'p' });
    i++;
  }
  return tokens;
}

function matchPairs(tokens, open, close) {
  const map = new Map();
  const stack = [];
  for (let i = 0; i < tokens.length; i++) {
    const v = tokens[i].v;
    if (v === open) stack.push(i);
    else if (v === close) {
      const j = stack.pop();
      if (j !== undefined) map.set(j, i);
    }
  }
  return map;
}

function skipAngles(tokens, i) {
  // tokens[i] === '<'；返回匹配的 '>' 之后的位置，异常时返回 i+1
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    const v = tokens[j].v;
    if (v === '<') depth++;
    else if (v === '>') { depth--; if (depth <= 0) return j + 1; }
    else if (v === ';' || v === '{' || v === '}') return j;
  }
  return i + 1;
}

function skipDoubleBracket(tokens, i) {
  // tokens[i] === '[' 且 tokens[i+1] === '['；返回 ']]' 之后位置
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    if (tokens[j].v === '[') depth++;
    else if (tokens[j].v === ']') { depth--; if (depth <= 0) return j + 1; }
    else if (tokens[j].v === ';' || tokens[j].v === '{') return j;
  }
  return i + 1;
}

function templateRanges(tokens) {
  const ignored = new Set();
  const templateDefToken = new Set(); // 模板类/结构体关键字索引
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].v !== 'template' || tokens[i + 1]?.v !== '<') continue;
    let depth = 0, j = i + 1;
    for (; j < tokens.length; j++) {
      const v = tokens[j].v;
      if (v === '<') depth++;
      else if (v === '>') { depth--; if (depth <= 0) break; }
      else if (v === ';' || v === '{') break;
    }
    for (let k = i + 1; k <= Math.min(j, tokens.length - 1); k++) ignored.add(k);
    let next = j + 1;
    while (tokens[next] && typeof tokens[next].v === 'string' && tokens[next].v === 'template') break;
    if (tokens[next] && ['class', 'struct'].includes(tokens[next].v)) templateDefToken.add(next);
  }
  return { ignored, templateDefToken };
}

function hasTypedefBefore(tokens, index) {
  for (let k = index - 1; k >= 0 && k > index - 40; k--) {
    const v = tokens[k].v;
    if (v === ';' || v === '{' || v === '}') return false;
    if (v === 'typedef') return true;
  }
  return false;
}

function parseBaseClause(tokens, start, limit) {
  const groups = [];
  let current = [];
  let angle = 0, paren = 0, bracket = 0;
  for (let i = start; i < limit; i++) {
    const t = tokens[i];
    const v = t.v;
    if (v === '<') angle++;
    else if (v === '>') angle = Math.max(0, angle - 1);
    else if (v === '(') paren++;
    else if (v === ')') paren = Math.max(0, paren - 1);
    else if (v === '[') bracket++;
    else if (v === ']') bracket = Math.max(0, bracket - 1);
    if (v === ',' && angle === 0 && paren === 0 && bracket === 0) {
      if (current.length) groups.push(current);
      current = [];
      continue;
    }
    current.push(t);
  }
  if (current.length) groups.push(current);

  const bases = [];
  for (const group of groups) {
    let isVirtual = false, access = null;
    const nameParts = [];
    let i = 0;
    while (i < group.length) {
      const t = group[i];
      if (t.v === 'virtual') { isVirtual = true; i++; continue; }
      if (['public', 'private', 'protected'].includes(t.v)) { access = t.v; i++; continue; }
      if (t.v === '<') {
        let depth = 0;
        for (; i < group.length; i++) {
          if (group[i].v === '<') depth++;
          else if (group[i].v === '>') { depth--; if (depth === 0) { i++; break; } }
        }
        continue;
      }
      if (t.v === '::' || t.kind === 'id') {
        if (t.kind === 'id') nameParts.push(t.v);
        i++;
        continue;
      }
      i++;
    }
    if (nameParts.length) {
      const name = nameParts[nameParts.length - 1];
      bases.push({ raw: nameParts.join('::'), name, access: access || 'default', virtual: isVirtual });
    }
  }
  return bases;
}

/** 扫描 class / struct / union 定义（前置声明、enum class、模板参数、友元均忽略）。 */
function scanTypeDefinitions(tokens, { allowUnion = false } = {}) {
  const braceMatch = matchPairs(tokens, '{', '}');
  const parenMatch = matchPairs(tokens, '(', ')');
  const { ignored, templateDefToken } = templateRanges(tokens);
  const defs = [];
  const keywords = allowUnion ? ['class', 'struct', 'union'] : ['class', 'struct'];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!keywords.includes(t.v) || ignored.has(i)) continue;
    if (tokens[i - 1]?.v === 'enum') continue; // enum class / enum struct
    if (tokens[i - 1]?.v === 'friend') continue; // 友元声明
    const isTemplate = templateDefToken.has(i);

    let j = i + 1;
    // 跳过属性 [[...]]、alignas(...)
    while (j < tokens.length) {
      if (tokens[j].v === '[' && tokens[j + 1]?.v === '[') { j = skipDoubleBracket(tokens, j); continue; }
      if (tokens[j].v === 'alignas' && tokens[j + 1]?.v === '(') {
        j = parenMatch.get(j + 1) !== undefined ? parenMatch.get(j + 1) + 1 : j + 1;
        continue;
      }
      break;
    }
    let name = null;
    let nameLine = t.line;
    let anonymous = false;
    if (tokens[j]?.v === '{') {
      anonymous = true;
    } else if (tokens[j]?.kind === 'id' && !CPP_KEYWORDS.has(tokens[j].v)) {
      const parts = [tokens[j].v];
      nameLine = tokens[j].line;
      j++;
      while (tokens[j]?.v === '::' && tokens[j + 1]?.kind === 'id') {
        parts.push(tokens[j + 1].v);
        nameLine = tokens[j + 1].line;
        j += 2;
      }
      name = parts[parts.length - 1];
      if (tokens[j]?.v === '<') j = skipAngles(tokens, j);
    } else {
      continue;
    }
    while (tokens[j]?.v === 'final') j++;
    if (tokens[j]?.v === '[' && tokens[j + 1]?.v === '[') j = skipDoubleBracket(tokens, j);

    let bases = [];
    if (tokens[j]?.v === ':') {
      let k = j + 1, angle = 0, paren = 0, bracket = 0;
      while (k < tokens.length) {
        const v = tokens[k].v;
        if (v === '<') angle++;
        else if (v === '>') angle = Math.max(0, angle - 1);
        else if (v === '(') paren++;
        else if (v === ')') paren = Math.max(0, paren - 1);
        else if (v === '[') bracket++;
        else if (v === ']') bracket = Math.max(0, bracket - 1);
        else if (angle === 0 && paren === 0 && bracket === 0) {
          if (v === '{') break;
          if (v === ';') break;
        }
        k++;
      }
      if (tokens[k]?.v !== '{') continue;
      bases = parseBaseClause(tokens, j + 1, k);
      j = k;
    }
    if (tokens[j]?.v !== '{') continue;
    const open = j;
    const close = braceMatch.get(open);
    if (close === undefined) continue;

    const aliases = [];
    let endToken = close;
    // typedef struct { ... } Name; / typedef struct Tag { ... } Alias;
    {
      let k = close + 1;
      const trailing = [];
      while (k < tokens.length && k <= close + 40 && tokens[k].v !== ';') {
        if (tokens[k].v === '{' || tokens[k].v === '}') break;
        trailing.push(tokens[k]);
        k++;
      }
      const isTypedef = hasTypedefBefore(tokens, i);
      if (tokens[k]?.v === ';') endToken = k;
      if (isTypedef) {
        for (const tk of trailing) {
          if (tk.kind === 'id' && !CPP_KEYWORDS.has(tk.v)) {
            if (!anonymous && tk.v === name) continue;
            if (!aliases.includes(tk.v)) aliases.push(tk.v);
          }
        }
        if (anonymous) {
          if (!aliases.length) continue; // 匿名且未被 typedef 命名：不作为可引用类型
          // 首个别名作为主名（多个 typedef 名时都保留在 aliases）
          name = aliases[0];
          nameLine = t.line;
        }
      } else if (anonymous) {
        continue; // `struct { ... } var;` 匿名变量声明，不是可引用的类型定义
      }
    }
    void endToken;
    const cls = {
      name: name || '(anonymous)',
      aliases: aliases.filter(a => a !== name),
      kind: t.v === 'union' ? 'union' : t.v,
      line: t.line, nameLine, endLine: tokens[close].line,
      bases, isTemplate, hasOperatorOverload: false, hasOverloads: false,
      hasTemplateMember: false, hasVirtual: false, hasPureVirtual: false, hasVirtualDestructor: false,
      isAbstract: false, abstractKind: 'none', isFinal: false, outOfLine: false,
      methods: [], fields: [], constructors: [], accessExplicit: false,
      encapsulated: 'none', hasFriend: false,
      rawLine: `${t.v} ${name || ''}`.trim(),
      _def: { open, close, nameStart: i },
    };
    defs.push(cls);
    if (tokens[j]?.v === '{' && tokens[close + 1]?.v === ';') {
      // 仅为便于 end line；无需跳过
    }
  }
  return { defs, braceMatch, parenMatch, ignored };
}

function fieldNameFromPart(part) {
  // part: 单个声明符 token 列表（已按顶层逗号切开，不含初始值）
  // 返回 { name, functionPointer }
  let paren = 0, bracket = 0, angle = 0;
  const top = [];
  for (let i = 0; i < part.length; i++) {
    const t = part[i];
    const v = t.v;
    if (v === '<') angle++;
    else if (v === '>') angle = Math.max(0, angle - 1);
    else if (v === '(') paren++;
    else if (v === ')') paren = Math.max(0, paren - 1);
    else if (v === '[') bracket++;
    else if (v === ']') bracket = Math.max(0, bracket - 1);
    if (paren === 0 && bracket === 0 && angle === 0) top.push(t);
  }
  // 函数指针成员：`ret (*name)(args)` / `ret (*name[3])(args)`
  for (let i = 0; i < part.length - 1; i++) {
    if (part[i].v === '(' && ['*', '&', '^'].includes(part[i + 1]?.v)) {
      for (let k = i + 2; k < part.length; k++) {
        if (part[k].v === ')' || part[k].v === '[') break;
        if (part[k].kind === 'id') return { name: part[k].v, functionPointer: true };
      }
    }
    if (part[i].v === '(' && part[i + 1]?.v === '::' && part[i + 2]?.v === '*') {
      for (let k = i + 3; k < part.length; k++) {
        if (part[k].v === ')' || part[k].v === '[') break;
        if (part[k].kind === 'id') return { name: part[k].v, functionPointer: true };
      }
    }
  }
  // 去掉 = 初始化器 / : 位域 之后的内容
  let end = part.length;
  for (let i = 0; i < part.length; i++) {
    if (part[i].v === '=' || part[i].v === ':') { end = i; break; }
  }
  let last = null;
  let count = 0;
  let lastAngle = 0;
  let angleDepth = 0, bracketDepth = 0, parenDepth = 0;
  for (let i = 0; i < end; i++) {
    const t = part[i];
    const v = t.v;
    if (v === '<') angleDepth++;
    else if (v === '>') angleDepth = Math.max(0, angleDepth - 1);
    else if (v === '(') parenDepth++;
    else if (v === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (v === '[') bracketDepth++;
    else if (v === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    if (angleDepth > 0 || bracketDepth > 0 || parenDepth > 0) continue;
    if (t.kind === 'id') { count++; last = t; }
  }
  if (!last) return { name: null, functionPointer: false };
  // `int` / `long` 等纯类型词不是字段名
  if (CPP_KEYWORDS.has(last.v) && !['public', 'private', 'protected'].includes(last.v)) return { name: null, functionPointer: false };
  if (count === 1 && !['struct', 'class', 'union', 'enum'].some(k => part.some(t => t.v === k))
    && !part.some(t => t.v === '*' || t.v === '&') && !CPP_KEYWORDS.has(part[0]?.v || '')) {
    // 只有一个标识符且不是「类型 + 名字」或「类型词 + 名字」：可能是宏字段，保守放弃
    return { name: null, functionPointer: false };
  }
  return { name: last.v, functionPointer: false };
}

function parseFieldTokens(part) {
  return fieldNameFromPart(part);
}

/** 解析 C/C++ 类体内的声明（字段、成员函数），返回更新后的类对象。 */
function parseClassMembers(tokens, cls, braceMatch, parenMatch, language) {
  const { open, close } = cls._def;
  const isC = language === 'c';
  let idx = open + 1;
  let access = cls.kind === 'class' ? 'private' : 'public';
  const methods = cls.methods;
  const fields = cls.fields;

  const addField = (name, line, extra = {}) => {
    if (!name) return;
    if (fields.some(f => f.name === name)) return;
    fields.push({ name, line, visibility: access, ...extra });
  };

  const parseFieldSegment = (startIdx, endIdx, line) => {
    // 顶层逗号切分声明符；丢弃初始值与位域
    const part = [];
    let angle = 0, paren = 0, bracket = 0;
    const parts = [];
    for (let i = startIdx; i < endIdx; i++) {
      const t = tokens[i];
      const v = t.v;
      if (v === '<') angle++;
      else if (v === '>') angle = Math.max(0, angle - 1);
      else if (v === '(') paren++;
      else if (v === ')') paren = Math.max(0, paren - 1);
      else if (v === '[') bracket++;
      else if (v === ']') bracket = Math.max(0, bracket - 1);
      if (v === ',' && angle === 0 && paren === 0 && bracket === 0) {
        parts.push(part.splice(0));
        continue;
      }
      part.push(t);
    }
    if (part.length) parts.push(part);
    parts.forEach((p, index) => {
      const info = parseFieldTokens(p);
      let name = info.name;
      if (!name && index > 0) {
        // 后续声明符往往只有一个名字（如 `int a, b;`）
        const ids = p.filter(t => t.kind === 'id' && !CPP_KEYWORDS.has(t.v));
        name = ids.length === 1 ? ids[0].v : null;
      }
      if (name) {
        const fp = info.functionPointer || p.some((t, i2) => t.v === '(' && ['*', '&', '^'].includes(p[i2 + 1]?.v));
        const typeName = p.find(t => t.kind === 'id' && !CPP_KEYWORDS.has(t.v) && t.v !== name)?.v || '';
        addField(name, p[0]?.line || line, { functionPointer: !!fp, typeName });
      }
    });
  };

  while (idx < close) {
    const t = tokens[idx];
    if (!t) break;
    if (t.v === ';') { idx++; continue; }
    if (['public', 'private', 'protected'].includes(t.v) && tokens[idx + 1]?.v === ':') {
      access = t.v;
      cls.accessExplicit = true;
      idx += 2;
      continue;
    }
    // 模板前缀
    let prefixTemplate = false;
    while (tokens[idx]?.v === 'template' && tokens[idx + 1]?.v === '<') {
      prefixTemplate = true;
      idx = skipAngles(tokens, idx + 1);
    }
    while (tokens[idx]?.v === '[' && tokens[idx + 1]?.v === '[') idx = skipDoubleBracket(tokens, idx);
    if (idx >= close) break;

    const first = tokens[idx];
    if (first.v === 'friend') {
      cls.hasFriend = true;
      let p = idx;
      let paren = 0;
      while (p < close) {
        if (tokens[p].v === '(') paren++;
        else if (tokens[p].v === ')') paren = Math.max(0, paren - 1);
        else if (paren === 0 && (tokens[p].v === ';' || tokens[p].v === '{')) break;
        p++;
      }
      if (tokens[p]?.v === '{') { const end = braceMatch.get(p); idx = end !== undefined ? end + 1 : p + 1; }
      else idx = p + 1;
      continue;
    }
    if (first.v === 'using' || first.v === 'typedef' || first.v === 'static_assert') {
      let p = idx;
      while (p < close && tokens[p].v !== ';') p++;
      idx = p + 1;
      continue;
    }
    // 嵌套类型定义 / 嵌套枚举 / enum class：整段跳过（外层扫描已单独记录嵌套类）
    if (['class', 'struct', 'union', 'enum'].includes(first.v) && !(language === 'c')) {
      // 区分 `struct Foo x;`（成员声明）与 `struct Foo { ... };`（嵌套定义）
      let p = idx + 1, angle = 0, paren = 0;
      let seeBrace = false, seeSemi = false;
      while (p < close) {
        const v = tokens[p].v;
        if (v === '<') angle++;
        else if (v === '>') angle = Math.max(0, angle - 1);
        else if (v === '(') paren++;
        else if (v === ')') paren = Math.max(0, paren - 1);
        else if (angle === 0 && paren === 0) {
          if (v === '{') { seeBrace = true; break; }
          if (v === ';') { seeSemi = true; break; }
        }
        p++;
      }
      if (seeBrace && first.v !== 'enum' && tokens[idx - 1]?.v !== 'template') {
        // 嵌套类型：跳过整个定义及其后的分号/变量
        let end = braceMatch.get(p);
        let q = end !== undefined ? end + 1 : p + 1;
        while (q < close && tokens[q].v !== ';') q++;
        idx = q + 1;
        continue;
      }
      if (seeBrace && first.v === 'enum') {
        let end = braceMatch.get(p);
        let q = end !== undefined ? end + 1 : p + 1;
        while (q < close && tokens[q].v !== ';') q++;
        idx = q + 1;
        continue;
      }
    }

    // 扫描当前成员直到 ';' 或顶层 '{'
    let p = idx;
    let paren = 0, bracket = 0, angle = 0;
    let firstParen = -1, firstEq = -1, firstBrace = -1, terminator = -1;
    for (; p < close; p++) {
      const v = tokens[p].v;
      if (v === '(') {
        if (paren === 0 && bracket === 0 && angle === 0 && firstParen < 0 && firstEq < 0) firstParen = p;
        paren++;
        continue;
      }
      if (v === ')') { paren = Math.max(0, paren - 1); continue; }
      if (v === '[') { bracket++; continue; }
      if (v === ']') { bracket = Math.max(0, bracket - 1); continue; }
      if (paren > 0 || bracket > 0) continue;
      if (v === '<') { angle++; continue; }
      if (v === '>') { angle = Math.max(0, angle - 1); continue; }
      if (angle > 0) continue;
      if (v === '=' && firstParen < 0 && firstEq < 0) { firstEq = p; continue; }
      if (v === ';') { terminator = p; break; }
      if (v === '{') { firstBrace = p; break; }
    }

    // 情况 1：遇到 '{' 且没有顶层 '('（或 '(' 出现在 '=' 之后）：数据成员花括号初始化 / 嵌套定义
    if (firstBrace >= 0 && (firstParen < 0 || (firstEq >= 0 && firstEq < firstParen))) {
      // 数据成员：
      const endBrace = braceMatch.get(firstBrace);
      let q = endBrace !== undefined ? endBrace + 1 : firstBrace + 1;
      // 跳过同一声明中后续声明符直到 ';'
      let angle2 = 0;
      while (q < close && tokens[q].v !== ';') {
        if (tokens[q].v === '{') { const e = braceMatch.get(q); q = e !== undefined ? e + 1 : q + 1; continue; }
        q++;
      }
      parseFieldSegment(idx, Math.min(firstBrace, close), tokens[idx]?.line || t.line);
      // 花括号初始化通常直接对应前面的声明符；后续声明符（如 a{1}, b{2}）可选
      if (q > firstBrace && tokens[q - 1]?.v !== '{') {
        const tailStart = endBrace !== undefined ? endBrace + 1 : q;
        if (tailStart < q) parseFieldSegment(tailStart, q, t.line);
      }
      idx = q < close ? q + 1 : close;
      continue;
    }

    // 情况 2：是函数/方法（含函数指针成员判断）
    const looksFunctionPointer = firstParen >= 0 && ['*', '&', '^'].includes(tokens[firstParen + 1]?.v);
    if (firstBrace >= 0 && firstParen >= 0 && !looksFunctionPointer && firstEq < 0) {
      // 定位 operator 名称
      let opIdx = -1;
      for (let k = idx; k < firstParen; k++) if (tokens[k].v === 'operator') { opIdx = k; break; }
      let name = null, nameLine = tokens[firstParen].line, paramOpen = firstParen, prefixEnd = firstParen - 1;
      let isOperator = false, isDestructor = false, isConstructor = false;
      if (opIdx >= 0) {
        isOperator = true;
        let k = opIdx + 1;
        let opName = 'operator';
        while (k < tokens.length && tokens[k].v !== '(') { opName += tokens[k].v; k++; }
        if (tokens[k]?.v === '(' && tokens[k + 1]?.v === ')') {
          opName += '()';
          if (tokens[k + 2]?.v === '(') paramOpen = k + 2;
          else paramOpen = k;
        } else if (tokens[k]?.v === '(' && tokens[k + 1]?.v === '[' && tokens[k + 2]?.v === ']') {
          opName += '[]';
          paramOpen = tokens[k + 3]?.v === '(' ? k + 3 : k;
        } else {
          paramOpen = k;
        }
        name = opName;
        nameLine = tokens[opIdx].line;
        prefixEnd = opIdx - 1;
      } else {
        const nameTok = tokens[firstParen - 1];
        if (!nameTok || nameTok.kind !== 'id') {
          // 不是可识别的成员函数：跳过大括号块
          const end = braceMatch.get(firstBrace);
          idx = end !== undefined ? end + 1 : firstBrace + 1;
          if (tokens[idx]?.v === ';') idx++;
          continue;
        }
        name = nameTok.v;
        nameLine = nameTok.line;
        if (tokens[firstParen - 2]?.v === '~') {
          isDestructor = true;
          name = '~' + name;
          prefixEnd = firstParen - 3;
        } else {
          prefixEnd = firstParen - 2;
        }
        const rawName = name.replace(/^~/, '');
        isConstructor = rawName === cls.name && !isDestructor;
      }
      const paramClose = parenMatch.get(paramOpen);
      if (paramClose === undefined) { idx = firstBrace + 1; continue; }
      const prefixFlags = new Set();
      for (let k = idx; k <= prefixEnd; k++) {
        const v = tokens[k]?.v;
        if (['virtual', 'static', 'inline', 'explicit', 'constexpr', 'consteval', 'friend'].includes(v)) prefixFlags.add(v);
      }
      let p2 = paramClose + 1;
      let inInit = false, bodyStart = -1, endIdx = -1;
      let isPure = false, isDefaulted = false, isDeleted = false, tailOverride = false, tailFinal = false;
      while (p2 < close) {
        const v = tokens[p2].v;
        if (v === 'override') { tailOverride = true; p2++; continue; }
        if (v === 'final') { tailFinal = true; p2++; continue; }
        if (v === 'noexcept' || v === 'throw') {
          p2++;
          if (tokens[p2]?.v === '(') p2 = (parenMatch.get(p2) !== undefined ? parenMatch.get(p2) + 1 : p2 + 1);
          continue;
        }
        if (v === 'requires') {
          p2++;
          while (p2 < close && tokens[p2].v !== '{' && tokens[p2].v !== ';') {
            if (tokens[p2].v === '(') p2 = (parenMatch.get(p2) !== undefined ? parenMatch.get(p2) + 1 : p2 + 1);
            else p2++;
          }
          continue;
        }
        if (v === '[' && tokens[p2 + 1]?.v === '[') { p2 = skipDoubleBracket(tokens, p2); continue; }
        if (v === ':' && !inInit) { inInit = true; p2++; continue; }
        if (v === '=') {
          const n1 = tokens[p2 + 1]?.v;
          if (n1 === '0') isPure = true;
          if (n1 === 'default') isDefaulted = true;
          if (n1 === 'delete') isDeleted = true;
          while (p2 < close && tokens[p2].v !== ';') p2++;
          endIdx = tokens[p2]?.v === ';' ? p2 + 1 : p2;
          break;
        }
        if (v === '{') {
          if (inInit) {
            const prev = tokens[p2 - 1];
            if (prev && prev.kind === 'id' && !['public', 'private', 'protected'].includes(prev.v)) {
              const e = braceMatch.get(p2);
              p2 = e !== undefined ? e + 1 : p2 + 1;
              continue;
            }
          }
          bodyStart = p2;
          const e = braceMatch.get(p2);
          p2 = e !== undefined ? e + 1 : p2 + 1;
          if (tokens[p2]?.v === ';') p2++;
          endIdx = p2;
          break;
        }
        if (v === ';') { endIdx = p2 + 1; break; }
        if (v === '(' ) { p2 = (parenMatch.get(p2) !== undefined ? parenMatch.get(p2) + 1 : p2 + 1); continue; }
        p2++;
      }
      if (endIdx < 0) endIdx = close;
      // 参数个数（粗略，用于重载/重写匹配）
      let paramCount = 0;
      {
        let depth = 0, commas = 0, any = false;
        for (let k = paramOpen + 1; k < paramClose; k++) {
          const v = tokens[k].v;
          if (v === '(' || v === '<' || v === '[') depth++;
          else if (v === ')' || v === '>' || v === ']') depth = Math.max(0, depth - 1);
          else if (v === ',' && depth === 0) commas++;
          else if (v !== 'void') any = true;
        }
        if (any) paramCount = commas + 1;
        else {
          // 仅 void 参数视为 0
          const onlyVoid = tokens.slice(paramOpen + 1, paramClose).every(t => t.v === 'void');
          paramCount = onlyVoid ? 0 : 0;
        }
      }
      const method = {
        name: String(name), line: nameLine, visibility: access,
        isVirtual: prefixFlags.has('virtual') || tailOverride,
        isPureVirtual: isPure,
        isOverrideSpecifier: tailOverride,
        isFinal: tailFinal,
        isStatic: prefixFlags.has('static'),
        isConstexpr: prefixFlags.has('constexpr') || prefixFlags.has('consteval'),
        isConstructor: !!isConstructor,
        isDestructor: !!isDestructor,
        isOperator: !!isOperator,
        isTemplate: prefixTemplate,
        isDefaulted, isDeleted,
        paramCount,
        hasBody: bodyStart >= 0,
        outOfLine: false,
        isOverride: false,
      };
      if (isOperator) cls.hasOperatorOverload = true;
      if (prefixTemplate) cls.hasTemplateMember = true;
      if (isConstructor) cls.constructors.push(method);
      methods.push(method);
      idx = Math.max(endIdx, idx + 1);
      continue;
    }

    // 情况 3：函数声明原型（以 ';' 结束）或数据成员
    if (terminator >= 0 || p >= close) {
      const end = terminator >= 0 ? terminator : close;
      const isFnPointer = looksFunctionPointer;
      // 函数原型：有顶层 '('、没有 '=' 初始化器，且不是函数指针
      if (firstParen >= 0 && firstParen < end && firstEq < 0 && !isFnPointer) {
        let opIdx = -1;
        for (let k = idx; k < firstParen; k++) if (tokens[k].v === 'operator') { opIdx = k; break; }
        let name = null, nameLine = tokens[firstParen].line, isOperator = false, isDestructor = false, isConstructor = false;
        let paramOpen = firstParen;
        if (opIdx >= 0) {
          isOperator = true;
          let k = opIdx + 1;
          let opName = 'operator';
          while (k < end && tokens[k].v !== '(') { opName += tokens[k].v; k++; }
          if (tokens[k]?.v === '(' && tokens[k + 1]?.v === ')') {
            opName += '()';
            paramOpen = tokens[k + 2]?.v === '(' ? k + 2 : k;
          } else if (tokens[k]?.v === '(' && tokens[k + 1]?.v === '[' && tokens[k + 2]?.v === ']') {
            opName += '[]';
            paramOpen = tokens[k + 3]?.v === '(' ? k + 3 : k;
          } else paramOpen = k;
          name = opName; nameLine = tokens[opIdx].line;
        } else {
          const nameTok = tokens[firstParen - 1];
          if (nameTok && nameTok.kind === 'id') {
            name = nameTok.v; nameLine = nameTok.line;
            if (tokens[firstParen - 2]?.v === '~') { isDestructor = true; name = '~' + name; }
            else isConstructor = name === cls.name;
          }
        }
        if (name) {
          // 是否是嵌套类型前置声明（如 `class Foo;` 在类里）——上面已跳过嵌套定义，但 friend 已跳过
          const prefixFlags = new Set();
          for (let k = idx; k < (opIdx >= 0 ? opIdx : firstParen - 1); k++) {
            const v = tokens[k]?.v;
            if (['virtual', 'static', 'inline', 'explicit', 'constexpr', 'consteval'].includes(v)) prefixFlags.add(v);
          }
          let isPure = false, tailOverride = false, tailFinal = false;
          for (let k = firstParen; k < end; k++) {
            if (tokens[k].v === 'override') tailOverride = true;
            if (tokens[k].v === 'final') tailFinal = true;
            if (tokens[k].v === '=' && tokens[k + 1]?.v === '0') isPure = true;
          }
          const paramClose = parenMatch.get(paramOpen);
          let paramCount = 0;
          if (paramClose !== undefined) {
            let depth = 0, commas = 0, any = false;
            for (let k = paramOpen + 1; k < paramClose; k++) {
              const v = tokens[k].v;
              if (v === '(' || v === '<' || v === '[') depth++;
              else if (v === ')' || v === '>' || v === ']') depth = Math.max(0, depth - 1);
              else if (v === ',' && depth === 0) commas++;
              else if (v !== 'void') any = true;
            }
            paramCount = any ? commas + 1 : 0;
          }
          const method = {
            name, line: nameLine, visibility: access,
            isVirtual: prefixFlags.has('virtual') || tailOverride,
            isPureVirtual: isPure, isOverrideSpecifier: tailOverride, isFinal: tailFinal,
            isStatic: prefixFlags.has('static'), isConstexpr: prefixFlags.has('constexpr'),
            isConstructor, isDestructor, isOperator, isTemplate: prefixTemplate,
            paramCount, hasBody: false, outOfLine: false, isOverride: false,
          };
          if (isOperator) cls.hasOperatorOverload = true;
          if (prefixTemplate) cls.hasTemplateMember = true;
          if (isConstructor) cls.constructors.push(method);
          methods.push(method);
        }
        idx = end + 1;
        continue;
      }
      // 数据成员
      parseFieldSegment(idx, end, t.line);
      idx = end + 1;
      continue;
    }

    // 兜底：跳过未知片段
    if (firstBrace >= 0) {
      const e = braceMatch.get(firstBrace);
      idx = e !== undefined ? e + 1 : firstBrace + 1;
    } else if (terminator >= 0) {
      idx = terminator + 1;
    } else {
      idx++;
    }
  }
  // 清理解析时的临时字段
  delete cls._def;
  return cls;
}

function findCFunctions(tokens, braceMatch, parenMatch, structNames) {
  const keywords = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'do', 'else', 'case', 'goto', 'catch', 'typeof', '_Alignof', 'alignof']);
  const functions = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== 'id' || keywords.has(t.v) || CPP_KEYWORDS.has(t.v)) continue;
    if (tokens[i + 1]?.v !== '(') continue;
    const prev = tokens[i - 1];
    if (!prev) continue;
    if (!(prev.kind === 'id' || prev.v === '*' || prev.v === '>' || prev.v === ']')) continue;
    if (['return', 'else', 'case', 'goto'].includes(prev.v)) continue;
    // 排除函数指针声明 `int (*fp)(...)`
    if (tokens[i + 2]?.v === '*' || tokens[i + 2]?.v === '&') continue;
    const close = parenMatch.get(i + 1);
    if (close === undefined) continue;
    let after = close + 1;
    while (tokens[after]?.v === 'const' || tokens[after]?.v === 'noexcept') after++;
    if (tokens[after]?.v !== '{') continue;
    // 提取参数里的类型/结构体名
    const params = tokens.slice(i + 2, close);
    const mentions = new Set();
    for (let k = 0; k < params.length; k++) {
      if (params[k].kind === 'id' && structNames.has(params[k].v)) mentions.add(params[k].v);
    }
    functions.push({ name: t.v, line: t.line, params: mentions, tokens: params });
  }
  return functions;
}

function scanOutOfLineMethods(tokens, classes, braceMatch, parenMatch) {
  const byName = new Map();
  for (const cls of classes) {
    byName.set(cls.name, cls);
    for (const a of cls.aliases) byName.set(a, cls);
  }
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind !== 'id' || tokens[i + 1]?.v !== '::') continue;
    const parts = [];
    let j = i;
    while (tokens[j]?.kind === 'id' && tokens[j + 1]?.v === '::') { parts.push(tokens[j].v); j += 2; }
    if (tokens[j]?.kind !== 'id') continue;
    const cls = byName.get(parts[parts.length - 1]);
    if (!cls) continue;
    // 跳过类定义体内的作用域用法（如类内调用 Base::foo）
    let nameTok = tokens[j];
    let name = nameTok.v;
    // operator 类外定义：Cls::operator+(...)
    if (name === 'operator') {
      let k = j + 1, symbol = 'operator';
      while (tokens[k] && tokens[k].v !== '(') { symbol += tokens[k].v; k++; }
      name = symbol;
      nameTok = tokens[j];
    }
    const afterName = name === 'operator' || name.startsWith('operator') ? (() => {
      let k = j;
      // 找到参数左括号
      while (tokens[k] && tokens[k].v !== '(') k++;
      return k;
    })() : j + 1;
    if (tokens[afterName]?.v !== '(') continue;
    const close = parenMatch.get(afterName);
    if (close === undefined) continue;
    // 必须后接限定符/初始化列表/函数体（排除 `Cls::method(...)` 的调用：调用后面不是 `{` 而是 `;`/`)`）
    let k = close + 1;
    let overrideSpec = false, virtualSpec = false, isPure = false;
    while (k < tokens.length) {
      const v = tokens[k].v;
      if (v === 'override') { overrideSpec = true; k++; continue; }
      if (v === 'final' || v === 'const' || v === 'volatile' || v === 'noexcept' || v === 'try') {
        k++;
        if (v === 'noexcept' && tokens[k]?.v === '(') k = (parenMatch.get(k) ?? k) + 1;
        continue;
      }
      if (v === '->') { k += 2; continue; }
      break;
    }
    if (tokens[k]?.v !== '{' && tokens[k]?.v !== ':' && tokens[k]?.v !== ';') continue;
    // `:` 构造初始化列表：找到函数体 `{`
    let bodyAt = -1;
    if (tokens[k]?.v === ':') {
      k++;
      while (k < tokens.length) {
        if (tokens[k].v === '(') { k = (parenMatch.get(k) ?? k) + 1; continue; }
        if (tokens[k].v === '{') {
          const prev = tokens[k - 1];
          if (prev && prev.kind === 'id') { k = (braceMatch.get(k) ?? k) + 1; continue; }
          bodyAt = k; break;
        }
        if (tokens[k].v === ';') break;
        k++;
      }
    } else if (tokens[k]?.v === '{') bodyAt = k;
    const isDefinition = bodyAt >= 0;
    if (!isDefinition && !overrideSpec) continue; // 普通调用语句
    // 函数体之前若出现 = 0（纯虚不在类外）忽略
    void virtualSpec; void isPure;
    const baseName = name.replace(/^~/, '');
    if (name.startsWith('operator')) cls.hasOperatorOverload = true;
    if (!cls.methods.some(m => m.name === name)) {
      cls.methods.push({
        name, line: nameTok.line, visibility: 'public',
        isVirtual: overrideSpec, isPureVirtual: false,
        isOverrideSpecifier: overrideSpec, isFinal: false,
        isStatic: false, isConstexpr: false,
        isConstructor: baseName === cls.name, isDestructor: name.startsWith('~'),
        isOperator: name.startsWith('operator'), isTemplate: false,
        paramCount: null, hasBody: isDefinition, outOfLine: true, isOverride: false,
      });
    } else if (overrideSpec) {
      const existing = cls.methods.find(m => m.name === name);
      existing.isOverrideSpecifier = true;
      existing.isVirtual = true;
    }
    // 跳过函数体，避免把函数体内部的 `X::` 误判为定义
    if (bodyAt >= 0) {
      const end = braceMatch.get(bodyAt);
      if (end !== undefined) i = Math.min(end, i + 1);
    }
  }
}

function analyzeCppLike(code, lang) {
  const isC = lang === 'c';
  const src = sanitize(code, 'cpp');
  const tokens = tokenizeCpp(src);
  const braceMatch = matchPairs(tokens, '{', '}');
  const parenMatch = matchPairs(tokens, '(', ')');
  const { defs } = scanTypeDefinitions(tokens, { allowUnion: isC });
  const classes = defs;
  const notes = [];

  // 解析成员（解析完成后会清理临时字段 _def）
  for (const cls of classes) {
    if (cls._def) parseClassMembers(tokens, cls, braceMatch, parenMatch, lang);
  }
  // 类外定义成员函数
  if (!isC) {
    scanOutOfLineMethods(tokens, classes, braceMatch, parenMatch);
    resolveCppRelations(classes);
    const features = buildFeatures(classes, 'cpp', notes);
    rulesCpp(classes, features);
    return { language: 'cpp', ok: true, classes: stripInternal(classes), features, notes };
  }

  // C：结构体字段 + 函数模拟
  const structNames = new Set();
  for (const cls of classes) {
    structNames.add(cls.name);
    for (const a of cls.aliases) structNames.add(a);
  }
  const functions = findCFunctions(tokens, braceMatch, parenMatch, structNames);
  for (const cls of classes) {
    const names = new Set([cls.name, ...cls.aliases]);
    cls.simulatedMethods = [];
    for (const fn of functions) {
      const matchName = [...fn.params].some(n => names.has(n));
      if (matchName) {
        cls.simulatedMethods.push({ name: fn.name, line: fn.line });
        for (const alias of names) fn.struct = fn.struct || (alias === cls.name ? cls.name : fn.struct);
      }
    }
    // 嵌套结构体成员（C 中模拟继承/复用）
    cls.nestedStructs = cls.fields.filter(f => f.typeName && structNames.has(f.typeName) && f.typeName !== cls.name)
      .map(f => ({ name: f.name, typeName: f.typeName, line: f.line }));
  }
  const freeFunctions = new Map();
  for (const fn of functions) {
    if (!freeFunctions.has(fn.name)) freeFunctions.set(fn.name, []);
    freeFunctions.get(fn.name).push(fn);
  }
  const features = buildFeatures(classes, 'c', notes);
  rulesC(classes, features, freeFunctions, notes);
  for (const cls of classes) { delete cls._def; }
  return { language: 'c', ok: true, classes: stripInternal(classes), features, notes, functions };
}

function stripInternal(classes) {
  return classes.map(cls => {
    const copy = { ...cls };
    delete copy._def;
    return copy;
  });
}

function resolveCppRelations(classes) {
  const byName = new Map();
  for (const cls of classes) {
    byName.set(cls.name, cls);
    for (const a of cls.aliases) byName.set(a, cls);
  }
  for (const cls of classes) {
    for (const base of cls.bases) {
      base.local = byName.get(base.name) || null;
    }
  }
  const memo = new Map();
  const ancestorMethods = (cls, seen = new Set()) => {
    if (memo.has(cls.name)) return memo.get(cls.name);
    const map = new Map();
    if (seen.has(cls.name)) return map;
    seen.add(cls.name);
    for (const base of cls.bases) {
      if (!base.local) continue;
      for (const [name, list] of ancestorMethods(base.local, seen).entries()) {
        if (!map.has(name)) map.set(name, list);
      }
      for (const m of base.local.methods) {
        if (m.isConstructor || m.isDestructor) continue;
        if (!map.has(m.name)) map.set(m.name, []);
      }
      // 收集实际方法（含 base 自身）
      for (const m of base.local.methods) {
        if (m.isConstructor || m.isDestructor) continue;
        const list = map.get(m.name) || [];
        if (!list.includes(m)) list.push(m);
        map.set(m.name, list);
      }
    }
    memo.set(cls.name, map);
    return map;
  };
  for (const cls of classes) {
    const inherited = ancestorMethods(cls);
    cls.overrides = [];
    for (const m of cls.methods) {
      if (m.isConstructor || m.isDestructor || m.isOperator) continue;
      const candidates = inherited.get(m.name) || [];
      const baseVirtual = candidates.some(b => b.isVirtual || b.isPureVirtual || b.isOverride);
      const arityOk = candidates.some(b => b.paramCount == null || m.paramCount == null || b.paramCount === m.paramCount);
      if (m.isOverrideSpecifier) {
        m.isOverride = true;
        m.isVirtual = true;
      } else if (baseVirtual && arityOk) {
        // C++ 中派生类重写虚函数可以不写 virtual / override 关键字：避免漏判
        m.isOverride = true;
        m.isVirtual = true;
      }
      if (m.isOverride) cls.overrides.push({ method: m.name, line: m.line });
    }
    // 抽象传播：纯虚函数未被重写
    const pureNames = new Set();
    for (const base of cls.bases) {
      if (!base.local) continue;
      for (const name of collectPureVirtualNames(base.local, new Set())) pureNames.add(name);
    }
    for (const m of cls.methods) {
      if (m.isPureVirtual && !m.isConstructor && !m.isDestructor) pureNames.add(m.name);
    }
    // 本类实现（有函数体或非纯虚）的同名方法满足纯虚
    for (const m of cls.methods) {
      if (!m.isPureVirtual && !m.isConstructor && !m.isDestructor) pureNames.delete(m.name);
    }
    cls.pureVirtualNames = [...pureNames];
    cls.isAbstract = pureNames.size > 0;
    if (cls.isAbstract) cls.abstractKind = 'pure-virtual';
    cls.hasVirtual = cls.methods.some(m => (m.isVirtual || m.isPureVirtual) && !m.isDestructor && !m.isConstructor)
      || cls.methods.some(m => m.isDestructor && (m.isVirtual || m.isOverride));
    cls.hasPureVirtual = cls.methods.some(m => m.isPureVirtual);
    cls.hasVirtualDestructor = cls.methods.some(m => m.isDestructor && (m.isVirtual || m.isOverride));
    if (cls.methods.some(m => m.isOverride)) cls.isAbstract = cls.isAbstract;
  }
  // 第二次计算 hasVirtual 以确保 propagated overrides 计入（已在上面设置）
  for (const cls of classes) {
    cls.hasVirtual = cls.hasVirtual || cls.methods.some(m => m.isVirtual && !m.isDestructor && !m.isConstructor);
  }
}

function collectPureVirtualNames(cls, seen) {
  const names = [];
  if (!cls || seen.has(cls.name)) return names;
  seen.add(cls.name);
  for (const m of cls.methods) if (m.isPureVirtual && !m.isConstructor && !m.isDestructor) names.push(m.name);
  for (const base of cls.bases) {
    if (base.local) names.push(...collectPureVirtualNames(base.local, seen));
  }
  return names;
}

function rulesCpp(classes, features) {
  const enc = [];
  for (const cls of classes) {
    const nonPublicFields = cls.fields.filter(f => f.visibility !== 'public');
    const publicMethods = cls.methods.filter(m => m.visibility === 'public' && !m.isConstructor && !m.isDestructor && !m.isOperator);
    const ops = cls.methods.filter(m => !m.isConstructor && !m.isDestructor);
    if (nonPublicFields.length && ops.length) {
      cls.encapsulated = 'strong';
      mergeEvidence(enc, { text: `${cls.kind} ${cls.name} 使用 ${nonPublicFields[0].visibility} 数据成员并对外提供成员函数`, line: nonPublicFields[0].line });
    } else if (cls.fields.length && ops.length) {
      cls.encapsulated = 'behavioral';
      mergeEvidence(enc, { text: `${cls.kind} ${cls.name} 以成员函数操作数据成员（数据成员为 public）`, line: cls.line });
    } else if (nonPublicFields.length) {
      cls.encapsulated = 'behavioral';
    }
  }
  const strong = classes.some(c => c.encapsulated === 'strong');
  const behavioral = classes.some(c => c.encapsulated === 'behavioral');
  if (strong || behavioral) {
    features.encapsulation.detected = true;
    features.encapsulation.level = strong ? 'strong' : 'behavioral';
    features.encapsulation.evidence = enc.slice(0, 6);
  }

  const edges = [];
  for (const cls of classes) {
    for (const base of cls.bases) {
      edges.push({ from: cls.name, to: base.name, local: !!base.local, access: base.access, virtual: base.virtual, line: cls.line });
    }
  }
  features.inheritance.detected = edges.length > 0;
  features.inheritance.edges = edges;
  features.inheritance.evidence = edges.slice(0, 5).map(e => ({
    text: `${e.from} 继承 ${e.to}${e.virtual ? '（虚继承）' : ''}${e.local ? '' : '（外部基类）'}`,
    line: e.line,
  }));

  const virtualClasses = classes.filter(c => c.methods.some(m => (m.isVirtual || m.isPureVirtual) && !m.isDestructor && !m.isConstructor));
  const overrides = [];
  for (const cls of classes) {
    for (const m of cls.methods) {
      if (m.isOverride && !m.isDestructor) overrides.push({ cls: cls.name, method: m.name, line: m.line, keyword: m.isOverrideSpecifier });
    }
  }
  const pureClasses = classes.filter(c => c.hasPureVirtual);
  const dynamic = virtualClasses.length > 0 || overrides.length > 0;
  const kinds = [];
  if (virtualClasses.length) kinds.push('virtual');
  if (pureClasses.length) kinds.push('pure-virtual');
  if (overrides.length) kinds.push('override');
  features.polymorphism.dynamic = dynamic;
  features.polymorphism.detected = dynamic;
  features.polymorphism.kinds = kinds;
  const polyEv = [];
  for (const c of pureClasses.slice(0, 2)) {
    const m = c.methods.find(x => x.isPureVirtual && !x.isDestructor);
    mergeEvidence(polyEv, { text: `${c.kind} ${c.name} 声明纯虚函数 ${m?.name}（抽象基类）`, line: m?.line || c.line });
  }
  for (const o of overrides.slice(0, 3)) {
    mergeEvidence(polyEv, { text: `类 ${o.cls} 重写虚函数 ${o.method}${o.keyword ? '（override）' : ''}`, line: o.line });
  }
  if (!pureClasses.length && !overrides.length) {
    for (const c of virtualClasses.slice(0, 2)) {
      const m = c.methods.find(x => (x.isVirtual || x.isPureVirtual) && !x.isDestructor && !x.isConstructor);
      mergeEvidence(polyEv, { text: `${c.kind} ${c.name} 声明虚函数 ${m?.name}`, line: m?.line || c.line });
    }
  }
  features.polymorphism.evidence = polyEv;

  // 静态多态（重载 / 运算符重载 / 模板）≠ 运行时多态，单独记录避免错判
  const staticKinds = [];
  if (classes.some(c => c.hasOperatorOverload)) staticKinds.push('运算符重载');
  if (classes.some(c => c.hasTemplateMember || c.isTemplate)) staticKinds.push('模板');
  let overload = false;
  for (const cls of classes) {
    const counts = new Map();
    for (const m of cls.methods) {
      if (m.isConstructor || m.isDestructor || m.isOperator || m.isOverride) continue;
      counts.set(m.name, (counts.get(m.name) || 0) + 1);
    }
    if ([...counts.values()].some(n => n >= 2)) overload = true;
  }
  if (overload) staticKinds.push('函数重载');
  features.polymorphism.static = staticKinds.length > 0;
  features.polymorphism.staticKinds = staticKinds;
}

function rulesC(classes, features, freeFunctions, notes) {
  const enc = [];
  let hasSimulatedPoly = false;
  for (const cls of classes) {
    const methods = cls.simulatedMethods || [];
    const fnPtr = cls.fields.filter(f => f.functionPointer);
    if (methods.length || fnPtr.length) {
      cls.encapsulated = 'simulated';
      const fnNames = methods.map(m => m.name + '()');
      for (const f of fnPtr.slice(0, 2)) fnNames.push(f.name + '()');
      mergeEvidence(enc, { text: `结构体 ${cls.name} 与函数 ${fnNames.slice(0, 3).join('、')} 配合维护状态（C 语言模拟）`, line: cls.line });
    }
    if (fnPtr.length) hasSimulatedPoly = true;
  }
  if (enc.length) {
    features.encapsulation.detected = true;
    features.encapsulation.level = 'simulated';
    features.encapsulation.evidence = enc.slice(0, 5);
  }
  // C 的继承/多态模拟
  const nested = [];
  for (const cls of classes) {
    for (const item of cls.nestedStructs || []) {
      nested.push({ from: cls.name, to: item.typeName, line: item.line });
    }
  }
  const fpFields = [];
  for (const cls of classes) {
    for (const f of cls.fields.filter(f => f.functionPointer)) fpFields.push({ cls: cls.name, field: f.name, line: f.line });
  }
  features.inheritance.detected = false;
  features.inheritance.simulated = nested.length > 0;
  features.inheritance.edges = nested.map(n => ({ from: n.from, to: n.to, local: true, simulated: true, line: n.line }));
  features.inheritance.evidence = nested.slice(0, 4).map(n => ({ text: `结构体 ${n.from} 内嵌 ${n.to}（C 语言组合模拟）`, line: n.line }));
  features.polymorphism.detected = fpFields.length > 0;
  features.polymorphism.dynamic = false;
  features.polymorphism.simulated = fpFields.length > 0;
  features.polymorphism.kinds = fpFields.length ? ['function-pointer'] : [];
  features.polymorphism.evidence = fpFields.slice(0, 4).map(f => ({ text: `结构体 ${f.cls} 的函数指针成员 ${f.field}（C 语言模拟多态/回调）`, line: f.line }));
  if (!features.polymorphism.detected) {
    // 标记字分派（struct 中 type 字段 + 函数 switch）：只作为模拟线索，不宣称多态
    const tagged = classes.filter(cls => (cls.simulatedMethods || []).length && cls.fields.some(f => /^(type|kind|tag|op|mode)$/i.test(f.name)));
    features.polymorphism.tagged = tagged.length > 0;
    if (tagged.length) {
      features.polymorphism.evidence = [{ text: `结构体 ${tagged[0].name} 以类型字段配合函数分支模拟不同行为（C 语言模拟）`, line: tagged[0].line }];
    }
  }
  if (classes.length && !features.inheritance.detected) {
    notes.push('C 语言没有类、继承与虚函数的语法；按题意可使用结构体与函数（含函数指针）模拟面向对象，不视为缺失。');
  }
  void freeFunctions;
  void hasSimulatedPoly;
}

/* ==========================================================================
 * 4. 特性汇总（特征结构）
 * ========================================================================== */

function buildFeatures(classes, lang, notes) {
  const features = {
    classDef: { detected: classes.length > 0, count: classes.length, evidence: [] },
    encapsulation: { detected: false, level: 'none', evidence: [] },
    inheritance: { detected: false, edges: [], evidence: [], simulated: false },
    polymorphism: { detected: false, dynamic: false, static: false, staticKinds: [], duckTyping: false, simulated: false, kinds: [], evidence: [] },
  };
  for (const cls of classes.slice(0, 5)) {
    mergeEvidence(features.classDef.evidence, {
      text: `${lang === 'c' ? 'struct' : cls.kind} ${cls.name}${cls.kind === 'struct' && lang === 'cpp' ? '（C++ 中 struct 也是类类型）' : ''}`,
      line: lang === 'c' ? cls.line : cls.line,
    });
  }
  if (lang === 'c' && classes.length) {
    features.classDef.label = '结构体定义（C 语言，类可由结构体 + 函数模拟）';
  }
  if (lang === 'python' && classes.length) {
    const onlyClass = classes.every(c => c.kind === 'class');
    void onlyClass;
  }
  return features;
}

/* ==========================================================================
 * 5. 对外入口：特性检测
 * ========================================================================== */

export function analyzeOop(code, language) {
  const lang = normalizeOopLanguage(language);
  const source = String(code || '');
  try {
    if (lang === 'python') return analyzePython(source);
    return analyzeCppLike(source, lang);
  } catch (error) {
    return {
      language: lang,
      ok: false,
      classes: [],
      features: buildFeatures([], lang, []),
      notes: ['分析过程出现异常：' + (error?.message || error)],
    };
  }
}

/* ==========================================================================
 * 6. 题面「建模要求」解析与判定
 * ========================================================================== */

export function extractModelingRequirement(description) {
  const text = String(description || '').replace(/[\u200b-\u200d]/g, '');
  const marked = /\*\*(?:建模要求|类设计)\*\*\s*[：:]\s*([\s\S]*?)(?=\n\s*\n\s*\*\*[\s\S]{1,12}?\*\*\s*[：:]|$)/.exec(text);
  if (marked && marked[1].trim()) return marked[1].trim();
  const plain = /(?:^|\n)\s*(?:建模要求|类设计)\s*[：:]\s*([\s\S]+?)(?=\n\s*\n|$)/.exec(text);
  return plain ? plain[1].trim() : '';
}

export function modelingApplies(question) {
  if (!question) return false;
  if (typeof question === 'string') return !!extractModelingRequirement(question);
  const topic = String(question.topic || question.chapter || '');
  if (['oop', 'classes'].includes(topic)) return true;
  return !!extractModelingRequirement(question.description || '');
}

const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

export function parseModelingRequirement(requirement) {
  const text = String(requirement || '');
  const names = [];
  const nameRe = /(?:实现|用|定义抽象基类|定义|封装|由|请定义|请用)\s*([A-Z][A-Za-z0-9_]*)/g;
  let m;
  while ((m = nameRe.exec(text))) {
    const name = m[1];
    if (!names.includes(name) && !['Python', 'Cpp'].includes(name)) names.push(name);
  }
  const methods = [];
  const methodRe = /([a-z_][A-Za-z0-9_]*)\s*(?:\(|（|方法)/g;
  while ((m = methodRe.exec(text))) {
    const name = m[1];
    if (['c', 'e', 'g', 'i', 'n', 'v', 'x'].includes(name)) continue;
    if (!methods.includes(name)) methods.push(name);
  }
  let subclassCount = 0;
  const sub = /([一两二三四五六七八九十\d]+)\s*(?:种|个)?\s*(?:子类|派生类)/.exec(text);
  if (sub) subclassCount = CN_NUM[sub[1]] || Number(sub[1]) || 0;
  const requires = {
    classDef: true,
    encapsulation: /封装|私有状态|私有成员|成员方法|实例方法|成员函数/.test(text),
    inheritance: /继承|基类|子类|派生类|父类/.test(text),
    poly: /多态|动态分派|统一[^，。；]*接口|虚函数|重写|\boverride\b|不同的[^，。；]*处理/.test(text),
    abstractBase: /抽象基类|抽象类/.test(text),
    methods: methods.length > 0 || /成员方法|实例方法|成员函数|方法/.test(text) && !/模拟/.test(text),
  };
  if (subclassCount > 0) requires.inheritance = true;
  if (requires.abstractBase && subclassCount > 0) requires.poly = true;

  return {
    text, names, methods, subclassCount,
    requires,
    languageFlexible: /C\s*(?:可|可以|语言)?[^。；]{0,12}(?:结构体|函数)[^。；]{0,10}模拟|结构体与函数模拟|结构体和函数模拟/.test(text),
  };
}

export function modelingRequirement(description) {
  return extractModelingRequirement(description);
}

function classNamesOf(cls) {
  return [cls.name, ...(cls.aliases || [])];
}

function matchesName(cls, name) {
  return classNamesOf(cls).includes(name);
}

function evidenceLine(item) {
  if (!item) return '';
  const line = item.line ? `（第 ${item.line} 行）` : '';
  return `${item.text}${line}`;
}

function evaluateRequirement(report, requirement, language, notes) {
  const lang = normalizeOopLanguage(language);
  const parsed = parseModelingRequirement(requirement);
  const classes = report.classes || [];
  const isC = lang === 'c';
  const label = LANGUAGE_LABELS[lang];
  const checks = [];

  const push = (key, labelText, status, detail, evidence) => {
    checks.push({ key, label: labelText, status, detail: detail || '', ...(evidence && evidence.length ? { evidence: evidence.slice(0, 4) } : {}) });
  };

  if (!classes.length) {
    push('class', isC ? '定义结构体' : '定义类', 'fail',
      isC ? '未检测到结构体定义（C 可用 typedef struct 定义状态）' : '未检测到类/结构体定义');
  } else if (parsed.names.length) {
    for (const name of parsed.names) {
      const found = classes.find(cls => matchesName(cls, name));
      if (found) {
        push('class:' + name, `定义 ${name} ${isC ? '结构体' : '类'}`, isC ? 'simulated' : 'pass',
          `${found.kind} ${found.name}（第 ${found.line} 行）${isC ? '，C 语言以结构体模拟类' : ''}`,
          [{ text: `${found.kind} ${found.name}`, line: found.line }]);
      } else {
        const similar = classes.find(cls => classNamesOf(cls).some(n => n.toLowerCase() === name.toLowerCase()));
        push('class:' + name, `定义 ${name} ${isC ? '结构体' : '类'}`, 'fail',
          similar ? `未找到名称完全一致的 ${name}，但存在 ${similar.name}（大小写不同）` : `未找到名为 ${name} 的${isC ? '结构体' : '类'}（检测到：${classes.map(c => c.name).join('、')}）`);
      }
    }
  } else {
    push('class', isC ? '定义结构体' : '定义类', isC ? 'simulated' : 'pass',
      `检测到 ${classes.map(c => c.name).join('、')}`);
  }

  // 指定方法：若题面点名了类，则只在该类中查找，避免「类名不符但别处有同名方法」的假通过
  const expectedClasses = parsed.names.length
    ? classes.filter(cls => parsed.names.some(name => matchesName(cls, name)))
    : classes;
  const missingExpectedClass = parsed.names.length > 0 && expectedClasses.length === 0;
  const methodScope = expectedClasses.length ? expectedClasses : classes;
  const allMethodNames = new Set();
  for (const cls of methodScope) {
    for (const m of cls.methods || []) if (!m.isConstructor && !m.isDestructor) allMethodNames.add(m.name);
    for (const m of cls.simulatedMethods || []) allMethodNames.add(m.name);
  }
  const freeFunctions = report.functions || [];
  const freeNames = new Set(freeFunctions.map(fn => fn.name));
  for (const methodName of parsed.methods) {
    let hit = false, evidence = null, via = '';
    if (missingExpectedClass) {
      push('method:' + methodName, `${isC ? '函数' : '成员方法'} ${methodName}`, 'fail',
        `未定义指定的类 ${parsed.names.join('、')}，无法确认成员方法 ${methodName}`);
      continue;
    }
    if (isC) {
      const fnPtrField = classes.map(cls => ({ cls, field: (cls.fields || []).find(f => f.functionPointer && f.name === methodName) }))
        .find(item => item.field);
      hit = allMethodNames.has(methodName) || freeNames.has(methodName) || !!fnPtrField;
      const fn = freeFunctions.find(f => f.name === methodName);
      if (fn) evidence = { text: `函数 ${methodName}()`, line: fn.line };
      else if (fnPtrField) evidence = { text: `${fnPtrField.cls.name}.${methodName}（函数指针成员）`, line: fnPtrField.field.line };
      via = '（C 语言由函数/函数指针模拟成员方法）';
    } else {
      for (const cls of methodScope) {
        const m = (cls.methods || []).find(x => x.name === methodName && !x.isConstructor && !x.isDestructor);
        if (m) { hit = true; evidence = { text: `${cls.name}::${methodName}()`, line: m.line }; break; }
      }
      if (!hit && lang === 'python') {
        // Python 构造方法/属性同名也可接受
        for (const cls of methodScope) {
          const m = (cls.methods || []).find(x => x.name === methodName);
          if (m) { hit = true; evidence = { text: `${cls.name}.${methodName}()`, line: m.line }; break; }
        }
      }
    }
    push('method:' + methodName, `${isC ? '函数' : '成员方法'} ${methodName}`, hit ? (isC ? 'simulated' : 'pass') : 'fail',
      hit ? `${via}${evidence ? evidenceLine(evidence) : ''}` : `未找到方法 ${methodName}${isC ? '（C 可用接收结构体的函数模拟）' : ''}`,
      hit && evidence ? [evidence] : null);
  }

  // 抽象基类
  if (parsed.requires.abstractBase) {
    const baseName = parsed.names[0] || '';
    const base = baseName ? classes.find(cls => matchesName(cls, baseName)) : classes.find(cls => cls.isAbstract);
    if (!base) {
      push('abstract', '抽象基类', 'fail', '未找到抽象基类' + (baseName ? ' ' + baseName : ''));
    } else if (isC) {
      push('abstract', '抽象基类（C 模拟）', 'simulated', 'C 语言无抽象基类，以结构体与函数模拟，视为满足');
    } else if (lang === 'python') {
      if (base.abstractKind === 'abc' && base.isAbstract) push('abstract', '抽象基类', 'pass', `类 ${base.name} 继承 abc.ABC 并使用 @abstractmethod（第 ${base.line} 行）`);
      else if (base.abstractKind === 'contract' || base.methods.some(m => m.isContract)) push('abstract', '抽象基类', 'partial', `类 ${base.name} 以 raise NotImplementedError 约定抽象方法，未使用 abc.ABC（语义接近，建议标准写法为继承 ABC + @abstractmethod）`);
      else if (base.hasAbstractDecorator) push('abstract', '抽象基类', 'partial', `类 ${base.name} 使用了 @abstractmethod，但未继承 abc.ABC / 未设置 metaclass=ABCMeta，装饰器不会实际阻止实例化`);
      else if (base.isAbstract) push('abstract', '抽象基类', 'pass', `类 ${base.name} 抽象（第 ${base.line} 行）`);
      else push('abstract', '抽象基类', 'partial', `基类 ${base.name} 已定义，但未声明抽象方法（未见 abc.ABC + @abstractmethod 或 NotImplementedError）`);
    } else if (base.hasPureVirtual || base.isAbstract) {
      push('abstract', '抽象基类', 'pass', `${base.kind} ${base.name} 含纯虚函数（= 0），为抽象基类（第 ${base.line} 行）`);
    } else if (base.methods.some(m => m.isVirtual)) {
      push('abstract', '抽象基类', 'partial', `${base.kind} ${base.name} 有虚函数但未声明纯虚函数（= 0），严格来说不是抽象类`);
    } else {
      push('abstract', '抽象基类', 'partial', `基类 ${base.name} 已定义，但未声明纯虚函数（= 0）`);
    }
  }

  // 继承与派生类数量
  const localClasses = classes;
  const targetBase = parsed.names.length
    ? classes.find(cls => matchesName(cls, parsed.names[0]))
    : (classes.find(cls => cls.bases && cls.bases.some(b => b.local)) || classes.find(cls => cls.isAbstract));
  const derivedNames = (base) => {
    if (!base) return [];
    const out = [];
    const visit = (cls) => {
      for (const baseCls of cls.bases || []) {
        if (!baseCls.local) continue;
        if (baseCls.local === base && !out.includes(cls.name)) out.push(cls.name);
        visit(baseCls.local);
      }
    };
    for (const cls of localClasses) if (cls !== base) visit(cls);
    return [...new Set(out)];
  };
  if (parsed.requires.inheritance) {
    if (isC) {
      const hasStruct = classes.length > 0;
      push('inheritance', '继承 / 基类与派生类（C 模拟）', hasStruct ? 'simulated' : 'fail',
        hasStruct ? `C 语言没有继承语法，按题意以结构体 ${classes[0].name} 与函数模拟，视为满足` : '未检测到结构体');
      if (parsed.subclassCount > 0) {
        push('subclasses', `至少 ${parsed.subclassCount} 个派生类（C 模拟）`, hasStruct ? 'simulated' : 'fail',
          hasStruct ? 'C 语言以结构体 + 函数模拟不同行为，不检查派生类数量' : '未检测到结构体');
      }
    } else {
      const edges = (report.features?.inheritance?.edges) || [];
      const localEdges = edges.filter(e => e.local);
      if (parsed.subclassCount > 0) {
        let list = targetBase ? derivedNames(targetBase) : [];
        if (!list.length) {
          // 无明确基类名时，统计所有有本地基类的派生类
          const basesWithChildren = new Set(localEdges.map(e => e.to));
          list = localClasses.filter(cls => (cls.bases || []).some(b => b.local && basesWithChildren.has(b.local.name)) || (cls.bases || []).some(b => b.local)).map(c => c.name);
          list = [...new Set(list)];
        }
        if (list.length >= parsed.subclassCount) {
          push('subclasses', `至少 ${parsed.subclassCount} 个派生类`, 'pass',
            `检测到 ${list.length} 个派生类：${list.slice(0, 6).join('、')}`,
            (targetBase ? derivedListEvidence(targetBase, localClasses) : []));
        } else {
          push('subclasses', `至少 ${parsed.subclassCount} 个派生类`, 'fail',
            `仅检测到 ${list.length} 个${targetBase ? '继承自 ' + targetBase.name + ' 的' : ''}派生类${list.length ? '：' + list.join('、') : ''}`);
        }
      }
      if (!edges.length) {
        push('inheritance', '继承', 'fail', '未发现基类/派生关系（C++ 写法：class D : public B；Python：class D(B):）');
      } else {
        const localOk = localEdges.length > 0;
        const detail = edges.slice(0, 4).map(e => `${e.from}→${e.to}${e.local ? '' : '（外部）'}`).join('、');
        push('inheritance', '继承', localOk ? 'pass' : 'partial',
          localOk ? `检测到继承关系：${detail}` : `仅检测到继承外部基类：${detail}；未发现继承自本地基类的派生类`,
          edges.slice(0, 3).map(e => ({ text: `${e.from} 继承 ${e.to}`, line: e.line })));
      }
    }
  }

  // 封装
  if (parsed.requires.encapsulation) {
    const feature = report.features?.encapsulation || {};
    if (!classes.length) {
      push('encapsulation', '封装', 'fail', '未检测到类/结构体，无法封装状态与方法');
    } else if (isC) {
      const ok = feature.detected;
      push('encapsulation', '封装（C 模拟）', ok ? 'simulated' : 'partial',
        ok ? '以结构体保存状态、函数操作状态（C 语言无访问控制，按模拟视为满足）' : '结构体未配套操作函数，未体现状态封装');
    } else {
      const level = feature.level || 'none';
      const cls = classes.find(c => c.encapsulated && c.encapsulated !== 'none') || classes[0];
      if (level === 'strong') {
        push('encapsulation', '封装', 'pass', `使用 private/protected 数据成员并提供成员方法（${cls.name}）`, feature.evidence);
      } else if (level === 'convention') {
        push('encapsulation', '封装', 'pass', `以命名约定（_ / __）、属性（@property）或 __slots__ 保护状态，并提供成员方法（Python 无强制访问控制）`, feature.evidence);
      } else if (level === 'behavioral') {
        push('encapsulation', '封装', lang === 'python' ? 'pass' : 'partial',
          lang === 'python'
            ? '类内保存状态并由成员方法操作（Python 无强制访问控制，属行为封装）'
            : '数据成员与成员函数封装在同一类型中，但数据成员为 public，未使用 private/protected 访问控制',
          feature.evidence);
      } else if (level === 'simulated') {
        push('encapsulation', '封装（模拟）', 'pass', feature.evidence?.[0]?.text || '结构体 + 函数模拟');
      } else {
        push('encapsulation', '封装', 'partial', '已定义类/结构体，但未同时检测到数据成员与操作它的成员方法（仅有数据或为空类）');
      }
    }
  }

  // 多态
  if (parsed.requires.poly) {
    const feature = report.features?.polymorphism || {};
    if (isC) {
      const ok = classes.length > 0 && (classes.some(cls => (cls.simulatedMethods || []).length > 0) || feature.simulated);
      push('polymorphism', '多态 / 动态分派（C 模拟）', ok ? 'simulated' : 'partial',
        ok ? 'C 语言无虚函数，按题意以结构体 + 函数模拟不同行为，视为满足' + (feature.tagged ? '（类型字段 + 分支/函数指针）' : '') : '结构体未配套函数，未体现行为分派模拟');
    } else if (feature.detected) {
      push('polymorphism', '多态 / 动态分派', 'pass',
        feature.kinds?.includes('pure-virtual') || feature.kinds?.includes('abstract')
          ? '检测到抽象基类/纯虚函数（或抽象方法）及派生类重写，可运行时动态分派'
          : '检测到虚函数/成员方法重写，可运行时动态分派',
        feature.evidence);
    } else if (feature.duckTyping) {
      push('polymorphism', '多态 / 动态分派', 'partial', '多个类实现了同名方法（鸭子类型候选），但未发现基类方法被显式重写；如通过统一接口调用可视为满足', feature.evidence);
    } else if (feature.static) {
      push('polymorphism', '多态 / 动态分派', 'partial', `仅检测到${(feature.staticKinds || []).join('/') || '重载'}等编译期多态，未发现虚函数/重写等运行时动态分派`, feature.evidence);
    } else {
      push('polymorphism', '多态 / 动态分派', 'fail',
        lang === 'python'
          ? '未发现基类方法被派生类重写（动态分派需要基类定义接口、子类重写同名方法）'
          : '未发现 virtual / 纯虚函数（= 0）或派生类重写（override）');
    }
  }

  // 方法存在但未解析为「指定方法」时，若要求成员方法，给出常规封装/方法提示
  const statuses = checks.map(c => c.status);
  let status = 'pass';
  const missingNamedClass = checks.some(c => c.key.startsWith('class:') && c.status === 'fail');
  if (!classes.length || missingNamedClass) status = 'fail';
  else if (statuses.includes('fail') || statuses.includes('partial')) status = 'partial';
  const missing = checks.filter(c => c.status === 'fail').length;
  const partial = checks.filter(c => c.status === 'partial').length;
  const passed = checks.filter(c => ['pass', 'simulated'].includes(c.status)).length;
  const summary = status === 'pass'
    ? `建模自检通过（${passed} 项）`
    : status === 'fail'
      ? '未检测到所需建模结构'
      : `建模自检：${passed} 项通过${partial ? `，${partial} 项部分满足` : ''}${missing ? `，${missing} 项未满足` : ''}`;

  return {
    applicable: true, language: lang, languageLabel: label,
    requirement: parsed.text, parsed, checks, status, summary,
    passed, partial, missing,
    notes: [...(notes || [])],
  };
}

function derivedListEvidence(base, classes) {
  const out = [];
  for (const cls of classes) {
    for (const b of cls.bases || []) {
      if (b.local === base) out.push({ text: `${cls.name} 继承 ${base.name}`, line: cls.line });
    }
  }
  return out.slice(0, 4);
}

/**
 * 压缩提交响应里的建模结果：保留判定、特性证据与类摘要，去掉冗长的完整 token 信息。
 */
export function compactModeling(modeling) {
  if (!modeling) return null;
  const { report, ...rest } = modeling;
  if (!report) return rest;
  return {
    ...rest,
    report: {
      language: report.language,
      ok: report.ok !== false,
      notes: report.notes || [],
      features: report.features || {},
      classes: (report.classes || []).slice(0, 12).map(cls => ({
        name: cls.name, aliases: cls.aliases || [], kind: cls.kind, line: cls.line,
        bases: (cls.bases || []).map(b => ({ name: b.name, local: !!b.local, access: b.access || '', virtual: !!b.virtual })),
        methods: (cls.methods || []).filter(m => !m.isConstructor && !m.isDestructor).slice(0, 30).map(m => ({
          name: m.name, line: m.line, visibility: m.visibility,
          isVirtual: !!m.isVirtual, isPureVirtual: !!m.isPureVirtual,
          isOverride: !!m.isOverride, isOverrideSpecifier: !!m.isOverrideSpecifier,
          isAbstractDecorator: !!m.isAbstractDecorator, isContract: !!m.isContract,
        })),
        fields: (cls.fields || []).slice(0, 30).map(f => ({ name: f.name, line: f.line, visibility: f.visibility })),
        simulatedMethods: cls.simulatedMethods || [],
        encapsulated: cls.encapsulated || 'none',
        isAbstract: !!cls.isAbstract,
        abstractKind: cls.abstractKind || 'none',
        hasPureVirtual: !!cls.hasPureVirtual,
      })),
    },
  };
}

/**
 * 依据题面与代码语言做「建模要求」自检。
 * @param {string} code
 * @param {string} language python / cpp / c
 * @param {{description?:string, topic?:string, questionId?:string}|string} options
 */
export function checkModeling(code, language, options = {}) {
  const lang = normalizeOopLanguage(language);
  const opts = typeof options === 'string' ? { description: options } : (options || {});
  const requirement = extractModelingRequirement(opts.description || '');
  if (!requirement) {
    return { applicable: false, language: lang, languageLabel: LANGUAGE_LABELS[lang], requirement: '', report: null };
  }
  const report = analyzeOop(code, lang);
  const result = evaluateRequirement(report, requirement, lang, report.notes || []);
  return {
    ...result,
    questionId: opts.questionId || null,
    report,
  };
}

/* ==========================================================================
 * 7. 给 AI 评审用的紧凑证据文本
 * ========================================================================== */

export function formatModelingForPrompt(modeling, { compact = false } = {}) {
  if (!modeling || !modeling.applicable || !modeling.report) return '';
  const report = modeling.report;
  const classes = report.classes || [];
  const classText = classes.length
    ? classes.slice(0, 4).map(c => `${c.name}（第 ${c.line} 行）`).join('、')
    : '未检测到';
  const f = report.features || {};
  const encLabel = { strong: '强封装（访问控制）', convention: '约定封装（命名约定/属性）', behavioral: '行为封装（无访问控制）', simulated: '模拟封装（结构体+函数）', none: '未检测到' }[f.encapsulation?.level] || '未检测到';
  const polyText = f.polymorphism?.detected
    ? `检测到（${(f.polymorphism.kinds || []).map(k => ({ virtual: 'virtual', 'pure-virtual': '纯虚函数', override: '重写', 'function-pointer': '函数指针模拟', abstract: '抽象方法', 'duck-typing': '鸭子类型' }[k] || k)).join('、')}）`
    : (f.polymorphism?.duckTyping ? '仅鸭子类型候选（同名方法）' : (f.polymorphism?.static ? '仅编译期多态（重载/模板/运算符重载）' : '未检测到'));
  const statusMark = { pass: '✓', simulated: '✓模拟', partial: '△部分', fail: '✗' };
  const lines = [
    `【面向对象建模自动检测（${modeling.languageLabel}，确定性静态规则，仅作证据，不代替评审；C 语言结构体+函数模拟视为满足）】`,
    `类/结构体：${classText}；封装：${encLabel}；继承：${f.inheritance?.detected ? (f.inheritance.edges || []).map(e => `${e.from}→${e.to}`).join('、') : (f.inheritance?.simulated ? '结构体嵌套模拟' : '未检测到')}；多态：${polyText}。`,
  ];
  const checks = modeling.checks || [];
  if (checks.length) {
    lines.push('建模要求核对：' + checks.map(c => `${c.label}${statusMark[c.status] || c.status}${c.status === 'pass' || c.status === 'simulated' ? '' : '（' + c.detail + '）'}`).join('；'));
  }
  if (compact && lines.join('\n').length > 760) return lines.join('\n').slice(0, 740) + '…';
  return lines.join('\n');
}
