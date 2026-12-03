import { productRequest } from './productHttp'

export const WORKBUDDY_DOCS = 'https://www.workbuddy.cn/apiDocs/'
export async function callWorkBuddy(enterpriseId, suffix, { method = 'GET', query, body, signal, multipart, fields, file } = {}) {
  const response = await productRequest('/api/auth/workbuddy/openapi', {
    method: 'POST', timeoutMs: 35000, signal,
    body: JSON.stringify({ enterpriseId, path: '/enterprises/' + enterpriseId + suffix, method, query, body, multipart, fields, file })
  })
  const envelope = response.data
  if (response.truncated || response.status < 200 || response.status >= 300 || (envelope && typeof envelope === 'object' && envelope.code != null && Number(envelope.code) !== 0)) {
    const status = Number(response.status)
    const permission = status === 401 || status === 403
    const error = new Error(response.truncated ? '接口结果超过展示上限，请缩小范围或分页查询' : permission
      ? 'WB 接口拒绝访问（HTTP ' + status + (envelope?.code != null ? ' / code '+envelope.code : '') + '）'+(envelope?.msg || envelope?.message ? '：'+String(envelope.msg || envelope.message) : '')+'；请核对企业 ID、企业级应用密钥及其权限'
      : String(envelope?.msg || envelope?.message || 'WB 接口调用失败'))
    error.statusCode = status; error.upstreamCode = envelope?.code; error.requestId = envelope?.requestId
    error.response = response
    throw error
  }
  return { data: envelope && typeof envelope === 'object' && Object.prototype.hasOwnProperty.call(envelope, 'data') ? envelope.data : envelope,
    raw: response, fetchedAt: response.fetchedAt || new Date().toISOString() }
}
export function quotaRate(used, limit) {
  if (used == null || limit == null || !Number.isFinite(Number(used)) || !Number.isFinite(Number(limit)) || Number(limit) <= 0) return null
  return Math.max(0, Number(used) / Number(limit) * 100)
}
export function metricValue(data, name) {
  const entry = data?.fields?.find(field => field.key === name)
  return entry && entry.value != null && Number.isFinite(Number(entry.value)) ? entry : null
}
