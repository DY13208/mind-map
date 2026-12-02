# WCPD 持久化浏览器交付说明

更新：2026-12-02。客户端交互、扫码和实际业务登录由用户验收；本文不会将这些项目记为已通过。代码默认关闭；本机已根据后续启动反馈启用，并补齐 Start-Docker.bat 启动链路。

## 架构与现有问题

现有入口为 `Edit.vue.openHyperlink`，节点数据使用 `hyperlink` 和 `hyperlinkTitle`，网页预览复用 `NodeAttachmentPreview.vue`。原实现直接 iframe 加载业务站点，部分登录域名转为新窗口或复制链接。第三方 Cookie 限制、独立 WebView 存储与站点禁止 iframe 的策略都会影响这条路径；没有抓取实际站点的认证网络轨迹，不能断言它们是每个登录失败的唯一原因。WCPD 自身 WorkBuddy OAuth 继续使用现有 `auth.js` 和 PostgreSQL `auth_sessions`。

新链路：WorkBuddy WebView → 原有脑图弹窗 → `/browser/view/` → 原有 Nginx/Collab Gateway 鉴权 → 内部 Browser Service → 每用户一个 Chromium/Selkies 容器。第三方网站运行在服务器 Chromium 顶层标签页，iframe 中只加载 Selkies 客户端。地址栏、标签页、前后退和刷新均使用 Chromium 原生界面。

用户身份来自 WCPD 服务端认证 Cookie。Gateway 使用独立密钥对用户、会话摘要、管理员标记、方法、完整路径、时间戳及一次性 nonce 签名。Browser Service 拒绝签名伪造、重放和过期请求；前端 userId 不参与实例选择。现有用户、数据库与权限体系不变，不新增用户表，不需要数据库迁移。

## 开源底座、版本与许可证

