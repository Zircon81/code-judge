/**
 * 面向对象建模静态分析与判定回归（Python / C++ / C）。
 *
 * 覆盖：
 *   ① Python：类/字段/方法、字符串与注释防误判、命名约定/@property/__slots__、
 *      继承（本地/外部基类）、重写与 super()、鸭子类型、ABC 抽象基类、NotImplementedError 约定、嵌套类、dataclass
 *   ② C++：class/struct 封装等级、enum class / 模板参数 class / 前置声明 / 友元防误判、
 *      多继承与虚继承、纯虚函数与抽象传播、未写 virtual 的隐式重写、override、类外定义、
 *      运算符重载与函数重载（仅静态多态）、原始字符串/数字分隔符、typedef 结构体、嵌套类、构造初始化列表
 *   ③ C：typedef 结构体 + 函数模拟、函数指针模拟、结构体嵌套、纯数据 struct
 *   ④ 建模要求判定：类名/方法名/抽象基类/派生类数量/封装/多态的正例、缺失与错位反例；60 道 OOP 题三语言参考解 180 份全通过
 *   ⑤ 证据文本、提示词/技能注入与页面接线
 *   ⑥ 服务端接口：/api/oop-analysis 鉴权与判定、/api/judge 仅对建模题附带 modeling（普通题不附带）
 * 用法：node tools/check-oop-analysis.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(path.join(ROOT, file), 'utf8');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-oop-analysis-'));
process.env.PYEXAM_DATA_DIR = dir;
process.env.PYEXAM_TEST_MODE = '1';
process.env.PYEXAM_DISABLE_DOCKER = '1';

const analyzer = await import('../public/js/oop-analyze.js');
const { analyzeOop, checkModeling, modelingApplies, extractModelingRequirement, parseModelingRequirement, formatModelingForPrompt, compactModeling } = analyzer;
const questions = JSON.parse(read('data/questions.json')).questions || JSON.parse(read('data/questions.json'));
const solutions = JSON.parse(read('data/solutions.json'));
const oopQuestions = questions.filter(q => ['oop', 'classes'].includes(q.topic));
assert.ok(oopQuestions.length >= 60, '题库应包含面向对象与类专题题目');
const modelingQuestions = questions.filter(q => extractModelingRequirement(q.description));
assert.ok(modelingQuestions.length >= 60, '应有至少 60 道题带建模要求');

const byId = id => oopQuestions.find(q => q.id === id);
const checksOf = (modeling, key) => (modeling.checks || []).find(c => c.key === key);
const statusOf = (modeling, key) => checksOf(modeling, key)?.status;

/* ---------------- ① Python ---------------- */
{
  const code = `# class Fake: pass
"""class Nope: pass"""
class Wallet:
    def __init__(self):
        self.total = 0
        self._held = 0
    def apply(self, op, x):
        self.__secret = x
        return self.total - self._held
`;
  const r = analyzeOop(code, 'python');
  assert.deepEqual(r.classes.map(c => c.name), ['Wallet'], '注释与字符串中的 class 不应被误判为类');
  assert.ok(!r.classes.some(c => c.name === 'Fake' || c.name === 'Nope'), '假类不应出现');
  const wallet = r.classes[0];
  assert.ok(wallet.fields.some(f => f.name === 'total' && f.visibility === 'public'), '应识别实例字段 self.total');
  assert.ok(wallet.fields.some(f => f.name === '_held' && f.visibility === 'protected'), '单下划线字段按约定受保护');
  assert.ok(wallet.fields.some(f => f.name === '__secret' && f.visibility === 'private'), '双下划线字段按名称改写视为私有');
  assert.ok(wallet.methods.some(m => m.name === 'apply' && !m.isConstructor), '应识别成员方法 apply');
  assert.equal(r.features.encapsulation.level, 'convention', '含私有/受保护命名约定时应为约定封装');
  assert.equal(r.features.inheritance.detected, false, '无基类不应判为继承');
  assert.equal(r.features.polymorphism.detected, false, '无重写/虚函数不应判为多态');
  assert.equal(r.features.encapsulation.evidence[0].line, 3, '证据应带准确行号');

  const behavior = analyzeOop(`class Wallet:\n    def __init__(self):\n        self.total = 0\n    def apply(self, op, x):\n        self.total += x\n        return self.total\n`, 'python');
  assert.equal(behavior.features.encapsulation.level, 'behavioral', 'Python 无 _/__ 命名但类内状态 + 方法应为行为封装');
  assert.equal(behavior.features.classDef.count, 1);

  const explicitBase = analyzeOop(`class MyError(Exception):\n    pass\n`, 'python');
  assert.equal(explicitBase.features.inheritance.detected, true, '继承外部基类也应识别为继承');
  assert.equal(explicitBase.features.inheritance.edges[0].local, false, '外部基类应标记为非本地');
  assert.equal(explicitBase.features.polymorphism.detected, false, '仅继承外部异常类且未重写方法不应判为多态');

  const override = analyzeOop(`class A:\n    def __init__(self): self.x = 0\n    def f(self): return self.x\nclass B(A):\n    def f(self): return super().f() + 1\n`, 'python');
  assert.equal(override.features.inheritance.detected, true);
  assert.equal(override.features.polymorphism.detected, true, '本地基类方法被派生类重写应识别为多态');
  assert.ok(override.classes[1].methods.some(m => m.name === 'f' && m.isOverride), '派生类 f 应标记为 override');
  assert.ok(override.classes[1].hasSuper, '应识别 super() 调用');

  const duck = analyzeOop(`class A:\n    def __init__(self): self.x = 1\n    def run(self): return self.x\nclass B:\n    def __init__(self): self.y = 2\n    def run(self): return self.y\n`, 'python');
  assert.equal(duck.features.inheritance.detected, false, '无继承不应判为继承');
  assert.equal(duck.features.polymorphism.detected, false, '无继承重写时不应直接判为运行时多态');
  assert.equal(duck.features.polymorphism.duckTyping, true, '多个类实现同名方法应识别为鸭子类型候选');

  const prop = analyzeOop(`class C:\n    def __init__(self):\n        self._x = 0\n    @property\n    def x(self):\n        return self._x\n    def bump(self):\n        self._x += 1\n`, 'python');
  assert.ok(prop.classes[0].hasProperty, '应识别 @property');
  assert.equal(prop.features.encapsulation.level, 'convention');

  const slots = analyzeOop(`class P:\n    __slots__ = ('x',)\n    def __init__(self):\n        self.x = 0\n    def get(self):\n        return self.x\n`, 'python');
  assert.ok(slots.classes[0].hasSlots, '应识别 __slots__');
  assert.equal(slots.features.encapsulation.level, 'convention');

  const abc = analyzeOop(`from abc import ABC, abstractmethod\nclass Fee(ABC):\n    @abstractmethod\n    def run(self, v): pass\nclass A(Fee):\n    def run(self, v): return v\nclass B(Fee):\n    def run(self, v): return v\nclass C(Fee):\n    def run(self, v): return v\n`, 'python');
  assert.equal(abc.classes[0].abstractKind, 'abc', 'ABC + @abstractmethod 应识别为抽象基类');
  assert.equal(abc.classes[0].isAbstract, true);
  assert.equal(abc.features.polymorphism.detected, true);
  assert.equal(abc.classes.filter(c => c.bases.some(b => b.local?.name === 'Fee')).length, 3, '应识别 3 个子类');
  assert.ok(abc.features.polymorphism.evidence.length > 0, '多态应附重写证据');

  const noAbc = analyzeOop(`from abc import abstractmethod\nclass A:\n    @abstractmethod\n    def f(self): pass\n`, 'python');
  assert.equal(noAbc.classes[0].abstractKind, 'decorator-only', '未继承 ABC 的 @abstractmethod 不应判为真正抽象基类');
  assert.equal(noAbc.classes[0].isAbstract, false);

  const contract = analyzeOop(`class Node:\n    def __init__(self, x):\n        self.v = x\n    def receive(self, x):\n        raise NotImplementedError\nclass Sum(Node):\n    def receive(self, x):\n        self.v += x\n`, 'python');
  assert.equal(contract.classes[0].abstractKind, 'contract', 'raise NotImplementedError 应识别为抽象约定');
  assert.equal(contract.classes[1].methods.find(m => m.name === 'receive')?.isOverride, true, '子类方法应识别为重写');
  assert.equal(contract.features.polymorphism.detected, true);

  const nested = analyzeOop(`class Outer:\n    class Inner:\n        def hi(self): return 1\n    def go(self): return 2\n`, 'python');
  assert.deepEqual(nested.classes.map(c => c.name).sort(), ['Inner', 'Outer'], '嵌套类都应识别');
  assert.deepEqual(nested.classes.find(c => c.name === 'Outer').methods.map(m => m.name), ['go'], '外层类不应把嵌套类方法算作自己的方法');

  const dataclass = analyzeOop(`from dataclasses import dataclass\n@dataclass\nclass Point:\n    x: int\n    y: int = 0\n`, 'python');
  assert.deepEqual(dataclass.classes[0].fields.map(f => f.name), ['x', 'y'], '应识别类级注解字段');
  assert.equal(dataclass.features.encapsulation.detected, false, '仅保存数据的 dataclass 不应判为封装');

  const multi = analyzeOop(`class A:\n    def f(self): return 1\nclass Mixin:\n    def g(self): return 2\nclass C(A, Mixin):\n    def f(self): return super().f() + 1\n`, 'python');
  assert.deepEqual(multi.classes.find(c => c.name === 'C').bases.map(b => b.name), ['A', 'Mixin'], '应识别多基类');
  assert.equal(multi.features.polymorphism.detected, true);
}

