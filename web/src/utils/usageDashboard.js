export const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
export const ACTIONS = { 'page.view': '打开页面', 'map.open': '打开脑图', 'map.replace': '导入或替换脑图', 'map.update': '修改脑图信息', 'map.meta.update': '修改脑图信息', 'node.insert': '新增节点', 'node.update': '修改节点', 'node.move': '移动节点', 'node.reorder': '调整节点顺序', 'node.delete': '删除节点', 'node.restore': '恢复节点', 'node.batch': '批量编辑', 'operation.undo': '撤销', 'operation.redo': '重做' }
export const numberValue = v => Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0
export const PAGE_LABELS = { '/': '工作台', '/files': '文件', '/files/recent': '最近', '/files/favorites': '收藏', '/files/shared': '共享', '/files/trash': '回收站', '/my-maps': '我的脑图', '/spaces': '团队', '/profile': '个人资料', '/kb': '文件知识库', '/sop': 'SOP 台账', '/ai-tools': 'AI 工具', '/mcp-access': 'MCP 接入', '/graph': '图谱', '/cognee': 'Cognee', '/assistant': '助手', '/admin/usage': '使用统计', '/admin/menus': '菜单权限', '/admin/workbuddy': 'WB 信息' }
export function pageLabel(path, roomKey) {
  if (roomKey) return '脑图编辑'
  const value = String(path || '/')
  if (value.startsWith('/spaces/')) return '团队空间'
  if (value.startsWith('/files/')) return PAGE_LABELS[value] || '文件'
  if (value.startsWith('/kb')) return '文件知识库'
  return PAGE_LABELS[value] || value
}
export const actionLabel = v => ACTIONS[v] || v
export const sourceLabel = v => ({ human: '人工', mcp: 'MCP', unknown: '来源不明' }[v] || '来源不明')
export function addDays(day, amount) { return new Date(Date.parse(day + 'T00:00:00Z') + amount * 86400000).toISOString().slice(0, 10) }
export function chinaDay(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value))
  const get = type => parts.find(p => p.type === type).value
  return `${get('year')}-${get('month')}-${get('day')}`
}
export function dashboardData(data = {}, days = 30) {
  const summary = data.summary || {}, today = data.endDate || data.today || chinaDay()
  const since = data.startedAt ? chinaDay(data.startedAt) : today
  const selectedStart=data.startDate || addDays(today,1-days)
  const start=since<=today?[selectedStart,since].sort().pop():selectedStart
  const indexed = new Map((data.daily || []).map(row => [row.day, row]))
  const daily = []
  for (let day = start; since<=today && day <= today; day = addDays(day, 1)) {
    const row = indexed.get(day) || {}
    daily.push({ day, human_users: numberValue(row.human_users), visits: numberValue(row.visits), human_edits: numberValue(row.human_edits), mcp_edits: numberValue(row.mcp_edits), mcp_calls: numberValue(row.mcp_calls),
      human: numberValue(row.human_events), mcp: numberValue(row.mcp_events), unknown: numberValue(row.unknown_events) })
  }
  const human = numberValue(summary.visits) + numberValue(summary.human_edits)
  const mcp = numberValue(summary.mcp_calls) + numberValue(summary.mcp_edits)
  const unknown = numberValue(summary.unknown_edits)
  const total = human + mcp + unknown
  const split = [{ id: 'human', label: '人工操作', value: human }, { id: 'mcp', label: 'MCP 操作', value: mcp }, { id: 'unknown', label: '来源不明', value: unknown }]
  const weekHour=Array.from({length:7},()=>Array(24).fill(0))
  const heat = Array.from({ length: 4 }, () => Array(7).fill(0))
  const hours = Array.from({ length: 3 }, (_, period) => ({ label: period ? `前 ${period * 7}–${period * 7 + 6} 天` : '最近 7 天', human: Array(24).fill(0), mcp: Array(24).fill(0) }))
  const week = { human: Array(7).fill(0), mcp: Array(7).fill(0), all: Array(7).fill(0) }
  for (const row of data.hourly || []) {
    const hour = Number(row.hour), weekday = Number(row.weekday) - 1
    if (hour < 0 || hour > 23 || weekday < 0 || weekday > 6 || !Number.isInteger(hour) || !Number.isInteger(weekday)) continue
    const part = hour < 8 ? 0 : hour < 12 ? 1 : hour < 16 ? 2 : 3
    heat[part][weekday] += numberValue(row.total)
    weekHour[weekday][hour] += numberValue(row.total)
    week.human[weekday] += numberValue(row.human); week.mcp[weekday] += numberValue(row.mcp); week.all[weekday] += numberValue(row.total)
    const age = Math.floor((Date.parse(today) - Date.parse(row.day)) / 86400000)
    const period = Math.floor(age / 7)
    if (period >= 0 && period < hours.length) { hours[period].human[hour] += numberValue(row.human); hours[period].mcp[hour] += numberValue(row.mcp) }
  }
  const calls = numberValue(summary.mcp_calls), errors = numberValue(summary.tool_errors)
  return { today, since, start, daily, split, heat, weekHour, hours, week, total,
    success: calls ? Math.max(0, Math.min(100, (calls - errors) / calls * 100)) : null,
    actions: (data.actions || []).map(row => ({ ...row, count: numberValue(row.count), name: actionLabel(row.action), key: `${row.source}:${row.kind}:${row.action}` })) }
}
export function points(values, width = 500, height = 160, padding = 15) {
  const max = Math.max(1, ...values.map(numberValue))
  return values.map((value, i) => [padding + (values.length === 1 ? (width - 2 * padding) / 2 : i * (width - padding * 2) / Math.max(1, values.length - 1)), height - padding - numberValue(value) / max * (height - 2 * padding)])
}
export function smooth(values) {
  if (!values.length) return ''
  const get = i => values[Math.max(0, Math.min(values.length - 1, i))]
  let path = `M${values[0].join(',')}`
  for (let i = 0; i < values.length - 1; i++) {
    const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)]
    const clampY = value => Math.max(Math.min(b[1], c[1]), Math.min(Math.max(b[1], c[1]), value))
    path += `C${b[0] + (c[0] - a[0]) * 0.18},${clampY(b[1] + (c[1] - a[1]) * 0.18)} ${c[0] - (d[0] - b[0]) * 0.18},${clampY(c[1] - (d[1] - b[1]) * 0.18)} ${c.join(',')}`
  }
  return path
}
// Squarified layout adapted from the supplied Analytics Bento component.
export function squarify(items, width = 640, height = 300) {
  const filtered = items.filter(item => numberValue(item.count) > 0).sort((a, b) => b.count - a.count)
  const total = filtered.reduce((sum, item) => sum + item.count, 0)
  if (!total || width <= 0 || height <= 0) return []
  let rest = filtered.map(item => ({ ...item, area: item.count * width * height / total })), x = 0, y = 0, w = width, h = height
  const output = []
  const worst = (row, len) => { const sum = row.reduce((s, i) => s + i.area, 0); return Math.max(len * len * Math.max(...row.map(i => i.area)) / sum ** 2, sum ** 2 / (len * len * Math.min(...row.map(i => i.area)))) }
  while (rest.length && w > 0.000001 && h > 0.000001) {
    const len = Math.min(w, h), row = [rest[0]]
    let i = 1
    while (i < rest.length && worst(row.concat(rest[i]), len) <= worst(row, len)) row.push(rest[i++])
    rest = rest.slice(i)
    const sum = row.reduce((s, item) => s + item.area, 0)
    if (w >= h) { const cw = sum / h; let cy = y; for (const item of row) { const rh = item.area / cw; output.push({ ...item, x, y: cy, w: cw, h: rh }); cy += rh } x += cw; w -= cw }
    else { const rh = sum / w; let cx = x; for (const item of row) { const rw = item.area / rh; output.push({ ...item, x: cx, y, w: rw, h: rh }); cx += rw } y += rh; h -= rh }
  }
  return output
}
