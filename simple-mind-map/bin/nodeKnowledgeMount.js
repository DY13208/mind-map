'use strict'

const { commandError } = require('./conflictErrors')

const MAX_REFERENCES = 20
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VERSION_KEY = '__fv.knowledgeFiles'

function knowledgeMountPayload(uid, body) {
  const { items, expected } = body || {}
  if (!uid || uid.length > 200 || !Array.isArray(items) || items.length > MAX_REFERENCES) {
    throw commandError('请提供目标节点 UID 和最多 20 项文件知识库引用', 'INVALID_KNOWLEDGE_REFERENCES', 400)
  }
  if (!expected || typeof expected !== 'object' || !Object.hasOwn(expected, VERSION_KEY)) {
    throw commandError('请从 query_nodes 的 write_hints.update.knowledgeFiles 提供 expected', 'PRECONDITION_REQUIRED', 428)
  }
  if (expected.uid !== uid) {
    throw commandError('expected.uid 与目标节点不一致', 'REPLACE_CONFLICT', 409)
  }
  if (!Number.isSafeInteger(expected[VERSION_KEY]) || expected[VERSION_KEY] < 0) {
    throw commandError('挂载版本必须为非负整数', 'PRECONDITION_INVALID', 400)
  }
  const references = new Map()
  for (const item of items) {
    if (!item || (item.kind !== 'file' && item.kind !== 'folder') ||
        typeof item.id !== 'string' || !UUID.test(item.id)) {
      throw commandError('每项引用须包含 file 或 folder 类型及对应 UUID', 'INVALID_KNOWLEDGE_REFERENCES', 400)
    }
    const id = item.id.toLowerCase()
    references.set(`${item.kind}:${id}`, { kind: item.kind, id })
  }
  return {
    uid,
    expected: { uid, [VERSION_KEY]: expected[VERSION_KEY] },
    patch: { knowledgeFiles: [...references.values()] },
    confirm_sop_change: body.confirm_sop_change === true
  }
}

async function prepareKnowledgeMount(client, command) {
  const references = command.payload.patch.knowledgeFiles
  const files = references.filter(ref => ref.kind === 'file').map(ref => ref.id)
  const folders = references.filter(ref => ref.kind === 'folder').map(ref => ref.id)
  let rows
  try {
    // Use the same ACL function as file-kb. A mind-map service token and room
    // administrator privileges cannot stand in for an active File KB user.
    const result = await client.query(
      `with actor as (select user_id from public.wecom_users where user_id = $1)
       select 'file' as kind, f.id, f.name, f.mime, f.size, f.status, f.parse_version
         from kb.files f cross join actor
        where f.id = any($2::uuid[]) and f.deleted_at is null
          and kb.effective_role('file', f.id, actor.user_id) is not null
       union all
       select 'folder', d.id, d.name, null, null, null, null
         from kb.folders d cross join actor
        where d.id = any($3::uuid[]) and d.deleted_at is null
          and kb.effective_role('folder', d.id, actor.user_id) is not null
       union all select 'actor', null, null, null, null, null, null from actor`,
      [command.actorId, files, folders])
    rows = result.rows
  } catch (err) {
    if (['42P01', '3F000', '42883', '42501'].includes(err.code)) {
      throw commandError('文件知识库服务尚未就绪', 'FILE_KB_UNAVAILABLE', 503)
    }
    throw err
  }
  if (!rows.some(row => row.kind === 'actor')) {
    throw commandError('请使用仍有效的个人脑图 MCP 账号', 'KB_MOUNT_USER_REQUIRED', 403)
  }
  const visible = new Map(rows.map(row => [`${row.kind}:${row.id}`, row]))
  const knowledgeFiles = references.map(({ kind, id }) => {
    const row = visible.get(`${kind}:${id}`)
    if (!row) throw commandError('文件知识库引用不存在或当前账号无权查看', 'KNOWLEDGE_REFERENCE_NOT_FOUND', 404)
    const common = { kind, id, name: row.name }
    if (kind === 'folder') return {
      ...common, recursive: true, url: `/kb/files?shell=full&folder=${encodeURIComponent(id)}`
    }
    return {
      ...common,
      mime: row.mime || '',
      size: Number(row.size) || 0,
      status: row.status,
      parseVersion: row.parse_version,
      url: `/kb/parse?shell=full&view=source&file=${encodeURIComponent(id)}`
    }
  })
  return { ...command, payload: { ...command.payload, patch: { knowledgeFiles } } }
}

module.exports = { MAX_REFERENCES, knowledgeMountPayload, prepareKnowledgeMount }
