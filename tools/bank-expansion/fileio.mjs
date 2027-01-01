/**
 * 题库扩容 · 专题三：文件操作（30 题）
 *
 * 题目分三组存放：
 *   · fileio-basic.mjs  基础读写（7 题）
 *   · fileio-mid.mjs    进阶操作（10 题）
 *   · fileio-adv1/2     二进制、随机访问与综合（13 题）
 *
 * 字段约定同 stl.mjs / prefix.mjs：期望输出由 python 标程实跑生成，
 * 三语言标程必须通过全部测试点。
 */
import { BASIC } from './fileio-basic.mjs';
import { MID } from './fileio-mid.mjs';
import { ADV1 } from './fileio-adv1.mjs';
import { ADV2 } from './fileio-adv2.mjs';

export const TOPIC = {
  key: 'fileio',
  name: '文件操作',
  icon: '📁',
  level: '入门 → 进阶',
  description: '打开、读写、追加、随机定位、重命名与删除文件，处理文本、CSV、日志、配置与二进制记录。',
};

export const QUESTIONS = [...BASIC, ...MID, ...ADV1, ...ADV2];
