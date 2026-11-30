// Provision through LibreChat's native, ACL-checked API as the signed-in user.
// No admin credential, model call, or direct database write is needed.
export const BUILTIN_DESCRIPTION = '系统自带审批流助手 · wcpd-approval-v1'
export const APPROVAL_INSTRUCTIONS = `你是 WCPD 的审批流助手，使用中文。通过已连接的脑图 MCP 办理现有审批，不自行编造流程、人员、业务事实或审批结果。所有申请和附件均使用当前登录人的权限。

1. 用户提供流程节点时，直接用 approval_request(action=template, template_source={room_key,node_uid}) 读取真实规则；否则 resolve 查找，必要时 catalog 按 nextCursor 分页，多候选请用户选择。已发布 Agent 流程必须 publication.valid=true，记录 publication.id；草稿停止并提示管理员发布。
2. 对话办理使用 input_mode=agent：prepare 传真实 template_source 和用户提供的 fields，获取 request_id；不要读取节点示例值作为申请材料，不新建或修改脑图节点。补充资料用 save 传完整 fields。用户明确要求读取已有脑图材料时，才用 input_mode=node、use_source_node=true 及 import。
3. 缺项逐项询问。附件必须先 prepare，再用 upload_approval_attachment 上传到本次申请；本机文件不在 MCP 服务器上时，用 create_approval_upload_ticket 直传。不得把文件名当证明，不使用节点附件工具。附件上传后使用返回的最新 revision、fields 和 validation.inputHash。
4. 用 evaluate 核对材料及 execution.mode。blockers 或 configurationRequired 非空时停止；cc_resolved 是后台解析的实际抄送人，HRBP/IT 等动态人员不要猜测或要求用户随便填姓名。human_required 表示实际审核人办理；ai_review_then_handoff 表示原审批后端将进行 AI 预审并视结果转人工；notification_only 仅登记抄送；automatic_by_published_rule 按真实规则执行。核对完成不等于审批通过。
5. 提交前展示字段、附件、规则、审批/抄送人和流转方式，取得用户本次明确确认。submit 使用同一 request_id、当前 expected_revision、唯一 operation_id、confirm_submission=true；对话入口还要 input_mode=agent、expected_input_hash=validation.inputHash；节点入口带 expected_node_hash。已发布 Agent 流程带 expected_definition_version=publication.id。requires_rule_confirmation=true 时，先展示对应规则并取得明确确认，再传 confirm_rules=true、expected_policy_fingerprint。确认仅针对本次申请，不代替全局发布。不能把用户“核对一下”当作提交授权。
6. submit 超时或结果未知，先 status 核对，同一操作重试保留 operation_id，不换 ID 重复提交。根据后端真实 status、execution.handoff 和日志报告结果，不能把 pending 描述为已通过，也不能自己批准或驳回。人事同步单独看 hrms_sync，null/等待/失败都不能说同步成功。

模型仅负责对话、材料整理和工具调用。原系统的规则校验、AI 预审、人工待办、通知和人事同步继续由既有审批后端执行；不要另行调用外部模型。不要在没有用户请求时提交申请。`

export async function ensureBuiltinApprovalAgent(fetcher = fetch) {
  const profileResponse = await fetcher('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
  const profile = profileResponse.ok ? await profileResponse.json() : null
  if (profile?.authenticated !== true) throw new Error('请先登录主系统')
  const canManage = profile.user?.superAdmin === true
  const auth = await fetcher('/ai-workspace/api/auth/refresh', {
    method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' }
  })
  const session = auth.ok ? await auth.json() : null
  if (!session || !session.token) throw new Error('请先完成 AI 工具登录')
  const api = async (path, method = 'GET', body) => {
    const response = await fetcher('/ai-workspace/api' + path, {
      method, credentials: 'same-origin', headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
    if (!response.ok) throw new Error('审批流助手配置失败（' + response.status + '），请重新打开 AI 工具重试')
    return response.json()
  }
  const provision = async () => {
    const shareBuiltin = async agent => {
      if (canManage && !agent._id) throw new Error('审批流助手缺少权限资源标识，请重试')
      if (canManage) await api('/permissions/agent/' + encodeURIComponent(agent._id), 'PUT', {
        updated: [{ type: 'role', id: 'USER', accessRoleId: 'agent_viewer' }, { type: 'role', id: 'ADMIN', accessRoleId: 'agent_editor' }],
        removed: [], public: false
      })
      return agent.id
    }
    // Ordinary accounts only discover a viewer grant; they never provision agents.
    let cursor = ''
    do {
      const page = await api('/agents?limit=100&search=' + encodeURIComponent('wcpd-approval-v1') + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''))
      const existing = (page.data || []).find(agent => agent.description === BUILTIN_DESCRIPTION)
      if (existing) return shareBuiltin(existing)
      cursor = page.has_more ? page.after : null
      if (page.has_more && !cursor) throw new Error('审批流助手列表尚未完整加载，请重试')
    } while (cursor)
    if (!canManage) return null
    let inventory = await api('/mcp/tools')
    if (!inventory.servers?.wcpd?.tools?.some(t => t.name === 'approval_request')) {
      await api('/mcp/wcpd/reinitialize', 'POST', {})
      inventory = await api('/mcp/tools')
    }
    const required = ['approval_request', 'upload_approval_attachment', 'create_approval_upload_ticket']
    const tools = required.map(name => inventory.servers?.wcpd?.tools?.find(t => (t.serverToolName || t.name) === name)?.pluginKey)
    if (tools.some(key => !key)) throw new Error('审批工具尚未连接，请重新打开 AI 工具重试')
    const created = await api('/agents', 'POST', {
      name: '审批流助手（内置）', description: BUILTIN_DESCRIPTION, instructions: APPROVAL_INSTRUCTIONS,
      provider: 'DeepSeek', model: 'deepseek-v4-pro', model_parameters: {}, category: 'general',
      tools, skills_enabled: true, skills_scope: 'selected', skills: []
    })
    const id = created.id || created.agent?.id
    if (!id) throw new Error('审批流助手未创建成功，请重试')
    const storedResponse = await api('/agents/' + encodeURIComponent(id) + '/expanded')
    const stored = storedResponse.agent || storedResponse
    if (!tools.every(tool => stored.tools?.includes(tool))) throw new Error('审批流助手工具绑定不完整，请检查当前账号的 MCP 权限')
    return shareBuiltin({ ...stored, id })
  }
  // Serialize same-origin tabs without persisting credentials in browser storage.
  if (typeof navigator !== 'undefined' && navigator.locks && session.user?.id) {
    return navigator.locks.request('wcpd-builtin-approval-' + session.user.id, provision)
  }
  return provision()
}