/* ---------------- ② C++ ---------------- */
{
  const ok = (name, cond, msg) => assert.ok(cond, name + '：' + msg);

  const basic = analyzeOop(`class Wallet {\n    long long total, held;\npublic:\n    Wallet() : total{0}, held{0} {}\n    long long apply(int op, long long x) {\n        if (op == 1) total += x;\n        return total - held;\n    }\n};\n`, 'cpp');
  assert.equal(basic.classes.length, 1);
  assert.deepEqual(basic.classes[0].fields.map(f => f.name).sort(), ['held', 'total'], '应识别多个数据成员');
  assert.deepEqual(basic.classes[0].methods.filter(m => !m.isConstructor).map(m => m.name), ['apply'], '构造初始化列表不应干扰成员函数解析');
  assert.equal(basic.classes[0].fields.every(f => f.visibility === 'private'), true, 'class 默认私有');
  assert.equal(basic.features.encapsulation.level, 'strong', '私有数据成员 + 公共方法应为强封装');
  assert.equal(basic.features.polymorphism.detected, false);

  const structEnc = analyzeOop(`struct S { long long total; long long apply(int x) { total += x; return total; } };\n`, 'cpp');
  assert.equal(structEnc.classes[0].kind, 'struct');
  assert.equal(structEnc.classes[0].fields[0].visibility, 'public', 'struct 默认公有');
  assert.equal(structEnc.features.encapsulation.level, 'behavioral', '数据公有但有成员函数应为行为封装而非强封装');
  assert.ok(structEnc.features.encapsulation.evidence[0].text.includes('struct'), '证据中应注明 struct 同属类类型');

  const strongStruct = analyzeOop(`struct S { private: int x; public: void set(int v){ x = v; } int get() const { return x; } };\n`, 'cpp');
  assert.equal(strongStruct.features.encapsulation.level, 'strong', 'struct 显式 private 数据成员 + 公共方法应为强封装');

  const enumOnly = analyzeOop(`enum class Color { Red, Green };\nenum struct Light { On, Off };\nint main(){ Color c = Color::Red; return 0; }\n`, 'cpp');
  assert.equal(enumOnly.classes.length, 0, 'enum class / enum struct 不是类定义');

  const tmpl = analyzeOop(`template <class T>\nclass Box {\n    T v;\npublic:\n    T get() const { return v; }\n};\n`, 'cpp');
  assert.deepEqual(tmpl.classes.map(c => c.name), ['Box'], '模板参数 class T 不应被当成类定义');
  assert.equal(tmpl.classes[0].isTemplate, true, '应标记类模板');
  assert.equal(tmpl.features.polymorphism.static, true, '模板属于编译期多态');
  assert.equal(tmpl.features.polymorphism.dynamic, false, '模板不应判为运行时多态');
  assert.equal(tmpl.features.polymorphism.detected, false, '仅模板不应判为虚函数多态');

  const forward = analyzeOop(`class Foo;\nstruct Bar;\nclass Foo { int x; public: void set(int v){ x = v; } };\n`, 'cpp');
  assert.deepEqual(forward.classes.map(c => c.name), ['Foo'], '前置声明不应重复计类');

  const friendClass = analyzeOop(`class Secret {\n    friend class Inspector;\n    int x;\npublic:\n    int get() const { return x; }\n};\n`, 'cpp');
  assert.deepEqual(friendClass.classes.map(c => c.name), ['Secret'], 'friend class 声明不应被当成类定义');
  assert.equal(friendClass.classes[0].hasFriend, true);
  assert.equal(friendClass.classes[0].fields.some(f => f.name === 'Inspector'), false, '友元类不应被当成字段');

  const inheritance = analyzeOop(`class B {};\nclass C {};\nclass D final : virtual public B, private C {\npublic:\n    void f(){}\n};\n`, 'cpp');
  const d = inheritance.classes.find(c => c.name === 'D');
  assert.deepEqual(d.bases.map(b => [b.name, b.access, b.virtual]), [['B', 'public', true], ['C', 'private', false]], '应解析多继承、访问权限与虚继承');
  assert.equal(inheritance.features.inheritance.detected, true);
  assert.equal(inheritance.features.polymorphism.detected, false, '仅虚继承不应判为多态');

  const virtualBase = analyzeOop(`struct B {};\nstruct D : virtual B { void f(){} };\n`, 'cpp');
  assert.equal(virtualBase.classes.find(c => c.name === 'D').methods[0].isVirtual, false, '基类列表中的 virtual 不应误判为虚函数');
  assert.equal(virtualBase.features.polymorphism.detected, false);

  const abstract = analyzeOop(`struct B { virtual void f() = 0; };\nstruct D : B { void f() {} };\nstruct E : B {};\n`, 'cpp');
  assert.equal(abstract.classes.find(c => c.name === 'B').isAbstract, true, '含纯虚函数的类应为抽象类');
  assert.equal(abstract.classes.find(c => c.name === 'D').isAbstract, false, '实现了纯虚函数的派生类不再抽象');
  assert.equal(abstract.classes.find(c => c.name === 'E')?.isAbstract, true, '未实现纯虚函数的派生类仍抽象');
  assert.equal(abstract.features.polymorphism.detected, true);

  const implicitOverride = analyzeOop(`struct B { virtual void f(); };\nstruct D : B { void f(); };\n`, 'cpp');
  const d2 = implicitOverride.classes.find(c => c.name === 'D');
  assert.equal(d2.methods.find(m => m.name === 'f').isOverride, true, '未写 virtual/override 但重写基类虚函数也应识别（防漏判）');
  assert.equal(implicitOverride.features.polymorphism.detected, true);

  const hide = analyzeOop(`struct B { void f() {} };\nstruct D : B { void f() {} };\n`, 'cpp');
  assert.equal(hide.classes.find(c => c.name === 'D').methods.find(m => m.name === 'f').isOverride, false, '非虚函数同名隐藏不应误判为重写');
  assert.equal(hide.features.polymorphism.detected, false);

  const outOfLine = analyzeOop(`struct B { virtual int f(); };\nstruct D : B { int f(); };\nint D::f() { return 1; }\n`, 'cpp');
  assert.equal(outOfLine.classes.find(c => c.name === 'D').methods.find(m => m.name === 'f').isOverride, true, '类外定义的成员函数应参与重写判定');
  assert.equal(outOfLine.features.polymorphism.detected, true);

  const operators = analyzeOop(`struct V { int x; V operator+(const V& o) const { return V{x + o.x}; } };\n`, 'cpp');
  assert.equal(operators.classes[0].hasOperatorOverload, true, '应识别运算符重载');
  assert.equal(operators.features.polymorphism.dynamic, false);
  assert.deepEqual(operators.features.polymorphism.staticKinds, ['运算符重载']);

  const overload = analyzeOop(`struct S { int f(int a); int f(int a, int b); };\n`, 'cpp');
  assert.equal(overload.features.polymorphism.dynamic, false, '函数重载不是运行时多态');
  assert.deepEqual(overload.features.polymorphism.staticKinds, ['函数重载']);

  const strings = analyzeOop(`const char* s = R"(class Fake { virtual void f() = 0; };)";\n// class Nope { virtual void g() = 0; };\n/* struct Ghost { virtual void h(); }; */\nclass Real { public: void go() {} };\n`, 'cpp');
  assert.deepEqual(strings.classes.map(c => c.name), ['Real'], '字符串、原始字符串与注释中的 class 不应误判');

  const numsep = analyzeOop(`class N { int x = 1'000'000; public: int get() { return x; } };\n`, 'cpp');
  assert.equal(numsep.classes[0].fields[0].name, 'x', '数字分隔符不应破坏后续解析');

  const typedefs = analyzeOop(`typedef struct { int x, y; void f(){} } Point;\ntypedef struct Node_ { int v; } Node, *PNode;\nstruct { int z; } ghost;\n`, 'cpp');
  assert.deepEqual(typedefs.classes.map(c => c.name), ['Point', 'Node_'], 'typedef 匿名结构体应取别名；非 typedef 匿名变量不应计为类型');
  assert.deepEqual(typedefs.classes[1].aliases, ['Node', 'PNode']);
  assert.deepEqual(typedefs.classes[0].fields.map(f => f.name), ['x', 'y'], '多声明符字段应全部识别');

  const nested = analyzeOop(`class Hud {\npublic:\n    enum class Mode { A, B };\n    struct Cfg { int x; };\n    void draw() {}\n};\n`, 'cpp');
  assert.ok(nested.classes.some(c => c.name === 'Cfg'), '嵌套结构体应被识别');
  assert.deepEqual(nested.classes.find(c => c.name === 'Hud').methods.map(m => m.name), ['draw'], '嵌套类型与枚举不应被当成方法/字段');

  const fnptr = analyzeOop(`struct Ops { int (*run)(int); void (*reset)(void); };\n`, 'cpp');
  assert.ok(fnptr.classes[0].fields.every(f => f.functionPointer), '函数指针成员应识别为字段');
  assert.equal(fnptr.classes[0].methods.length, 0, '函数指针成员不应被当成方法');

  const lambdaField = analyzeOop(`struct L { int x = 1; auto f = [](int a){ return a + 1; }; void go(){} };\n`, 'cpp');
  assert.deepEqual(lambdaField.classes[0].methods.map(m => m.name), ['go'], 'lambda 初始化器不应被当成成员函数');

  const staticOnly = analyzeOop(`class Util { public: static int add(int a, int b){ return a + b; } };\n`, 'cpp');
  assert.equal(staticOnly.classes[0].encapsulated, 'none', '无数据成员的静态工具类不应判为封装');
}