- [LinuxServer Chromium](https://github.com/linuxserver/docker-chromium)：GPL-3.0；本次拉取的多架构镜像索引固定为 `sha256:03e51eb010a4c3ff93ae0440c5b5d22ff5ae0a3c2898e292cf4d0bcd1ef9088e`。运行镜像报告 Chromium `156.0.8078.108`，并非仅根据网页推测版本。上游仓库查询到提交 `a86a276f0f483918b5ba8196e430828e31d86e6f`。
- [Selkies](https://github.com/selkies-project/selkies)：MPL-2.0；上述镜像内实际包版本 `2.2.1`。上游查询时最新提交 `2b68e352c918e18de3aa95b77fde2227089a1c6e`。不把仓库最新提交等同于镜像所带版本。
- [LinuxServer 配置文档](https://docs.linuxserver.io/selkies/user-guide/configuration/)提供子路径、画面流、剪贴板、文件和客户端 UI 配置。客户端 UI 设置不等于访问控制，仍需网关鉴权和容器网络隔离。
- [SealSkin](https://sealskin.app/)：MPL-2.0；作为多用户容器编排参考，不部署其独立用户体系，也不假设其 API 已存在于 Chromium 镜像中。
- [Squid](https://www.squid-cache.org/)为成熟出口代理；部署镜像固定 `ubuntu/squid@sha256:6a097f68bae708cedbabd6188d68c7e2e7a38cedd05a176e1cc0ba29e3bbe029`，保留其发行许可证。Node 的 `ws` 使用 MIT；新服务使用已锁定版本的 8.x，主服务更新至 7.5.14 补丁分支。

底座继承的包各有许可证，分发镜像时需保留对应许可证与源码获取方式。自定义启动脚本、策略和控制适配器在本仓库保留源码。没有自行实现浏览器内核或画面传输协议。

## 文件修改清单

- `docker-compose.browser.yml`：可选部署、管理私网、出口代理、服务资源限制和浏览器镜像构建。
- `docker/browser/`：固定底座、自定义安全启动器、内部导航/正常退出适配器、下载目录策略、命名空间 seccomp 配置、Squid 出口策略。
- `services/browser-service/`：Docker Engine 适配、实例编排、资源回收、故障识别、原生 Selkies HTTP/WebSocket 转发、审计、管理员资源 API、自动化测试。
- `simple-mind-map/bin/browserGateway.js`、`browserSignature.js`、`auth.js`、`collabServer.js`、`docker/nginx.conf`：复用主站认证、路由和退出撤销。
- `web/src/pages/Edit/components/BrowserWorkspace.vue`、`NodeAttachmentPreview.vue`：原有弹窗内加载浏览器、启动/失败/重连状态、最小化恢复、全屏和窗口大小调整。
- `NodeHyperlink.vue`、`Edit.vue`、`externalHyperlink.js`：每节点打开方式和宿主识别。
- `Render.js`、`nodeCommandWraps.js`、`Cooperate.js`、`collabEditSession.js`、`collabNodeFeatures.js`、`fieldMerge.js`：模式字段参与原超链接协作版本组、远程同步与保存，不另建写入通道。
- `.env.example`、相关锁文件及链接编辑回归：配置和依赖安全补丁。

## 部署步骤

需要支持 Docker Engine API v1.45 的 Linux Docker / Docker Desktop Linux 容器、Compose、HTTPS WCPD 和足够资源。无 GPU 时使用软件渲染；不要增加 privileged、SYS_ADMIN 或 seccomp=unconfined 来启动。

### 使用现有 Start-Docker.bat

在根目录 `.env` 设置 `BROWSER_ENABLED=true`，并提供实际 HTTPS `AUTH_APP_ORIGIN`（或明确的 `BROWSER_PUBLIC_ORIGIN`），再运行 `Start-Docker.bat`。启动脚本会自动加载浏览器 Compose/profile、构建镜像并启动浏览器服务；真正的 Chromium 用户实例仍按需启动。首次自动生成两个不同密钥，持久保存在 `.secrets/browser.env`，后续启动复用；该文件不入库，Profile 密钥不会注入主站容器。已有密钥文件损坏或配置冲突会直接报错，不会静默轮换导致旧 Profile 不可用。备份时包括此文件。

下列独立 Compose 命令适用于不用该启动脚本的部署，需要自行提供两个密钥环境变量。

1. 备份 `.env` 及现有服务配置。在 `.env` 填入下节变量，生成两个不同的随机长密钥；不要使用示例口令。将 `BROWSER_ENABLED=true`。
2. 配置 `docker/browser/squid.conf` 允许的业务域名，与 `BROWSER_ALLOWED_DOMAINS` 对齐。二维码、SSO、静态资源和认证回调可能使用额外域名；按实际测试逐个确认加入。默认只开放 WorkBuddy 与 QQ 相关 HTTPS 站点。

WorkBuddy 分享页还会从 `workbuddy-space-static.codebuddy.work` 加载文档；该特定内容域名已加入出口规则，没有放开整个 `codebuddy.work`。导航白名单约束节点的目标网址，出口规则还必须包含页面依赖的资源域名，两者用途不同。此次故障已从实际用户容器复现为 Squid `ERR_ACCESS_DENIED`；补充规则并热加载后，截图所示实际 HTML 文档 HEAD 返回 200。未重启用户实例或清除 Profile。
3. 构建浏览器镜像和管理服务（在仓库根目录）：

```sh
docker compose -f docker-compose.yml -f docker-compose.browser.yml --profile browser-build build browser-runtime browser-service
```

4. 启动可选服务，再构建并更新主站使新 Gateway 与前端生效：

```sh
docker compose -f docker-compose.yml -f docker-compose.browser.yml --profile browser up -d browser-egress browser-service
docker compose -f docker-compose.yml -f docker-compose.browser.yml --profile browser up -d --build app
```

现有 TLS 反向代理保持原配置。主站在 `browser-management` 私网上访问服务；没有新增公开 GUI、CDP、管理服务或 Docker Socket 端口。动态浏览器不会出现在 Compose 的 services 列表中，通过容器标签 `wcpd.browser.namespace` 管理。当前仅支持单个 Browser Service 管理同一 namespace，不能横向扩展多个管理副本。

5. WorkBuddy 自建应用 URL 增加 `container=workbuddy`；已有查询参数时用 `&container=workbuddy`。可选配置 `window.__MIND_MAP_RUNTIME__.hostEnvironment='workbuddy'`。显式配置优先，UserAgent 只作降级识别；不会把所有 Electron/iframe 误判成 WorkBuddy。没有假设未核实的 WorkBuddy SDK 方法存在。

## 环境变量

| 变量 | 默认/要求 | 作用 |
| --- | --- | --- |
| `BROWSER_ENABLED` | `false` | 主站浏览器功能开关 |
| `BROWSER_GATEWAY_SECRET` | 至少 32 字符，随机 | Gateway 与服务签名 |
| `BROWSER_PROFILE_SECRET` | 至少 32 字符，必须不同 | 派生容器内部控制/GUI 密钥；须稳定保存 |
| `BROWSER_PUBLIC_ORIGIN` | 实际 WCPD HTTPS origin，含端口 | Selkies 允许的来源 |
| `BROWSER_FRAME_ANCESTORS` | `'self'` | 若宿主另有 iframe 祖先，只加入核实后的宿主 origin；不设通配符 |
| `BROWSER_IMAGE` | `wcpd-browser:1` | 已构建运行镜像 |
| `BROWSER_NAMESPACE` | `wcpd-browser` | 容器/卷/网络命名空间，部署后保持稳定 |
| `BROWSER_ALLOWED_DOMAINS` | `workbuddy.link,workbuddy.cn,qq.com` | 自动导航 HTTPS 域名，逗号分隔；包括子域名 |
| `BROWSER_IDLE_MINUTES` | `30` | 无客户端输入的回收时间，1–1440 分钟 |
| `BROWSER_MAX_INSTANCES` | `4` | 同时运行实例上限 |
| `BROWSER_MEMORY_MB` | `1536` | 每实例内存上限，另含 512 MiB /dev/shm（计入容器限制） |
| `BROWSER_CPUS` | `1` | 每实例 CPU 配额 |

服务内还支持 `BROWSER_START_TIMEOUT_SECONDS`（默认 90），自定义部署可添加至 Compose environment。出口域名策略由 Squid 配置文件管理，不因修改导航白名单自动放宽。初版独立浏览器仅允许 HTTPS 443；普通网页弹窗/外部浏览器仍支持 HTTP/HTTPS。确需内部 HTTP 业务系统时应单独设计受控出口策略。

## 会话管理 API

所有业务接口均沿用现有 WCPD Cookie，不接收 userId 选实例。POST 与流式 WebSocket 要求有效同源 Origin，页面必须走 HTTPS/WSS。失败返回 JSON `code`，不返回 CDP 地址、业务 Cookie 或 Token。

| 方法与路径 | 行为 |
| --- | --- |
| `GET /api/browser/config` | 返回功能开关；关闭时 `{enabled:false}` |
| `POST /api/browser/open` | `{url:"https://..."}`；按需启动/复用；202 返回 `state`、`viewPath` |
| `GET /api/browser/status` | 自己实例的 `starting/ready/recovering/stopped/stopping/failed`、脱敏错误与 viewPath |
| `POST /api/browser/resume` | 重连/恢复自己的实例，保留已有标签，不额外导航 |
| `POST /api/browser/stop` | 正常关闭自己实例，保留 Profile 卷 |
| `GET /api/browser/metrics` | 仅现有 WCPD 超级管理员；各匿名化用户实例状态、内存、CPU 累计时间、网络字节与连接数 |
| `/browser/view/*` | 鉴权后的 Selkies 资源、上传下载及 WebSocket；按当前用户选上游 |

常见错误：`browser_disabled`、`browser_forbidden`、`target_denied`、`capacity_exceeded`、`browser_unavailable`。前端不显示 Docker/传输框架等实现细节。关闭弹窗会关闭本次链接对应的标签并断开画面连接，不停止实例；最小化保留标签和打开标识。

内部导航适配器监听容器私网 3010，仅接受派生密钥，功能限制为 health、HTTPS 白名单新建标签页、正常退出。它使用 Chromium 本机 CDP `/json/new` 与 `Browser.close`；9222 仅监听容器 loopback，不代理到前端。

后续 AI 可在显式授权层复用服务的实例解析与受保护控制适配器；当前没有开放 MCP/AI 操作、DOM 读取或凭据导出接口，服务身份不能用作人的浏览器会话。

## 前端操作

节点“超链接”编辑弹窗新增自动选择、普通网页弹窗、独立浏览器、外部系统浏览器四种方式，保存为 `hyperlinkOpenMode`。缺失字段等于 auto，旧图无需重配。该字段与 hyperlink/hyperlinkTitle 共用原协作冲突版本组。

普通浏览器 auto 使用新标签页；WorkBuddy auto 使用独立浏览器。popup 继续原网页 iframe 预览，第三方网站仍可能拒绝嵌入。WorkBuddy 仅在部署方注入明确的 `window.__WCPD_HOST_BRIDGE__.openExternal(url)` 适配器时显示外部浏览器选项；没有猜测宿主私有 API，也不修改 WorkBuddy。

浏览器弹窗使用 30px 紧凑窗口操作栏，仅保留最大化、最小化、关闭图标，移除附件图标、标题和大小信息，并提供最小化恢复和窗口尺寸调整；标签页、地址栏及常规导航使用 Chromium 原生控件。中文、鼠标键盘、剪贴板与文件操作复用上游能力，实际宿主权限兼容性需要用户验收。上传/下载目录统一为每用户卷中的 `/config/transfers`。

## 持久化、隔离与安全边界

每用户 ID 的 SHA-256 摘要生成独立容器、Docker 内部网络和 Profile 卷；主配置目录为 `/config/wcpd-profile`，权限 0700。一个用户跨脑图复用同一实例，不同用户不会挂载彼此 Profile、下载目录或宿主文件。退出 WCPD 立即断开本 Gateway 对应会话连接；每 5 秒重新校验服务器会话，以处理超时和其他 Gateway 上的退出。关闭弹窗、页面刷新及回收均不删除数据卷。

正常停止先通过 CDP 请求 Browser.close，让原生浏览器落盘，再执行 Docker 正常停止（60 秒宽限）。浏览器异常、管理员强制 kill 或宿主突然断电仍可能损失尚未落盘数据。SessionStorage、会话 Cookie 及网站自身到期策略不保证跨进程恢复。没有提取、注入或复制业务凭据。

Chromium 只使用普通用户运行，不使用 `--no-sandbox`。上游默认脚本包含该参数，本镜像同时替换 X11/Wayland 默认入口及 wrapped-chromium。`seccomp.json` 基于 [Moby 默认策略](https://github.com/moby/profiles/blob/main/seccomp/default.json)，为嵌套沙箱开放 clone/unshare/setns 命名空间相关调用，保留其他默认限制；不是 seccomp=unconfined，也不授予 SYS_ADMIN。需要在目标 Linux 内核/安全模块上验证命名空间可用性，失败应调整针对性宿主策略，不降级浏览器安全。

浏览器仅连接自己的 internal 网络，外网必须经过成熟 Squid CONNECT 代理；代理拒绝 RFC1918、回环、链路本地、CGNAT、云元数据及 IPv6 私有网段，只放行业务域名 HTTPS。认证回调域名也必须显式加入。不要给浏览器添加 default/host 网络、host-gateway 或 Docker socket。内部业务网段不默认开放，需要明确批准且缩小目标范围。

Selkies 命令执行与分享/应用入口被锁定或隐藏，禁用终端、sudo、桌面管理入口与游戏手柄/摄像头。隐藏 UI 本身不是安全边界；真正边界仍是进程沙箱、独立网络、私有卷和鉴权代理。用户在自己浏览器内访问 file:// 等本机内容仍是自己的容器边界。

只有 Browser Service 可访问 Docker Socket，主站和 Chromium 都不能。该编排服务具备宿主级管理能力：必须保持私网无 published ports、保护代码和部署密钥，限制运维访问。不能把只读挂载 socket 当作只读 Docker API。本实现不对外提供通用 Docker API，身份由独立 Gateway 密钥验证。需要更强宿主隔离时可将该服务部署到专用浏览器节点。

Profile 不做应用层凭据加密封装；应将 Docker 数据目录放在加密磁盘/卷上，使用加密备份、最小化宿主权限和明确保留策略。备份须同时保留数据卷、namespace 与 Profile secret。轮换 Profile secret 或升级运行镜像时，先正常停止并仅重建运行容器，复用原卷；不要删除卷。

## 自动化检查及资源记录

本次代码检查覆盖签名/重放/过期、身份隔离、实例复用、并发限制、空闲正常停止、重启编排恢复、崩溃识别、Gateway 会话拒绝、打开方式与协作版本组。使用可控 Docker 替身测试生命周期，不将其当成真实业务登录测试。

新增自动化测试共 13 组通过（包括启动脚本密钥持久化与启动状态检查测试），包含真实本机 WebSocket 双向文本/二进制回声、服务端身份签名及退出即时断开。另以合成测试身份确认 Docker 实例启动、导航适配器与受保护画面 HTTP 返回正常，另一测试身份不能取得该画面；完成后已停止测试容器。新 Browser Service 依赖审计结果为 0 个漏洞。

可复跑：

```sh
node --test services/browser-service/test/*.cjs
node web/scripts/testNodeHyperlink.cjs
node web/scripts/testCollabConflictEditors.cjs
node web/scripts/testAttachmentViewerInteraction.cjs
node simple-mind-map/test/auth.test.js
```

前端生产构建已通过，保留原有 bundle 大小与旧 Browserslist 警告；不是零警告构建。浏览器与管理服务 Docker 镜像构建通过；Nginx 模板替换变量后的配置检查通过。运行镜像已确认 Chromium 与本机 CDP 可在沙箱配置下启动。实际 WorkBuddy 登录、输入法、文件、剪贴板、重启持久登录和客户端流稳定性未由代理操作验证。

没有实际业务负载/多人并发压测报告。默认资源为每实例 2 CPU、1536 MiB，管理服务 256 MiB、代理 256 MiB；资源 API 提供实际统计，管理员应以真实业务页面测量后调整并发。单实例无画面客户端的基础检查抽样为 Chromium 345.8 MiB / 2.82% CPU、管理服务 20.79 MiB；该数据不是业务容量结论。代理原 128 MiB 限制接近用尽，已增加到 256 MiB 并限制缓存内存为 16 MB。

原有 `collabNodeFeatures.test.js` 在早期写入处因缺少当前 expected 前置条件报错，`hyperlinkClick.test.js` 的独立 VM 缺少 p1PerfPlanModule；这些旧测试夹具未适配当前仓库，不能声称全量回归通过。新增针对本次字段组与路由的检查以及现有链接/冲突编辑检查通过。

## 用户验收清单

首选目标为用户提供的 `workbuddy.link/p/qwNrZcTLUD19OTRhTtZ8mQ?source=2`，企业微信文档可作补充用例。由用户亲自扫码/MFA，避免把凭据交给调试脚本。

1. 部署后在 WorkBuddy 的 WCPD 页面点击该节点，确认原生 Chromium 标签页显示目标业务页；不能以公开首页可访问代替此项。
2. 执行实际登录；验证鼠标、滚动、中文输入/组合、复制粘贴、文件上传下载、多个标签页。
3. 依次关闭重开弹窗、切换脑图、切换左侧菜单、刷新 WCPD、重启 WorkBuddy，确认恢复同一个用户会话。
4. 调用 stop 后再点链接，重启 Docker/服务器后再点链接，分别检查持久 Cookie/LocalStorage/IndexedDB；记录网站会话 Cookie 不恢复的真实限制。
5. 用两个真实 WCPD 账号分别登录两个业务账号，检查标签、历史、下载及登录隔离；尝试篡改 userId/请求头，确认无效。
6. 退出 WCPD，确认画面连接关闭、旧 HTTP/WS 请求拒绝；断网恢复后检查流式客户端自行恢复及 WCPD 状态提示。
7. 观察 120 分钟无输入回收（测试可临时配置为 1 分钟），检查 Profile 未删除、重开可用。
8. 逐步增加并发，用管理员 metrics 与 Docker stats 记录 CPU/内存/流量；服务故障时主站脑图编辑仍应可用。

## 回滚与已知限制

将 `BROWSER_ENABLED=false` 并重新创建 app，即撤销新浏览器入口；停止 Browser Service 会正常关闭其管理的实例，保留 Profile。若需恢复改造前完全相同的超链接行为，回滚前端与 Gateway 代码版本。不要执行 `down -v`、卷清理或删除浏览器 Profile。新字段旧客户端可忽略，不需要逆向数据库迁移。

初始代码交付默认关闭；后续按用户使用 Start-Docker.bat 的反馈，已补齐一键启动并在本机启用。其他部署仍需明确设置开关。实际业务客户端验收、并发压测、目标宿主的防火墙/命名空间与磁盘加密配置由部署验收完成。WebSocket 状态检查能检测后台或网络失败，单纯视频解码失败仍由原生 Selkies 客户端处理。回收统计忽略已知纯文本心跳和统计消息，二进制客户端流量保守计作活动；上游协议升级后需复核。单机 Docker 网络数量/地址池与长期磁盘保留需按企业实际规模规划。

## 启动与恢复优化

修复了上游守护进程只等待 autostart shell、无法识别 exec 后 Chromium 进程的问题。容器运行但 Chromium 已退出时，新的守护进程会检测实际浏览器主进程并恢复原 Profile；正常 CDP 关闭会设置停止标记，避免资源回收过程中反复重启。隔离容器测试覆盖首次拉起、异常退出恢复和停止标记。启动状态改为立即检查、每 500ms 更新，已就绪实例直接显示；就绪后每 2 秒检查原生窗口状态，以便在全部标签关闭后及时显示恢复提示。首次创建容器及空闲回收后的冷启动仍有原生初始化成本，没有宣称所有冷启动都能瞬间完成。

## 首帧、品牌和标签生命周期

画面客户端接收解码器的首帧信号后才显示 iframe，加载和断线期间显示浅色提示，25 秒无画面提供重新连接按钮。重连不会再次导航或添加标签。首帧挂钩按固定底座源码校验，升级底座时若挂钩变化会阻止镜像构建。侧栏名称及图标替换为仓库现有 WCPD 品牌，隐藏论文引用入口；上游许可证及源码声明保留。

每次链接打开携带独立 openId，服务端只在已认证用户的实例中解析对应标签。关闭弹窗（包括关闭按钮、Escape、遮罩）关闭该标签；最小化和恢复复用同一 openId。取消标记处理启动中立即关闭的竞争条件，重复请求不新增标签。原生控制器在用户独立 Profile 中保存 openId/目标 ID 映射，避免服务重启遗失关联，不保存 Cookie 或业务 Token 到该映射。关闭最后一个业务标签之前先创建 about:blank；原生用户手动关闭全部标签时，后台检查也会恢复空白页。正常实例回收设置停止标记，不触发空白页恢复。

新增 API：POST /api/browser/tabs/close，JSON {openId}；不接受用户 ID 或 CDP 目标 ID。POST /api/browser/open 可携带 openId；GET /api/browser/status 增加 windowReady。另有 3 项 Python 控制器测试覆盖空白页保护、仅关闭目标标签、幂等和取消行为。
