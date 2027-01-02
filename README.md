# Code Judge · 程序设计判题平台

Code Judge 是面向程序设计课程与局域网考试场景的在线判题与教学平台。系统采用本地优先架构，题库、用户、考试、提交、审计与 AI 资源均保存在本机，支持 Python、C、C++ 三种语言的真实编译与判题，覆盖练习、组卷、作业、限时考试、监考、阅卷与学情分析等教学环节。

平台内置题库 **1260 题 / 42 专题 / 9331 测试点**，提供 Web 管理后台、离线工作台，以及 Windows 桌面端、Android 与鸿蒙客户端。

本项目基于 [MIT License](LICENSE) 开源。

## 目录

- [1. 项目简介](#1-项目简介)
- [2. 系统架构](#2-系统架构)
- [3. 快速开始](#3-快速开始)
- [4. 功能说明](#4-功能说明)
- [5. 配置说明](#5-配置说明)
- [6. 接口概览](#6-接口概览)
- [7. 权限与安全](#7-权限与安全)
- [8. 目录结构](#8-目录结构)
- [9. 测试与质量](#9-测试与质量)
- [10. 开发与贡献](#10-开发与贡献)
- [11. 开源声明与许可](#11-开源声明与许可)

---

## 1. 项目简介

### 1.1 概述

Code Judge 采用「浏览器前端 + Node.js 服务端 + 本地存储」的单机部署形态，适用于机房、实验室或校园局域网环境：

- **教学全流程**：题库练习、自测卷、真题卷、错题重练、作业、限时考试、成绩分析与试卷重判。
- **真实判题**：服务端执行真实解释器与编译器，支持 C/C++ 容器隔离与进程级沙箱；断网时可回退至浏览器内执行公开样例。
- **考试监考**：全屏约束、在线心跳、多端检测、界面投屏、地理位置监测、代码查重、异常复核与自动收卷。
- **数据安全**：口令哈希与 Pepper、会话令牌、信封加密、存储加密、审计哈希链、完整性清单与整站备份。
- **智能助教**：本地生成式 AI 工作台、分层提示、代码评阅、知识库检索、语音与图像识别、外部模型接入。
- **离线与多端**：内置离线工作台，支持浏览器离线使用及桌面、Android、鸿蒙客户端接入。

### 1.2 核心能力

| 模块 | 能力说明 |
|:--|:--|
| 题库 | 42 个专题、1260 道题、9331 个测试点，每题含公开样例、隐藏用例、三级提示、三语言参考解与版本哈希 |
| 判题 | Python、C、C++；Docker 容器隔离与进程内沙箱双路径；公开样例浏览器内离线判题 |
| 练习 | 自由刷题、专题导航、题目检索、收藏、笔记、错题本、每日一题、学习热力图 |
| 组卷 | 自测卷、真题卷、错题重练；支持专题均衡、难度配额、题目替换与近期去重 |
| 作业 | 按班级或指定学生布置，独立完成度核算、截止提醒、结算留档与名单导出 |
| 考试 | 限时考试、考试模板、定时发布与定时收卷、成绩统计、考后报告与重判 |
| 监考 | 全屏与切屏检测、在线状态心跳、多端同时进入检测、实时界面投屏、设备高精度定位与多校区多形状地理边界（按定位误差保守判定，超距警告 / 自动交卷）、多端异地检测、代码相似度与异常复核 |
| 管理后台 | 概览、数据大屏、事件中心、排行榜、提交检索、考试管理、异常复核、定时任务、题库与质量分析、用户、班级、安全中心、审计、水印反查、系统状态 |
| 安全 | 信封加密（AAD + nonce + 严格模式）、安全响应头与 CSP、全局限流、存储加密、审计哈希链（脱敏）、工作量证明、提交签名、完整性校验、密钥严格模式、备份签名与加密、权限分级与危险操作二次确认（密码校验限速） |
| AI 助教 | 多轮对话、流式响应、深度思考、联网检索、附件摘要、OCR 与语音识别、知识库问答、AI 学情分析 |
| 离线建筑库 | 全国 OSM 建筑轮廓离线索引（z=12 gzip 瓦片、GCJ-02、LRU 缓存）与离线区县对应表（34 省 / 392 市 / 3641 区县），建筑物边界自动标记优先本地命中，无需网络与 Key |
| 离线工作台 | 代码草稿、速查手册、离线自测、记忆卡与账号云同步 |
| 多端客户端 | Windows 桌面端（Tauri 2）、Android、鸿蒙；支持连接配置、离线工作台、诊断与自动更新提示 |

### 1.3 适用范围与边界

| 项目 | 说明 |
|:--|:--|
| 部署形态 | 单机单进程；`data/` 为唯一数据源，不提供集群、共享存储或读写分离 |
| 网络范围 | 面向本机与局域网；公网部署需自行配置反向代理、身份认证与访问控制 |
| 并发模型 | 进程内判题并发闸门（默认按 CPU 核数取 2–8）与写锁；同一用户同题串行判题 |
| 身份体系 | 平台自建账号，角色包含学生、管理员、教师、助教、监考员，不接入外部单点登录 |
| 数据规模 | 面向单校单课程；题库与配置常驻内存，考试与提交支持分页检索与归档 |
| 支付与结算 | 不包含支付通道；作业与考试无费用结算 |

---

## 2. 系统架构

### 2.1 总体架构

| 层次 | 实现 |
|:--|:--|
| 前端 | 原生 ES Modules，无构建步骤；按页面与视图按需加载 |
| 编辑器 | 自研代码编辑器为主，CodeMirror 6 / Monaco 为可选适配层 |
| 服务端 | Node.js 原生 `http` / `https` 模块，自建路由、静态资源托管与压缩缓存 |
| 实时通道 | 手写 WebSocket 握手与帧编解码，用于在线监控、通知与管理事件推送 |
| 数据存储 | JSON 文件 + 原子写入；提交记录支持 SQLite 后端与 JSON 归档 |
| 密码学 | `node:crypto`：RSA-2048、AES-256-GCM、ECDSA P-256、HMAC-SHA256、HKDF、scrypt |
| 客户端 | Tauri 2 + Rust 桌面端；Android / 鸿蒙 WebView 容器 |

### 2.2 判题链路

| 语言 | 服务端可用时 | 离线 / 服务端不可用时 |
|:--|:--|:--|
| Python | 服务端 Python 3.13 解释器执行，Docker 容器或进程级沙箱隔离 | 浏览器内 Pyodide 执行，比对公开样例 |
| C / C++ | Docker 容器（`gcc` 镜像）；无 Docker 时 Windows 走作业对象、Linux / macOS 走本机 `gcc`/`g++` + POSIX 资源限制（独立进程组、`prlimit`/`ulimit`、内存采样与超时强杀） | 浏览器内 Clang / LLD / WASI（WebAssembly）编译执行公开样例 |

服务端判题默认启用资源限制：单测试点时限、内存、输出长度、并发闸门、同用户同题冷却、队列上限与自定义校验器限制，均通过集中配置控制。

### 2.3 服务端模块

| 模块 | 职责 |
|:--|:--|
| `server/index.js` | 服务入口、HTTP/HTTPS 监听、静态托管、鉴权注入、统一错误处理与依赖装配 |
| `server/config.js` | 单一配置源：环境变量解析、默认值、范围校验与前端运行时配置注入 |
| `server/routes/` | 领域路由：公共与系统、认证、学习、题目、判题、考试、AI；`admin/` 为 15 个后台子域 |
| `server/auth.js` | 账号、角色、口令、会话令牌、一次性临时口令与在线设备 |
| `server/security.js`、`ip-intel.js` | 登录风控、IP 封禁、账号锁定、安全验证、策略档位与 IP 情报 |
| `server/store.js`、`submissions-db.js` | 题库、提交记录、笔记、草稿等存储；SQLite 与 JSON 后端 |
| `server/judge.js`、`gate.js`、`limits.js` | 判题执行、并发闸门、资源限制与编译运行 |
| `server/exam.js`、`exam-presence.js`、`exam-screen.js`、`exam-geo.js` | 考试状态机、在线心跳与多端检测、投屏帧、地理监测、边界几何与超距处置 |
| `server/campus-location.js` | 多校区配置、边界几何（圆形 / 矩形 / 多边形 / 建筑物）、坐标保存、天气缓存与校区地图数据 |
| `server/building-outline.js` | 建筑物边界自动标记：离线全国建筑库优先，腾讯 AOI、OpenStreetMap Overpass（GCJ-02 ↔ WGS-84 转换）、同名地点估算回退与顶点抽稀 |
| `server/building-index.js` | 全国离线建筑轮廓库运行时：瓦片 LRU 缓存、按点 / 名称匹配、离线区县表查询与索引状态 |
| `server/geo-coords.js` | WGS-84 ↔ GCJ-02 坐标转换与球面距离计算 |
| `server/exam-templates.js`、`exam-scheduler.js` | 考试模板与定时发布 / 收卷调度 |
| `server/proctor-review.js`、`question-quality.js`、`admin-dashboard.js` | 异常复核队列、题库质量分析、数据大屏聚合 |
| `server/admin-permissions.js`、`admin-guard.js`、`admin-events.js` | 后台 RBAC、危险操作确认、管理事件中心与 Webhook |
| `server/assignment.js`、`classes` 相关模块 | 作业布置、完成度核算、结算留档与班级成员管理 |
| `server/ai-engine.js`、`ai-providers.js`、`ai-context.js`、`ai-skills.js`、`knowledge.js` | 本地 AI 推理、外部模型接入、平台上下文、技能库与知识库 |
| `server/backup.js`、`auto-backup.js`、`integrity.js`、`audit.js` | 备份与恢复、自动备份轮转、完整性清单、审计哈希链 |
| `server/seal.js`、`vault.js`、`signing.js`、`watermark.js` | 信封加密、静态加密、提交签名与水印溯源 |
| `server/tencent-map.js` | 腾讯位置服务：IP 定位、地理编码 / 逆地理编码、天气、静态地图与高清地图快照 |
| `server/map-tiles.js` | 腾讯地图栅格瓦片服务端代理、坐标校验与内存 LRU 缓存 |
| `server/offline-sync.js` | 离线学习数据云同步（按用户加密存储） |
| `server/ws.js` | WebSocket 连接管理、在线推送与员工事件推送 |
| `server/totp.js`、`server/key-rotation.js` | 超级管理员 TOTP 双因子；vault / pepper 密钥轮换与历史密文重加密 |
| `server/privacy.js`、`plaintext-migration.js` | 按天留存清理、个人数据导出、账号注销（匿名化保留成绩）与历史明文自动迁移 |
| `server/security-headers.js`、`rate-limit.js`、`redact.js` | 安全响应头与 CSP、全局请求限流、日志与审计敏感信息脱敏 |

### 2.4 前端与后台

- 学生端：`public/index.html`、`public/js/main.js` 等，包含练习、组卷、考试、作业、班级、学习记录、AI 工作台与离线入口。
- 管理后台：`public/admin.html`、`public/js/admin.js` 与 `public/js/admin/*.js`。其中 `admin/` 目录按视图拆分为 `events.js`、`dashboard.js`、`quality.js`、`backups.js`、`proctor-review.js`、`scheduler.js` 等模块，由 `admin.js` 注入公共能力后加载；`admin-totp.js` 提供超级管理员两步验证自助面板。
- 离线工作台：`public/offline.html` 与配套 `offline-*.js`，支持五页签本地学习与云同步；`offline-boot.js` 负责离线口令门禁与模块延迟加载，`offline-vault.js` 负责本地数据加密，`a11y.js` / `a11y.css` 提供无障碍与弱网支持。
- 桌面端安全桥接：`public/js/secure-store.js` 在 Windows 桌面端调用原生 DPAPI 安全存储，浏览器环境自动回退至标准存储策略。
- 静态资源：`public/css/`、`public/data/`、`public/vendor/`、`public/icons/`。

### 2.5 数据存储

| 存储 | 说明 |
|:--|:--|
| JSON 数据文件 | 题库、用户、考试、作业、班级、安全状态、审计、管理事件、AI 配置等；写入采用临时文件 + 原子替换，关键写入加进程内锁 |
| SQLite | 提交记录（`data/submissions.sqlite`）与笔记（`data/notes.sqlite`），支持索引与计数 |
| 归档目录 | `data/archive/` 按月保存提交归档；`data/backups/` 保存手动与自动备份 |
| 加密文件 | 密钥、证书、Pepper 与信封密钥等敏感文件位于 `data/`，由 `.gitignore` 排除，不进入版本库 |
| 备份 | 备份为整站快照，包含题库、用户、提交、考试、作业、班级、配置与审计；敏感文件以指纹形式记录 |

---

## 3. 快速开始

### 3.1 环境要求

| 依赖 | 要求 |
|:--|:--|
| Node.js | 18 及以上（推荐 22 LTS 或更高版本） |
| Python | 3.13（版本以仓库根目录 `.python-version` 为准，可用 `PYEXAM_PYTHON_VERSION` 覆盖） |
| C / C++ 工具链 | 推荐安装 Docker 并拉取判题镜像；或使用 `npm run compiler` 安装本机 UCRT64 编译器（Windows） |
| 操作系统 | Windows 10/11、Linux 或 macOS |
| 本地 AI（可选） | 需要额外磁盘空间与内存，模型文件位于 `tools/local-ai`；未安装时跳过自动预热，设置 `PYEXAM_AI_WARMUP=1` 可强制检查 |

### 3.2 安装与启动

```powershell
# 安装 Node 依赖（首次启动也会自动尝试安装缺失依赖）
npm install

# 本机 HTTP 启动（默认 http://127.0.0.1:4567/）
npm run local
```

Windows 也可直接双击 `start.bat`，按菜单选择启动模式：

```bat
start.bat                  局域网 + HTTPS（默认 443）
start.bat local            仅本机可访问
start.bat http             明文 HTTP
start.bat local http       本机 + 明文 HTTP
start.bat 8080             指定端口
```

不使用启动器直接运行服务端：

```bash
npm start                         # 默认：局域网 + HTTPS，端口 443
PORT=8080 npm start               # 指定端口
HOST=local npm start              # 仅监听 127.0.0.1
HTTPS=0 npm start                 # 明文 HTTP，默认端口 4567
```

首次启动会创建内置管理员账号 `administrator`，并在终端输出随机生成的初始口令；也可通过 `ADMIN_PASSWORD` 预先指定。首次登录后按提示修改口令。

需要本地 AI 时，先停止服务，再执行：

```powershell
npm run local:ai
```

该命令恢复本地模型与 Python 依赖并启动服务；也可单独执行 `npm run models` 恢复模型资源。

#### 离线全国建筑库与区县对应表

建筑物边界自动标记默认优先使用本地离线建筑库（OpenStreetMap 全国建筑轮廓，GCJ-02），其次才访问腾讯位置服务 / Overpass。数据位于 `data/building-index/`（已在 `.gitignore` 中忽略，不进入版本库与自动备份），按需构建：

```bash
# 1) 安装 PBF 解析绑定
python -m pip install osmium

# 2) 下载全国省 / 市 / 区县表（高德行政区划 API，需要高德 Web 服务 Key）
#    并下载区县边界（DataV GeoAtlas 公开 GeoJSON）
AMAP_WEB_KEY=你的高德Web服务Key node tools/fetch-regions.mjs

# 3) 下载 Geofabrik 全国 OSM 数据包（约 1.68 GB）
curl -L --retry 3 -C - -o data/building-index/raw/china-latest.osm.pbf \
  https://download.geofabrik.de/asia/china-latest.osm.pbf

# 4) 解析全国建筑轮廓（WGS-84 → GCJ-02）、归属区县并生成 z=12 gzip 瓦片索引
python tools/build-building-index.py
```

构建产物：

| 文件 / 目录 | 说明 |
|:--|:--|
| `data/building-index/manifest.json` | 索引元信息：瓦片级别、建筑总数、区县归属统计、数据来源与许可 |
| `data/building-index/tiles/{x}/{y}.json.gz` | z=12 瓦片分片，每栋建筑含 OSM ID、名称、区县 adcode、面积与 GCJ-02 顶点 |
| `data/building-index/districts/regions.json` | 全国省 / 市 / 区县三级对应表（adcode、名称、中心点） |
| `data/building-index/districts/boundaries.json.gz` | 区县边界（简化后，用于把建筑归属到区县） |
| `data/building-index/districts/raw/`、`raw/` | DataV 原始边界缓存与 OSM PBF 原始包，可保留用于重复构建 |

运行时可调 `PYEXAM_BUILDING_INDEX_DIR` 指向其他索引目录，或设置 `PYEXAM_BUILDING_INDEX_ENABLED=0` 关闭离线库回退到在线数据源。索引缺失时后台会提示未构建，自动标记仍走原有腾讯 AOI / Overpass / 估算链路。

当前构建规模（2027-01-02 数据）：全国 **4,591,971 栋建筑**、**45,117 个瓦片**、压缩后 **173.7 MB**；区县表 **34 省 / 392 市 / 3,641 区县**，其中 2,869 个区县有边界、2,874 个区县有建筑归属；全部建筑已转换为 GCJ-02 并归属到区县。

### 3.3 Docker 部署

```sh
docker run --rm -p 127.0.0.1:4567:4567 \
  -v code-judge-data:/app/state \
  ghcr.io/zircon81/code-judge:latest
```

容器镜像内置 Python 服务端判题环境；C/C++ 可在浏览器内离线运行公开样例，或在使用宿主机 Docker 判题时挂载判题所需配置。数据目录挂载到 `/app/state` 后可持久化保存。

### 3.4 服务管理

```bat
start.bat check              检查环境、AI 资源、客户端产物与端口
start.bat doctor             完整环境诊断
start.bat status             查看实例地址、进程与健康状态
start.bat restart [端口]     按原模式与端口重启本项目实例
start.bat stop               停止实例（等效于 stop.bat）
start.bat clients            查看桌面端、Android、鸿蒙客户端产物
stop.bat --timeout 30        设置等待服务退出的最长时间（3–120 秒）
stop.bat --all               停止所有匹配实例（需确认）
```

对应的 Node 启动器 `tools/launcher.mjs` 支持 `start`、`stop`、`restart`、`status`、`check`、`doctor`、`ai`、`clients` 等子命令；`start.ps1` 提供 PowerShell 参数化启动与环境校验。

### 3.5 HTTPS、证书与局域网

- 默认启用 HTTPS。首次启动会在 `data/certs/` 生成本地 CA 与服务器证书，自动包含本机地址、局域网 IP 与固定域名。
- 终端会输出 CA 证书路径；在客户端设备导入并信任该 CA 后，可消除浏览器证书警告。
- 启用局域网模式时，服务默认监听 `0.0.0.0:443`，并启动本地 DNS 将固定域名解析到本机地址；同网段设备可通过 `https://<本机IP>/` 或固定域名访问。
- 如需明文 HTTP，将 `HTTPS=0` 或使用 `start.bat http`，此时默认端口为 4567。
- 反向代理部署时设置 `TRUST_PROXY=1`，服务端才会采信代理转发的客户端 IP（地理监测与安全风控依赖真实来源 IP）。

### 3.6 客户端与发行版

- 客户端与桌面 / 移动端安装包发布在 [GitHub Releases](https://github.com/Zircon81/code-judge/releases/latest)。
- 桌面端当前版本为 `v0.10.15`，提供 NSIS 安装包与完整安装向导。
- 克隆仓库后执行 `npm run clients` 可下载并校验各平台客户端产物，并生成桌面快捷方式。
- 移动端安装包内置离线工作台与 CA 公钥；连接其他站点时需按目标站点的证书重新构建或配置。

---

## 4. 功能说明

### 4.1 题库与内容体系

- **规模与结构**：题库包含 42 个专题、1260 道题、9331 个测试点，每题具备标题、题面、输入输出格式、样例、隐藏测试点、三级提示、三语言参考解与版本哈希。
- **领域分组**：按 5 个学习领域组织专题：

| 领域 | 专题数 | 覆盖内容 |
|:--|:--|:--|
| 语言基础 | 9 | 语法、字符串、列表、字典、函数、指针、结构体、异常与生成器 |
| 算法与实现 | 12 | 枚举、模拟、贪心、搜索、位运算、前缀优化、分治、编码校验、高精度、字符串匹配 |
| 数学与动态规划 | 7 | 动态规划、数论、组合计数、计算几何、博弈、矩阵代数、概率期望 |
| 数据结构与图论 | 8 | 线性结构、链表、字典树、树、图论、并查集、树状数组与线段树、网络流与匹配 |
| 面向对象与工具 | 6 | 类与对象、文件读写、STL、正则表达式、解析器与小型解释器 |

- **难度体系**：题目难度按百分比映射为四档（简单、中等、中等偏难、困难），并按专题进行难度分布校准与平衡检查。
- **题目管理**：后台支持题库列表、单题编辑、批量导入、批量上架、验收发布、题目预览与参考解维护；修改题目需通过三语言测试点验收。
- **内容扩增工具**：新题目通过 `tools/bank-expansion/*.mjs` 与 `tools/expand-bank-*.mjs` 生成，自动完成三语言标程校验、期望输出生成、提示生成、版本戳与完整性清单重签。
- **数学公式**：题面与解析支持 LaTeX 公式，由本地打包的 KaTeX 渲染。

### 4.2 练习与组卷

- **练习模式**：自由刷题，支持专题筛选、难度筛选、关键字检索；提供三级提示、参考答案、提交历史、运行结果对比与性能画像。
- **组卷类型**：自测卷（按难度配额与专题均衡抽题）、真题卷（不区分是否做过）、错题重练（基于历史错题）。
- **训练辅助**：错因归类、间隔复习、每日一题、学习热力图、题目收藏、笔记与个人统计。
- **卷子隔离**：练习时按题号、题名、专题查找；考试期间关闭搜索与组卷入口，并隐藏答案、提示与解析。

### 4.3 考试与监考

- **考试状态机**：`pending`（未开始）→ `active`（进行中）→ `ended`（已结束）；支持不限时自测卷与正式排期考试。
- **发布与时间窗**：按开始时间与时长自动进入考试状态；支持按班级或指定学生设置应考名单，名单在发布时展开并固定。
- **考试模板**：保存考试名称、题单、时长、技术栈、应考人与班级；发布时可套用模板、保存模板与删除模板。
- **定时任务**：后台「定时任务」支持定时发布（到点自动创建并开考，可按模板展开）与定时收卷；执行结果与失败原因保留在历史中。
- **监考能力**：
  - 全屏约束、退出全屏检测、切屏与复制粘贴等违规事件计次；
  - 在线心跳记录当前题目与无操作时长，支持多端同时进入检测；
  - 界面投屏：考生端定时上传屏幕帧，监考面板实时查看并支持按考试筛选；
  - 地理监测：
    - **定位来源**：优先采用考生在考试期间上报的设备高精度定位（浏览器 Geolocation 高精度模式，按 15 秒窗口精度加权平滑后随考试心跳上报）；未获得定位、定位失败或定位误差超过阈值（`PYEXAM_GEO_MAX_ACCURACY_M`）时不执行超距处置，无设备定位时回退来源 IP 定位。
    - **误差保守判定**：按定位误差半径修正后判定，仅当「超出边界距离 − 定位误差」仍超过阈值时才触发警告或自动交卷；误差大于超出距离时视为位置不确定，不做处置，避免室内被误判为室外。
    - **校区与边界**：支持多校区，按最近的启用校区判定；每个校区支持四种边界类型——圆形（允许半径）、矩形（宽 × 深 + 旋转角度）、多边形（地图逐点绘制）、建筑物轮廓（可命名，支持宽深生成或手绘）。
    - **处置阈值**：圆形按距圆心距离、其他形状按超出边界距离分别设置警告距离与直接交卷距离；超出警告距离向考生推送提醒并记入事件中心与审计，超出直接交卷距离自动交卷并写入处罚台账，可在监考面板撤销或恢复作答。
    - **异常识别与分布图**：检测偏离校区、跨城突变与多端异地同时在线；监考面板展示考生位置分布地图，并标注定位来源、定位精度、边界类型与超距风险；
    - **数据边界**：设备定位仅在考试期间采集并随心跳上报，服务端仅在内存保留最近判定状态，详见 [7.4 传输与存储安全](#74-传输与存储安全)；
  - 代码查重：同一题提交两两比对，支持历史、部分、语义与跨考试查重；
  - 异常复核：汇总各场考试监考线索，填写依据后确认违规、排除误报或恢复待复核。
- **成绩与重判**：考试结束后生成个人成绩、答题明细与考后报告；题库用例修订后可对受影响提交进行预览与重判。
- **考试中心**：学生端集中查看待考、进行中与已结束的考试，显示剩余时间、交卷状态与成绩。

### 4.4 作业与班级

- **作业**：按班级或指定学生布置，独立核算完成度、截止时间、迟交与未交名单；支持提醒推送、结算留档与按班级导出。
- **班级**：支持创建班级、增删成员、CSV 名单导入（带 BOM 与公式注入防护）、班级学情分析、作业与考试按班级下发。CSV 名单每行须填写至少 8 位的独立初始密码；空密码或短密码将返回行号并跳过该行，不分配统一密码。
- **管理员账号**：管理员不参加考试；教师、助教、监考员作为后台角色出现在用户管理中，不计入学生应考名单。

### 4.5 管理后台

后台导航分为六个分组：

| 分组 | 视图 |
|:--|:--|
| 工作台 | 概览、数据大屏、事件中心、排行榜、最近提交 |
| 教学 | 发布考试、考试记录、异常复核、定时任务、作业、班级 |
| 题库 | 题库、题库质量、编辑题目、批量导入、知识库 |
| 成员 | 用户 |
| 安全 | 安全中心、操作审计、水印反查 |
| 系统 | 系统状态 |

主要能力：

- **权限分级**：按角色与权限域控制读写，前端按权限隐藏导航与操作按钮，后端统一校验并记录越权审计。
- **超级管理员两步验证**：仅内置超级管理员可开启 TOTP（RFC 6238，6 位 30 秒，±1 时间片容差），开启后登录必须输入动态码或一次性恢复码（8 个，单次消费）；绑定/开启/关闭均在后台安全中心自助完成，密钥加密存储、恢复码仅显示一次。
- **密钥轮换**：`tools/rotate-keys.js --vault --pepper` 停服轮换 `vault.key`（旧密钥进入 keyring、批量重加密 JSON/SQLite/自动备份、重算审计链与完整性清单）；`--pepper` 保留旧 pepper 并在登录成功时自动重哈希（平滑迁移）。
- **危险操作保护**：删除与批量删除用户、修改角色、重置密码、修改安全策略、恢复备份、重签完整性清单、删除考试 / 班级、清空事件中心等操作需提交确认词、原因与当前管理员密码。
- **管理事件中心**：考试发布 / 收卷 / 交卷、地理异常、多端进入、安全处置、定时任务结果汇总为事件时间线，支持未读标记与 Webhook 推送（`json` / `wecom` / `feishu` / `dingtalk`）。
- **数据大屏**：按日统计提交量、通过率、活跃用户、新增用户与考试场次，支持 7 / 14 / 30 天切换。
- **题库质量**：统计每题提交次数、通过率、作答与通过人数、通过者平均尝试次数，标记偏难 / 偏易 / 无人作答题目并导出 CSV。
- **校区位置与考勤范围**：
  - **多校区管理**：支持主校区标记、启用 / 停用、增删改与校区数量上限，按最近的启用校区参与位置判定与监考地图标注。
  - **四种边界类型**：圆形（以起始点为圆心、允许半径）、矩形（宽 × 深 + 旋转角度）、多边形（地图逐点绘制，支持拖动顶点微调）、建筑物（建筑轮廓，可填建筑物名称，支持宽深生成矩形轮廓或手绘并拖动顶点）；边界顶点数量与形状边长均由配置限制。
  - **地图选点与地址解析**：可直接在地图上点击选点作为起始点 / 圆心，服务端自动逆地理编码补全地址（地址可留空）；也可填写地址解析坐标与行政区划。
  - **离线建筑库与区县对应表**：后台「地图建筑物自动标记」面板顶部展示离线库状态（全国 34 省 / 392 市 / 3641 区县、建筑总数与归属区县数）；候选搜索先返回离线建筑库候选（带「离线建筑库」类别、区县全称与距离），离线库未命中或未构建时再用腾讯地点搜索补齐；离线库覆盖全国 OSM 建筑轮廓，不受腾讯 AOI 权限与 Overpass 网络可用性影响。保存校区时，若腾讯逆地理编码缺失省 / 市 / 区县，会用离线区县对应表（按 adcode）自动补全。
  - **建筑物边界自动标记**：选择「建筑物」边界后，可按当前起始点附近或输入建筑名称搜索候选建筑，点击候选或「自动标记边界」自动获取轮廓并填入顶点、建筑物名称与起始点。候选按「名称相关度 + 距离」统一排序（离线 / 在线来源不参与偏置，未命名离线建筑排在同名近处地点之后）；地点搜索拿到准确坐标后先尝试在离线建筑库吸附实际建筑轮廓。轮廓来源优先级：① 全国离线建筑库（OpenStreetMap 离线索引，GCJ-02，包含 `OSM ID`、`© OpenStreetMap contributors（ODbL）` 署名与归属区县）；② 腾讯位置服务 AOI（需 Key 开通高级付费能力）；③ OpenStreetMap Overpass 公共镜像（查询前 GCJ-02→WGS-84、返回后 WGS-84→GCJ-02，避免约 600 米偏移）；④ 按地图同名地点范围自动估算可编辑边界（只纳入标题与名称互为前缀的同名地点，排除「名称 + 店」等商铺；以最小面积外接旋转矩形 + 外扩边距生成规整 4 顶点矩形，明确标注「估算轮廓」并提示核对调整；单点或点群过少时按默认宽深生成矩形）；仍无结果时提示手动绘制或填写宽深生成矩形轮廓。自动标记时若原起始点已落在新边界内则保持原定位不动，否则才移到边界重心；地图自动按「边界 + 封顶缓冲带」重新取景；详情卡片的「范围与处置」链路随表单实时显示草稿预览（保存后生效）。命中后状态条显示来源与归属区县（省 / 市 / 区县全称），并可用离线区县表回填为空的城市 / 区域输入框。
  - **范围与处置阈值**：圆形边界按距圆心距离设置警告距离与直接交卷距离；非圆形边界按超出边界距离设置，地图同步绘制允许区域、警告缓冲边界与直接交卷缓冲边界。
  - **交互式位置地图**：服务端代理腾讯地图瓦片，支持拖拽移动、滚轮 / 双击 / 双指 / 按钮 / 键盘缩放与复位、地图选点、绘制与拖动边界顶点；大图弹层进一步放大查看；交互停止后自动切换为服务端按当前视野生成的 2 倍高清快照，瓦片失败时回退静态预览。
  - **反馈与状态**：保存 / 校验结果以结构化反馈条显示，数秒后自动收起并恢复 Key 来源、校区数量与主校区等常态信息；详情展示实时天气、边界类型、起始点坐标、顶点数量、面积与处置链路，并作为考试地理反作弊的判定依据。
- **自动备份**：按配置周期生成整站快照到 `data/backups/auto/`，保留指定份数并支持下载；也可在系统状态页手动备份。
- **操作审计**：所有写操作（含失败）写入带哈希链的审计日志，支持按操作、操作人、结果与日期筛选、分页与导出，并可校验哈希链完整性。
- **用户管理**：账号列表、检索、分页、班级归属、角色切换、批量操作、重置密码、删除用户与在线设备下线。

### 4.6 AI 辅助教学

- **统一 AI 工作台**：全站唯一 AI 入口，支持多轮对话、话题管理、重命名、导出 Markdown、删除与搜索。
- **模型与推理**：本地部署通用模型、代码模型、向量模型、重排模型、语音识别与合成模型；支持流式输出、停止生成与深度思考过程展示。
- **多模态与附件**：对话可添加图片、音频与多格式文档；服务端提取文本并生成附件摘要，图片支持本地 OCR，语音支持转写，文档支持 PDF / DOCX 解析。
- **教学能力**：分层提示、报错诊断、代码评阅、复杂度分析、错因复习、概念讲解、AI 学情报告、班级学情分析、分层作业建议。
- **知识库**：支持全校共享与指定班级范围的教学资料、学期组织、版本记录、回滚、撤回与恢复，以及基于向量与重排的知识问答。
- **技能与检索**：内置技能库（55 项核心技能）、多引擎联网检索与结果校验、上下文压缩与配额控制。
- **外部模型与个人密钥**：管理员可配置外部 OpenAI 兼容服务；用户可在工作台配置个人 API Key、模型列表与默认模型；支持调用与评测看板、提示词工作台与质量评测批次归档。
- **教师侧闭环**：支持将 AI 生成的命题、题面校对结果保存到题库或应用到题目，以及将教学回答导出并发布为共享资料。
- **无障碍与弱网**：全站提供跳过导航链接、`main` landmark、读屏播报区（`role=status` / `aria-live`）、键盘可见焦点环、`prefers-reduced-motion` 与强制颜色模式适配；学生端 / 后台 / 离线页统一挂载网络状态条（断网、慢请求提示、恢复提示与「刷新重试」按钮），离线时保留本机草稿与离线内容并提示可继续使用。

### 4.7 离线工作台

`public/offline.html` 提供五页签离线学习工作台，全部数据保存在浏览器本地存储并可同步到账号：

| 页签 | 内容 |
|:--|:--|
| 草稿 | 本地代码草稿仓库、模板、导入 / 导出、自动保存与损坏备份 |
| 速查 | 常用 C / C++ / Python 语法与易错点速查手册 |
| 自测 | 离线选择题练习、答题卡、计时、错题本、收藏与会话恢复 |
| 记忆卡 | 知识卡片分组、间隔复习、三档评分与浏览搜索 |
| 同步 | 本地数据统计、账号云同步、三方合并、冲突策略与备份导入导出 |

离线数据使用「离线口令」加密：首次进入需设置至少 8 位口令（PBKDF2-SHA256，310000 次迭代 + AES-256-GCM），之后每次打开离线工作台都需输入口令解锁；草稿、自测成绩、记忆卡、同步基线与冲突记录在 localStorage 中只保存密文（`cjenc1:` 前缀），旧版明文数据在首次解锁时自动迁移加密。口令只保存在内存中、不上传服务器，忘记口令只能清空本机离线数据后重设。离线云同步通过 `GET / POST /api/offline-sync` 完成，服务端按用户加密保存快照并限制体积；离线页面缓存与版本由 Service Worker 管理。

### 4.8 多端客户端

| 客户端 | 说明 |
|:--|:--|
| Windows 桌面端 | Tauri 2 + Rust；连接器与平台双窗口、全屏切换、托盘、离线工作台、运行诊断、服务器地址与二维码、最近连接记录、安装向导与自动启动；「记住我」令牌由 Windows DPAPI 原生安全存储托管 |
| Android | WebView 容器；连接配置、离线工作台、内置 CA 公钥、多语言资源 |
| 鸿蒙 | ArkTS 容器；连接配置、离线工作台、多语言资源与返回键处理 |
| 快捷方式 | `npm run clients` 下载并校验客户端产物后生成相对路径快捷方式 |

---

## 5. 配置说明

### 5.1 配置机制

- 全部服务端配置集中在 `server/config.js`，按功能分组为 `LIMITS`、`JUDGE`、`BODY_LIMITS`、`SEAL`、`SECURITY_HEADERS`、`RATE_LIMIT`、`ADMIN_GUARD`、`TLS`、`VAULT`、`WS`、`BACKUP`、`PRIVACY`、`RECOVERY`、`DOCKER`、`IP_INTEL`、`STORE`、`AUTH`、`SECURITY_LIMITS`、`PRESENCE`、`SCREEN`、`EXAM_GEO`、`MAP`、`CAMPUS`、`OUTLINE`、`BUILDING_INDEX`、`FILE_LIMITS`、`OFFLINE`、`RUNTIME`、`REMINDER`、`AI`、`CERT`、`ADMIN_ALERTS`、`SCHEDULER`、`CLIENT`。
- 所有可调参数支持环境变量覆盖；非法取值（越界、格式错误、枚举外）会在启动阶段报错并指出变量名与合法范围。
- 服务端通过 `GET /api/config` 与页面注入 `globalThis.__CODEJUDGE_CONFIG__` 向前端提供非敏感运行时参数；前端在 `public/js/config.js` 中读取并校验。
- 密钥类配置不进入版本库，也不下发到浏览器。完整参数清单、默认值与校验范围以 `server/config.js` 为准。

### 5.2 基础、网络与存储

| 环境变量 | 默认值 | 说明 |
|:--|:--|:--|
| `PORT` | 局域网 HTTPS 为 `443`，否则 `4567` | 监听端口（0–65535） |
| `HOST` | `lan` | `lan` / `all` / `0.0.0.0` 监听全部网卡；`local` / `localhost` / `127.0.0.1` 仅本机；也可填写具体地址 |
| `HTTPS` | `1` | `0` / `false` / `off` 关闭 HTTPS |
| `ADMIN_USER` | `administrator` | 内置管理员用户名 |
| `ADMIN_PASSWORD` | 随机生成 | 内置管理员初始口令；未设置时首次启动随机生成并输出到终端 |
| `PYEXAM_DATA_DIR` | `./data` | 数据目录 |
| `PYEXAM_SUBMISSIONS_STORE` | 自动 | 提交存储后端：`auto` / `sqlite` / `json` |
| `PYEXAM_DOWNLOAD_PORT` | `8080` | 客户端下载服务端口 |
| `TRUST_PROXY` | 未设置 | 设为 `1` 时采信反向代理的 `X-Forwarded-For` 作为客户端 IP |
| `PYEXAM_NETWORK_MONITOR_MS` / `PYEXAM_NETWORK_RETRY_MS` | `5000` / `30000` | 局域网地址监测与刷新重试间隔（毫秒） |
| `PYEXAM_PYTHON` | 未设置 | 指定判题 Python 可执行文件；未设置时按目标版本自动探测 |
| `PYEXAM_PYTHON_VERSION` | `.python-version` | Python 目标主版本（如 `3.13`），覆盖仓库版本配置 |
| `PYEXAM_DISABLE_DOCKER` | 未设置 | 设为 `1` 强制使用进程内沙箱 |
| `PYEXAM_DOCKER_HUB` | `docker.m.daocloud.io/library` | 判题镜像仓库前缀 |
| `PYEXAM_DOCKER_PY_IMAGE` / `PYEXAM_DOCKER_C_IMAGE` | 按仓库与 `.python-version` 推导 | 判题镜像名称，可覆盖 |
| `TENCENT_MAP_KEY` | 读取 `data/tencent-map.key` | 腾讯位置服务 Key（仅服务端使用） |
| `TENCENT_MAP_API_BASE` | `https://apis.map.qq.com` | 腾讯位置服务接口地址 |
| `TENCENT_MAP_TIMEOUT_MS` | `3000` | 位置服务请求超时（毫秒） |
| `TENCENT_MAP_STATIC_SIZE` / `TENCENT_MAP_STATIC_SCALE` / `TENCENT_MAP_STATIC_MAX_BYTES` | `640*360` / `2` / `4194304` | 默认静态图尺寸、清晰度倍数（2 为二倍高清）与单图体积上限（字节） |
| `TENCENT_MAP_TILE_HOST` / `TENCENT_MAP_TILE_STYLE_ID` / `TENCENT_MAP_TILE_VERSION` | `https://rt{s}.map.gtimg.com` / `7` / `257` | 交互地图瓦片上游模板（`{s}` 为 0–3 子域）、样式与版本 |
| `TENCENT_MAP_TILE_MIN_ZOOM` / `TENCENT_MAP_TILE_MAX_ZOOM` | `4` / `18` | 允许代理的瓦片缩放级别范围 |
| `TENCENT_MAP_TILE_CACHE_ENTRIES` / `TENCENT_MAP_TILE_CACHE_BYTES` / `TENCENT_MAP_TILE_TIMEOUT_MS` / `TENCENT_MAP_TILE_MAX_BYTES` | `600` / `8388608` / `5000` / `524288` | 瓦片内存缓存条数与字节上限、上游超时与单瓦片体积上限 |
| `TENCENT_MAP_SNAPSHOT_TTL_MS` / `TENCENT_MAP_SNAPSHOT_MAX_ENTRIES` / `TENCENT_MAP_SNAPSHOT_CACHE_BYTES` | `600000` / `60` / `33554432` | 交互地图高清快照的缓存时长、条目数上限与字节上限 |
| `PYEXAM_CAMPUS_WEATHER_TTL_MS` | `600000` | 校区天气缓存时间（毫秒） |
| `PYEXAM_CAMPUS_MAX` | `20` | 校区数量上限（1–100） |
| `PYEXAM_CAMPUS_RADIUS_M` / `PYEXAM_CAMPUS_WARN_M` / `PYEXAM_CAMPUS_SUBMIT_M` | `1000` / `0` / `0` | 新增校区默认允许范围、警告距离（0 同允许范围）与直接交卷距离（0 不启用），单位米 |
| `PYEXAM_CAMPUS_MAP_SIZE` / `PYEXAM_CAMPUS_MAP_ZOOM` / `PYEXAM_CAMPUS_MAP_SCALE` | `800*450` / `16` / `2` | 校区高清地图尺寸、缩放级别与倍图（2 倍图输出 1600×900） |
| `PYEXAM_CAMPUS_MAX_VERTICES` / `PYEXAM_CAMPUS_MAX_SHAPE_M` | `64` / `50000` | 多边形 / 建筑物边界顶点上限与矩形 / 建筑物边长上限（米） |
| `PYEXAM_OUTLINE_OVERPASS_URLS` | 3 个公共镜像 | 建筑物轮廓的 OpenStreetMap Overpass 镜像列表（逗号分隔，并发请求取首个成功结果） |
| `PYEXAM_OUTLINE_TIMEOUT_MS` / `PYEXAM_OUTLINE_SEARCH_RADIUS_M` / `PYEXAM_OUTLINE_MATCH_RADIUS_M` / `PYEXAM_OUTLINE_MAX_VERTICES` | `6000` / `300` / `60` / `64` | 轮廓查询超时（毫秒）、建筑候选搜索半径（米）、按起始点自动匹配半径（米）与轮廓顶点上限（3–200） |
| `PYEXAM_OUTLINE_ESTIMATE_PADDING_M` / `PYEXAM_OUTLINE_ESTIMATE_WIDTH_M` / `PYEXAM_OUTLINE_ESTIMATE_DEPTH_M` | `15` / `60` / `40` | 估算轮廓的外扩边距（米）与单点估算默认矩形宽 / 深（米） |
| `PYEXAM_CERT_COMMAND_TIMEOUT_MS` / `PYEXAM_CA_YEARS` / `PYEXAM_SERVER_CERT_DAYS` | `30000` / `10` / `730` | 证书命令超时、CA 有效年数、服务器证书有效天数 |
| `PYEXAM_SHUTDOWN_GRACE_MS` | `10000` | 服务停止时等待在途请求完成的宽限时间（毫秒） |
| `PYEXAM_WS_PING_MS` | `30000` | WebSocket 心跳间隔（毫秒） |

### 5.3 判题与资源限制

| 环境变量 | 默认值 | 说明 |
|:--|:--|:--|
| `PYEXAM_JUDGE_TIMEOUT_MS` | `800` | C/C++ 单测试点默认时限（毫秒，100–60000） |
| `PYEXAM_JUDGE_PY_TIMEOUT_MS` | `1200` | Python 单测试点默认时限（毫秒，100–60000） |
| `PYEXAM_JUDGE_MEM_KB` | `65536` | C/C++ 默认内存限制（KB） |
| `PYEXAM_JUDGE_PY_MEM_KB` | `49152` | Python 默认内存限制（KB） |
| `PYEXAM_JUDGE_DEFAULT_MEM_MB` | `32` | 无显式内存字段题目的默认内存（MB） |
| `PYEXAM_JUDGE_OUTPUT_CHARS` | `1048576` | 单次输出上限（字符） |
| `PYEXAM_JUDGE_SLOTS` | `0` | 判题并发数；`0` 表示按 CPU 核数自动取 2–8 |
| `PYEXAM_JUDGE_QUEUE_MAX_PENDING` / `PYEXAM_JUDGE_QUEUE_PER_KEY` / `PYEXAM_JUDGE_QUEUE_WAIT_MS` | `32` / `2` / `15000` | 判题队列总上限、单用户并发与排队超时（毫秒） |
| `PYEXAM_JUDGE_COOLDOWN_MS` | `5000` | 同一用户同一题的判题冷却（毫秒） |
| `PYEXAM_JUDGE_COMPILE_ERROR_CHARS` | `2000` | 编译错误信息保留字符数 |
| `PYEXAM_CHECKER_TIMEOUT_MS` / `PYEXAM_CHECKER_MEM_KB` | `2000` / `65536` | 自定义校验器时限与内存 |
| `PYEXAM_BODY_LIMIT_BYTES` / `PYEXAM_LARGE_BODY_LIMIT_BYTES` | `2097152` / `16777216` | 普通请求体与大请求体上限（字节） |
| `PYEXAM_CODE_LIMIT_BYTES` / `PYEXAM_STDIN_LIMIT_BYTES` | `262144` / `1048576` | 提交代码与标准输入大小上限（字节） |
| `PYEXAM_SUBMISSION_DEDUPE_MS` | `60000` | 重复提交去重时间窗（毫秒） |
| `PYEXAM_MAX_CODE_CHARS` | `65536` | 单份代码最大字符数 |

### 5.4 账号与安全

| 环境变量 | 默认值 | 说明 |
|:--|:--|:--|
| `PYEXAM_SESSION_TTL_MS` / `PYEXAM_REMEMBER_TTL_MS` | `604800000` / `2592000000` | 普通会话与「记住我」会话有效期（毫秒） |
| `PYEXAM_RESET_TTL_MS` | `900000` | 一次性临时口令有效期（毫秒） |
| `PYEXAM_MAX_SESSIONS` | `3` | 单账号同时在线会话上限 |
| `PYEXAM_MIN_PASSWORD` | `8` | 注册与改密的最小口令长度 |
| `PYEXAM_LOGIN_MAX_FAILS` / `PYEXAM_LOGIN_LOCK_MS` | `5` / `900000` | 连续登录失败锁定阈值与锁定时长 |
| `PYEXAM_IP_FAIL_WINDOW_MS` | `600000` | IP 失败统计窗口（毫秒） |
| `PYEXAM_IP_FAIL_THRESHOLD` | `12` | 同一 IP 窗口内失败次数封禁阈值 |
| `PYEXAM_IP_MULTI_ACCOUNT_FAILS` / `PYEXAM_IP_MULTI_ACCOUNT_MIN` | `8` / `3` | 同 IP 多账号失败封禁阈值与最少账号数 |
| `PYEXAM_ACCOUNT_FAIL_WINDOW_MS` / `PYEXAM_ACCOUNT_FAIL_THRESHOLD` | `900000` / `12` | 账号维度失败统计窗口与阈值 |
| `PYEXAM_REGISTER_LIMIT` / `PYEXAM_REGISTER_WINDOW_MS` | `4` / `86400000` | 单 IP 注册数量上限与窗口 |
| `PYEXAM_CHALLENGE_SCORE` / `PYEXAM_LOCK_SCORE` | `45` / `75` | 中风险挑战阈值与高风险锁定阈值 |
| `PYEXAM_CHALLENGE_TTL_MS` / `PYEXAM_CHALLENGE_MAX_TRIES` | `180000` / `5` | 安全验证有效期与最大尝试次数 |
| `PYEXAM_SEAL_SESSION_TTL_MS` / `PYEXAM_SEAL_MAX_SESSIONS` / `PYEXAM_SEAL_REPLAY_WINDOW_MS` | `14400000` / `2000` / `300000` | 信封会话有效期、最大会话数与防重放窗口（毫秒） |
| `PYEXAM_SEAL_STRICT` / `PYEXAM_SEAL_NONCE_TTL_MS` | `0` / `600000` | 严格信封模式（写请求必须带 AAD + 时间戳 + 随机 nonce，拒绝明文降级）与 nonce 去重保留时长 |
| `PYEXAM_SECURITY_HEADERS` / `PYEXAM_CSP_MODE` / `PYEXAM_HSTS_MAX_AGE` | `1` / `enforce` / `15552000` | 安全响应头总开关、CSP 模式（`enforce` / `report-only` / `off`）与 HSTS 有效期（秒） |
| `PYEXAM_RATE_LIMIT_ENABLED` / `PYEXAM_RATE_LIMIT_WINDOW_MS` / `PYEXAM_RATE_LIMIT_API_MAX` / `PYEXAM_RATE_LIMIT_AUTH_MAX` / `PYEXAM_RATE_LIMIT_HANDSHAKE_MAX` | `1` / `60000` / `3000` / `120` / `120` | 全局限流：窗口、普通 API / 账号接口 / 握手接口每 IP 每窗口上限 |
| `PYEXAM_ADMIN_CONFIRM_MAX_FAILS` / `PYEXAM_ADMIN_CONFIRM_LOCK_MS` | `5` / `900000` | 危险操作管理员密码连续输错上限与锁定时间 |
| `PYEXAM_TLS_MIN_VERSION` / `PYEXAM_TLS_MAX_VERSION` / `PYEXAM_TLS_CIPHERS` | `TLSv1.2` / `TLSv1.3` / AEAD 套件列表 | 内置 HTTPS 服务的最低/最高 TLS 版本与套件顺序（服务端优先） |
| `PYEXAM_VAULT_STRICT` / `PYEXAM_ALLOW_PEPPER_RESET` | `1` / `0` | 密钥严格模式（密钥损坏/无法写入时拒绝启动，不降级明文）与显式允许重建 pepper |
| `PYEXAM_MASTER_PASSPHRASE` | 未设置 | 设置后 `vault.key` 以 scrypt + AES-256-GCM 密文信封落盘，启动时必须提供同一口令；首次设置会自动把既有明文根密钥封装 |
| `PYEXAM_BACKUP_OFFSITE_DIR` | 未设置 | 自动备份完成后的异地副本目录（挂载盘 / NAS）：仅复制加密容器并按保留份数轮转 |
| `PYEXAM_BACKUP_ENCRYPT` / `PYEXAM_BACKUP_ENCRYPT_DOWNLOAD` | `1` / `1` | 自动备份整包加密落盘（AES-256-GCM，vault 派生密钥）与后台导出默认加密（`?encrypted=0` 显式关闭） |
| `PYEXAM_WS_ALLOW_QUERY_TOKEN` | `0` | 是否允许 WebSocket 用 `?token=` 查询参数鉴权（默认关闭，前端使用 `Sec-WebSocket-Protocol` 子协议） |
| `PYEXAM_CERT_PASSPHRASE` | `pyexam-local` | 本地 CA / 服务器 PFX 保护口令（新部署建议覆盖；修改后旧证书需重新生成） |
| `PYEXAM_RETENTION_ENABLED` / `PYEXAM_RETENTION_INTERVAL_MS` | `1` / `21600000` | 数据留存清理开关与轮询间隔（毫秒） |
| `PYEXAM_AUDIT_KEEP_DAYS` / `PYEXAM_ADMIN_EVENT_KEEP_DAYS` / `PYEXAM_AI_CHAT_KEEP_DAYS` | `180` / `180` / `90` | 审计、管理事件与 AI 会话的留存天数（置顶会话不清理；超期记录自动裁剪） |
| `PYEXAM_NICKNAME_COOLDOWN_MS` | `2592000000` | 昵称修改冷却时间（毫秒） |
| `SECURITY_GEO_LOOKUP` | 未设置 | 设为 `0` 关闭在线 IP 地理查询；测试模式下设为 `1` 才启用 |

### 5.5 考试、监考与位置服务

| 环境变量 | 默认值 | 说明 |
|:--|:--|:--|
| `PYEXAM_PRESENCE_ONLINE_MS` / `PYEXAM_PRESENCE_HIDDEN_MS` | `30000` / `90000` | 考试在线心跳窗口与后台宽限（毫秒） |
| `PYEXAM_PRESENCE_ACTIVE_MS` / `PYEXAM_PRESENCE_KEEP_MS` | `25000` / `7200000` | 无操作判定窗口与在线记录保留时间（毫秒） |
| `PYEXAM_PRESENCE_CONFLICT_COOLDOWN_MS` | `20000` | 多端冲突提醒冷却（毫秒） |
| `PYEXAM_SCREEN_MAX_BYTES` / `PYEXAM_SCREEN_KEEP_MS` | `614400` / `600000` | 投屏单帧大小上限与帧保留时间（毫秒） |
| `PYEXAM_SCREEN_MAX_DIMENSION` / `PYEXAM_SCREEN_MAX_EXAMS` | `4096` / `64` | 投屏图像最大边长与保留考试数 |
| `PYEXAM_GEO_CAMPUS_RADIUS_KM` | `80` | 未单独设置允许范围的校区默认允许距离（公里，兼容历史数据） |
| `PYEXAM_GEO_CAMPUS_RADIUS_M` / `PYEXAM_GEO_WARN_COOLDOWN_MS` | `1000` / `180000` | 新校区默认允许范围（米）与超距警告重复提醒冷却（毫秒） |
| `PYEXAM_GEO_MAX_ACCURACY_M` | `120` | 设备定位可接受的最大误差（米）：误差更大的定位不参与超距处置，定位结果视为不可用（避免室内误判） |
| `PYEXAM_GEO_JUMP_KM` / `PYEXAM_GEO_JUMP_WINDOW_MS` | `200` / `21600000` | 同一考生位置突变距离阈值与时间窗 |
| `PYEXAM_GEO_IP_CACHE_TTL_MS` / `PYEXAM_GEO_IP_FAIL_TTL_MS` / `PYEXAM_GEO_IP_CACHE_ENTRIES` | `21600000` / `600000` / `500` | IP 定位成功 / 失败缓存与条目上限 |
| `PYEXAM_GEO_MAX_MARKERS` / `PYEXAM_GEO_MAP_SIZE` | `30` / `640*360` | 监考地图最多标记人数与静态图尺寸 |
| `PYEXAM_GEO_MAP_ZOOM_MIN` / `PYEXAM_GEO_MAP_ZOOM_MAX` | `4` / `15` | 监考地图缩放范围 |
| `PYEXAM_BUILDING_INDEX_ENABLED` | `true` | 是否启用全国离线建筑库（关闭后自动标记回退到在线数据源） |
| `PYEXAM_BUILDING_INDEX_DIR` | `<数据目录>/building-index` | 离线建筑库与区县表目录（`manifest.json`、`tiles/`、`districts/`） |
| `PYEXAM_BUILDING_INDEX_CACHE_TILES` | `24` | 运行时瓦片 LRU 缓存数量（2–200） |

### 5.6 后台、备份与定时任务

| 环境变量 | 默认值 | 说明 |
|:--|:--|:--|
| `PYEXAM_ADMIN_WEBHOOK_URL` | 未设置 | 管理事件 Webhook 地址；为空时仅记录事件中心，不发送外部请求 |
| `PYEXAM_ADMIN_WEBHOOK_FORMAT` | `json` | Webhook 请求体格式：`json` / `wecom` / `feishu` / `dingtalk` |
| `PYEXAM_ADMIN_WEBHOOK_MIN_LEVEL` | `warn` | 触发 Webhook 的最低级别：`info` / `warn` / `critical` |
| `PYEXAM_ADMIN_WEBHOOK_TIMEOUT_MS` | `4000` | Webhook 请求超时（毫秒） |
| `PYEXAM_ADMIN_EVENT_KEEP` | `500` | 管理事件中心保留条数（20–5000） |
| `PYEXAM_AUTO_BACKUP_INTERVAL_MS` | `86400000` | 自动备份检查间隔（毫秒，最小 1 小时） |
| `PYEXAM_AUTO_BACKUP_KEEP` | `7` | 自动备份保留份数（1–60） |
| `PYEXAM_SCHEDULER_ENABLED` | `true` | 是否启用考试定时任务调度 |
| `PYEXAM_SCHEDULER_TICK_MS` | `15000` | 调度轮询间隔（毫秒，250–600000） |
| `PYEXAM_SCHEDULER_KEEP` | `200` | 任务历史保留条数（10–2000，待执行任务不裁剪） |
| `PYEXAM_EXAM_TEMPLATE_MAX` | `100` | 考试模板数量上限（1–500） |

### 5.7 前端、AI 与文件参数

| 环境变量 | 默认值 | 说明 |
|:--|:--|:--|
| `PYEXAM_CLIENT_RUN_TIMEOUT_MS` / `PYEXAM_CLIENT_AUTOSAVE_MS` | `4000` / `600` | 浏览器内执行时限与草稿自动保存间隔（毫秒） |
| `PYEXAM_CLIENT_EXAM_HEARTBEAT_MS` | `10000` | 学生端考试心跳间隔（毫秒） |
| `PYEXAM_CLIENT_SCREEN_INTERVAL_MS` / `PYEXAM_CLIENT_SCREEN_MAX_WIDTH` / `PYEXAM_CLIENT_SCREEN_JPEG_QUALITY` | `2200` / `480` / `0.6` | 投屏上传间隔、最大宽度与 JPEG 质量 |
| `PYEXAM_CLIENT_MONITOR_REFRESH_MS` / `PYEXAM_CLIENT_MONITOR_SCREEN_FRESH_MS` | `5000` / `12000` | 监考面板自动刷新间隔与投屏新鲜度窗口（毫秒） |
| `PYEXAM_CLIENT_MONITOR_GEO_MAP_MS` | `30000` | 监考位置地图最短刷新间隔（毫秒） |
| `PYEXAM_CLIENT_FINISH_RETRY_MS` | `5000` | 交卷失败重试间隔（毫秒） |
| `PYEXAM_CLIENT_MODE_POLL_MS` | `15000` | 考试模式轮询间隔（毫秒） |
| `PYEXAM_CLIENT_FULLSCREEN_RETRY_ARM_MS` | `3000` | 全屏重试预备间隔（毫秒） |
| `PYEXAM_CLIENT_DRAFT_PUSH_DEBOUNCE_MS` | `3000` | 草稿服务端推送防抖时间（毫秒） |
| `PYEXAM_CLIENT_HINT_TOAST_MS` | `2000` | 提示弹出停留时间（毫秒） |
| `PYEXAM_AI_FAILURE_COOLDOWN_MS` | `300000` | 模型 / 子任务失败冷却时间（毫秒） |
| `PYEXAM_AI_CACHE_TTL_MS` / `PYEXAM_AI_CACHE_ENTRIES` | `120000` / `24` | 检索缓存有效期与条目数 |
| `PYEXAM_AI_CHAT_TIMEOUT_MS` / `PYEXAM_AI_STREAM_TIMEOUT_MS` / `PYEXAM_AI_PROBE_TIMEOUT_MS` | `90000` / `145000` / `30000` | 外部模型对话、流式请求与探测超时（毫秒） |
| `PYEXAM_FILE_COUNT` / `PYEXAM_FILE_BYTES` / `PYEXAM_FILE_BASE64_BYTES` | `3` / `6291456` / `8388608` | 对话附件数量与大小上限 |
| `PYEXAM_OFFLINE_MAX_CHARS` | `3000000` | 离线工作台同步快照最大字符数 |
| `PYEXAM_REMINDER_TICK_MS` / `PYEXAM_REMINDER_KEEP_MS` | `60000` / `2592000000` | 作业提醒扫描间隔与保留时间（毫秒） |
| `PYEXAM_RESOURCE_SAMPLE_MS` / `PYEXAM_RESOURCE_HISTORY` | `15000` / `120` | 系统资源采样间隔与历史条数 |
| `PYEXAM_WORKSPACE_TICK_MS` | `60000` | AI 工作台后台任务扫描间隔（毫秒） |

### 5.8 配置分组索引

| 分组 | 对应内容 |
|:--|:--|
| `LIMITS` / `JUDGE` / `BODY_LIMITS` | 判题资源与请求体限制 |
| `AUTH` / `SECURITY_LIMITS` / `SEAL` / `SECURITY_HEADERS` / `RATE_LIMIT` / `ADMIN_GUARD` / `TLS` | 账号、风控、信封会话、响应头、限流、危险操作与 TLS |
| `VAULT` / `BACKUP` / `PRIVACY` | 根密钥严格模式、备份加密与留存策略 |
| `PRESENCE` / `SCREEN` / `EXAM_GEO` / `MAP` / `CAMPUS` / `OUTLINE` / `BUILDING_INDEX` | 监考、投屏、地理、位置服务、建筑物轮廓与离线建筑库 |
| `ADMIN_ALERTS` / `SCHEDULER` | 后台告警、自动备份、考试模板与定时任务 |
| `AI` / `FILE_LIMITS` / `OFFLINE` / `REMINDER` | 本地 AI、附件、离线同步与提醒 |
| `STORE` / `IP_INTEL` / `DOCKER` / `RUNTIME` / `RECOVERY` / `WS` / `CERT` / `CLIENT` | 存储、IP 情报、判题容器、运行时、恢复、WebSocket、证书与前端参数 |

---

## 6. 接口概览

完整路由定义位于 `server/routes/`，以下按领域列出主要接口。除公共接口外均需登录，管理端接口需具备对应权限域。

### 6.1 通用约定

- **基础路径**：`/api/*`，请求与响应均为 UTF-8 JSON（导出接口返回 CSV，投屏帧返回图片）。
- **身份认证**：登录后返回令牌，后续请求通过 `Authorization: Bearer <token>` 传递。
- **请求加密**：客户端与服务端协商信封会话后，请求体与响应体以 AES-256-GCM 加密，AAD 绑定方向、方法、原始 URL 与会话 id，并携带随机 nonce 与时间戳防重放；`PYEXAM_SEAL_STRICT=1` 时带请求体的写接口必须使用有效信封，禁止明文降级。
- **错误格式**：`{ "error": "说明", "hint": "可选建议", "code": "可选错误码", "danger": "危险操作描述" }`；常用状态码为 400、401、403、404、409、429、500。
- **分页约定**：列表接口支持 `paged=1`、`page`、`pageSize`（上限 100），返回 `{ items, total, page, pageSize, totalPages }`；部分资源沿用 `limit` / `offset`。
- **并发控制**：题目、考试与安全策略写接口支持乐观锁字段 `expectedVersion` / `expectedUpdatedAt` / `expectedPolicyRevision`，版本不一致返回 `409` 与 `code: "CONFLICT"`。
- **危险操作**：需携带 `X-Admin-Confirm`（确认词）、`X-Admin-Reason`（原因）、`X-Admin-Password`（当前管理员密码，按操作等级要求）。

### 6.2 公共与认证接口

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/health` | 健康检查：公开返回可用性、限制与隔离标签；管理员登录后额外返回 Python 版本、题量与环境信息 |
| GET | `/api/config` | 前端运行时非敏感配置 |
| GET | `/api/languages`、`/api/mode` | 当前可用语言与运行时环境；当前用户模式（练习 / 考试） |
| GET | `/api/location` | 校区位置与天气 |
| POST | `/api/auth/register`、`/api/auth/login`、`/api/auth/logout` | 注册、登录（支持安全验证挑战与记住我）、退出 |
| GET | `/api/auth/me`、`/api/auth/sessions` | 当前用户信息、在线设备列表 |
| POST | `/api/auth/password`、`/api/auth/nickname`、`/api/auth/sessions/:id` | 修改口令、修改昵称、下线指定设备 |
| GET / POST | `/api/auth/totp` | 超级管理员两步验证状态查询与绑定 / 启用 / 关闭 |
| GET | `/api/privacy/export` | 导出本人个人数据（资料、提交、草稿、笔记、收藏、AI 对话与设置） |
| POST | `/api/privacy/delete` | 注销本人账号（当前密码 + `DELETE` 确认词；匿名化保留成绩，清除个人内容） |
| POST | `/api/security/telemetry` | 登录后环境遥测上报 |
| GET / POST | `/api/crypto/pubkey`、`/api/crypto/handshake`、`/api/crypto/bye` | 信封加密公钥、会话握手与释放 |

### 6.3 学习、判题与考试接口

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/questions`、`/api/questions/:id` | 题目列表与详情（考试期间按题单裁剪） |
| POST | `/api/judge` | 提交判题并落库；通过 `/api/judge/progress/:id` 查询排队与执行进度 |
| POST | `/api/run` | 试运行，不落库 |
| POST | `/api/oop-analysis` | 面向对象建模静态分析（封装 / 继承 / 多态与建模要求核对） |
| GET / POST / DELETE | `/api/submissions`、`/api/submissions/:id` | 提交历史、单条记录与删除 |
| GET | `/api/solution/:id`、`/api/stats` | 参考答案（考试期间受限）；每题历史最佳成绩汇总 |
| POST | `/api/practice/paper`、`/api/practice/replace`、`/api/practice/save`、`/api/practice/profile` | 组卷、替换题目、保存试卷与性能画像 |
| GET | `/api/practice/saved` | 已保存试卷列表 |
| GET / POST | `/api/exam/current`、`/api/exam/history`、`/api/exam/result`、`/api/exam/finish`、`/api/exam/presence`、`/api/exam/screen`、`/api/exam/violation` | 考试中心、交卷、成绩、在线心跳（含设备定位）、投屏与违规上报 |
| GET / POST | `/api/assignments`、`/api/assignments/:id`、`/api/assignments/:id/submit` | 作业列表、详情、完成进度与标记已交 |
| GET | `/api/leaderboard` | 排行榜（可按班级筛选） |
| GET / POST | `/api/drafts`、`/api/notes`、`/api/favorites`、`/api/user/settings`、`/api/notify/pref` | 服务端草稿、笔记、收藏、界面设置与通知偏好 |
| GET | `/api/heatmap`、`/api/daily`、`/api/mistakes`、`/api/question-stats` | 学习热力图、每日一题、错题本与题目统计 |
| GET / POST | `/api/offline-sync` | 离线工作台快照读取与推送 |

### 6.4 AI 与知识库接口

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| POST | `/api/tutor`、`/api/chat`、`/api/chat-stream` | 助教与多轮对话（含流式响应、工具任务、附件） |
| GET / POST | `/api/ai-workspace`、`/api/ai-memory` | AI 工作台话题 / 任务管理与学习记忆 / 偏好 |
| GET / POST | `/api/knowledge` | 知识库检索、问答与资料管理 |
| GET / POST | `/api/ai-providers` | 管理员配置外部 OpenAI 兼容服务与模型探测 |
| GET / POST | `/api/user/ai-provider` | 用户个人 API Key 与默认模型配置 |
| GET / POST | `/api/ai-quota`、`/api/ai-usage` | AI 配额与用量统计 |

### 6.5 管理后台接口

| 方法 | 路径 | 说明 |
|:--|:--|:--|
| GET | `/api/admin/permissions` | 当前管理员可见视图与各权限域级别 |
| GET | `/api/admin/overview` | 工作台概览 |
| GET | `/api/admin/dashboard?days=` | 数据大屏趋势与汇总 |
| GET / POST | `/api/admin/events`、`/api/admin/events/read`、`/api/admin/events/clear` | 管理事件中心 |
| GET / POST | `/api/admin/templates`；`DELETE /api/admin/templates/:id` | 考试模板列表、保存 / 更新与删除 |
| GET / POST | `/api/admin/tasks`；`DELETE /api/admin/tasks/:id` | 定时发布 / 收卷任务、历史与取消 |
| GET / PUT / POST | `/api/admin/questions`、`/api/admin/questions/:id`、`/api/admin/validate` | 题库管理、单题保存、验收发布、批量导入 |
| GET / POST | `/api/admin/solutions/:id` | 参考答案读取与保存 |
| GET | `/api/admin/quality` | 题库质量分析与导出 |
| GET / POST / PATCH / DELETE | `/api/admin/exams/*`、`/api/exam/list`、`/api/exam/end` | 考试记录、详情、修改、删除、收卷、成绩、重判、查重、投屏与地理地图 |
| GET / POST | `/api/admin/proctor-review` | 异常线索队列与复核结论 |
| GET / POST / DELETE | `/api/admin/assignments/*`、`/api/admin/classes/*` | 作业、班级与成员 |
| GET / POST / DELETE | `/api/admin/users/*` | 用户列表、分页检索、角色、批量操作、重置密码与删除；`GET .../:id/export` 代导出个人数据、`POST .../:id/anonymize` 代注销（需危险操作二次确认） |
| GET / POST | `/api/admin/security`、`/api/admin/security/lookup` | 安全快照、处置与 IP 情报查询 |
| GET | `/api/admin/audit`、`/api/admin/audit/verify`、`/api/admin/audit/export` | 审计查询、哈希链校验与导出 |
| GET / POST | `/api/admin/backups/*`、`/api/admin/backup`、`/api/admin/restore/*` | 自动备份、手动备份、校验与恢复 |
| GET / POST | `/api/admin/integrity/*`、`/api/admin/system`、`/api/admin/config`、`/api/admin/location`（GET 含 `buildingIndex` 离线库状态；POST 支持 `building-search` / `building-outline` / `region-search`）、`/api/admin/location/tile/:z/:x/:y`、`/api/admin/location/snapshot` | 完整性清单、系统状态、配置、校区位置与建筑物轮廓自动标记（离线建筑库优先，含离线区县表查询）、交互地图瓦片（校验坐标、代理腾讯地图并缓存）与高清视野快照（按当前视野返回 2 倍静态图） |
| GET / POST | `/api/admin/ai-*` | AI 用量、评测批次、配额与模型管理 |
| GET | `/api/admin/leaderboard`、`/api/admin/submissions`、`/api/admin/trace`、`/api/admin/watermark` | 排行榜、提交检索、访问追溯与水印反查 |

---

## 7. 权限与安全

### 7.1 角色与权限矩阵

后台权限按九个权限域控制：`overview`（工作台）、`questions`（题库）、`exams`（考试与监考）、`classes`（班级与作业）、`users`（用户）、`security`（安全中心）、`audit`（操作审计）、`ai`（AI 管理）、`system`（系统与运维）。级别分为「写」「读」「—（不可访问）」。

| 角色 | overview | questions | exams | classes | users | security | audit | ai | system |
|:--|:--|:--|:--|:--|:--|:--|:--|:--|:--|
| 管理员 `admin` | 写 | 写 | 写 | 写 | 写 | 写 | 写 | 写 | 写 |
| 教师 `teacher` | 写 | 写 | 写 | 写 | 读 | — | — | 写 | — |
| 助教 `assistant` | 读 | 读 | 写 | 写 | 读 | — | — | — | — |
| 监考员 `proctor` | 读 | — | 写 | — | — | — | — | — | — |
| 学生 `student` | — | — | — | — | — | — | — | — | — |

补充说明：

- 监考员的考试写权限仅限监考动作（提醒、冻结、恢复、违规复核）与异常线索复核，不能发布、修改或删除考试。
- 学生账号无法进入管理后台；学生应考名单、排行榜与班级统计统一按 `role === 'student'` 判定。
- 越权写请求返回 403，并记录 `admin.forbidden` 审计事件。

### 7.2 危险操作保护

以下操作需二次确认，前端弹出统一确认层并通过请求头提交确认信息，服务端校验后执行并写入审计：

| 操作 | 要求 |
|:--|:--|
| 删除用户、批量删除用户、删除考试、删除班级 | 确认词 + 原因 |
| 修改角色、批量改角色 | 确认词 + 原因 + 管理员密码 |
| 重置密码、清空事件中心 | 确认词 + 原因 + 管理员密码 |
| 修改安全策略、恢复备份、重签完整性清单、注销并匿名化用户 | 确认词 + 原因 + 管理员密码 |

### 7.3 账号与会话安全

- 口令经 `HMAC-SHA256(pepper)` 与 `scrypt`（N=32768, r=8, p=1）哈希存储，salt 随机；`data/pepper.key` 需与 `users.json` 一并迁移。密钥文件严格模式：`vault.key` / `pepper.key` / `session.key` / `seal-key.json` 损坏或无法写入时拒绝启动，不静默按明文运行；文件权限收紧为仅当前用户可读写（POSIX `600`，Windows `icacls` 去掉继承）。
- 会话令牌使用 HMAC-SHA256 签名，普通会话与「记住我」会话使用独立有效期；退出登录、改密或重置密码会撤销对应旧会话。WebSocket 握手优先从 `Sec-WebSocket-Protocol` 子协议携带令牌（不进入 URL 与访问日志），并校验 `Origin` 与 `Host` 同源；旧 query / Cookie 方式仅作兼容保留。
- 同一账号最多 3 个在线会话，超出时淘汰最早会话并在登录响应中告知；修改口令会同步会话设备信息。
- 登录风控包括：同 IP + 用户名连续失败锁定、IP 维度失败封禁、多账号异常检测、异地 + 新设备挑战、自动化 UA / 无头环境识别、代理转发头解析、精确地址与网络类型判定、远程 / 虚拟环境评分、会话网络漂移检测与环境遥测。
- 安全策略支持「宽松 / 标准 / 严格 / 自定义」四档，可配置挑战阈值、锁定阈值、权重系数、IP 与账号失败阈值、注册上限及远程环境处置方式。
- 危险操作的管理员密码二次确认按管理员计失败次数，连续输错达到 `PYEXAM_ADMIN_CONFIRM_MAX_FAILS` 后在锁定期内直接返回 `429 ADMIN_CONFIRM_LOCKED`，成功后清零。
- 全局限流按 IP 分组统计 `/api/*` 请求（握手、账号、普通接口三档阈值），超限返回 `429 RATE_LIMITED` 与 `Retry-After`。

### 7.4 传输与存储安全

- **信封加密**：浏览器与服务端协商临时会话密钥，请求与响应以 AES-256-GCM 加密。信封携带 AAD（方向 + 方法 + 原始 URL + 会话 id）与每次随机 nonce：密文被改路径/方法/方向或重放同一份密文都会被拒；时间戳窗口防过期重放。严格模式（`PYEXAM_SEAL_STRICT=1`）下带请求体的 `/api` 写请求必须使用有效信封，禁止明文降级。
- **安全响应头**：所有响应统一附加 CSP（`PYEXAM_CSP_MODE` 可切 `report-only`/`off`）、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、COOP/CORP 与 `Permissions-Policy`；HTTPS 下附加 HSTS。内置 HTTPS 服务显式限定 TLS 1.2–1.3 与 AEAD 套件并优先服务端顺序。
- **存储加密**：提交源码、草稿、考试/作业作答、笔记与个人题解、AI 对话/记忆/知识库、个人 API Key 等落盘前以 `enc:v1:` 加密；审计记录的详情与来源 IP、管理事件详情加密存储；安全状态文件（IP/UA/设备指纹与封禁记录）整文件用 vault 派生密钥加密；`seal-key.json` 的 RSA 私钥与 `tencent-map.key` 同样由 vault 密钥包裹，磁盘上不保留明文私钥/地图 Key。`vault.key`、`pepper.key`、`session.key` 为根密钥文件，权限收紧为仅当前用户可读（POSIX `600` / Windows `icacls`）。
- **历史明文自动迁移**：启动时（也可手动执行 `node tools/migrate-plaintext.js`）自动扫描旧版明文数据并原地加密——提交（含 SQLite，迁移后 `secure_delete` + WAL checkpoint + `VACUUM` 清理残留页）、归档提交、草稿、考试/作业作答、笔记、审计详情/IP、管理事件、安全状态、旧版自动备份、地图 Key 与 RSA 私钥；迁移幂等且只在确实存在明文时写入。
- **完整性清单**：`data/manifest.json` 记录受保护文件（`questions.json`、`solutions.json`）的 SHA-256 与 HMAC 签名，服务端定期或按需校验，后台可重签（需二次确认）；有密钥时缺失签名同样判定为无效。
- **提交签名**：判题记录使用 ECDSA P-256 签名，支持结果核验与防篡改。
- **桌面端原生安全存储**：Windows 桌面端勾选「记住我」后的长期令牌由系统 DPAPI（用户级加密）托管在应用数据目录 `secure-store/`，明文不写入 localStorage；旧版明文令牌启动时自动迁移并清除。非 Windows / 浏览器环境保持原有存储策略。
- **数据留存与隐私**：审计（180 天）、管理事件（180 天）、AI 会话（90 天，置顶不清理）按天自动清理（`PYEXAM_*_KEEP_DAYS` 可调，`startRetentionLoop` 定时执行）；用户可在账号详情导出个人数据（JSON）或注销账号——注销采用匿名化保留成绩：原账号转为不可登录的匿名用户，提交与考试成绩保留归属，个人资料、草稿、笔记、收藏、AI 对话/记忆/个人密钥、通知偏好、界面设置与班级成员关系被清除；管理员可通过 `GET /api/admin/users/:id/export` 与 `POST /api/admin/users/:id/anonymize`（需 `ANONYMIZE` 确认词、原因与管理员密码）代为操作。
- **健康检查最小化**：`GET /api/health` 公开面仅返回可用性、前端限制与隔离方式标签；版本号、解释器路径、题量等环境指纹仅对已登录管理员返回。
- **敏感信息脱敏**：服务端错误日志与审计详情在落盘前对 Bearer 令牌、PEM 私钥、query 中的 `token`/`password`/`secret`/`wrapped` 等敏感字段打码。
- **位置数据**：地理监测仅使用来源 IP 与考生在考试期间经浏览器定位主动上报的设备坐标；设备定位仅在考试期间采集并随心跳上报，服务端仅在内存保留最近判定状态，不保存精确坐标历史，审计、管理事件与备份不包含原始坐标。
- **第三方位置查询**：建筑物边界自动标记优先在本地全国离线建筑库完成，不发送任何坐标；仅在离线库未命中、未构建或手动查看候选时，才将查询坐标发送至腾讯位置服务；回退 OpenStreetMap 时发送至配置的 Overpass 镜像，普通浏览与考试过程不访问这些服务。离线库与区县边界来源于 OpenStreetMap（ODbL）与高德行政区划 / DataV GeoAtlas（GCJ-02），仅在构建阶段下载。
- **水印溯源**：题面与提示文本嵌入零宽字符水印，后台可按内容或截图反查访问者。

### 7.5 审计、备份与恢复

- **审计哈希链**：每条审计记录携带前序哈希，支持整链校验与断点定位；审计保留最近 2000 条，失败操作同样记录，详情落盘前经敏感信息脱敏。
- **手动与自动备份**：备份为整站快照，包含题库、用户、提交、考试、作业、班级、配置、审计与密钥指纹；不包含明文密钥。快照附带 HMAC-SHA256 签名（由 vault 派生密钥），篡改文件清单或校验和会导致签名校验失败。
- **根密钥保护**：`vault.key`、`pepper.key`、`session.key` 权限收紧为仅当前用户可读；可通过 `PYEXAM_MASTER_PASSPHRASE` 将 `vault.key` 以 scrypt + AES-256-GCM 信封加密落盘（磁盘上不再有明文根密钥，启动时必须提供主口令）。
- **自动备份轮转**：按 `PYEXAM_AUTO_BACKUP_INTERVAL_MS` 周期生成，自动备份默认整包 AES-256-GCM 加密落盘（密钥由 vault 派生，丢失 `vault.key` 无法恢复），写盘前先做签名/校验和/密钥指纹自检，失败不覆盖可用备份；保存在 `data/backups/auto/`，保留最近 `PYEXAM_AUTO_BACKUP_KEEP` 份；可配置 `PYEXAM_BACKUP_OFFSITE_DIR` 同步一份加密副本到异地目录。后台下载默认返回密文容器（`?decrypted=1` 才还原明文，仅用于兼容/人工查看）。后台手动导出默认同样加密（`?encrypted=0` 显式关闭，仅用于调试与兼容旧脚本）。
- **恢复流程**：先校验快照结构与完整性（自动识别并解密加密容器），再确认应用；恢复会替换数据文件并关闭相关连接，操作要求管理员密码与确认词。移动端发布支持经环境变量注入 release keystore 签名（`CODEJUDGE_KEYSTORE` 等），不再依赖调试签名。

---

## 8. 目录结构

```text
.
├── server/                 # Node.js 服务端
│   ├── index.js            # 入口、静态托管、统一错误处理
│   ├── config.js           # 集中配置（环境变量、默认值、校验）
│   ├── routes/             # 领域路由
│   │   └── admin/          # 15 个后台子域路由
│   ├── auth.js / security.js / ip-intel.js
│   ├── store.js / submissions-db.js / judge.js / gate.js / limits.js
│   ├── exam*.js            # 考试、心跳、投屏、地理、模板、调度
│   ├── admin-*.js          # 权限、危险操作、事件、看板
│   ├── ai-*.js / knowledge*.js / tutor*.js
│   ├── backup*.js / audit.js / integrity.js / seal.js / vault.js / signing.js / privacy.js / totp.js / key-rotation.js / plaintext-migration.js
│   ├── security-headers.js / rate-limit.js / redact.js / security.js / admin-guard.js / admin-events.js
│   └── tencent-map.js / map-tiles.js / campus-location.js / building-outline.js / building-index.js / geo-coords.js / offline-sync.js / ws.js
├── public/                 # 静态前端
│   ├── index.html          # 学生端
│   ├── admin.html          # 管理后台
│   ├── offline.html        # 离线工作台
│   ├── js/                 # 前端模块脚本（admin/ 为后台拆分视图）
│   ├── css/                # 样式（base / admin / records / authoring 等）
│   ├── data/               # 专题与题库公开数据
│   ├── vendor/             # 本地化的编辑器、公式与构建产物
│   └── icons/              # 图标与 PWA 资源
├── data/                   # 运行时数据（题库、用户、提交、备份、证书等）
├── tools/                  # 启动器、题库生成、客户端构建、回归测试
├── desktop/                # Windows 桌面端（Tauri 2 + Rust）
├── mobile/                 # Android 与鸿蒙客户端
├── vendor/                 # 前端依赖构建入口
├── LICENSE                 # MIT 开源许可证
├── AGENTS.md               # 代理开发约束
├── CONTRIBUTING.md         # 贡献指南
├── SECURITY.md             # 安全策略
├── 开发计划.md             # 建设基线、阶段记录与路线图
└── README.md               # 本文档
```

### 8.1 主要数据文件

| 文件 / 目录 | 内容 |
|:--|:--|
| `data/questions.json`、`data/solutions.json` | 题库、测试点、提示与参考解 |
| `data/users.json`、`data/classes.json`、`data/assignments.json` | 用户、班级与作业 |
| `data/exams.json`、`data/exam-templates.json`、`data/exam-tasks.json` | 考试、模板与定时任务 |
| `data/submissions.sqlite`、`data/submissions.json`、`data/archive/` | 提交记录与归档 |
| `data/audit.json`、`data/admin-events.json`、`data/proctor-reviews.json` | 审计链、管理事件与异常复核 |
| `data/security.json`、`data/security-geo-cache.json` | 安全状态与 IP 定位缓存 |
| `data/ai-*.json`、`data/knowledge*.json` | AI 配置、会话、记忆、用量与知识库 |
| `data/backups/`、`data/certs/` | 备份、证书与本地 CA |
| `data/building-index/` | 全国离线建筑轮廓库与区县对应表（`manifest.json`、`tiles/`、`districts/regions.json`、`districts/boundaries.json.gz`、`raw/`）；由 `tools/fetch-regions.mjs` 与 `tools/build-building-index.py` 生成，已忽略且不进入备份 |
| `data/*.key`、`data/pepper.key`、`data/session.key` | 密钥与敏感凭据（不纳入版本库） |

---

## 9. 测试与质量

### 9.1 测试分级

`tools/` 下共 279 个 `check-*.js`，覆盖服务端模块、接口契约、无头浏览器界面、环境与诊断。按改动影响面分为四级，登记表位于 `tools/test-tiers.mjs`：

| 级别 | 数量 | 说明 |
|:--|:--|:--|
| core | 104 | 服务端模块、路由契约、数据一致性、权限与安全、题库与判题、AI 与离线 |
| ui | 143 | 无头浏览器端到端交互与回归（学生端、管理后台、客户端页面） |
| env | 18 | 环境、依赖、容器、证书、跨平台执行与客户端构建产物检查 |
| diag | 14 | 诊断与辅助检查脚本 |

四个级别条目合计 279 个。默认执行 core、ui、env 三级，共 265 个用例。每个脚本自带隔离数据目录或独立服务实例，互不干扰。

### 9.2 运行测试

```bash
# 默认三级（core、ui、env）
npm test
npm run test:fast          # 4 并发

# 按级别运行
npm run test:core
npm run test:ui
npm run test:env
npm run test:all           # 含 diag，全量

# 列出、查询或单独运行
npm run test:list
node tools/check-admin-console.js
node tools/test-tiers.mjs
```

### 9.3 质量门禁

```bash
npm run check                 # check-harness + check-docs + check-statement + check-offline-workspace
node tools/check-harness.js   # 测试脚本分级与准入
node tools/check-docs.js      # 文档中的测试与题库数字核对
node tools/verify.js          # 综合验证
```

涉及题库改动时需同时执行：

```bash
node tools/check-bank-2027.js
node tools/check-encoding.js
node tools/check-bank-2028.js
node tools/check-balance.js
node tools/gen-hints.js
# 重新签名完整性清单（或由后台执行，需二次确认）
```

### 9.4 题库变更流程

1. 在 `tools/bank-expansion/` 中编写专题命题模块，使用公共工具生成题面、测试点、三语言参考解与提示。
2. 通过对应扩容脚本（`expand-bank-2027.mjs` / `expand-bank-2028.mjs`）逐题实跑三种语言，校验期望输出与全部标程 AC。
3. 运行难度校准与平衡检查，确保专题内难度分布与四档覆盖满足要求。
4. 重新生成提示与题目版本，重签 `data/manifest.json`。
5. 同步更新 `public/js/topic-groups.js`、`public/js/question-codes.js`、平台背景文本与知识库种子，并运行相关 `check-bank-*` 与文档校验。

---

## 10. 开发与贡献

### 10.1 文档索引

| 文档 | 内容 |
|:--|:--|
| [CONTRIBUTING.md](CONTRIBUTING.md) | 开发流程、提交规范、检查要求与 PR 说明 |
| [SECURITY.md](SECURITY.md) | 安全策略、漏洞报告方式与敏感信息处理 |
| [AGENTS.md](AGENTS.md) | 自动化代理与本地开发的仓库约束 |
| [开发计划.md](开发计划.md) | 建设基线、阶段交付记录、版本变更与后续路线图 |
| `data/bank/`、`tools/bank-expansion/` | 题库数据与命题生成工具 |

### 10.2 开发约定

- 运行时参数统一在 `server/config.js` 中声明，模块内不散落硬编码常量；新增参数需提供环境变量、默认值与范围校验。
- 修改接口、数据文件或测试脚本时，同步更新 `README.md`、`开发计划.md` 与 `tools/test-tiers.mjs`，并保证 `check-docs.js` 与 `check-harness.js` 通过。
- 新增测试脚本登记到 `tools/test-tiers.mjs`，脚本内不得包含真实密钥、真实账号或不可重复的随机断言。
- 题库修改只通过 `tools/bank-expansion/*.mjs` 与扩容脚本完成，不手工修改 `data/questions.json` 的测试点与答案。
- 保持 Python、C、C++ 三语言参考解与测试点同步。
- 不提交 `data/tencent-map.key`、`data/cert*`、`*.key` 等敏感文件；不删除或覆盖 `.workbuddy/` 下的项目记录。
- 安全相关改动遵循 `SECURITY.md`，日志与错误响应不得泄露密钥、令牌或用户隐私。
- 文档中的量化数据须可由代码或文件系统验证，不使用估算值；修改文档后运行 `node tools/check-docs.js` 与 `node tools/check-harness.js`。
- 第三方依赖、数据源或其许可证发生变化时，同步更新第 11 节「开源声明与许可」。

### 10.3 术语约定

| 术语 | 含义 |
|:--|:--|
| 提交 | 一次判题请求及其结果记录，是计分与统计的最小单位 |
| 作答 | 考试期间对某题的一次提交，归属该场考试 |
| 尝试 | 同一用户对同一题的连续提交次数 |
| 卷子 | 由组卷引擎生成的题目集合：自测卷、真题卷、错题重练 |
| 应考名单 | 某份作业或考试的应完成者列表，按发布范围展开并固定 |
| 结算 | 将应考名单与完成情况冻结为快照，用于事后按原口径导出 |
| 重判 | 用例修订后重新评价已保存的提交 |
| 信封加密 | 应用层加密：协商会话密钥后以 AES-GCM 加密请求与响应 |
| 静态加密 | 磁盘加密：敏感字段以 `enc:v1:` 前缀存储 |
| 完整性清单 | 记录受保护文件 SHA-256 与 HMAC 签名的清单文件 |
| 审计链 | 逐条携带前序哈希的记录序列，用于检测审计日志被篡改 |
| 水印 | 以零宽字符编码账号标识的文本标记，用于泄露溯源 |
| 校区边界 | 地理反作弊判定使用的允许区域，支持圆形、矩形、多边形与建筑物轮廓 |
| 定位误差 | 设备定位返回的精度半径（米），服务端按此做保守判定，仅当扣除误差后仍超阈值才处置 |
| 建筑物轮廓 | 由地图自动标记（离线建筑库 / 腾讯 AOI / OpenStreetMap / 同名地点估算）生成的封闭多边形边界，可直接作为校区边界参与判定 |
| 离线建筑库 | `data/building-index/` 下的全国 OSM 建筑轮廓 z=12 gzip 瓦片索引（GCJ-02），按点或名称本地匹配，无需网络与 Key |
| 区县对应表 | 全国省 / 市 / 区县三级 adcode、名称与中心点（`districts/regions.json`）；构建时结合区县边界把建筑归属到区县，运行时可查询与回填 |
| GCJ-02 / WGS-84 | GCJ-02 为腾讯 / 高德地图与校区使用的加密坐标；WGS-84 为 GPS 与 OpenStreetMap 使用的坐标，进入系统前需转换 |

---

## 11. 开源声明与许可

### 11.1 项目版权与许可状态

- 本项目原创内容（源代码、文档、题库、测试点、界面与构建脚本）采用 **MIT License** 开源，著作权归 **Zircon81** 所有（Copyright (c) 2027 Zircon81）。完整许可条款见仓库根目录 [LICENSE](LICENSE)。
- 在遵守 MIT License 版权与许可声明保留要求的前提下，允许自由使用、复制、修改、合并、发布、分发、再许可及销售本项目的原创内容；软件按「现状」提供，不附带明示或暗示担保。
- 仓库内置或引用的第三方开源组件、开源数据与第三方服务不因本项目的 MIT 许可而改变其原有许可，仍分别遵循各自许可证与条款（见 11.2 与 11.3）；再分发时须同时保留本项目 `LICENSE` 与相应第三方许可文本。
- 桌面安装包内附《Code Judge 桌面客户端软件许可与使用协议》（`desktop/nsis/LICENSE*.txt`），用于说明安装、隐私与免责事项；仓库源代码的开源授权以根目录 [LICENSE](LICENSE)（MIT）为准。

### 11.2 第三方开源组件

以下列表按主要用途归类，版本以 `package.json`、`desktop/Cargo.lock`、`public/vendor/` 及 `public/js/` 随附文件为准。若组件包含子依赖或随附字体、模型，其许可文本以组件自带的 `LICENSE` / `NOTICE` 文件为准。

| 组件 | 版本 / 位置 | 许可证 | 用途 |
|:--|:--|:--|:--|
| Pyodide | 0.28.3 / `public/vendor/pyodide/` | MPL-2.0 | 浏览器内 Python 运行时；随附 CPython 遵循 PSF License |
| YoWASP Clang / Runtime | 22.0.0-git20542-10 / 11.0.75 | ISC | 浏览器内 C/C++ 编译；所含 LLVM / Clang / LLD 遵循上游 Apache-2.0 WITH LLVM-exception 等许可 |
| CodeMirror 6 与 Lezer | `@codemirror/*` / `@lezer/*` 6.x、1.x | MIT | 可选代码编辑器与语法解析 |
| Monaco Editor | 0.58.0 | MIT | 可选代码编辑器与 Diff 视图 |
| KaTeX | 0.19.8 / `public/vendor/katex/` | MIT | 题面与解析的 LaTeX 公式渲染；随附字体文件遵循其自带许可 |
| markdown-it / markdown-it-texmath | 15.2.2 / 1.0.0 | MIT | Markdown 与公式解析 |
| DOMPurify | 3.5.3 | MPL-2.0 OR Apache-2.0 | HTML 内容净化 |
| htmlparser2 | 12.0.0 | MIT | HTML 解析 |
| ipaddr.js | 2.5.0 | MIT | IP 地址解析 |
| Tesseract.js 及 OCR 资源 | `public/js/ocr/` | Apache-2.0（含随附许可文本） | 浏览器本地 OCR 识别 |
| jsQR | `public/js/qr/dist/jsQR.js` | Apache-2.0 | 二维码扫描 |
| qrcode（Kazuhiko Arase） | `public/js/qr/qrcode.js` | MIT | 二维码生成 |
| Tauri 2 及 Rust 依赖 | `desktop/Cargo.toml` / `Cargo.lock` | MIT / Apache-2.0 / BSD 等 | Windows 桌面端框架与系统集成；各 crate 许可见 `Cargo.lock` 与包元数据 |
| AndroidX WebKit / Core | `mobile/android/app/libs/` | Apache-2.0 | Android 客户端 WebView 与基础组件 |
| esbuild | 0.28.2 | MIT | 仅开发与构建阶段使用（打包前端 vendor 资源） |

其他说明：

- **WebView2 Runtime**：Windows 桌面安装包内置 Microsoft 官方 WebView2 离线安装器，受 Microsoft 软件许可条款约束，不属于开源组件。
- **本地 AI 模型（可选）**：`tools/local-ai/` 下的模型与运行器不随仓库强制分发，各自遵循模型提供方许可证，详见 `tools/local-ai/MODELS.md` 及随附 `Apache-2.0.txt`、`DeepSeek-LICENSE.txt`、`Whisper-LICENSE.txt` 等许可文件；使用或再分发前须核对相应条款。
- **运行时与工具链**：Node.js（MIT）、Python（PSF License）、GCC / MSVC 等由部署环境自行安装，遵循各自许可证。

### 11.3 开源数据与第三方服务

| 来源 | 许可 / 条款 | 使用方式 |
|:--|:--|:--|
| OpenStreetMap | ODbL 1.0（© OpenStreetMap contributors） | 全国离线建筑轮廓库由 OSM 数据构建（`tools/build-building-index.py`）；离线库不随仓库提交，构建与展示保留 OSM 署名，界面状态条标注 `© OpenStreetMap contributors（ODbL）` |
| 高德行政区划 API | 高德开放平台服务条款 | 仅在构建离线区县表时下载省 / 市 / 区县数据（`tools/fetch-regions.mjs`），需使用自有 Key |
| DataV GeoAtlas | 数据平台使用条款 | 仅在构建阶段下载区县边界并简化为离线边界文件，需遵守来源平台条款 |
| 腾讯位置服务 | 腾讯位置服务开发者协议 | 逆地理编码、地点搜索、AOI、天气、静态图与地图瓦片按需调用，需配置自有 Key；离线建筑库未命中时才发起查询 |

- 离线建筑库与区县边界数据属于构建产物，位于 `data/building-index/` 并在 `.gitignore` 中排除，不随源代码仓库分发；如对外再分发由 OSM 数据生成的离线库，须同时遵守 ODbL 1.0 的署名与相同方式共享要求。
- 第三方地图、定位与行政区划数据仅用于本平台教学与校区管理场景；使用者应自行确认其账号权限、配额与数据使用范围符合各平台条款。
- 仓库中如存在未列明来源的第三方素材，以对应文件内的版权声明或许可文本为准；如发现遗漏，请通过仓库 Issue 或 Security 渠道反馈。

### 11.4 合规说明与致谢

- 再分发本项目或其安装包时，请保留根目录 `LICENSE`（MIT）中的版权与许可声明，以及 `public/js/ocr/LICENSE`、`public/js/qr/LICENSE`、`public/js/ocr/worker.min.js.LICENSE.txt` 等随附第三方许可文本和 OpenStreetMap 署名；不得移除、篡改程序中的版权与许可标识。
- 感谢 Pyodide、CPython、LLVM / Clang、YoWASP、CodeMirror、Monaco Editor、KaTeX、markdown-it、Tesseract.js、jsQR、Tauri、Rust 社区、OpenStreetMap 贡献者及所有开源项目作者的工作，本平台的部分能力建立在这些开放成果之上。
- 如需报告许可证或署名问题，请通过仓库 Issue 联系维护者；安全相关问题请遵循 [SECURITY.md](SECURITY.md) 的私密报告流程。
