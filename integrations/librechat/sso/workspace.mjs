import express from 'express'
import { randomUUID } from 'node:crypto'
import { SignJWT } from 'jose'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

export const WORKSPACE_SERVER = 'ai-workspace'
export const APPLY_TOOL = 'workspace_apply'
// Native agent routes reject (and log a ban violation for) any User-Agent without a browser name.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WCPD-Workspace-MCP/1.0'
const PLAN_TTL_MS = 30 * 60 * 1000
const DEFAULT_PROVIDER = 'DeepSeek'
const DEFAULT_MODEL = 'deepseek-v4-pro'
const MCP_ALL = 'sys__all__sys'
const MCP_DELIMITER = '_mcp_'
const fail = (message, status = 400, code = 'WORKSPACE_ERROR', details) => Object.assign(new Error(message), { status, code, details })
const clip = (value, n = 400) => typeof value === 'string' && value.length > n ? value.slice(0, n) + `…（共 ${value.length} 字）` : value
const strip = obj => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined))

function nativeMessage(data, status) {
  const base = data.error || data.message || `智能体服务请求失败（${status}）`
  const issues = Array.isArray(data.issues) ? '：' + data.issues.slice(0, 5).map(i => `${(i.path || []).join('.') || '参数'} ${i.message}`).join('；') : ''
  return base + issues
}

export function createNativeClient({ base = 'http://librechat:3080/api', jwtSecret, fetcher = fetch }) {
  if (!jwtSecret) throw new Error('JWT_SECRET is required for the workspace MCP')
  const key = new TextEncoder().encode(jwtSecret)
  return async function native(user, path, method = 'GET', body) {
    const token = await new SignJWT({ id: String(user._id) }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2m').sign(key)
    const r = await fetcher(base + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'User-Agent': UA, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30000), redirect: 'error'
    })
    const text = await r.text()
    if (text.startsWith('event: error')) throw fail('智能体服务拒绝了本次请求', 403, 'NATIVE_REJECTED')
    let data
    try { data = text ? JSON.parse(text) : {} } catch { data = { message: text.slice(0, 300) } }
    if (!r.ok) throw fail(nativeMessage(data, r.status), r.status, r.status === 404 ? 'NOT_FOUND' : r.status === 403 ? 'FORBIDDEN' : r.status === 409 ? 'CONFLICT' : 'NATIVE_' + r.status)
    return data
  }
}

const text = (max, min = 0) => z.string().trim().min(min).max(max)
const strList = (max, each = 200) => z.array(text(each, 1)).max(max)
const cadence = z.union([
  z.object({ frequency: z.enum(['hourly', 'daily', 'weekdays', 'weekly']), hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59), daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional() }).strict(),
  z.object({ frequency: z.literal('cron'), expression: text(256, 1) }).strict()
])
const agentFields = {
  name: text(100, 1), description: text(1000), instructions: text(30000), model: text(100, 1), provider: text(100, 1),
  category: text(60, 1), tools: strList(100, 300), mcp_servers: strList(20, 100), skills: strList(50, 100),
  conversation_starters: strList(8, 300), support_contact: z.object({ name: text(100), email: text(200) }).partial().strict(),
  model_parameters: z.record(z.unknown())
}
const agentCreate = z.object(agentFields).partial().required({ name: true }).strict()
const agentUpdate = z.object(agentFields).partial().strict()
const skillFields = { name: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, '技能名称只能用小写字母、数字和连字符'), displayTitle: text(120), description: text(1024, 1), body: text(200000), category: text(60), alwaysApply: z.boolean() }
const promptFields = { name: text(120, 1), prompt: text(50000, 1), type: z.enum(['text', 'chat']), category: text(60), oneliner: text(300), command: z.string().regex(/^[a-z0-9-]{1,56}$/, '快捷命令只能用小写字母、数字和连字符') }
const scheduleFields = { name: text(256, 1), prompt: text(32000, 1), agent_id: text(100, 1), cadence, timezone: text(64, 1), enabled: z.boolean() }
const mcpFields = { title: text(120, 1), description: text(1000), url: z.string().url(), type: z.enum(['streamable-http', 'sse']), headers: z.record(z.string().max(2000)) }
const projectFields = { name: text(120, 1), description: text(2000), instructions: text(20000) }
const presetFields = { title: text(120, 1), endpoint: text(100, 1), model: text(100, 1), promptPrefix: text(20000), temperature: z.number().min(0).max(2), top_p: z.number().min(0).max(1), maxContextTokens: z.number().int().positive(), max_tokens: z.number().int().positive() }