/* ---------------- ③ C ---------------- */
{
  const wallet = analyzeOop(`typedef struct { long long total, held; } Wallet;\nlong long apply(Wallet *s, int op, long long x) {\n    return s->total - s->held;\n}\nint main(){ Wallet a; return 0; }\n`, 'c');
  assert.deepEqual(wallet.classes.map(c => c.name), ['Wallet']);
  assert.deepEqual(wallet.classes[0].fields.map(f => f.name).sort(), ['held', 'total']);
  assert.ok(wallet.classes[0].simulatedMethods.some(m => m.name === 'apply'), '接收结构体指针的函数应视为模拟成员方法');
  assert.equal(wallet.features.encapsulation.level, 'simulated', 'C 结构体 + 函数应判为模拟封装');
  assert.equal(wallet.features.polymorphism.detected, false);

  const fnptr = analyzeOop(`typedef struct Shape { int (*area)(struct Shape *s); int w; } Shape;\n`, 'c');
  assert.equal(fnptr.features.polymorphism.detected, true, '函数指针成员应识别为 C 模拟多态');
  assert.deepEqual(fnptr.features.polymorphism.kinds, ['function-pointer']);
  const fnPtrReq = checkModeling(`typedef struct { long long total; long long (*apply)(struct Wallet *self, int op, long long x); } Wallet;\n`, 'c', { description: '**建模要求**：用 Wallet 封装状态和 apply 方法，C 使用结构体与函数模拟。', topic: 'oop' });
  assert.equal(statusOf(fnPtrReq, 'method:apply'), 'simulated', 'C 用函数指针成员模拟成员方法也应被识别');
  assert.equal(statusOf(fnPtrReq, 'encapsulation'), 'simulated');

  const plain = analyzeOop(`struct Point { int x, y; };\nint main(){ struct Point p; return 0; }\n`, 'c');
  assert.equal(plain.classes.length, 1);
  assert.equal(plain.features.encapsulation.detected, false, '纯数据 struct 不应判为封装');
  assert.equal(plain.features.polymorphism.detected, false);

  const nested = analyzeOop(`typedef struct { int x; } Base;\ntypedef struct { Base base; int y; } Child;\nvoid child_go(Child *c){}\n`, 'c');
  assert.equal(nested.features.inheritance.simulated, true, '结构体嵌套应识别为 C 组合/继承模拟');
}

