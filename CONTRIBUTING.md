# 参与贡献

感谢你关注 Code Judge！本项目以「本地优先、离线可用、可审计」为原则，欢迎提交 Issue 与 Pull Request。

## 开始之前

- 先搜索已有 Issue 与 Pull Request，避免重复。
- 安全问题请不要公开提交 Issue，按 [SECURITY.md](SECURITY.md) 私下报告。
- 功能建议请说明使用场景、痛点与可验收的标准；缺陷报告请尽量给出复现步骤、运行环境与日志。

## 本地开发

环境要求：Node.js 26 与 Python 3.13（具体版本以 `.nvmrc` 与 `.python-version` 为准）。

```bash
npm install
npm run build:vendor
npm run check
node server/index.js
```

- 运行参数集中在 `server/config.js`，优先用环境变量覆盖，不要新增硬编码常量与魔法数字。
- 前端运行时参数通过 `GET /api/config` 与页面注入的 `__CODEJUDGE_CONFIG__` 下发；离线或静态托管时回退默认值。
- 修改接口、数据文件或测试脚本时，同步更新 `README.md`、`开发计划.md` 与 `tools/test-tiers.mjs`，并运行 `node tools/check-docs.js`、`node tools/check-harness.js`。

## 提交 Pull Request

1. 从 `main` 切出主题清晰的分支，一个 PR 只做一件事。
2. 保持变更聚焦；涉及界面时附上桌面与移动端宽度的自查结果。
3. 在 PR 描述中关联 Issue，列出实际执行的检查命令与结果；不要只写「已测试」。
4. 新增测试脚本请放入 `tools/`，并按影响面登记到 `tools/test-tiers.mjs`（core / ui / env / diag）。
5. 等待 `Code Judge CI` 的必需检查通过；管理员可在紧急情况下直接修复，但需在 PR 中说明原因。

## 题库与专题规范

- 每个专题 30 题，题目存储在 `data/questions.json`，参考答案在 `data/solutions.json`，统一由 `tools/expand-bank-*.mjs` 写入并校验。
- 新题必须包含：题型、样例说明、输入输出格式、三语言参考答案、三级提示、版本哈希、6 个以上测试点（基础档与完整档分组独立权重）。
- 每题需同时通过 Python / C / C++ 三语言标程的全部测试点；新增专题后运行 `node tools/gen-hints.js` 并重签 `data/manifest.json`。
- 新增专题或调整难度后必须运行 `node tools/check-balance.js`（每专题四档难度均不少于 2 题、相邻分差不超过 10），并更新 `public/js/topic-groups.js`、`public/js/question-codes.js` 与规模统计。

## 代码风格与提交

- 使用项目现有风格：ESM、两空格缩进、单引号、分号；不要引入未说明的新依赖。
- 代码注释只解释「为什么」和约束，避免复述代码本身。
- 提交信息建议使用英文祈使句概括改动，正文说明变更动机、影响范围与验证方式。