function diff(current = {}, next = {}) {
  const changes = {}
  for (const [key, to] of Object.entries(next)) {
    const from = current[key]
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[key] = { from: clip(from ?? null), to: clip(to) }
  }
  return changes
}

async function toolCatalog(ctx) {
  const [mcp, builtin] = await Promise.all([ctx.native(ctx.user, '/mcp/tools'), ctx.native(ctx.user, '/agents/tools').catch(() => [])])
  const items = []
  for (const [server, info] of Object.entries(mcp.servers || {})) {
    // Servers authenticated with the user's login token only list tools after a browser session connects them.
    items.push({ key: `${MCP_ALL}${MCP_DELIMITER}${server}`, name: '（该服务全部工具）', server, all: true })
    for (const t of info.tools || []) items.push({ key: t.pluginKey, name: t.serverToolName || t.name, server, description: clip(t.description, 160) })
  }
  for (const t of Array.isArray(builtin) ? builtin : []) {
    if (t.pluginKey && !items.some(i => i.key === t.pluginKey)) items.push({ key: t.pluginKey, name: t.name, server: null, description: clip(t.description, 160) })
  }
  return items
}

async function resolveAgentTools(ctx, input, currentTools = []) {
  if (!input.tools && !input.mcp_servers) return undefined
  const catalog = await toolCatalog(ctx)
  const known = new Set(catalog.map(t => t.key))
  const unknown = (input.tools || []).filter(k => !known.has(k))
  if (unknown.length) throw fail(`以下工具不存在或当前账号不可用：${unknown.join('、')}`, 400, 'UNKNOWN_TOOL', { hint: '先调用 workspace_list(resource="tools") 获取可用的工具 key' })
  const servers = new Set(input.mcp_servers || [])
  const missing = [...servers].filter(s => !catalog.some(t => t.server === s))
  if (missing.length) throw fail(`以下 MCP 服务不存在或当前账号不可用：${missing.join('、')}`, 400, 'UNKNOWN_MCP_SERVER', { hint: '用 workspace_list(resource="tools") 确认服务名' })
  const serverTools = [...servers].flatMap(s => {
    const own = catalog.filter(t => t.server === s)
    const listed = own.filter(t => !t.all)
    return (listed.length ? listed : own).map(t => t.key)
  })
  return [...new Set([...(input.tools || currentTools), ...serverTools])]
}

async function resolveSkills(ctx, ids) {
  if (!ids) return undefined
  const { skills = [] } = await ctx.native(ctx.user, '/skills?limit=100')
  const byKey = new Map(skills.flatMap(s => [[String(s._id || s.id), s], [s.name, s]]))
  const missing = ids.filter(id => !byKey.has(id))
  if (missing.length) throw fail(`以下技能不存在：${missing.join('、')}`, 400, 'UNKNOWN_SKILL', { hint: '先调用 workspace_list(resource="skills") 获取技能 id' })
  return ids.map(id => String(byKey.get(id)._id || byKey.get(id).id))
}

function allowedMcpUrl(url, allowedHosts) {
  const u = new URL(url)
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return false
  return allowedHosts.includes(`${u.hostname}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`)
}

