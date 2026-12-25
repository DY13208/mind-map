# 思维导图 MCP 配置教程

人和 WorkBuddy 改的是同一间协同房间。推荐用 Docker：内部仍有协同 / MCP / AI / 数据库，**对外只开 `8080`**。

```
WorkBuddy -- http://主机IP:8080/mcp -->  网关
同事浏览器 -- http://主机IP:8080     -->  网关 --> 网页 / 协同 / AI
```

IP 由启动脚本探测，不要手写，也不要用 `127.0.0.1`（WorkBuddy 不在这台电脑上时，那会连到它自己）。

---

## 1. 工具一览

| 工具 | 作用 |
| --- | --- |
| `list_maps` | 按标题筛选并分页列出当前用户可见的房间 |
| `create_map` | 新建导图 |
| `get_map` | `format=outline` 大纲（默认最多 800 节点）；`format=full` 树（超大图会截断，可用 `max_nodes`） |
| `list_versions` | 列出历史版本及新增、修改、删除、移动计数，支持分页和筛选 |
| `get_version` | 读取单个历史版本的元数据和变更计数，不返回脑图内容 |
| `create_version` | 为当前导图创建手动版本，需要编辑权限 |
| `restore_version` | 用户明确确认后回滚版本，需要管理权限和当前修订号 |
| `search_nodes` | 按文字搜节点，少量候选可设 `limit`，默认最多 200 条 |
| `query_nodes` | 按 UID、名称或完整路径定向读取节点、子树、链路或层级；超大结果用游标分页 |
| `list_attachments` | 列出导图（或指定节点）的附件及解析状态，只返回元数据 |
| `read_attachment` | 读取附件正文（服务端已提取的文本，含 PDF/Word/Excel/PPT 与图片 OCR），按字符分页 |
| `upload_attachment` | 把文件挂到指定节点；网页可点击附件图标查看/下载 |
| `delete_attachment` | 从指定节点解绑附件；保留文件对象、其他节点引用和历史版本 |
| `list_todos` | 列出待办，可选同时读取已完成 |
| `prepare_todo` | 读取待办并匹配任意SOP的C/P |
| `check_hr_sop` | 对照「季翔：人事流程」检查本次文字和文件，返回 `true` 或 `false` |
| `complete_todo` | 全部C通过后把任务移动到已完成 |
| `propose_sop_improvement` | 生成SOP完善建议，不写入 |
| `apply_sop_improvement` | 用户确认后应用原建议 |
| `add_node` | 在父节点下加子节点 |
| `update_node` | 改文字 / 备注 |
| `delete_node` | 删节点（含子树，不能删根） |
| `replace_tree` | 整树覆盖，适合一次生成 |
| `rename_map` | 改房间标题 |
| `delete_map` | 删除房间 |
| `get_share_link` | 只取网页邀请链接 |

1. AI 调用 `create_map` 或 `list_maps`，确定房间号
2. 需要邀请同事时调用 `get_share_link`，再把返回的 `share_url` 发给对方
3. 同事打开链接，自动进入同一房间
4. AI 继续 `add_node` / `update_node`，网页上立刻能看到

### 人事 SOP 材料检查

调用 MCP 工具 `check_hr_sop`，或向 `POST /api/workflow-hr-sop-check` 发送 JSON。HTTP 接口直接返回 JSON 布尔值。

HTTP 调用可额外传入 `"resultMode": "triState"`。启用时，HTTP 200 响应的 `true` 表示通过，`false` 表示证据明确命中当前 SOP 的拒绝条款，`null` 表示不能确认结论，应转人工。非 200 响应也应转人工。省略此参数时沿用原布尔语义。人事审批桥接通过响应头 `X-SOP-Result-Mode: triState` 确认服务已采用三态语义。

```json
{
  "text": "申请类型和本次材料说明",
  "files": [{"name": "材料.pdf", "base64": "<文件字节的标准 Base64>"}]
}
```

