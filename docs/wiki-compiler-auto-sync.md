# 独立脑图编译库

wiki-compiler 直接读取脑图数据库和附件解析结果。编辑提交后防抖 2 秒自动更新。默认启动时核对全部有效房间，此后每 300 秒检查遗漏与失败。`WIKI_COMPILER_SYNC_INTERVAL=0` 时关闭启动全量扫描和定时扫描，编辑、附件来源变更和房间删除通知仍会更新对应房间。它不读取 Docmost 页面，不使用 Wiki 令牌或映射表，也不调用模型。

## 配置与启动

临时暂停：在根目录 `.env` 设置 `WIKI_COMPILER_ENABLED=false`、
`WIKI_COMPILER_SYNC_ENABLED=false`、`WIKI_COMPILER_REPLICAS=0`，重新部署 app 和
knowledge-mcp，并停止 wiki-graph。总开关关闭后台编译和应用 Wiki API，并隐藏
Knowledge MCP 的四个 `wiki_compiler_*` 工具；副本数 0 防止普通 Compose up 再次
拉起图谱。`scripts/docker-up.js` 与 `scripts/wiki-compiler-up.js` 也尊重总开关。
代码、数据库和编译产物保留。图谱、Wiki 节点补全及 CPD 的 Wiki 来源暂停；
附件 MCP 仍可按现有逻辑降级读取原附件文本。旧 Docmost/Knowledge 编译独立运行。
恢复时把上述值改为 `true`、`true`、`1`，再部署 app、knowledge-mcp、wiki-graph。
应用网关对图谱使用按请求解析，图谱停止不会阻断应用启动。

### 独立暂停 Docmost

Docmost 与 wiki-compiler 是两套独立服务。根 `.env` 设置
`DOCMOST_ENABLED=false`、`DOCMOST_REPLICAS=0`、`DOCMOST_SYNC_ENABLED=false`、
`WIKI_MINDMAP_AUTO_SYNC=false`、`KNOWLEDGE_DOCMOST_TOOLS_ENABLED=false` 后，
重新部署 app、knowledge-mcp，并停止 wiki-gateway、docmost、docmost-db、
docmost-redis。常用 docker-up 启动脚本会跳过 Docmost 检查、构建和启动，
普通 Compose up 也保持副本数 0。数据卷、代码与镜像保留，Canonical 编译独立保留。
恢复时把以上值依次改为 true、1、true、true、true，再按原启动流程部署。
旧 yiran 容器目前已停止，不属于 Docmost，也不属于当前 OpenClaw 助理。

### 生产保留附件检索、停用 Docmost

将本次修改后的代码同步到生产（包括 `scripts/docker-up.js`、Compose 配置及运行时修改），
在生产根 `.env` 设置以下值，再运行 `Start-Docker.bat`：

```dotenv
DOCMOST_ENABLED=false
DOCMOST_REPLICAS=0
DOCMOST_SYNC_ENABLED=false
WIKI_MINDMAP_AUTO_SYNC=false
KNOWLEDGE_DOCMOST_TOOLS_ENABLED=false
WIKI_COMPILER_ENABLED=true
WIKI_COMPILER_REPLICAS=1
WIKI_COMPILER_SYNC_ENABLED=true
WIKI_COMPILER_SYNC_INTERVAL=1800
```

启动脚本会停止旧 Docmost 四个容器并跳过其构建、启动，也停止本项目仍在运行的旧
Yiran 容器。主应用及 Knowledge MCP 按新环境重建，Wiki 图谱服务恢复。
30 分钟只影响补漏扫描；正常提交与附件来源变更仍触发防抖增量更新。
生产 `.env` 不由 Git 同步，本机停用配置不会自动传过去。

- `WIKI_COMPILER_SYNC_ENABLED`：默认 `true`，关闭后暂停编译，已发布内容仍按实时权限读取。
- `WIKI_COMPILER_SYNC_INTERVAL`：默认 `300` 秒。`0` 关闭定时扫描和启动全量扫描；空值仍回退到 300。超过 2147483 秒的间隔会被拒绝。
- `WIKI_COMPILER_OUTPUT_DIR`：宿主默认 `data/wiki-compiler/wiki`，容器内 `/app/wiki-compiler`。
- `WIKI_COMPILE_DIR`：Docker 宿主挂载目录，默认 `./data/wiki-compiler/wiki`。
- `WIKI_COMPILER_CONTRACTS_DIR`：宿主默认 `data/contracts`，容器内 `/app/contracts`。
- `WIKI_COMPILER_COMPANY_ROOM_ID`：公司模型房间 ID；不配置时，仅在唯一有效、结构完整的「公司模型」脑图存在时自动绑定。绑定记录持久保存，改名不丢失；删除该房间后不会把合同 JSON 自动转交其他房间。
- `WIKI_COMPILER_INTERNAL_SECRET`：独立服务身份密钥，由启动脚本生成；与 Docmost 密钥无关。
- `KNOWLEDGE_DOCMOST_TOOLS_ENABLED=false`：从 Knowledge MCP 隐藏旧 Wiki/Docmost 工具；四个 `wiki_compiler_*` 工具仍可使用。

