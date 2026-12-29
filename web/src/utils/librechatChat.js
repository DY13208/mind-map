/**
 * 脑图「运行」、SOP 和审批对话统一走 AI 工具（LibreChat）。
 * 使用当前主系统会话换取的原生令牌，不经过 OpenClaw。
 */

const NO_PARENT = '00000000-0000-0000-0000-000000000000'

let refreshing = null

async function refreshToken() {
  const response = await fetch('/ai-workspace/api/auth/refresh', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-Requested-With': 'XMLHttpRequest' }
  })
  if (!response.ok) return ''
  const text = await response.text()
  try {
    const data = JSON.parse(text)
    return data && data.token ? data.token : ''
  } catch (_) {
    // A missing refresh cookie returns plain text, not JSON. Treat that as logged out
    // so the hidden OpenID frame can sign the current user into AI tools.
    return ''
  }
}

function loginWithHiddenFrame() {
  if (typeof document === 'undefined') return Promise.reject(new Error('请先登录主系统'))
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none'
    const timer = setTimeout(() => {
      clearInterval(poll)
      frame.remove()
      reject(new Error('AI 工具登录超时，请打开 AI 工具后重试'))
    }, 20000)
    const poll = setInterval(async () => {
      try {
        const token = await refreshToken()
        if (!token) return
        clearInterval(poll)
        clearTimeout(timer)
        frame.remove()
        resolve(token)
      } catch (_) { /* OpenID 跳转完成前还没有令牌 */ }
    }, 500)
    frame.onload = () => { poll() }
    frame.src = '/ai-workspace/oauth/openid'
    document.body.appendChild(frame)
  })
}

async function bearer() {
  if (!refreshing) {
    refreshing = (async () => {
      const existing = await refreshToken()
      if (existing) return existing
      return loginWithHiddenFrame()
    })().finally(() => { refreshing = null })
  }
  return refreshing
}

function libreChatConversationId(value) {
  const id = String(value || '').trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : 'new'
}

function messageText(messages) {
  return (messages || [])
    .filter(item => item && (item.role === 'user' || item.role === 'system'))
    .map(item => String(item.content || '').trim())
    .filter(Boolean)
    .join('\n\n')
}

function deltaText(event) {
  if (!event || typeof event !== 'object') return ''
  const data = event.data && typeof event.data === 'object' ? event.data : event
  const delta = data.delta
  if (typeof delta === 'string') return delta
  if (delta && typeof delta.content === 'string') return delta.content
  if (typeof data.text === 'string' && event.event === 'on_message_delta') return data.text
  return ''
}

function finalText(event) {
  if (!event || typeof event !== 'object') return ''
  const message = event.responseMessage || event.response || event.message
  if (message && typeof message.text === 'string') return message.text
  if (typeof event.text === 'string') return event.text
  if (typeof event.response === 'string') return event.response
  return ''
}

function messageError(message) {
  if (!message || typeof message !== 'object') return ''
  if (typeof message.error === 'string' && message.error.trim()) return message.error.trim()
  const parts = Array.isArray(message.content) ? message.content : []
  for (const part of parts) {
    if (part && part.type === 'error' && part.error) return String(part.error).trim()
  }
  return ''
}

function readableProviderError(text) {
  const raw = String(text || '')
  const match = raw.match(/"message"\s*:\s*"([^"]+)"/)
  return match ? match[1] : raw
}

async function readSse(response, { signal, onDelta, onEvent }) {
  if (!response.body || !response.body.getReader) {
    const text = await response.text()
    return { content: text, responseMessageId: '' }
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let responseMessageId = ''
  const consume = block => {
    const dataLine = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('')
    if (!dataLine) return false
    let event
    try { event = JSON.parse(dataLine) } catch { return false }
    if (event.error) throw new Error(typeof event.error === 'string' ? event.error : 'AI 工具执行失败')
    const piece = deltaText(event)
    if (piece) {
      content += piece
      if (onDelta) onDelta(content)
    }
    const tool = event.data && (event.data.name || event.data.toolName)
    if (tool && onEvent) onEvent(String(tool), event)
    if (event.final === true) {
      const done = finalText(event)
      if (done) content = done
      const failure =
        messageError(event.responseMessage) ||
        messageError(event.response) ||
        messageError(event.message)
      if (!content && failure) throw new Error(readableProviderError(failure))
      if (onDelta) onDelta(content)
      const responseMessage = event.responseMessage || event.response
      if (responseMessage && responseMessage.messageId) {
        responseMessageId = responseMessage.messageId
      }
      return true
    }
    return false
  }
  while (true) {
    if (signal && signal.aborted) {
      const error = new Error('已取消')
      error.name = 'AbortError'
      throw error
    }
    const { value, done } = await reader.read()
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() || ''
    for (const part of parts) {
      if (consume(part)) return { content, responseMessageId }
    }
    if (done) break
  }
  if (buffer.trim()) consume(buffer)
  return { content, responseMessageId }
}

export async function checkLibreChatHealth() {
  try {
    const response = await fetch('/ai-workspace/health', { credentials: 'same-origin', cache: 'no-store' })
    const body = await response.text()
    if (!response.ok || body.trim() !== 'OK') return { ok: false, message: 'AI 工具未就绪' }
    await bearer()
    return { ok: true, status: response.status }
  } catch (error) {
    return { ok: false, message: error.message || 'AI 工具未就绪' }
  }
}

export const LIBRECHAT_MODELS = [
  { id: 'deepseek-v4-pro', name: 'V4 Pro' },
  { id: 'deepseek-flash', name: 'Flash' }
]

export const LIBRECHAT_EFFORTS = [
  { id: 'low', name: '低' },
  { id: 'high', name: '高' },
  { id: 'max', name: '最高' }
]

function normalizeModelList(payload) {
  const raw = payload && (payload.DeepSeek || payload.deepseek || payload.models || payload)
  const ids = Array.isArray(raw)
    ? raw.map(item => (typeof item === 'string' ? item : item && (item.id || item.name))).filter(Boolean)
    : []
  const known = LIBRECHAT_MODELS.filter(item => ids.indexOf(item.id) !== -1)
  return known.length ? known : LIBRECHAT_MODELS.slice()
}

export async function listLibreChatModels() {
  try {
    const token = await bearer()
    const response = await fetch('/ai-workspace/api/models', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, 'X-Requested-With': 'XMLHttpRequest' }
    })
    if (!response.ok) return LIBRECHAT_MODELS.slice()
    return normalizeModelList(await response.json().catch(() => ({})))
  } catch (_) {
    return LIBRECHAT_MODELS.slice()
  }
}

