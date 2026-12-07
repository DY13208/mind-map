import { callWorkBuddy } from './workbuddyService'
import identity from '../../../simple-mind-map/shared/workbuddyIdentity'
import { productRequest } from './productHttp'
export async function loadWorkBuddyMembers(enterpriseId, { signal } = {}) {
  const rows = [], usage = []
  for (let page = 1; ; page++) {
    if (page > 100) throw new Error('成员数量超过查询上限，未展示不完整成员列表')
    const result = await callWorkBuddy(enterpriseId, '/openapi/members', { query: { pageNum: page, pageSize: 200 }, signal })
    if (!Array.isArray(result.data?.items)) throw new Error('成员接口返回格式异常')
    rows.push(...result.data.items)
    if (result.data.items.length < 200 || (result.data.totalCount != null && rows.length >= result.data.totalCount)) break
  }
  const settings = await productRequest('/api/auth/workbuddy/reports/' + encodeURIComponent(enterpriseId) + '/identities', { signal })
  const resolver = identity.createIdentity(rows, settings.identityConfig)
  const members = resolver.mergeMembers()
  const ids = [...new Set(rows.map(r => r.userId).filter(Boolean))]
  for (let start = 0; start < ids.length; start += 200) {
    const result = await callWorkBuddy(enterpriseId, '/openapi/usage/members/query', { method: 'POST', body: { userIds: ids.slice(start, start + 200), pageNum: 1, pageSize: 500 }, signal })
    if (!Array.isArray(result.data?.items)) throw new Error('额度接口返回格式异常')
    usage.push(...result.data.items)
  }
  return { members, links: Object.fromEntries(rows.map(row => [row.userId, resolver.relatedIds(row.userId)])),
    usage: Object.fromEntries(members.map(member => [member.userId, identity.mergeUsage(member, usage)])) }
}
