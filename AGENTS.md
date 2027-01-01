# AGENTS.md

本文件为在 Code Judge 仓库中工作的编程代理（包括 GitHub Copilot cloud agent 与本地代理）提供约束与操作指引。

## 仓库概览

- 本地优先的在线判题与考试平台，支持 Python / C / C++ 三种语言。
- 服务端：`server/`（入口 `server/index.js`，路由 `server/routes/`）；前端：`public/`；数据：`data/`；回归脚本：`tools/`。
- 运行时配置集中在 `server/config.js`，禁止在模块里散落硬编码常量；新增可调参数须提供环境变量覆盖与范围校验。
- 题库共 1050 题 / 35 专题 / 8071 测试点。题目改动必须走 `tools/bank-expansion/*.mjs` 与 `tools/expand-bank-2027.mjs`，不要手工改 `data/questions.json` 的测试点与答案。

## 必须遵守

1. 修改接口、数据文件、测试脚本时，同步更新 `README.md`、`开发计划.md`、`tools/test-tiers.mjs`，并保证 `node tools/check-docs.js`、`node tools/check-harness.js` 通过。
2. 修改题库后运行相关 `check-bank-*.js`、`check-balance.js`，重新生成提示（`node tools/gen-hints.js`）并重签 `data/manifest.json`。
3. 新增测试脚本按影响面登记到 `tools/test-tiers.mjs`，脚本内不得包含真实密钥、账号或不可重复的随机断言。
4. 不要删除或改写 `.workbuddy/` 下的项目记录；不要提交 `data/tencent-map.key`、`data/cert*`、`*.key` 等敏感文件。
5. 保持三语言（Python / C / C++）标程与测试点同步，任何题库改动都要实际跑通三种语言。
6. 安全相关改动遵循 `SECURITY.md`，不要在日志或错误响应中泄露密钥、令牌或用户隐私。

## 常用命令

```bash
npm run check
node tools/test-tiers.mjs
node tools/check-docs.js
node tools/check-harness.js
node tools/check-bank-2027.js
node tools/check-encoding.js
node tools/check-balance.js
```

## 代理工作方式

- 先读相关模块与现有回归，再做最小必要修改；不要重写无关文件。
- 对不确定的产品取舍先在 Issue 或 PR 描述中说明假设与替代方案，不要静默改变用户可见行为。
- 提交 PR 时附上变更摘要、关联 Issue、执行的检查命令与结果。