// Every resource maps the workspace contract onto the native LibreChat API.
export const RESOURCES = {
  agent: {
    label: '智能体', admin: true,
    list: async ctx => (await ctx.native(ctx.user, '/agents?limit=100')).data?.map(a => ({ id: a.id, name: a.name, description: clip(a.description, 120), category: a.category })) || [],
    get: (ctx, id) => ctx.native(ctx.user, `/agents/${encodeURIComponent(id)}/expanded`),
    async plan(ctx, action, id, payload) {
      if (action === 'create') {
        const input = agentCreate.parse(payload)
        const tools = await resolveAgentTools(ctx, input)
        const skills = await resolveSkills(ctx, input.skills)
        const { mcp_servers, ...rest } = input
        const body = strip({ ...rest, provider: input.provider || DEFAULT_PROVIDER, model: input.model || DEFAULT_MODEL, tools: tools || [], skills, ...(skills?.length ? { skills_enabled: true } : {}) })
        return { body, preview: { ...body, instructions: clip(body.instructions, 800) } }
      }
      const current = await ctx.native(ctx.user, `/agents/${encodeURIComponent(id)}/expanded`)
      if (action === 'delete') return { target: { id, name: current.name }, preview: { 将删除: current.name, 描述: clip(current.description, 200) } }
      const input = agentUpdate.parse(payload)
      const tools = await resolveAgentTools(ctx, input, current.tools || [])
      const skills = await resolveSkills(ctx, input.skills)
      const { mcp_servers, ...rest } = input
      const body = strip({ ...rest, tools, skills, ...(skills?.length ? { skills_enabled: true } : {}) })
      return { target: { id, name: current.name }, body, preview: diff(current, body) }
    },
    apply: (ctx, p) => p.action === 'create' ? ctx.native(ctx.user, '/agents', 'POST', p.body)
      : p.action === 'update' ? ctx.native(ctx.user, `/agents/${encodeURIComponent(p.id)}`, 'PATCH', p.body)
        : ctx.native(ctx.user, `/agents/${encodeURIComponent(p.id)}`, 'DELETE')
  },
  skill: {
    label: '技能',
    list: async ctx => (await ctx.native(ctx.user, '/skills?limit=100')).skills?.map(s => ({ id: String(s._id || s.id), name: s.name, title: s.displayTitle, description: clip(s.description, 160), version: s.version })) || [],
    get: (ctx, id) => ctx.native(ctx.user, `/skills/${encodeURIComponent(id)}`),
    async plan(ctx, action, id, payload) {
      if (action === 'create') {
        const body = strip(z.object(skillFields).partial().required({ name: true, description: true, body: true }).strict().parse(payload))
        return { body, preview: { ...body, body: clip(body.body, 1200) } }
      }
      const current = await ctx.native(ctx.user, `/skills/${encodeURIComponent(id)}`)
      if (action === 'delete') return { target: { id, name: current.name }, preview: { 将删除: current.displayTitle || current.name, 描述: clip(current.description, 200) } }
      const body = strip(z.object(skillFields).partial().strict().parse(payload))
      return { target: { id, name: current.name }, body: { ...body, expectedVersion: current.version }, preview: diff(current, body) }
    },
    apply: (ctx, p) => p.action === 'create' ? ctx.native(ctx.user, '/skills', 'POST', p.body)
      : p.action === 'update' ? ctx.native(ctx.user, `/skills/${encodeURIComponent(p.id)}`, 'PATCH', p.body)
        : ctx.native(ctx.user, `/skills/${encodeURIComponent(p.id)}`, 'DELETE')
  },
  prompt: {
    label: '提示词',
    list: async ctx => (await ctx.native(ctx.user, '/prompts/groups?pageSize=100')).promptGroups?.map(g => ({ id: String(g._id), name: g.name, oneliner: clip(g.oneliner, 120), category: g.category, command: g.command })) || [],
    get: (ctx, id) => ctx.native(ctx.user, `/prompts/groups/${encodeURIComponent(id)}`),
    async plan(ctx, action, id, payload) {
      if (action === 'create') {
        const input = z.object(promptFields).partial().required({ name: true, prompt: true }).strict().parse(payload)
        const body = { prompt: { prompt: input.prompt, type: input.type || 'text' }, group: strip({ name: input.name, category: input.category, oneliner: input.oneliner, command: input.command }) }
        return { body, preview: { ...body.group, prompt: clip(input.prompt, 1200) } }
      }
      const current = await ctx.native(ctx.user, `/prompts/groups/${encodeURIComponent(id)}`)
      if (action === 'delete') return { target: { id, name: current.name }, preview: { 将删除: current.name } }
      const input = z.object(promptFields).partial().strict().parse(payload)
      const group = strip({ name: input.name, category: input.category, oneliner: input.oneliner, command: input.command })
      const prompt = input.prompt ? { prompt: input.prompt, type: input.type || 'text' } : undefined
      return { target: { id, name: current.name }, body: { group, prompt }, preview: { ...diff(current, group), ...(prompt ? { prompt: { to: clip(prompt.prompt, 1200), 说明: '将保存为新版本并设为生效版本' } } : {}) } }
    },
    async apply(ctx, p) {
      const base = `/prompts/groups/${encodeURIComponent(p.id || '')}`
      if (p.action === 'create') return ctx.native(ctx.user, '/prompts', 'POST', p.body)
      if (p.action === 'delete') return ctx.native(ctx.user, base, 'DELETE')
      let result = {}
      if (Object.keys(p.body.group).length) result.group = await ctx.native(ctx.user, base, 'PATCH', p.body.group)
      if (p.body.prompt) {
        const saved = await ctx.native(ctx.user, base + '/prompts', 'POST', { prompt: p.body.prompt })
        const promptId = saved.prompt?._id || saved._id
        if (promptId) await ctx.native(ctx.user, `/prompts/${encodeURIComponent(promptId)}/tags/production`, 'PATCH', {})
        result.prompt = saved
      }
      return result
    }
  },
  schedule: {
    label: '定时任务',
    list: async ctx => (await ctx.native(ctx.user, '/schedules')).schedules?.map(s => ({ id: s.id, name: s.name, agent_id: s.agent_id, cadence: s.cadence, timezone: s.timezone, enabled: s.enabled, nextRunAt: s.nextRunAt })) || [],
    get: (ctx, id) => ctx.native(ctx.user, `/schedules/${encodeURIComponent(id)}`),
    async plan(ctx, action, id, payload) {
      if (action === 'create') {
        const input = z.object(scheduleFields).partial().required({ name: true, prompt: true, agent_id: true, cadence: true }).strict().parse(payload)
        const agent = await ctx.native(ctx.user, `/agents/${encodeURIComponent(input.agent_id)}`)
        const body = { ...input, timezone: input.timezone || 'Asia/Shanghai', enabled: input.enabled ?? true }
        return { body, preview: { ...body, 智能体: agent.name, prompt: clip(body.prompt, 800), 说明: '智能体若使用 MCP 工具，会同时授予它在后台运行时使用这些工具（30 天）' } }
      }
      const current = await ctx.native(ctx.user, `/schedules/${encodeURIComponent(id)}`)
      if (action === 'delete') return { target: { id, name: current.name }, preview: { 将删除: current.name } }
      const body = strip(z.object(scheduleFields).omit({ agent_id: true }).partial().strict().parse(payload))
      return { target: { id, name: current.name }, body, preview: diff(current, body) }
    },
    async apply(ctx, p) {
      if (p.action === 'delete') return ctx.native(ctx.user, `/schedules/${encodeURIComponent(p.id)}`, 'DELETE')
      if (p.action === 'update') return ctx.native(ctx.user, `/schedules/${encodeURIComponent(p.id)}`, 'PATCH', p.body)
      const offer = await ctx.native(ctx.user, '/schedules/mcp-consent/offer', 'POST', { agent_id: p.body.agent_id }).catch(() => null)
      const authorization = offer?.offer?.digest ? { offerDigest: offer.offer.digest, lifetimeHours: 720, allow: {}, everything: true } : undefined
      return ctx.native(ctx.user, '/schedules', 'POST', strip({ ...p.body, clientRequestId: p._id, authorization }))
    }
  },
  mcp_server: {
    label: 'MCP 服务',
    list: async ctx => Object.entries(await ctx.native(ctx.user, '/mcp/servers')).map(([name, s]) => ({ id: name, title: s.title, type: s.type, source: s.source })),
    get: (ctx, id) => ctx.native(ctx.user, `/mcp/servers/${encodeURIComponent(id)}`),
    async plan(ctx, action, id, payload) {
      const check = url => { if (!allowedMcpUrl(url, ctx.allowedMcpHosts)) throw fail(`只允许连接白名单内的地址：${ctx.allowedMcpHosts.join('、')}`, 403, 'MCP_HOST_NOT_ALLOWED') }
      if (action === 'create') {
        const input = z.object(mcpFields).partial().required({ title: true, url: true }).strict().parse(payload)
        check(input.url)
        const config = strip({ ...input, type: input.type || 'streamable-http' })
        return { body: { config }, preview: { ...config, ...(config.headers ? { headers: Object.keys(config.headers) } : {}) } }
      }
      const current = await ctx.native(ctx.user, `/mcp/servers/${encodeURIComponent(id)}`)
      if (current.source === 'yaml' || current.source === 'config') throw fail('部署配置中的 MCP 服务只能由管理员在 librechat.yaml 修改', 403, 'MCP_SERVER_MANAGED')
      if (action === 'delete') return { target: { id, name: current.title || id }, preview: { 将删除: current.title || id } }
      const input = z.object(mcpFields).partial().strict().parse(payload)
      if (input.url) check(input.url)
      const config = strip({ type: current.type, url: current.url, title: current.title, description: current.description, ...input })
      return { target: { id, name: current.title || id }, body: { config }, preview: diff(current, input) }
    },
    apply: (ctx, p) => p.action === 'create' ? ctx.native(ctx.user, '/mcp/servers', 'POST', p.body)
      : p.action === 'update' ? ctx.native(ctx.user, `/mcp/servers/${encodeURIComponent(p.id)}`, 'PATCH', p.body)
        : ctx.native(ctx.user, `/mcp/servers/${encodeURIComponent(p.id)}`, 'DELETE')
  },
  memory: {
    label: '记忆',
    list: async ctx => (await ctx.native(ctx.user, '/memories')).memories?.map(m => ({ id: m.key, value: clip(m.value, 300) })) || [],
    async plan(ctx, action, id, payload) {
      const input = action === 'delete' ? {} : z.object({ key: z.string().regex(/^[a-z_]{1,64}$/, '记忆键只能用小写字母和下划线'), value: text(5000, 1) }).partial().required(action === 'create' ? { key: true, value: true } : { value: true }).strict().parse(payload)
      if (action === 'create') return { body: input, preview: input }
      const current = (await ctx.native(ctx.user, '/memories')).memories?.find(m => m.key === id)
      if (!current) throw fail('记忆不存在', 404, 'NOT_FOUND')
      if (action === 'delete') return { target: { id, name: id }, preview: { 将删除: id, 内容: clip(current.value, 300) } }
      return { target: { id, name: id }, body: { key: input.key || id, value: input.value }, preview: diff(current, { key: input.key || id, value: input.value }) }
    },
    apply: (ctx, p) => p.action === 'create' ? ctx.native(ctx.user, '/memories', 'POST', p.body)
      : p.action === 'update' ? ctx.native(ctx.user, `/memories/${encodeURIComponent(p.id)}`, 'PATCH', p.body)
        : ctx.native(ctx.user, `/memories/${encodeURIComponent(p.id)}`, 'DELETE')
  },
  bookmark: {
    label: '书签',
    list: async ctx => (await ctx.native(ctx.user, '/tags')).map(t => ({ id: t.tag, description: t.description, count: t.count })),
    async plan(ctx, action, id, payload) {
      const input = action === 'delete' ? {} : z.object({ tag: text(100, 1), description: text(500) }).partial().strict().parse(payload)
      if (action === 'create') {
        if (!input.tag) throw fail('书签名称 tag 必填', 400, 'INVALID_PAYLOAD')
        return { body: input, preview: input }
      }
      const current = (await ctx.native(ctx.user, '/tags')).find(t => t.tag === id)
      if (!current) throw fail('书签不存在', 404, 'NOT_FOUND')
      if (action === 'delete') return { target: { id, name: id }, preview: { 将删除: id, 已标记对话数: current.count } }
      return { target: { id, name: id }, body: input, preview: diff(current, input) }
    },
    apply: (ctx, p) => p.action === 'create' ? ctx.native(ctx.user, '/tags', 'POST', p.body)
      : p.action === 'update' ? ctx.native(ctx.user, `/tags/${encodeURIComponent(p.id)}`, 'PUT', p.body)
        : ctx.native(ctx.user, `/tags/${encodeURIComponent(p.id)}`, 'DELETE')
  },
  project: {
    label: '项目',
    list: async ctx => (await ctx.native(ctx.user, '/projects?limit=100')).projects?.map(p => ({ id: String(p._id || p.id), name: p.name, description: clip(p.description, 160) })) || [],
    get: (ctx, id) => ctx.native(ctx.user, `/projects/${encodeURIComponent(id)}`),
    async plan(ctx, action, id, payload) {
      if (action === 'create') {
        const body = strip(z.object(projectFields).partial().required({ name: true }).strict().parse(payload))
        return { body, preview: { ...body, instructions: clip(body.instructions, 800) } }
      }
      const current = await ctx.native(ctx.user, `/projects/${encodeURIComponent(id)}`)
      if (action === 'delete') return { target: { id, name: current.name }, preview: { 将删除: current.name } }
      const body = strip(z.object(projectFields).partial().strict().parse(payload))
      return { target: { id, name: current.name }, body, preview: diff(current, body) }
    },
    apply: (ctx, p) => p.action === 'create' ? ctx.native(ctx.user, '/projects', 'POST', p.body)
      : p.action === 'update' ? ctx.native(ctx.user, `/projects/${encodeURIComponent(p.id)}`, 'PATCH', p.body)
        : ctx.native(ctx.user, `/projects/${encodeURIComponent(p.id)}`, 'DELETE')
  },
  preset: {
    label: '对话参数预设',
    list: async ctx => (await ctx.native(ctx.user, '/presets')).map(p => ({ id: p.presetId, title: p.title, endpoint: p.endpoint, model: p.model })),
    async plan(ctx, action, id, payload) {
      if (action === 'create') {
        const input = z.object(presetFields).partial().required({ title: true }).strict().parse(payload)
        const body = { ...input, endpoint: input.endpoint || DEFAULT_PROVIDER, model: input.model || DEFAULT_MODEL }
        return { body, preview: body }
      }
      const current = (await ctx.native(ctx.user, '/presets')).find(p => p.presetId === id)
      if (!current) throw fail('预设不存在', 404, 'NOT_FOUND')
      if (action === 'delete') return { target: { id, name: current.title }, preview: { 将删除: current.title } }
      const input = z.object(presetFields).partial().strict().parse(payload)
      return { target: { id, name: current.title }, body: { ...current, ...input, presetId: id }, preview: diff(current, input) }
    },
    apply: (ctx, p) => p.action === 'delete' ? ctx.native(ctx.user, '/presets/delete', 'POST', { presetId: p.id })
      : ctx.native(ctx.user, '/presets', 'POST', p.body)
  }
}
const LISTABLE = [...Object.keys(RESOURCES), 'tools', 'models']

