// Central registry of tool groups and behaviour hints. Every tool must be listed here;
// test/mcpToolPolicy.test.mjs fails when a new tool is registered without an entry.
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const ADD = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
const SET = { ...ADD, idempotentHint: true }
const OVERWRITE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
const REMOVE = { ...OVERWRITE, idempotentHint: true }

export const TOOLSETS = {
  core: {
    list_maps: READ,
    list_automatic_d_nodes: READ,
    create_map: ADD,
    get_map: READ,
    search_nodes: READ,
    query_nodes: READ,
    export_room_tree: READ,
    read_room_export: READ,
    get_share_link: READ,
    add_node: ADD,
    update_node: OVERWRITE,
    move_node: SET,
    delete_node: REMOVE,
    apply_nodes: OVERWRITE,
    replace_tree: OVERWRITE,
    rename_map: SET,
    delete_map: REMOVE,
    add_map_ref: OVERWRITE,
    update_map_ref: OVERWRITE,
    remove_map_ref: REMOVE
  },
  files: {
    search_attachment_knowledge: READ,
    read_attachment_knowledge: READ,
    list_attachments: READ,
    read_attachment: READ,
    get_attachment_download_url: READ,
    create_upload_ticket: ADD,
    upload_attachment: OVERWRITE,
    delete_attachment: REMOVE,
    set_node_knowledge_files: REMOVE
  },
  history: {
    list_versions: READ,
    get_version: READ,
    create_version: ADD,
    restore_version: OVERWRITE
  },
  comments: {
    list_node_comments: READ,
    list_comments: READ,
    add_comment: ADD,
    reply_comment: ADD,
    delete_comment: REMOVE,
    resolve_comment: SET
  },
  sop: {
    build_sop_context: READ,
    list_todos: READ,
    prepare_todo: READ,
    complete_todo: ADD,
    propose_sop_improvement: READ,
    apply_sop_improvement: OVERWRITE
  },
  approval: {
    leave_request: ADD,
    check_hr_sop: READ,
    create_approval_upload_ticket: ADD,
    upload_approval_attachment: ADD,
    approval_request: ADD
  },
  hrms: {
    hrms_api: OVERWRITE
  },
  admin: {
    get_performance_diagnostics: READ
  }
}

export const TOOLSET_NAMES = Object.keys(TOOLSETS)

const GROUP_BY_TOOL = new Map()
const HINTS_BY_TOOL = new Map()
for (const [group, tools] of Object.entries(TOOLSETS)) {
  for (const [tool, hints] of Object.entries(tools)) {
    GROUP_BY_TOOL.set(tool, group)
    HINTS_BY_TOOL.set(tool, hints)
  }
}

export const toolGroup = tool => GROUP_BY_TOOL.get(tool) || null

// Empty or "all" keeps every group, so existing connections are unaffected.
// core is always on: the other groups refer to its tools for locating nodes.
export function parseToolsets(value) {
  const names = String(value || '')
    .split(',')
    .map(name => name.trim().toLowerCase())
    .filter(Boolean)
  if (!names.length || names.includes('all')) return new Set(TOOLSET_NAMES)
  const unknown = names.filter(name => !TOOLSETS[name])
  if (unknown.length) {
    const error = new Error(
      `未知的 toolsets：${unknown.join('、').slice(0, 200)}；可用值：all、${TOOLSET_NAMES.join('、')}`
    )
    error.code = 'UNKNOWN_TOOLSET'
    error.statusCode = 400
    throw error
  }
  return new Set(['core', ...names])
}

function compactSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema
  if (Array.isArray(schema)) return schema.map(compactSchema)
  const out = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === '$schema') continue
    out[key] = value && typeof value === 'object' ? compactSchema(value) : value
  }
  return out
}

export function compactListedTool(tool = {}) {
  const next = {
    name: tool.name,
    description: tool.description,
    inputSchema: compactSchema(tool.inputSchema)
  }
  if (tool.title) next.title = tool.title
  if (tool.annotations) next.annotations = tool.annotations
  if (tool.outputSchema) next.outputSchema = compactSchema(tool.outputSchema)
  return next
}

export function installCompactToolList(server) {
  const handlers = server && server.server && server.server._requestHandlers
  const original = handlers && handlers.get('tools/list')
  if (typeof original !== 'function') return
  handlers.set('tools/list', async (request, extra) => {
    const result = await original(request, extra)
    return {
      ...result,
      tools: Array.isArray(result && result.tools) ? result.tools.map(compactListedTool) : []
    }
  })
}

// Install after usage/diagnostics wrappers so that skipped tools never reach them.
export function installMcpToolPolicy(server, toolsets) {
  const register = server.tool.bind(server)
  server.tool = function (...args) {
    const group = GROUP_BY_TOOL.get(args[0]) || 'core'
    if (!toolsets.has(group)) return undefined
    const hints = HINTS_BY_TOOL.get(args[0])
    // (name, description, schema, callback) → insert hints before the callback.
    if (hints && args.length === 4) args.splice(3, 0, { ...hints })
    return register(...args)
  }
}
