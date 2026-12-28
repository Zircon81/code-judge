# 程序设计判题平台

局域网部署的在线判题与考试系统。内置题库 720 道、专题 24 个、测试点 6056 个，支持 Python、C、C++ 三种语言，覆盖练习、自测卷、真题卷、错题重练、作业与限时考试六类使用场景。

前端采用 ES Modules，后端基于 Node.js 原生 `http` 模块与手写 WebSocket。首次启动会安装项目依赖。

## 目录

**总览**

- [1 系统概述](#1-系统概述)
- [2 部署与运行](#2-部署与运行)
- [3 目录结构](#3-目录结构)
- [4 分层约定](#4-分层约定)

**契约**

- [5 接口规范](#5-接口规范)
- [6 账号与权限](#6-账号与权限)
- [7 客户端状态持久化](#7-客户端状态持久化)

**业务**

- [8 练习与考试](#8-练习与考试)
- [9 作业](#9-作业)
- [10 班级与名单](#10-班级与名单)

**安全与数据**

- [11 安全机制](#11-安全机制)
- [12 题库](#12-题库)

**执行与防护**

- [13 组卷与训练](#13-组卷与训练)
- [14 判题执行](#14-判题执行)
- [15 防护与资源限制](#15-防护与资源限制)

**工程**

- [16 测试](#16-测试)
- [17 集成说明](#17-集成说明)
- [18 实现约束](#18-实现约束)

**附录**

- [附录 A 环境变量](#附录-a-环境变量)
- [附录 B 与单文件版本的关系](#附录-b-与单文件版本的关系)
- [附录 C 术语表](#附录-c-术语表)
- [附录 D 文档维护约定](#附录-d-文档维护约定)

## 1 系统概述

### 1.1 功能范围

| 模块 | 能力 |
|:--|:--|
| 题库 | 24 个专题、720 道题、6056 个测试点，含公开样例与隐藏用例 |
| 判题 | 服务端真解释器 / 编译器执行，支持 Python、C、C++；断网时降级至浏览器内执行 |
| 练习 | 自由刷题、三级提示、参考答案、提交历史、笔记、收藏、性能画像 |
| 组卷 | 自测卷、真题卷、错题重练三类，支持专题均衡、难度配额、近期去重 |
| 考试 | 限时考试、全屏锁定、违规检测、自动收卷、成绩统计、试卷重判 |
| 作业 | 按班级或指定学生布置，独立完成度核算，截止提醒 |
| 班级 | 班级与成员管理，CSV 名单批量建号分班 |
| 后台 | 用户、题库、班级、作业、考试、排行榜、操作审计、系统状态 |
| 安全 | 信封加密、存储加密、审计哈希链、工作量证明、提交签名、水印溯源 |

学生端和管理后台均可点击页头的放大镜，或按 Ctrl + K（macOS 用 ⌘ + K）打开快速跳转。用方向键选中结果，Enter 打开，Esc 关闭。学生在练习时还可以按题号、题名或专题查找。考试期间关闭快速跳转，编辑代码时保留编辑器原有快捷键。

页面加载时按内容展示卡片、题面或列表占位，开启系统「减少动态效果」后占位不再闪动。登录后才加载完整编辑器，首次遇到公式时加载本地排版模块，提交历史接近可视区时才请求。后台按当前页面请求数据，自动刷新保留编辑和发布表单。新建考试留空开始时间表示验收通过后立即开考。

### 1.2 技术架构

| 层 | 实现 |
|:--|:--|
| 前端 | 原生 ES Modules，无框架、无构建步骤 |
| 编辑器 | 自研编辑器为主，CodeMirror 6 / Monaco 为可选适配层 |
| 后端 | Node.js 原生 `http`，路由与静态托管自行实现 |
| 实时通道 | 手写 WebSocket 握手与帧编解码，零依赖 |
| 数据存储 | JSON 文件（`data/`），支持按 mtime 失效的写入缓存 |
| 密码学 | Node.js `node:crypto`，RSA-2048、AES-256-GCM、ECDSA P-256、HMAC-SHA256、HKDF、scrypt |

### 1.3 判题路径

| 语言 | 服务端可用时 | 断网或服务端不可用时 |
|:--|:--|:--|
| Python | 服务端解释器执行，结果落库 | 浏览器内 Pyodide，比对公开样例 |
| C / C++ | 服务端编译执行（优先 Docker 容器，无容器时用 Windows 作业对象） | 浏览器内 Clang/LLD WASM 编译，WASI 执行公开样例 |

C/C++ 的浏览器内编译需首次加载约 100 MB 工具链，此后由浏览器缓存承担。该能力使 C/C++ 在无服务端环境下仍可自测公开样例，为本平台与常规在线判题系统的主要差异。

### 1.4 适用边界

以下边界由当前实现决定，不属于待办事项，跨出边界需修改架构而非调整配置。

| 项 | 现状 |
|:--|:--|
| 部署形态 | 单机单进程。`data/` 为唯一数据源，无集群、无共享存储、无读写分离 |
| 网络位置 | 面向本机与局域网。公网部署需另行配置反向代理、身份认证与限流，平台不内建 |
| 并发模型 | 判题与写盘各持一把进程内闸门；判题同时 2–8 个，同一用户同题串行。不提供任务分片或多节点调度 |
| 身份来源 | 账号由平台自建，不接入外部身份提供方，不支持单点登录 |
| 计费 | 不涉及支付通道，作业与考试不存在费用结算 |
| 数据规模 | 题库与班级规模面向单校单课程；全部题目常驻内存，无分页加载 |

以上边界同时决定了若干设计取舍：数据文件以整文件读写而非增量更新；缓存按 `mtime` 失效而非主动推送；备份以整站快照而非增量归档。

## 2 部署与运行

### 2.1 快速启动

Windows、Android 和鸿蒙客户端及 Windows 快捷方式可从 [客户端发行版](https://github.com/Zircon81/code-judge/releases/tag/v0.10.8) 获取。克隆后运行 `npm run clients` 可下载并校验四个文件，生成七个相对路径快捷方式。已有文件将保留。移动端内置原部署的 CA 公钥，独立站点需要为其自身证书重新构建客户端。鸿蒙包受签名配置限制。

也可以用 [GitHub Packages 容器](https://github.com/users/Zircon81/packages/container/package/code-judge) 运行本机服务，数据持久化到 Docker 卷：

```sh
docker run --rm -p 127.0.0.1:4567:4567 -v code-judge-data:/app/state ghcr.io/zircon81/code-judge:latest
```

容器提供 Python 服务端判题，C/C++ 可在浏览器运行公开样例。Windows 本地 AI 运行环境使用下方的源码启动方式。

Windows x64 需要本机 C/C++ 判题时，可运行 `npm run compiler` 从 MSYS2 下载并校验 UCRT64 编译器及其依赖。安装后重启服务。该命令保留现有工具链。

在 Windows x64 上安装 Node.js 22 或更高版本及 Python 3.12，克隆仓库后在项目目录运行：

```powershell
npm run local
```

启动器会安装缺失的 npm 依赖，打开 `http://127.0.0.1:4567/`，首次启动在终端显示新生成的管理员密码。题库和参考答案随仓库提供。用户、密钥和提交库由每个实例独立生成。`data/public-statistics.json` 是按提交汇总的历史统计，应用不会将它导入用户库。按 Ctrl+C 停止服务。

需要本地 AI 时，请先停止服务，再运行 `npm run local:ai`。首次安装需要联网、足够的内存及至少 25 GB 可用空间。脚本恢复模型、安装 Python 和 Node.js 依赖、下载推理引擎及中文语音模型，然后启动本机服务。已有模型会校验后复用。只下载权重可以运行 `npm run models`，例如 `npm run models -- qwen`。断开后重跑同一命令可复用已校验的分片。普通判题无需下载大模型。

七份权重共约 19.13 GB。脚本优先使用 [models-v1](https://github.com/Zircon81/code-judge/releases/tag/models-v1)，发行版尚未开放时从 Hugging Face 的固定版本下载。可用 `npm run models -- --upstream` 直接访问上游。模型来源和许可见 [模型说明](tools/local-ai/MODELS.md)。使用 DeepSeek 模型须遵守其许可第 5 条的使用限制。

双击 `start.bat` 打开菜单。按 1 使用局域网 HTTPS（默认 443），按 2 使用局域网 HTTP，按 3 使用本机 HTTPS，按 4 退出。按 5 检查环境，按 6 查看实例，按 7 重启服务，按 8 构建并安装鸿蒙客户端。5 秒内没有选择时按局域网 HTTPS 启动，服务就绪后自动打开本次启动的访问地址。

同网段设备通过 `https://<本机IP>:4567/` 访问。

### 2.2 启动参数

```bat
start.bat                 局域网 + HTTPS（默认）
start.bat local           仅本机可访问
start.bat http            明文 HTTP
start.bat local http      本机 + 明文
start.bat 8080            指定端口，其余保持默认
start.bat local nobrowser  本机 HTTPS，不打开浏览器
start.bat restart [端口]   重启本项目实例，沿用原来的模式、协议与端口
start.bat check           检查环境、AI 资源、客户端产物与端口，不启动服务
start.bat doctor          同 check，用于完整环境诊断
start.bat status          查询本项目的服务地址、进程号、运行时间并探测健康状态
start.bat ai              查看本地 AI 模型与运行资源
start.bat clients         查看桌面端、Android、鸿蒙客户端产物
start.bat harmony [install] 构建鸿蒙客户端；install 同时安装到已连接的 hdc 设备
start.bat /?              参数帮助
```

`start.ps1` 为带环境检查的启动脚本，逐项校验 Node 版本、Python、关键文件、端口占用与防火墙规则，硬性条件不满足时输出原因并退出。

```powershell
.\start.ps1              # 局域网 + HTTPS（默认）
.\start.ps1 -Local       # 仅本机
.\start.ps1 -NoHttps     # 明文 HTTP
.\start.ps1 -Port 4568   # 指定端口
.\start.ps1 -NoBrowser   # 不自动打开浏览器
```

直接运行服务：

```bash
npm start                                # 局域网 + HTTPS，端口 443
PORT=8080 npm start                      # 指定端口
HOST=local npm start                     # 仅本机
HTTPS=0 npm start                        # 明文
```

### 2.3 服务状态与停止

```bat
stop.bat status           查看实例并探测健康状态，不停止服务
stop.bat                  确认后停止单个实例，默认取消
stop.bat --port 8080      指定本项目的服务端口
stop.bat --all            确认后停止所有匹配实例
stop.bat --timeout 30     等待服务退出的最长时间（3–120 秒，默认 15）
stop.bat 8080 --force quiet
stop.bat /?
```

停止服务前请确认考试与判题任务已经结束。服务会停止接收新连接，关闭实时推送，并给当前请求最多 10 秒结束。停止脚本等待进程退出并复查端口。多实例时必须指定端口或显式使用 `--all`。`--force` 仅跳过确认，`quiet` 取消结束时的按键等待。非交互调用停止操作需要 `--force`。

Windows 服务启动后在当前用户的 `%LOCALAPPDATA%\CodeJudge\run` 下登记实例，按项目目录和数据目录分组。停止请求只发送给本次启动登记的实例。其他程序占用的端口不会被强行释放。更新前已启动的旧服务请在原窗口按 Ctrl+C 退出一次。

启动前会检查端口、运行环境、依赖与编辑器资源。正式启动时缺少依赖会尝试安装，检测到 Docker 已安装但未运行时会尝试启动 Docker Desktop。`check` / `doctor` 额外输出本地 AI 资源清单（Qwen3.5-9B、DeepSeek-Coder-V2、llama.cpp 引擎、PP-OCRv6、Whisper、Piper、语义检索与代码查重模型，共 12 项）和三类客户端产物（桌面端可执行文件、Android APK、鸿蒙签名 HAP）；环境检查模式不会安装依赖或启动 Docker。警告表示部分能力可能受限，最终判题环境以服务启动报告为准。

静态资源（HTML / JS / CSS / JSON / SVG 等）按文件大小与修改时间生成 ETag，支持 `If-None-Match` 返回 304，并在客户端声明 `Accept-Encoding: gzip` 时返回 gzip 压缩内容（按路径、大小、mtime 缓存压缩结果）；大于 1KB 的 JSON API 响应同样支持 gzip。鸿蒙客户端直接使用已校验证书的局域网 IP 加载平台，Web 组件启用 `darkMode(Auto)` 跟随系统深浅色，并在网络切换或加载失败时自动重新解析服务器地址后恢复连接。

`start.bat restart` 会先正常关闭匹配的本项目实例（沿用其访问模式、协议与端口），再重新启动；未发现实例时直接启动。`start.bat status` 与 `stop.bat status` 会以 3 秒超时探测本机 `/api/health`，显示 Node 版本、Python 版本、题库数量与隔离方式。`start.bat harmony install` 调用 `mobile/harmony/build-hap.ps1 -Install`，完成签名构建并通过 hdc 安装到已连接设备。

两个 BAT 文件采用 ASCII 和 CRLF，中文界面由 UTF-8 的 `tools/launcher.mjs` 输出。重定向时自动关闭颜色，也可指定 `--no-color`。退出码 0 表示正常完成或取消，1 表示运行失败，2 表示参数有误。`start.ps1` 仍使用带 BOM 的 UTF-8。

### 2.4 HTTPS 配置

局域网明文传输时，同网段设备可嗅探提交的代码与流量。启用 HTTPS：

```bat
start.bat lan https       局域网 + HTTPS
start.bat local https     本机 + HTTPS
```

```powershell
.\start.ps1 -Lan -Https
```

亦可通过环境变量启用：`HTTPS=1 HOST=lan npm start`。

### 2.5 证书体系

采用本地 CA + 服务器证书的两层结构。单一自签证书方案在每次 IP 变化重签时都会产生全新证书，导致用户已信任的证书立即失效。

| 产物 | 有效期 | 重新生成条件 |
|:--|:--|:--|
| `ca.cer` / `ca.pfx` | 10 年 | 仅首次启动生成 |
| `server.pfx` | 2 年 | 地址变化或临近过期时由 CA 重签 |

用户仅需安装一次 `ca.cer`。此后服务器证书重签不影响既有信任关系。

证书生成方式：

| 平台 | 实现 |
|:--|:--|
| Windows | .NET `CertificateRequest` 纯内存签发，不写入系统证书库 |
| Linux / macOS | `openssl req -x509` 与 `openssl x509 -req` 签服务器证书 |

服务器证书的 SAN 字段写入实际地址：`localhost`、`127.0.0.1` 及当时全部局域网 IP。

**安装根证书（仅一次）**

```powershell
certutil -addstore -user Root "data\certs\ca.cer"
```

亦可双击 `data\certs\ca.cer`，选择「安装证书 → 当前用户 → 受信任的根证书颁发机构」。安装后重启浏览器，访问 `https://<IP>:4567/` 不再出现警告。

**卸载根证书**

```powershell
certutil -delstore -user Root <CA 的 sha1 指纹>
```

`data\certs\ca.pfx` 含 CA 私钥，不得外发。持有者可签发任意域名证书并被本机信任。

**适用范围与限制**

| 项 | 说明 |
|:--|:--|
| 签发范围 | 仅本机签发，不提供 ACME / Let's Encrypt（需公网域名） |
| 证书与 IP | 证书不随 IP 变化，换网络后首次启动会重签，表现为启动延迟数秒 |
| 私钥保护 | `server.pfx` 使用固定口令，仅用于本机回环与局域网，不作为机密数据对待 |

### 2.6 局域网部署

```bat
start.bat lan
```

启动后输出全部可用入口：

```
  本机     http://127.0.0.1:4567/
  局域网   http://172.29.44.109:4567/
```

其他设备使用局域网地址访问。`start.ps1 -Lan` 会尝试自动添加防火墙入站规则（需管理员权限），无权限时输出可直接粘贴执行的命令。

### 2.7 环境依赖

| 依赖 | 版本要求 | 缺失时的行为 |
|:--|:--|:--|
| Node.js | 支持 `node:sqlite` 的版本为佳 | 使用 JSON 存储提交历史 |
| Python | 3.8 及以上 | 服务端判题降级为浏览器内执行 |
| Docker + 判题镜像 | 可选 | C/C++ 仅可在浏览器内运行公开样例 |
| puppeteer | 仅测试需要 | `npm run verify` 与全部 `check-*.js` 不可运行 |

启动时会打印探测到的 Python 版本与隔离方式。

```bash
PORT=8080 npm start      # 指定端口
npm run verify           # 端到端验证
node tools/smoke.js      # 仅验证后端接口
```

`npm run verify` 启动服务并驱动真实浏览器执行完整流程，不作为运行时依赖。puppeteer 优先使用本目录安装的版本，未安装时借用同级 `portfolio-server/node_modules`。

## 3 目录结构

### 3.1 源码布局

```
code-judge/
├── server/                 后端：86 个模块（含 routes/ 下 17 个路由模块）
│   ├── index.js            HTTP 服务：静态托管、启动探测、共享中间件与 API 路由装配
│   ├── routes/             API 领域路由：system / ai / exam / questions / judge / learning 与 admin 子域（17 个模块，经 $ctx 注入共享依赖）
│   ├── runtime.js          语言运行时抽象（解释 / 编译，容器与进程内两条路径）
│   ├── docker.js           容器执行：探测 daemon、固定隔离参数、超时与清理
│   ├── sandbox.py          进程内沙箱：audit hook + 文件访问白名单
│   ├── judge.js            判题编排：逐测试点执行、输出比对、MLE/TLE 判定
│   ├── judge-jobs.js       判题任务队列：排队、进度上报
│   ├── tests-gen.js        测试点输入按规则生成（大用例不落盘）
│   ├── limits.js           超时 / 内存 / 输出长度的唯一来源
│   ├── gate.js             并发闸门（判题、写盘各一把）
│   ├── store.js            题库与记录读写（原子写 + 写锁 + 按 mtime 失效）+ 草稿
│   ├── submissions-db.js   提交历史的 SQLite 后端与 JSON 迁移
│   ├── exam.js             考试：发布、状态判定、交卷、成绩、违规记录
│   ├── assignment.js       作业：发布、动态名单展开、作答记录、完成度
│   ├── class.js            班级：增删改、成员、按班展开
│   ├── roster.js           学生名单：CSV 解析/生成、导入建号建班
│   ├── reminder.js         作业截止定时扫描（每分钟一轮）
│   ├── review.js           错题错因与间隔复习调度
│   ├── study-report.js     学情报告生成
│   ├── leaderboard.js      排行榜聚合
│   ├── paper.js            组卷引擎：专题均衡、难度配额、近期去重、薄弱加权
│   ├── papers.js           卷子存档读写
│   ├── difficulty.js       难度评估：百分制校准与三档映射
│   ├── difficulty-calibration.js  难度校准：真实通过率证据、收缩估计与均衡约束
│   ├── notes.js            笔记与个人题解
│   ├── favorites.js        题目收藏
│   ├── auth.js             账号、令牌、限速、设备会话、scrypt + pepper
│   ├── ws.js               WebSocket：手写握手与帧编解码
│   ├── cert.js             本地 CA 与服务器证书签发
│   ├── seal.js             信封加密：RSA 握手、AES-GCM 会话、哈希链
│   ├── vault.js            静态存储加密：密钥管理、源码落盘加解密、HKDF 派生
│   ├── signing.js          提交签名：ECDSA P-256 密钥、签名与验证
│   ├── pow.js              工作量证明：挖矿与难度校验
│   ├── integrity.js        数据文件完整性清单与 HMAC 签名
│   ├── watermark.js        零宽字符水印：嵌入、提取、反查
│   ├── trace.js            题目访问留痕：合并降噪、按题查人
│   ├── audit.js            操作审计：写操作留痕 + HMAC 哈希链 + PoW
│   ├── backup.js           备份与整站恢复：快照生成、完整性校验、恢复落盘
│   ├── recovery.js         在线恢复协调：阶段推进、写闸门、缓存重载钩子
│   ├── notify-pref.js      通知偏好持久化（按用户）
│   ├── ai-context.js       预置平台背景与回答强度档位
│   ├── chat.js             AI 工作台会话：多轮、话题类型、话题引用、上下文包、流式与配额
│   ├── ai-context-pack.js  AI 工作台上下文包：页面字段清洗、自动读取项预览与预算裁剪
│   ├── ai-providers.js     外部 API 服务商（OpenAI 兼容）：密钥加密、模型拉取与流式调用
│   ├── ai-memory.js        AI 记忆与偏好：偏好校验、长期记忆条目、对话提炼与自动提炼
│   ├── ai-landing.js       命题落地：参考解与测试点沙箱校验、存为未发布题库草稿、校对修订写回原题
│   ├── question-draft.js   命题解析：原创命题与题面校对 Markdown 转结构化字段、差异对比
│   ├── file-input.js       多格式文件输入：文本 / 代码 / PDF / Word / Excel / PPT / ODT / EPUB / RTF / Jupyter 解析与预处理
│   ├── ai-usage.js         AI 用量统计与双周期配额
│   ├── ai-dashboard.js     AI 调用与评测看板：用量聚合、请求质量（成功率/耗时/慢请求）、tools/eval 报告合并、预警提示
│   ├── ai-eval-batches.js  评测批次归档：独立数据文件、任务中心后置归档、旧报告导入、批次对比与 CSV/JSON 导出
│   ├── offline-sync.js     离线工作台云同步：按用户保存加密快照、revision 乐观并发、冲突返回 409 + 当前快照
│   ├── ai-teaching.js      教师侧 AI：考试学情文字版、班级分层作业/评分细则
│   ├── knowledge-seed.js   知识库预置资料（平台规则、语言要点、专题路线等）
│   └── user-settings.js    界面设置持久化（按用户）
├── public/
│   ├── index.html          主页面（含免责声明闸门、登录闸门、交卷确认、等待遮罩）
│   ├── admin.html          管理后台
│   ├── css/
│   │   ├── base.css        布局、卡片、按钮、页头页脚、分栏与拖动条
│   │   ├── editor.css      编辑器三层叠加、工具栏、底栏、骨架屏
│   │   └── ai-studio.css   AI 工作台全屏对话布局与消息样式
│   ├── js/                 前端 58 个模块
│   │   ├── config.js       常量、关键字表、补全候选
│   │   ├── state.js        应用状态 + 本地持久化
│   │   ├── api.js          后端调用（纯数据层，不操作 DOM）
│   │   ├── settings.js     用户设置：服务端权威 + 本地缓存 + 变更订阅
│   │   ├── terms.js        免责声明闸门（正文取自 site-info.js 的弹窗内容）
│   │   ├── site-info.js    页脚「使用帮助 / 免责声明」弹窗、条款正文与版本号
│   │   ├── theme.js        主题切换
│   │   ├── format.js       时间与数值格式化
│   │   ├── md.js           轻量 Markdown 与 Unicode 数学排版
│   ├── scan-draft.js   题面文本字段拆分（批量识题与文档导入共用）
│   ├── conversation.js AI 多轮对话面板（历史会话、引用、模型与参数；旧入口已隐藏）
│   ├── ai-studio.js    AI 工作台：全屏多轮对话、话题类型、引用话题、自动上下文与资料/记忆面板
│   ├── teacher-doc.js  教师教学文档：教案 / 学情 / 作业 / 评分细则导出为可打印 HTML
│   ├── admin-knowledge.js 管理后台独立知识库视图：资料管理、版本 / 撤回、知识问答
│   ├── offline-workspace.js  离线工作台草稿仓库：多草稿、模板、导入拖放、自动保存、复制与旧数据迁移
│   ├── offline-study.js    离线页签、速查手册与自测 2.0（错题本 / 收藏 / 答题卡 / 手动计时 / 会话恢复）
│   ├── offline-store.js    离线数据仓库模型、快照与三方合并（草稿 / 自测 / 记忆卡）、指纹与冲突记录
│   ├── offline-data.js     离线静态数据：代码模板、12 主题速查手册、56 题自测库、48 张记忆卡
│   ├── offline-cards.js    离线记忆卡：间隔复习（不熟 / 一般 / 熟练）、浏览搜索与学习历史
│   ├── offline-sync.js     离线「数据与同步」：登录令牌云同步、冲突策略、备份导入导出与本机清理
│   │   ├── editor.js       自研编辑器：着色、行号、缩进、补全
│   │   ├── editor-cm.js    CodeMirror 6 适配层
│   │   ├── editor-monaco.js Monaco 适配层
│   │   ├── runner.js       浏览器内执行器：Pyodide、Clang/WASI
│   │   ├── judge.js        判题编排：服务端优先，失败时按语言降级
│   │   ├── exam-guard.js   考试违规检测：切屏、退出全屏、多标签页、快捷键
│   │   ├── seal.js         浏览器端信封：握手、AES-GCM 加解密
│   │   ├── realtime.js     WebSocket 客户端：断线重连、消息分发
│   │   ├── notify.js       通知中心：分级、去重、静默、偏好同步
│   │   ├── notify-ui.js    通知面板渲染
│   │   ├── learning-report.js 个人学情报告渲染
│   │   ├── ui.js           渲染层
│   │   └── main.js         装配与事件绑定
│   ├── vendor/             编辑器与排版库打包产物
│   │   ├── katex.js        KaTeX 数学排版（264 KB）
│   │   └── katex/          KaTeX 样式与字体（60 个字体文件）
│   ├── data/
│   │   └── topics.json     专题元信息
│   └── favicon.svg         标签页图标
├── vendor/
│   ├── codemirror-entry.js CodeMirror 打包入口
│   └── monaco-entry.js     Monaco 打包入口
├── tools/
│   ├── run-tests.mjs       统一测试入口
│   ├── test-tiers.mjs      用例分级（core / ui / env / diag）
│   ├── verify.js           端到端冒烟
│   ├── build-bank.js       题库构建
│   ├── reset-password.js   管理员口令重置
│   ├── calibrate-difficulty.js  按真实通过率校准题目难度（默认只读）
│   ├── build-mm-import-eval.js  生成多模态导入评测集（截图与期望字段）
│   ├── eval-mm-import.js   多模态导入评测（OCR + 字段拆分准确率）
│   ├── eval-ai-tutor.js    助教提示词质量基准（规则评分）
│   ├── eval-rag.js         本地知识库检索评测（Recall@5）
│   └── check-*.js          251 个专项检查
└── data/
    ├── questions.json      服务端题库及完整判题用例
    ├── bank/               题库源码
    └── ...
```

### 3.2 运行时数据文件

| 文件 | 内容 | 加密状态 |
|:--|:--|:--|
| `users.json` | 账号、口令哈希、会话列表、签名密钥对 | 口令 scrypt 哈希；签名私钥 vault 加密 |
| `submissions.json` / `submissions.sqlite` | 提交记录 | 源码字段 vault 加密 |
| `assignments.json` | 作业与作答记录 | 源码字段 vault 加密 |
| `classes.json` | 班级与成员 | 否 |
| `exams.json` | 考试与作答记录 | 作答源码字段 vault 加密；其余字段不加密 |
| `papers.json` | 卷子存档 | 否 |
| `drafts.json` | 服务端草稿 | `code` 与 `stdin` 字段 vault 加密 |
| `notes.json` / `notes.sqlite` | 笔记与个人题解 | `note` 与 `solution` 字段 vault 加密 |
| `notify-prefs.json` | 通知偏好（按 userId） | 否 |
| `user-settings.json` | 界面设置（主题、字号、分栏等，按 userId） | 否 |
| `audit.json` | 操作审计（HMAC 哈希链 + PoW） | 否 |
| `access.json` | 题目访问留痕 | 否 |
| `reminders.json` | 作业提醒已发标记 | 否 |
| `manifest.json` | 数据文件完整性清单（题库 sha256 + HMAC 签名） | — |
| `difficulty-calibration.json` | 难度校准记录（最近 20 次，含证据与调整明细） | 否 |
| `ai-chats.json` | AI 多轮对话会话（含摘要、置顶、会话参数；超 30 天归档到 `archive/ai-chats.json`） | 标题与消息正文 vault 加密 |
| `ai-usage.json` | AI 用量统计（最近 31 天，按日/用户/任务/模型；个人 API 调用标记 `personal` 且不计配额） | 否 |
| `ai-eval-batches.json` | AI 评测批次归档（版本 1；时间、来源、类型、名称、模型、用例数、均分、达标率、平均耗时，最多 100 批） | 否 |
| `offline-sync.json` | 离线工作台云同步（版本 1；按用户保存一份快照：revision、更新时间、设备标识、体积与密文 payload，单用户 ≤3 MB） | payload 经 vault 加密 |
| `ai-user-keys.json` | 用户个人 API 配置（服务商、Base URL、模型列表、默认模型与开关） | API Key 经 vault 加密 |
| `ai-memory.json` | 用户 AI 记忆与偏好（开关、回答偏好、长期记忆条目及来源） | 偏好与条目正文经 vault 加密 |
| `knowledge-seeds.json` | 知识库预置资料的版本与被删除标记 | 否 |
| `solutions.json` | 参考答案 | 否 |
| `pepper.key` | 口令 pepper（600 权限） | — |
| `session.key` | 会话令牌签名密钥 | — |
| `seal-key.json` | 信封加密 RSA 密钥对（600 权限） | — |
| `vault.key` | 静态存储 AES 密钥（600 权限） | — |

`vault.key` 与 `pepper.key` 丢失后，已加密数据与既有口令均不可恢复，备份时必须一并保存。

`exams.json` 在发布时锁定题面、分值、完整测试用例与判题参数。开考前增删题目时，保留已选题目的既有版本并锁定新增题目；已发布的考试沿用发布时的题库引用，不受题库后续修改影响。

正式考试的作答写入 `exams.json` 的 `answers`，不写入提交历史；练习与自测卷的提交写入 `submissions`。

## 4 分层约定

| 层 | 文件 | 允许职责 | 禁止职责 |
|:--|:--|:--|:--|
| 数据 | `config.js` | 定义常量 | 产生副作用、读 DOM |
| 状态 | `state.js` | 读写内存状态、持久化 | 发请求、操作 DOM |
| 接口 | `api.js` | 发 HTTP 请求、解析响应 | 提示用户、修改全局 UI |
| 设置 | `settings.js` | 读写用户设置、与服务端同步 | 业务判断、渲染 |
| 执行 | `runner.js` / `judge.js` | 执行代码、比对输出 | 渲染结果 |
| 视图 | `ui.js` | 将数据渲染到 DOM | 业务判断、发请求 |
| 装配 | `main.js` | 串联各层、绑定事件 | 实现具体算法 |

`ui.js` 中出现 `fetch`、`api.js` 中出现 `document`、`main.js` 中出现具体算法实现，均视为层次越界。

依赖方向为单向，不允许反向引用：

```
main.js  →  ui.js / judge.js / exam-guard.js  →  api.js  →  state.js  →  config.js
   ↘  settings.js  →  api.js
   ↘  theme.js     →  settings.js
```

反向引用的两个典型后果：

| 反向引用 | 后果 |
|:--|:--|
| `api.js` 引用 `ui.js` | 请求层与渲染层耦合，接口超时提示无法复用，单元测试需要 DOM |
| `state.js` 引用 `api.js` | 模块导入即产生网络请求，页面初始化顺序不可控 |

越界的判定方式为静态扫描：`tools/selftest.js` 检查各层文件的导入语句，出现禁止方向的导入即报错。

各层的修改代价不同，是分层的主要收益：

| 层 | 变更频率 | 变更影响范围 |
|:--|:--|:--|
| `config.js` | 低 | 全站常量，改动需回归全部用例 |
| `state.js` | 中 | 状态结构变更影响所有读取方 |
| `api.js` | 中 | 接口契约变更影响后端与调用方 |
| `ui.js` | 高 | 渲染逻辑，仅影响对应视图 |
| `main.js` | 高 | 事件绑定，仅影响对应交互 |

## 5 接口规范

### 5.1 公共接口

按功能域分组。除标注外均需登录，未登录返回 401。

**服务状态**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/health` | 服务状态、Python 版本、题目数、隔离方式，免登录 |
| GET | `/api/languages` | 当前可用语言及各自运行环境是否就绪 |
| GET | `/api/mode` | 当前模式（`practice` / `exam`），按用户裁剪，裁剪规则见 5.3 |

**账号**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| POST | `/api/auth/register` | 注册；可选邀请码，可预置账号等级 |
| POST | `/api/auth/login` | 登录，返回令牌 |
| POST | `/api/auth/logout` | 登出，作废当前会话 |
| GET | `/api/auth/me` | 当前账号信息与所属班级 |
| PATCH | `/api/auth/nickname` | 修改昵称 |
| POST | `/api/auth/password` | 修改口令 |
| GET | `/api/auth/sessions` | 在线设备列表 |
| POST | `/api/auth/sessions/:shortId` | 下线指定设备 |

**题库与判题**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/questions` | 全部题目；考试期间收窄至题单，隐藏测试点 |
| GET | `/api/questions/:id` | 单题 |
| POST | `/api/run` | `{ code, stdin }`，试运行，不落库 |
| POST | `/api/judge` | `{ code, questionId, language }`，逐点判题并落库；结果与记录带 `questionVersion` |
| GET | `/api/judge/progress/:id` | 判题任务进度（排队、编译、逐点执行） |
| GET | `/api/solution/:id` | 参考答案；考试期间返回 403 |
| GET | `/api/stats` | 每题历史最好成绩汇总 |

**提交记录**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/submissions?limit=20` | 历史列表，不含源码，仅带 `hasCode` 标记 |
| GET | `/api/submissions/:id` | 单条记录，含源码 |
| DELETE | `/api/submissions/:id` | 删除记录，源码一并删除 |

**练习辅助**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/drafts` | 当前用户的服务端草稿 |
| POST | `/api/drafts` | `{ questionId, lang, code, stdin }`，写入草稿 |
| GET | `/api/notes` | 笔记与个人题解 |
| GET | `/api/favorites` | 收藏列表 |
| GET | `/api/heatmap` | 近 365 天提交热力图与汇总指标，见 8.8 |
| GET | `/api/mistakes` | 错题本，按错因与复习状态筛选 |
| GET | `/api/mistakes/:id` | 单条错题详情与复习记录 |

**组卷**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| POST | `/api/practice/paper` | 组卷：自测卷、真题卷、错题重练 |
| POST | `/api/practice/replace` | 替换卷内某题，其余题目与已完成结果不变 |
| POST | `/api/practice/save` | 保存卷子供后续继续 |
| GET | `/api/practice/saved` | 已保存的卷子列表 |
| POST | `/api/practice/profile` | 性能画像：同一份代码运行全部测试点并按规模出耗时 |

**考试**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/exam/list` | 考试列表 |
| POST | `/api/exam/start` | 管理员发布 |
| POST | `/api/exam/end` | 管理员收卷 |
| POST | `/api/exam/finish` | 学生交卷，返回成绩摘要 |
| GET | `/api/exam/result` | 当前用户成绩 |
| GET | `/api/exam/history?page=&size=` | 本人参加过的考试，分页；附 `summary` 汇总，见 8.10 |
| POST | `/api/exam/violation` | 上报违规（切屏、退出全屏、多标签页） |

**作业与班级**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/assignments` | 当前用户的作业列表，按角色裁剪；每项带 `progress`（含 `solvedAt`）与 `submittedAt`，见 9.6 |
| GET | `/api/assignments/:id` | 作业详情与本人完成情况 |
| POST | `/api/assignments/:id/submit` | 标记已交，不影响得分 |
| GET | `/api/leaderboard?classId=` | 排行榜；`classId` 指定班级范围，学生仅可查看本班 |

**用户设置与通知**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/user/settings` | 当前用户界面设置 |
| POST | `/api/user/settings` | 合并保存，仅覆盖提交的键 |
| GET | `/api/notify/pref` | 当前用户通知偏好 |
| POST | `/api/notify/pref` | 保存通知偏好 |
| GET | `/api/daily` | 每日一题：当日题目、我的作答、最近 7 天、连续完成天数，见 8.9 |

**信封加密**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/crypto/pubkey` | RSA 公钥，免登录 |
| POST | `/api/crypto/handshake` | 用公钥包裹会话密钥 |
| POST | `/api/crypto/bye` | 作废会话密钥 |

**本地 AI 与知识库**

模型在本机推理，不调用云端服务；正式考试期间学生端请求由服务端拒绝（403）。

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| POST | `/api/tutor` | 本地助教。`task`：`free`（自由对话）、`hint` / `debug` / `cost` / `test` / `explain` / `review` / `quiz` / `learn`（学生）；`proof` / `rubric` / `lesson` / `report` / `assignment` / `draft`（管理员）；`complete` / `refactor` / `translate`（代码）；`photo` / `handwriting` / `screenshot` / `ocr`（视觉）；`generate` / `mark`（管理员）。文本 `material` 不超过 4000 字；可选 `strength`（`light` / `standard` / `deep`）与 `model`（受角色限制）；`stream: true` 时文本任务以 SSE 输出 `delta` / `done` / `error` |
| POST | `/api/tutor-validate` | 出题验收：两份不同的 Python 程序与 2～12 组测试，参考解须全通过、错误解至少一次答案错误；仅管理员 |
| GET | `/api/tutor-status` | 模型状态：驻留模型、处理中、排队、各模型预热情况；模型目录 `catalog`（按角色过滤：学生只见允许的模型，当前用户已配置的个人 API 模型也会加入）与配额 `quota`、个人 API 状态 `personal` |
| POST | `/api/p1` | 本地教学工具。`task`：`mastery`（知识追踪）、`voice`（中文朗读）、`speech`（录音转写，`precision=turbo` 用高精度模型）、`document`（PDF/DOCX 提取）、`structure`（题面结构化）、`anomaly`（同场考情异常）、`exams`（考试清单）。考试结构、异常分析、文档与非管理员其他管理项受限 |
| POST | `/api/knowledge` | 本地知识库。`task`：`list` / `get` / `add` / `remove` / `withdraw` / `restore` / `versions` / `version` / `rollback` / `ask`；共享资料（仅管理员）支持 `term`（学期标签 ≤40 字）与 `scope`（`school` 全校共享，默认；`classes` + `classIds` 指定有效班级）；`add` 带 `id` 更新时版本递增并保留最多 8 个历史快照（仅调整元数据复用原索引）；`withdraw` / `restore` 撤回与恢复共享资料，`versions` / `version` 查看版本记录，`rollback` 按历史版本生成新版本；学生仅可见全校或本人所在班级的有效共享资料，已撤回资料仅管理员可管理；`add` 可提交正文或 PDF/DOCX（`file` + `format`）；`ask` 支持 `scope`、`documentId`、`searchOnly` 与 `history`（追问检索用）；首次访问自动写入预置资料（`seed: true`，被管理员删除的不恢复） |
| POST | `/api/chat` | AI 多轮对话。`action`：`list`（可传 `archived: true` 读取已归档话题）/ `get` / `context` / `ask` / `branch` / `pin` / `archive`（`archived: true|false` 归档或恢复，归档会取消置顶，继续发消息自动恢复）/ `title`（按首轮问答智能生成话题标题，返回 `titleSource: "auto"`）/ `compress`（`keep` 指定保留最近条数，默认 8；把较早消息并入滚动摘要）/ `uncompress`（清除摘要与摘要计数）/ `bookmark`（`id` + `messageId` + `bookmarked`，收藏 / 取消收藏单条消息，返回最新 `bookmarks`）/ `bookmarks`（列出本人全部收藏消息，含话题标题、任务类型、文本摘录与时间）/ `search`（`query` 1～60 字，在本人话题标题与消息正文中全文检索，返回命中话题与片段、`archived` 状态，标题命中优先）/ `rename`（手动改名后 `titleSource: "manual"`，不再被自动命名覆盖）/ `remove` / `summary-mode`（`id` + `summaryOnly`，持久化旧附件仅保留摘要选项，默认 true）/ `file-summary`（`id` + `messageId` + `fileIndex` + `op`：`edit` 人工编辑摘要（`summary` 1～300 字）或 `regenerate` 重新生成单附件摘要；返回更新后的 `chat`，失败保留原文并回退原文摘录）；`get` / `ask` 返回的话题带 `bookmarks`（消息 id 数组），列表项带 `bookmarkCount`；`ask` 带 `chatId`（续聊）、`task`（文本 / 视觉 / OCR / 找题 / 画像 / 知识库 / 任务中心）、`text`、`strength`、`model`、`temperature`、`maxTokens`、`quoteId`（引用同会话消息）、`refs`（引用其他话题）、`page`（当前页面白名单字段）、`include`（自动上下文白名单）、`image`、`files`（最多 3 个文件，每项 `{ name, format, data }`，`data` 为 base64，单个 ≤ 6 MB；支持文本、代码、Markdown、CSV/TSV、JSON/YAML/XML/HTML、PDF、DOCX、XLSX、PPTX、ODT、EPUB、RTF、Jupyter 等）、`useKnowledge`、`fields` / `models` / `file` / `format`（任务中心）、`summaryOnly`（旧附件是否仅带入摘要；默认沿用话题设置 `true`；为 `false` 时摘要后附带原文摘录）、`regenerateOf` 或 `editFromId`；`context` 返回当前页面可自动读取的上下文项预览。回答消息的 `ctx.contextUsage` 给出本轮上下文用量（`used` / `limit` / `budget` / `percent` 及 `prompt` / `history` / `summary` / `answer` 分项），用户消息的 `files` 记录附件名称、格式、字数与是否截取 |
| POST | `/api/chat-stream` | 工作台对话的流式版本（SSE：`start` / `progress` / `delta` / `done` / `error`）；请求体同 `/api/chat` 的 `ask`；任务中心首轮通过 `progress` 推送进度；连接断开时服务端保留已生成片段并以 `stopped: true` 存储 |
| GET | `/api/ai-memory` | 读取当前用户的 AI 记忆与偏好：开关（`enabled` / `autoRead` / `autoExtract`）、回答偏好（`style` / `language` / `codeLanguage` / `custom`）、长期记忆条目与上限 |
| POST | `/api/ai-memory` | 保存记忆与偏好：`save`（`enabled`、`autoRead`、`autoExtract`、`preferences`、`add` / `update` / `remove` / `clear` / `import` 与 `source`）；`extract`（`text` 为对话片段，返回不超过 5 条候选 `candidates`，由用户勾选后再 `import` 保存） |
| POST | `/api/ai-prompts` | 提示词工作台（仅管理员）。`action`：`list`（任务目录与默认/覆盖指令）、`preview`（按材料渲染完整提示词并估算 Token）、`test`（试跑一次）；可传 `override` 模拟未保存的指令 |
| POST | `/api/ai-landing` | 命题落地（仅管理员）。`action`：`parse`（把原创命题 / 题面校对结果解析为结构化字段，附专题列表；`task: "draft" \| "proof"`）、`tests`（按题面生成参考解 / 错误解 / 测试点并在判题沙箱逐个验证，通过后返回 30 分钟有效的 `token`）、`save`（用 `token` 以未发布草稿写入题库，`overrides` 可改标题 / 专题 / 章节 / 难度 / 分值；重算 `version` 并重签清单，记审计 `question.ai.save`）、`proof-preview`（`questionId` + 校对结果：解析修订后的完整题面并返回逐字段差异与 `token`）、`proof-apply`（用 `token` 写回标题 / 描述 / 输入输出格式 / 范围说明 / 提示，不改测试点、样例与模板；记审计 `question.ai.applyProof`） |
| POST | `/api/question-ai` | 题库语义搜索：`queries` 为 1～500 字的字符串数组，学生每次 1 条、管理员最多 32 条 |

### 5.2 管理端接口

本节按功能域列出主要端点。完整路由以 `server/index.js` 的分发逻辑为准，新增端点后应同步本表。

**账号与权限**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/admin/users` | 用户列表 |
| PATCH | `/api/admin/users/:id` | 修改昵称或角色 |
| POST | `/api/admin/users/bulk` | 批量修改角色 |
| POST | `/api/admin/users/bulk-delete` | 批量删除 |
| POST | `/api/admin/users/:id/password` | 重置口令 |
| DELETE | `/api/admin/users/:id` | 删除用户 |

**题库与参考解**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/admin/questions` | 题库全量（含未上架与完整测试点） |
| POST | `/api/admin/questions/:id/validate` | 验收后保存题目（`save: true` 时写入） |
| POST | `/api/admin/questions/validate-bulk-publish` | 批量上架前的整体验收 |
| POST | `/api/admin/questions/bulk-publish` | 批量上架 |
| POST | `/api/admin/questions/import` | 批量导入 |
| GET | `/api/admin/questions/export` | 导出题库 JSON |
| PUT | `/api/admin/solutions/:id` | 保存参考答案 |
| GET | `/api/admin/question-stats` | 每题通过率与引用计数 |

**考试与成绩**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/admin/exams/:id` | 考试详情（含作答记录、结算与重判历史） |
| POST | `/api/admin/exams/validate-publish` | 发布前的整卷验收 |
| GET | `/api/admin/exams/:id/results` | 全体成绩与重判记录 |
| GET | `/api/admin/exams/:id/export` | 导出全班成绩 CSV |
| POST | `/api/admin/exams/:id/rejudge` | 重判（body 带 `preview: true` 时只预览不写盘） |
| GET | `/api/admin/judge-jobs/:id` | 判题任务进度与结果 |
| GET | `/api/admin/judge-status` | 运行中与排队中的判题任务数量 |
| GET | `/api/admin/leaderboard` | 排行榜聚合，可按班级筛选 |
| GET | `/api/admin/submissions` | 全站提交记录，支持按用户、题目、结果与分页筛选 |
| GET | `/api/admin/submissions/:id/verify` | 单条提交验签 |

**作业与班级**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET/POST | `/api/admin/assignments` | 作业列表 / 发布 |
| GET/PATCH/DELETE | `/api/admin/assignments/:id` | 详情（含全班进度与结算记录）/ 修改 / 删除 |
| POST | `/api/admin/assignments/:id/settle` | 结算：冻结应交名单、题单与完成情况 |
| GET | `/api/admin/assignments/:id/export-classes` | 按班级导出成绩 CSV；`?settlement=latest` 按结算留档导出 |
| GET/POST | `/api/admin/classes` | 班级列表 / 新建 |
| PATCH/DELETE | `/api/admin/classes/:id` | 改名 / 删除 |
| POST | `/api/admin/classes/:id/members` | `{ ids, mode }`，`mode` 取 `add` 或 `remove` |
| GET | `/api/admin/classes/:id/analytics` | 班级学情：专题掌握度、学生进度、薄弱专题 |
| GET | `/api/admin/classes/import-template` | 名单模板 CSV |
| GET | `/api/admin/classes/export` | 班级名单 CSV |
| POST | `/api/admin/classes/import-roster` | 按名单批量建号并分班 |

**运维与审计**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/admin/overview` | 概览数据：题库规模、用户数、7 天趋势、班级统计 |
| GET | `/api/admin/system` | 运行状态：进程号、启动时间、运行时长、内存、运行环境就绪情况 |
| GET | `/api/admin/backup` | 导出备份；`?mode=full` 导出整站快照 |
| POST | `/api/admin/restore/verify` | 校验备份（只读） |
| POST | `/api/admin/restore/apply` | 在线恢复，服务不中断 |
| GET | `/api/admin/restore/status` | 恢复阶段：`idle` / `draining` / `swapping` / `reloading` |
| GET | `/api/admin/audit` | 审计记录查询 |
| GET | `/api/admin/audit/verify` | 校验审计哈希链与工作量证明 |
| GET | `/api/admin/audit/export` | 导出审计 CSV |
| GET | `/api/admin/trace` | 题目访问留痕 |
| GET | `/api/admin/trace/viewers/:qid` | 指定题目的访问者 |
| POST | `/api/admin/watermark/resolve` | 文本水印反查 |
| GET | `/api/admin/integrity/check` | 逐文件完整性校验 |
| POST | `/api/admin/integrity/resign` | 确认改动后重新签名 |
| GET | `/api/admin/submissions/verify?limit=` | 批量抽样验签 |

**AI 调度**

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/ai-management` | 读取调度配置、默认值与允许范围、模型清单、驻留状态与近期推理记录 |
| POST | `/api/ai-management` | `{ action }`：`save`（附 `config`，支持调度参数、`systemPrompt`、`customModels`、`externalProviders`（外部 API 服务商与模型清单，密钥只写不读）、`access`（学生可选模型、`allowUserKeys` 个人 API 开关与 5 小时及每周配额；后台以模型清单勾选卡片配置）与 `promptOverrides`（任务级指令覆盖）；指令变更自动记入 `promptHistory`）、`warm`（手动预热）、`release`（释放空闲模型） |
| POST | `/api/ai-providers` | 外部 API 服务商辅助（仅管理员）：`models` 拉取服务商模型列表、`test` 测试连通性；可传 `providerId` 复用已保存密钥，或直接传 `baseUrl` / `apiKey` / `model` |
| GET | `/api/user/ai-provider` | 读取当前用户的个人 API 配置（不含密钥，只返回 `hasKey` 与掩码 `keyHint`）、可用预设与 `allowed` 开关 |
| POST | `/api/user/ai-provider` | 当前用户个人 API 配置：`save`（`preset` / `baseUrl` / `apiKey` / `models` / `defaultModel` / `enabled` / `clearKey`）、`remove`、`models`（拉取模型列表）、`test`（测试连接） |
| GET\|POST | `/api/offline-sync` | 离线工作台云同步（需登录）：`GET` 或 POST `action:"pull"` 返回 `{exists, revision, updatedAt, deviceId, snapshot}`；`action:"push"` 提交 `{baseRevision, deviceId, snapshot}`（快照 `kind:"code-judge-offline-workspace"`、`version:2`，≤3 MB，payload 经 vault 加密）；云端版本变化返回 409 + 当前快照供客户端合并重试；成功写入审计 `offline.sync.push` |
| GET | `/api/admin/ai-usage` | AI 用量汇总：最近 7 天每日调用/Token、今日用户排行与模型/任务分布 |
| GET | `/api/admin/ai-dashboard` | AI 调用与评测看板：`days`（1～31，默认 14）区间用量聚合与趋势、最近请求质量（成功率 / 平均与 P95 耗时 / 慢请求 / 失败明细 / 按模型表现）、`tools/eval` 评测报告合并（基准均分 / 达标率 / 生成校验 / 专项与项目结果 / 冷加载 / 显存，区分当前与历史模型）及 RAG、文档识题、限制校准摘要；并返回归档批次 `batches`（最近 50 个）、配额使用预警 `quota`（≥80% 用户）与综合预警 `warnings`（失败率 / 慢请求 / 配额） |
| GET | `/api/admin/ai-eval-batches` | 评测批次查询：`model`、`kind`、`from`、`to`、`limit`（默认 50）；返回 `total` / `items` / `models` / `kinds`，每批含评测时间、来源、类型、名称与模型行（用例数 / 均分 / 达标率 / 平均耗时） |
| POST | `/api/admin/ai-eval-batches` | 评测批次操作：`action` `archive`（归一化归档；同 `sourceKey` 幂等）、`import-legacy`（将旧 `tools/eval` 报告转换归档，幂等跳过重复）、`compare`（`ids` 为 2～6 个批次，返回相对基准批次的均分 / 达标率百分点 / 耗时差）；归档与导入登记审计 `ai.eval.archive` / `ai.eval.import` |
| GET | `/api/admin/ai-eval-batches/export` | 导出评测批次：`format=csv\|json`，`ids` 可选；列与看板批次表一致（评测时间 / 来源 / 类型 / 批次名称 / 模型 / 用例数 / 均分 / 达标率(%) / 平均耗时(ms)）；登记审计 `ai.eval.export` |
| POST | `/api/admin/exam-summary` | 依据考试统计生成文字版学情报告 `{ examId }`（整场结束后） |
| POST | `/api/admin/class-draft` | 依据班级学情生成分层作业（`assignment`）或评分细则（`rubric`）草稿 `{ classId, kind }` |

### 5.3 考试接口的裁剪规则

`GET /api/mode` 返回 `{ mode, exam }`。`mode` 取 `practice` 或 `exam`，由「该用户是否有进行中的考试」决定，不按整站状态判定：与同一时刻可能有多场考试并发，学生之间互不影响。

`exam` 字段按用户裁剪后再下发：

| 字段 | 是否下发 | 说明 |
|:--|:--|:--|
| 考试基本字段 | 是 | 标题、时长、剩余时间、题单 |
| `mySubmittedAt` | 是 | 本人交卷时间 |
| `submitted` | 否 | 全班交卷名单，属管理员视图 |
| `answers` | 否 | 他人作答记录 |

`POST /api/exam/start` 的请求体为 `{ title, durationMs, questionIds, language?, participants? }`。时间窗与既有考试重叠时返回 409，避免同一学生被安排进两场同时进行的考试。

### 5.4 响应约定

- 列表接口不返回源码。单条源码按 id 单独拉取，避免 20 条 × 64 KiB 造成数 MB 响应。
- 判题结果中每个测试点包含 `status`（`AC` / `WA` / `TLE` / `RE` / `MLE`）、耗时与截断后的输出。
- 错误响应统一为 `{ error, hint? }`，`hint` 用于补充可操作信息（如限流剩余秒数）。

### 5.5 提交存储后端

提交历史的存储介质依 Node.js 版本自动选择。

| 条件 | 存储介质 | 条数上限 |
|:--|:--|:--|
| Node.js 支持 `node:sqlite` | `data/submissions.sqlite` | 不设上限 |
| 不支持或显式指定 JSON | `data/submissions.json` | 不设上限 |

两种后端均不裁剪历史记录。列表接口通过 `limit` 与筛选条件分页，存储层不因条数增长而丢弃数据。

首次启用 SQLite 时自动导入既有 `submissions.json`，原文件保留不删。

自定义 `PYEXAM_DATA_DIR` 时，可设置 `PYEXAM_SUBMISSIONS_STORE=sqlite` 主动迁移。已存在 SQLite 数据库时继续使用该库。

**备份**：后台备份功能将当前提交记录导出为 `submissions.json`。

**恢复**：先停止服务，将原 `submissions.sqlite` 及同名的 `-wal`、`-shm` 文件移至其他目录保留，再放回备份中的 `submissions.json`，启动时自动重新导入。

笔记与个人题解也支持 SQLite。在生产目录首次启动时，自动从历史 `notes.json` 导入 `notes.sqlite`，之后按账号、题号索引读写，原始 JSON 保留用于历史兼容。备份导出实时数据库中的加密记录为 `notes.json`，通过平台恢复时自动重建笔记表。独立测试目录默认保持 JSON 兼容；`PYEXAM_NOTES_STORE=sqlite` 可显式启用迁移测试。

**进度可见性**：提交后学生端显示排队、编译与测试进度。后台「系统状态」显示运行中与排队中的任务数量，以及各语言运行环境是否就绪。

**取消等待**：服务端判题期间，学生端「正式判题」旁显示「取消判题」按钮。取消只停止当前页面的等待并恢复编辑，服务端任务可能继续完成并记入提交历史，可刷新历史确认；正式考试或离线自测模式下不显示。

**逐题资源限制（C/C++ 与 Python 分开）**：每道题的限制由参考解在该题全部测试点上的实测耗时与峰值内存推导，不再全站共用三档粗放数值。题库 720 题当前写入 `timeLimitMs`（1000～1300 ms，652 题为 1000 ms）与 `pythonTimeLimitMs`（1200～2500 ms），`memoryLimitMb`（16 / 24 / 32 / 40 / 48 / 56 MB）与 `pythonMemoryLimitMb`（48 / 64 / 80 MB）。固定下限来自本机进程/解释器启动开销约 450～700 ms（C/C++ 留 1.0 秒、Python 留 1.2 秒，再按参考解实测耗时追加余量），避免把启动耗时误判成算法超时；内存按 Python 基线（约 27 MB）以上实际占用加安全余量。判题时 `judgeLimits(question, fallback, language)` 按语言取值，旧题或旧考试快照缺失新字段时回退到 800 ms / 32 MB（C/C++）与 1200 ms / 48 MB（Python）。后台题目编辑可分别调整四项限制（时限 200～5000 ms、内存 16～512 MB），考试快照、重判、作业与练习统一按题按语言判题，超出判 TLE 或 MLE。

**逐题分档与权重（不再固定 40%+60%）**：每题按测试点规模与参考解实测耗时的自然间隔聚类为两档（基础档 / 完整档）或三档（基础档 / 进阶档 / 完整档），当前 491 题两档、229 题三档，共 43 种不同权重拆分。间隔达到绝对差 0.35 且占全题规模跨度 15% 才拆档，避免把规模相近的边界用例硬分成不同档；规模没有明显梯度的题采用「公开样例为基础档（按测试点数量取 10%～25%），其余为完整档」，不再无条件给 40%。同一档内全部测试点通过才获得该档权重，因此只过小数据通常只能拿基础档（约 12%～35%），逐级优化算法、通过更大规模档位才能继续加分；全部测试点通过才满分并记为已通过。旧快照缺少 `group`/`weight` 时仍由 `defaultGroups` 回退 40%/60% 保持兼容。练习结果、成绩单、考试汇总与重判统一使用加权得分。

**数据范围逐档说明**：每道题的「数据范围」按实际档位生成 2～3 行，例如：`基础档（22%，6 个测试点）：保证 4 ≤ n ≤ 100。`、`进阶档（35%，1 个测试点）：保证 1 ≤ n ≤ 500。`、`完整档（49%，1 个测试点）：保证 1 ≤ n ≤ 10⁵。`。其中基础档 / 进阶档的规模变量（n、m、q、k、长度、|s| 等）按该档累计测试点的实际最大规模收窄，元素值范围与固定语义范围（如年份 1900 ≤ y ≤ 2100）保持不变；完整档保留原「所有测试点」约束。实测校准工具为 `node tools/calibrate-limits.js --write`（并行实测 720 题 Python 参考解约 40 秒，写入题库、题版与 `data/manifest.json`，并把逐题测量记录存到 `tools/eval/limits/profile.json`；`--use-profile` 可复用上次测量），旧入口 `node tools/tighten-limits.js --write` 仍可转发使用。回归检查为 `node tools/check-limits.js`。

## 6 账号与权限

### 6.1 账号体系

首次启动自动创建内置管理员，凭据来源：

| 来源 | 用户名 | 口令 |
|:--|:--|:--|
| 环境变量（推荐） | `ADMIN_USER`，默认 `administrator` | `ADMIN_PASSWORD` |
| 未设置环境变量 | `administrator` | 随机 18 位，启动时输出一次 |

```bat
set ADMIN_USER=admin
set ADMIN_PASSWORD=<强口令>
start.bat
```

未设置 `ADMIN_PASSWORD` 时，启动横幅输出一次性口令：

```
  ┌─ 初始管理员密码（只显示这一次，请立刻记下）
  │  用户名  administrator
  │  密码    k7mQp2xRtvHnWc4dYe
  └──────────────────────────────────────────────
```

管理员口令遗失时，停止服务后执行 `node tools/reset-password.js administrator` 设置新口令。

其余账号通过登录页注册，注册角色一律为学生；提权由管理员在 `/admin.html` 执行。

### 6.2 口令与会话安全

| 项 | 实现 |
|:--|:--|
| 口令哈希 | scrypt，`N=32768, r=8, p=1`（约 32 MiB 内存/次），salt 为 32 字节随机值 |
| Pepper | 口令先经 `HMAC-SHA256(pepper)` 再交给 scrypt；pepper 存 `data/pepper.key`，与 `users.json` 分离 |
| 会话令牌 | HMAC-SHA256 签名；普通会话 7 天，勾选「记住我」的持久会话 30 天，通过 `Authorization` 头传递 |
| 会话撤销 | 退出撤销当前会话；改密或重置撤销该账号全部旧会话 |
| 登录限速 | 同一「IP + 用户名」连续失败 5 次锁定 15 分钟，返回 429 |
| 口令强度 | 注册口令至少 8 位 |
| 登录页 | 不显示任何既有账号或口令，仅提供通用提示 |
| 并发会话 | 同一账号最多 3 个同时在线，超出时淘汰最早会话并在登录响应中告知 |
| 设备记录 | 每个会话记录 UA 与 IP 前两段；用户可在「账号详情 → 在线设备」自行下线 |

pepper 丢失将导致全部口令无法验证。迁移环境时 `data/pepper.key` 必须与 `users.json` 一并转移。

登录页默认勾选「记住我」：登录/注册成功后，前端把令牌写入 `localStorage`（键 `pyexam_remember`）并记住上次用户名（`pyexam:last-user`），会话失效时自动清除；重新打开浏览器或桌面/手机客户端会先校验持久令牌并自动进入，无需再次输入账号密码。未勾选则仅保留当前标签页会话（`sessionStorage`），多账号标签页互不影响。平台**不保存明文密码**；用户名/密码输入框保留标准 `autocomplete="username"`、`current-password`/`new-password` 与表单语义，供 Chrome/Edge/Safari 及系统密码管理器保存与自动填充。

客户端权限补齐：桌面端在 `desktop/capabilities/default.json` 声明 Tauri 能力（`core:default` 及窗口控制、WebView 缓存/缩放/打印权限，覆盖 `main` 与 `platform` 窗口）；Android 在 `AndroidManifest.xml` 声明网络/Wi-Fi/位置/相机/麦克风/通知/媒体读取/震动/唤醒锁等权限，并在启动时通过 `requestPermissions` 申请运行时权限；鸿蒙在 `module.json5` 声明网络、Wi-Fi、震动、相机、麦克风、近似位置（用户授权项均带 `reason` 与 `usedScene`），并在启动时通过 `requestPermissionsFromUser` 申请，受限的媒体相册读写权限不使用（改用系统 Picker，避免安装校验失败）。

桌面客户端（`desktop/`，Tauri 2 + Rust）v0.3.0：发布构建启用 `opt-level="s"`、LTO、单代码单元、`panic=abort` 与 strip，可执行文件由约 10.9 MB 降至 **3.74 MB（3,922,944 字节）**；NSIS 安装包启用 LZMA、简体中文 / 英文、当前用户安装、开始菜单文件夹「Code Judge」、发布者/描述/版权元数据与 WebView2 下载引导，体积由约 2.13 MB 降至 **1.38 MB（1,443,572 字节）**。界面重做为跟随系统深浅色的现代卡片布局，并新增：最近连接历史（本机 `recent.json`，一键重连 / 单条移除）、本机服务实时状态与轮询、二维码保存为 PNG（写入下载目录）、复制服务器标识、运行诊断（版本 / 服务 / 本机标识 / 地址 / 文件路径，可复制文本）、打开数据目录、清除当前连接记录、拖放二维码图片导入、表单草稿记忆与快捷键提示；托盘菜单新增「运行诊断」。安装包位于 `desktop/target/release/bundle/nsis/Code Judge_0.3.0_x64-setup.exe`。

**客户端资源本地化与内置（2026-12-27）**

- **桌面客户端 v0.4.0**：NSIS 安装器改为内置 WebView2 离线运行时（`offlineInstaller`，安装包约 286.7 MiB，断网也可安装）；新增内置离线工作台窗口（连接页「离线工作台」按钮与托盘菜单，直接加载客户端内嵌的 `desktop/ui/offline/`，不请求服务器）；新增「导出 CA 证书」（构建时把 `data/certs/ca.cer` 内置为 `desktop/ui/judge_ca.cer`，可从运行诊断导出 DER 证书到下载目录）；可执行文件约 4.0 MB。安装包位于 `desktop/target/release/bundle/nsis/Code Judge_0.4.0_x64-setup.exe`。
- **三端内置离线工作台**：`tools/build-client-bundles.mjs` 将 `public/offline.html` 改写为相对路径，并把四个离线工作台入口打包为单文件经典脚本 `js/offline-bundle.js`（避开 rawfile / asset 协议下 ES Module CORS 限制），同步写入 `desktop/ui/offline/`、`mobile/android/app/src/main/assets/offline/`、`mobile/harmony/entry/src/main/resources/rawfile/offline/`；桌面构建脚本、Android 构建脚本与鸿蒙构建脚本均在构建前自动调用生成器。Android 通过 `WebViewAssetLoader` 打开内置离线工作台（连接页「离线工作台」按钮，返回键回到连接页）；鸿蒙通过 `$rawfile('offline/index.html')` + `fileAccess(true)` 打开并支持返回；桌面通过独立 `offline` 窗口打开。
- **站点 Pyodide 本地化**：`public/vendor/pyodide/0.28.3/` 内置 Pyodide 核心运行时（`pyodide.js`、`pyodide.asm.js`、`pyodide.asm.wasm`、`python_stdlib.zip`、`pyodide-lock.json` 等，约 12 MB）；`public/js/config.js`、`public/worker/pyodide-worker.js`、`public/js/runner.js` 改用同源本地路径（兼容 `/p/<name>/` 反代前缀），不再请求 `cdn.jsdelivr.net`。服务端对 `/vendor/pyodide/` 与带 `?v=` 内容指纹的 JS/CSS 返回 `Cache-Control: public, max-age=31536000, immutable`，`.wasm` 纳入 gzip（`pyodide.asm.wasm` 8.6 MB → 约 2.9 MB）。
- **客户端多语言与构建依赖**：Android 新增 `values`（英文）/ `values-zh-rCN` / `values-zh-rTW` 字符串资源与 `res/xml/locales_config.xml`（清单 `android:localeConfig`、`android:label="@string/app_name"`），`MainActivity` / `Network` 的全部界面与提示改用 `R.string.*`；构建依赖 `androidx-core` / `androidx-webkit` / `zxing` 内置到 `mobile/android/app/libs/`，构建时优先使用，无须访问 Google Maven；`aapt2 link` 增加 `-A app/src/main/assets`，版本号升至 0.2.0。鸿蒙新增 `base`（英文）/ `zh_CN` / `zh_TW` 字符串资源，`Index.ets` 全部界面与提示改用 `getStringByNameSync` 资源键；权限理由同步多语言。
- **回归**：新增 `tools/check-client-bundles.js`（core，62 项断言：Pyodide 本地化与无 CDN、三端离线包一致性与经典脚本、桌面 v0.4 能力/离线窗口/CA/离线安装器、Android 三语言与无硬编码中文/离线工作台/内置依赖、鸿蒙三语言与资源键/离线 rawfile、服务端强缓存与 wasm gzip）；测试基线更新为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。

**全屏体验与桌面 / 安装包增强（2026-12-27）**

- **桌面客户端 v0.5.0**：主窗口、平台窗口与离线工作台窗口均默认全屏启动（`tauri.conf.json` 主窗口 `fullscreen: true`，运行时兜底，关闭平台窗口后主窗口恢复全屏并聚焦）；新增 `F11` 切换全屏、`Esc` 退出全屏、`Ctrl+O` 导入二维码、`Ctrl+Shift+O` 离线工作台、`F5` 刷新状态与诊断、`Ctrl+D` 展开并刷新运行诊断；新增「测试连接」（校验服务器标识并真实检测连通性/证书，自动发现可用地址并显示耗时 ms）、「清空最近连接」、「保存诊断报告」（写入下载目录 `CodeJudge-Diagnostics.txt`，含版本、窗口模式、服务、地址、内置资源等 14 项诊断）、窗口状态/全屏切换命令；托盘菜单新增「切换全屏（F11）」；全屏宽屏界面改为 12 栏自适应网格（`≥1080px` 表单 7 栏 + 最近连接 5 栏，诊断与帮助双栏并排；窄屏自动单栏），新增快捷键说明区域。NSIS 安装器开启语言选择（简体中文 / English），WebView2 仍使用离线运行时；安装包为 `desktop/target/release/bundle/nsis/Code Judge_0.5.0_x64-setup.exe`（约 286.7 MiB）。
- **Android 0.3.0**：`MainActivity` 创建时与窗口重新获焦时进入沉浸式全屏（`WindowCompat.setDecorFitsSystemWindows(false)`、隐藏 `systemBars`、`BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE`、刘海短边全屏），WebView 与离线工作台同样全屏；新增「粘贴配对码」按钮（读取系统剪贴板，支持 `CJ1:<id>@<ip>` 与 24 位标识，自动校验并连接）；清单补充 `windowSoftInputMode="adjustResize"`；新增三语言字符串键；`CodeJudge-debug.apk` 版本 0.3.0（versionCode 3）。
- **鸿蒙 0.2.0**：`EntryAbility.onWindowStageCreate` 调用 `getMainWindowSync()`、`setWindowLayoutFullScreen(true)` 与 `setWindowSystemBarEnable([])`，启动即全屏隐藏状态栏与导航栏；连接页新增「粘贴配对码」按钮（`pasteboard` 读取剪贴板并校验/解析 `CJ1` 配对码与 24 位标识）；`AppScope/app.json5` 版本 0.2.0（versionCode 2）；HAP 已重新签名安装并在实机验证全屏与新增按钮。
- **回归**：`tools/check-client-bundles.js` 扩展至 **106 项断言**（新增桌面默认全屏/语言选择/新命令与界面入口/12 栏布局、Android 沉浸式全屏/粘贴配对码/版本、鸿蒙全屏/粘贴配对码/版本）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。

**桌面客户端 v0.6.0：代码签名、信任中心、目录保护与静默自启修复（2026-12-27）**

- **解决未签名（Authenticode 自签名发布者证书）**：新增 `desktop/sign.ps1`（UTF-8 BOM，`-Init` / `-Trust` / `-File` / `-Finalize` / `-Status`）与 `bundle.windows.signCommand`。脚本在当前用户证书存储中创建或复用 `CN=Zircon81 Code Judge, O=Zircon81` 代码签名证书（RSA 3072 / SHA-256，`New-SelfSignedCertificate -Type CodeSigningCert -KeyExportPolicy NonExportable`，私钥不导出、不进入仓库或安装包），导出公钥 `desktop/certs/CodeJudge-Publisher.cer`；构建时 Tauri 自动调用该脚本，使用 `signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256`（失败回退无时间戳）对桌面 exe、NSIS 插件与安装包签名。Tauri 打包收尾会把 `target/release/code-judge-desktop.exe` 恢复为未签名副本，因此最终需运行 `sign.ps1 -Finalize` 补签主程序并输出状态；本机已通过 `certutil -user -addstore -f Root|TrustedPublisher` 信任发布者证书（指纹 `2A029F573D525624D3CC6A2F46FD8B939F10026F`，有效期至 2031-12-27）。其他电脑首次安装时 Windows 仍会提示未知发布者（自签名证书的固有限制，且无 SmartScreen 信誉），可在客户端「发布者签名与信任中心」导出证书并信任，或点击「在本机信任发布者」。
- **解决自定义目录覆盖**：`desktop/nsis/hooks.nsh` 新增 `NSIS_HOOK_PREINSTALL` 目录保护——非 `/UPDATE` 安装时，若 `$INSTDIR` 既不是默认的 `%LOCALAPPDATA%\Code Judge`、也没有已有 `uninstall.exe`、却已经存在其它文件，则按安装器语言弹出中文 / English 阻止提示并中止安装，避免覆盖用户自定义目录中的同名文件；默认目录、空目录、已有 Code Judge 安装的升级与 `/UPDATE` 放行。公钥证书随安装包附带为 `CodeJudge-Publisher.cer`（卸载时删除）。
- **发布者签名与信任中心（桌面 UI + Rust）**：新增 `signature_state()`（`WinVerifyTrust`，`Win32_Security_WinTrust` feature，区分 trusted / untrusted / unsigned / invalid）、`signature_status`、`save_publisher_cert`（导出内嵌 `ui/publisher.cer`，由 `build.rs` 从 `desktop/certs/` 同步）、`trust_publisher_cert`（`certutil -user -addstore -f Root` + `TrustedPublisher`）；连接页顶部新增签名状态胶囊（点击跳转信任中心），新增「发布者签名与信任中心」卡片（状态徽标、发布者、在本机信任发布者、导出发布者证书、重新检测）；运行诊断新增代码签名、发布者证书与系统代理（读取 WinINET `ProxyEnable` / `ProxyServer`）。
- **修复开机自启误弹平台窗口**：`--minimized`（开机自启）启动时记录 `SILENT_START`，`settings` / `runtime_status` 返回 `silent`，前端跳过自动连接；仅在开启「随客户端自动启动本机服务」时静默拉起本机服务，主窗口保持隐藏。托盘 / 单实例唤起时区分 `tray-open`（打开判题平台：按偏好自动连接上次服务器）与 `tray-resume`（连接与配对：刷新控制台并填入上次服务器）。新增「打开客户端后自动连接上次的服务器」偏好（`prefs.json`；`get_prefs` / `set_prefs`，默认开启），关闭后启动只载入上次服务器信息。
- **其他增强**：新增 `disconnect_platform` 与顶部「关闭平台」按钮（平台窗口打开时显示）、托盘「关闭平台窗口」菜单项；新增 `clear_webview_cache` 与诊断「清理网页缓存」按钮（关闭平台窗口后清空各服务器 WebView 数据、重置登录状态）；`test_servers` 探测可达后同时读取 `/api/health`，在服务器档案中回写题库数量并在列表显示「N 题」；本机服务卡片显示题库数 / Python / Node / 隔离方式健康摘要；`runtime_status` 同步更新托盘提示（版本 + 本机服务状态）。
- **回归与产物**：`desktop/Cargo.toml`、`desktop/tauri.conf.json` 版本 0.6.0；`tools/check-client-bundles.js` 扩展至 **88 项断言**（新增 signCommand 与 signtool / 目录保护与证书附带 / 发布者证书内置 / 信任中心与自动连接偏好 UI 与命令 / WinVerifyTrust / 静默自启与托盘唤起 / exe 与安装包内嵌发布者签名）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,123,320 字节，SHA-256 `19ea666ef7cb1eecf79910326224355036e43ba146ab28a2569fb32636e8b845`，Authenticode 已签名）与 `desktop/target/release/bundle/nsis/Code Judge_0.6.0_x64-setup.exe`（300,685,176 字节，约 286.76 MiB，SHA-256 `20405f23427dc02c90ec2cb2c3a37e7c488fc2440a058293d79598e5cc6fe3f3`，Authenticode 已签名）；`快捷方式/桌面安装包.lnk` 已指向 0.6.0 安装包（解析验证通过）。

**桌面客户端 v0.7.0：档案导入、剪贴板配对、检测结果持久化、托盘状态与一键构建（2026-12-27）**

- **服务器档案导入与合并**：新增 `import_servers(data)`（≤256 KB、最多 64 条、仅接受私网 / 回环 IPv4 与 24 位十六进制标识；兼容导出格式 `{servers:[…]}` 与裸数组；按 id 合并——已有条目保留本地 IP / 连接次数并补全空别名、置顶与题库数，新条目入库；返回 `{list, added, updated, skipped}`）与界面「导入档案」按钮（选择 `CodeJudge-Servers.json` 后合并并提示新增 / 合并 / 跳过数量）。
- **检测结果持久化**：`recent.json` 新增 `latency_ms`、`online`、`last_checked`（`serde(default)` 兼容旧数据），连接与「检测全部」都会回写；列表在未重新检测时显示「上次在线 · N ms · x 分钟前」或「上次未连接」，重启客户端后仍可辨识最近状态。
- **剪贴板配对码**：新增「粘贴配对码」按钮（`navigator.clipboard.readText()`，识别整段文本中的 `CJ1:<id>@<ip>` 或 24 位服务器标识，自动填入并保存草稿；权限被拒时提示在输入框按 Ctrl+V 手动粘贴）。
- **托盘动态状态**：托盘菜单顶部新增当前连接状态行（未连接 / 当前连接：别名或短标识，连接成功与关闭平台窗口时由 Rust 同步更新），`runtime_status` 新增 `connected` 并写入托盘 tooltip；托盘新增「重启本机服务」（先停止再启动）；关闭平台返回控制台时提示上次连接的服务器。
- **安装包附带校验说明**：安装目录新增 `CodeJudge-VERIFY.txt`（中英文校验与发布者信任说明，含 `Get-AuthenticodeSignature`、`certutil -user -addstore`、`Import-Certificate` 步骤，卸载时由 `POSTUNINSTALL` 删除）；`nsis/hooks.nsh` 同步附带与清理。
- **一键构建脚本**：新增 `desktop/build.ps1`（UTF-8 BOM）——自动定位 Tauri CLI（`npm-cache/_npx` 或 PATH，可用 `-TauriCli` 指定），执行 `tauri build`（`-NoBundle` 跳过打包）→ `sign.ps1 -Finalize`（`-SkipSign` 跳过）→ 输出产物大小 / SHA-256 并生成 `desktop/target/release/bundle/nsis/SHA256SUMS.txt`。
- **回归与产物**：`desktop/Cargo.toml`、`desktop/tauri.conf.json` 版本 0.7.0；`tools/check-client-bundles.js` 扩展至 **106 项断言**（新增档案导入 / 剪贴板配对 / 检测持久化 / 托盘连接状态与重启 / VERIFY.txt 附带 / 一键构建与 SHA256SUMS）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,143,800 字节，SHA-256 `50fa792a354e8561d7220a04dc54f685e05d75b877f2387bb2e21cc75f06d25f`）与 `desktop/target/release/bundle/nsis/Code Judge_0.7.0_x64-setup.exe`（300,702,688 字节，约 286.77 MiB，SHA-256 `133da27a4ce3254c9e858478169c810451b3335f21063f392fbee19cad96a2a9`），两者 Authenticode 均为 Valid（`CN=Zircon81 Code Judge`）；`快捷方式/桌面安装包.lnk` 已指向 0.7.0 安装包（解析验证通过）。

**桌面客户端 v0.8.0：手机扫码下载客户端并配对（2026-12-27）**

- **手机相机扫码 → 自动下载对应客户端**：电脑端「给其他设备配对」默认二维码改为「扫码下载并配对」链接 `http://<电脑局域网IP>:<端口>/dl?c=CJ1:<标识>@<IP>`（可在「扫码下载并配对」/「仅配对码」间切换；保留原配对码与复制按钮）。新增 `server/client-download.js`：独立局域网 HTTP 下载服务（`startDownloadServer`，默认 TCP 8080，被占用时自动尝试相邻端口，最多 12 个；仅监听固定路由 `/dl`、`/dl/client.apk`、`/dl/client.hap`，`/` 302 到 `/dl`；页面带严格 CSP、`no-store`、`nosniff`）。`/dl` 移动端下载页展示已识别配对信息、按 User-Agent 优先推荐 Android APK 或鸿蒙 HAP、文件大小与版本、一键复制配对码及安装步骤（安装包由 APK「zip」头校验、`application/vnd.android.package-archive` MIME、`attachment` 文件名与完整 `Range` 分段下载支持）。
- **服务端集成**：`server/index.js` 在主服务同时挂载 `/dl` 路由；局域网启动时额外启动 HTTP 下载服务并把实际端口写入 `data/net.json`（`downloadPort`）与 `/api/pwa-network`；启动横幅显示「客户端下载」地址；关闭时一并释放下载服务。`tools/configure-local-dns.ps1 -LanFirewall` 新增 `CodeJudge-LAN-Client-Download`（TCP 8080，仅 LocalSubnet）规则。
- **客户端适配（扫同一张下载二维码也能配对）**：Android 0.3.1（versionCode 4）新增 `extractPair`，支持从配对码、含配对码的下载链接或 URL 编码文本中提取 24 位标识与局域网地址（粘贴、文本输入、拍照/相册识别二维码均生效）；鸿蒙 0.2.1（versionCode 3）`parse` 支持从下载链接中提取配对码（`decodeURIComponent` 兼容）；旧版客户端仍可切换到「仅配对码」二维码连接。
- **桌面增强**：`settings` / `diagnostics` 新增 `download_port`（读取 `data/net.json` 的 `downloadPort`）；配对区新增二维码内容切换、扫码链接展示与「复制链接」；未启用下载服务时自动退回仅配对码并提示原因；诊断新增「手机客户端下载」状态。
- **回归与产物**：`server/client-download.js` 覆盖解析校验、UA 推荐、APK/HAP 下载、Range、CSP、路径穿越与非法方法。`tools/check-client-bundles.js` 扩展至 **106 项断言**（含下载模块集成测试、客户端版本与 URL 解析）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,145,336 字节，SHA-256 `e5b170d7344808eec80782ac7a396853e7708df756a61ed9aad4576dfbb135a0`）、`desktop/target/release/bundle/nsis/Code Judge_0.8.0_x64-setup.exe`（300,697,160 字节，约 286.77 MiB，SHA-256 `13c5a05ccd0cf2bfaa804bd005b5af42d876b9d62b79bd002bdc503c18831bcf`，两者 Authenticode Valid）；`mobile/android/build/CodeJudge-debug.apk`（0.3.1）、`mobile/harmony/.../entry-default-signed.hap`（0.2.1）；`快捷方式/桌面安装包.lnk` 已指向 0.8.0。**使用提示**：需运行 `stop.bat` → `start.bat`（或 `start.bat restart`）重启本机服务后下载服务才会生效；若手机无法打开下载页，请以管理员身份运行 `tools\configure-local-dns.ps1 -LanFirewall` 放行 TCP 8080。

**桌面客户端 v0.8.1：一键启动与旧服务自动升级修复（2026-12-27）**

- **修复升级后扫码下载不可用**：旧版本机服务（不含 `downloadPort`）仍在运行时，v0.8.0 会把「扫码下载并配对」置灰且无法点击。v0.8.1 新增启动自动检测 `ensureDownloadCapability()`：若检测到服务可达但缺少下载端口，自动调用 `restart_service` 重启本机服务一次并重新读取 `data/net.json`，随后二维码自动切回「扫码下载并配对」；不再把「扫码下载并配对」按钮置灰——点击时若缺少下载端口会直接重启服务启用，仍失败则明确提示检查 8080 端口 / `tools\configure-local-dns.ps1 -LanFirewall`。
- **一键启动平台**：新增顶部胶囊按钮与「本机服务」卡片主按钮「一键启动平台」（`quickStartPlatform`）：自动启动（或复用）本机服务 → 必要时重启以启用扫码下载 → 填入本机服务器 → 打开判题平台。`connect` 命令在本机服务器目标且 443 未就绪时也会自动拉起本机服务，因此托盘「打开判题平台」、单实例唤起与点击已保存的本机服务器同样可一键启动。
- **其他修复**：二维码内容按钮改为等宽两列网格，修复长文案溢出/裁切；`server/windows-instance.js` 的 PowerShell 实例核对增加 `-NoLogo` 并把超时由 10 秒提高到 20 秒，失败时在报错中附带具体原因（修复高负载下 `start.bat restart` / 桌面「重启服务」偶发「无法核对 Windows 服务进程」）。本机服务已按新代码重启并验证：`net.json` 写入 `downloadPort: 8080`，`http://127.0.0.1:8080/dl` 与 `http://172.24.135.203:8080/dl` 均返回 200，下载页显示 Android v0.3.1 / 鸿蒙 v0.2.1 与复制配对码。
- **回归与产物**：版本 0.8.1；`tools/check-client-bundles.js` 扩展至 **106 项断言**（新增一键启动/自动修复、二维码按钮可点击与网格、产物版本）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,146,872 字节，SHA-256 `3ed97e097d1744faed98eec600852f3bf63ba9c03ed23ff3ad9eb99c455244d2`）、`desktop/target/release/bundle/nsis/Code Judge_0.8.1_x64-setup.exe`（300,697,216 字节，约 286.77 MiB，SHA-256 `0c95896141dff3525162d555624afac304c2c196dafe8578b428d82a59ccbce5`，两者 Authenticode Valid）；`快捷方式/桌面安装包.lnk` 已指向 0.8.1。

**桌面客户端 v0.10.8：安装目录冲突提前校验与判定/流程优化（2026-12-28）**

- **问题**：目录保护原先只在安装进度阶段（`NSIS_HOOK_PREINSTALL`）触发，用户在确认安装后才看到错误，且流程只能中断；判定也过于粗糙（自定义目录里只要不是默认位置、没有 `uninstall.exe` 且非空就报错；任意其它程序的 `uninstall.exe` 会被误认为 Code Judge 安装；仅含本产品残留文件或 `desktop.ini`/`Thumbs.db` 的空壳目录也会被拦截；默认位置反而不校验）。
- **判定优化（`CjValidateInstallDir`，安装器页面与钩子共用）**：`/UPDATE` 升级跳过；以下情况视为已有 Code Judge 安装并按升级保留：注册表 `InstallLocation`（去引号、忽略大小写与末尾反斜杠）或 `UninstallString` 指向该目录，或同时存在 `uninstall.exe` 与 `code-judge-desktop.exe`；否则扫描目录条目，忽略本产品安装文件（`code-judge-desktop.exe`、`uninstall.exe`、`LICENSE.txt`、`CodeJudge-VERIFY.txt`、`CodeJudge-Publisher.cer`、`CodeJudge-Install.log`）及 Windows 元数据（`desktop.ini`、`Thumbs.db`），仅当存在其他文件/目录时判定冲突；默认与自定义目录统一校验。
- **流程优化（提前校验 + 兜底）**：目录页「下一步」即校验（`MUI_PAGE_CUSTOMFUNCTION_LEAVE CjDirectoryLeave`）：冲突时若默认位置可用且当前不是默认位置，弹窗列出冲突目录并提供「是 = 恢复默认安装位置（`%LOCALAPPDATA%\Code Judge`）并继续 / 否 = 返回重新选择」，选「是」同步 `$INSTDIR` 与目录文本框并直接进入后续步骤，选「否」留在目录页；默认位置也不可用或当前就是默认位置时提示并留在目录页。摘要页「安装」前再次校验（`CjSummaryPage` 的 `CjSummaryLeave`），冲突则留在摘要页可返回修改，不再拖到进度页才报错；`NSIS_HOOK_PREINSTALL` 复用同一判定作为静默/被动安装及目录被外部改动时的最后防线（冲突中止且不写入任何文件，静默退出码 2）。
- **验证与产物**：版本 0.10.8；`tools/check-client-bundles.js` 扩至 **121 项断言**（新增目录提前校验函数/目录页离开回调/摘要页兜底/既有安装识别/元数据忽略/恢复默认流程校验，并更新安装钩子断言）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237；`check-docs`、`check-harness` 通过。实际运行 v0.10.8 安装包验证：脏目录提前弹窗、选「否」停留目录页、选「是」恢复默认位置后摘要页显示默认路径；空目录直接通过；摘要页前写入外部文件会被摘要页拦截；静默 `/S /D=<脏目录>` 被钩子中止且外部文件未被触碰。产物：`desktop/target/release/code-judge-desktop.exe`（4,168,376 字节，SHA-256 `a6c3918ec6fb2443e2f606faad42fa8ea287e71195720a106d68734ab02e0e94`）、`desktop/target/release/bundle/nsis/Code Judge_0.10.8_x64-setup.exe`（300,755,256 字节，约 286.82 MiB，SHA-256 `6bd25e73cfd9ccafb5a17c0d8707584f64fa5347d1590aa9fec205b269fab922`），两者 Authenticode Valid（`CN=Zircon81 Code Judge, O=Zircon81`）；`快捷方式/桌面安装包.lnk` 已指向 0.10.8，旧版产物已清理。

**桌面客户端 v0.10.7：许可协议行距与段距调整（2026-12-28）**

- **问题**：许可协议每页原为单个静态文本标签，行距由字体自然行高决定（约 8u，150% DPI 下 18px，几乎等于字高），段落之间仅靠一个 8u 空行分隔，阅读拥挤、段距不明显。
- **修复**：许可协议页改为**每行独立只读静态标签**排版（12 个固定行槽位，全部不支持选中/复制/粘贴）：槽位步距 **12u**（150% DPI 约 27px，为原行距 1.5 倍、约 1.5 倍字高），空白槽位作为段距（段间基线距离 24u，约 54px），既放大行距也拉开段距；`make-license-pages.mjs` 相应改为输出逐行 `LangString`（`CJ_LICENSE_ZH_p_l` / `CJ_LICENSE_EN_p_l`，每页 12 槽位，空行输出空串）并生成 `CjLicenseSetText` 逐行写入 12 个标签；页数与分页行数保持 zh5/en5、每页 ≤12 行；原底部提示并入顶部只读说明（「读完最后一页后『下一步』可用」），按钮下移至 y=163u、页码 y=166u，全部控件仍在 412×198 DLU 内页可视区内；分页与断行/断词算法保持不变。
- **验证与产物**：版本 0.10.7；`tools/check-client-bundles.js` 扩至 **120 项断言**（新增 12 个行槽位位置/按钮重排/逐行 LangString 与 SetText 校验，并继续校验行宽、标点、断词与页数）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237；`check-docs`、`check-harness` 通过；实际运行 v0.10.7 安装包逐页截图验证中文许可页第 1/4/5 页行距与段距效果。产物：`desktop/target/release/code-judge-desktop.exe`（4,168,376 字节，SHA-256 `11d6308058e2001785dadbf56f9648c4153dd8556f6a95b81548b4aff7d6beee`）、`desktop/target/release/bundle/nsis/Code Judge_0.10.7_x64-setup.exe`（300,754,536 字节，约 286.82 MiB，SHA-256 `aca796d720677694de474249e5b7e52b1b07eac76d462742e4d2703d055b977f`），两者 Authenticode Valid（`CN=Zircon81 Code Judge, O=Zircon81`）；`快捷方式/桌面安装包.lnk` 已指向 0.10.7，旧版产物已清理。

**桌面客户端 v0.10.6：修复环境检查页 Windows 11 操作系统识别（2026-12-28）**

- **问题**：Windows 11 的 `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProductName` 仍写着 `Windows 10 Pro`（微软为兼容性保留），安装向导「安装环境检查」页直接显示该值，导致 Build 26320 等 Windows 11 系统被识别为「Windows 10 Pro」。
- **修复**：`desktop/nsis/custom-pages.nsh` 在读取 `ProductName` 后增加 `CurrentBuild` 判断（`IntOp` 转数值，Build ≥ 22000 即 Windows 11），使用 `StrFunc` 的 `${StrRep}` 将名称中的 `Windows 10` 修正为 `Windows 11`（保留 Pro / Enterprise / LTSC 等版本后缀；Windows Server 等不含 `Windows 10` 的名称不受影响），与桌面客户端 `autostart.rs` 已有的 Windows 11 判定逻辑保持一致；顶部声明 `${StrRep}`，未命中分支与缺失 ProductName 的兜底行为不变。
- **验证与产物**：版本 0.10.6；`tools/check-client-bundles.js` 扩至 **119 项断言**（新增安装页 Windows 11 名称修正与客户端 `v >= 22000` 判定校验）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237；`check-docs`、`check-harness` 通过。实际运行 v0.10.6 安装包进入环境检查页，读取到「操作系统：Windows 11 Pro (Build 26320)」。产物：`desktop/target/release/code-judge-desktop.exe`（4,168,376 字节，SHA-256 `08e5477d3f9132bd23502d5451f5f7e41d6938a14702f10bcf23b90acbf39242`）、`desktop/target/release/bundle/nsis/Code Judge_0.10.6_x64-setup.exe`（300,750,816 字节，约 286.82 MiB，SHA-256 `35cc2971ae4fb42b0d228d416bc75d015778702ea39891f4463a5dd4d7a0db3a`），两者 Authenticode Valid（`CN=Zircon81 Code Judge, O=Zircon81`）；`快捷方式/桌面安装包.lnk` 已指向 0.10.6，旧版产物已清理。

**桌面客户端 v0.10.5：修复许可协议与向导页不恰当换行（2026-12-28）**

- **许可协议分页排版重做（修复「并可使 / 用内置」「完整安 / 装包」「自动上 / 传」等断词与孤立行）**：`make-license-pages.mjs` 改为按实际字宽计算每行容量（CJK 记 2 单位，ASCII 按 Tahoma/MS Shell Dialog 8pt 的逐字符宽度表保守估算；`MAX_UNITS = 99`，小于 412 DLU 静态标签约 103 单位的真实容量，保证 Windows 静态文本不再二次折行）；中文按词典最长匹配分词、行首禁闭合标点/行尾禁开放标点、`的/了` 等单字虚词左粘、`已/未/不/可/将/请` 等右粘、`和/与/及/或` 连词桥接（左右词与连词不可拆开），先贪心填满再对过短末行做整词回拉（widow control）；「仅在系统缺少运行时时启用」改为「仅在系统缺少运行时才启用」避免「运行时 / 时启用」歧义；中文 5 页、英文 5 页、每页最多 12 行；许可中的版本号改由 `tauri.conf.json` 自动同步，不再手改。
- **向导页显式断行与文案修正（中英文同步）**：为会自动折行的标签加入 `$\r$\n` 手工断行，避免系统按字符切词——安装选项页离线/自启说明、确认安装页安装内容与空间说明、环境检查页说明与 WebView2 缺失分支、完成页步骤与安装目录信息、卸载摘要页应用数据与卸载说明、卸载确认页数据位置提示、卸载完成页提示、维护页说明；英文完成页把 `Signature & Trust Center` 改为 `and Trust Center`，修复静态文本把 `&` 当作助记符吞掉的问题；英文欢迎页第一条精简为单行不溢出。
- **维护页语言绑定修复**：`desktop/nsis/reinstall.nsh` 改为在 `MUI_LANGUAGE` 之后包含（`installer.nsi` 同步调整），其 `CJ_REINSTALL_GROUP` / `CJ_REINSTALL_NOTE` 不再被错误编入 1033 语言表，中文界面下维护页分组标题与说明正确显示中文。
- **回归与产物**：版本 0.10.5；`tools/check-client-bundles.js` 扩展至 **118 项断言**（新增许可分页行宽/行数/标点/断词校验、中英文手工断行与 `&` 修复校验、维护页 include 顺序校验）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,168,376 字节，SHA-256 `dd97b911dc2e9bd2a761f8f67263c12a7048d2794f4a418c75f7a3573dc071d6`）、`desktop/target/release/bundle/nsis/Code Judge_0.10.5_x64-setup.exe`（300,749,888 字节，约 286.82 MiB，SHA-256 `714312bb68de6b95a92d0832c74a3b82a69b35502c41551e6d27e94a8406562a`），两者 Authenticode Valid（`CN=Zircon81 Code Judge, O=Zircon81`）；`快捷方式/桌面安装包.lnk` 已指向 0.10.5。已用同源 NSIS 测试包在 150% DPI 下逐页截图中英文核对全部向导页、维护页与卸载页。

**桌面客户端 v0.10.4：全套放大页面适配、统一 CodeJudge 图标与旧产物清理（2026-12-27）**

- **全套向导页面适配 448×300 DLU 窗口**：`make-ui.mjs` 改为基于完整 `modern.exe` 就地生成 `modern_codejudge.exe`（保留 102~111 全部对话框，同时把 103 安装目录、106 安装进度对话框放大至 412×198 DLU，主对话框 105 继续使用 126×48 头部品牌图与控制 1046），`installer.nsi` 同时指定 `MUI_UI` / `MUI_UI_HEADERIMAGE`；新增全幅 `CjWelcomePage`（分组要点与步骤条）、`CjFinishPage`/`CjFinishLeave`（立即启动、打开校验说明链接、安装目录信息框、隐藏上一步/取消并改按钮为「完成」）；新增全幅 `un.CjUninstallConfirmPage`（分组显示「同时删除应用数据与服务器档案」复选框并保留 `/DELETEAPPDATA` 语义）；新增仓库内维护页 `desktop/nsis/reinstall.nsh`（分组框 + 双选项 + 说明，替代 Tauri 原固定布局）；`ShowInstDetails show` / `ShowUninstDetails show` 让进度页完整显示提取/删除明细；目录页输入框高度调为 13u 使路径文字垂直居中；选项、摘要、卸载摘要/完成页重新分配纵向间距，完成页去除重复首句。
- **许可协议页面**：`make-license-pages.mjs` 改用动态规划均衡分页（整段不跨页、标题与后文同页、最短页数下最小化各页行数平方和），每页最多 12 行、行宽 104 单位铺满放大版宽度（中文 5 页、英文 6 页）；许可正文标签高度与按钮/页码/提示位置同步收紧。
- **全站图标统一为 CodeJudge 图标**：`desktop/icons/icon.ico` 重建为 16/24/32/48/64/128/256 多尺寸 ICO；`installer.nsi` 显式设置 `MUI_ICON` 与 `MUI_UNICON` 指向 `${TAURIDIR}\icons\icon.ico`，安装器、卸载器、任务栏/标题栏、开始菜单与卸载列表均使用 CodeJudge 图标。
- **仅保留最新版产物**：清理旧版/中间产物——删除 `desktop/target/debug`（旧调试 exe）、`mobile/android/build/manual`（旧 aligned/unsigned APK）、`CodeJudge-debug.apk.idsig`、`pair-test.gif` 与鸿蒙 `entry-default-unsigned.hap`；现仅保留 `Code Judge_0.10.4_x64-setup.exe`、`code-judge-desktop.exe`、`CodeJudge-debug.apk`（0.3.1）与 `entry-default-signed.hap`（0.2.1）。
- **回归与产物**：版本 0.10.4；`tools/check-client-bundles.js` 扩展至 **115 项断言**（新增全幅页面函数、维护分组页、`MUI_UI`/`MUI_UI_HEADERIMAGE`、`ShowInstDetails`、负宽度禁用、多尺寸 CodeJudge 图标与 `MUI_ICON`/`MUI_UNICON`）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,168,376 字节，SHA-256 `9ba28916b413681ae020455c4ccc82d7c31983b5923a3f0856244ddde5765ea0`）、`desktop/target/release/bundle/nsis/Code Judge_0.10.4_x64-setup.exe`（300,750,248 字节，约 286.82 MiB，SHA-256 `efe6887c1ee38ccd3e3f3ea8dabfd57882c3b3b9f1e8b5e77d0358368d5a89f2`），两者 Authenticode Valid（`CN=Zircon81 Code Judge, O=Zircon81`）；`快捷方式/桌面安装包.lnk` 已指向 0.10.4。已实测中英文全流程页面、覆盖安装维护页、卸载摘要/确认/完成页与图标显示。

**桌面客户端 v0.10.3：修复向导内容裁切 + 放大版安装包界面（2026-12-27）**

- **修复向导页面被裁切的缺陷**：实测 Modern UI 内页可视区仅约 290×126 DLU。此前自定义向导页（尤其许可协议页「上一页/下一页」按钮位于 196u 导致不可见、页码与提示被裁切，安装流程卡在许可协议第一页）以及环境检查、安装选项、安装摘要、卸载摘要/完成页的部分标签超出可视区域。现已将全部自定义页面控件重排到可视区域内（许可页按钮/页码/提示、环境检查全部 6 项信息、选项页全部 4 个复选项、摘要全部条目均完整显示）。
- **界面整体放大**：新增 `desktop/nsis/make-ui.mjs`，基于 NSIS `modern_headerbmp.exe` 生成 `desktop/nsis/modern_codejudge.exe`，将主对话框由 331×222 DLU 放大为 448×300 DLU、内页由 300×140 DLU 放大为 412×198 DLU（窗口约放大 1.35 倍，150% DPI 下约 1014×715 px），加高头部品牌图区域并重排页脚与按钮；`installer.nsi` 通过 `MUI_UI_HEADERIMAGE` 使用该模板，安装器与卸载器同步生效；`build.ps1` 构建前自动重新生成并在预检中校验。
- **自定义页布局随新内页等比放大**：`custom-pages.nsh` 全部坐标按 1.32×/1.38× 重新排布，字体保持 9pt，留白与控件更宽松；许可协议每页恢复 12 行且保证章节标题与后续段落同页（整段分页，不再出现孤立标题或跨页断句）；中文 5 页、英文 7 页。
- **回归与产物**：版本 0.10.3；`tools/check-client-bundles.js` 扩展至 **113 项断言**（新增放大模板与内页尺寸、页面控件全部位于 412×198 DLU 可视区域、许可每页 12 行）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,158,136 字节，SHA-256 `4a82c38b30e2c4b1f10e204678de4b065b88925a8c6bedd7b12de271b5d99c2f`）、`desktop/target/release/bundle/nsis/Code Judge_0.10.3_x64-setup.exe`（300,786,232 字节，约 286.85 MiB，SHA-256 `41497396564e7dddae5bfd0430a90840551167608ee30f7d17a4f2000b62edf5`），两者 Authenticode Valid（`CN=Zircon81 Code Judge, O=Zircon81`）；`快捷方式/桌面安装包.lnk` 已指向 0.10.3。已实测中英文安装向导与卸载向导页面完整显示，并完成临时安装/卸载验证。

**桌面客户端 v0.10.1：安装器高清位图、只读许可协议与中英文适配修复（2026-12-27）**

- **高清安装器视觉（修复模糊 / 裁切）**：`desktop/nsis/make-assets.ps1` 改为按 4 倍分辨率用 GDI+ 矢量方式绘制图形与文字（头部 600×228、侧栏 656×1256，MUI 缩放回 150×57 / 164×314 逻辑区域），版本号从 `tauri.conf.json` 自动读取，解决旧 150×57 / 164×314 位图在高 DPI 下模糊、中文副标题被裁切与版本号滞后（旧图 v0.9.0）；新图采用语言中性的英文品牌文案（Code Judge / Desktop Client / Setup & Pairing 等），在简中与英文界面均适配。NSIS Modern UI 仅支持 24 位 BMP，不能直接渲染 SVG，因此采用 4x 高清过采样。
- **许可协议页重做（禁止选中 / 复制 + 中英文适配）**：移除 MUI 标准许可页（可选中的编辑框、固定 PgDn 提示、双语混排，且旧版 `license_file` 双重 BOM 导致首行字形异常），新增 `CjLicensePage`：使用只读静态文本标签分页展示（每页最多 12 行、上一页 / 下一页按钮、页码，读完最后一页才启用「下一步」），不可选中或复制粘贴；按安装语言分别展示 `LICENSE.zh-CN.txt` / `LICENSE.en.txt` 完整全文（中文 5 页、英文 9 页，不再中英混排）；新增 `make-license-pages.mjs` 生成 `license-pages.nsh` 分页 LangString 与安装目录用双语 `LICENSE.txt`，所有标题 / 按钮 / 页码 / 提示 / 完成页文案中英一一对应，并彻底移除 PgDn 提示。
- **构建预检**：`build.ps1` 构建前自动重新生成许可分页与 4x 高清位图，校验双语许可版本一致、BMP 至少 600×228 / 656×1256、安装器不含 `MUI_PAGE_LICENSE` 且包含自定义许可页；`RELEASE.json` 增加 `branding` 信息。
- **回归与产物**：版本 0.10.1；`tools/check-client-bundles.js` 扩展至 **111 项断言**（新增 4x 位图尺寸、许可分页 / 只读静态标签 / 无 MUI 许可页、双语文案与 `RELEASE.json` branding）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,158,136 字节，SHA-256 `92081a8e5ad0166c0cae4b60e8166a275b115b921a899cfe7790f4a9a2191c9c`）、`desktop/target/release/bundle/nsis/Code Judge_0.10.1_x64-setup.exe`（300,779,216 字节，约 286.85 MiB，SHA-256 `2fd9257352e24643835721facc1a9bf306a4cfec7d8db93f2fce5b66acdcfdbb`），两者 Authenticode Valid（`CN=Zircon81 Code Judge, O=Zircon81`）；`快捷方式/桌面安装包.lnk` 已指向 0.10.1 安装包（解析验证通过）。

**桌面客户端 v0.10.0：启动器命令行模式、离线工作台快捷方式与完整卸载向导（2026-12-27）**

- **启动器命令行与单实例转发**：新增 `LaunchArgs` 解析与 `launch_intent` 命令：`--minimized`（托盘静默）、`--offline`（直接打开内置离线工作台，主窗口驻留托盘）、`--diagnostics`（打开诊断面板）、`--connect <CJ1:标识@IP | 标识@IP | 24 位标识>`（启动后自动连接）、`--no-fullscreen`（以窗口模式启动）；二次启动带入的参数会转发给已运行实例（`cli-connect` / `show-diagnostics` / 离线工作台窗口）。诊断面板显示「启动方式」并新增 `open_install_dir` 与「打开程序目录」按钮；帮助列表补充命令行参数与安装器静默开关说明。
- **安装向导强化**：安装选项新增「开始菜单快捷方式」与「Code Judge 离线工作台」桌面快捷方式（使用 `--offline` 直接打开离线学习资源）；升级安装保留现有快捷方式并沿用离线快捷方式 / 开机自启状态；`CodeJudge-Install.log` 记录产品、版本、架构、目录、语言、系统、用户、全部选项与更新/无快捷方式标志；新增静默/预设开关 `/CJ_AUTOSTART`、`/CJ_NOAUTOSTART`、`/CJ_NODESKTOP`、`/CJ_NOSTARTMENU`、`/CJ_OFFLINE`、`/CJ_NOOFFLINE`。
- **完整卸载向导**：新增卸载信息摘要页（产品版本、安装目录、占用空间、应用数据位置与卸载范围说明）与卸载完成页（按选择提示数据已删除/已保留及发布者证书提示）；卸载同时清理离线工作台快捷方式、许可证、校验说明、安装日志、发布者证书与 WebView2 临时文件；保留确认页的「删除应用数据」勾选。
- **构建与发布校验**：`desktop/build.ps1` 新增版本一致性预检（Cargo.toml / tauri.conf.json / VERIFY.txt / LICENSE.txt）、安装器资源完整性检查（模板、页面脚本、位图、许可与说明）、`-Clean`、`-SkipShortcut`、`-CheckOnly`；构建后强制校验 Authenticode Valid，生成 `SHA256SUMS.txt` 与 `RELEASE.json`（版本、需求、页面、静默开关、产物大小/哈希/签名），并自动把 `快捷方式/桌面安装包.lnk` 指向新安装包。
- **手机下载页链接修复**：`server/client-download.js` 下载按钮改为绝对路径 `/dl/client.apk` / `/dl/client.hap`（原相对链接 `client.apk` 在 `/dl?...` 地址下会被解析为 `/client.apk` 并返回 404）；同时为旧路径 `/client.apk` / `/client.hap` 增加 302 跳转到固定下载路由。已重启本机服务并实测下载页与 APK/HAP 下载正常。
- **回归与产物**：版本 0.10.0；`tools/check-client-bundles.js` 扩展至 **110 项断言**（新增启动器命令行/二次启动转发/程序目录、安装与卸载向导页、静默开关、离线快捷方式、RELEASE.json 与快捷方式、下载页绝对链接与旧路径跳转）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,158,136 字节，SHA-256 `35d60658e23d577cce293ebad39da26c29ae1cc018981b38e4a7edf0c0667baa`）、`desktop/target/release/bundle/nsis/Code Judge_0.10.0_x64-setup.exe`（300,725,208 字节，约 286.79 MiB，SHA-256 `002feef8c557309b1bc21d7092de426376470250dd0027e3daaca12cabf067b9`），两者 Authenticode Valid（`CN=Zircon81 Code Judge, O=Zircon81`）；`快捷方式/桌面安装包.lnk` 已指向 0.10.0 安装包（解析验证通过）。

**桌面客户端 v0.9.0：连接器与平台双窗口并行 + 全流程安装向导（2026-12-27）**

- **双窗口与 Alt+Tab 切换**：连接成功后连接器窗口不再隐藏，与全屏判题平台窗口同时保留在任务栏；可直接按 `Alt+Tab` 切换。新增 `focus_platform` 命令与连接器顶部「切换到判题平台」按钮（`switchPlatform`），关闭平台后连接器保持打开并恢复聚焦；判题平台标题改为「Code Judge · 判题平台」，已打开平台时再次点连接会自动切回平台窗口；关闭连接器窗口仅隐藏到托盘，避免在平台仍打开时丢失连接器。
- **高级安装向导**：`desktop/nsis/installer.nsi` 基于 Tauri 2.13.1 官方模板定制，配合 `desktop/nsis/custom-pages.nsh` 提供完整步骤：语言选择（简体中文 / English）→ 欢迎页 → 双语许可协议（`LICENSE.txt`，写入安装目录）→ 安装环境检查（系统/架构/现有版本/WebView2 运行时）→ 安装位置 → 开始菜单文件夹 → 安装选项（创建桌面快捷方式 / 开机自动启动托盘）→ 安装摘要确认 → 安装进度 → 完成页（立即启动 + 打开校验说明链接）。新增品牌头部位图 `header.bmp`（150×57）、侧栏位图 `sidebar.bmp`（164×314）与生成脚本 `make-assets.ps1`；安装选项写入 `CodeJudge-Install.log`；开机自启写入当前用户 `Run\Code Judge` = `"<安装目录>\code-judge-desktop.exe" --minimized`，升级时默认沿用已有设置；`hooks.nsh` 附带并清理许可协议/校验说明/发布者证书，`PREUNINSTALL` 清理额外文件，沿用自定义目录保护、禁止降级与 WebView2 临时文件清理。
- **回归与产物**：`desktop/Cargo.toml`、`desktop/tauri.conf.json` 版本 0.9.0；`tools/check-client-bundles.js` 扩展至 **108 项断言**（新增双窗口/Alt+Tab、`focus_platform`、自定义模板与位图/许可协议/选项页/摘要页/钩子清理）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,148,920 字节，SHA-256 `92578a2efaa45fc9ffc623cd388debea9536aa2d05ec44b760d6bcf44dabd702`）、`desktop/target/release/bundle/nsis/Code Judge_0.9.0_x64-setup.exe`（300,724,360 字节，约 286.78 MiB，SHA-256 `552b848da89cfb8d1ab24213e607e5b2e2c4d98140839c4efd1a034929d1330f`），两者 Authenticode Valid（`CN=Zircon81 Code Judge`）；`快捷方式/桌面安装包.lnk` 已指向 0.9.0 安装包（解析验证通过）。

**桌面客户端 v0.5.1 与安装器加固（2026-12-27）**

- **修复安装器审查发现的问题**：`bundle.windows.allowDowngrades` 改为 `false`，已安装更高版本时安装器会拒绝旧版本覆盖；新增 `desktop/nsis/hooks.nsh`（`nsis.installerHooks`），在安装完成与卸载后删除 `offlineInstaller` 释放到 `%TEMP%` 的 `MicrosoftEdgeWebView2RuntimeInstaller.exe`（约 127 MiB）及旧下载引导残留 `MicrosoftEdgeWebview2Setup.exe`；不再遗留临时大文件，其余行为保持仅当前用户安装（无需 UAC）、不修改系统服务 / 驱动 / 防火墙 / 环境变量 / hosts。
- **开机自启与托盘后台运行**：新增 `desktop/src/autostart.rs`（`RegGetValueW` / `RegSetKeyValueW` / `RegDeleteKeyValueW`，仅操作 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 的 `Code Judge` 值，写入 `"<exe 路径>" --minimized`；关闭时删除该值）；应用收到 `--minimized` 启动参数时主窗口隐藏、仅驻留托盘，点击托盘图标即可显示。连接页右上角新增「开机自启 · 开/关」胶囊开关（`autostart_status` / `set_autostart`），托盘菜单新增带勾选的「开机自动启动（托盘）」并实时同步；托盘菜单同时新增「启动本机服务」「停止本机服务」与分隔线，全屏切换优先作用于当前聚焦窗口。
- **我的服务器（服务器档案 v2）**：`recent.json` 升级为带 `name`（别名，≤24 字）/`pinned`（置顶）/`count`（连接次数）/`last_ok`（最近可达时间）的 v2 记录，旧文件自动兼容（`serde(default)`），最多保存 48 条、展示 24 条（置顶优先，同组按最近连接时间倒序）。新增命令：`rename_server`、`pin_server`、`test_servers`（多线程并行探测所有已保存服务器的连通性与证书，返回可达 / 延迟 / 自动发现地址并回写新 IP 与最近可达时间）、`export_servers`（导出 `CodeJudge-Servers.json` 到下载目录）。界面升级为「我的服务器」：搜索过滤、星标置顶、双击或 ✎ 内联编辑别名（Enter 保存 / Esc 取消）、在线 / 离线 / 检测中状态与耗时徽标、「检测全部」、「导出档案」。
- **服务与诊断增强**：新增 `restart_service`（先停止再启动本机服务，平台窗口打开时拒绝）；连接页本机服务区新增「重启服务」按钮；「测试连接」在验证服务器身份后继续请求 `/api/health`，结果附带题库题数、Python 版本、Node 版本与隔离方式；运行诊断新增操作系统版本（Windows 11 按 Build 识别）、WebView2 运行时版本、开机自启状态、本地服务目录、程序路径、导出目录、服务器档案数，并全部写入 `CodeJudge-Diagnostics.txt`。
- **快捷键**：新增 `Ctrl+F` 聚焦服务器搜索、`Ctrl+L` 聚焦服务器标识输入框。
- **回归与产物**：`desktop/Cargo.toml`、`desktop/tauri.conf.json` 版本升至 0.5.1；`tools/check-client-bundles.js` 扩展至 **82 项断言**（版本 / 禁止降级 / 安装钩子清理临时文件 / 服务器档案 UI 与命令 / 自启与托盘联动 / 诊断环境字段 / `--minimized` / 托盘增强）；测试总数仍为 251（core 81 / ui 140 / env 16 / diag 14），默认 237。产物：`desktop/target/release/code-judge-desktop.exe`（4,083,712 字节）与 `desktop/target/release/bundle/nsis/Code Judge_0.5.1_x64-setup.exe`（300,618,132 字节，约 286.69 MiB，SHA-256 `c2aac58d9e7e555e226534144865ab8f196882758ac423c5286bdfc32d2e27ca`，未做 Authenticode 签名）；`快捷方式/桌面安装包.lnk` 与 `桌面客户端程序.lnk` 已指向 0.5.1 产物。


登录限速计数仅存于内存，重启清零。持久化会引入解锁流程，且本平台面向局域网短时使用，不设该机制。

### 6.3 超级管理员

内置管理员为保留账号，权限高于普通管理员。

| 属性 | 学生 | 管理员 | 超级管理员 |
|:--|:--|:--|:--|
| 身份标签 | 灰 | 橙 | 金 |
| 可被改角色 | 是 | 是 | 否 |
| 可被删除 | 是 | 是 | 否 |
| 可被重置口令 | 是 | 是 | 否 |
| 可被批量操作 | 是 | 是 | 否 |

`role` 字段仍为 `admin`，另设 `super` 标记。既有 `u.role === 'admin'` 判断无需修改，`super` 仅表示等级更高且不可被操作。

保护实施于三处：`setRole`、`removeUser`、`resetPassword` 全部返回 403；批量接口前置拦截；前端对超管行不渲染操作按钮，勾选框禁用。

超管有且仅有一个。`super` 的唯一来源是 `builtin`，注册流程无法产生，`setRole` 仅在 admin 与 student 之间切换。启动时执行归一化：保留内置账号，其余摘除标记（账号保留，降为普通管理员）。存在两个超管时相互保护，保护机制会互相抵消。

### 6.4 权限矩阵

| 能力 | 未登录 | 学生 | 管理员 |
|:--|:--|:--|:--|
| 题库 / 判题 | 401 | 允许 | 允许 |
| `/data/*.json` 静态文件 | 401 | 允许 | 允许 |
| 提交历史 | 401 | 仅本人 | 全站 |
| 读 / 删他人记录 | 401 | 403 | 允许 |
| `/api/admin/*` | 401 | 403 | 允许 |

草稿按账号隔离：`localStorage` 键含用户 id，服务端 `data/drafts.json` 按 user id 分节。

### 6.5 后台功能

| 模块 | 内容 |
|:--|:--|
| 概览 | 用户数、管理员数、提交总数、通过次数；7 天提交趋势（双段柱 + 环比）；按班级的人数、近 7 天活跃与作业完成率 |
| 排行榜 | 全站和班级榜，查看做题、打卡与考试分项，按提交或通过题数排序，导出筛选结果 |
| 用户 | 按班级、角色和活跃度组合筛选，导出清单，查看个人提交，按页选择并批量操作 |
| 班级 | 按成员、班名和备注搜索，查看学情与班级榜，管理成员及未分班学生，导入导出名单 |
| 最近提交 | 考生、题号、来源、日期和判题结果筛选，测试点进度、签名校验、本页通过率 |
| 题库 | 720 题的题号、标题、专题、难度、分值、测试点数、通过率、引用计数 |
| 作业 | 发布、按名称或班级查找、48 小时内截止提醒、未完成名单、按班级导出成绩 |
| 发布考试 | 标题、时长、题目范围、技术栈、应考人（可按班级快速勾选） |
| 考试记录 | 未开始、进行中和已结束场次筛选，交卷人数、收卷、成绩明细（含违规记录）、重判 |
| 操作审计 | 按操作人、对象、动作、日期和结果筛选，日志链校验、水印反查、导出所有匹配记录（最多保留最近 2000 条） |
| 水印反查 | 查找指纹及相关题目，交叉核对访题与提交记录 |
| 系统 | 运行环境、队列负载、提交存储格式、文件大小、诊断摘要导出、备份与恢复 |

发布考试与保存题目之前，后台会刷新一次服务端状态再作判定。后台缓存的列表最长可能滞后 15 秒，此期间其他操作者可能已发布或结束考试，依据旧数据判定会得出与服务端不一致的结论。

后台自动刷新分两档：存在进行中的考试时为 5 秒，其余情况为 15 秒；页面不可见时跳过。页头另设手动刷新按钮。

### 6.6 审计动作映射

审计记录在服务端以动作码落盘（形如 `class.addMembers`），后台显示时按映射表转为中文名称。

映射表位于 `public/js/admin.js` 的 `AUDIT_LABELS`，按功能域分组维护。未登记的动作码按原样显示，不产生空白项。

| 域 | 动作码 |
|:--|:--|
| 用户 | `user.role`、`user.password`、`user.delete`、`user.bulkRole`、`user.bulkDelete`、`user.kickSession` |
| 题库 | `question.update`、`question.import`、`question.bulkPublish`、`solution.save` |
| 考试 | `exam.start`、`exam.end`、`exam.update`、`exam.delete`、`exam.rejudge` |
| 班级 | `class.create`、`class.update`、`class.delete`、`class.addMembers`、`class.removeMembers`、`roster.import` |
| 作业 | `assignment.create`、`assignment.update`、`assignment.delete`、`assignment.submit`、`assignment.settle` |
| 系统 | `data.backup`、`data.restore.verify`、`data.restore.apply`、`watermark.resolve`、`integrity.resign` |

新增埋点时须同步登记映射，否则该动作在审计表中以英文码显示。该一致性由 `tools/check-audit-labels.js` 双向校验：服务端每个埋点均有映射，映射表内不存在服务端未使用的条目。

## 7 客户端状态持久化

### 7.1 存储分层

| 状态类别 | 存储位置 | 是否跟随账号 |
|:--|:--|:--|
| 草稿、已通过题号、当前题、自测卷 | `localStorage`（键含 userId）+ 服务端 | 是 |
| 通知偏好（静默、提示音、系统通知、总开关） | `localStorage`（键含 userId）+ 服务端 | 是 |
| 界面设置（主题、字号、分栏比例、编辑器高度、初始模板、提示已读、提醒标记、通知历史、上次专题） | `localStorage`（键含 userId）+ 服务端 | 是 |
| 笔记、收藏、作业完成度、考试作答 | 服务端 | 是 |
| 条款同意记录 | `localStorage`（设备级） | 否 |
| 同场多标签页检测 | BroadcastChannel 在线应答（同源、同账号、同场考试） | 否 |
| 后台导航折叠状态 | `localStorage`（设备级） | 否 |

`localStorage` 按 origin（协议 + 主机 + 端口）隔离。服务器重启后访问地址变化时，浏览器视为不同站点，本地数据不可见。典型情形：

```
localhost:3000   →  127.0.0.1:3000     主机不同
:3000            →  :8080              端口不同
192.168.1.5:3000 →  192.168.1.6:3000   局域网 IP 变化
```

上述情形均不属于更换浏览器或清除缓存，但浏览器确实将其判定为新站点。因此需要跨会话保留的用户数据均在服务端存有权威副本，本地仅作缓存。

### 7.2 草稿

| 时机 | 行为 |
|:--|:--|
| 输入 | 本地 0.6 秒防抖 + 服务端 3 秒防抖 |
| 点击保存 / `Ctrl+S` | 本地立即写入，服务端立即推送（不等待防抖） |
| 启动 | 先读本地，再从服务端补齐本地缺失的条目 |

同步策略为本地优先：本地存在记录表示该设备上的版本更新，服务端旧版本不得覆盖。

容量限制：每人最多 300 条，单条 64 KiB 字符，超出时淘汰最旧记录。写入通过 `writeGate` 串行化，避免并发读-改-写互相覆盖。

推送值在调用时固定，不在定时器回调中重新读取。编辑器初始化时会 `setValue` 一次模板，若该次定时器未被后续输入重置，回调取到的仍是模板，服务端将存入用户未曾写过的代码。

### 7.3 通知偏好

服务端存于 `data/notify-prefs.json`，按 userId 隔离，仅接受 `enabled`、`silent`、`sound`、`native` 四个布尔字段。

```
GET  /api/notify/pref    取当前用户偏好（无记录时 pref 为 null）
POST /api/notify/pref    保存
```

同步逻辑集中于 `applyUser`，覆盖登录、启动时已登录、改密后重登三条路径：

1. 读取本地按键分组的缓存，立即可用
2. 从服务端拉取，以服务端为准
3. 服务端无该用户记录时，将本地值作为初始值上传

本地键为 `pyexam:notify:pref:<userId>`。早期版本使用单一全局键，同一设备切换账号会继承前一个账号的偏好；按用户隔离后两侧口径一致。

### 7.4 界面设置

统一由 `public/js/settings.js` 管理。

```js
import { getSetting, setSetting, syncSettings, onSettingsChange } from './settings.js';

const ratio = getSetting('splitRatio', 0.5);   // 读：本地缓存，服务端为准
setSetting('splitRatio', 0.6);                 // 写：本地立即生效，防抖推送服务端
```

| 位置 | 作用 |
|:--|:--|
| 服务端 `data/user-settings.json` | 权威副本，按 userId 隔离 |
| `localStorage` `pyexam:u:<userId>:<key>` | 缓存，断网可用 |
| `GET/POST /api/user/settings` | 读取 / 合并保存 |

同步时机同通知偏好。服务端采用合并保存而非整体覆盖，前端仅修改单个键（如字号）时不会清除其他键（如主题、分栏）。

设置变更需重新作用于界面时，通过订阅接口响应：

```js
onSettingsChange((changed) => {
  if (changed.includes('theme')) paint(currentMode());
});
```

### 7.5 界面布局记忆

两处可调节的布局尺寸按账号保存（经 `settings.js`），换设备后保持。

| 位置 | 调节对象 | 取值范围 | 复位方式 |
|:--|:--|:--|:--|
| 题面与代码之间 | 左右占比 | 25% – 75% | 双击、方向键 ±2% |
| 编辑器右下角 | 编辑器高度 | 180px 起 | 双击、上下键 ±20px |

两项仅在视口宽度不小于 1080px 时生效。窄屏为上下单列布局，不存在左右占比，拖动条完全隐藏。

编辑器高度上限随视口变化（`min(900, innerHeight × 0.85)`）。固定为 900px 时，768px 高度的笔记本上允许拖至超出可视区域，底部手柄被顶出屏幕后无法再拖回。视口变矮时自动收缩。

高度通过内联 `height` 设置，不使用 CSS 变量。实测 `height: var(--h, 420px)` 在 Chrome 中不生效（变量可设置、可读取，高度不变），内联样式不受此限制。

### 7.6 设备级状态

以下状态与设备或会话绑定，不随账号迁移：

| 状态 | 依据 |
|:--|:--|
| 条款同意记录 | 同意行为针对当前浏览器，且闸门在登录之前生效 |
| 多标签页检测 | 同场考试页面在线应答，仅作复核线索 |
| 后台导航折叠 | 由当前窗口尺寸与使用习惯决定 |

### 7.7 免责声明闸门

新用户首次打开页面时出现不可关闭的闸门，须阅读条款并勾选同意后方可使用。

四项实现约定：

| 做法 | 依据 |
|:--|:--|
| 不提供关闭按钮 | 提供「稍后再说」等同于跳过同意环节 |
| 同意按钮默认禁用 | 须主动勾选方可点击，避免未阅读即确认 |
| 点击「不同意」不关闭，仅说明无法使用 | 提供「返回」会造成可绕过的误解，实际无其他入口 |
| 同意记录携带版本号 | 条款版本变更后旧记录失效，重新征询 |

条款正文仅维护一份，定义在 `public/js/site-info.js`。页脚不再直接展开长文，只保留「使用帮助」「免责声明」两个按钮；点击后分别以弹窗展示。首次访问的条款闸门仍从弹窗内的 `#disclaimerCol` 克隆正文，避免两处措辞与条目数量不一致。

「使用帮助」弹窗按「快速开始 / 学生使用 / 教师·管理端 / 判题说明 / 常见问题」五个页签组织；页脚与管理后台页脚共用同一组按钮与弹窗，管理后台打开帮助时默认定位到「教师 / 管理端」。

闸门不阻塞 `boot()`。其为 `position: fixed` 遮罩层，覆盖界面即可；在模块顶层 `await` 该闸门会使 `boot` 挂起，导致题库不加载、按钮不绑定、`/api/mode` 不发起请求，用户点击「同意」后仍需等待一轮初始化。

绕过闸门的环境（自动化测试、脚本）会因此完全挂起，页面空白且无任何错误输出。详见 18.2 节。

**条款正文的撰写约束**

免责声明面向使用者公示，仅陈述效果与边界，不涉及实现细节。以下三类内容不得写入：

| 不得写入 | 原因 | 应表述为 |
|:--|:--|:--|
| 隔离方式的实现（容器、沙箱、具体限额数值） | 暴露防护机制后可被针对性试探 | 在受控环境中运行，受资源与时长上限约束 |
| 加密算法与密钥文件位置 | 指明攻击面 | 对传输过程与存储内容采取加密措施 |
| 监考与追溯的具体手段 | 规避方式随说明一并公开 | 启用约束措施并留存核查记录 |

违反上述约束会削弱防护有效性：条款公示的是边界，不是实现清单。

**使用帮助正文的口径**

使用帮助与免责声明采用同一口径：只描述使用者可见的功能、操作与规则，不出现具体技术组件名称、命令行、部署结构、模型来源、隔离实现与检测项目清单。2026-12-21 修订（声明版本 1.4）要点：

| 模块 | 调整 |
|:--|:--|
| 免责声明 | 扩为 21 条：新增「违规处理」「提交内容与授权」「未成年人保护」「联系与反馈」，拆分「知识产权」与「个人信息与数据保护」，补全考试申诉与数据权利；统一去掉隔离实现、完整性校验方式、密钥文件、模型来源与检测手段等表述 |
| 使用帮助 | 保持五个页签；学生端新增「测试点分档与得分规则」并细化作业与 AI 使用规范；管理端补充判题参数分档权重与学生可选模型勾选配置；判题说明新增「按反馈改进代码的建议」；去掉离线判题技术栈、命令行恢复、来源标识形式与检测行为清单等实现细节 |

**版本管理**

版本号定义于 `public/js/site-info.js` 的 `DISCLAIMER_VERSION`，`terms.js` 的 `TERMS_VERSION` 直接引用该值，并渲染到弹窗内的 `#disclaimerVer`。条款正文一经变更必须递增版本号，否则既存使用者的同意记录仍然有效，新条款对其不生效。

`check-terms` 从页面公示的版本号读取比对基准，不硬编码具体值，因此递增版本不会导致该用例失败。其余浏览器回归脚本为绕过条款闸门，会预置带版本号的同意记录（`tools/` 下约 100 个脚本）；升级 `DISCLAIMER_VERSION` 时必须同步替换这些脚本 `pyexam:terms` 记录中的版本号，否则脚本会被闸门拦截。

## 8 练习与考试

同一题库，两种使用方式。默认进入练习模式；考试由管理员在 `/admin.html` 发布，学生端每 15 秒轮询发现，点击「进入考试」后进入全屏并开始计时。

发布后学生需点击「进入考试」解锁题面。刷新后需重新进入，服务端保留本场已计次数。

#### 本机模型

- 新增 paraphrase-multilingual-MiniLM-L12-v2 多语言检索（Xenova 量化 ONNX），权重和索引位于 tools/local-ai/multilingual。运行 node tools/local-ai/retrieval.mjs 可重建当前题库索引。改题后按内容自动计算新向量。模型在本机服务按需加载，闲置两分钟释放。查询不发送给外部服务。
- 练习题上方的智能找题支持用自然语言跨专题检索、相似题和难度更高的未通过题。正式考试时学生接口暂停。后台题库支持按题意检索，编辑页可核对相似题、参考近邻难度及题型。批量导入支持拖放、预检和现有题库比对。发布考试可按考点、难度推荐已发布题，再手动加入和核对。语义结果仅供参考，不自动修改、发布或判定重复。


- 截图识别在浏览器中运行，模型和运行组件保存在 public/js/ocr。使用 Tesseract.js 6 和 @tesseract.js-data/eng 的 4.0.0_best_int 模型。建议上传保留完整短码的原始裁剪图。仅候选码或手工文本参与查询。
- 选择 AI 语义查重后在本机服务器按需运行 jinaai/jina-embeddings-v2-base-code 的量化 ONNX 模型（Apache 2.0）。模型卡和权重在 tools/local-ai/weights。部署需带上 tools/local-ai，跨平台迁移时在该目录运行 npm ci --ignore-scripts 安装对应运行组件。未启用时不加载模型。
- 查重可选单题或全卷。跨语言选项自动启用 AI，同题异语言只按语义分筛选。同语言综合词法片段、语法树子树与语义分。Python 使用独立语法解析器，C/C++ 使用 C++ 语法解析器生成规范化子树指纹；解析有错误的代码退回词法片段，统计显示解析和回退数量。长程序按 384 个模型词元分段，相邻重叠至少 80 个词元，尾段向前补齐。展示最高分片段的词元区间（从 1 开始），并非源码行号。共享模板可能提高局部得分，结果仅供复核。
- 后台一次执行一个查重任务，支持停止。按题处理，重复代码复用特征，最多缓存 4096 个片段向量，空闲 2 分钟释放工作线程。最多返回 2000 组，优先非短程序。多题命中计数仅覆盖本次返回结果，可缩小到单题复核。报告列出同题提交前 2 分钟内的输入、切屏等线索，不改变违规计点或成绩。

#### 监考与查重

后台「考试记录 → 监考复核」可筛选未提交代码、连续 5 分钟无操作、有新线索或被强制交卷的考生。展开时暂停自动刷新，以免打断核查，点击「刷新监考」更新。未指定名单的场次使用当前学生名单，未提交不代表缺考。

- 在「判定与处罚规则」选择日常测验、标准机考、阶梯扣分或限时冻结，再保存本场规则。每个行为权重 1～10 点，阈值 1～30 点，同类合并间隔 2～120 秒。保存后保留已有点数，下一次有效事件按新规则判定。
- 单阶段模式下每场选择一种处置方式，可仅提醒、强制交卷、每次扣 1～100 分或冻结 1～1800 秒。扣分或冻结后点数归零，可重复触发。冻结期间考试继续计时，禁止编辑、试运行与提交。成绩按原始得分减累计扣分，最低为零。人工撤销会解除冻结并撤回本场该考生的全部自动扣分，须填写原因。
- 勾选多阶段处罚后可设 1～8 级，每级独立累计，达到阈值即执行一次并清零进入下一级，超出点数不结转。末级循环，交卷仅限末级。修改规则保留阶段序号和点数，阶段超出新范围时按末级处理。清零计次会回到首级。
- 在逐笔处罚中可撤销新版自动处罚并填理由，原记录保留，不回退阶段、不撤销其他笔。已发提醒无法收回，已过去的冻结时间不补时，整场结束后不能恢复交卷。旧数据未保存逐笔明细的仍可整体处理。
- 同一题切屏、失焦、退出全屏或多标签后 60 秒内出现输入异常，可在监考筛选中查看关联提示，不叠加处罚。
- 单次大段输入、无操作、同题同语言 15 秒内相邻提交增长至少 300 字符只供复核。查重可选局部复用，重合至少 35 个不同片段时按较短程序的片段覆盖率筛选，同时列出整体相似度。
- 默认规则下，外部粘贴和拖入均拦截。服务端将 5 秒内重复操作合并，累计 3 次自动收卷，保留已有成绩。切屏、失焦、退出全屏、右键、快捷键、多标签和无操作只记录线索，最近保留每人每场 200 条事件。无操作检测只使用活动时间，不上传按键或剪贴板内容。
- 老师可发送提醒、记录复核结论、清零计次或强制交卷，操作须填写理由并留审计。确认或排除只记录结论。强制交卷后仅在本场仍进行时可恢复作答并清零计次。全员交卷会提前结束，不能再恢复。
- 查重默认比较同一道题、同语言的最佳提交。勾选加查后，每人每题额外检查最近五次留存提交。每对考生每题优先保留非短样本中相似度最高的一组，点击对照查看当次代码和时间。按词法片段归一化变量名并跳过注释，比较连续 7 个词元构成的片段集合。默认阈值 85%，较短或重合片段少的结果可手动展开。支持并排查看代码、时间及匹配行高亮（词法或语法树证据）。模板、短答案和共用思路容易相似，结果不直接影响成绩。浏览器上报可能缺失，无法判断其他设备上的行为。

| 能力 | 练习模式 | 考试模式 |
|:--|:--|:--|
| 查看参考答案 | 随时可看（含未作答题目） | 接口一律 403 |
| 提交历史（含源码） | 可见、可回填 | 接口一律 403 |
| 判题详情 | 公开样例可展开输入 / 期望 / 实际 | 仅返回通过数，不返回 `firstDiff` |
| 题目提示 `hint` | 显示 | 下发时清空 |
| 每题统计 `/api/stats` | 正常 | 返回 `examLocked: true`，不透露作答情况 |
| 提交记录 | 写入历史 | 仅记入本次考试，不混入历史 |
| 时间限制 | 无 | 倒计时，到时自动交卷 |
| 题目范围 | 全部 24 个专题 | 发布时给定题单，题单外一律 403 |
| 参与范围 | 全体 | 名单内用户（未指定名单时为全体学生） |

权限判定在服务端实施。前端收起面板仅影响体验，直接请求 `/api/solution/:id`、`/api/submissions`、`/api/judge` 仍返回受限结果。

### 8.1 练习模式的答案可见性

练习模式下参考答案随时可见，不设「通过后解锁」门槛。该门槛限制的是正在学习的用户，对有意绕过者无效，且考试模式本身已对参考答案接口返回 403。

### 8.2 模式判定的粒度

模式判定按用户而非整站。早期版本为整站单一模式，一场考试开启后所有页面访问者均被拉入考场；引入账号体系后改为按用户判定，否则以下三类用户会受到影响：

| 用户 | 整站模式下的行为 | 按用户模式下的行为 |
|:--|:--|:--|
| 不在应考人名单内的学生 | 被拉入考场，无法作答 | 保持练习模式 |
| 已交卷学生 | 刷新后回到考试界面，可重复交卷 | 停留于等待页，仅显示倒计时 |
| 管理员 | 被锁定在考场之外 | 不进入考试模式，可正常管理后台 |

实现为 `getMode(userId)`：服务端在返回模式前检查 `participants`，名单中无该用户时返回 `practice`。

判题接口同样按用户判定（`isExamActiveFor(userId)`）。若使用全局判定，名单外学生练习时提交将被按考试处理：不写入提交记录、不回传 `expected`，用户侧无任何异常提示。

### 8.3 考试状态机

```
pending  ──到达 startAt──▶  active  ──┬──到达 endsAt──────▶ ended
                                      ├──全部应考人交卷──▶ ended
                                      └──管理员手动收卷──▶ ended
```

全部应考人交卷即结束整场考试，不等待时间到达。一场 60 分钟的考试若全班 20 分钟交完，剩余 40 分钟仍锁定所有练习页面且管理员无法收卷，无实际意义。

应考人范围：

- 指定时：仅指定用户
- 未指定时：全体学生（「所有学生均可参加」与「全部交卷即结束」互为对应）

判定使用 `every` 而非比较人数。`participants` 可能包含已删除账号，此类账号不会出现在 `submitted` 中，按人数比较永不相等。

已结束的考试不再占用时间窗。提前结束的考试状态为 `ended`，但 `endsAt` 仍为原定未来时刻；若重叠检查仅依据时间窗，该场已无人参与的考试将持续阻塞新考试，且错误信息表现为「时间重叠」。

### 8.4 应考人名单

| 配置 | 可参加范围 | 结束条件 | 适用场景 |
|:--|:--|:--|:--|
| 填写名单 | 仅名单内用户 | 时间到达或全部交卷 | 指定班级、补考 |
| 不填写名单 | 全体学生 | 时间到达或全部交卷 | 全年级统考 |

名单在 `/admin.html` 的「发布考试」中勾选，每行三个，显示为「账号（昵称）」。昵称与账号相同时仅显示一次。

### 8.5 交卷后处理

学生交卷后若整场考试尚未结束，页面由不可关闭的遮罩覆盖，仅显示倒计时。

交卷仅表示该用户不再作答，整场窗口仍在进行。此时返回题库可查看题面并转交仍在作答者。采用「允许关闭但记录违规」的方式同样无效，关闭后内容已被读取，事后记录无法补救。

倒计时归零后自动刷新，返回完整题库。

### 8.6 出题验收、考后报告与重判

- 练习、题目预览和编辑校对共用题面格式，依次展示题目描述、建模要求、输入格式、输出格式、数据范围、样例输入与输出、样例说明。可选内容为空时省略。编辑器可直接填写题型、建模要求与样例说明，并在保存前展开题面预览。旧题面中独立成段的「**题型**」「**类设计**」「**建模要求**」「**样例说明**」会自动分栏，无需迁移题库。
- 组卷和作业选题支持按题号、标题、专题、题型和难度组合搜索。组卷时搜索只改变可见选项，全选匹配项会保留搜索结果外已选的题目。可运行 `node tools/check-statement.js` 核对全库题面分段和水印保留情况。
- 管理后台「题库」默认每页显示 12 张卡片，可切到表格或一次显示全部。宽屏使用左侧专题目录，窄屏用专题下拉框。顶部统计按全库计算，点击可筛出难度至少 90%、通过率低于 30% 或暂无提交的题目。搜索框支持多个关键词，用空格隔开，所有关键词都要匹配。题型搜索读取题面开头的「**题型**：」标注。
- 点击题名预览，用左右方向键切题，Esc 关闭。勾选可跨页保留，批量上下架会处理所有已选题目，包括当前筛选范围外的题目。「导出清单」导出当前筛选结果的全部页，若只需已选题目，先清空筛选再勾选「只看已选」。
- 管理后台「编辑题目」支持维护公开样例、判题用例与参考解。保存已发布题目、上架草稿或发布正式考试时，后台使用参考解运行公开样例与全部判题用例，通过后方可保存或发布。考试限定语言时检查对应语言的参考解；不限语言时使用该题可运行的一份参考解。批量导入的题目先作为草稿保存。
- 整场考试结束后，管理员可在「考试记录 → 成绩」查看逐题作答统计、失败类型、薄弱专题与建议补练，并导出学情 CSV。学生可在「考试中心」查看个人报告。
- 管理员修正用例与参考解后，可在成绩页选择题目并填写原因发起重判。重判使用修订用例与原考试分值，验收与判题全部完成后一次性更新结果，保留最初成绩、本次前后成绩与原因。旧记录缺源码、可能被截断或无法确认原语言时跳过。

**按全部提交重判**

考试期间每次提交都留档（单题上限 20 份，含源码、语言、判定与签名），而不是只保留最佳作答。重判时对**每份提交**分别按修订用例判题，再按人取最佳：

- 通过数高者优先
- 通过数相同时取得分高者

只重判「历史最佳」时，若那次最佳是在旧用例下偶然通过的，换用例后可能不如另一次提交，而那次提交早已被覆盖。

**预览后确认**

重判分两步，避免用例改错时直接覆盖全班成绩：

| 步骤 | 请求 | 行为 |
|:--|:--|:--|
| 预览 | `POST /api/admin/exams/:id/rejudge`，body 带 `preview: true` | 按修订用例试判全部提交，返回逐人分数变化，**不写盘** |
| 确认 | 同上，不带 `preview` | 重新判题并写入成绩，保留变更记录 |

预览结果包含参与人数、提交份数、发生变化的人数，以及每人的原通过数 / 新通过数 / 原得分 / 新得分。

判题任务失败或环境异常时不写入任何成绩，已发布成绩照常可查。

### 8.7 错因与间隔复习

「学习 → 错题本」按错因与复习状态筛选。编译错误、超时等技术问题预填可识别错因；边界条件、输出格式等原因可手动标记。

练习题订正通过后三天安排同专题复习题，优先选择难度相同且未通过的题目；题库无合适题目时复做原题。到期再次通过后标记为「复习已通过」。

**四态**

| 状态 | 判定 |
|:--|:--|
| 待订正 | 最近一次提交未通过 |
| 等待复习 | 已订正通过，三日复习尚未到期 |
| 到期复习 | 已订正通过且已满三日 |
| 复习已通过 | 复习题在到期后再次通过 |

**回放必须按时间正序**

`listReviews` 按提交时间从早到晚回放，用「先错后对」把待订正推进到等待复习。

早期实现写作 `history.reverse()`，隐含假设 `readSubmissions` 返回新到旧。但该方法不排序：JSON 后端按文件中的数组顺序，SQLite 后端按查询顺序，两者都不保证时间序。

顺序一旦反转，会先处理「订正通过」再处理「做错」，状态最终被改回待订正，导致所有错题永久停留在第一态：三日复习从不安排，到期复习与复习已通过两态从不出现，而接口与界面都不报错。

现改为显式排序，不依赖存储实现的返回顺序。`check-study-review.js` 用「打乱 submissions 数组后结果一致」验证这一点。

**界面**

状态筛选为带计数的胶囊按钮而非下拉：状态只有四种，按钮直接列出数量，「到期复习 1」比一行汇总文字更能推动人动手。错因保留下拉，因其有八类，按钮排开会挤成两行。

单条按状态着色左侧边条，到期复习另用主色按钮突出。

### 8.8 打卡与活跃统计

「学习 → 打卡」以贡献图的形式呈现最近一年的提交分布，并在上方给出四项指标。

`GET /api/heatmap` 返回 `{ days, summary }`：

| 字段 | 内容 |
|:--|:--|
| `days` | 有提交的日期与次数，升序排列。无提交的日期不出现在数组中，由前端按网格补零 |
| `summary.activeDays` | 有提交的天数 |
| `summary.total` | 累计提交次数 |
| `summary.currentStreak` | 当前连续天数 |
| `summary.longestStreak` | 历史最长连续天数 |
| `summary.bestDay` | 单日最高次数及其日期 |
| `summary.thisWeek` / `lastWeek` | 本周（周一起算）与上周的提交次数 |
| `summary.thisMonth` | 本自然月的提交次数 |

汇总在服务端计算而非前端。连续天数与周次涉及两项易分歧的规则，两处各写一次必然出现口径不一致：

| 规则 | 处理 |
|:--|:--|
| 今天尚未提交时的连续性 | 从昨天起算而非归零。当天未结束，此时归零会让使用者在上午就看到「连续中断」 |
| 一周的起点 | 周一。以周日起算会使「本周」的门槛提前一天，与中文语境下的直觉不符 |

**网格排布**

横轴为周、纵轴为星期，共 53 列 × 7 行。每列自周一起算。未到来的日期渲染为透明占位，保证列与星期对齐。某自然月的第一天落在列首时标注月份，因此跨年处的首列与末列可能相邻标注两个年份的同一月份，属预期表现。

**色阶**

按当日提交次数分四档：1 至 2 次、3 至 5 次、6 至 10 次、11 次及以上。空白天不着色。早期实现按 `ceil(n/2)` 封顶四档，每日 8 次与 100 次同色，无法区分强度。

### 8.9 每日一题

「学习 → 每日一题」按日期取模从已上架题目中选一道，同一天所有使用者拿到同一题。

`GET /api/daily` 返回四部分：

| 字段 | 内容 |
|:--|:--|
| `question` | 今日题目：编号、标题、专题、难度、分值、测试点数量 |
| `today` | 我在这道题上的作答：是否通过、尝试次数、最好通过数、总测试点、最后提交时间 |
| `recent` | 最近 7 天（含今天）各自的日期、星期、题目编号、是否完成 |
| `streak` | 连续完成天数，回溯上限 30 天 |

取模键为 `年月日` 组成的整数（如 `20261202`），用服务器本地日期而非 UTC —— 跨时区使用者在午夜前后拿到的题会对不上，而局域网教学场景下按服务器本地日计算最符合直觉。

**历史按当前题库现算**

`recent` 与 `streak` 由同一套取模规则往前推算，不存储每日快照。题库增删会让推算出的历史题目发生变化，这是有意的取舍：记录历史需为每天保存一份题目快照，而每日一题的价值在「今天做不做」，不在「上个月 5 号是哪道题」。界面注释明确写出这一行为。

**连续完成的口径**

- 只统计每日一题，与打卡页的「任意提交」streak 是两个指标
- 今天尚未完成时从昨天起算 —— 当天还没过完，上午打开就显示归零会让人误判为中断
- 回溯上限 30 天，更早间隔不计入

**界面**

三张指标卡（连续完成、最近 7 天完成数、今日尝试次数）、今日题目卡片、最近 7 天横排。

今日状态分三支：

| 情形 | 文案 |
|:--|:--|
| 未提交 | 今天还没开始 |
| 已提交未通过 | 尝试 N 次，最好通过 X / Y 个测试点 |
| 已通过 | 已通过 · 尝试 N 次 · 最后提交时间 |

只标「已通过」时，做十次没过与一次没做在界面上完全相同，因此必须给出尝试次数。

最近 7 天每格显示星期、题号与完成状态，点击跳转到当天题目。

### 8.10 考试中心

页头「考试中心」为学生的统一入口，展开后依次呈现三段：当前考试、成绩概览、历史记录。

**当前考试**

`/api/mode` 给出两种状态：

| 字段 | 含义 | 界面表现 |
|:--|:--|:--|
| `exam` | 本人正在参与的考试 | 显示剩余时间与题数，附「进入考试」 |
| `nextExam` | 最近一场尚未开始的考试 | 显示开始时刻与倒计时，十分钟内转为提醒色 |

`nextExam` 同时给出 `startAt` 与 `startsInMs`。仅给相对时间时，使用者无法与钟表对齐；仅给绝对时间，又看不出还剩多久，两者都写。

**成绩概览**

`GET /api/exam/history` 返回的 `summary` 基于**全部**记录，不受分页影响：

| 字段 | 内容 |
|:--|:--|
| `count` | 参加场次 |
| `avgPercent` | 各场得分率的算术平均 |
| `bestPercent` | 最高得分率 |
| `fullMarks` | 满分场次 |
| `violations` | 累计违规次数 |

汇总在服务端计算而非前端。前端只持有当前页，按页计算平均分会随翻页变化，同一份数据在不同页显示不同的「平均得分率」，比不显示更糟。

无记录时 `bestPercent` 为 `null` 而非 `0`。「从未参加」与「参加了但得零分」必须可区分。

**历史记录**

每条显示：标题、开考时刻、题数、答对题数、得分、得分率。违规次数仅在大于零时出现，以免正常记录看起来像被标记过。得分率达 100% 的场次带「满分」徽标。

得分率与绝对分数并列：分数便于对账，得分率便于跨场比较——不同场次的试卷总分未必相同。

**空态**

两段空态均给出引导而非陈述：

| 位置 | 内容 |
|:--|:--|
| 无考试安排 | 说明考试由教师在后台发布，发布后此处出现倒计时与进入按钮，页面每 15 秒自动刷新 |
| 无历史记录 | 说明交卷后成绩归档于此，可回看每场得分与作答明细 |

原先仅有两行「当前没有安排中的考试」「还没有参加过考试」，只陈述状态，不指示下一步。

## 9 作业

作业与考试的差异决定了独立实现（`server/assignment.js`），未复用 `exam.js`。全屏锁定、违规记录、自动收卷在作业场景中均为负担。

| 维度 | 考试 | 作业 |
|:--|:--|:--|
| 时间 | 整场单一窗口，全体同时开始 | 每人独立截止时间 |
| 界面 | 全屏锁定，切屏留线索 | 普通做题界面 |
| 提交 | 到时自动交卷，之后不可修改 | 截止前任意作答，未点击「交」亦计入 |
| 完成判定 | 交卷时刻的快照 | 截止前通过过一次 |

### 9.1 完成度核算

作业维护独立的作答记录（`assignments.json` 的 `answers`），不读取 `submissions.json`。

```js
const mine = assignment?.answers?.[userId] || {};
for (const id of ids) { if (mine[id]?.all) done.set(id, mine[id].ts); }
```

练习模式下通过某题不等同于完成该作业。该题可能为过往练习，或参照答案完成。作业要求的是「在该作业范围内完成过」。

前端仅在从「学习 → 作业」入口进入时携带 `assignmentId`：

```js
function currentAssignmentId() { return asgContext ? asgContext.id : ''; }
```

三种情况清空该标识：切换专题（表示自由刷题）、切换至不在该作业题单内的题目、作业过期。

该设计的代价是学生必须从作业入口进入作答；直接在题库中找到同一题目完成不计入作业。

### 9.2 判题路径分流

```
正式考试  →  exams.json 的 answers
自测/真题卷 →  submissions（scope: 'exam'）
作业      →  assignments.json 的 answers，不写入 submissions
练习      →  submissions
```

### 9.3 提醒机制

剩余 1 天与剩余 1 小时各提醒一次，已完成作业不提醒。两条通道并行：

| 通道 | 覆盖场景 |
|:--|:--|
| 服务端定时扫描 | 页面开启且时间到达 |
| 前端页面打开时补发 | 离线期间错过的临界点 |

两者共用同一份标记（服务端 `data/reminders.json`，前端本地存储），不会重复提醒。

服务端每分钟执行一轮，启动时先执行一轮以补齐停机期间积压的提醒。标记按「作业 id + 档位」记录：截止时间延后时，「1 天」档不重复提醒，「1 小时」档重新触发。

### 9.4 布置范围展开

三种口径在运行时动态展开：

```js
assigneesOf(a, students, classMembers):
  指定班级 → 班级成员 ∪ 额外指定的用户
  指定用户 → 指定用户集合
  均未指定 → 全体学生
```

班级采用动态展开而非发布时快照。学期中转班、补录学生为常见情形；快照方案会导致转入学生无法看到已布置作业，需管理员手动补发。

考试则采用快照。考试为瞬时事件，开始时名单即应固定，中途转班用户不应被纳入已开始的考试。

### 9.5 结算与留档

动态名单在截止前是正确行为，但导出历史成绩时会产生偏差：结算后再调整班级成员或题单，同一份作业会算出不同的应交人数与完成率。

**概览页的班级完成率**采用同一口径：

```
完成率 = Σ(该班成员在自己应交的作业中做对的题) / Σ(该班成员应交的题)
```

两条规则不可省：

| 规则 | 依据 |
|:--|:--|
| 只统计**布置给这个班**的作业 | 遍历全部作业会对每个班累加别的班的题量，导致没被布置作业的班显示 0% |
| 没有应交作业时返回 `null`，界面显示「—」 | 「没布置过」与「布置了一道没做」含义不同；都是 0% 则无法区分 |

成员是否「应交」由 `assigneesOf` 判定，与作业进度、按班导出用的是同一套展开逻辑。

**7 天趋势条**的口径：

```
daily[i] = { count, passed, users, date }     i=0 是六天前，i=6 是今天
```

| 字段 | 用途 |
|:--|:--|
| `count` | 当天提交总数 —— 决定柱子的总高度 |
| `passed` | 其中通过的次数 —— 柱子下段的实色部分 |
| `users` | 当天有提交的人数 —— 一个人交 20 次与一个班各交 1 次，在 `count` 上相同、在 `users` 上完全不同 |
| `date` | 滑窗第几天对应的自然日期，仅作标签 |

柱子按峰值归一（不是固定刻度），有提交时至少 6% 高——否则「1 次」和「0 次」看起来一样。

`prevWeekCount` 给出前一个 7 天（第 7–13 天）的提交总量，前端据此显示环比；两边都为 0 时不显示，前 7 天为 0 时显示「前 7 天无提交」而不是除零。

结算把当时的口径固定下来。

```
POST /api/admin/assignments/:id/settle
```

快照内容：

| 字段 | 说明 |
|:--|:--|
| `members` | 应交名单，含每人逐题的完成标记 |
| `questionIds` | 结算时的题单 |
| `memberCount` / `solvedTotal` | 应交人数与完成题次总数 |
| `classNames` | 每人所属班级名（按结算当时的班级表） |
| `at` / `by` | 结算时间与操作人 |

班级归属也一并冻结。学生转班或班级改名后，按当前班级表反查会把历史成绩挪到别的班上。

导出时通过 `?settlement=latest` 或 `?settlement=<快照 id>` 指定按留档生成；不指定则按当前数据实时计算，适用于截止前查看进度。

| 导出方式 | 数据来源 | 适用场景 |
|:--|:--|:--|
| 默认（不带参数） | 当前班级、当前题单、当前作答 | 截止前查看进度 |
| `?settlement=latest` | 结算快照 | 留档、事后复核、成绩归档 |

快照最多保留 10 份，超出时淘汰最早的。

## 10 班级与名单

班级为「班名 + 成员 id 列表」（`data/classes.json`），不支持层级与学期。其唯一职责是将一份作业投递给一组用户，免除逐次勾选。

应用位置：

| 位置 | 用途 |
|:--|:--|
| 后台「班级」页 | 增删改与成员管理 |
| 作业布置 | 三档范围：全体 / 按班级 / 指定学生 |
| 考试发布 | 班级标签快速勾选（快照） |
| 学生端 | 作业页签顶部显示所属班级 |

### 9.6 学生端作业列表

「学习 → 作业」页签列出布置给本人的全部作业。`GET /api/assignments` 返回每项的 `progress`（含 `solved`、`total`、`missing`、`solvedAt`）与顶层 `submittedAt`。

**四态判定**

| 状态 | 条件 |
|:--|:--|
| 已完成 | `solved === total` 且 `total > 0` |
| 已截止 | 未完成且已过 `dueAt` |
| 进行中 | 未截止且 `solved > 0` |
| 未开始 | 未截止且 `solved === 0` |

四态而非两态：「一道没做」与「做了一半」的紧迫感不同，已截止的那批再显示倒计时没有意义。

**排序**

待办（进行中、未开始）在前，按截止时间由近到远；已截止与已完成沉底，按截止时间由新到旧。学生打开这一栏要回答的是「现在该做哪份」，临近截止的必须排在最前。

**筛选**

作业达到三份以上时出现「全部 / 未完成 / 已完成」三个按钮。已截止但未做完的归入未完成——它只是不能再计分，不代表事情做完了。

**题目清单**

折叠区逐题列出，已完成与未完成分别标注，点任意一题直接跳转。整项点击则跳到第一道未做的题。

**已截止不可点**

服务端对已截止的作答返回 409（「已过截止时间，作答不再计入」），因此前端不提供跳转入口。题目清单仍可展开查看，便于复盘做过的部分。

**截止时间的表述**

| 剩余 | 显示 |
|:--|:--|
| 不足 1 小时 | 还剩 N 分钟 |
| 不足 1 天 | 还剩 N 小时（标红） |
| 1 至 7 天 | 还剩 N 天 |
| 超过 7 天 | 仅显示绝对时间 |
| 已过期 | 已截止 N 天 |

超过一周时不给「还剩 N 天」，具体日期由旁边的绝对时间给出；两处都输出日期会出现「12-11 17:25 截止 · 12-11 17:25」的重复。

### 10.1 名单导入

一份 CSV 可同时完成建号、建班与分班：

```csv
用户名,姓名,初始密码,班级
zhangsan,张三,abc123,软件1班
lisi,李四,abc123,软件1班
wangwu,王五,,软件2班
```

| 情形 | 处理 |
|:--|:--|
| 「班级」列同名 | 归并为同一班级 |
| 班名不存在 | 自动创建 |
| 用户名已存在 | 跳过，不覆盖已修改的口令 |
| 口令留空或不足 8 位 | 使用默认口令 `12345678` |
| 用户名不合法 | 跳过并报告行号 |

编码自动识别 UTF-8 与 GBK：先检查 BOM；无 BOM 时以 `TextDecoder('utf-8', { fatal: true })` 严格解码，抛错则按 `gb18030` 读取。中文 Excel「另存为 CSV」默认输出 GBK，直接按 UTF-8 读取会产生乱码。

### 10.2 成员中的管理员账户

成员候选集合为「全体学生 ∪ 班级现有成员」。若仅列出学生，被提升为管理员的既有成员将不可见且无法移出，导致表格人数与列表不一致。

此类成员额外标注「管理员（不在学生名单）」。

## 11 安全机制

### 11.1 总体设计

安全机制分四层，分别针对不同威胁：

| 层 | 机制 | 防护目标 |
|:--|:--|:--|
| 传输 | 信封加密（RSA + AES-GCM）+ 时间戳 | 网络窃听、TLS 中间人、请求重放 |
| 存储 | 源码与私钥 AES-256-GCM 加密 | 磁盘文件被拷走 |
| 完整性 | HMAC 哈希链 + 工作量证明 + 完整性清单 | 审计与数据被篡改 |
| 溯源 | ECDSA 提交签名 + 零宽字符水印 | 内容被伪造、泄露后追责 |

### 11.2 传输加密

在 HTTPS 之上追加一层应用级信封加密。即使 TLS 被中间人解开（通过安装根证书实施），请求与响应体仍为密文。

```
启动     服务端生成 RSA-2048 密钥对，私钥留存本地（data/seal-key.json，600 权限）
握手     浏览器取公钥 → 本地生成 AES-256 会话密钥
         → 以公钥 RSA-OAEP-SHA256 包裹 → 发送至服务端
         → 服务端以私钥解开，存于内存，返回 sessionId
之后     请求体 { seal: { iv, ct } }，响应 { sealed: { iv, ct } } 并附 X-Sealed: 1
```

会话密钥不出现在网络上。被动抓包者可见内容限于：公开公钥、RSA 密文、AES 密文。

前端改动集中于 `api.js` 的 `request()` 单点，业务代码无需调整。服务端在 `readBody` 统一拆封信封、`sendJson` 统一封装信封，通过 `res.__sealReq` 访问当前请求，避免修改上百处调用点。

加密不可用时退回明文传输，避免整体功能中断。

### 11.3 防重放

信封请求体内嵌时间戳：

```js
// 前端
const stamped = { ...payload, __seal_ts: Date.now() };
// 服务端 openRequest 解密后
if (Math.abs(Date.now() - ts) > 5 * 60 * 1000) return null;
```

AES-GCM 每次加密使用随机 IV，因此同一密文仅可能来自原样重发，即重放攻击。时间戳使超出 5 分钟窗口的密文失效，窗口同时容纳两端时钟偏差与一次正常网络往返。

无 `__seal_ts` 字段的请求不校验，保持向后兼容。该校验覆盖含请求体的接口；GET 请求幂等，不纳入此机制。

### 11.4 存储加密

加密对象为磁盘上的学生源码。整文件加密会使全部读写路径随之调整，风险与收益不成比例；源码是数据文件中唯一「被拷走即等同于全班代码泄露」的内容。

```js
// 落盘
return { code: sealText(code), ... };            // 磁盘上为 enc:v1:...
// 读取（readSubmissions / getSubmission 统一解密）
return rows.map(r => ({ ...r, code: openText(r.code) }));
```

**五条写入路径必须口径一致**

学生产出的源码经五个入口落盘，五者都须加密：

| 数据文件 | 字段 | 写入函数 | 读取方 |
|:--|:--|:--|:--|
| `submissions.json` / `submissions.sqlite` | `code` | `packCode` | `readSubmissions` 统一解密 |
| `exams.json` | `answers[uid][qid].code` | `recordAnswer` | `buildSummary`、`planExamRejudge` 分别解密 |
| `assignments.json` | `answers[uid][qid].code` | `recordAssignmentAnswer` | 当前无读取方，仅留档 |
| `drafts.json` | `code`、`stdin` | `saveDraft` | `loadDrafts` 解密 |
| `notes.json` / `notes.sqlite` | `note`、`solution` | `saveNote` | `getNote`、`listNotes` 解密 |

早期实现只有第一条路径加密，其余四条均写明文。后果是 `exams.json`、`drafts.json`、`notes.json` 被拷走即可读到学生源码，与「提交的源码在磁盘上加密存储」的对外说明相悖。

**不加密的对象及理由**

| 对象 | 理由 |
|:--|:--|
| `questions.json` 的测试点与 `solutions.json` 的参考解 | 属题库内容而非学生产出。泄露影响为题目答案外流，与「学生代码外流」是不同性质的威胁，且这类内容需要被后台逐字段编辑，加密会使全部读写路径随之调整 |
| `classes.json`、`papers.json`、`reminders.json` 等 | 只含标识与元数据，不含源码 |

**三处顺序问题**

加密引入后，三处原本正确的实现变得不正确：

| 环节 | 要求 | 原因 |
|:--|:--|:--|
| 签名 | 对明文签名，写入前完成 | 签名绑定的是代码内容，对密文签名则无法用原始代码验签 |
| 长度判断 | 解密后再判断，或另存 `codeLength` | 密文远长于明文，直接量字符串长度会把未截断的记录误判为已截断 |
| 保留旧值 | 从磁盘读出的旧值先解密再用 | 笔记更新时未传的字段沿用旧值；直接沿用密文会导致「是否清空」判断永远为否，且写回时二次加密 |

密钥为 `data/vault.key`（32 字节，600 权限）。密钥丢失后已加密数据不可恢复，部署时必须与备份一并保存。

历史数据无 `enc:v1:` 前缀时按明文读取，升级过程不影响既有记录。

### 11.5 审计哈希链

审计记录逐条携带前一条的哈希：

```js
entry.prev = list[0]?.hash || '';
entry.hash = chainHash(entry.prev, entry);
```

任何一条被修改，其后所有记录的哈希均不匹配。掩盖一次删除操作需要重算之后全部记录。

**密钥化**：纯 SHA-256 链在具备磁盘权限时可被「修改一条并重算其后全部」的方式重建。`chainHash` 升级为 HMAC-SHA256，密钥经 HKDF 从 `vault.key` 派生（scope `audit-chain`）。重算整条链需持有该密钥，「可修改文件」与「可获取密钥」由此分离。

每条记录携带 `alg` 标记；校验仅针对带当前算法标记的记录，旧算法记录按 legacy 跳过，不会误报为篡改。

### 11.6 工作量证明

HMAC 链防御无密钥的攻击者，工作量证明进一步抬高持有密钥者的重算成本。

每条记录在内容哈希之上挖取 nonce，使 `sha256(hash + nonce)` 的前 16 位为 0：

```js
const pow = mine(entry.hash, POW_BITS);
entry.powNonce = pow.nonce;
entry.powBits = POW_BITS;
```

难度为 16 位时，单条记录挖矿耗时为毫秒至数百毫秒量级；重算数千条记录需消耗大量 CPU 时间。审计写入为异步记录，不阻塞接口响应。

校验阶段对携带 `powNonce` 的记录验证难度条件；无该字段的历史记录跳过此检查。

### 11.7 数据完整性

审计哈希链保护审计日志本身。题库、考试、作业等文件被绕过应用直接修改时缺少检测手段。

实现方式：为相对静态且最敏感的 `questions.json` 记录 sha256，存入 `data/manifest.json`，manifest 本身以 HMAC 签名（scope `integrity`）：

```
修改 questions.json     → sha256 与 manifest 记录不符
同时修改 manifest       → 签名不匹配（缺签名密钥）
```

清单更新点唯一，位于 `store.writeQuestions`。启动时执行一次校验，检测到变化输出告警但不阻断启动（可能为部署方的手动合法改动）。管理员可通过 `POST /api/admin/integrity/resign` 确认后重新签名，通过 `GET /api/admin/integrity/check` 查看逐文件状态。

### 11.8 提交签名

每个用户注册时生成一对 ECDSA P-256 密钥。公钥以明文存于 `users.json`，私钥经 vault 加密存储。提交记录落盘前，以该用户私钥对「用户 + sha256(代码) + 时间戳」进行 ECDSA-SHA256 签名：

```js
// 载荷
['code-judge:submission:v1', userId, sha256(code), ts].join('\n')
// 记录字段
{ ...packCode(code), signedAt: now, signature }
```

验证接口：

```
GET /api/admin/submissions/:id/verify     单条验签（ok / legacy / no-key / mismatch）
GET /api/admin/submissions/verify?limit=  批量抽样验签
```

练习、自测卷与正式考试三条作答路径均带 `signedAt` 与 `signature`。

**边界**：私钥由服务端保管并代签，防护对象为外部篡改（修改 `submissions.json`、伪造他人提交），不覆盖用户否认提交的情形。后者要求私钥仅存于用户浏览器，而浏览器持有私钥受 Web 架构限制无法阻止用户读取自身内存。单机系统中服务端为可信中心，由其签发密钥对具备合理性；伪造签名的前提是同时获得 `users.json` 与 `vault.key`。

功能上线前注册的账号在启动时自动补发密钥对，不影响存量数据。

### 11.9 水印溯源

题面保留斜向账号水印，右侧显示低对比度小二维码。旧截图中的条纹仍可反查。后台「水印反查」支持 Ctrl + V、拖放、导入 PNG、JPEG 或 WebP 截图。图片在本机扫描，最大 12 MB、2000 万像素。点击「开始反查」才发送识别出的码或输入框文本。手机拍照建议对焦右侧一枚完整二维码，保留四周白边。识别失败时先裁到单枚二维码再导入。仅剩正文时自动尝试本地斜纹 OCR，快速识别失败后自动调用浏览器本地 Tesseract 英文 LSTM 模型，尝试不同方向与对比度。大图还会分区查找完整二维码，使用多尺度降采样和局部亮度校正缓解反光、条纹干扰和轻度模糊。建议保留一枚完整斜向短码并使用原始截图，模糊或字体不一致时可手输。反光、模糊、严重透视或裁掉标记可能影响识别。二维码使用本地 qrcode-generator 1.4.4 和 jsQR 1.4.0。可手输 CJ-XXXX-XXXX，另起一行补充题号核对。短码仅关联账号，可能被移用或发生碰撞，不能单独证明泄题。

原有零宽水印继续用于文本反查。

以零宽字符编码账号指纹：

```
U+200B = 0    U+200C = 1    U+200D = 定界符
单段水印 = 200D + 32 个 bit + 200D
载荷 = sha256('wm:' + userId) 的前 8 个十六进制字符
```

嵌入范围限于纯文本（题干、提示），不嵌入样例输入输出。后两者参与本地判题，多余零宽字符会导致输出比对不一致。

嵌入份数按文本长度分档：120 字以上 3 处，40 字以上 2 处，更短 1 处。单段水印为 34 个字符，固定嵌入三份会使 35 字的题干中水印占比达 74%。

管理员在做题页也显示自己的可见账号水印，后台题目编辑预览仍为干净文本，不受不可见字符干扰。在后台左侧选择「水印反查」，也可从概览或操作审计进入。粘贴原文、读取剪贴板或拖入 512 KB 以内的 UTF-8 文本，按 Ctrl + Enter 开始反查。完整水印支持零宽字符、Unicode 转义和数字字符实体。结果按指纹汇总出现次数和行号，同时列出候选账号与未知指纹。

没有水印时，可用完整题名、代号、旧题号或连续题干查找相关题目。系统在前 24000 个字符中匹配题库特有的连续片段，最多列出 5 道候选题。指纹检测仍覆盖全文。点击「查看访题记录」可查看最近访问该题的最多 100 个账号，并按人和题跳转至提交页。学生端普通练习打开题目时随统计请求记录访问，判题后刷新统计不会增加访问次数。历史访问无法补录，旧截图无标记时需手动输入题名或题干。指纹和访问记录都只提供来源线索，不能单独证明传播行为。

### 11.10 防护边界

浏览器必须持有会话密钥方可解密，密钥存在于客户端内存中。此为 Web 架构的固有限制，任何纯前端方案均相同。用户通过开发者工具可读取自身浏览器内的密钥与已下发内容。

| 威胁 | 是否防护 |
|:--|:--|
| 网络窃听 | 是（TLS + 信封加密） |
| 磁盘文件被拷贝 | 是（vault 加密） |
| 审计与题库被篡改 | 是（HMAC 链 + PoW + 完整性清单） |
| 提交记录被伪造 | 是（ECDSA 签名） |
| 用户查看自身浏览器内存 | 否（架构限制） |
| 用户截图后转发 | 否（仅可溯源） |

实际防护的重心为最小下发。答案与隐藏用例不下发至客户端：

```js
const scrub = q => {
  if (isAdmin) return q;
  const { tests, hint, hints, ...question } = q;
  return { ...question, testCount: tests?.length || 0, tests: examActive ? [] : sample };
};
```

### 11.11 密钥管理

| 密钥 | 文件 | 用途 | 丢失后果 |
|:--|:--|:--|:--|
| RSA 私钥 | `data/seal-key.json` | 解开浏览器会话密钥 | 现有会话失效，重启后重新握手 |
| vault 主密钥 | `data/vault.key` | 加密源码与私钥；派生子密钥 | 已加密源码与签名私钥不可恢复 |
| pepper | `data/pepper.key` | 口令哈希前置处理 | 全部口令无法验证 |
| 会话密钥 | `data/session.key` | 令牌 HMAC 签名 | 全部会话失效，需重新登录 |
| 用户私钥 | `users.json` 内（加密） | 提交签名 | 该用户历史提交无法重新签名 |

`vault.key` 与 `pepper.key` 必须与数据文件分开备份并同步转移。

### 11.12 备份与恢复

备份分两种产物，用途不同，不可混用。

| 产物 | 入口 | 内容 | 用途 |
|:--|:--|:--|:--|
| 日常导出 | `GET /api/admin/backup` | 用户数据：账号、班级、作业、考试、草稿、笔记、收藏、审计、设置 | 带走学生数据 |
| 整站快照 | `GET /api/admin/backup?mode=full` | 在用户数据之上追加题库、参考解、提交记录、完整性清单 | 在空目录重建等价服务 |

格式标识分别为 `code-judge-daily-v1` 与 `code-judge-snapshot-v2`，恢复端据此判断能否读取。

旧前缀 `pyexam-` 的两个标识保留在可读白名单内。前缀变更属命名规范化，数据结构与语义未发生变化，升级前导出的备份仍可恢复。

**文件命名**

```
code-judge-daily-<yyyymmdd>-<HHmm>.json      日常导出
code-judge-snapshot-<yyyymmdd>-<HHmm>.json   整站快照
```

命名规则由四项约束确定：

| 组成 | 依据 |
|:--|:--|
| 前缀 `code-judge-` | 与 `package.json` 的 `name` 一致。早期前缀 `pyexam-` 源于单文件版本，与当前项目标识不符 |
| 种类段 `daily` / `snapshot` | 两类产物用途不同，存放于同一目录时，仅凭日期无法判断应使用哪条恢复路径 |
| 时分 `HHmm` | 精确到日时，同日多次导出会产生覆盖 |
| 本地时间 | `toISOString()` 返回 UTC，UTC+8 环境下 8 点前导出的文件会被标记为前一日 |

恢复端按文件内的 `_meta.format` 识别格式，不依赖文件名，因此重命名不影响既有备份的可用性。

**两种产物都不包含密钥文件。** 快照的 `_meta.secrets` 记录各密钥的指纹（sha256 前 16 位）与用途，供恢复前比对：

| 密钥 | 缺失后果 |
|:--|:--|
| `vault.key` | 提交源码与用户签名私钥不可解密 |
| `pepper.key` | 全部口令无法验证 |
| `seal-key.json` | 现有会话失效，重启后重新握手 |
| `session.key` | 全部会话失效，需重新登录 |

**完整性校验**

快照的 `_meta.checksums` 记录每个文件的完整 sha256。校验入口：

```
POST /api/admin/restore/verify   { snapshot: <备份 JSON> }
```

只读操作，返回三项结果：格式版本是否可读、逐文件校验和是否一致、当前目录密钥指纹是否与备份匹配。可在服务运行期间调用，用于在停服之前确认这份备份能否使用。

**恢复功能的位置**

两条恢复路径，用途不同：

| 入口 | 位置 | 是否停服 |
|:--|:--|:--|
| 后台「从备份恢复」区块 | `/admin.html` → 系统 → 数据备份 | **不停服**，选文件 → 校验 → 立即恢复 |
| 命令行脚本 | `tools/restore-backup.js` | 必须停服 |
| 校验接口 | `POST /api/admin/restore/verify` | 只读，两条路径共用 |
| 恢复接口 | `POST /api/admin/restore/apply` | 在线恢复，后台按钮调用它 |

命令行脚本保留给「服务已经起不来」或「换一台机器」的场景；日常把数据回退到某个时间点，用后台的在线恢复即可。

**在线恢复**

服务不中断，仅在替换文件期间短暂拒绝写请求。

```
校验 → draining（停止接受写，等进行中的写完成）
     → swapping（写暂存目录，再逐个 rename 顶替）
     → reloading（关 SQLite、清各模块缓存）
     → idle
```

三个技术前提各自对应一个必须处理的问题：

| 问题 | 处理 |
|:--|:--|
| 内存缓存不失效 | 各模块注册 `onReload` 钩子，替换完统一清理。题库缓存按 mtime 判断，而恢复是「旧时间戳文件覆盖旧时间戳文件」，mtime 可能不变，必须显式清 |
| SQLite 连接指向旧 inode | 关闭连接后把 `submissions.sqlite` 连同 `-wal`、`-shm` 一起挪进归档目录，重开时从新的 `submissions.json` 重新导入 |
| 进行中的写会丢 | 进入 draining 后新写请求返回 503（`retryAfterMs: 3000`），并等待在途写归零再动文件 |

读请求全程可用：替换用的是 `rename` 而非「先删后写」，读到的要么是旧文件、要么是新文件，不会撞上中间态。

窗口实测在 1 秒以内。停止接受写的超时上限 15 秒——超过说明有任务卡住，此时**中止恢复**而不是硬切，因为硬切会把正在写的那次提交写丢。

恢复后当前页面自动刷新；其他已打开的页面仍持有旧数据，需手动刷新。

`check-online-restore.js` 验证的核心是「进程没重启」：`/api/admin/system` 的 `pid` 与 `startedAt` 在恢复前后一致，`uptimeMs` 连续增长。

流程由 `server/recovery.js` 协调，对外提供两个端点：

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| POST | `/api/admin/restore/apply` | 请求体 `{ snapshot, force? }`；`force` 为真时跳过校验 |
| GET | `/api/admin/restore/status` | 返回 `{ phase, inFlight, last }`，用于轮询阶段与上次结果 |

恢复端点自身在写闸门之外：该端点需等待「进行中的写请求归零」，若把自身计入则永远无法满足。判定依据为路径与 `POST` 方法的组合。

`res.on('finish')` 与 `res.on('close')` 同时监听以覆盖正常结束与客户端中断，但计数只递减一次。重复递减会使计数提前归零，导致恢复在仍有写操作时开始替换文件。

前提与边界：

| 项 | 说明 |
|:--|:--|
| 单进程 | 闸门仅约束接收请求的进程。同一数据目录被两个实例同时写入时，另一实例的写操作不受保护 |
| 密钥 | 恢复不替换 `vault.key`、`pepper.key` 等密钥文件；密钥不匹配时校验阶段即拒绝 |
| 客户端 | 恢复完成后当前页面自动刷新；其他已打开页面持有旧数据，需手动刷新 |
| 归档 | 被替换的现有文件复制到 `data/.pre-restore-<时间戳>/`，用于手工回退 |

**恢复流程**

恢复必须在停服状态下执行。`tools/restore-backup.js` 会先探测端口，服务仍在运行时直接退出。

```bash
node tools/restore-backup.js <备份文件> --dry-run    # 只校验
node tools/restore-backup.js <备份文件>              # 校验后恢复
node tools/restore-backup.js <备份文件> --force      # 校验不通过也写入
```

执行顺序：

1. 读取备份，输出格式、导出时间与文件数量
2. 探测端口，确认服务已停止
3. 校验格式、逐文件校验和与密钥指纹
4. 将现有 `*.json` 移入 `data/.pre-restore-<时间戳>/`（可手工退回）
5. 按固定顺序写入：账号与题库优先，引用它们的记录随后

恢复后需确认三件事：`vault.key` 与 `pepper.key` 已就位；若使用 SQLite 存储，先移走旧的 `submissions.sqlite` 及其 `-wal`、`-shm` 文件；启动服务并用原账号登录核验。

**快照内容**

`users.json`、`questions.json`、`solutions.json`、`classes.json`、`assignments.json`、`exams.json`、`papers.json`、`drafts.json`、`notes.json`、`favorites.json`、`notify-prefs.json`、`user-settings.json`、`audit.json`、`access.json`、`reminders.json`、`perf.json`、`difficulty-calibration.json`、`knowledge-seeds.json`、`ai-chats.json`、`ai-usage.json`、`ai-activity.json`、`ai-eval-batches.json`、`offline-sync.json`、`ai-user-keys.json`、`ai-memory.json`、`manifest.json`、`submissions.json`。

提交记录经由未解密路径导出，快照内的 `code` 字段保持 `enc:v1:` 形态；恢复后由存储层统一解密，与运行期行为一致。备份文件常被复制到 U 盘、网盘或另一台机器，携带明文源码等同于绕过存储加密。

## 12 题库

### 12.1 专题分布

按百分制分为简单（1～39）、中等（40～59）、中等偏难（60～70）与困难（71～100）。普通专题练习按难度递增，同分保留原顺序。考试和试卷沿用指定顺序。

| 专题 | 题数 | 简单 | 中等 | 中等偏难 | 困难 |
|:--|--:|--:|--:|--:|--:|
| 基础语法与输入输出 | 30 | 11 | 6 | 4 | 9 |
| 字符串处理 | 30 | 10 | 6 | 4 | 10 |
| 列表与序列 | 30 | 9 | 7 | 4 | 10 |
| 字典与集合 | 30 | 9 | 7 | 4 | 10 |
| 函数与递归 | 30 | 8 | 8 | 4 | 10 |
| 算法入门 | 30 | 8 | 8 | 4 | 10 |
| 进阶算法 | 30 | 7 | 7 | 6 | 10 |
| 数据结构 | 30 | 7 | 9 | 4 | 10 |
| 动态规划 | 30 | 8 | 7 | 4 | 11 |
| 图论 | 30 | 8 | 5 | 7 | 10 |
| 数学 | 30 | 7 | 9 | 4 | 10 |
| 模拟与实现 | 30 | 9 | 9 | 3 | 9 |
| 搜索与回溯 | 30 | 7 | 8 | 6 | 9 |
| 贪心 | 30 | 7 | 8 | 6 | 9 |
| 字符串进阶 | 30 | 7 | 5 | 8 | 10 |
| 位运算 | 30 | 7 | 8 | 4 | 11 |
| 并查集 | 30 | 7 | 10 | 5 | 8 |
| 综合模拟 | 30 | 3 | 8 | 3 | 16 |
| 面向对象程序设计 | 30 | 5 | 2 | 2 | 21 |
| 类 | 30 | 7 | 7 | 3 | 13 |
| 树上算法 | 30 | 8 | 8 | 4 | 10 |
| 计算几何 | 30 | 8 | 7 | 5 | 10 |
| 组合计数 | 30 | 8 | 8 | 4 | 10 |
| 博弈论 | 30 | 8 | 8 | 4 | 10 |
| **合计** | **720** | 183 | 175 | 106 | 256 |

共 6056 个测试点。可用 `node tools/check-balance.js` 检查各专题分布、相邻难度跨度和新增题完整性。

面向对象程序设计从灯光开关、播放控制器和订阅广播等练习开始。进阶题包括封装与状态管理（oop01～04）、继承与多态（oop05～08）、对象复制与协作（oop09～12）、树形组合（oop13～16）、消息依赖（oop17）、插件与报价策略（oop18～19）和控制器动态分派（oop20～21）。独立的「类」专题从 20 道基础及进阶练习过渡到 10 道综合题（cl01～10），训练构造、状态封装、对象生命周期、快照复制、回滚、频率栈、位图索引与可撤销账本。Python 和 C++ 参考解使用类，C 参考解使用结构体和函数。系统校验程序输出，类的设计由教师结合源代码评阅。

全库 720 道题均标明题型并附样例说明。面向对象与类设计的 60 道题单列建模要求。

题目代号由专题和题意组成。例如两道「两数之和」分别对应 `BASICS-INTEGER-SUM`（整数求和）与 `DICTS-TARGET-PAIR`（查找目标数对）。搜索、作业选题和题目接口同时接受长代号与原题号。后台题库 CSV 同时列出两者。

内置题目保留 `id` 作为稳定的存储键，`questionCode` 用于展示。改题名时无需改代号。内置代号表位于 `public/js/question-codes.js`，保留原题号可以继续关联已有的提交、考试、草稿、收藏和题解。新导入题目建议直接以大写英文短语作为 `id`，用连字符分隔单词。

### 12.2 难度评定

`difficulty` 是 1～100 的整数，数值越大越难，与题目分值、实际通过率分开。按解题所需的建模、算法、数据规模和实现边界逐题校准。题面长度、题解行数、测试点数量不参与计分。

| 难度 | 参考能力 | 组卷与排行榜档位 |
|:--|:--|:--|
| 1%～39% 简单 | 基础语法、直接模拟 | 简单 |
| 40%～59% 中等 | 常见算法、单一数据结构 | 中等 |
| 60%～70% 中等偏难 | 八向搜索 60%、质数筛与去重 63%、前缀同余计数 66%、配对搬移上限 70% | 中等 |
| 71%～100% 困难 | 单调队列、区间与数位动态规划、复杂调度及费用流 | 困难 |

学生可在当前专题内搜索“中等偏难”或“66%”。管理员可以在题库筛选中等偏难，并在编辑页修改百分比。按难度递增组卷时，同档内按百分比升序排列。

导入可提供整数 `difficulty`。缺省时按题干、提示中的算法线索初估，未匹配时参考原档位，建议出题人复核。旧版 1～10 分题库导入前需转换或去掉旧值。运行 `node tools/check-difficulty.js` 检查档位，添加 `--write` 可补齐缺失难度并同步档位和完整性清单。

真实提交可作为难度复核的证据：`node tools/calibrate-difficulty.js` 读取练习提交与考试作答，按考生去重统计通过率，以现有难度为先验做 Beta 收缩（先验权重 2），单次最多移动 4 分；考生少于 2 人且作答少于 5 次时保持人工评估；基准题（`gr11`、`mat11`、`adv11`、`gd11`）固定；调整须保持专题均衡（相邻难度差 ≤10、四档每段 ≥2 题）。默认只读并打印建议表，`--write` 才写入题库、更新完整性清单并把本次记录追加到 `data/difficulty-calibration.json`。写盘后需重启服务端以刷新题库缓存。

### 12.3 数学排版

题面中 `$...$` 由 KaTeX 全量渲染，支持分数、根号、矩阵、上下标与希腊字母。KaTeX 本地打包（`public/vendor/katex.js` 与 `katex/` 字体目录），不依赖 CDN，可离线使用。

```bash
npm run build:katex          # 修改 vendor/katex-entry.js 或升级 katex 后重新打包
```

`$...$` 之外的裸 Unicode 写法（如 `−10⁹ ≤ a, b ≤ 10⁹`）不经 KaTeX 处理。该写法的字符不属于 LaTeX，KaTeX 无法识别 `−` 与 `≤`，强制传入会标记为错误。此类写法由 `md.js` 的轻量层处理：生成 `<sup>` / `<sub>` 标签，单字母变量采用斜体，使用数学衬线字体。

两套机制的分工：

| 写法 | 处理层 | 能力 |
|:--|:--|:--|
| `$...$` | KaTeX | 分数、根号、矩阵等全量支持 |
| `−10⁹ ≤ a, b ≤ 10⁹` | 轻量层 | 自动拆分上下标、变量斜体 |

无法解析的 LaTeX 命令由 KaTeX 标记为红色显示，不会使整段内容消失；KaTeX 抛出异常时退回轻量层处理。

### 12.4 题库统计列

题库表在题号、标题、专题、难度、分值、测试点之外，另有两列：

| 列 | 数据来源 | 用途 |
|:--|:--|:--|
| 通过率 | 提交记录计算「通过次数 / 提交次数」 | 识别难度异常的题目 |
| 引用 | 被哪些作业与考试使用 | 下架前评估影响范围 |

通过率分三档着色（低于 30% 暖色，达到 85% 绿色），无人作答时显示「—」而非 0%。

「—」与「0%」语义不同：前者表示无人尝试，后者表示有人尝试但无人通过，后者需要关注。

引用计数悬停可展开具体作业与考试。题目被作业引用后下架会导致该作业缺失一题，学生侧无法区分「题目被下架」与「作业本身缺题」。

排序支持「通过率：低 → 高」，无人作答的题目在两个方向均排于末位，不参与难易比较。

点击标题打开只读预览，含题干、输入输出格式、数据范围、样例对照与三级提示。

### 12.5 题库扩增流程

运行中的题库以 `data/questions.json` 为准。新增题目可从管理后台导入，先核对题型、描述、输入格式、输出格式、数据范围和样例说明，再验收发布。公开样例应与同一输入的判题结果一致。运行 `node tools/check-statement.js` 可检查题面结构、样例、代号及检索兼容性。

`data/bank/` 只含早期六个专题的源码。`tools/build-bank.js` 会覆盖题库、题解和专题文件，不能用它重建当前完整题库。

### 12.6 题库数据格式

`data/questions.json` 为数组，每项结构：

```json
{
  "id": "b01",
  "questionCode": "BASICS-INTEGER-SUM",
  "topic": "basics",
  "chapter": "基础语法与输入输出",
  "title": "两数之和",
  "level": "简单",
  "score": 10,
  "description": "**题型**：整数运算\n\n给定两个整数 a 和 b，计算它们的和。\n\n**样例说明**：两个加数分别为 3 和 5，相加得到 8。",
  "inputFormat": "输入一行，包含两个整数 a、b，用空格分隔。",
  "outputFormat": "输出一个整数，表示 a + b。",
  "limits": "−10⁹ ≤ a, b ≤ 10⁹。",
  "sampleInput": "3 5",
  "sampleOutput": "8",
  "tests": [{ "input": "3 5", "expected": "8" }]
}
```

服务端保存每个测试点的预期输出。学生端练习仅收到公开样例，完整判题在服务端完成。

示例仅展示一个公开用例。正式出题还应准备覆盖边界值和特殊情况的隐藏用例。

## 13 组卷与训练

### 13.1 卷子类型

| 维度 | 自测卷 | 真题卷 | 错题重练 |
|:--|:--|:--|:--|
| 题量 | 3–30，默认 10 | 3–30，默认 6 | 3–30，受错题数量限制 |
| 难度 | 三档可选，未选择时按 3:4:3 | 三档可选，未选择时均衡 | 同左 |
| 做过 / 新题 | 固定 4:6 | 不区分 | 全部为已做题目 |
| 排列 | 打散（可选 gradient / wave） | 由易到难 | 错误次数多的优先 |
| 定位 | 查漏补缺 | 模拟考试节奏 | 专攻薄弱项 |

三个入口均先打开「组卷设置」面板，包含题量输入框与三个难度勾选框。未勾选难度表示三档均纳入。题量手工输入 99 会在输入阶段立即夹至 30 上限，失焦时补足下限，避免输入 25 时在按下「2」后即被改为 3。

真题卷不区分是否做过，题目抽取不做过滤。

错题重练不设难度配比，错题反映学生自身的薄弱点，强制 3:4:3 会将「仅错过一道简单题」的情形填充大量无关新题。

### 13.2 公共能力

两套引擎共用以下能力：

- **专题均衡**：按专题轮转取题，避免单套卷子集中于同一专题
- **近期去重**：最近 10 条提交涉及的题目排至候选末尾，题池不足时回退使用
- **薄弱专题加权**：错误次数多、长时间未练的专题权重提升至 1 至 4 倍
- **题池不足时降级**：借用其他专题题目并输出 warning，不缩减题量

### 13.3 专题范围

| 维度 | 自测卷 | 真题卷 |
|:--|:--|:--|
| 默认范围 | 已学专题 | 全部专题 |
| 显式指定 `topics` | 按指定范围 | 按指定范围 |

真题卷默认不限专题，用于模拟覆盖全部考点的真实考试。

自测卷限定已学专题存在前提：该范围内需有对应难度的题目。`basics`、`strings`、`lists`、`functions` 四个专题各 10 道且全部为简单题，学生初期学习的正是这几个专题，卷子会呈现全部简单题。

应对措施两条：

1. 某难度档在已学专题内数量不足时，从其他专题借用，借入题目排在同难度候选末尾，优先使用已学专题
2. 已学专题内无任何可用题目时，放宽至全部专题并输出 warning

借题情况须明确告知（如「中等题在已学专题内不足，从其他专题补充 45 道」），否则学生看到未学专题会产生误判。

显式指定专题时不执行放宽。用户指定「仅从基础语法出题」时，不应从其他专题补齐；此时生成 0 题为正确结果。

### 13.4 题目替换

卷子作答期间可将当前题目替换为同专题同难度的其他题目，其余题目与已完成结果保持不变。服务端按三级优先选取：同专题同难度 → 同难度 → 任何未在卷内的题目。

### 13.5 训练辅助

| 功能 | 说明 |
|:--|:--|
| 性能画像 | 同一份代码运行全部测试点，按输入规模绘制耗时柱状图，用于观察复杂度增长趋势 |
| 笔记 / 题解 | 每题两个自由文本框，自动保存 |
| 收藏 | 星标标记，便于后续回看 |
| 提交历史 | 练习与考试分开统计；考试期间提交带 `scope: 'exam'` |
| 卷子存档 | 保存当前卷子以便后续继续，存储题号数组，不存题目快照 |

### 13.6 卷子期间的隔离

自测卷与真题卷按考试规格处理：

| 内容 | 正式考试 | 自测 / 真题卷 | 错题重练 |
|:--|:--|:--|:--|
| 参考答案 | 不可见 | 不可见 | 可见 |
| 解题提示 | 不可见 | 不可见 | 可见 |
| 本题通过率 | 不可见 | 不可见 | 可见 |
| 用例详情 | 不可见 | 不可见 | 可见 |
| 初始代码 | 不可见 | 不可见 | 可见 |
| 提交历史 | 不可见 | 不可见 | 可见 |
| 交卷 / 倒计时 | 启用 | 不启用 | 不启用 |
| 违规检测 | 启用 | 不启用 | 不启用 |

前端以 `isExamLike()` 统一判定；服务端依据 `body.examMode` 同步。卷子由本地发起，服务端无对应记录，需由前端告知。

## 14 判题执行

### 14.1 路径选择

```
判题请求
  ├─ 服务端可用 → POST /api/judge
  │     Python  ：解释器执行，结果落库
  │     C/C++   ：需 Docker 及判题镜像
  │
  └─ 服务端不可用
        Python  ：Pyodide 逐点执行，比对题库中的 expected
        C/C++   ：Clang/LLD WASM 编译 → 最小 WASI 执行
```

全部路径的归一化规则一致：`\r\n` 统一为 `\n`、去除行尾空白、忽略末尾空行。判罚标准不因执行路径而异。

页面右上角两个徽标分别显示服务端在线状态与执行内核状态。判题后控制台注明本次结果来源于服务端 Python 或浏览器内 Pyodide / Clang。

### 14.2 C/C++ WASM 编译的约束

**异常机制不可用**

wasm 目标缺少 libc++ 的异常运行时，`-static` 无法弥补，必须使用 `-fno-exceptions`。由此 `std::vector::at()` 越界、`std::stoi` 非法输入会直接终止，而非抛出 `std::out_of_range` 或 `std::invalid_argument`。界面提供「异常不可用」标记。

**需配置 `application/wasm` MIME 类型**

服务端静态文件类型表缺少该项时，浏览器拒绝编译并报错：

```
Incorrect response MIME type. Expected 'application/wasm'
```

**首次加载约 100 MB**

```
public/vendor/yowasp-clang/
  bundle.js            0.24 MB
  llvm.core.wasm      72.03 MB
  llvm-resources.tar  28.29 MB
```

从 `node_modules/@yowasp/clang/gen/` 拷贝。`bundle.js` 使用 `new URL('./llvm.core.wasm', import.meta.url)` 加载资源，整个目录须一并部署。建议列入 `.gitignore`，由构建脚本从 `node_modules` 拷贝。

首次运行 C 题会下载工具链（含进度指示），此后由浏览器缓存承担。仅使用 Python 的用户不会触发该下载。

## 15 防护与资源限制

服务端执行用户代码。启动时自动选择执行模式，并在日志的「隔离」一行输出。

### 15.1 Docker 容器模式

每个测试点单独启动容器，执行完毕后删除。固定隔离参数：

```
--network=none                              无出网能力（含 localhost）
--read-only                                 根文件系统只读
--tmpfs /tmp:rw,size=64m                    仅 /tmp 可写，且为内存盘
--memory=256m --memory-swap=256m            内存硬上限，超出触发 OOM kill
--pids-limit=64                             限制进程数，防御 fork 炸弹
--cap-drop=ALL                              移除全部 capability
--security-opt=no-new-privileges            禁止 setuid 提权
-v <临时目录>:/work                          唯一可读写路径
```

实测结果（`node tools/check-docker-sandbox.mjs`）：

| 场景 | 结果 |
|:--|:--|
| 正常执行 `print(6*7)` | 输出 `42`，冷启动 266 ms |
| 网络访问 `socket.connect` | `BLOCKED OSError` |
| 读取宿主机 `data/pepper.key` | `BLOCKED FileNotFoundError` |
| 分配 2 GB 内存 | `exit=137`（OOM kill） |
| fork 200 次 | `BLOCKED BlockingIOError`（第 9 次） |
| 写入 `/usr/local/x` | `BLOCKED OSError` |

镜像默认使用国内加速地址（`docker.m.daocloud.io/library`）。

```bash
docker pull docker.m.daocloud.io/library/python:3.12-alpine   # 75 MB
docker pull docker.m.daocloud.io/library/gcc:13               # 1.97 GB
```

可直连 Docker Hub 的环境通过环境变量替换：

```bash
PYEXAM_DOCKER_PY_IMAGE=python:3.12-alpine
PYEXAM_DOCKER_C_IMAGE=gcc:13
```

### 15.2 进程内沙箱

Docker 或镜像不可用时，Python 仍可通过进程内沙箱执行。

**Python 防护分两层**

1. `audit hook` 拦截进程执行（`os.system`、`subprocess.Popen`）、网络访问（`socket.connect`、`getaddrinfo`）、动态加载（`ctypes.dlopen`）、文件系统破坏（`os.remove`、`shutil.rmtree` 等）
2. 文件访问限制在临时目录与 Python 安装目录内

早期实现仅包装 `builtins.open`，而 `os.open`、`io.open`、`pathlib` 均经由 C 层实现，可直接读取 `data/pepper.key`。现由 audit hook 的 `open` 事件统一拦截，三条路径均已封闭（见 `tools/check-sandbox-escape.js`）。

C/C++ 优先在 Docker 容器内执行。Docker 不可用时，Windows 上退到 `JobRunner.exe` 的作业对象：进程内存上限、`ActiveProcessLimit = 1`、峰值内存查询与 `KillOnJobClose` 都由内核执行；Linux 无容器时返回 503。两条路都不可用时，学生仍可在浏览器内运行公开样例。

### 15.3 公共限制

| 项 | 现状 |
|:--|:--|
| 临时目录 | 每次运行创建独立 `mkdtemp`，结束后删除 |
| 提交记录 | 不设条数上限；单条源码上限 64 KiB 字符，超出截断并标注 |
| 浏览器内回退 | Python 使用内置 Pyodide（`public/vendor/pyodide/0.28.3/`，约 12 MB，不访问外网 CDN）；C/C++ 使用内置 Clang 工具链（`public/vendor/yowasp-clang/`，约 100 MB）；首次加载后走浏览器缓存 |
| 判题冷却 | 同一用户对同一题目 5 秒内仅允许一次判题，拒绝时不返回任何结果信息，防止通过重复提交探测数据规模 |

### 15.4 部署建议

| 环境 | 建议 |
|:--|:--|
| 本机 `127.0.0.1` | 两种执行模式均可 |
| 局域网（教室） | 启用 Docker，仅在可信网段开放 |
| 公网 | 不建议。若必须，需 Docker + 反向代理 + 鉴权 + 限流 |

强制关闭容器执行（老机器上容器启动过慢时）：

```bash
PYEXAM_DISABLE_DOCKER=1 npm start
```

其他边界：

| 项 | 现状 |
|:--|:--|
| 多账号单实例 | 具备账号与角色体系，但仅单进程运行。无集群、无共享存储，`data/` 为唯一数据源 |
| 源码落盘 | 练习提交的源码随记录保存，单条上限 64 KiB 字符，超出截断并在界面标注。删除记录时同步删除源码 |
| 记录上限 | 不设条数上限；历史规模随使用增长，需定期整站备份 |
| 浏览器内判题 | 使用服务器内置的 Pyodide / Clang WASM 运行时（固定版本 `public/vendor/pyodide/0.28.3/` 长期强缓存），不依赖外网 CDN |

## 16 测试

### 16.1 用例分级

`tools/` 下共 251 个 `check-*.js`，每个自带服务实例与无头浏览器，互不干扰。按改动影响面分为四级，登记表位于 `tools/test-tiers.mjs`：

| 级别 | 数量 | 适用场景 |
|:--|--:|:--|
| core | 81 | 判题、认证、沙箱、题库、组卷、考试状态、作业、班级、加密、编辑器接入、降级链、护栏自检、SQLite 后端、题版、班级学情、提交归档、增量备份、AI 工作台、外部 API 与个人 Key、路由契约、教学资料组织、评测批次归档、附件摘要、离线工作台静态数据、记住我会话与三端权限清单、客户端资源本地化与内置。后端改动必执行 |
| ui | 140 | 布局、配色、文案、页头页脚、历史面板、分栏拖动、编辑器高度、后台知识库视图、AI 看板 2.0、附件摘要界面、离线工作台、离线云同步。前端改动必执行 |
| env | 16 | 证书、启动脚本、Docker、语言探测、文档数字核对。更换机器或调整部署时执行 |
| diag | 14 | 特定缺陷的一次性复现。默认跳过 |

四个级别的条目合计 251，与磁盘文件数一致，无跨级重复、无未登记脚本。`check-harness.js` 会静态检查两件事：core 脚本必须带机读结论（退出码、`node:assert` 或 FAIL 标记），以及每个脚本都登记在分级表里。

默认执行 core、ui、env 三级，共 237 个用例。全量执行约 50 至 60 分钟，默认三级约 25 分钟。

### 16.2 运行方式

```bash
npm test                    # core + ui + env（跳过 diag），约 25 分钟
npm test -- --core          # 仅主干，约 8–10 分钟
npm test -- --tier ui       # 仅界面
npm test -- --all           # 含诊断脚本
npm test docker             # 按名称过滤，可与上述任一模式叠加
npm test -- --list          # 列出全部用例及级别
npm test -- --jobs 4        # 提高并发（默认 2，过高会导致端口抢占）
npm test -- --store sqlite  # 提交后端强制 SQLite 重跑（生产默认走它）
```

运行器行为：

- **资源隔离**：每个用例分配独立的 `data-test/<序号>-<名称>/` 与独立端口段，并发执行时互不删除数据、互不抢占端口
- 并发执行，单例超过 180 秒判定为卡死并终止
- 退出码非 0、输出含 `FAIL`、`✗` 或 `"fatal"` 均判定为失败
- 汇总时输出失败用例的最后若干行

资源分配通过环境变量传递给子进程：`PYEXAM_TEST_DIR` 指定数据目录，`PYEXAM_TEST_PORT` 指定端口基准。脚本单独运行时（不经过运行器）退回各自的默认值，行为与改造前一致。

用例在 `beforeEach` 阶段自建数据目录并在结束时清理，因此目录名中的序号只用于区分并发实例，不承担状态管理职责。

日常改动建议仅执行相关子集，例如修改历史面板时执行 `npm test history`（约 1 分钟）。

### 16.3 诊断脚本

12 个诊断脚本为特定缺陷的复现记录，保留用于追溯实现约束，默认不执行。

| 诊断脚本 | 覆盖用例 |
|:--|:--|
| `check-auth-fix.js` | `check-auth.js` |
| `check-login-diag.js` | `check-auth.js` 与 `check-token-auth.js` |
| `check-login-https.js` | `check-token-browser.js` |
| `check-login-stuck.js` | `check-token-browser.js` |
| `check-hidden-css.js` | `check-auth.js` |
| `check-error-scrub.js` | `check-sandbox.js` |
| `check-wiring.js` | `check-wiring2.js`（超集） |
| `check-dedupe.js` | `check-dedupe2.js`（边界更完整） |
| `check-admin-role.js` | `check-auth.js` 与 `check-exam-admin.js` |
| `check-exam-edit.js` | `check-publish-ui.js` |
| `check-edit.js` | `check-publish-state.js` 与 `check-publish-ui.js` |
| `check-exam-hotkeys.js` | `check-exam-gate.js`（违规上报的判定逻辑） |

`wiring` 与 `wiring2` 各自包含独特断言：前者校验事件处理键绑定，后者校验 DOM id 与 API 导出。合并会使失败断言的定位变模糊，因此保留两份，仅 `wiring2` 常态化执行。

快捷键诊断检查实际考试页截图、快捷键拦截和两个页面的在线应答，并读取临时考试记录验证上报。check-conduct.js 验证重复事件归并、交卷拒收、人工恢复与跨语言查重隔离。

## 17 集成说明

本项目位于 `portfolio-server/workspace/HTML/code-judge/`，已在 `data/projects.json` 注册为 `fullstack` 类型：

```json
{
  "slug": "code-judge",
  "type": "fullstack",
  "path": "/HTML/code-judge/public/index.html",
  "startCmd": "node server/index.js",
  "startDir": "HTML/code-judge",
  "runPort": 4567,
  "runUrl": "http://localhost:4567"
}
```

两种打开方式行为不同：

| 打开方式 | 地址 | 判题行为 |
|:--|:--|:--|
| 主站作品页 | `/HTML/code-judge/public/index.html`（需登录） | 前端降级为浏览器内 Pyodide，本项目 `/api/*` 不生效 |
| 独立启动 | `http://127.0.0.1:4567/` | 服务端解释器执行，提交记录落盘 |

主站的 `/api/*` 属于 portfolio-server 自身接口。本项目的 `api.js` 请求同域 `/api/health` 返回 404，`detectServer()` 据此判定服务端离线并切换至浏览器执行路径。该降级为设计行为，界面右上角显示「服务端离线」。

在主站内使用服务端判题需为 portfolio-server 配置至 4567 的反向代理，并确保子服务处于运行状态。当前未实现，主站不代为启动子项目。

## 18 实现约束

以下约束来源于已修复的缺陷，相关代码修改前需确认。

### 18.1 交卷按钮的判据

| 版本 | 判据 | 结果 |
|:--|:--|:--|
| 一 | `guard.active`（是否已进入全屏） | 刷新后全屏必然丢失，按钮退回「进入考试」，而倒计时仍在运行 |
| 二 | `state.mode === 'exam'` | 考试一经发布即显示「交卷」，学生未进入全屏、拦截未生效 |
| 当前 | 两者同时满足 | 未进入时显示「进入考试」，进入后显示「交卷」 |

刷新后显示「进入考试」为正确行为。

### 18.2 模块顶层 await

免责声明闸门早期实现为 `if (!hasAcceptedTerms()) await requireTerms();`。该闸门为遮罩层，不应阻塞初始化。`boot()` 被挂起后，题库不加载、按钮不绑定、`/api/mode` 不发起请求；用户点击「同意」后仍需等待一轮初始化。

自动化测试与脚本会因此完全挂起，页面空白且无错误输出。

当前实现不 await，闸门自行等待用户操作，`boot()` 正常执行。

### 18.3 文件损坏的处理

读取 JSON 的 `catch { return fallback }` 会将「文件不存在」与「解析失败」合并处理。`users.json` 损坏后读到空数组，用户登录失败并重新注册，写入时以空数组加新用户覆盖磁盘，原有账号全部丢失且无日志记录。

当前三种情形分别处理：文件不存在使用 fallback；文件损坏时备份为 `.corrupt` 并抛错；权限错误直接抛出。

### 18.4 布局度量

「元素存在、文本正确但不可见」通常源于布局塌陷。判定依据不能仅依赖 `width`：

```
spanWidth: 27px                          宽度正常
spanOffset 与 cbOffset 相差 1000px        位置错误
```

该类问题经四次布局调整后由块级布局解决。同类改动连续失败三次以上时应更换实现方案，而非继续调整参数。

### 18.5 路由变量

`/api/drafts` 为单段路径，`parts[1]` 为 `undefined`。写作 `action === 'drafts'` 永不匹配，接口返回 404 且日志无输出。正确写法为 `route === 'drafts'`。

### 18.6 定时器异常

`setInterval` 回调中的异常不会冒泡至控制台之外，表现为定时刷新停止。后台轮询曾引用不存在的 `state.exams`，页面静默停止且无提示。定时器引用外部变量前需确认其存在。

## 附录 A 环境变量

| 变量 | 默认值 | 说明 |
|:--|:--|:--|
| `PORT` | `4567` | 监听端口 |
| `HOST` | `lan` | `lan` 监听全部网卡，`local` 仅监听回环 |
| `HTTPS` | `1` | 是否启用 HTTPS |
| `ADMIN_USER` | `administrator` | 内置管理员用户名 |
| `ADMIN_PASSWORD` | 随机 18 位 | 内置管理员口令 |
| `PYEXAM_DATA_DIR` | `./data` | 数据目录 |
| `PYEXAM_DISABLE_DOCKER` | 未设置 | 设为 `1` 强制使用进程内沙箱 |
| `PYEXAM_DOCKER_PY_IMAGE` | `docker.m.daocloud.io/library/python:3.12-alpine` | Python 判题镜像 |
| `PYEXAM_DOCKER_C_IMAGE` | `docker.m.daocloud.io/library/gcc:13` | C/C++ 判题镜像 |
| `PYEXAM_SUBMISSIONS_STORE` | 自动 | 设为 `sqlite` 主动迁移至 SQLite 存储 |

## 附录 B 与单文件版本的关系

仓库根目录的 `Python_exam_IDE.html` 为原始单文件版本，保留作为对照，不再维护。

当前版本将其四项职责拆分：样式（`css/`）、题目数据（`questions.json`）、执行（`runner.js` / `judge.js`）、界面（`ui.js`）。功能上新增服务端 Python 判题、提交历史、断网回退、草稿自动保存与刷新恢复、题目上下题按钮、快捷键统一。

## 附录 C 术语表

同一概念在代码、接口与界面中的用词不完全一致，下表给出统一对应关系。本文档正文一律采用「含义」列的表述。

| 术语 | 含义 | 出现位置 |
|:--|:--|:--|
| 提交 | 一次判题请求及其结果记录，是计分与统计的最小单位 | `submissions` 集合、`POST /api/judge` |
| 作答 | 考试期间对某题的一次提交，归属到该场考试而非全局提交历史 | `exams.json` 的 `answers` |
| 尝试 | 同一用户对同一题的连续提交次数计数，含未通过者 | 记录字段 `attempts` |
| 卷子 | 由组卷引擎生成的题目集合，分为自测卷、真题卷与错题重练三类 | `papers`、`/api/paper/*` |
| 自测卷 | 按难度配额与专题均衡抽取的练习卷，作答期间隐藏答案与提示 | 组卷入口 |
| 真题卷 | 不区分是否做过的抽取卷，用于模拟考试节奏 | 组卷入口 |
| 错题重练 | 仅从历史错误题目中抽取，可见答案与提示 | 组卷入口 |
| 作业 | 按班级或指定学生布置、有截止时间、独立核算完成度的任务 | `assignments` |
| 考试 | 限时、全屏锁定、有违规检测与自动收卷的正式测验 | `exams` |
| 应交名单 | 某份作业或考试的全部应完成者，按发布范围动态展开 | `assigneesOf` |
| 结算 | 将应交名单与完成情况冻结为快照，用于事后按原口径导出 | `settleAssignment` |
| 重判 | 用修订后的测试用例重新评价已保存的提交 | `planExamRejudge` |
| 归档 | 注销账号或恢复前的数据留存，只读且不提供删除接口 | `archive-store.js`、`data/archive/` |
| 信封加密 | 应用层加密：RSA 协商会话密钥，AES-GCM 加密请求与响应体 | `seal.js` |
| 静态加密 | 磁盘加密：源码与签名私钥以 `enc:v1:` 前缀存储 | `vault.js` |
| 完整性清单 | 记录受保护文件 sha256 并附 HMAC 签名，用于检测绕过应用的改动 | `integrity.js` |
| 审计链 | 逐条携带前序哈希的记录序列，用于检测审计日志被篡改 | `audit.js` |
| 水印 | 以零宽字符编码账号指纹的纯文本标记，用于泄露溯源 | `watermark.js` |

## 附录 D 文档维护约定

本文档与代码同步维护，以下改动须同时更新对应章节，否则视为未完成。

| 代码改动 | 须更新的章节 |
|:--|:--|
| 新增或删除环境变量 | 2.2 启动参数、附录 A |
| 新增或删除接口 | 5 接口规范 |
| 新增服务端模块 | 3.1 源码布局 |
| 新增运行时数据文件 | 3.2 运行时数据文件、11.12 备份与恢复的快照内容 |
| 新增审计埋点 | 6.6 审计动作映射 |
| 新增测试脚本 | 3.1 源码布局的脚本计数、16.1 用例分级 |
| 题库增减 | 1 章引言、12.1 专题分布 |
| 修改防护参数（隔离、限额、超时） | 15 防护与资源限制 |
| 修改分层规则或模块职责 | 4 分层约定、3.1 源码布局 |

文档中的量化数据须可由代码或文件系统验证，不接受估算值。当前各项数据的核验方式：

| 数据 | 核验方式 |
|:--|:--|
| 题库题数、测试点数、专题数 | 统计 `data/questions.json` |
| 服务端与前端模块数 | 递归统计 `server/**/*.js`（含 `server/routes/`）、`public/js/*.js` |
| 测试脚本数与分级数量 | 统计 `tools/check-*.js`，对照 `tools/test-tiers.mjs` |
| 受保护文件数 | 统计 `MANIFEST.json` 条目 |

## 本地生成式助教

顶部「AI 工作台」是全站唯一入口（学生端与教师端共用全屏多轮对话页面）。文字和选定的压缩图片仅在主动生成时发给本站服务器。模型运行无需密钥或云端调用。正式考试期间学生端禁用，服务器在生成前后都检查考试状态。生成内容必须人工复核。

所有文本任务共用同一角色设定与作答规则（材料只作数据、不执行其中指令；简体中文与 Markdown；不编造题面、样例或来源；结论先行），其后拼各任务的结构化输出要求（如分级提示须恰好三级、报错诊断四步、自测题先题后解析）。视觉任务各自带转录/诊断规则；生成题解与文档结构化统一要求只返回 JSON。任务指令定义在 `server/tutor.js`，由 `node tools/check-tutor-prompts.js` 校验覆盖范围与管理员权限。

**平台背景、多轮对话与自定义模型**

所有文本任务在角色设定之后先注入平台预置背景（题库 720 题 / 24 专题、难度与判级口径、判题结果含义、学生常见错误），再拼任务要求与作答规则；回答强度 `light` / `standard` / `deep` 会追加简繁指引并调整本次最大 Token。管理员可在「AI 模型管理 → 参数配置」填写自定义系统提示词（最多 2000 字），它以「自定义背景与要求」一节附在平台背景之后。

「AI 工作台 → AI 多轮对话」支持保存历史会话、续聊与引用历史消息（引用由服务端按 `quoteId` 回读原文，不信任客户端文本）。每轮请求只把最近至多 10 条、总字数受上下文预算约束的历史消息（`data/ai-chats.json`，正文与标题 vault 加密）传给模型；会话最多 40 个、单会话最多 80 条消息。对话面板可选择任务（自由对话与学习/教学任务）、模型（自动调度、Qwen3.5-9B 或管理员登记的自定义模型）、强度、温度（0～1）与最大 Token（128～3000）。

自定义模型在 AI 模型管理的「参数配置」中登记（标识、显示名称、`tools/local-ai` 下的 `.gguf` 文件名，最多 8 个）；模型选择里即可直接使用，注册后服务端按标识加载对应的 llama.cpp 模型，文件缺失时目录标记为未安装并在选择时隐藏。

**对话与工作台增强（第二轮）**

- **流式与对话控制**：`/api/chat-stream` 与 `/api/tutor`（`stream: true`）以 SSE 逐段返回；对话面板与助教弹窗提供「停止」（保留已生成片段并存储）与「重新生成」；用户消息可「编辑重发」（替换该消息及其后回复）。会话级参数（任务 / 模型 / 强度 / 温度 / 最大 Token）随会话保存并在载入时恢复。
- **上下文工程**：token 估算按 CJK 约 1 token/字、其余约 4 字符/token；历史预算 `(context − reserve) × 0.86` 扣除提示词与摘要预留；超出预算的更早消息自动压缩进滚动摘要（模型生成 ≤220 字，失败退回截断拼接）并通过 system 消息带入；助手消息标注带入的「历史 / 摘要 / 引用 / 知识库 / 图片 / 学习者画像」。
- **图片、语音与知识库**：对话可添加截图（本地压缩后服务端 OCR，文字并入问题）、语音输入（Whisper，≤30 秒）与回答朗读（Piper，前 400 字）；勾选「结合知识库」时先检索本机知识库，资料以 [n] 注入 `知识库资料（仅作引用数据）` 段并附可展开来源。学生提问时若已有练习记录，会附带 DKT 薄弱专题画像（10 分钟缓存；无记录时不加载模型）。
- **模型权限、配额与用量**：`ai-config.json` 的 `access.studentModels` 限制学生可选模型（默认 `auto`、`fast`，越权返回 403），5 小时 `fiveHourRequests` / `fiveHourTokens`（默认 40 次 / 60000 Token）和每周 `weeklyRequests` / `weeklyTokens`（默认 300 次 / 450000 Token，0 表示不限，管理员不受限）超限返回 429；`data/ai-usage.json` 记录 31 天用量，「AI 模型管理 → 用量」看板（`GET /api/admin/ai-dashboard`）展示今日与区间汇总、请求质量、模型评测、预警与评测批次（对比 / 导出），旧 `GET /api/admin/ai-usage` 保留兼容。
- **提示词工作台**：「AI 模型管理 → 提示词」可对 21 个文本任务单独覆盖指令（≤1200 字，存 `promptOverrides`），支持渲染预览与 Token 估算、本地试跑、查看 `promptHistory` 并一键还原；`visual` 与 `generate` 不开放覆盖。覆盖只替换任务指令，平台背景、作答规则与强度指引仍然生效。
- **对话历史管理**：置顶、重命名、按标题筛选、导出 Markdown、删除；30 天未更新的非置顶会话在列表时自动归档到 `data/archive/ai-chats.json`。
- **教师闭环**：考试记录面板的「AI 学情文字版」按整场统计生成文字版学情报告；班级学情面板的「AI 分层作业」「AI 评分细则」按班级学情统计生成草稿，结果需人工复核。
- **质量评测**：`node tools/eval-ai-tutor.js` 用 `tools/eval/ai-tutor/benchmark.json`（29 道基准题，按必答要点 / 计数 / 禁止项规则评分；`--limit` / `--task` / `--only` / `--strength` / `--model` 可筛选）输出 `latest-report.json`；`node tools/eval-rag.js` 用 12 个问题检验预置资料命中（Recall@5）。首轮 29 题基线平均 95 分、达标率 86%（`baseline-29.json`）：2 道 explain 因评分只认字面「变量」、learn 因用「好比」而非「类比」被误扣，`free` 暴露模型未把平台背景当依据；已把 `free` 指令改为「涉及本站规则时依据平台背景作答」，并把评分关键词放宽为同义正则，复测 4 题均 100 分。当前 RAG 基线：Recall@5 100%、命中平均名次 1.17。

**统一 AI 工作台（2026-12-24）**

将原先分散在约 10 个弹窗中的 AI 功能整合为全屏 ChatGPT 式多轮对话页面（`public/js/ai-studio.js`、`public/css/ai-studio.css`，全屏浮层 `#aiStudio`，不离开当前页面以保留编辑器代码与试运行结果）：

- **唯一入口与话题**：顶部只保留「AI 工作台」按钮（`#openAIHub`）。旧 `#openTutor` / `#openAIChat` / `#openKnowledge` / `#openP1` 等内部入口隐藏，编辑器补全按钮、AI/诊断/复杂度/评审快捷按钮与 Alt+/ 不再提供；题目页「基于本次判题进行 AI 评审」改为打开工作台 `code-review` 话题；教师端「AI 生成与试跑」「服务器 OCR」、后台「AI 学情文字版」「AI 分层作业」「AI 评分细则」「开始评测」改为打开工作台对应话题并带入页面资料（编辑中的题面、考试学情、班级学情）。
- **话题类型**：左侧为话题列表（搜索、置顶、重命名、导出 Markdown、删除、新建话题），新建页按分组列出全部功能卡片。学生端：学习辅导（free / hint / debug / cost / test / explain / code-review / review / quiz / learn）、编程助手（complete / refactor / translate）、视觉识别（photo / handwriting / screenshot）、检索与资料（knowledge / practice）、学习工具（mastery / learning-path）、任务中心（collab / structured）；教师端增加教学与命题（lesson / proof / draft / assignment / rubric / report / generate）、视觉识别（ocr / mark）、任务中心（document / benchmark）。每个话题复用 `/api/chat` 的加密会话存储（`ai-chats.json`，上限 60 个话题、100 条消息），可连续追问、停止、重新生成、编辑重发、引用消息、创建分支、复制与朗读。
- **多轮与工具任务**：普通文本任务每轮沿用任务提示词并带历史；视觉 / OCR（首轮带图走 `infer('vision'|'ocr')`，后续追问回退 `free`）、一次性代码任务（complete / refactor / translate / generate）、找题（`practice` 调用 `searchQuestions`，返回 `meta.questions` 卡片）、学习画像（`mastery` / `learning-path` 调用 `p1.mastery` / `adjustLearningPath`，返回 `meta.mastery` 进度条与路径）、任务中心（`collab` / `structured` / `document` / `benchmark` 经 `ai-workspace` 异步任务同步轮询并通过 SSE `progress` 推送进度）首轮执行工具，后续追问回退 `free` 并携带历史；`knowledge` 新增同名提示词任务（`taskKindOf` 归入 coder，`rag: true`）。
- **话题引用**：`refs: [{ chatId, messageId? }]`（最多 4 个），服务端回读并校验归属，排除当前话题，按话题取最近 6 条或指定消息，单话题截断 1200 字、合计 2400 字，以「引用话题」块注入并写入消息 `refs` 元数据；输入区支持按钮与 `@` 选择。
- **自动上下文**：`server/ai-context-pack.js` 提供 `sanitizePage`、`contextPreview`、`collectContext`。`page` 仅接受白名单字段（view / questionId / questionTitle / language / code / stdin / runResult / lastSubmission / cursor / selection；`extraText` 仅管理员可用于后台教学资料），自动项包括当前题目与代码（按任务标记 `<CURSOR>` 或 `<START>/<END>`）、引用话题、知识库检索、最近提交、错题与错因、掌握度估计（DKT 缓存）、长期学习偏好与管理员页面资料；总长按 4000 字材料预算裁剪。输入区上方以「已读取」标签展示，可逐项移除或整体关闭（`localStorage` 保存偏好），发送时以 `include` 白名单提交，服务端在消息 `ctx.contextItems` 记录实际读取项。
- **附件与面板**：图片（浏览器压缩为 JPEG）、语音输入（Whisper 转写）、多格式文件（`server/file-input.js`：文本、代码、Markdown、CSV/TSV、JSON/YAML/XML/HTML、PDF、DOCX、XLSX、PPTX、ODT、EPUB、RTF、Jupyter，最多 3 个、单个 ≤ 6 MB；统一做编码检测、换行归一、去零宽字符、压缩空行，超长时保留开头与结尾并附省略说明；附件优先占用材料预算，原始记录加密保存并在后续追问中以摘录形式进入历史）、知识库资料管理（导入 / 查看 / 编辑 / 移除 / 共享）与学习记忆面板（启用、添加、删除、AI 提炼、管理员自动评测计划）；模型、强度、温度、最大 Token、上下文长度、思考强度与知识库开关集中在「模型与参数」。
- **配额与回归**：`withQuotaTurn` 改用 `AsyncLocalStorage` 允许同一调用链内嵌套（任务中心工具调用），并发请求仍按用户互斥；新增 `tools/check-ai-studio.js`（core，覆盖页面清洗、上下文预览、预算与 include 白名单、任务校验、配额回合）；`check-ai-chat.js`、`check-tutor-prompts.js`、`check-ai-rag.js` 的过时断言与 `check-round1-ui.js`、`check-ai-learning-upgrade.mjs`、`check-learning-enhancements.mjs`、`check-admin-records.js` 的旧入口调用已同步更新。测试脚本数 249（core 79 / ui 140），默认三级 235。

**外部 API 与个人 API Key（2026-12-24）**

- **后台共享服务商**：`data/ai-config.json` 的 `externalProviders`（最多 8 个，每个 1～20 个模型）保存 OpenAI 兼容服务商的 Base URL、API Key 与模型清单；支持 DeepSeek、通义千问（DashScope）、Kimi、智谱 GLM、OpenAI、硅基流动预设与自定义地址。密钥经 vault 加密落盘，管理接口与界面只返回掩码（如 `sk-••••7890`）；保存时省略密钥表示保留原值，`clearKey: true` 清除。外部模型以 `api:<服务商>:<模型>` 加入模型目录，可在「参数配置」中指定为高级 / 快速 / 编程模型，或在「学生可选模型」中勾选开放；标记为支持图片的模型可直接承担视觉任务。外部调用失败会标记 5 分钟不可用并自动回退本地模型。
- **个人 API Key（BYOK）**：用户在 AI 工作台「我的 API」中配置自己的 OpenAI 兼容服务商、API Key、模型列表与默认模型（最多 8 个）。密钥经 vault 加密保存到 `data/ai-user-keys.json`，接口只返回掩码；仅本人可用，管理员不可查看明文。启用后自动调度优先使用 `byok:<模型>`，个人模型也会出现在本人的模型下拉中；调用不计入平台 5 小时 / 每周配额，但仍写入用量统计并标记 `personal: true`。管理员可在「访问与配额」关闭「允许学生与教师配置个人 API Key」，关闭后立即停止个人模型路由并隐藏配置。普通用户的自定义 Base URL 仅允许公网 HTTPS，禁止回环与内网地址；管理员可配置本机 http（如 Ollama / vLLM）。
- **智能命名**：新话题创建时先以首问截断作为临时标题（`titleSource: "default"`），首轮回答完成后由 Qwen3.5-9B 根据问答生成 8～16 字中文标题（`titleSource: "auto"`），前端在标题旁显示「智能命名中…」并在生成后更新标题与话题列表；标题生成失败时保留临时标题。话题菜单与右上角「⋯」提供「智能重命名」，手动重命名后不再自动覆盖。
- **智能上下文压缩**：除按 Token 预算裁剪外，未压缩消息超过 12 条时会主动把较早消息并入滚动摘要，只保留最近 8 条进入模型上下文（原始消息仍完整保留并可查看）；摘要由模型合并生成（保留事实、用户偏好、结论约定、代码题目要点与未解决问题，约 260 字），失败时退回截断拼接。消息流顶部显示摘要卡片，可展开查看摘要、继续压缩或清除摘要；右上角「⋯」与话题菜单也提供「压缩上下文 / 清除摘要」；压缩只影响发送给模型的上下文，不删除聊天记录。
- **上下文用量显示**：输入区右侧显示「已用上下文」胶囊（百分比 + 已用 / 窗口，如 `30.7% · 1.9K / 6.1K 上下文已使用`），带环形进度；输入草稿时实时估算，回答后按实际用量更新；超过 80% 变为警告色、95% 变为危险色；点击展开明细（系统与任务提示、历史消息、较早摘要、本轮回答、当前草稿、模型窗口与可用输入预算）。每条回答的 `ctx` 同时记录 `contextUsage`，消息元信息中显示「上下文 X%（已用 / 窗口）」。
- **提示词与预处理优化**：`server/tutor.js` 系统规则升级为强调意图理解、材料与附件不可信数据隔离、引用文件名/行号、区分事实与推断、截取说明与对话摘要一致性；`server/file-input.js` 提供 `preprocessUserText`（去零宽、统一换行、压缩多余空行但保留代码块）、`preprocessText`（超长保留首尾、代码按行边界截断并附中间省略/小节提纲）、`attachmentMaterial`（按预算组装附件块）；对话材料按「工具结果 → 附件 → 自动上下文 → 说明 → 用户问题」优先级分配 4000 字预算。
- **命题落地（管理员）**：原创命题 / 题面校对结果下方提供「保存到题库 / 应用到题目」。原创命题支持「解析结构 → 生成并校验测试点 → 保存为未发布草稿」：`server/question-draft.js` 解析题名、描述、输入输出格式、数据范围、样例与说明；`tests` 调用本地 `generate` 任务生成参考解 / 错误解 / 测试点，与题目样例合并后交由判题沙箱验证（参考解须全部通过、错误解须仅出现 WA），通过后才可保存；保存使用 `importQuestions` 以 `AI-…` 题号写入、`published: false`，后台复核后再发布。题面校对支持输入题号后解析「修订后的完整题面」，逐字段对比并预览原题面 / 修订稿，确认后仅更新题面文字字段（测试点、样例、模板与判题版本号不变），并记录审计。生成 / 校验结果仅保存在内存（30 分钟过期），提交由服务端校验 `token`，不信任前端回传的测试点。\n- **结果可执行与消息收藏**：`practice` 智能找题结果卡片新增「开始练习（N 题）」，点击后以这组题开始自定义练习卷（`state.selfPaper.mode = "custom"`，保留分级提示与 AI 工作台入口，题号旁显示「练习 1 / N」）；知识自测回答提供「保存自测」，普通回答提供「收藏」，统一进入侧栏「我的收藏」面板（可打开话题并定位到原消息、取消收藏）；回答操作栏新增「导出」单条 Markdown，用户消息新增「复制」。\n- **跨话题全文检索**：侧栏搜索除按标题 / 类型筛选外，还会调用 `search` 在本人全部话题（含已归档）的消息正文中检索，列出命中话题与片段；点击后打开话题并自动滚动高亮命中的消息。\n- **对话归档**：话题菜单与标题栏提供「归档 / 取消归档」；归档话题不显示在进行中列表，左侧「已归档（N）」可展开查看、打开、取消归档或删除；超过 30 天未更新的非置顶话题在列表时自动归档（保留在同一数据文件并标记 `archived`，不再写入独立归档文件）；归档话题不占用 60 个进行中话题上限，继续发送消息会自动恢复。
- **记忆与偏好**：`data/ai-memory.json` 按用户保存回答偏好（回答风格标准 / 简洁 / 详细 / 引导式、讲解语言中文 / English / 中英对照、首选编程语言 C++ / Python、补充偏好 ≤500 字）与长期记忆条目（最多 50 条、每条 ≤300 字，带来源标注：手动 / 话题提炼 / 自动提炼 / 旧版学习偏好）；左侧「记忆与偏好」可开关启用、设置自动读取与自动提炼、添加 / 删除 / 清空、从当前话题提炼候选并勾选保存；旧版 `ai-workspace.json` 的学习偏好在首次访问时自动迁移。启用的偏好与记忆由上下文包以「记忆与偏好」项注入每轮对话（可在输入区「已读取」中移除或关闭），正文经 vault 加密且仅本人可用；自动提炼默认关闭，开启后每轮回答完成时后台提取值得长期记住的信息（不占用平台配额，仅记录用量）。
- **接口**：`POST /api/ai-providers`（管理员，`models` 拉取模型列表 / `test` 测试连通性）、`GET|POST /api/user/ai-provider`（当前用户，`save` / `remove` / `models` / `test`）、`GET|POST /api/ai-memory`（当前用户，记忆与偏好读取、保存与提炼）。
- **回归**：新增 `tools/check-ai-providers.js`（core，用本地模拟的 OpenAI 兼容服务覆盖密钥加密与掩码、外部非流式 / 流式 / 视觉、个人模型路由、配额不计费与策略开关）；测试脚本数 249（core 79 / ui 140），默认三级 235。

**P2：教师端导出与发布、AI 调用与评测看板、附件追问摘要、无障碍与弱网（2026-12-26）**

- **教师端导出与发布**：AI 工作台的课堂教案 / 学情分析 / 分层作业 / 评分细则回答新增「导出文档」与「发布到共享资料」。`public/js/teacher-doc.js` 生成自带 A4 打印样式的独立 HTML（标题、生成时间、模型、带入资料、正文 Markdown 渲染与「需人工复核」页脚，可直接打印或另存 PDF）；发布调用知识库 `add` 写入共享资料（分类 `AI 教学资料`，仅管理员可发布，正文沿用加密存储），学生可在「知识库资料」中查看并用于检索问答，发布前有确认提示，同名文档可在知识库中移除。
- **AI 调用与评测看板**：后台「AI 模型管理 → 用量」改为调用与评测一屏看板（`GET /api/admin/ai-dashboard`，`server/ai-dashboard.js`）：KPI（今日调用 / Token / 活跃用户、区间调用、请求成功率、平均响应）、按日调用趋势与明细表、请求质量（成功 / 取消 / 失败 / 慢请求 ≥15 秒、按模型成功率与平均耗时、最近失败请求）、今日用户排行与任务 / 模型分布；评测区合并 `tools/eval/ai-tutor` 的基准（按时间取较新报告）、专项编程、项目生成与生成校验结果，区分「当前 / 历史」模型，并附 RAG 召回@5、文档识题均分与限制校准摘要。原 `/api/admin/ai-usage` 保留并在看板接口失败时降级。
- **附件追问摘要**：带附件的用户消息在首次追问时由本地模型生成每个附件 ≤300 字的追问摘要（`fileSummaryPrompt` / `parseFileSummaries`，输出格式「文件名：摘要」，附件内容视为不可信数据；失败或无法对应时退回 600 字原文摘录并标记已尝试，避免重复消耗），摘要密封保存在消息 `files[].summary` 中；后续追问历史使用 `priorMessageText` 优先带入【附件摘要】而非原文摘录；前端在用户消息中以可展开的「附件 N 个 · 已生成追问摘要」查看摘要内容。
- **无障碍与弱网**：工作台补充关键按钮 `aria-controls` / `aria-expanded`、离线提示条（`#studioNetBanner`，`role="alert"`）与「检查网络」按钮、输入框与消息区无障碍标签；`public/js/api.js` 统一处理离线（直接提示离线状态）、慢请求（6 秒后派发 `app-slow`，工作台显示「网络较慢，正在等待模型响应」）、瞬时断网的 GET 自动重试一次（写请求不重试避免重复提交）、流式中断提示已生成内容可能不完整并保留输入内容；`app-network` 事件驱动离线提示条与恢复提示。新增 `tools/check-ai-dashboard.js`（core，覆盖请求摘要、用量聚合、评测报告合并、真实评测入口与教师文档 HTML / 前端接线），`check-ai-chat.js` 补充附件摘要解析与历史文本断言。

**阶段 9.2：教学资料班级 / 学期组织与班级学情运营（2026-12-26）**

- **适用范围与学期**：知识库共享资料新增学期标签（≤40 字）与适用范围（`school` 全校共享，未选时保持旧行为；`classes` + `classIds` 指定班级，需为现有班级且最多 60 个）。学生列表、原文、检索与问答仅返回全校或本人所在班级的有效共享资料，其他班定向资料返回 404 且不进入检索候选；管理员可查看与恢复已撤回资料；旧资料缺少范围 / 学期字段时按全校共享、未标注学期、版本 1 处理。
- **更新、版本与撤回**：管理员更新资料时版本递增并保留最近 8 个历史快照（标题、分类、学期、范围、加密正文与更新时间），仅修改分类 / 学期 / 适用范围等元数据且标题与正文未变时复用原分片与向量，不重新计算嵌入；`versions` / `version` 查看版本记录与历史内容，`rollback` 以历史版本生成新版本（当前内容保留在历史中）；`withdraw` 撤回共享资料（学生与检索不可见、保留记录），`restore` 恢复；上述操作均经前端确认并登记审计（`knowledge.update` / `knowledge.withdraw` / `knowledge.restore` / `knowledge.rollback`）。
- **班级学情运营**：班级学情接口（`GET /api/admin/classes/:id/analytics`）在原有统计之外返回 `materials`（全校共享与本班定向的已发布教学资料：名称、学期、范围、版本、更新时间）与 `period`（近 30 天本班存活成员提交数、通过数、活跃学生数及按学期汇总的教学资料数）；`server/class-analytics.js` 新增纯函数 `buildClassPeriod`，原统计口径不变。班级学情页展示「已发布教学资料」与「周期汇总」表格，390px 下容器内横向滚动不产生页面溢出。
- **界面与回归**：知识库管理面板为教师端增加共享范围、学期标签、适用班级勾选、列表元信息（共享范围、学期、版本、已撤回）、版本记录查看 / 回滚与撤回 / 恢复确认；后台侧边栏新增独立「知识库」视图（`public/js/admin-knowledge.js`、`admin.html` 的 `data-view="knowledge"` 与 `admin.js` 路由），无需先进入 AI 工作台即可管理资料与使用知识问答（含共享范围 / 学期 / 适用班级、版本记录与恢复、撤回 / 恢复、资料筛选、问答参数与来源）；新增 `tools/check-teaching-ops.js`（core，52 项断言，覆盖可见性矩阵、旧数据兼容、班级隔离、元数据更新复用索引、版本 / 回滚、撤回 / 恢复、审计标签与周期汇总）与 `tools/check-admin-knowledge-ui.js`（ui，18 项断言，覆盖后台侧边栏入口、列表、编辑更新版本、版本 / 回滚、撤回 / 恢复、问答页签、1440px / 390px 无横向溢出与无页面错误），测试脚本数 249（core 79 / ui 140），默认三级 235。

**阶段 9.3：AI 评测批次归档与看板 2.0（2026-12-26）**

- **独立批次文件与归档**：新增 `server/ai-eval-batches.js` 与数据文件 `data/ai-eval-batches.json`（版本 1，最多 100 个批次，纳入日常备份与整站快照）。批次记录评测时间、来源（任务中心 / 旧评测报告 / 接口归档 / 手工归档）、类型（基准 / 专项 / 项目 / 生成校验 / 检索 / 文档识题）、名称及各模型行的用例数、均分、达标率、平均耗时；输入经归一化与校验（模型标识必填、最多 12 个模型、数值范围与时间格式化），同一 `sourceKey` 幂等不重复写入。
- **后置与异步归档**：任务中心基准评测完成后按任务编号异步归档（聚合各模型均分、达标率 ≥70 分口径与平均耗时，失败不影响任务结果）；`POST /api/admin/ai-eval-batches` 支持接口归档、`import-legacy` 导入旧 `tools/eval` 报告（compare-all / compare-four / specialist / project / RAG / 文档识题，共 6 类批次，重复导入跳过）与 `compare` 批次对比。
- **旧报告兼容与导出**：原有 `tools/eval` 实时评测面板继续保留；新增 `GET /api/admin/ai-eval-batches`（模型 / 类型 / 时间范围筛选）与 `GET /api/admin/ai-eval-batches/export?format=csv|json`，导出列与看板批次表一致；登记审计 `ai.eval.archive` / `ai.eval.import` / `ai.eval.export`，标签表同步。
- **看板 2.0 界面**：后台「AI 模型管理 → 用量」新增预警条（失败率 ≥10%、慢请求达到 3 次或占成功请求 ≥5%、用户配额 ≥80%；健康时显示运行正常）、配额预警标记、评测批次归档区（导入旧评测报告、导出 JSON/CSV、批次对比选择基准与对比批次并展示均分差 / 达标率百分点 / 耗时变化、按时间倒序的批次明细表）；1440px 与 390px 单列布局无横向溢出。
- **回归与基线**：新增 `tools/check-ai-eval-batches.js`（core，覆盖归一化、归档幂等、任务中心聚合、列表过滤、对比差值、旧报告转换 / 导入、导出字段、预警、看板入口与接线）与 `tools/check-ai-dashboard-ui.js`（ui，17 项断言：预警 / 批次表 / 对比默认与差值 / 导入按钮 / 导出接口 / 对比接口 / 审计 / 1440px 与 390px 无溢出 / 无页面错误）；测试脚本数 249（core 79 / ui 140），默认三级 235。

**阶段 9.4：附件摘要与多轮上下文增强（2026-12-26）**

- **单附件重新生成与人工编辑**：`POST /api/chat` 新增 `action: "file-summary"`（`id` / `messageId` / `fileIndex` + `op: "regenerate" | "edit"`）。`edit` 校验 1～300 字并保存 `summarySource: "edited"`、`summaryHash`、`summaryUpdatedAt`；`regenerate` 仅对单个附件调用 `task: "file-summary"`，经过配额检查与配额回合，记录用量；失败时写入 `summaryError` / 尝试次数但不删除原文，返回错误并提示回退原文摘录。
- **失效重算与自动尝试上限**：附件保存原文 SHA-256 前 16 位 `summaryHash`；`fileSummaryState` 判定摘要是否失效；追问前 `ensureFileSummaries` 对缺失 / 失效 / 旧失败附件自动重算（每轮最多 4 个附件、单附件自动尝试与失效重算最多 2 次），并在生成后记录 `summary-model` 用量；摘要缺失或失效时 `priorMessageText` 回退 600 字原文摘录并始终保留原文。
- **「仅保留摘要」选项与回退策略**：会话设置新增 `summaryOnly`（默认 `true`）；为 `true` 时历史附件只带入有效摘要，失效 / 缺失回退 600 字原文摘录；为 `false` 时在摘要后附带「原文摘录：≤600 字」。`action: "summary-mode"` 持久化该选项；旧会话未带设置时默认保持原行为。
- **摘要区展示**：用户消息附件区始终显示来源附件、摘要字符 / 预算（x/300 字）、生成来源（模型生成 / 人工编辑）、失效待重算与上次失败原因；每个附件提供「重新生成」与「编辑」操作及 300 字计数；消息重载后摘要仍可见、原文保留且附件仍为密文存储。
- **提示词与解析**：`fileSummaryPrompt(files, { limit })` 支持 80～300 字预算并在提示词中声明，继续要求「文件名：摘要」逐行输出与不可信数据声明；`parseFileSummaries` 支持自定义字段、多附件匹配、单附件兜底与 300 字清洗。
- **回归与基线**：新增 `tools/check-attachment-summary.js`（core：摘要状态、提示词与解析、摘要优先 / 失效回退 / 附带摘录、设置持久化、人工编辑与重载、原文保留与密文落盘、前端接线）与 `tools/check-attachment-summary-ui.js`（ui，13 项断言：来源与预算 / 状态提示、编辑计数与保存、重载可见、仅保留摘要开关与持久化、390px 无溢出、无页面错误）；真实模型端到端 9/9 通过（自动摘要、重新生成、编辑后追问与重载）；测试脚本数 249（core 79 / ui 140），默认三级 235。

**离线工作台 2.0：刷新学习与多端同步（2026-12-26）**

离线页 `public/offline.html` 为五页签工作台（草稿 / 速查 / 自测 / 闪卡 / 同步），全部学习数据保存在当前浏览器 localStorage，无网络时完整可用；联网且登录后可同步到本人账号。

- **代码草稿**：本地仓库 `code-judge:offline-drafts` 升级为 v3（保留旧 v2 读取兼容；删除草稿写入 `deleted` 墓碑供跨设备传播；格式损坏时原文备份到 `…:corrupt` 后新建草稿并提示）；支持搜索、新建、4 种模板、复制一份、文本 / 源码文件导入与拖放（≤200 KB、单批 ≤12）、标题 / 语言、行号、Tab / Shift+Tab、回车自动缩进、Ctrl/⌘+S、650 ms 防抖自动保存、保存、下载、清空内容、删除草稿、刷新恢复与多标签页 storage 同步；无标题无内容的占位草稿不进入备份 / 同步。
- **速查手册**：12 主题 / 6 分类（C 输入输出、库函数、指针数组、结构体文件、易错点；C++ STL；Python 输入与技巧；复杂度、算法思路；判题结果与调试自测），分类筛选、关键词 AND 搜索、空态提示与代码块复制（Clipboard API + execCommand 降级）。
- **离线自测 2.0**：题库扩展至 **56 题 / 6 分类**（每题 4 选项与解析），支持分类、题量（10 / 20 / 全部）、随机或顺序；自动计时、答题卡跳题、收藏题目（☆/★）、统一判分、得分环、用时与分层评语、错题回顾（你的答案 / 正确答案 / 解析）、只练错题与再来一组；**错题本**（答错自动收录，错题练习连续答对 2 次视为掌握；可逐条移出或清空）、**收藏练习**、分类正确率与累计统计、**进行中会话恢复**（刷新后首页「继续答题」回到中断题号与已选答案，支持退出练习）；成绩历史（≤12 条）与统计存于 `code-judge:offline-quiz` v2（兼容旧版仅含 history 的记录）。
- **记忆卡**：6 个分组 × 8 张 = **48 张**（C 基础、指针与内存、数据结构、算法与复杂度、Python、判题与工程）；间隔复习三档「不熟 10 分钟 / 一般 1 天 / 熟练 3 天」，显示待复习、学习中、已掌握与总数；支持分组筛选、空格 / Enter 显示答案、1/2/3 快捷键评分、复习进度条、完成汇总、最近复习记录（≤10 条）、卡片浏览与搜索；进度存于 `code-judge:offline-cards`。
- **数据与同步**：同步页展示本机数据统计（草稿 / 自测记录 / 累计作答 / 错题本 / 记忆卡已复习 / 本机占用），支持：
  - **账号云同步**：读取 `sessionStorage.pyexam_token`，`GET/POST /api/offline-sync` 拉取 → 三方合并 → 以 `baseRevision` 推送；云端版本变化返回 409 时自动重新拉取合并（最多 3 轮）；恢复联网 / 页面重新可见时按设置自动同步；未登录或离线时给出明确提示；支持查看上次同步时间、云端版本、设备标识与同步摘要。
  - **合并与冲突策略**：草稿按 base 判断单边 / 双边修改，删除墓碑优先于旧版本、更新晚于墓碑则保留；双边修改且内容不同按「保留两份（默认，生成云端副本草稿）/ 以本地为准 / 以云端为准」处理并写入 `code-judge:offline-conflicts` 冲突记录（可逐条移除或清空）；自测成绩并集去重（≤20）、收藏并集、错题本按更新时间 latest-wins、累计与分类计数按 base 增量累加（无基线取较大值避免重复累计）；记忆卡进度 latest-wins、复习历史并集；进行中自测会话与设备设置不参与快照合并。
  - **快照与指纹**：`public/js/offline-store.js` 提供 `createSnapshot / normalizeSnapshot / mergeSnapshots / snapshotFingerprint`；快照 `kind:"code-judge-offline-workspace"` v2 含 drafts / quiz / cards，指纹忽略 activeId 与进行中会话，用于判断是否存在未同步变更并在「同步」页签显示指示点。
  - **本机备份**：导出 JSON 备份（`offline-backup-YYYYMMDD-HHmm.json`）；导入备份按当前冲突策略合并本机数据并标记未同步；「清除本机离线数据」二次确认后移除全部离线键并回到草稿页。
- **服务端同步**：新增 `server/offline-sync.js`、`data/offline-sync.json`（按用户保存一份快照，payload 经 vault 加密，单用户 ≤3 MB）与 `GET|POST /api/offline-sync`（`action: pull|push`，乐观并发 `baseRevision`，冲突 409 返回当前快照，审计 `offline.sync.push`）；`/api/offline-sync` 请求体上限 16 MB；数据文件纳入日常导出与整站快照；不同用户之间快照完全隔离。
- **缓存与无障碍**：`public/sw.js` 缓存版本升至 **v8**，安装缓存包含 `offline-workspace.js`、`offline-study.js`、`offline-data.js`、`offline-store.js`、`offline-cards.js`、`offline-sync.js`、`pwa-network.js`、`pwa.css`、`favicon.svg` 与图标；五个页签为 `tablist/tab/tabpanel`（方向键 / Home / End / 地址哈希 `#drafts`、`#reference`、`#quiz`、`#cards`、`#sync`）；状态提示 `role="status"`、进度条 `role="progressbar"`、答题卡与评分按钮具备可读标签、保留焦点环与 `prefers-reduced-motion` 降级。
- **回归与基线**：`tools/check-offline-workspace.js`（core，297 项断言：数据完整性 56 题 / 48 卡、检索、页面结构、缓存清单、模块接线与联机隔离、草稿 / 自测 / 记忆卡 / 快照三方合并、冲突策略、删除墓碑、指纹、服务端接线）；`tools/check-offline-ui.js`（ui，61 项断言：草稿全流程与复制、速查、自测 2.0 错题本 / 收藏 / 答题卡 / 计时 / 会话恢复、记忆卡复习与键盘、同步页策略与备份导出导入、390px / 360px 无溢出、旧数据迁移）；`tools/check-offline-sync-ui.js`（ui，30 项断言：真实服务 + 隔离数据下的鉴权、快照校验、409 冲突、跨设备合并、冲突保留两份、冲突记录移除、恢复联网自动同步、密文存储、多用户隔离与审计）；模块数服务端 86 / 前端 58，测试脚本 249（core 79 / ui 140 / env 16 / diag 14），默认三级 235。

### 代码与图片

- 在练习编辑器点击 AI 或按 Alt + /。没有选区时补全光标处，有选区时重构所选代码。检查上下文和返回内容后手动应用。语言翻译提供 Python、C、C++ 目标，结果供复制，不会切换或覆盖编辑器。
- 拍照识题、手写代码转录、截图报错分析先由本地 RapidOCR（PaddleOCR PP-OCRv6 small）提取图片文字，再由高级文本模型（默认 Qwen3.5-9B）按对应任务提示词整理或诊断；手写内容的识别准确率受字迹影响，结果需人工核对。中文文字识别直接使用 PP-OCRv6。图片支持 PNG、JPEG、WebP，单张原图不超过 16 MB。请先遮盖姓名、证件号等个人信息。
- 批量导入可选最多 8 张单题图片。OCR 按文本框坐标先把并排的「样例输入｜样例输出」按栏拉平，再由 `public/js/scan-draft.js` 的共享拆分器按题面小标题拆字段（兼容 Markdown 粗体、编号、井号、全角字母与数字），「样例说明」「建模要求」并入题目描述的规范标记块。预览后追加至 JSON。需人工校对公式、上标和样例，补齐专题、章节和测试点。不会直接上架。
- 多模态导入评测：`node tools/eval-mm-import.js [--variant clean] [--limit N]` 使用 `tools/eval/mm-import` 的 20 张题面截图（clean / compressed / rotated / dark / small / blur，来自 10 道真实题目），调用服务端 OCR 并用同一 `draft()` 拆字段，再与期望字段比较字符相似度；结果写入 `tools/eval/mm-import/latest-report.json`。`node tools/build-mm-import-eval.js` 可重新生成评测集。当前基线：字段达标率 97.1%，样本通过率 80%，平均相似度 0.984；未达标主要是上标 10⁵/10⁴ 被识为 105/104，以及 600px 宽小图里的括号串被误读。
- 水印常规反查仍在浏览器进行。选择「服务器 OCR」并点击生成后才会发送压缩图片，服务器会尝试背景校正、局部对比度增强及多个倾角。候选短码需手动确认，不能独立作为违规证据。
- 编辑题目点击「AI 生成与试跑」会打开 AI 工作台的「参考解与测试」话题。由 Qwen3.5-9B（或已配置的替代模型）生成 Python 参考解、逻辑错误解和测试点。已有样例输出会一并参与检查。仅允许管理员在 Docker 中执行。要求参考解全部通过，错误解至少一次答案错误且无运行异常。结果仅代表这些样例上的一致性。确认后填入编辑区，再按原流程保存参考解、保存题目并正式验收。请另外验证独立测试点，避免参考解与预期输出同时出错。

### 启动与迁移

当前 Windows x64 主机只部署 Qwen3.5-9B（`advanced.gguf`，主力通用与深度模型）与 DeepSeek-Coder-V2-Lite（`DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf`，编程专用与多模型协作第二模型），统一通过 llama.cpp Vulkan 服务推理。启动时预热主力文本、视觉（OCR + 文本）与编程模型。原 Qwen3.5-4B、Qwen2.5-Coder-7B、Whisper Small、IBM Granite 4.2 8B、Google Gemma 4 12B QAT、Qwen3-Coder-30B-A3B 与 Qwen4-35B-A3B 已移除，对应任务由上述两款模型承担。

## P1 本地教学 AI

1. 学生从「AI 学习工具」进入知识追踪、录音转写、题目朗读。后台从「AI 教学工具」或考试记录、导入页面对应按钮进入文档提取及行为分析。
2. 知识追踪使用按专题编码的循环神经网络 DKT，依据本站练习历史训练及按时间留出验证。样本不足（至少 5 个有多次作答的账号、100 个相邻交互）时显示历史统计估计。没有个人样本的专题单独标注；训练推荐优先选择未通过题目。估计分数不能代替实际知识测评。
3. 语音识别统一使用本地 Faster-Whisper Large-v3-turbo，CPU INT8 推理。支持即时录音以及最多 60 分钟、128 MB 的课堂录音，浏览器按 90 秒分段转写并可导出文本。单次后端请求最多 3 分钟。
4. 中文朗读使用 Piper huayan-medium。支持朗读当前题面、助教答复和自定义文字，后端单段最多 600 字，浏览器分段生成并合并最多 6000 字的朗读音频。音频由服务器生成，浏览器播放。
5. 文档提取使用 PyMuPDF、python-docx 和 PP-OCRv6。支持最多 20 页 PDF、6 MB 的 PDF 或 DOCX，扫描页自动识别。支持 AI 整理不超过 6000 字的题面材料，导入草稿需核查公式、样例、专题与测试点。
6. 考试异常分析采用 Isolation Forest，至少 8 名有作答的考生参与同场比较。指标包括提交次数、通过题数、监考事件数、短时间连续提交和用时等。异常分用于人工检查，不直接改变处罚和成绩。
7. 全部通用与深度任务（分级提示、报错诊断、复杂度分析、代码评审、错因复习、知识自测、概念讲解、自由对话、深入推理、质量优先、教案 / 原创命题 / 分层作业 / 评分细则 / 学情报告等教学长文、参考解与测试生成）由 Qwen3.5-9B 承担；代码补全、选区重构与语言翻译由 DeepSeek-Coder-V2-Lite 承担；视觉任务先由 OCR 提取文字再交 Qwen3.5-9B 分析。采用 Vulkan 及受限上下文，主力模型不可用时自动回退到其他已部署文本模型。模型按需切换，避免同时占用显存。每次启动自动预热主力文本、视觉（OCR + 文本）、语音、知识追踪及异常分析模型。
8. P1 模型与依赖均位于 tools/local-ai。迁移模型时复制 .gguf、whisper-turbo、voice、rag、multilingual、weights 目录。重新安装 Python 环境时可执行：

```powershell
uv pip install --python .venv/Scripts/python.exe faster-whisper==1.2.1 piper-tts==1.9.2 pymupdf==2.3 python-docx==1.2.0 scikit-learn==1.10.0
python install-p1.py assets turbo 9b
```

正式考试期间学生端的生成、识别、知识追踪与语音工具均受服务端访问限制。模型默认在本站处理材料。


## P2 本地知识库与 AI 调度

学生端和后台均提供「AI 知识库」入口；后台侧边栏另设独立「知识库」视图（可直接管理资料与知识问答，无需先进入 AI 工作台）。支持个人资料、管理员共享资料、个人笔记与题解及已发布题目。通过资料管理导入或编辑 TXT、Markdown、PDF、DOCX，以及粘贴正文。每份资料最多 30000 字，PDF/DOCX 最大 6 MB；扫描文档由 PP-OCRv6 识别。个人资料默认仅本人可访问，管理员可发布共享资料。删除或编辑后，旧索引立即失效。知识库正文及向量使用站点现有静态存储加密，纳入日常导出和整站快照；恢复需要相应的 vault.key。

检索使用 Qwen3-Embedding-0.6B INT8 与 BGE-reranker-v2-m3 INT8。资料文本按重叠片段切分，导入时计算并保存向量。问答执行向量与词项召回、倒数排名融合及交叉编码器重排序。支持仅检索、按资料筛选及带序号来源的问答。模型使用相关片段生成答复，界面同时展开展示原文。检索不足时返回提示。答案仍需核对引用内容。正式考试期间学生端服务端拒绝访问。

AI 调度按任务选择模型：通用文本、代码评审、深入推理、质量优先、教学长文与参考解生成均使用 Qwen3.5-9B；代码补全、选区重构与语言翻译使用 DeepSeek-Coder-V2-Lite；已驻留模型可复用，避免无谓切换。生成、OCR、教学工具和知识检索使用独立、有上限的排队资源。Vulkan 自动拟合显存并预留 768 MiB，限制 prompt 缓存到 256 MiB。空闲生成模型十分钟释放，知识检索五分钟释放，其他 CPU 模型三分钟释放；低内存时提前回收空闲进程。后台系统状态显示实际驻留模型、GPU 显存、队列及推理耗时。启动时 CPU 和 GPU 预热并行；语音统一使用 Whisper Large-v3-turbo，题库快速搜索与专用代码查重沿用已验证的轻量模型。

当前部署保留 advanced.gguf（Qwen3.5-9B）与 DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf；原 fast.gguf、fast-projection.gguf、qwen2.5-coder-7b-instruct-q4_k_m.gguf、whisper（Small）目录、granite-4.2-8b-Q4_K_M.gguf、gemma-4-12b-it-qat-q4_0.gguf、mtp-gemma-4-12B-it-Q4_0.gguf、Qwen4-35B-A3B 分片与视觉投影、mmproj-Qwen4-35B-A3B-Q8_0.gguf、Qwen3-Coder-30B-A3B-Instruct-Q3_K_M.gguf 已删除。新主机迁移可复制这些模型权重和 rag、whisper-turbo、voice、multilingual、weights、engine 目录。重新安装时在 tools/local-ai 执行：

```powershell
npm ci
uv venv --python 3.12 .venv
uv pip install --python .venv/Scripts/python.exe rapidocr==3.10.1 onnxruntime==1.32.0 pillow faster-whisper==1.2.1 piper-tts==1.9.2 pymupdf==2.3 python-docx==1.2.0 scikit-learn==1.10.0
python install-p1.py assets turbo 9b
python install-p2.py
python install-engine.py
```

正常运行 start.bat 即自动预热。设 PYEXAM_AI_WARMUP=0 可诊断关闭预热。无需云端 AI 密钥。

本地 AI 回归由两个脚本覆盖：`node tools/check-ai-rag.js` 用独立数据目录验证资料发布、向量检索、引用问答、权限隔离、删除后索引失效及调度配置持久化；`node tools/check-ai-warm.js` 不关闭预热地启动独立实例，核对生成、视觉（OCR + 文本）、OCR、语音、知识追踪与异常分析等模型预热完成（至少 8 项）。两者分别登记在 `tools/test-tiers.mjs` 的 core 与 diag 级别；预热脚本要占用全部模型，默认不随常规回归运行，需手动 `node tools/check-ai-warm.js` 或 `node tools/run-tests.mjs ai-warm --tier diag`。


### AI 任务中心

AI 工作台的任务中心支持顺序多模型生成与审查、PDF/Word 或文本结构化理解、类型约束 JSON 输出和个人学习偏好记忆（新记忆与偏好见 `data/ai-memory.json`，旧版学习偏好自动迁移）。任务结果、输入和记忆正文加密存放于 `data/ai-workspace.json`，纳入平台备份。后台任务可查看进度、暂停、继续、取消、重试、删除和导出。暂停与取消在推理阶段边界生效，单次已开始的本地模型调用需要结束后才能进入下一阶段。服务重启后未完成作业标记为已中断，可手动重试。管理员可启用每日或每周模型基准评测计划，服务器运行时按分钟检查到期计划，结果进入任务记录。

### PWA 应用模式

通过 HTTPS 或本机访问，使用页面底部「应用与离线」查看安装和更新状态。支持独立应用窗口及五页签离线工作台（`public/offline.html`：草稿 / 速查 / 自测 / 闪卡 / 同步）。Service Worker v8 仅缓存公开的离线页面、样式、脚本、图标与服务器身份信息（`/offline.html`、`/css/pwa.css`、`/js/offline-workspace.js`、`/js/offline-study.js`、`/js/offline-data.js`、`/js/offline-store.js`、`/js/offline-cards.js`、`/js/offline-sync.js`、`/js/pwa-network.js`、`/favicon.svg` 与图标），账号、题目、考试、判题等接口始终实时请求。离线数据保存在本机 localStorage（草稿、自测成绩 / 错题本 / 收藏、记忆卡进度、同步标记与冲突记录）；联网登录后可通过「同步」页导出 JSON 备份、导入合并或调用 `/api/offline-sync` 同步到本人账号（按用户加密快照，乐观并发与冲突策略）。发布离线资源变更时同步更新 `public/sw.js` 的 CACHE 版本。离线回归可运行 `node tools/check-offline-workspace.js`、`node tools/check-offline-ui.js` 与 `node tools/check-offline-sync-ui.js`；旧版安装与升级验收脚本保留在 `tools/check-pwa-*.mjs`。


### 模型对比与选型（2026-12-24）

本机为 RTX 5060 Laptop GPU（8151 MiB）、32 GB 系统内存、Intel Core Ultra 9 275HX（24 线程）。对当前全部 4 款本地文本 / 编程模型（Qwen3.5-9B、DeepSeek-Coder-V2-Lite、Qwen3-Coder-30B-A3B、Qwen4-35B-A3B）在同一套 29 题助教基准、3 项编程专用任务（补全 / 选区重构 / 翻译）、3 项项目代码生成（前缀和计数、八方向迷宫、面向对象借阅）与 1 项参考解生成（reference / wrong / tests，参考解需通过全部自测且错误解结果不同）上实测：

| 模型 | 磁盘 | 显存峰值 | 冷加载 | 助教均分 / 达标率 | 平均耗时 | 编程专用 | 项目生成 | 参考解生成 | 结论 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Qwen3.5-9B | 5.3 GB | 5145 MiB | 13.6 s | 98 / 0.97 | 10.4 s | 3/3 | 3/3 | 通过（3.8 s） | **保留：唯一主力** |
| DeepSeek-Coder-V2-Lite | 9.7 GB | 6278 MiB | 15.7 s | 95 / 0.86 | 12.4 s | 3/3 | 3/3 | 通过（4.3 s） | **保留：编程专用与协作** |
| Qwen3-Coder-30B-A3B | 14.0 GB | 6371 MiB | 19.0 s | 98 / 0.93 | 12.0 s | 3/3 | 3/3 | 通过（5.5 s） | 移除：未超过 Qwen3.5-9B，多占 8.7 GB |
| Qwen4-35B-A3B | 33.5 GB | 7199 MiB | 53.5 s | 97 / 0.97 | 27.7 s | 3/3 | 2/3 | 通过（8.3 s） | 移除：权重超过内存、最慢、项目 2/3 |

四款均为国内模型（Qwen 系列与 DeepSeek）。Qwen3.5-9B 在助教基准、达标率、速度、显存与磁盘上全面占优，且编程专项、项目生成与参考解生成全部通过；Qwen3-Coder-30B-A3B 均分相同但达标率更低、耗时更长、磁盘多 8.7 GB；Qwen4-35B-A3B 权重 32.9 GB 超过 32 GB 内存只能 mmap 读取，冷加载约 53 秒、单次回答 20～39 秒，且项目生成 2/3、解释任务出现 30 分；DeepSeek-Coder-V2-Lite 虽通用基准较低，但编程专项与项目生成全部通过、磁盘最小，且多模型协作需要至少两个可用模型，因此保留为编程专用与协作第二模型。

辅助模型均为单一用途且无同类替代：PP-OCRv6（视觉文字提取）、Whisper Large-v3-turbo（语音转写）、Piper huayan（中文朗读）、Qwen3-Embedding-0.6B + BGE-reranker-v2-m3（知识库检索）、MiniLM（语义搜题）、Jina Code（代码查重）、DKT（知识追踪）与 Isolation Forest（异常检测），均保留。

当前部署只保留 `advanced.gguf`（Qwen3.5-9B）与 `DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf` 两个生成权重；`Qwen4-35B-A3B-Q4_K_M-*.gguf`、`mmproj-Qwen4-35B-A3B-Q8_0.gguf` 与 `Qwen3-Coder-30B-A3B-Instruct-Q3_K_M.gguf` 已删除，原 `install-qwen4.py` 一并移除。


### 能力分工与编程专用模型

智能平衡调度根据任务标签、回答强度、调度策略、当前驻留模型以及系统内存 / 显存余量选择模型。Qwen3.5-9B 承担通用文本、代码评审、深入推理、质量优先、教学长文、视觉整理与参考解生成；DeepSeek-Coder-V2-Lite 承担代码补全、选区重构与语言翻译。管理员可在「参数配置」中调整高级 / 快速 / 编程专用模型，快速专用模型默认为空（日常任务直接使用高级文本模型），也可指定外部 API 模型或自定义本地模型。


### 多模型协作与编程专用模型

多模型协作采用独立初稿、独立核查与综合修订三个阶段，需要 2～3 个可用模型；当前由 Qwen3.5-9B 与 DeepSeek-Coder-V2-Lite 组成默认组合，选中 Qwen3.5-9B 时优先由其负责综合。管理员可选填 Python、C 或 C++ 的 1～8 组确定性输入 / 预期输出，最终代码通过现有 Docker 隔离判题器执行验证。编程专用路由（代码补全、选区重构、语言翻译）由 DeepSeek-Coder-V2-Lite 承担，实测三项全部通过；通用、深度推理、教学长文、视觉整理与参考解生成均由 Qwen3.5-9B 承担。


本次候选模型复评使用官方 JetBrains Mellum 2.1 12B-A2.5B Instruct 与 Thinking 的 MXFP4 量化权重。Instruct 三项编程专项均未通过，项目生成代码通过 2/3；Thinking 在补全、加严输入约束后的翻译中通过，重构未通过，项目生成代码通过 1/3。两款候选均未达到替换现有默认路由的本地标准，已清理权重并保留评测记录。Devstral Small 2 24B 的探索按用户要求停止，未完成下载或模型实测，未加入调度。

Python 选区重构补齐绝对 / 相对缩进对齐逻辑，使此前留存模型的失败样例验证修复后隔离执行通过。现有编程专用模型保留 DeepSeek-Coder-V2-Lite，多模型协作验收功能保持启用。


### AI 智能学习与组卷

- 学生「发起自测」及真题卷组卷设置提供 AI 智能组卷开关，根据知识追踪估计和个人提交记录对薄弱专题加权，预览显示依据。模型不可用时使用提交记录权重，继续兼容原有组卷流程。
- 教师「发布考试」的 AI 智能组卷根据语义考点、难度范围、题量与专题多样性推荐已发布且含测试点的试题，可预览并应用选题。
- AI 工作台的学习画像聚合个人练习证据、知识掌握度、四个能力维度和错因分布；知识图谱显示专题前置关系，可跳转相关节点。学习路径依前置知识及薄弱程度排列练习题，并提供本地生成的一周学习建议。
- AI 代码评审从编辑器、助教或多轮对话发起，静态检查正确性、边界、复杂度与可读性，输出代码位置、严重程度和可验证建议。
- 以上学生 AI 功能沿用个人数据范围及考试限制。验收脚本：`node tools/check-ai-learning-upgrade.mjs`。

学生端 AI 使用额度：默认每 5 小时 40 次 / 60,000 Token，每周 300 次 / 450,000 Token。两个周期以首次计费调用分别起算，任一周期耗尽即限制后续调用，后台可调整所有上限（0 为不限）；历史每日统计继续保留，新周期从升级后首次计费调用开始。Token 按文本估算。

后台 AI 最近请求保存在 `data/ai-activity.json`，保留最近 100 条完成、失败或取消的推理记录，服务重启后仍可查询。仅记录任务类型、模型标识与名称、时间、耗时、调度原因和状态，纳入站点备份。

AI 额度管理支持学生在各 AI 功能中查看 5 小时与每周周期余额、精确恢复时间、倒计时、每日及逐笔用量（最近 31 天）。后台「系统状态 → AI 模型管理 → 额度管理」支持逐用户独立配置四项上限（留空继承全局，0 不限）及单独重置 5 小时、每周或全部周期；重置仅清除相应周期计数，历史统计保留。用户配置与用量保存在 `data/ai-usage.json`，纳入站点备份。

PWA 固定局域网入口：局域网启动时生成持久服务器标识 `data/pwa-network-id.json`，自动广播 `code-judge-<标识>.local`（mDNS，UDP 5353），并随网卡 IP 变化更新解析和 HTTPS 证书。安装应用时使用启动横幅或「应用与离线」中的 HTTPS 固定入口。之前按 IP 安装的应用需首次打开固定入口并重新安装，已获得新版离线资源的旧应用可核对服务器身份后自动重连。若学校网络隔离组播或设备不支持 mDNS，可配置路由器/DNS 的稳定名称，并设置环境变量 `PWA_HOSTNAME`；离线页也允许输入管理员提供的新 IP，核验服务器身份后打开。浏览器按来源隔离应用及本机草稿，跨来源时应先导出尚未保存的草稿。

编程模型复评：Qwen3-Coder-30B-A3B-Instruct Q3_K_M 与 DeepSeek-Coder-V2-Lite-Instruct Q4_K_M 经 ModelScope 下载并校验，保留原 Qwen2.5-Coder-7B。六项隔离代码测试分别通过 4/6、0/6、4/6（原模型）。Qwen3 完整代码生成三项全过，实际参考解 JSON 生成验收 3/3，故在可用内存充足的平衡/质量策略下优先承担参考解生成；快速策略及其他任务沿用原路由，DeepSeek 保持手动选择。三个编程模型顺序预热，混合推理模型最低可用内存分别 10/7 GiB。评测记录位于 tools/local-ai/model-comparison-specialist.json、model-comparison-project.json、model-comparison-coder-warm.json、model-comparison-coder-generation.json。

编程专项复评（精简任务提示、严格代码片段输出与标准输入语义）：使用 GGUF 内置聊天模板与原量化权重，复测失败项并隔离执行。优化后 Qwen2.5-Coder 5/6、Qwen3-Coder 6/6、DeepSeek-Coder 6/6。旧模型保持高速补全与翻译；资源充足时 DeepSeek 优先选区重构，Qwen3 继续参考解生成；已驻留并通过验收的模型可复用。助教和多轮对话支持 4K/6K/8K/12K/16K 上下文，后台可为每款模型设置默认长度；按实际长度匹配驻留模型并执行资源保护。详细记录见 `tools/local-ai/model-comparison-specialist-optimized.json`、`model-comparison-project-optimized.json` 和 `model-context-acceptance.json`。

### 本地域名入口
默认 `start.bat` 局域网 HTTPS 使用 443 端口和 `https://code-judge.com/`。服务端启动本地 DNS（UDP/TCP 53），只对该域名提供本机动态 IP，其他域名转发系统现有 IPv4 DNS 上游；其他网段不得使用此解析器。Windows 服务器本机可在管理员 PowerShell 中执行 ` .\tools\configure-local-dns.ps1 ` 添加专用名称解析规则，使用 `-Remove` 可移除。局域网其他设备推荐使用所在路由器的默认 DNS：在有管理权限的路由器上为服务器网卡设置 DHCP 地址保留，再添加本地域名 `code-judge.com` 的 A 记录指向该保留地址。每个网络配置一次，客户端无需逐台更改 DNS；服务重启不会改变记录。若路由器支持按域转发，可仅把该域交给本机 DNS。直接把客户端全部 DNS 指向本机时，服务停止期间其他域名也可能无法解析，因此不作为长期首选。服务器换到新的网络时，该网络仍需具备本地 DNS 记录，没有路由器权限的网络无法自动把任意 `.com` 域名分发给所有设备。其他设备首次需要通过可信途径安装平台 CA。管理员 PowerShell 可执行 ` .\tools\configure-local-dns.ps1 -LanFirewall ` 安装仅允许同一网段的 Node TCP 443/53、UDP 53 防火墙规则（同时放行 TCP 8080 供手机扫码下载客户端）。原 mDNS 名称仍作为备用入口。之前按旧来源安装的 PWA 需要首次迁移至新域名。 `start.bat` 每次启动时刷新当前用户的固定域名代理直连规则，并在服务运行期间自动恢复被代理软件覆盖的精确域名例外；若名称未匹配本机，启动窗口会给出 DNS 配置命令，并暂缓自动打开浏览器。`stop.bat` 正常关闭服务与本地 DNS，保留专用名称解析和代理直连配置，供下次启动继续使用。