文字和文件可以同时提供，也可以只提供其中一项。文件最多 5 个，解码后合计不超过 5 MiB。调用账号需要有 `room-yk3tz4aj` 的查看权限。服务每次读取指定 SOP 节点的最新子树，并使用已配置的审批预审模型核对材料。输入文字、文件提取文本和 SOP 规则会发送至该模型。仅核验通过返回 `true`，不符合、流程不明确、材料不足或无法核验时返回 `false`。检查不会创建或提交审批申请。

`list_maps` 默认每页 20 个房间，最多 100 个；它只返回当前页。首次调用可传 `limit` 和标题筛选 `query`，当 `has_more=true` 时将 `next_cursor` 原样传回，并保持相同的 `query`，直到 `has_more=false`。`total` 和列表都遵循当前用户的房间访问权限；只有读完分页后才能据此判断可见房间数量。

```text
list_maps limit=100 query="项目"
list_maps limit=100 query="项目" cursor="<上一页的 next_cursor>"
```

### 历史版本

历史版本工具只向 AI 返回版本名称、类型、创建人、创建时间、可用状态，以及
`inserted`、`updated`、`deleted`、`moved` 四项变更计数，不返回历史脑图正文。

查询和回滚按以下顺序进行：

1. `list_versions` 查询版本列表，并保存返回的 `currentRevision`
2. `get_version` 读取目标版本详情和变更摘要
3. AI 向用户展示目标版本信息并取得明确确认
4. `restore_version` 传入目标 `version_id`、`expected_current_revision` 和 `confirm=true`

`restore_version` 需要房间管理权限。出现 `RESTORE_CONFLICT` 表示确认后脑图又有新修改，
AI 必须重新查询、重新展示并再次取得确认，不能自动重试。系统会在回滚前自动创建备份版本。

### 定向读取大图

不要为定位某个节点而把 `get_map` 的节点上限调大。只要问题涉及某节点、直属子节点、子树、链路或层级，AI 必须使用 `query_nodes`，不得先调用或回退到 `get_map`；`get_map` 仅用于用户明确要求整图概览。它只返回指定范围，`get_map` 原有默认 800、最大 5000 节点的行为不变。

```text
读取「项目 / 研发 / 排期」及其全部子节点：
selector={ type: "path", segments: ["项目", "研发", "排期"] }
scope="subtree"

读取全图第 2 层：
scope="level" level=2 level_mode="absolute"

读取「研发」下第 1 层：
selector={ type: "name", value: "研发" }
scope="level" level=1 level_mode="relative"
```

名称默认严格匹配；同名节点会返回候选 UID 与路径，随后用 UID 重试。`match="fuzzy"` 也只返回候选，不会自动读错分支。单页最多 5000 节点、默认 800 节点，并额外受约 20 KiB 的结果预算约束；返回 `has_more=true` 时，将 `next_cursor` 原样传回继续读取。

只需查看少量搜索候选时，可以给 `search_nodes` 设置 `limit`，例如 `10`。定向读取可用 `query_nodes.byte_limit` 控制每页 JSON 字节数，范围为 4096 到 20480，默认 20480。续页使用相同的预算和查询参数。完整读取需要处理所有分页和正文分片，缩小单页预算可能增加调用次数。

只看节点标题、层级和位置时，用 `query_nodes.projection="summary"`。`text_truncated` 和 `path_truncated` 标记被截短的标题和路径。选中目标后按 UID 读取正文，写入前从完整节点读取写入条件。续页沿用相同的 `projection` 参数。

用户问某节点的“上下节点”时，不需要整图读取：先用 `path` 取上游链路；目标返回的 `parent_uid` 可继续用 `children` 读取同级节点；对目标本身用 `children` 读取直属下游，或用 `subtree` 读取全部下游。

### 文件知识库搜索

文件知识库 MCP 的 `list_knowledge_entries` 按名称查找可见的文件和文件夹。可指定 `kind` 只查一类，或指定 `folderId` 浏览直属内容。使用分页结果中的 `kind` 和 `id` 挂载。文件正文用 `read_knowledge_document` 读取，文件夹中的递归文件列表用 `list_knowledge_folder_files`。

