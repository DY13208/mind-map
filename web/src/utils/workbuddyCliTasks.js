// 只保存找回任务所需的索引。命令、正文、审批内容与文件始终从已配对的 CLI 获取。
const PREFIX = 'wcpd:cli-tasks:v1:'
const RETENTION = 30 * 60 * 1000
const MAX_AGE = 24 * 60 * 60 * 1000
const memory = new Map()

function read(owner) {
  let list = memory.get(owner) || []
  try {
    const raw = !memory.has(owner) && localStorage.getItem(PREFIX + owner)
    if (raw) list = JSON.parse(raw)
  } catch (_) { /* 禁用存储时仍可在站内切页 */ }
  const now = Date.now()
  return Array.isArray(list) ? list.filter(row => row &&
    typeof row.room === 'string' && row.room && typeof row.nodeUid === 'string' && row.nodeUid &&
    typeof row.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(row.id) &&
    typeof row.key === 'string' && /^\d{1,10}(-\d{1,10}){3}$/.test(row.key) &&
    typeof row.title === 'string' && Number.isFinite(row.createdAt) &&
    row.createdAt <= now && now - row.createdAt < MAX_AGE &&
    (!row.finishedAt || now - row.finishedAt < RETENTION)) : []
}

function store(owner, list) {
  try {
    if (list.length) localStorage.setItem(PREFIX + owner, JSON.stringify(list))
    else localStorage.removeItem(PREFIX + owner)
    memory.delete(owner)
    return true
  } catch (_) {
    memory.set(owner, list)
    return false
  }
}

export function recentCliTasks(owner, room) {
  if (!owner || !room) return []
  const list = read(owner)
  return list.filter(item => item.room === room).sort((a, b) =>
    Number(!!a.finishedAt) - Number(!!b.finishedAt) || b.createdAt - a.createdAt)
}

export function saveCliTask(owner, task) {
  if (!owner || !task.room || !task.nodeUid || !task.id || !task.key) return false
  const list = read(owner)
  const prior = list.find(item => item.key === task.key)
  // 另一个标签页可能已经拿到服务器的挂载确认。
  if (prior && prior.published && !task.published) return true
  const finished = ['done', 'failed', 'stopped'].includes(task.state)
  const entry = {
    key: task.key, id: task.id, room: task.room, nodeUid: task.nodeUid,
    title: String(task.title || '未命名节点').slice(0, 120),
    createdAt: task.createdAt, finishedAt: finished ? (prior && prior.finishedAt) || Date.now() : 0,
    autoAttach: task.autoAttach, reportFile: task.reportFile, reportFormat: task.reportFormat,
    legacy: task.legacy, workbuddy: task.workbuddy, interactions: task.interactions,
    containerUid: task.containerUid, published: task.published,
    attachmentName: task.published ? task.attachmentName : '',
    attachmentId: task.published ? task.attachmentId : ''
  }
  const others = list.filter(item => item.key !== task.key)
  return store(owner, [entry, ...others.filter(item => !item.finishedAt),
    ...others.filter(item => item.finishedAt).slice(0, 29)])
}

export function forgetCliTasks(owner, key) {
  if (owner) store(owner, key ? read(owner).filter(item => item.key !== key) : [])
}

// 同一浏览器多个标签页同时收到 done 时，后到的面板复用已挂载的附件。
// 不支持 Web Locks 的浏览器仍由导图中稳定的 jobres-<key> 节点去重。
export function withCliAttachmentLock(task, write) {
  const locks = typeof window !== 'undefined' && window.navigator && window.navigator.locks
  return locks && task.key ? locks.request('wcpd:cli-attach:' + task.key, write) : write()
}
