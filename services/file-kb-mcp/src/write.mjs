import { z } from 'zod'
import { createHash } from 'node:crypto'

export const MAX_UPLOAD_BYTES = 512 * 1024
const id = z.string().uuid()
const name = z.string().trim().min(1).max(255).refine(s => !/[\/\\\x00-\x1f]/.test(s), '请提供文件名，不要包含路径')
const contentFields = { content: z.string().max(710000), encoding: z.enum(['utf8', 'base64']).default('utf8') }
export const WRITE_TOOLS = [
  { name: 'batch_import_knowledge_files', description: '批量导入多个知识库文件，返回持久化批次 ID、各文件结果和处理进度。files 每批 1–100 个文件，解码总量最多 512 KiB；可为每项指定 folderId 和稳定 clientKey。默认全部上传成功后封口。大量文件先 create_knowledge_import_batch，再传相同 batchId 分段导入、seal=false，最后封口。失败时保留成功项并返回批次 ID，重试必须传原 batchId。文档解析异步进行，用 get_knowledge_import_batch 查询进度。', fields: { name: z.string().max(200).optional(), batchId: id.optional(), folderId: id.optional(), seal: z.boolean().default(true), files: z.array(z.object({ name, ...contentFields, folderId: id.optional(), clientKey: z.string().min(1).max(300).optional() }).strict()).min(1).max(100) } },
  { name: 'create_knowledge_import_batch', description: '为大规模分段导入创建持久化批次，每批最多 1000 个文件。返回 batchId（响应 id）；后续使用 batch_import_knowledge_files 传该 batchId，上传结束后 seal。需要未限制目录的读写令牌，仍按每个目标目录的实时权限上传。', fields: { name: z.string().max(200).optional(), expectedCount: z.number().int().min(1).max(1000) } },
  { name: 'get_knowledge_import_batch', description: '查询当前账号导入批次的状态、处理进度或文件明细。items=true 时返回明细并使用 nextCursor 分页。只读令牌也可查询自己拥有的批次。', readOnly: true, fields: { batchId: id, items: z.boolean().optional(), cursor: z.string().max(1000).optional(), limit: z.number().int().min(1).max(200).optional() } },
  { name: 'control_knowledge_import_batch', description: '控制当前账号的导入批次：seal 结束接收并封口，pause 暂停处理，resume 继续，retry 重试处理失败项，cancel 取消未开始的处理。cancel 不删除已保存的文件，retry 不会重新上传缺失的原文件。', destructive: true, fields: { batchId: id, action: z.enum(['seal', 'pause', 'resume', 'retry', 'cancel']) } },
  { name: 'upload_knowledge_folder', description: '批量上传文件夹，保留相对路径、隐藏配置文件和空目录。传入根目录名及 files:[{path,content,encoding}]，空目录用 directories 指定。每批最多 100 个文件、解码内容合计 512 KiB；大目录分批调用相同根目录名即可续传，同名同内容文件复用。不能直接读取客户端电脑路径，客户端需提供文件内容。失败时返回已完成与失败列表，不覆盖原文件。', fields: { name, parentId: id.optional(), files: z.array(z.object({ path: z.string().min(1).max(4096), ...contentFields }).strict()).max(100), directories: z.array(z.string().min(1).max(4096)).max(200).optional() } },
  { name: 'upload_knowledge_archive', description: '上传并解压 ZIP、.skill、TAR、TAR.GZ 或 TGZ，保留目录结构。压缩内容以 base64 提供，单次压缩文件最多 512 KiB；解压总量最多 50 MiB、1000 项。原压缩包保留，内容导入独立的新文件夹，不执行代码；重复解压会新建文件夹。更大的压缩包先从网页上传，再调用 expand_knowledge_archive。', fields: { name, content: z.string().max(710000), folderId: id.optional() } },
  { name: 'expand_knowledge_archive', description: '将知识库中已有的 ZIP、.skill、TAR、TAR.GZ 或 TGZ 解压到独立的新文件夹。保留原包和目录结构；最大 50 MiB、1000 项，拒绝不安全路径和链接。重复调用会新建文件夹。', fields: { fileId: id } },
  { name: 'upload_knowledge_file', description: '上传文件知识库原文件。文本、代码、配置和技能文件使用 UTF-8 内容；二进制使用 base64。单次最多 512 KiB，更大的文件请在网页上传。不执行上传的代码，不覆盖已有文件。可传 batchId、稳定 clientKey 归入现有批次。', fields: { name, ...contentFields, folderId: id.optional(), batchId: id.optional(), clientKey: z.string().min(1).max(300).optional() } },
  { name: 'create_knowledge_folder', description: '新建文件知识库文件夹，需要父文件夹编辑权限。同名且可编辑的文件夹会复用。', fields: { name, parentId: id.optional() } },
  { name: 'update_knowledge_file', description: '重命名或移动知识库文件；移动需同时拥有源文件和目标文件夹编辑权限。folderId=null 表示根目录。', fields: { fileId: id, name: name.optional(), folderId: id.nullable().optional() } },
  { name: 'update_knowledge_folder', description: '重命名或移动知识库文件夹；移动需要管理权限，不允许形成循环目录。必须提供文件夹名称。', fields: { folderId: id, name, parentId: id.nullable().optional(), updatedAt: z.string().datetime().optional() } },
  { name: 'delete_knowledge_file', description: '删除知识库文件，需要管理权限。仅在用户明确要求删除指定文件时使用。', destructive: true, fields: { fileId: id } },
  { name: 'delete_knowledge_folder', description: '删除空的知识库文件夹，需要管理权限。非空文件夹会拒绝删除，不会递归删除。', destructive: true, fields: { folderId: id } }
]