文件知识库 MCP 的 `search_knowledge` 可指定 `folderId` 搜索该目录直属文件，`limit` 控制每页条数。只需要命中片段和来源时，传 `compact: true`，响应使用 `results` 和 `nextCursor`，可以省去总数查询。续页把 `nextCursor` 原样传给 `cursor`，查询词、目录、检索方式和 `compact` 保持一致。

### 节点挂载文件知识库

1. 在文件知识库 MCP 查到所需文件或文件夹的 `kind` 和 `id`。
2. 在脑图 MCP 按 UID 调用 `query_nodes(scope=self, include_write_hints=true)`，查看现有的 `data.knowledgeFiles` 和 `write_hints.update.knowledgeFiles`。
3. 用个人账号调用 `set_node_knowledge_files`，传 `room_key`、`node_uid`、保存后的完整 `items` 和原样复制的 `expected`。每项只提供 `kind` 和 `id`，最多 20 项。清空挂载传空数组。

例如 `expected` 形如 `{"uid":"目标节点 UID","__fv.knowledgeFiles":0}`，实际版本取自当前查询结果。服务端同时校验脑图编辑权与每个知识库对象的查看权。挂载只写引用和显示信息，阅读正文时仍需使用当前账号通过文件知识库 MCP 的权限检查。

### 批量写入与核对回执

修改前用 `query_nodes(include_write_hints=true)` 定向读取最新字段条件。多节点修改用一次 `apply_nodes`，提交后逐项校对结果。收到截断回执或 `outcome=unknown` 时保留原请求、`operation_id` 和 `base_revision`，用同一请求核对回执。版本或字段条件冲突时，重新读取目标并确认变更意图。

### 性能诊断

在脑图后端和 MCP 网关设置 `PERFORMANCE_DIAGNOSTICS=1` 后，超级管理员可调用 `get_performance_diagnostics`。全局视图包含鉴权、工具处理、后端往返和响应字节数；工具字节数按 UTF-8 文本统计。采样保存在进程内，重启后重新采集。

### 读取附件内容

节点挂了文件时，后端已经把可解析格式的正文提取好存下来了（PDF、Word、Excel、PPT、纯文本/Markdown/HTML，图片走 OCR）。AI 有两条线索能发现附件：

- `query_nodes` 返回的节点 `data` 里带 `attachmentId` / `attachmentName` / `attachmentStatus`
- `get_map format=outline` 的大纲行尾会带 `(附件 合同.pdf att:<id>)` 标记

节点上的 `attachmentExtractedText` 只是截断预览，要完整内容必须用 `read_attachment`：

```text
先看有哪些附件：
list_attachments room_key="demo"                  // 整张导图
list_attachments room_key="demo" node_uid="<uid>" // 只看某个节点

再读正文：
read_attachment room_key="demo" attachment_id="<id>"
read_attachment room_key="demo" attachment_id="<id>" offset=4000 length=4000
```

`read_attachment` 返回：

```json
{
  "ok": true,
  "room_key": "demo",
  "attachment": {
    "id": "a1b2c3",
    "fileName": "合同.pdf",
    "mimeType": "application/pdf",
    "status": "ready",
    "extractedChars": 9000
  },
  "text": "……本次读取的正文片段……",
  "offset": 0,
  "length": 4000,
  "total_chars": 9000,
  "has_more": true,
  "next_offset": 4000
}
```

默认单次 4000 字符、最多 20000 字符。`has_more=true` 时把 `next_offset` 当成下一次的 `offset` 继续读，直到 `has_more=false`。

整张导图的列表包含仍保留在房间文件库中的附件记录，也可能包含已从节点解绑或被新文件替换的旧记录；按 `node_uid` 查询时以节点当前附件指向为准。解绑不会物理删除文件，也不会移除其他节点或历史版本中的引用。

`status` 不是 `ready` 时不会有正文：`processing` 表示大文件仍在后台解析，稍后重试；`failed` 会给出 `errorMessage`（例如老式 `.doc` 不支持解析，需要人工下载打开）。这两种情况都应如实告知用户，不要编造附件内容。原始文件本身不经 MCP 返回，人类可在网页上预览或下载。

