# WCPD 文档与目录索引

[项目首页](../README.md) · [使用与部署指南](WCPD.md) · [Windows 启动脚本](../Start-Docker.bat)

## 按任务查找

| 任务 | 文档 |
| --- | --- |
| 部署与排障 | [环境准备](WCPD.md#启动前准备) · [Docker 部署](WCPD.md#docker-部署) · [常见故障](WCPD.md#常见故障) |
| 登录与单点登录 | [企业微信](auth/WECOM_AUTH.md) · [OneID](auth/ONEID_AUTH.md) · [WorkBuddy](auth/WORKBUDDY_AUTH.md) · [Cognee](auth/COGNEE_SSO.md) |
| 知识与工具 | [文件知识库](file-kb/README.md) · [Wiki 同步](wiki-compiler-auto-sync.md) · [MCP](../MCP.md) · [浏览器工作区](browser-workspace.md) |
| 协同和权限验收 | [协同清单](qa/MANUAL_COLLAB_V2_CHECKLIST.md) · [权限弹窗](qa/permission-dialog-qa.md) · [访问申请](qa/access-request-qa.md) · [消息中心](qa/message-center-qa.md) |
| 界面验收 | [附件预览](qa/attachment-preview-qa.md) · [手机布局](qa/design-qa.md) · [iPad 头像](qa/ipad-avatar-qa.md) · [iPad 导航](qa/ipad-navigation-qa.md) |

## 按目录查找代码

| 目录 | 内容 |
| --- | --- |
| [web/src](../web/src/) | [工作台](../web/src/pages/ProductShell/)、[脑图编辑器](../web/src/pages/Edit/)和[文件知识库前端](../web/src/features/knowledge-base/) |
| [simple-mind-map](../simple-mind-map/) | [脑图引擎](../simple-mind-map/src/)和[协同、权限与文件服务](../simple-mind-map/bin/) |
| [services](../services/) | 文件知识库、知识库 MCP 和浏览器会话服务 |
| [integrations](../integrations/) | 第三方应用与连接器 |
| [scripts](../scripts/) · [docker](../docker/) | 启动与维护脚本、容器入口、网关配置 |
| [tests](../tests/) · [web/tests](../web/tests/) · [simple-mind-map/test](../simple-mind-map/test/) | 跨模块、前端和引擎测试 |

## 新文档放在哪里

登录接入说明放在 [auth](auth/)，手工验证清单和验收记录放在 [qa](qa/)，实施计划放在 [plans](plans/)，文档配图放在 [assets](assets/)。验收记录反映对应日期的测试结果，当前启动步骤见 [WCPD 指南](WCPD.md)。

## 本地文件

临时排查文件放在 `.tmp/` 或 `tmp/`，测试报告放在 `output/`。这些目录以及 `.mobile-build/`、`dist-build/`、`dist-docker/` 仅保留在本机。旧验收记录中的 `output/` 路径指向当时的本地结果，新克隆的仓库不包含这些数据。

根目录的 `dist/` 仍由 [静态页面](../index.html) 和 [静态镜像配置](../docker/static.Dockerfile) 引用，请单独维护。