/* ---------------- ④ 建模要求判定 ---------------- */
{
  const reqWallet = `**题型**：余额封装\n\n**建模要求**：用 Wallet 封装每个编号的独立状态和 apply 方法。Python、C++ 使用类，C 使用结构体与函数模拟。系统按输入输出判分。\n\n**样例说明**：略。`;
  const parsed = parseModelingRequirement(extractModelingRequirement(reqWallet));
  assert.deepEqual(parsed.names, ['Wallet'], '应解析出要求的类名');
  assert.deepEqual(parsed.methods, ['apply'], '应解析出要求的方法名');
  assert.equal(parsed.requires.encapsulation, true);
  assert.equal(parsed.requires.inheritance, false);

  const okPy = checkModeling(`class Wallet:\n    def __init__(self): self.total = 0\n    def apply(self, op, x):\n        self.total += x\n        return self.total\n`, 'python', { description: reqWallet, topic: 'oop' });
  assert.equal(okPy.status, 'pass', '符合要求的 Python 类应通过');
  assert.equal(statusOf(okPy, 'class:Wallet'), 'pass');
  assert.equal(statusOf(okPy, 'method:apply'), 'pass');
  assert.equal(statusOf(okPy, 'encapsulation'), 'pass', 'Python 行为封装按题意应视为满足');
  assert.ok(okPy.checks.every(c => c.status !== 'fail'));

  const okCpp = checkModeling(`class Wallet { long long total = 0, held = 0; public: long long apply(int op, long long x){ total += x; return total - held; } };\n`, 'cpp', { description: reqWallet, topic: 'oop' });
  assert.equal(okCpp.status, 'pass');
  assert.equal(statusOf(okCpp, 'encapsulation'), 'pass');
  assert.ok(checkModeling(`struct Wallet { long long total = 0; long long apply(int op, long long x){ total += x; return total; } };\n`, 'cpp', { description: reqWallet, topic: 'oop' }).checks.some(c => c.key === 'encapsulation' && c.status === 'partial'), 'C++ struct 公开数据成员有方法时封装应降级为部分满足而非强封装');

  const okC = checkModeling(`typedef struct { long long total, held; } Wallet;\nlong long apply(Wallet *s, int op, long long x){ return s->total - s->held; }\n`, 'c', { description: reqWallet, topic: 'oop' });
  assert.equal(okC.status, 'pass', 'C 语言结构体 + 函数模拟应视为满足建模要求');
  assert.ok(okC.checks.every(c => ['pass', 'simulated'].includes(c.status)));
  assert.equal(statusOf(okC, 'class:Wallet'), 'simulated');

  const noClass = checkModeling('print(sum(map(int, input().split())))', 'python', { description: reqWallet, topic: 'oop' });
  assert.equal(noClass.status, 'fail', '完全没有类/结构体应判为未满足');
  assert.equal(statusOf(noClass, 'class'), 'fail');

  const wrongName = checkModeling(`class Purse:\n    def __init__(self): self.total = 0\n    def apply(self, op, x): return self.total\n`, 'python', { description: reqWallet, topic: 'oop' });
  assert.equal(wrongName.status, 'fail', '类名不符应判为未满足');
  assert.equal(statusOf(wrongName, 'class:Wallet'), 'fail');
  assert.equal(statusOf(wrongName, 'method:apply'), 'fail', '指定类不存在时不应因别处同名方法而假通过');

  const noMethod = checkModeling(`class Wallet:\n    def __init__(self): self.total = 0\n    def other(self): return 1\n`, 'python', { description: reqWallet, topic: 'oop' });
  assert.equal(noMethod.status, 'partial');
  assert.equal(statusOf(noMethod, 'method:apply'), 'fail');
  assert.equal(statusOf(noMethod, 'encapsulation'), 'pass');

  const dataOnly = checkModeling(`typedef struct { long long total; } Wallet;\n`, 'c', { description: reqWallet, topic: 'oop' });
  assert.equal(statusOf(dataOnly, 'method:apply'), 'fail');
  assert.equal(statusOf(dataOnly, 'encapsulation'), 'partial', 'C 结构体没有配套函数时封装应部分满足');

  const reqFee = `**建模要求**：定义抽象基类 Fee 和三种子类，通过统一的 run(v) 接口动态分派。Python、C++ 使用类，C 使用结构体与函数模拟。系统按输入输出判分。`;
  const abcPy = checkModeling(`from abc import ABC, abstractmethod\nclass Fee(ABC):\n    @abstractmethod\n    def run(self, v): pass\nclass A(Fee):\n    def run(self, v): return v\nclass B(Fee):\n    def run(self, v): return v\nclass C(Fee):\n    def run(self, v): return v\n`, 'python', { description: reqFee, topic: 'oop' });
  assert.equal(abcPy.status, 'pass', 'ABC 抽象基类 + 三个子类 + 重写应通过');
  assert.equal(statusOf(abcPy, 'subclasses'), 'pass');
  assert.equal(statusOf(abcPy, 'polymorphism'), 'pass');

  const noAbcPy = checkModeling(`class Fee:\n    def run(self, v): return 0\nclass A(Fee):\n    def run(self, v): return v\nclass B(Fee):\n    def run(self, v): return v\nclass C(Fee):\n    def run(self, v): return v\n`, 'python', { description: reqFee, topic: 'oop' });
  assert.equal(statusOf(noAbcPy, 'abstract'), 'partial', '未声明抽象方法时抽象基类项应为部分满足');
  assert.equal(noAbcPy.status, 'partial');

  const cppRef = checkModeling(`struct Fee { virtual int run(int v) const = 0; };\nstruct A : Fee { int run(int v) const override { return v; } };\nstruct B : Fee { int run(int v) const override { return v; } };\nstruct C : Fee { int run(int v) const override { return v; } };\n`, 'cpp', { description: reqFee, topic: 'oop' });
  assert.equal(cppRef.status, 'pass', 'C++ 纯虚基类 + override 子类应通过');
  assert.ok(statusOf(cppRef, 'abstract') === 'pass' && statusOf(cppRef, 'polymorphism') === 'pass');

  const hideCase = checkModeling(`struct Fee { int run(int v) { return 0; } };\nstruct A : Fee { int run(int v) { return v; } };\nstruct B : Fee { int run(int v) { return v; } };\nstruct C : Fee { int run(int v) { return v; } };\n`, 'cpp', { description: reqFee, topic: 'oop' });
  assert.equal(statusOf(hideCase, 'polymorphism'), 'fail', '非虚函数同名隐藏 + 未写虚函数应判为没有动态分派');
  assert.equal(statusOf(hideCase, 'abstract'), 'partial');

  const shortSub = checkModeling(`struct Fee { virtual int run(int v) = 0; };\nstruct A : Fee { int run(int v) override { return v; } };\nstruct B : Fee { int run(int v) override { return v; } };\n`, 'cpp', { description: reqFee, topic: 'oop' });
  assert.equal(statusOf(shortSub, 'subclasses'), 'fail', '派生类只有 2 个时应报不足');

  const cSim = checkModeling(`typedef struct { int type; long long p; } Fee;\nlong long run(Fee s, long long v){ return v; }\n`, 'c', { description: reqFee, topic: 'oop' });
  assert.equal(cSim.status, 'pass', 'C 模拟抽象基类/派生类/多态应按题意视为满足');
  assert.equal(statusOf(cSim, 'abstract'), 'simulated');
  assert.equal(statusOf(cSim, 'polymorphism'), 'simulated');

  const reuse = checkModeling(`class Point:\n    def __init__(self): self.x = 0\n`, 'python', { description: `**建模要求**：实现 Point 类，在成员方法中维护状态。`, topic: 'oop' });
  assert.equal(reuse.status, 'partial', '仅有构造方法而缺少自定义方法时封装判定应提示，而非假通过');

  // 60 道面向对象 / 类题三语言参考解全部通过（防漏判与误判）
  let swept = 0;
  for (const q of oopQuestions) {
    for (const lang of ['python', 'cpp', 'c']) {
      const code = solutions[q.id]?.[lang]?.code;
      if (!code) continue;
      swept++;
      const m = checkModeling(code, lang, { description: q.description, topic: q.topic, questionId: q.id });
      assert.equal(m.applicable, true, `${q.id}/${lang} 应适用建模判定`);
      assert.equal(m.status, 'pass', `${q.id}/${lang} 参考解应通过建模自检：` + m.checks.filter(c => !['pass', 'simulated'].includes(c.status)).map(c => c.label + '=' + c.status + ':' + c.detail).join('; '));
    }
  }
  assert.ok(swept >= 180, '应扫描至少 180 份 OOP 参考解');

  // 建模适用性
  assert.equal(modelingApplies({ topic: 'oop', description: '普通描述' }), true, 'OOP 专题即便无建模要求也适用检测');
  assert.equal(modelingApplies(questions.find(q => q.topic === 'basics')), false, '普通题不应触发建模判定');
  const built = formatModelingForPrompt(okPy, { compact: true });
  assert.ok(built.includes('面向对象建模自动检测') && built.includes('Wallet') && built.includes('建模要求核对'), '给 AI 的证据文本应包含检测与核对结果');
  assert.ok(built.includes('C 语言结构体+函数模拟视为满足'), '证据文本应声明 C 模拟口径');
  const compact = compactModeling(okPy);
  assert.equal(compact.status, 'pass');
  assert.ok(compact.report && Array.isArray(compact.report.classes) && !('rawLine' in compact.report.classes[0]), '压缩结果应保留判定与类摘要而不含内部字段');
  assert.ok(JSON.stringify(compact).length < 20000, '压缩后的建模结果应适合随判题响应返回');
}