### 挂载附件（产物可点击查看）

WorkBuddy / AI 生成 PDF、Markdown 等产物后，应调用 `upload_attachment`（与网页工具栏「附件」同一套后端），挂到目标节点后会出现**可点击回形针**。

**禁止**只把本机路径、「请拖到节点」、「附件仅客户端可用」写进 `note`/`text`。

```text
本机可读路径（推荐）：
upload_attachment room_key="demo" node="<uid>" file_path="${WORKBUDDY_HOST_DIR}/.../报告.pdf"
# 容器内映射到 /workbuddy/... ；OpenClaw output 映射到 /app/output/...
# WORKBUDDY_HOST_DIR 在 .env 配置（本机 WorkBuddy 目录或服务器路径；默认 ./data/workbuddy）

或传文件内容：
upload_attachment room_key="demo" node="<uid>" file_name="报告.pdf" content_base64="<...>"

或可下载 URL：
upload_attachment room_key="demo" node="<uid>" source_url="https://..."
```

成功后节点会带上 `attachmentId`，网页上出现附件图标，点击即可查看/下载。支持 txt/md/csv/pdf/docx/xlsx/html 与常见图片；单文件建议不超过约 24MB。

对同一节点再次上传时，节点当前附件会指向这次上传的文件：内容相同会按房间内内容哈希复用同一个附件 id；内容不同会生成新附件 id 并替换节点当前元数据。被替换的旧文件仍保留在房间附件库和历史记录里，不会被上传操作物理删除。

解绑节点当前附件时，必须明确提供节点和当前 `attachment_id`：

```text
delete_attachment room_key="demo" node="<uid>" attachment_id="<id>"
```

工具会把解绑作为协作变更写入修订和历史，并返回更新后的节点与 revision。若节点已指向另一附件，会返回 `ATTACHMENT_MISMATCH` 冲突并保留现状；先重新读取节点附件后再决定。SOP 节点只有在用户明确确认后才能传 `confirm_sop_change=true`。解绑只移除该节点的当前附件元数据，文件对象、共享节点和历史版本均保留。

---

## 2. CPDA 待办规则

CPDA 是所有业务共用的执行协议，不是招聘等某一种业务的固定流程：

- `C（Check）`：SOP 中的检查条件和完成验收标准。
- `P（Plan）`：SOP 中的执行计划和步骤。
- `D（Do）`：用户写入待办并向 WorkBuddy/AI 发出任务指令。
- `A（AI Action）`：WorkBuddy/AI 根据 C/P 调用可用工具完成事项。

思维导图只保留两个任务位置：

```text
待办
├── 待办（n）
│   └── 未完成任务
└── 已完成（n）
    └── 已完成任务
```

进度、缺少信息、执行失败和待人工处理事项只在 WorkBuddy/AI 对话中显示，
不写成新的思维导图状态。未满足全部 C 时任务继续留在「待办」；满足后
`complete_todo` 才会移动整棵任务节点到「已完成」。

### SOP结构

MCP不包含招聘、财务、法务等硬编码字段，只识别通用结构。每个可执行的
SOP目标必须同时拥有 C 和 P：

```text
SOP
└── 任意业务目标
    ├── C
    │   ├── 检查项一
    │   └── 检查项二
    └── P
        ├── 执行步骤一
        └── 执行步骤二
```

为了兼容已有导图，C节点也可命名为 `Check`、`检查`或`目标`，P节点也可
命名为 `Plan`或`计划`。验收时以 C 下的叶子节点为必检项。

### 最简使用

用户只需要对 WorkBuddy 说：

> 处理待办：任务名称

WorkBuddy应按以下顺序调用：

1. `prepare_todo` 读取任务并匹配SOP。
2. `match_status=matched` 时按P执行；`needs_confirmation` 时在对话中让用户
   从候选SOP中确认；`not_found` 时在对话中说明且保持待办不变。
