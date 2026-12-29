# WCPD 使用与部署指南

[返回首页](../README.md) · [工作台入口](#工作台入口) · [启动前准备](#启动前准备) · [本地开发](#本地开发) · [Docker 部署](#docker-部署) · [权限排查](#权限排查) · [常见故障](#常见故障) · [代码与测试](#代码与测试)

## Windows 日常启动（推荐）

已配置好的电脑，打开 Docker Desktop，等引擎就绪后双击根目录的 **[Start-Docker.bat](../Start-Docker.bat)**。首次部署请先完成[启动前准备](#启动前准备)和 [Docker 部署配置](#docker-部署)。

```mermaid
flowchart LR
    A[启动 Docker Desktop] --> B[双击 Start-Docker.bat]
    B --> C{启动结果}
    C -->|成功| D[打开终端中的 HTTPS 地址]
    C -->|报错| E[查看失败服务和日志]
    classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d
    classDef warn fill:#fef3c7,stroke:#b45309,color:#78350f
    class D ok
    class E warn
```

需要关闭站点时，按[停止服务](#4-停止服务)中的命令操作。关闭启动窗口不会停止后台容器。

## 工作台入口

![WCPD 工作台功能地图，包含脑图协作、团队空间、知识管理和智能工具](assets/wcpd-features.png)

已有团队站点的用户直接访问管理员提供的地址。登录后可见的菜单取决于账号权限、菜单配置和已启用的服务。

| 要做的事 | 从这里进入 |
| --- | --- |
| 创建、整理和共享脑图 | `/files`，侧栏可切换最近、收藏、共享和回收站 |
| 和同事一起编辑 | 打开同一张脑图，确认共享权限，复制链接给成员。编辑器支持协同保存、历史版本和未保存内容检查 |
| 管理团队与流程 | `/spaces` 查看团队，`/sop` 进入 SOP 台账 |
| 上传和检索资料 | `/kb` 进入文件知识库，需要启用 File KB |
| 使用 AI 或连接外部客户端 | `/ai-tools` 打开 AI 工具，`/mcp-access` 查看 MCP 接入方式 |
| 管理工作台 | 管理员从 `/admin/menus` 配置菜单，从 `/admin/usage` 查看使用统计 |

## 启动前准备

以下命令在仓库根目录的 PowerShell 中执行。建议使用 Node.js 22、npm 和 Git。容器部署还需要支持 `docker compose` 的 Docker Desktop 或 Docker Engine。

| 场景 | 启动命令 | 默认页面 |
| --- | --- | --- |
| Windows 日常启动或部署团队站点 | `.\Start-Docker.bat` | `https://<证书对应的主机名>:8989` |
| 修改前端、编辑器或协同接口 | `node scripts/launcher.js start` | `http://localhost:8989` |

两种模式都读取根目录的 `MIND_MAP_PORT`，默认占用同一个端口。切换前先停止上一种模式。Windows 也可以运行 [启动.bat](../启动.bat) 从菜单选择。

首次配置时保留已有的 `.env`，只在文件不存在时复制模板。

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

打开 [配置模板](../.env.example) 对照检查以下项目。模板中包含特定环境的地址、存储桶和集成示例，开发环境请使用独立的数据库和存储位置。

- **数据库**：填写 `PGHOST`、`PGPORT`、`PGDATABASE`、`PGUSER`、`PGPASSWORD`。模板指定宿主机端口 `5432`，Compose 在未设置 `PGPORT` 时才回退到 `15432`。使用已有数据库时，先确认连接目标并备份，后端启动会执行数据库初始化和迁移。
- **文件存储**：持久化和附件功能使用腾讯云 COS。检查 `TENCENT_COS_SECRET_ID`、`TENCENT_COS_SECRET_KEY`、`TENCENT_COS_BUCKET`、`TENCENT_COS_REGION` 和 `TENCENT_COS_LOCATION`。不同环境使用不同的桶或路径前缀。
- **登录与地址**：团队部署前确定实际访问域名、端口和登录方式，按需配置 [企业微信](auth/WECOM_AUTH.md)、[OneID](auth/ONEID_AUTH.md) 或 [WorkBuddy](auth/WORKBUDDY_AUTH.md)。回调地址应与用户实际访问的站点一致。
- **密钥**：妥善保管 `.env`、`.secrets/` 和 `certs/`，不要提交私钥、访问令牌或含有凭据的客户端配置。

## 本地开发

```powershell
node scripts/launcher.js start
```

[开发启动器](../scripts/launcher.js) 检查 `web/` 和 `simple-mind-map/` 的 npm 依赖，缺失时自动安装。它会检查 PostgreSQL 的可达性，连接失败时尝试通过 Docker 启动数据库，再启动协同、MCP、AI 和 Vue 开发服务。需要手动选择局域网地址时使用 `node scripts/launcher.js ip-start`。

| 服务 | 默认地址 |
| --- | --- |
| Vue 开发页面 | `http://localhost:8989` |
| 文件 API 与协同服务 | `http://127.0.0.1:1234/api/health`，WebSocket 同端口 |
| AI 服务 | `http://127.0.0.1:3456` |
| MCP HTTP | `http://127.0.0.1:3847/mcp` |

另开终端验证后端。页面可以打开时，数据库或协同服务仍可能尚未就绪。

```powershell
Invoke-RestMethod http://127.0.0.1:1234/api/health
```

结束开发进程用 `node scripts/launcher.js stop`。单独启动的数据库和其他容器需分别管理。

## Docker 部署

### 1. 配置 HTTPS 入口

宿主机的 `MIND_MAP_PORT` 映射到 TLS 网关的 443 端口。下图展示主站的主要请求路径，服务端口为容器内部端口。

```mermaid
flowchart TB
    client[浏览器 / MCP 客户端] -->|HTTPS · 默认 8989| tls[TLS 网关]
    tls -->|HTTP · 80| proxy[app 容器 · Nginx]
    proxy -->|静态资源| web[Vue 工作台]
    proxy -->|/api/ 与 /collab/| api[文件与协同服务 · 1234]
    proxy -->|/mcp| mcp[脑图 MCP · 3847]
    api --> db[(PostgreSQL)]
    api --> cos[腾讯云 COS]
    classDef gateway fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef storage fill:#ccfbf1,stroke:#0f766e,color:#134e4a
    class tls,proxy gateway
    class db,cos storage
```

[网关配置](../docker/tls/nginx.conf) 将仓库的 `certs/` 挂载为证书目录，默认站点读取 `ai.stillgroup.net_bundle.crt` 和 `ai.stillgroup.net.key`。部署到其他域名时，请使用与自己域名匹配的证书链和私钥，调整配置中的路径及域名。只修改 `PUBLIC_HOST` 不会更换证书。

默认应用通过容器网络访问 `postgres:5432`。接入已有 PostgreSQL 时，请核对 `APP_PGHOST` 和 `APP_PGPORT`。容器中的 `127.0.0.1` 指向容器自身。

### 2. 按需要启用服务

| 服务 | 配置与依赖 |
| --- | --- |
| Wiki | `DOCMOST_ENABLED` 和 `WIKI_COMPILER_ENABLED` 默认开启。无需这些服务时可分别设为 `false`。详见 [Wiki 同步](wiki-compiler-auto-sync.md) |
| 文件知识库 | 先启动一次主站，按 [File KB 部署说明](file-kb/README.md) 初始化数据库角色和 schema，再配置 `KB_PGPASSWORD`、`FILE_KB_ENABLED=true` 并重新启动 |
| 文档解析 | `DOCLING_URL` 可指向已有服务。主机名为 `docling-serve` 时启动器会拉起本地解析容器，首次加载模型可能较慢 |
| 持久化浏览器 | `BROWSER_ENABLED=true` 时需要实际的 HTTPS 来源地址 `BROWSER_PUBLIC_ORIGIN` 或 `AUTH_APP_ORIGIN`。迁移时保留 `.secrets/browser.env`。详见 [浏览器工作区](browser-workspace.md) |
| AI 工作台 | LibreChat 默认关闭。设置 `LIBRECHAT_ENABLED=true` 后，启动脚本会在主站就绪后启动 LibreChat、单点登录及其依赖。也可在主站运行时用 `node integrations/librechat/manage.cjs up` 单独启动 |
| MCP | 脑图 MCP、知识 MCP 和文件知识库 MCP 有各自的接口和授权范围。先查看站内接入页和 [MCP 说明](../MCP.md) |
| 知识 MCP | `KNOWLEDGE_MCP_ENABLED` 默认开启。设为 `false` 后不启动 `knowledge-mcp`，接入配置不再包含 `wcpd-wiki`。直接 `docker compose up` 时同时设 `KNOWLEDGE_MCP_REPLICAS=0` |

### 3. 启动并验证

```powershell
docker compose version
.\Start-Docker.bat
```

[Start-Docker.bat](../Start-Docker.bat) 默认等同于执行 `node scripts/docker-up.js up`。[Docker 启动器](../scripts/docker-up.js) 负责准备运行配置、组合 Compose 文件、构建镜像并启动独立服务。单独执行 `docker compose up` 会跳过其中部分步骤。

```powershell
docker compose ps
docker compose logs --tail 100 app tls
docker compose exec -T app node -e "fetch('http://127.0.0.1:1234/api/health').then(r=>{console.log(r.status);if(!r.ok)process.exitCode=1})"
```

确认 `app` 和 `tls` 健康后，用证书对应的域名访问主站。创建一张测试脑图，编辑并等待保存完成，刷新确认内容仍在。再用另一个已授权账号打开同一链接，验证双方能看到彼此的修改。

### 4. 停止服务

```powershell
# 仅在已启动 LibreChat 时执行下一行
node integrations/librechat/manage.cjs stop
.\Start-Docker.bat down
```

LibreChat 使用独立的 Compose 项目。停止后可用 `docker ps` 核对仍在运行的服务。日常重启保留数据卷，迁移时同时检查 PostgreSQL、COS、挂载目录和密钥备份。

## 权限排查

**修改子文件夹成员可能影响其他人。** 添加、修改、删除成员或批量写入成员时，系统会关闭该文件夹的上级继承，并重新计算下级文件的授权。

例如，给「项目组」新增一名成员后，原有成员能否继续访问，取决于他们之前通过什么方式获得权限。

```mermaid
flowchart TB
    A[给「项目组」添加成员] --> B[关闭上级继承并重算授权]
    B --> C{原成员的授权来源}
    C -->|仅靠上级文件夹| D[失去这条访问路径]
    C -->|项目组直接授权| E[保留该文件夹权限]
    C -->|某张脑图单独授权| F[仍可访问该图]
    classDef keep fill:#dcfce7,stroke:#15803d,color:#14532d
    classDef warn fill:#fef3c7,stroke:#b45309,color:#78350f
    class D warn
    class E,F keep
```

遇到“某些人看不到文件”时，先核实范围，再决定是否更改授权。

1. 确认用户登录的账号、团队、文件夹路径和具体脑图链接。区分侧栏入口不可见、目录不可见和打开文件被拒绝。
2. 从父目录逐级查看继承状态、直接成员和继承人数。成员列表中的直接授权人数不代表全部有效访问人数。
3. 检查具体脑图的独立授权和角色覆盖。用受影响账号重新打开原链接验证，刷新页面不会重建权限。
4. 调整前记录当前成员和预期访问范围。只补齐确认需要访问的成员，避免把上级目录的全部成员批量加入受限目录。

相关实现见 [文件夹成员接口](../simple-mind-map/bin/fileSystem/http.js)、[继承计算](../simple-mind-map/bin/fileSystem/folderInheritance.js) 和 [脑图权限](../simple-mind-map/bin/roomAcl.js)。

## 常见故障

| 现象 | 优先检查 |
| --- | --- |
| Docker 页面无法打开 | 核对实际端口、HTTPS、域名与证书路径。用 `docker compose logs --tail 100 tls` 查看网关启动错误 |
| 能打开页面，加入脑图失败 | 检查 `/api/health`、数据库连接和协同 WebSocket。反向代理需要转发 `/collab/` 并支持连接升级 |
| 构建卡在 `auth.docker.io/token` | 查看失败的构建目标和 `FROM` 镜像。若为浏览器服务，用 `docker pull node:22-bookworm-slim` 验证 Docker Hub 连通性，检查 Docker 的 DNS 和代理 |
| 更新代码后页面还是旧版 | 确认 `app` 镜像构建成功且容器已更新。仅重启旧容器不会重新打包前端；前置服务构建失败也可能中断主站更新 |
| 主站能访问，AI 工作台未就绪 | 检查 LibreChat 状态和启动日志，修复后用 `node integrations/librechat/manage.cjs up` 单独重试 |

## 代码与测试

| 目录 | 修改内容 |
| --- | --- |
| [web/src/pages/ProductShell](../web/src/pages/ProductShell/) | 工作台、文件列表、共享弹窗与管理页 |
| [web/src/pages/Edit](../web/src/pages/Edit/) | 脑图编辑器、工具栏、协同交互 |
| [simple-mind-map/src](../simple-mind-map/src/) | 脑图渲染、布局和插件 |
| [simple-mind-map/bin](../simple-mind-map/bin/) | 协同服务、文件 API、历史版本、权限、MCP |
| [services](../services/) | 文件知识库、File KB MCP、浏览器会话服务 |
| [integrations](../integrations/) | Docmost、LibreChat、知识 MCP 等集成 |
| [scripts](../scripts/) · [docker](../docker/) | 启动器、运维脚本、容器入口和网关配置 |

安装前后端依赖后，可从根目录运行以下回归测试，覆盖文件导航、编辑器返回、文件系统和成员权限。

```powershell
node --test web/tests/fileNavigation.test.cjs web/tests/editorFileReturn.test.cjs simple-mind-map/test/fileSystem.test.js simple-mind-map/test/roomAcl.test.js
```

更多测试与构建命令见 [前端脚本](../web/package.json) 和 [引擎与服务端脚本](../simple-mind-map/package.json)。多人协同改动可配合 [手工验证清单](qa/MANUAL_COLLAB_V2_CHECKLIST.md) 检查。