/* ---------------- ⑤ 提示词、技能与接线 ---------------- */
{
  const { promptFor } = await import('../server/tutor.js');
  const { selectSkills, skillPrompt } = await import('../server/ai-skills.js');
  const oopMaterial = `语言：Python\n题目：托管钱包\n建模要求：用 Wallet 封装每个编号的独立状态和 apply 方法。Python、C++ 使用类。\n代码：\nclass Wallet:\n    def __init__(self): self.total = 0\n    def apply(self, op, x): return self.total\n`;
  const reviewPrompt = promptFor('code-review', oopMaterial, true);
  assert.ok(reviewPrompt.includes('面向对象代码判定：') && reviewPrompt.includes('不得判为缺失'), '代码评审提示词应包含面向对象判定口径');
  assert.ok(reviewPrompt.includes('面向对象题目的建模要求') && reviewPrompt.includes('以代码原文为准'), '代码评审任务应要求按建模要求逐项核对');
  const hintPrompt = promptFor('hint', '动态规划背包问题怎么设状态');
  assert.ok(!hintPrompt.includes('面向对象代码判定：'), '非面向对象材料不应注入 OOP 规则，避免挤占上下文');
  const oopHint = promptFor('hint', '面向对象封装与继承的区别');
  assert.ok(oopHint.includes('面向对象代码判定：'), '面向对象相关材料应注入 OOP 规则');
  assert.ok(selectSkills('code-review', oopMaterial).some(s => s.id === 'oop-modeling-check'), '面向对象材料应匹配建模核对技能');
  assert.ok(skillPrompt('code-review', oopMaterial).includes('面向对象建模核对'), '技能要点应注入提示词');
  const skillsSource = read('server/ai-skills.js');
  assert.ok(skillsSource.includes("id: 'oop-modeling-check'"), '技能库应包含面向对象建模核对');

  const mainSrc = read('public/js/main.js');
  assert.ok(mainSrc.includes("from './oop-analyze.js'") && mainSrc.includes('ui.renderJudgeResults(result, question, modeling)'), '判题流程应保存建模结果并传入结果渲染');
  const uiSrc = read('public/js/ui.js');
  assert.ok(uiSrc.includes('function renderModelingReport') && uiSrc.includes('renderModelingReport(area, modeling)'), '结果面板应渲染建模自检卡片');
  assert.ok(uiSrc.includes('仅供参考，不影响判分'), '建模自检应明确标注不影响判分');
  const p0 = read('public/js/p0.js');
  assert.ok(p0.includes('formatModelingForPrompt') && p0.includes('extractModelingRequirement'), '旧助教评审材料应附带建模要求与检测证据');
  const pack = read('server/ai-context-pack.js');
  assert.ok(pack.includes('checkModeling') && pack.includes('modelingApplies') && pack.includes('formatModelingForPrompt'), 'AI 工作台上下文包应自动附带建模检测证据');
  assert.ok(read('public/css/base.css').includes('.modeling-report') && read('public/css/base.css').includes('.modeling-chip'), '建模自检样式应存在');
  const routeSrc = read('server/routes/judge.js');
  assert.ok(routeSrc.includes("route === 'oop-analysis'") && routeSrc.includes('modelingFor(question, code, lang)'), '判题路由应接入建模自检并暴露 oop-analysis 接口');
  assert.ok(routeSrc.includes('modeling: modelingFor(question, code, lang)'), '作业判题响应应附带建模自检');
}