function summarize(resource, action, result, plan) {
  // Resource routes address public keys, not the Mongo document's _id.
  const resourceId = { bookmark: result?.tag, preset: result?.presetId, memory: result?.memory?.key || result?.key, mcp_server: result?.serverName, prompt: result?.group?._id, skill: result?.skill?._id }[resource]
  const id = resourceId || result?.id || result?._id || plan.id
  return { ok: true, resource, action, id: id ? String(id) : undefined, name: result?.name || result?.title || plan.target?.name || plan.body?.name || plan.body?.title }
}

const INSTRUCTIONS = '管理当前用户的 AI 工作台（智能体、技能、提示词、定时任务、MCP 服务、记忆、书签、项目、对话参数预设）。先用 workspace_list / workspace_get 了解现状。任何新增、修改、删除都必须两步：① 调用 workspace_plan 生成预览；② 用通俗中文把预览完整展示给用户（新增列出所有字段，修改列出改动前后，删除明确说出要删的对象），等用户明确同意后才调用 workspace_apply(plan_id)。apply 会弹出确认卡片，用户点击批准才执行。用户没有明确同意时禁止调用 apply；用户要求调整就重新 plan。plan_id 只能用一次、30 分钟过期。智能体的新增、修改、删除仅限超级管理员。apply 失败时不要自动重试，把错误告诉用户并按需要重新 plan。'

