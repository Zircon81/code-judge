/**
 * 题面文本字段拆分回归（public/js/scan-draft.js）：
 *   ① 标准小标题拆分出六个字段与 tests
 *   ② Markdown 粗体、编号、井号、汉字间夹空格的小标题都能识别
 *   ③ 样例说明 / 建模要求并入 description 的规范标记块
 *   ④ 全角字母数字折叠为半角
 *   ⑤ 短首行作为标题，超长首行保留在描述里
 * 用法：node tools/check-scan-draft.js
 */
import assert from 'node:assert/strict';
import { draft } from '../public/js/scan-draft.js';

/* ① 标准格式 */
const base = draft('两数之和\n题目描述\n给定两个整数 a 和 b，计算它们的和。\n输入格式\n输入一行，包含两个整数 a、b，用空格分隔。\n输出格式\n输出一个整数，表示 a + b。\n数据范围\n−10⁹ ≤ a, b ≤ 10⁹。\n样例输入\n3 5\n样例输出\n8');
assert.equal(base.title, '两数之和');
assert.equal(base.description, '给定两个整数 a 和 b，计算它们的和。');
assert.equal(base.inputFormat, '输入一行，包含两个整数 a、b，用空格分隔。');
assert.equal(base.outputFormat, '输出一个整数，表示 a + b。');
assert.equal(base.limits, '−10⁹ ≤ a, b ≤ 10⁹。');
assert.equal(base.sampleInput, '3 5');
assert.equal(base.sampleOutput, '8');
assert.deepEqual(base.tests, [{ input: '3 5', expected: '8' }]);
assert.equal(base.published, false);
assert.ok(base.id.startsWith('scan'));

/* ② 各种小标题写法 */
const varied = draft('圆的面积\n**题目描述**\n给出半径 r，求圆的面积。\n1. 输入格式：输入一个整数 r。\n## 输出格式\n输出面积，保留两位小数。\n（3）数据范围\n1 ≤ r ≤ 100。\n题 目 描 述\n样例输入\n2\n样例输出\n12.57');
assert.equal(varied.description, '给出半径 r，求圆的面积。');
assert.equal(varied.inputFormat, '输入一个整数 r。');
assert.equal(varied.outputFormat, '输出面积，保留两位小数。');
assert.equal(varied.limits, '1 ≤ r ≤ 100。');
assert.equal(varied.sampleInput, '2');
assert.equal(varied.sampleOutput, '12.57');

/* ③ 样例说明 / 建模要求 */
const extras = draft('简单计算器\n题目描述\n计算 a op b。\n输入格式\n一行三个值。\n输出格式\n输出结果。\n数据范围\n1 ≤ a ≤ 10。\n样例输入\n3 + 5\n样例输出\n8\n样例说明\n加号表示相加。');
assert.equal(extras.sampleOutput, '8', '样例说明不得混入样例输出');
assert.equal(extras.description, '计算 a op b。\n\n**样例说明**：加号表示相加。');
const model = draft('托管钱包的可用余额\n**建模要求**：使用类与成员函数实现。\n题目描述\n维护每个账户余额。\n输入格式\n一行一个操作。\n输出格式\n输出余额。\n数据范围\n1 ≤ n ≤ 100。\n样例输入\n1 1 9\n样例输出\n9');
assert.ok(model.description.includes('**建模要求**：使用类与成员函数实现。'));

/* ④ 全角字母数字折叠 */
const wide = draft('每组都有成员\n题目描述\n分组计数。\n输入格式\n两个整数。\n输出格式\n输出方案数。\n数据范围\n１ ≤ ｎ ≤ １０５。\n样例输入\n３ ２\n样例输出\n６');
assert.equal(wide.sampleInput, '3 2');
assert.equal(wide.sampleOutput, '6');
assert.equal(wide.limits, '1 ≤ n ≤ 105。');

/* ⑤ 标题判定 */
const longHead = draft('给定一个长度为 n 的整数序列，要求计算所有子区间的元素之和，并按从小到大的顺序输出全部结果。\n输入格式\n第一行输入 n。\n输出格式\n输出结果。');
assert.equal(longHead.title, '', '超过 36 字的首行不能当作标题');
assert.ok(longHead.description.startsWith('给定一个长度为 n 的整数序列，要求计算所有子区间的元素之和'));
const hashTitle = draft('# 两数之和\n题目描述\n求和。\n输入格式\n两个整数。\n输出格式\n整数。');
assert.equal(hashTitle.title, '两数之和');

console.log('题面字段拆分回归通过：5 组共 21 项断言');