export function relativePath(value) {
  const path = String(value).replace(/\\/g, '/')
  const parts = path.split('/')
  if (!path || /[\x00-\x1f\x7f:]/.test(path) || parts.length > 32 || parts.some(p => !p || p === '.' || p === '..' || p.length > 255)) throw Object.assign(new Error('文件夹内必须使用安全的相对路径，不允许绝对路径或上级目录'), { code: 'unsafe_folder_path' })
  return path
}
function decodeContent(args) {
  if (args.encoding === 'base64' && !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(args.content)) throw Object.assign(new Error('文件内容不是有效的 base64'), { code: 'bad_base64' })
  const bytes = Buffer.from(args.content, args.encoding === 'base64' ? 'base64' : 'utf8')
  if (bytes.length > MAX_UPLOAD_BYTES) throw Object.assign(new Error('单次 MCP 上传不能超过 512 KiB，请分批上传或改用网页上传'), { code: 'file_too_large' })
  return bytes
}

async function uploadFolder(options) {
  const { args } = options, files = new Map(), directories = new Set()
  let total = 0
  for (const entry of args.files) {
    const path = relativePath(entry.path)
    if (files.has(path)) throw Object.assign(new Error('同一批次不能包含重复文件路径'), { code: 'duplicate_path' })
    total += decodeContent(entry).length
    if (total > MAX_UPLOAD_BYTES) throw Object.assign(new Error('本批文件总量超过 512 KiB，请分批上传'), { code: 'batch_too_large' })
    files.set(path, entry)
  }
  function addDirectories(path) { const parts = path.split('/'); while (parts.length) { directories.add(parts.join('/')); parts.pop() } }
  for (const path of args.directories || []) addDirectories(relativePath(path))
  for (const path of files.keys()) { const parent = path.split('/'); parent.pop(); if (parent.length) addDirectories(parent.join('/')) }
  if (directories.size > 200) throw Object.assign(new Error('本批目录超过 200 个，请分批上传'), { code: 'too_many_directories' })
  for (const path of directories) if (files.has(path)) throw Object.assign(new Error('文件与目录路径冲突'), { code: 'path_conflict' })
  const invoke = (name, args) => callWriteTool({ ...options, name, args })
  const root = await invoke('create_knowledge_folder', { name: args.name, parentId: args.parentId })
  const ids = new Map([['', root.id]]), completed = [], failed = []
  for (const path of [...directories].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))) {
    const parts = path.split('/'), name = parts.pop(), parent = parts.join('/')
    if (!ids.has(parent)) { failed.push({ path, code: 'parent_failed' }); continue }
    try { ids.set(path, (await invoke('create_knowledge_folder', { name, parentId: ids.get(parent) })).id) }
    catch (error) { failed.push({ path, code: error.code, error: error.message }) }
  }
  for (const [path, entry] of files) {
    const parts = path.split('/'), name = parts.pop(), parent = parts.join('/')
    if (!ids.has(parent)) { failed.push({ path, code: 'parent_failed' }); continue }
    try { const result = await invoke('upload_knowledge_file', { name, folderId: ids.get(parent), content: entry.content, encoding: entry.encoding }); completed.push({ path, fileId: result.id || result.files?.[0]?.id, duplicate: result.duplicate === true }) }
    catch (error) { failed.push({ path, code: error.code, error: error.message }) }
  }
  return { status: failed.length ? 'partial' : 'completed', folderId: root.id, files: completed, directories: [...ids].filter(([p]) => p).map(([path, folderId]) => ({ path, folderId })), failed }
}