export async function installWorkspace(app, { db, resolveUser, native, allowedMcpHosts = [] }) {
  const plans = db.collection('wcpd_workspace_plans')
  await plans.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  const errorResult = e => ({ isError: true, content: [{ type: 'text', text: JSON.stringify(strip({ ok: false, code: e.code || (e instanceof z.ZodError ? 'INVALID_PAYLOAD' : 'WORKSPACE_ERROR'), error: e instanceof z.ZodError ? '参数不符合要求：' + e.issues.slice(0, 6).map(i => `${i.path.join('.') || '参数'} ${i.message}`).join('；') : e.message, ...(e.details || {}) })) }] })
  const okResult = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }] })
  const requireAdmin = (ctx, resource) => { if (RESOURCES[resource].admin && ctx.user.role !== 'ADMIN') throw fail(`${RESOURCES[resource].label}的新增、修改、删除仅限超级管理员`, 403, 'ADMIN_REQUIRED') }

  function register(mcp, ctx) {
    mcp.tool('workspace_list', '列出当前用户可见的工作台对象。resource=tools 返回可挂到智能体的工具 key（含各 MCP 服务的工具），resource=models 返回可用模型。只读。', {
      resource: z.enum(LISTABLE), search: z.string().max(100).optional()
    }, async ({ resource, search }) => {
      try {
        let items
        if (resource === 'tools') items = await toolCatalog(ctx)
        else if (resource === 'models') items = await ctx.native(ctx.user, '/models')
        else items = await RESOURCES[resource].list(ctx)
        if (search && Array.isArray(items)) items = items.filter(i => JSON.stringify(i).toLowerCase().includes(search.toLowerCase()))
        return okResult({ resource, items: Array.isArray(items) ? items.slice(0, 100) : items, ...(Array.isArray(items) && items.length > 100 ? { truncated: true } : {}) })
      } catch (e) { return errorResult(e) }
    })
    mcp.tool('workspace_get', '读取单个对象的完整配置（智能体、技能、提示词、定时任务、MCP 服务、项目）。只读。', {
      resource: z.enum(Object.keys(RESOURCES).filter(r => RESOURCES[r].get)), id: z.string().min(1).max(200)
    }, async ({ resource, id }) => {
      try { return okResult(await RESOURCES[resource].get(ctx, id)) } catch (e) { return errorResult(e) }
    })
    mcp.tool('workspace_plan', '为新增、修改或删除生成预览和一次性 plan_id，不会写入。update/delete 必须传 id。payload 字段：agent{name,description,instructions,model,category,tools,mcp_servers,skills,conversation_starters,support_contact,model_parameters}；skill{name(小写连字符),displayTitle,description,body(SKILL.md 正文),category,alwaysApply}；prompt{name,prompt,type,category,oneliner,command}；schedule{name,prompt,agent_id,cadence{frequency:hourly|daily|weekdays|weekly,hour,minute,daysOfWeek}或{frequency:cron,expression},timezone,enabled}；mcp_server{title,url,description,type,headers}；memory{key,value}；bookmark{tag,description}；project{name,description,instructions}；preset{title,endpoint,model,promptPrefix,temperature,top_p,maxContextTokens,max_tokens}。', {
      resource: z.enum(Object.keys(RESOURCES)), action: z.enum(['create', 'update', 'delete']),
      id: z.string().min(1).max(200).optional(), payload: z.record(z.unknown()).optional()
    }, async ({ resource, action, id, payload }) => {
      try {
        requireAdmin(ctx, resource)
        if (action !== 'create' && !id) throw fail('update / delete 必须提供 id', 400, 'ID_REQUIRED', { hint: `先调用 workspace_list(resource="${resource}") 获取 id` })
        const planned = await RESOURCES[resource].plan(ctx, action, id, payload || {})
        if (action === 'update' && planned.preview && !Object.keys(planned.preview).length) throw fail('没有检测到任何改动', 400, 'NO_CHANGES')
        const plan = { _id: randomUUID(), owner: String(ctx.user._id), resource, action, id, body: planned.body, target: planned.target, createdAt: new Date(), expiresAt: new Date(Date.now() + PLAN_TTL_MS), status: 'pending' }
        await plans.insertOne(plan)
        return okResult({ plan_id: plan._id, expires_at: plan.expiresAt, resource: RESOURCES[resource].label, action: { create: '新增', update: '修改', delete: '删除' }[action], target: planned.target, preview: planned.preview, next: '把 preview 完整展示给用户，用户明确同意后再调用 workspace_apply(plan_id)' })
      } catch (e) { return errorResult(e) }
    })
    mcp.tool(APPLY_TOOL, '执行已经展示给用户并获得明确同意的 plan。会弹出确认卡片，由用户点击批准后才执行；每个 plan_id 只能执行一次。', {
      plan_id: z.string().uuid()
    }, async ({ plan_id }) => {
      try {
        const plan = await plans.findOneAndUpdate({ _id: plan_id, owner: String(ctx.user._id), status: 'pending', expiresAt: { $gt: new Date() } }, { $set: { status: 'applying', appliedAt: new Date() } }, { returnDocument: 'after' })
        if (!plan) throw fail('plan 不存在、已执行或已过期，请重新调用 workspace_plan', 404, 'PLAN_NOT_FOUND')
        try {
          requireAdmin(ctx, plan.resource)
          const result = await RESOURCES[plan.resource].apply(ctx, plan)
          await plans.updateOne({ _id: plan._id }, { $set: { status: 'applied' } })
          return okResult(summarize(plan.resource, plan.action, result, plan))
        } catch (e) {
          await plans.updateOne({ _id: plan._id }, { $set: { status: 'failed', error: String(e.message).slice(0, 500) } })
          throw e
        }
      } catch (e) { return errorResult(e) }
    })
  }

  app.post('/workspace-mcp', express.json({ limit: '1mb' }), async (req, res) => {
    let mcp, transport
    try {
      const token = /^Bearer (\S{16,8192})$/.exec(req.headers.authorization || '')?.[1]
      if (!token) throw fail('需要登录后的访问令牌', 401)
      const user = await resolveUser(token)
      if (!user) throw fail('访问令牌无效或已过期，请重新进入 AI 工具', 401)
      mcp = new McpServer({ name: WORKSPACE_SERVER, version: '1.0.0' }, { instructions: INSTRUCTIONS })
      register(mcp, { user, native, allowedMcpHosts })
      transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.once('finish', () => { transport.close().catch(() => {}); mcp.close().catch(() => {}) })
      await mcp.connect(transport); await transport.handleRequest(req, res, req.body)
    } catch (e) { if (!res.headersSent) res.status(e.status || 503).json({ error: e.message }) }
  })
  app.all('/workspace-mcp', (_req, res) => res.set('Allow', 'POST').status(405).json({ error: 'Use Streamable HTTP POST' }))
}