现有 `scripts/docker-up.js` 启动流程会生成并注入独立密钥。完全不部署 Docmost 时运行：

```powershell
node scripts/wiki-compiler-up.js
```

该入口只启用基础 Compose 的 postgres、redis、app、wiki-graph、knowledge-mcp，并关闭旧知识编译与 Wiki 同步；不会读取 `.secrets/wiki.env`，不会加载 Wiki 扩展 Compose。基础 `.env` 仍需存在。

直接使用 Docker Compose 时先生成独立密钥，并同时传入项目配置和独立密钥：

```powershell
node scripts/wiki-compiler-env.js
# Fresh checkout only: prepare the runtime-config file mount.
Copy-Item docker/runtime-config.js docker/runtime-config.local.js
docker compose --env-file .env --env-file .secrets/wiki-compiler.env -f docker-compose.yml up -d --build postgres redis wiki-graph knowledge-mcp app
```

不要输出或提交 `.secrets/wiki-compiler.env`。Knowledge MCP 的认证仍使用脑图账号签发的个人令牌，密钥生成保留已有 `KNOWLEDGE_MCP_JWT_SECRET`，不会主动替换现有令牌密钥。

手动核对所有脑图（无需 Wiki）：

```powershell
node scripts/wiki-compile-model.js --wiki-dir data/wiki-compiler/wiki
node scripts/wiki-compile-model.js --wiki-dir data/wiki-compiler/wiki --dry-run
```

预演只列出待检查房间，不初始化数据库或写入输出文件。

### 附件来源索引升级

附件按需读取复用已有正文，并在 Canonical manifest / Wiki bundle 中增加来源范围索引。无数据库字段变更，无 SQL 迁移。旧产物在升级前返回 `index_upgrade_required`；用户读取请求不会触发重编译。

先部署兼容的新编译器和 Wiki 读取接口，再按房间升级并验证，最后启用 MCP 新默认值。命令一次只升级一个房间，`--only-room` 与既有公司模型绑定参数 `--room-id` 含义不同：

```powershell
node scripts/wiki-compile-model.js --wiki-dir data/wiki-compiler/wiki --only-room room-example --dry-run
node scripts/wiki-compile-model.js --wiki-dir data/wiki-compiler/wiki --only-room room-example --upgrade-attachment-index
```

在目标环境现有编译进程所用的数据库、密钥及输出目录下执行。不要在宿主目录与容器目录之间随意替换路径。命令输出 successful / failed / pending；只有新版索引和当前源版本匹配才计为升级成功，锁占用或源仍变化会记录待处理并返回非零退出码。读取流量不等待升级。保留旧 generation，回滚时恢复旧 MCP 行为即可，无需数据库回滚。

上线验收分别记录：本地自动测试、目标房间索引升级结果、真实 MCP 阅读流程与人工确认。不要把本地验证等同于已部署。

## 发布与权限

每房间的 `rooms/<roomId>/current.json` 指向完整、不可变的 `generations/<generation>/bundle.json`。主题 slug 根据房间 ID 与节点 UID 生成，同名主题不覆盖，改名不改变标识。旧版本保留供恢复。`[WikiCompiler]` 日志记录核对房间数、源版本、发布版本和失败原因。

图谱、搜索和正文请求经应用认证；内部数据接口验证 30 秒服务身份凭证并实时查询脑图读取权限。未授权主题返回 404，权限查询故障返回不可用；搜索先过滤权限再排名。MCP 与 CPD 检查使用同一授权链路，个人脑图不会进入全员共享视图。当前图谱提供根概览到一级主题的结构关系，不推断跨图关联。

合同分类、模板字段与已有合同从公司模型节点树读取，JSON 补充内容绑定该房间权限。首次发现旧 `INDEX.md`、`.compile-state.json`、主题及概念目录时，先备份到 `.legacy-backups`。旧产物没有脑图来源权限，不通过新数据接口公开。

共享的 `knowledge/compiler`、`snapshot`、`markdownRenderer`、`manifestStore`、`sourceChanges` 是脑图快照和附件基础模块，需要保留；新链路不导入包含 Docmost 的 `knowledge/index`。测试 Wiki 服务和适配器可独立删除。

## 验证

```powershell
node --test simple-mind-map/bin/wikiCompiler/*.test.js integrations/wiki-graph/*.test.cjs
node --test simple-mind-map/test/cpd*.test.js integrations/knowledge-mcp/tests/*.test.js
```

PostgreSQL 集成测试通过 `WIKI_COMPILER_TEST_ENV_FILE` 读取连接配置，默认宿主端口 15432；测试创建随机独立 schema，并在结束时清理，不修改业务房间。MCP 独立性测试模拟旧 Wiki/Docmost 适配器被删除。
