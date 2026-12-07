import { callWorkBuddy } from './workbuddyService'

export function workbuddyResourceQuery(type, { page = 1, source = 'builtin', keyword = '' } = {}) {
  if (!['models', 'skills', 'experts', 'connectors', 'groups'].includes(type)) throw new Error('不支持的资源类型')
  const query = { [type === 'groups' ? 'page' : 'pageNum']: page, pageSize: 20 }
  if (['skills', 'experts', 'connectors'].includes(type)) {
    if (!['builtin', 'custom'].includes(source)) throw new Error('请选择内置或自建资源')
    query.source = source
  }
  if (type !== 'models' && type !== 'groups' && keyword.trim()) query.keyword = keyword.trim()
  return query
}

export async function loadWorkBuddyResources(enterpriseId, type, options = {}) {
  try {
    const response = await callWorkBuddy(enterpriseId, '/openapi/' + type, { query: workbuddyResourceQuery(type, options), signal: options.signal })
    if (!Array.isArray(response.data?.items)) throw new Error('WB 资源列表返回格式异常')
    return { items: response.data.items, total: response.data.totalCount ?? response.data.total ?? null }
  } catch (error) {
    if (error.statusCode === 404 && type === 'connectors') {
      error.message = '当前配置的 WB API 服务未提供连接器接口（HTTP 404），请核对 WB 服务版本或接口地址。'
      error.resourceUnavailable = true
    }
    throw error
  }
}