3. WorkBuddy在对话中处理补充信息、进度、错误和人工步骤。
4. 执行完毕后逐项检查 C，并把全部检查结果传给 `complete_todo`。
5. MCP校验C和SOP版本，通过后移动任务；未通过则拒绝移动。

`complete_todo`具有重复调用保护。任务已经位于「已完成」时不会重复生成。

### AI完善SOP

AI发现C/P缺失时先调用 `propose_sop_improvement`。这个工具只返回建议，不
修改导图。AI必须在对话中展示建议；用户明确同意后，才能把原建议完整传给
`apply_sop_improvement`并设置`user_confirmed=true`。

建议内容、`proposal_id`或SOP版本发生变化时，MCP会拒绝写入。通用
`add_node`、`update_node`、`delete_node`和`replace_tree`也不能绕过保护：
修改SOP时必须先获得用户确认并传`confirm_sop_change=true`。

---

## 3. WorkBuddy（Docker，推荐）

1. 安装并打开 Docker Desktop。
2. 双击 `启动-Docker.bat`。
3. 把窗口打印的配置，或项目里生成的 `.mcp.json`，贴进 WorkBuddy → Connections → Custom connections → Configure MCP。

地址形如：

```json
{
  "mcpServers": {
    "mind-map": {
      "type": "http",
      "url": "http://<启动脚本打印的主机IP>:8080/mcp"
    }
  }
}
```

确认：从跑 WorkBuddy 的机器访问 `http://<主机IP>:8080/health`，应返回 `{"ok":true,"gateway":true}`。防火墙放行 `8080`。

换网或换 IP 后重新跑一次启动脚本，再把新的 `.mcp.json` 配进 WorkBuddy。

### 可选令牌

在 `.env` 里设 `MCP_TOKEN=...` 后重新 `启动-Docker.bat`。配置里加上：

```json
"headers": {
  "Authorization": "Bearer 与 .env 里相同的 token"
}
```

试一句：

> 列出当前思维导图，然后新建一张叫「周会」的图，把分享链接给我。

---

## 4. 本地 Node 开发（多端口）

只有在本机用 `启动.bat` 跑 Node 进程时，MCP 才是 `http://主机IP:3847/mcp`。日常给 WorkBuddy 用 Docker 即可。

Cursor stdio 仍用 `.cursor/mcp.json`，协同接口走本机 `127.0.0.1:1234`，需要本机协同服务已启动。

---

## 5. 常见问题

**connect ECONNREFUSED**  
容器或 MCP 没起来。先 `启动-Docker.bat`，再在 WorkBuddy 里点重连。不要用 `127.0.0.1`，不要再用 `:3847`（Docker 模式下是 `:8080/mcp`）。

**`mind-map-knowledge-mcp-1` 反复重启，日志刷 `exec /usr/local/bin/docker-entrypoint.sh: no such file or directory`**（2026-09-19）  
入口脚本被检出成 CRLF，shebang 变成 `#!/bin/sh\r`，Linux 找不到这个解释器。已修复：脚本转 LF，并在 Dockerfile 里加 `sed -i 's/\r$//'` 兜底。仅 `docker restart` 不生效，必须 **重新 build**。

**知识库服务启动正常，但工具报 `wiki_unconfigured`**（2026-09-19）  
说明容器里缺 `DOCMOST_DATABASE_URL` 或 `DOCMOST_APP_SECRET`。这两个由 `scripts/docker-up.js` 从 `.secrets/wiki.env` 注入；手工 `docker compose up` 时要先把它们导出到环境变量，否则为空。用 `docker exec ... printenv DOCMOST_APP_SECRET` 确认。

**知识库服务能启动，但 ACL 类工具（`docmost_search`、`canonical_*`）连不上库**（2026-09-19）  
容器内 `PGHOST` 必须是 `postgres`。根 `.env` 的 `PGHOST=127.0.0.1` 是给宿主机工具用的，compose 里已按 `app` 服务的写法写死为 `postgres`；若改回 `${PGHOST:-postgres}` 会被 `.env` 覆盖。用 `curl http://127.0.0.1:18792/ready` 看 `checks.aclDb`。

