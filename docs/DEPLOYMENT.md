# 部署与判题排障指南

本文补充 `README.md` 未展开的校园内网、隔离机房与 Docker 判题排障场景，适用于单机部署（Node.js 服务 + 可选 Docker 沙箱）。

## 1. 版本与依赖的单一来源

- **Python 目标版本**：只由仓库根 `.python-version` 定义（当前 `3.13`），可用环境变量 `PYEXAM_PYTHON_VERSION` 覆盖。服务端判题探测、Dockerfile、判题镜像标签、CI、容器健康检查与 `tools/local-ai/restore.py` 全部从该来源派生，不要分别修改。
- **Node.js 版本**：以 `.nvmrc` 与 `package.json` 的 `engines` 为准。
- **运行时配置**：服务端参数集中在 `server/config.js`，优先通过环境变量覆盖。未设置或留空使用默认值；非法值会在启动时直接报错并指出变量名与合法范围，请先按报错修正，不要绕过校验。
- **数据目录**：`PYEXAM_DATA_DIR` 指向持久化数据目录（容器内默认为 `/app/state`）。整站备份与迁移请复制整个数据目录，而不仅是 `questions.json`。

## 2. 在线部署与判题镜像预热

判题默认在 Docker 容器内执行（每个测试点一个一次性容器）。首次使用前拉取镜像：

```bash
docker pull docker.m.daocloud.io/library/python:$(cut -d. -f1,2 .python-version)-alpine
docker pull docker.m.daocloud.io/library/gcc:13
```

- 默认镜像仓库前缀为 `docker.m.daocloud.io/library`（可用 `PYEXAM_DOCKER_HUB` 覆盖）。
- 判题镜像标签跟随 `.python-version`；升级 Python 后需要重新拉取或构建对应标签的镜像。
- 服务启动时会预热 Python 探测；若 Docker daemon 稍后启动，服务端会在短暂缓存后自动恢复容器执行，无需重启服务。
- 容器镜像自带 `data/questions.json`、`data/solutions.json` 与 `public/` 静态资源，运行状态写入挂载的 `/app/state`。

## 3. 内网 / 离线部署

### 3.1 导入判题镜像

在可联网的机器上保存镜像：

```bash
docker pull docker.m.daocloud.io/library/python:3.13-alpine
docker pull docker.m.daocloud.io/library/gcc:13
docker save -o code-judge-images.tar \
  docker.m.daocloud.io/library/python:3.13-alpine \
  docker.m.daocloud.io/library/gcc:13
```

把 `code-judge-images.tar` 带到内网目标机后加载：

```bash
docker load -i code-judge-images.tar
docker images | grep -E "python|gcc"
```

### 3.2 使用内网镜像仓库

若内网有私有 Registry 或镜像代理，在启动服务前设置：

```bash
PYEXAM_DOCKER_HUB=registry.example.edu/library
PYEXAM_DOCKER_PY_IMAGE=registry.example.edu/library/python:3.13-alpine
PYEXAM_DOCKER_C_IMAGE=registry.example.edu/library/gcc:13
```

- `PYEXAM_DOCKER_PY_IMAGE` / `PYEXAM_DOCKER_C_IMAGE` 优先于 `PYEXAM_DOCKER_HUB` 的拼接结果。
- 修改环境变量后需重启服务；启动日志与 `/api/health` 的 `isolation` 会反映当前使用的隔离方式。

### 3.3 无 Docker 环境

Docker 不可用时，服务端不会因此停止判题，而是按语言降级：

- Python：回退到进程内沙箱（`server/sandbox.py` 审计钩子）。
- C/C++：Windows 回退到 `JobRunner.exe` 作业对象；Linux 无容器时判题返回 503。
- 也可显式关闭容器执行：`PYEXAM_DISABLE_DOCKER=1`。

> 安全边界：进程内沙箱与作业对象只适合作业、练习等可信场景。面向不可信代码或公网开放时，必须启用 Docker，并配合反向代理、鉴权与限流。

## 4. `/api/health` 与启动日志排查

`GET /api/health` 免登录，返回 `ok`、`python`、`questions`、`node`、`limits` 与 `isolation` 等字段。容器发布工作流也用该接口校验题数与 Python 主次版本。

| 现象 | 可能原因 | 处理 |
|:--|:--|:--|
| 启动即报错并提到环境变量名 | 环境变量值超出 `server/config.js` 允许范围或格式不对 | 按报错提示修正或删除该变量使用默认值 |
| `questions` 与当前题库规模不一致 | 数据目录指向了旧副本，或容器镜像未更新 | 检查 `PYEXAM_DATA_DIR`，重新构建/拉取镜像 |
| `python` 为空或版本不符合预期 | 本机缺少目标版本，或 `PYEXAM_PYTHON` 指向了错误解释器 | 安装 `.python-version` 指定版本，或检查 `PYEXAM_PYTHON` |
| 判题一直走进程内沙箱 | `docker info` 失败、daemon 未启动或镜像未拉取 | 先执行 `docker info`，确认镜像存在；稍等探测缓存刷新 |
| 端口占用 | 已有实例或其他服务占用 `PORT` | 停止旧进程，或通过 `PORT` 指定其他端口 |
| 局域网 HTTPS 证书告警 | 本机 CA 尚未信任或证书生成失败 | 查看启动日志中的证书路径，在客户端信任 `data/certs/ca.crt`；必要时清理 `data/certs` 后重启重新生成 |
| 反向代理后所有用户 IP 相同 | 未启用代理头信任 | 设置 `TRUST_PROXY=1` 后才信任 `X-Forwarded-For`；直连部署不要开启 |
| 腾讯位置服务提示未配置 | 缺少 Key 或 `data/tencent-map.key` 为空 | 设置 `TENCENT_MAP_KEY`，或把 Key 写入 `data/tencent-map.key`（不要提交到仓库） |

### 4.1 离线环境静态资源自查

离线环境不依赖外网 CDN，以下资源应随仓库或镜像一起分发：

- `public/vendor/pyodide/0.28.3/`（浏览器内 Python 判题）；
- `public/vendor/yowasp-clang/`（浏览器内 C/C++ 工具链）；
- 本地字体与 Monaco 编辑器资源（`npm run build:vendor` 生成）。

可用以下请求确认关键静态资源可访问：

```bash
curl -fsS http://127.0.0.1:4567/vendor/pyodide/0.28.3/python_stdlib.zip -o /dev/null
```

### 4.2 提交或更新后自查

```bash
npm run check
node tools/check-docs.js
node tools/check-harness.js
node tools/smoke.js
```

Docker 相关专项回归（`tools/check-docker-sandbox.mjs`、`tools/check-docker-fallback.js` 等）需要在 Docker daemon 实际可用时运行；无 Docker 环境应记录为「未执行」，不要视为通过。
