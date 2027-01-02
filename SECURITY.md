# 安全策略

## 支持的版本

最新发布版本（当前为 **v0.10.15**）与 `main` 分支接收安全修复；更早的版本不再单独维护。

## 报告漏洞

请**不要**在公开 Issue / PR 中披露未修复的漏洞。请使用 GitHub 的私密漏洞报告功能：

1. 打开本仓库的 **Security** 页签 → **Advisories** → **Report a vulnerability**；
2. 或在仓库页面点击 **Security → Report a vulnerability**（需要登录 GitHub）。

请尽量说明：

- 受影响的版本、部署方式（本机 / 局域网 / 容器）与操作系统；
- 复现步骤或最小验证代码（不要附真实学生数据、密钥或生产库）；
- 影响范围（认证绕过、越权、代码执行、数据泄露等）与已知的缓解方式。

我们会在确认后尽快修复，并在发布说明中致谢（如你希望匿名请注明）。请在修复发布前避免公开细节。

## 范围

以下问题在受理范围内：

- 服务端认证、会话、权限、限流与安全中心策略绕过；
- 判题沙箱逃逸、任意代码执行、越权读取服务器文件；
- 考试监考、投屏、作业与班级数据的越权访问；
- 桌面 / Android / 鸿蒙客户端与安装包的提权、更新或证书校验问题；
- 备份、导出、日志中的密钥或隐私数据泄露；
- 前端 XSS、CSRF、公式注入等可被远程任务触发的问题。

以下通常不在范围内：

- 需要本机管理员权限或物理接触设备的问题；
- 仅影响已停止维护的旧版本；
- 缺少实际影响的扫描器报告、理论性拒绝服务；
- 使用默认或弱管理员口令的实例（部署方应在首次启动时设置强口令）。

## 部署安全建议

- 首次启动时通过 `ADMIN_PASSWORD` 设置强口令，不要沿用自动生成口令的明文记录；
- 面向局域网启用 HTTPS（默认开启，TLS 1.2–1.3），不要把服务直接暴露到公网；建议在反向代理上另行配置 HSTS（如代理终止 TLS）；
- 生产环境保持 `PYEXAM_SEAL_STRICT=1`、`PYEXAM_VAULT_STRICT=1` 与默认安全响应头；不要关闭 CSP 或安全头；
- 仅在可信反向代理之后设置 `TRUST_PROXY=1`，否则保持默认直连取地址；
- 不要提交 `data/` 下的运行时数据、证书、`vault.key`、`pepper.key`、`.env*`；`vault.key` 与 `pepper.key` 需离线单独保管，丢失 `vault.key` 将无法解密已加密提交、备份与完整性清单；
- 自动备份与后台导出默认整包加密；不要用 `?encrypted=0` / `?decrypted=1` 长期关闭加密。迁移或导出备份时请连同 `vault.key` 一并离线保管，避免明文备份在第三方网盘留存；升级后首次启动会自动执行历史明文迁移（也可停服后运行 `node tools/migrate-plaintext.js`），请确认 `vault.key` 已备份再升级；
- 客户端令牌按要求保存在浏览器 `sessionStorage`，勾选「记住我」时会写入 `localStorage` —— 这是在不安全自签证书环境下仍可用的折中；请依赖 CSP、保持浏览器与扩展可信，共享设备上不要勾选记住我并主动退出登录；
- 移动端发布包必须使用 release keystore 签名（通过 `CODEJUDGE_KEYSTORE`、`CODEJUDGE_KEYSTORE_PASSWORD`、`CODEJUDGE_KEY_ALIAS`、`CODEJUDGE_KEY_PASSWORD` 注入），不要分发 debug 签名产物；
- 超级管理员建议在后台「安全中心」开启 TOTP 两步验证并离线保存一次性恢复码；轮换密钥请停服执行 `node tools/rotate-keys.js --vault --pepper` 并先备份 `data/` 与 `vault.key` / `pepper.key`；
- 数据留存：默认审计与管理事件保留 180 天、AI 会话保留 90 天（可用 `PYEXAM_AUDIT_KEEP_DAYS` / `PYEXAM_ADMIN_EVENT_KEEP_DAYS` / `PYEXAM_AI_CHAT_KEEP_DAYS` 调整）；如需更严格隐私，请下调留存天数并定期执行用户数据导出归档；
- 注销账号采用匿名化保留成绩（提交与考试记录保留归属，个人内容清除）；管理员代注销需 `ANONYMIZE` 确认词、原因与管理员密码；
- 离线工作台数据使用离线口令（PBKDF2 + AES-GCM）加密，口令不可找回，请提醒使用者在安全位置记录或接受清空本机数据的后果；
- Windows 桌面端的「记住我」令牌由系统 DPAPI 用户级加密存储，不要共享 Windows 账户或在共享设备上长期保留登录状态；
- 浏览器环境（非桌面端）的「记住我」令牌仍写入 `localStorage`；共享设备上不要勾选记住我并及时退出登录；
- 定期执行后台备份，并升级到最新发布版本与依赖；
- 容器部署时挂载独立数据卷，以非 root 用户（镜像默认 `node`）运行；
- 谨慎使用「记住我」：浏览器令牌保存在 `sessionStorage`（勾选记住我时额外写入 `localStorage`），在共享设备上使用后应主动退出登录；建议在托管环境中禁用浏览器扩展或仅使用受管浏览器。

## 供应链与仓库防护

- 仓库启用 Secret Scanning、Push Protection、Dependabot 告警与安全更新；
- 依赖更新经 CI（`Code Judge checks`）验证后方可合并；
- GitHub Actions 固定到提交 SHA，工作流默认只读权限。