**WorkBuddy 里看不到工具**  
HTTP 模式只配 `url`，不要配 `command`。用启动脚本打印的地址。

**网页上没同步**  
人必须打开同一 `share_url`（带 `?room=`）。

---

## 6. Wiki（知识库）全库读写

`docmost_search` / `docmost_get` 只能读到「已映射到房间槽位」的页面。要**按账号权限搜索、读取、写入整个 Wiki**，用知识库服务（`integrations/knowledge-mcp`，端口 `18792`）的 Wiki 工具。

### 权限模型

不借权：调用者身份（mind-map 用户 id）映射到对应 Docmost 账号，以**该账号自己的会话**调用 Docmost 官方接口，空间成员与页面限制全部由 Docmost 判定。浏览器里打不开或不能编辑的页面，这里同样读不到 / 写不了。

映射规则：`scim_external_id = mind-map:<用户id>`，或邮箱 `<用户id>@users.mind-map.local`（与 Wiki 单点登录同一套）。账号没有对应 Wiki 用户时返回 `wiki_identity_unmapped`，先在 Wiki 页面完成一次单点登录即可。

### 工具

```text
wiki_spaces                 # 可读空间列表
wiki_search  query=品牌      # 全库全文搜索（支持中文）
wiki_search  query=品牌 spaceId=<空间id>
wiki_tree    spaceId=<空间id>          # 空间页面树
wiki_tree    pageId=<页面id>           # 某页面下的子树
wiki_read    pageId=<页面id>           # 正文，默认 markdown
wiki_read    pageId=<页面id> format=html
wiki_create  spaceId=<空间id> title=标题 content=正文
wiki_create  spaceId=<空间id> parentPageId=<父页id> title=子页 content=正文
wiki_update  pageId=<页面id> content=新正文          # 默认 replace
wiki_update  pageId=<页面id> title=新标题
wiki_update  pageId=<页面id> content=追加 operation=append
```

`wiki_search` 返回的 `text` 是**接口返回的摘要**，不是完整正文；要全文必须再调 `wiki_read`。`wiki_read` 正文超 `KNOWLEDGE_WIKI_MAX_BODY`（默认 120000 字符）会截断并置 `truncated=true`。

`wiki_create` / `wiki_update` 的 `content` 超 `KNOWLEDGE_MCP_MAX_WRITE_CHARS`（默认 200000）会拒绝并返回 `content_too_large`。正文默认 `format=markdown`；`wiki_update` 在带 `content` 时可设 `operation=replace|append|prepend`（默认 `replace`）。写操作会记入审计日志（`docmostPageId` / `beforeHash` / `afterHash`）。

注意：脑图同步维护的 **standard** 槽位页若被 `wiki_update` 改写，下次同步可能被覆盖；长期手写内容优先放 human 页或独立非映射页。

### 接入 WorkBuddy

**推荐**：打开产品壳 [MCP 接入](/mcp-access)，登录后点「复制完整配置」。会同时得到：

- `mind-map` → `http://<当前域名>/mcp`（导图）
- `mind-map-wiki` → `http://<当前域名>/knowledge-mcp/mcp`（Wiki 全库读写，经 Nginx 反代，无需再开 18792）

Wiki 令牌由当前登录账号签发，权限与 Wiki 网页一致；账号需先在侧栏 Wiki 完成一次单点登录以建立 Docmost 身份映射。

手动签发（调试用，默认取 `.env` 的 `AUTH_DEV_BYPASS_USER_ID`）：

```bash
node scripts/wiki-mcp-token.js dev-local
```

配进 `~/.workbuddy/mcp.json`（直连 18792 时）：

```json
{
  "mcpServers": {
    "mind-map-wiki": {
      "type": "http",
      "url": "http://127.0.0.1:18792/mcp",
      "headers": { "Authorization": "Bearer <上面命令输出的 token>" }
    }
  }
}
```