async function importBatch(options) {
  const { args } = options
  let bytes = 0
  const keys = new Set()
  const entries = args.files.map(file => {
    const content = decodeContent(file); bytes += content.length
    if (bytes > MAX_UPLOAD_BYTES) throw Object.assign(new Error('本批文件总量超过 512 KiB，请分段导入同一个批次'), { code: 'batch_too_large' })
    const folderId = file.folderId || args.folderId
    const clientKey = file.clientKey || createHash('sha256').update(JSON.stringify([folderId || null, file.name])).update(content).digest('hex')
    if (keys.has(clientKey)) throw Object.assign(new Error('批次中的文件标识重复，请检查文件或 clientKey'), { code: 'duplicate_client_key' })
    keys.add(clientKey); return { ...file, folderId, clientKey }
  })
  const invoke = (name, args) => callWriteTool({ ...options, name, args })
  const batchId = args.batchId || (await invoke('create_knowledge_import_batch', { name: args.name || 'MCP 批量导入', expectedCount: entries.length })).id
  const files = [], failed = []
  try {
    for (const file of entries) {
      try { const result = await invoke('upload_knowledge_file', { ...file, batchId }); files.push({ name: file.name, clientKey: file.clientKey, fileId: result.id || result.files?.[0]?.id, duplicate: result.duplicate === true }) }
      catch (error) { failed.push({ name: file.name, clientKey: file.clientKey, code: error.code, error: error.message }) }
    }
    const batch = args.seal !== false && !failed.length
      ? await invoke('control_knowledge_import_batch', { batchId, action: 'seal' })
      : await invoke('get_knowledge_import_batch', { batchId })
    return { batchId, status: failed.length ? 'partial' : 'uploaded', files, failed, batch }
  } catch (error) { error.batchId = batchId; throw error }
}

function connectionCanUseKnowledge(user) {
  if (!user?.id) return false
  // The signed-in person (website session or LibreChat OpenID) writes as themselves.
  // A knowledge token is the same account: kb:read is the default and includes write.
  // The file-kb API still applies the live folder ACL after this gate.
  if (user.via === 'openid' || user.via === 'session') return true
  if (user.via !== 'token') return false
  const scopes = user.scopes || []
  return scopes.includes('kb:read') || scopes.includes('kb:write')
}