export async function streamLibreChat({
  messages,
  conversationId,
  parentMessageId,
  agentId,
  model,
  reasoningEffort,
  signal,
  onDelta,
  onEvent
} = {}) {
  const token = await bearer()
  const text = messageText(messages)
  if (!text) throw new Error('没有可执行的内容')
  // Saved agents are loaded only when the chat endpoint is `agents`.
  // Posting to DeepSeek forces the ephemeral agent and drops agent_id.
  const useAgent = !!String(agentId || '').trim()
  const endpoint = useAgent ? 'agents' : 'DeepSeek'
  const started = await fetch('/ai-workspace/api/agents/chat/' + endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    signal,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body: JSON.stringify({
      text,
      sender: 'User',
      isCreatedByUser: true,
      conversationId: libreChatConversationId(conversationId),
      parentMessageId: parentMessageId || NO_PARENT,
      endpoint,
      ...(useAgent
        ? { agent_id: String(agentId).trim() }
        : { endpointType: 'custom' }),
      model: model || (useAgent ? 'deepseek-v4-pro' : 'deepseek-flash'),
      reasoning_effort: reasoningEffort || 'high',
      model_parameters: {
        reasoning_effort: reasoningEffort || 'high'
      },
      generationProtocolVersion: 2,
      clientTimestamp: new Date().toISOString()
    })
  })
  const startedBody = await started.json().catch(() => ({}))
  if (!started.ok) throw new Error(startedBody.error || startedBody.message || 'AI 工具没有接受这次运行')
  const streamId = startedBody.streamId || startedBody.conversationId
  if (!streamId) throw new Error('AI 工具没有返回执行流')
  const stream = await fetch('/ai-workspace/api/agents/chat/stream/' + encodeURIComponent(streamId) + '?generationProtocolVersion=2', {
    credentials: 'same-origin',
    signal,
    headers: { Authorization: 'Bearer ' + token, 'X-Requested-With': 'XMLHttpRequest' }
  })
  if (!stream.ok) throw new Error('AI 工具执行流打开失败（' + stream.status + '）')
  const streamed = await readSse(stream, { signal, onDelta, onEvent })
  return {
    content: streamed.content,
    conversationId: startedBody.conversationId || streamId,
    responseMessageId: streamed.responseMessageId || '',
    events: [],
    toolCalls: [],
    eventToolCalls: []
  }
}

const MODELING_EXPERT_NAMES = ['WCPD 建模专家（内置）', 'WCPD 建模专家', 'AI建模专家']

function modelingExpertFrom(list) {
  return (list || []).find(agent => MODELING_EXPERT_NAMES.indexOf(String((agent && agent.name) || '').trim()) !== -1)
}

async function readAgentPage(token, search, cursor) {
  const params = new URLSearchParams({ limit: '100' })
  if (search) params.set('search', search)
  if (cursor) params.set('cursor', cursor)
  const response = await fetch('/ai-workspace/api/agents?' + params, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Authorization: 'Bearer ' + token, 'X-Requested-With': 'XMLHttpRequest' }
  })
  const page = response.ok ? await response.json() : {}
  if (!response.ok) throw new Error(page.error || page.message || '无法读取 AI 工具里的智能体')
  return page
}

async function findAgentByName(token, search) {
  let cursor = ''
  let guard = 0
  do {
    const page = await readAgentPage(token, search, cursor)
    const found = modelingExpertFrom(page.data || page.agents)
    if (found && found.id) {
      return {
        id: found.id,
        name: found.name || 'WCPD 建模专家',
        model: found.model || 'deepseek-v4-pro'
      }
    }
    cursor = page.has_more ? page.after : ''
    guard += 1
  } while (cursor && guard < 8)
  return null
}

/** 当前账号在 AI 工具里能用的 WCPD 建模专家。 */
export async function findModelingExpert() {
  const token = await bearer()
  const found = (await findAgentByName(token, 'WCPD 建模专家')) || (await findAgentByName(token, ''))
  if (!found) throw new Error('AI 工具里还没有「WCPD 建模专家」')
  return found
}

export async function searchLibreChatConversations(query) {
  const token = await bearer()
  const params = new URLSearchParams({ limit: '25', search: String(query || '').trim() })
  const response = await fetch('/ai-workspace/api/convos?' + params, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Authorization: 'Bearer ' + token, 'X-Requested-With': 'XMLHttpRequest' }
  })
  const data = response.ok ? await response.json() : {}
  if (!response.ok) throw new Error(data.error || '无法搜索对话')
  return data.conversations || data || []
}