令牌由 `.env` 的 `KNOWLEDGE_MCP_JWT_SECRET` 签发，`iss`/`aud` 必须与服务端 `KNOWLEDGE_MCP_JWT_ISS`/`KNOWLEDGE_MCP_JWT_AUD` 一致。TTL 取 `KNOWLEDGE_MCP_JWT_TTL_SEC`（未设置时默认 90 天）；`TTL=0` 时签发永久 Token（JWT 不写 `exp`，校验端跳过过期检查）。WorkBuddy 用的是静态头部，到期后（或改为永久后）需重新在 MCP 接入页复制配置或跑签发命令换 token。

### 相关变量

| 变量 | 作用 |
| --- | --- |
| `DOCMOST_DATABASE_URL` / `DOCMOST_APP_SECRET` | 由 `scripts/docker-up.js` 从 `.secrets/wiki.env` 注入 |
| `DOCMOST_INTERNAL_URL` | 容器内 Docmost 地址，默认 `http://docmost:3000` |
| `KNOWLEDGE_WIKI_FALLBACK_USER_ID` | 可选。调用者无 Wiki 账号时回落到固定用户；不设则不回落 |
| `KNOWLEDGE_WIKI_MAX_BODY` | `wiki_read` 正文上限，默认 120000 |
| `KNOWLEDGE_MCP_MAX_WRITE_CHARS` | `wiki_create` / `wiki_update` / `docmost_ai_upsert` 写入正文上限，默认 200000 |
| `KNOWLEDGE_WIKI_SEARCH_LIMIT` / `_MAX_LIMIT` | 搜索默认条数 / 上限，默认 20 / 50 |
| `KNOWLEDGE_MCP_BIND` | knowledge-mcp 的端口监听地址。默认 `127.0.0.1`（仅同机）；跨机访问设为 `0.0.0.0`，**必须同时配防火墙来源限制** |
| `KNOWLEDGE_MCP_ENABLED` | 默认 `true`。设为 `false` 后关闭整个 knowledge-mcp / `wcpd-wiki`。`scripts/docker-up.js` 会停止该服务并把副本数收成 0。直接 `docker compose up` 时同时设 `KNOWLEDGE_MCP_REPLICAS=0` |

---

## 7. 跨机访问（服务机与 WorkBuddy 不在同一台）

默认 knowledge-mcp 只绑 `127.0.0.1`，导图 MCP（8989）绑 `0.0.0.0`——**两者策略不同，不要照搬**。照搬的典型症状是
`streamableHttp connect failed ... ECONNREFUSED <局域网IP>:18792`（令牌完全正确也连不上，因为那个地址上没有监听）。

### 同一局域网（推荐做法）

**核心权衡：不要上 TLS 反向代理。** 自签证书会被 MCP 客户端拒绝，除非公司有内网 CA 签发可信证书。同网段用「绑定 + 防火墙白名单 + 缩短令牌有效期」更实际。

服务机 B：

```bash
# 1. 放开绑定
#    .env 里改：KNOWLEDGE_MCP_BIND=0.0.0.0
#    然后重建（改端口必须 recreate，restart 无效）
node scripts/docker-up.js up

# 2. 放行防火墙（管理员 PowerShell）——务必限定来源，不要 Any
New-NetFirewallRule -DisplayName "mind-map knowledge-mcp 18792" `
  -Direction Inbound -Protocol TCP -LocalPort 18792 `
  -Action Allow -RemoteAddress 192.168.1.0/24

# 3. 在 B 上签令牌（需要 B 的 .env 里有同一个 KNOWLEDGE_MCP_JWT_SECRET）
node scripts/wiki-mcp-token.js dev-local
```

客户机 A：

```json
"mind-map-wiki": {
  "type": "http",
  "url": "http://<B的IP>:18792/mcp",
  "headers": { "Authorization": "Bearer <上面的 token>" }
}
```

验证顺序：B 上 `curl http://127.0.0.1:18792/health` → B 上 `curl http://<B的IP>:18792/health`（能通说明绑定+防火墙都对了）→ A 上 `curl http://<B的IP>:18792/health` → 最后在 WorkBuddy 里点信任并真调一次 `wiki_search`。

