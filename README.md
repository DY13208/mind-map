# WCPD · 让团队在一张脑图上协作

![WCPD 团队脑图与知识协作工作台](docs/assets/wcpd-banner.svg)

![MIT · Vue · Node.js · PostgreSQL · Docker Compose](docs/assets/wcpd-stack.svg)

**WCPD** 把多人脑图、文件管理、SOP 台账和知识库放在一个工作台里。团队可以从一次项目讨论开始，把资料挂到对应节点，和同事一起修改方案，最后把验证过的步骤整理成下次能复用的流程。

[界面预览](#界面预览) · [Windows 启动](#windows-启动) · [服务架构](#服务架构) · [权限管理](#权限管理) · [开发与部署](#开发与部署)

## 界面预览

以下截图来自 WCPD 实际前端，使用隔离的演示数据。项目名称、成员和同步状态仅作展示。

### 脑图编辑器

打开「新品发布计划」，一张图就能看到从用户调研到项目复盘的四个阶段。评审时可以展开某个分支，添加附件、调整节点样式，或从文件菜单查看历史版本。

![WCPD 编辑器中的新品发布计划，含四个工作分支、顶部工具栏和画布控件](docs/assets/wcpd-editor.png)

### 文件工作台

左侧可以切换最近、收藏、共享和回收站。右侧按文件夹和脑图展示项目资料。需要找同事共享的文件时，先打开「共享」，再通过搜索缩小范围。

![WCPD 文件工作台，左侧是功能导航，右侧是项目文件夹和脑图卡片](docs/assets/wcpd-files.png)

### 从项目讨论到团队手册

![新品发布示例脑图，四个分支分别展示调研、设计、上线和复盘的关键资料](docs/assets/wcpd-overview.svg)

- **调研与设计**　把访谈记录、需求清单和设计稿挂到相关节点，评审时能直接找到原始资料。
- **上线准备**　将验收项拆成子节点，确定分工，把可重复执行的发布步骤整理到 SOP 台账。
- **项目复盘**　把用户反馈和改进计划放在一起，归档到[文件知识库](docs/file-kb/README.md)，方便下次检索。
- **连接工具**　从「AI 工具」打开工作台，或按 [MCP 接入指南](MCP.md) 将外部客户端连接到已授权的内容。

### 工作台功能地图

![WCPD 的四组功能，脑图协作、团队空间、知识管理和智能工具](docs/assets/wcpd-features.png)

## Windows 启动

**已经配置好的电脑**，打开 Docker Desktop，等待引擎就绪后双击根目录的 **[Start-Docker.bat](Start-Docker.bat)**。浏览器访问终端打印的 HTTPS 地址，默认端口为 `8989`。

![Windows 启动流程，成功后打开 HTTPS 地址，失败时检查对应服务日志](docs/assets/wcpd-startup.png)

**第一次部署**，先按[环境准备清单](docs/WCPD.md#启动前准备)配置 Node.js、PostgreSQL、对象存储和登录方式，再[配置 HTTPS 证书](docs/WCPD.md#1-配置-https-入口)。团队已有站点时，成员直接访问管理员提供的地址即可。

也可以在仓库根目录打开 PowerShell，启动后检查容器状态。

```powershell
.\Start-Docker.bat
docker compose ps
```

关闭终端后容器仍会运行。LibreChat 默认不随主站启动。如需自动启动，在根目录 `.env` 中设置 `LIBRECHAT_ENABLED=true`。停站时，若已启动 LibreChat，先单独停止它。

```powershell
# 仅在已启动 LibreChat 时执行下一行
node integrations/librechat/manage.cjs stop
.\Start-Docker.bat down
```

## 服务架构

Docker 部署时，浏览器和 MCP 客户端从 HTTPS 网关进入。应用容器中的 Nginx 将页面、文件请求、协同连接和 MCP 请求分发给对应服务。图中的 `1234` 和 `3847` 是容器内部端口。

![主站请求链路，从 TLS 网关到 Vue 工作台、协同服务、脑图 MCP 和存储](docs/assets/wcpd-architecture.png)

| 扩展能力 | 适合的场景 | 配置说明 |
| --- | --- | --- |
| File KB 与 Docling | 文件归档、文档解析和检索 | [知识库部署](docs/file-kb/README.md) |
| Wiki 与 Docmost | 将脑图内容同步到团队文档 | [Wiki 同步](docs/wiki-compiler-auto-sync.md) |
| LibreChat | 在工作台中使用 AI 工具 | [启动与检查](docs/WCPD.md#2-按需要启用服务) |
| 持久化浏览器 | 从脑图打开需要登录的业务系统 | [浏览器工作区](docs/browser-workspace.md) |

## 权限管理

**给子文件夹单独增删成员或修改角色，会关闭该文件夹的上级继承。** 因此，同一次调整可能让部分同事失去访问权限，其他人仍可打开某些脑图。

![子文件夹授权变化，分别展示仅继承上级、文件夹直接授权和单张脑图授权的结果](docs/assets/wcpd-permissions.png)

调整前先看继承人数和直接成员。遇到访问异常时，分别核对账号、文件夹路径和具体脑图的角色，详见[权限排查步骤](docs/WCPD.md#权限排查)。

## 开发与部署

[仓库目录与文档索引](docs/README.md) · [使用与部署指南](docs/WCPD.md)

本地修改编辑器或协同接口时，先停止占用同一端口的 Docker 主站，再从仓库根目录启动开发服务。

```powershell
node scripts/launcher.js start
```

开发页面默认使用 `http://localhost:8989`。检查协同服务可访问 `http://127.0.0.1:1234/api/health`。

| 任务 | 入口 |
| --- | --- |
| 了解功能与目录 | [工作台入口](docs/WCPD.md#工作台入口) · [前端](web/) · [脑图引擎与后端](simple-mind-map/) · [独立服务](services/) |
| 开发与验证 | [开发启动](docs/WCPD.md#本地开发) · [回归测试](docs/WCPD.md#代码与测试) · [协同验证清单](docs/qa/MANUAL_COLLAB_V2_CHECKLIST.md) |
| 配置登录 | [企业微信](docs/auth/WECOM_AUTH.md) · [OneID](docs/auth/ONEID_AUTH.md) · [WorkBuddy](docs/auth/WORKBUDDY_AUTH.md) |
| 部署与维护 | [完整指南](docs/WCPD.md) · [启动验证](docs/WCPD.md#3-启动并验证) · [常见故障](docs/WCPD.md#常见故障) |

## 致谢与许可

WCPD 的脑图引擎基于 [simple-mind-map](https://github.com/wanglin2/mind-map) 二次开发。仓库采用 [MIT 许可证](LICENSE)，第三方项目和镜像遵循各自的许可证。
