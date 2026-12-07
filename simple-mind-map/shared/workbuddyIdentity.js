// Identity links are enterprise settings; names are used only for conservative alias matching.
function validateConfig(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('成员合并配置格式不正确')
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9_.:@-]{1,200}$/.test(id)
  const groups = value.groups || [], separateIds = value.separateIds || []
  if (!Array.isArray(groups) || groups.length > 10000 || !Array.isArray(separateIds) || separateIds.length > 20000 || !separateIds.every(validId)) throw new Error('成员合并配置格式不正确')
  const used = new Set()
  const clean = groups.map(group => {
    if (!group || !Array.isArray(group.ids) || group.ids.length < 2 || group.ids.length > 100 || !group.ids.every(validId) || new Set(group.ids).size !== group.ids.length) throw new Error('每个合并组至少包含两条不同成员记录')
    if (group.ids.some(id => used.has(id))) throw new Error('同一成员记录不能属于多个合并组')
    group.ids.forEach(id => used.add(id))
    const name = String(group.name || '').trim()
    if (!name || name.length > 100) throw new Error('请填写合并后的显示姓名（最多 100 字）')
    return { name, ids: group.ids.slice() }
  })
  return { groups: clean, separateIds: [...new Set(separateIds)].filter(id => !used.has(id)) }
}
function aliasCandidates(rows) {
  const groups = new Map()
  for (const row of rows) {
    const name = String(row.userName || '').normalize('NFKC').trim()
    const match = name.match(/^([\u3400-\u9fff]{2,6})(.*)$/u)
    const department = String(row.departmentName || '').trim()
    if (!match || !department || department === '未分配部门' || (match[2] && (!/[A-Za-z]/.test(match[2]) || /[\u3400-\u9fff]/.test(match[2])))) continue
    const key = match[1] + '\0' + department
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ row, name: match[1], plain: !match[2] })
  }
  return [...groups.values()].filter(group => group.length > 1 && group.filter(m => m.plain).length === 1).map(group => {
    const primary = group.find(m => m.plain)
    return { name: primary.name, ids: [primary.row.userId, ...group.filter(m => !m.plain).map(m => m.row.userId)], reason: '同部门中文姓名一致，仅英文名或表情不同' }
  })
}
function createIdentity(rows = [], input = {}) {
  const config = validateConfig(input), unique = [...new Map(rows.filter(r => r.userId).map(r => [r.userId, r])).values()]
  const links = new Map(), manualIds = new Set(config.groups.flatMap(g => g.ids)), separate = new Set(config.separateIds)
  const bind = (group, automatic) => {
    const existing = [...new Set(group.ids.map(id => links.get(id)).filter(Boolean))]
    const ids = [...new Set([...group.ids, ...existing.flatMap(g => g.ids)])]
    const result = { ...group, ids, automatic }
    ids.forEach(id => links.set(id, result))
  }
  config.groups.forEach(group => bind(group, false))
  for (const field of ['oneidUnionId', 'wecomUserId', 'email', 'mobile']) {
    const values = new Map()
    for (const row of unique) {
      const value = String(row[field] || '').trim().toLowerCase()
      if (!value || manualIds.has(row.userId) || separate.has(row.userId)) continue
      if (!values.has(value)) values.set(value, [])
      values.get(value).push(row)
    }
    for (const matches of values.values()) if (matches.length > 1) bind({ name: matches[0].userName, ids: matches.map(m => m.userId), reason: '企业身份标识一致' }, true)
  }
  for (const group of aliasCandidates(unique)) if (!group.ids.some(id => manualIds.has(id) || separate.has(id))) bind(group, true)
  const canonicalId = id => links.get(id)?.ids[0] || id
  const relatedIds = id => links.get(id)?.ids.slice() || [id]
  function mergeMembers(members = unique) {
    const groups = new Map()
    for (const row of new Map(members.filter(r => r.userId).map(r => [r.userId, r])).values()) {
      const id = canonicalId(row.userId)
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id).push(row)
    }
    return [...groups].map(([id, records]) => {
      const primary = records.find(r => r.userId === id) || records[0]
      return { ...primary, userId: id, userName: links.get(id)?.name || primary.userName,
        userIds: [...new Set(records.flatMap(r => r.userIds || [r.userId]))], aliases: records.map(r => r.userName).filter(Boolean), records }
    })
  }
  return { canonicalId, relatedIds, mergeMembers, groups: [...new Set(links.values())], config }
}
function mergeUsage(member, rows) {
  const ids = new Set(member.userIds), found = new Map(rows.filter(r => ids.has(r.userId)).map(r => [r.userId, r])), values = [...found.values()]
  if (!values.length) return null
  const primary = values.find(r => r.userId === member.userId && r.authStatus === 'authorized') || values.find(r => r.authStatus === 'authorized') || found.get(member.userId) || values[0]
  const known = values.length === ids.size && values.every(r => r.totalUsed != null && Number.isFinite(Number(r.totalUsed)))
  return { ...primary, userId: member.userId, totalUsed: known ? values.reduce((sum, r) => sum + Number(r.totalUsed), 0) : null,
    authStatus: values.some(r => r.authStatus === 'authorized') ? 'authorized' : primary.authStatus }
}
function mergeReport(report, config = {}) {
  if (!report) return null
  const source = report.sourcePeople || report.people
  const rows = source.map(p => ({ ...p, userName: p.name, departmentName: p.department }))
  const resolver = createIdentity(rows, config), groups = resolver.mergeMembers()
  const people = groups.map(group => ({ userId: group.userId, userIds: group.userIds, name: group.userName, department: group.departmentName,
    value: group.records.reduce((sum, p) => sum + p.value, 0) })).sort((a, b) => b.value - a.value)
  const departments = new Map()
  for (const p of people) {
    if (!departments.has(p.department)) departments.set(p.department, { name: p.department, value: 0, count: 0 })
    const d = departments.get(p.department); d.value += p.value; d.count++
  }
  return { ...report, people, departments: [...departments.values()].sort((a, b) => b.value - a.value) }
}
module.exports = { createIdentity, validateConfig, aliasCandidates, mergeUsage, mergeReport, mergeMembers: rows => createIdentity(rows).mergeMembers() }