### 迁移注意

- **`.env` 与 `.secrets/wiki.env` 必须一起带走**，否则签发与校验密钥不一致 → 工具报 `unauthorized`。
- Wiki 数据在 Docker volume（`docmost-db` / `docmost-storage`）里，不迁卷就只有空站。
- 跨机后建议把 `KNOWLEDGE_MCP_JWT_TTL_SEC` 从 90 天降到 7–30 天，到期重签。
- **3040（Wiki 网页）、15432 / 16379（Postgres / Redis）不要跨机开放**，Wiki 只从 3040 网关进。

### 安全边界（务必知悉）

令牌是**静态 bearer、走明文 HTTP**。跨机暴露后，同网段任何拿到该 token 的人都能按对应账号权限读**整个 Wiki 正文**。因此：

- 防火墙 `-RemoteAddress` 必须限定到具体客户机或受控网段；
- 不要把 18792 暴露到公网；异地访问改用 SSH 隧道（`ssh -N -L 18792:127.0.0.1:18792 user@B`）或 Tailscale / WireGuard，此时服务端可保持 `127.0.0.1` 不暴露；
- 服务侧已有 JWT 校验、限流（每用户 60 次/分钟）与审计日志（`/data/audit/knowledge-mcp.jsonl`），出问题可回溯。

## 8. 企业微信微盘（WeDrive）只读 MCP

第 4 个 MCP server：`services/wedrive-mcp`，网关路径 `/wedrive-mcp/mcp`（容器 `:18802`），鉴权复用 `MCP_TOKEN` 签发的 `mmcp_v1` 用户令牌（与导图 MCP 相同）。

**工具（只读）**

| 工具 | 作用 |
| --- | --- |
| `wedrive_space_info` | 空间名称、成员权限 |
| `wedrive_list_files` | 列出空间/目录文件（分页；`file_type` 1 文件夹 2 文件 3 文档 4 表格 5 收集表 6 幻灯片） |
| `wedrive_file_info` | 文件详情（名称、大小、类型、md5） |
| `wedrive_download_file` | 按 `fileid` 下载并抽文本（txt/md/csv/json/html、docx、xlsx/xls、pdf、pptx），返回 `{ file_name, kind, text, total_chars, truncated, next_offset }`；超长用 `offset/length` 分页 |
| `wedrive_download_ticket` | 按企业微信 JS-SDK 文件选择器返回的 `selected_ticket` 下载并抽文本（适用于“全员”等客户端创建的共享空间） |

**配置**

```dotenv
WEDRIVE_ENABLED=true
WEDRIVE_DEFAULT_SPACEID=s.xxxxxxxx      # 可选，省略时调用必须传 spaceid
WECOM_CORP_ID=wwxxxxxxxx                # 复用扫码登录的自建应用
WECOM_SECRET=xxxxxxxx                   # 同上
MCP_TOKEN=...                           # 与导图 MCP 共用
```

**前置条件（企业微信管理后台）**

1. 自建应用加入「协作 → 微盘 → API → 可调用接口的应用」；
2. 服务器出口 IP 加入该应用的「企业可信 IP」；
3. 自建应用只能访问**由本应用 `space_create` 创建的空间**；客户端手动创建的共享空间（如“全员”）调用 `file_list/file_info/file_download` 会返回 `640008 permision deny`（`40203` 表示不再接受 `userid` 参数）。要读这类空间，需走 `wedrive_download_ticket`（用户在企微客户端通过 JS-SDK 选文件拿到 `selectedTicket`）。

**边界**

- 仅支持普通文件（`file_type=2`）下载；在线文档/智能表格/幻灯片（3–6）只返回 `url`，不能下载内容；
- 文本解析失败的文件返回 `kind: "binary"` 与 `note`，只带元信息；
- 下载链接有效期 2 小时，由服务端带 cookie 取回字节，不向客户端暴露 cookie；
- 单文件默认上限 20MiB（`WEDRIVE_MAX_FILE_BYTES`）。