export async function callWriteTool({ user, credentials, name: toolName, args, fetcher = fetch, baseUrl = 'http://file-kb:18800' }) {
  const readOnly = toolName === 'get_knowledge_import_batch'
  if (!connectionCanUseKnowledge(user)) throw Object.assign(new Error(readOnly ? '此连接没有知识库读取权限' : '此连接没有写入权限，请使用包含 kb:write 的知识库令牌'), { code: readOnly ? 'forbidden' : 'write_forbidden' })
  if (!credentials?.authorization) throw Object.assign(new Error('缺少知识库写入令牌'), { code: 'unauthorized' })
  if (toolName === 'upload_knowledge_folder') return uploadFolder({ user, credentials, args, fetcher, baseUrl })
  if (toolName === 'batch_import_knowledge_files') return importBatch({ user, credentials, args, fetcher, baseUrl })
  if (toolName === 'upload_knowledge_archive') {
    if (!/\.(zip|skill|tar|tar\.gz|tgz)$/i.test(args.name)) throw Object.assign(new Error('解压导入支持 ZIP、skill、TAR、TAR.GZ 和 TGZ'), { code: 'unsupported_archive' })
    const uploaded = await callWriteTool({ user, credentials, fetcher, baseUrl, name: 'upload_knowledge_file', args: { ...args, encoding: 'base64' } })
    const fileId = uploaded.id || uploaded.files?.[0]?.id
    if (!fileId) throw Object.assign(new Error('压缩包上传未返回文件标识'), { code: 'upload_failed' })
    try { return { fileId, ...(await callWriteTool({ user, credentials, fetcher, baseUrl, name: 'expand_knowledge_archive', args: { fileId } })) } }
    catch (error) { error.fileId = fileId; throw error }
  }
  let path, method = 'POST', body, headers = { Authorization: credentials.authorization, Origin: new URL(baseUrl).origin }
  if (toolName === 'upload_knowledge_file') {
    const bytes = decodeContent(args)
    body = new FormData(); body.append('files', new Blob([bytes], { type: 'application/octet-stream' }), args.name)
    const params = new URLSearchParams()
    if (args.folderId) params.set('folder_id', args.folderId)
    if (args.batchId) params.set('batch_id', args.batchId)
    if (args.clientKey) params.set('client_key', args.clientKey)
    path = '/files' + (params.size ? '?' + params.toString() : '')
  } else {
    headers['Content-Type'] = 'application/json'
    if (toolName === 'create_knowledge_import_batch') { path = '/batches'; body = { name: args.name, expectedCount: args.expectedCount } }
    else if (toolName === 'get_knowledge_import_batch') { method = 'GET'; path = '/batches/' + args.batchId + (args.items ? '/items?' + new URLSearchParams({ ...(args.cursor ? { cursor: args.cursor } : {}), limit: String(args.limit || 100) }) : '') }
    else if (toolName === 'control_knowledge_import_batch') { path = '/batches/' + args.batchId + '/' + args.action }
    else if (toolName === 'expand_knowledge_archive') { path = '/files/' + args.fileId + '/package/expand' }
    else if (toolName === 'create_knowledge_folder') { path = '/folders'; body = { name: args.name, parentId: args.parentId, reuse: true } }
    else if (toolName === 'update_knowledge_file') { path = '/files/' + args.fileId; method = 'PATCH'; const { fileId, ...fields } = args; body = fields }
    else if (toolName === 'update_knowledge_folder') { path = '/folders/' + args.folderId; method = 'PATCH'; const { folderId, ...fields } = args; body = fields }
    else if (toolName === 'delete_knowledge_file') { path = '/files/' + args.fileId; method = 'DELETE' }
    else if (toolName === 'delete_knowledge_folder') { path = '/folders/' + args.folderId; method = 'DELETE' }
    else throw Object.assign(new Error('未知的知识库写入工具'), { code: 'unknown_tool' })
    body = method === 'GET' ? undefined : JSON.stringify(body || {})
  }
  // The normal API reauthenticates the original credential and applies the same
  // live ACL, folder scope, storage, audit and import pipeline as browser writes.
  const response = await fetcher(baseUrl + '/api/kb' + path, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(60000) })
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.error || result.code || '知识库写入失败'), { code: result.code || 'write_failed' })
  return result
}
