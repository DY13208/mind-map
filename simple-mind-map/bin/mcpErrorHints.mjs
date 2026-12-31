// Presentation only: tells the agent how to fix a rejected call; never retries or rewrites a write.
const FIX = 'fix_arguments'
const RELOCATE = 'relocate_target'
const RESTART = 'restart_pagination'
const WAIT = 'wait_and_retry'
const VERIFY = 'verify_before_retry'
const STOP = 'report_and_stop'

const HINTS = {
  MISSING_SELECTOR: [FIX, 'scope=self/children/siblings/subtree/path 以及 level_mode=relative 必须传 selector，例如 {"type":"uid","value":"<uid>"}；多个 UID 用 {"type":"uids","values":["<uid>"]} 且 scope=self。只知道名称时用 {"type":"name","value":"节点名"}，不确定名称时加 "match":"fuzzy" 先看候选。只有 scope=level 且 level_mode=absolute 读全图层级时才省略 selector。'],
  MISSING_LEVEL: [FIX, 'scope=level 必须同时传 level（根或相对锚点为第 0 层）。'],
  INVALID_SELECTOR: [FIX, 'selector 形如 {"type":"uid"|"uids"|"name"|"path", "value":"…"}；多个 UID 用 {"type":"uids","values":["<uid>"]}；path 类型改传 segments 数组且不传 value；只有 name 支持 match=fuzzy。'],
  INVALID_QUERY: [FIX, '按错误消息修正参数后再调用，不要用相同参数重试。'],
  NODE_NOT_FOUND: [RELOCATE, '目标节点不存在：uid 可能已删除或来自其他房间，名称必须与节点文字完全一致。先用 query_nodes 的 selector {"type":"name","value":"关键词","match":"fuzzy"} 查候选，或读取上级节点的 children 确认 uid；不要用相同参数重试。'],
  NODE_AMBIGUOUS: [RELOCATE, '匹配到多个节点：从 candidates 或 details.candidates 中按路径确定目标后改用 uid；无法确定时向用户展示候选，不要擅自选择。'],
  QUERY_PAGE_STALLED: [RESTART, '批量读取分页中断：去掉 cursor 从第一页重新读取，并核对 pending_uids 是否清空。'],
  MAP_NOT_FOUND: [RELOCATE, '房间不存在或无权访问：先用 list_maps 确认 room_key。'],
  ROOM_TRASHED: [STOP, '该导图已在回收站，无法读写：告知用户，需要时请其在网页回收站恢复。'],
  STALE_CURSOR: [RESTART, '导图在分页期间发生了变化：去掉 cursor 从第一页重新读取。'],
  QUERY_TIMEOUT: [FIX, '查询超时：缩小 scope（如 subtree 改为 children）或减小 page_size 后分页读取。'],
  NODE_TOO_LARGE: [FIX, '节点元数据超过输出预算：改用 projection=summary 读取标题和 uid，或缩小 scope。不要用相同参数重试。'],
  PRECONDITION_REQUIRED: [FIX, '缺少写入条件：按错误消息补齐 expected 的完整键名后重提一次。超链接修改需要 "__fv.hyperlink"，删除需要 uid 和 subtree_token。不要原样重试。'],
  PRECONDITION_INVALID: [FIX, '写入条件格式不合格：按错误消息改正字段位置和键名后再提交，不要原样重试。'],
  BAD_BATCH_REQUEST: [FIX, '批量参数不合格：按错误消息改正对应字段后再提交这一批。批量通道可用，不要改用单项工具，也不要原样重试。'],
  INVALID_CURSOR: [RESTART, '游标无效或与查询条件不一致：去掉 cursor 从第一页重新读取，续页时保持其他参数完全一致。不要用原 cursor 重试。'],
  ATTACHMENT_NOT_FOUND: [RELOCATE, '附件不存在或已解绑：用 list_attachments(node_uid=…) 获取节点当前的 attachmentId 后再读取。'],
  UPLOAD_FILE_NOT_FOUND: [FIX, 'MCP 进程读不到该路径。文件在 Agent 本机时改走 create_upload_ticket：签发票据、用 curl --data-binary 直传字节，再以 upload_id 调用 upload_attachment；小文件也可改传 content_base64。'],
  UPLOAD_FILE_UNREADABLE: [FIX, 'MCP 进程无权读取该文件：改走 create_upload_ticket 直传，或改传 content_base64。'],
  UPLOAD_FILE_TOO_LARGE: [STOP, '文件超过单次上传上限，告知用户压缩或拆分后再上传。'],
  UPLOAD_SOURCE_REQUIRED: [FIX, 'file_path、content_base64、source_url、upload_id 必须且只需提供一个。'],
  UPLOAD_TICKET_INVALID: [FIX, '票据不存在、已过期或已使用（票据一次性）：重新调用 create_upload_ticket 并直传字节后再挂载。'],
  UPLOAD_TICKET_PENDING: [FIX, '票据尚未收到文件：先用 curl -X POST --data-binary @文件 "<upload_url>" 直传，确认返回成功后再调用 upload_attachment。'],
  UPLOAD_TICKET_MISMATCH: [FIX, '票据绑定的房间或节点与本次参数不一致：使用签发票据时的 room_key 和 node，或重新签发。'],
  ATTACHMENT_UPLOAD_FAILED: [VERIFY, '上传请求未确认成功，文件可能已经保存：先用 list_attachments(node_uid=…) 核查是否已有同名附件，确认没有后再重新上传一次。'],
  MCP_WRITE_BUSY: [WAIT, '写入队列繁忙：按 retryAfterMs 等待后用同一 operation_id 重试。'],
  MCP_WRITE_QUEUE_TIMEOUT: [WAIT, '写入排队超时：稍后用同一 operation_id 重试。'],
  RATE_LIMITED: [WAIT, '请求过于频繁：按 retryAfterMs 等待后再试，不要连续重试。'],
  TIMEOUT: [VERIFY, '请求超时：读操作可缩小范围后重试；写操作结果未知，先读取核实再决定是否重放。']
}

function normalizeCode(err = {}) {
  const code = String(err.code || '')
  if (code) return code
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'TIMEOUT'
  if (Number(err.statusCode) === 429) return 'RATE_LIMITED'
  return ''
}

export function buildErrorHint(err = {}, context = {}) {
  const code = normalizeCode(err)
  const entry = HINTS[code] || (Number(err.statusCode) === 429 ? HINTS.RATE_LIMITED : null)
  if (!entry) return null
  const [nextAction, message] = entry
  const hint = {
    code,
    next_action: nextAction,
    retry_same_arguments: nextAction === WAIT,
    message
  }
  if (context.nextCall) hint.next_call = context.nextCall
  return hint
}

export function errorHintText(hint) {
  return hint ? `\n[${hint.code}] ${hint.message}` : ''
}