/* ---------------- ⑥ 服务端接口集成 ---------------- */
let child;
try {
  const PORT_USE = Number.isFinite(Number(process.env.PYEXAM_TEST_PORT)) ? Number(process.env.PYEXAM_TEST_PORT) + 21 : 5532;
  const base = 'http://127.0.0.1:' + PORT_USE;
  const PASS = 'oop-analysis-pass';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT_USE), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: dir, PYEXAM_TEST_MODE: '1',
      PYEXAM_AI_WARMUP: '0', PYEXAM_DISABLE_DOCKER: '1', SECURITY_GEO_LOOKUP: '0' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', c => { log += c; });
  child.stderr.on('data', c => { log += c; });
  let ready = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(base + '/api/health'); if (r.ok) { ready = true; break; } } catch { /* wait */ }
    await sleep(200);
  }
  assert.ok(ready, '测试服务应启动：' + log.slice(-400));
  const login = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: PASS }),
  }).then(r => r.json());
  assert.ok(login?.token, '管理员登录应成功');
  const call = async (urlPath, body, auth = true) => {
    const res = await fetch(base + urlPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + login.token } : {}) },
      body: JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    return { status: res.status, data };
  };

  const unauth = await fetch(base + '/api/oop-analysis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'class A: pass', language: 'python' }) });
  assert.equal(unauth.status, 401, 'oop-analysis 接口应要求登录');
  const empty = await call('/api/oop-analysis', { code: '   ', language: 'python' });
  assert.equal(empty.status, 400, '空代码应返回 400');
  const code = `class Wallet:\n    def __init__(self): self.total = 0\n    def apply(self, op, x):\n        self.total += x\n        return self.total\n`;
  const analyzed = await call('/api/oop-analysis', { code, language: 'python', questionId: 'oop01' });
  assert.equal(analyzed.status, 200, 'oop-analysis 应返回 200');
  assert.equal(analyzed.data.modeling?.status, 'pass', '接口应返回建模判定');
  assert.equal(statusOf(analyzed.data.modeling, 'class:Wallet'), 'pass');
  assert.ok(analyzed.data.analysis?.features?.encapsulation?.detected, '接口应同时返回完整特性分析');

  const judged = await call('/api/judge', { code, language: 'python', questionId: 'oop01' });
  assert.equal(judged.status, 200, 'OOP 题判题应返回 200');
  assert.equal(judged.data.modeling?.status, 'pass', 'OOP 题判题响应应附带建模自检');
  assert.ok(judged.data.modeling?.checks?.some(c => c.key === 'class:Wallet' && c.status === 'pass'));
  assert.equal(typeof judged.data.passed, 'number', '建模自检不应改变原有判题字段');

  const ordinary = await call('/api/judge', { code: 'print(0)', language: 'python', questionId: 'b01' });
  assert.equal(ordinary.status, 200, '普通题判题应返回 200');
  assert.equal(ordinary.data.modeling, undefined, '非建模题不应附建模自检');
  console.log(`面向对象建模静态分析回归通过：Python 15 组、C++ 18 组、C 4 组、建模判定正反例与 ${oopQuestions.length} 题×3 语言参考解全通过、提示词/技能/接线、服务端接口`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (child) child.kill();
  await new Promise(r => setTimeout(r, 300));
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
