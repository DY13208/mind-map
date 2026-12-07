'use strict'
const crypto = require('node:crypto')
const { apiBase } = require('./workbuddyOpenApi')
const identity = require('../shared/workbuddyIdentity')
const ROOT = '/api/auth/workbuddy/reports'
let worker
const liveRequests = new Map()
const LIVE_TTL = 60000
function fail(message, status = 400) { const e = new Error(message); e.status = status; throw e }
function date(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) fail('日期格式不正确')
  const d = new Date(value + 'T00:00:00Z')
  if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== value) fail('日期不正确')
  return value
}
function range(input) {
  const start = date(input.start), end = date(input.end)
  if (start > end || Date.parse(end) - Date.parse(start) > 30 * 86400000) fail('统计范围须在 31 天以内')
  return { start, end }
}
function chinaNow(now = new Date()) { return new Date(+now + 8 * 3600000) }
function monthRange(mode, now = new Date()) {
  const d = chinaNow(now), year = d.getUTCFullYear(), month = d.getUTCMonth()
  const start = new Date(Date.UTC(year, month - (mode === 'previous_month' ? 1 : 0), 1)).toISOString().slice(0, 10)
  const end = mode === 'previous_month' ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : d.toISOString().slice(0, 10)
  return { start, end }
}
function webhook(value) {
  let u; try { u = new URL(value) } catch (_) { fail('请输入完整的企业微信群机器人 Webhook') }
  if (u.origin !== 'https://qyapi.weixin.qq.com' || u.pathname !== '/cgi-bin/webhook/send' || u.username || u.password || u.hash || !/^[A-Za-z0-9_-]{8,200}$/.test(u.searchParams.get('key') || '') || [...u.searchParams.keys()].some(k => k !== 'key')) fail('仅支持企业微信官方群机器人 Webhook')
  return u.toString()
}
function schedule(input = {}) {
  const frequency = input.frequency || 'daily', time = input.time || '09:00'
  if (!['daily', 'weekly', 'monthly'].includes(frequency) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('推送周期或时间不正确')
  const weekday = Number(input.weekday == null ? 1 : input.weekday), day = Number(input.day == null ? 1 : input.day)
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || !Number.isInteger(day) || day < 1 || day > 28) fail('推送日期不正确')
  return { enabled: input.enabled === true, frequency, time, weekday, day, period: input.period === 'previous_month' ? 'previous_month' : 'current_month' }
}
function dueSlot(config, now = new Date()) {
  if (!config.enabled) return null
  const d = chinaNow(now), text = d.toISOString()
  if (text.slice(11, 16) < config.time || (config.frequency === 'weekly' && d.getUTCDay() !== config.weekday) || (config.frequency === 'monthly' && d.getUTCDate() !== config.day)) return null
  return text.slice(0, 10) // One delivery per China calendar day, including restarts and multiple servers.
}
function deepseek(input) {
  if (input == null) return null
  const period = range(input)
  if (!Array.isArray(input.items) || input.items.length > 1000) fail('DeepSeek 数据最多 1000 行')
  const items = input.items.map(row => {
    const name = String(row.name || '').trim().slice(0, 100)
    const values = ['tokens', 'cost', 'requests'].map(k => {
      if (row[k] == null || row[k] === '' || typeof row[k] === 'boolean') fail('每行须提供 Token、费用和请求数')
      const n = Number(row[k]); if (!Number.isFinite(n) || n < 0) fail('DeepSeek 用量必须为非负数'); return n
    })
    if (!name) fail('每行必须填写 Key 名称（领用部门）')
    return { name, tokens: values[0], cost: values[1], requests: values[2] }
  })
  return { ...period, items }
}
async function init(db) {
  await db.query(`create table if not exists wcpd_wb_reports (
    enterprise_id text primary key, report jsonb, deepseek jsonb, share_token text unique,
    webhook text not null default '', schedule jsonb not null default '{}', share_origin text not null default '',
    last_sent_at timestamptz, last_error text not null default '', updated_at timestamptz not null default now())`)
  await db.query(`create table if not exists wcpd_wb_report_deliveries (
    enterprise_id text not null, slot text not null, created_at timestamptz not null default now(),
    primary key(enterprise_id, slot))`)
  await db.query(`alter table wcpd_wb_reports add column if not exists excluded_user_ids jsonb not null default '[]'`)
  await db.query(`alter table wcpd_wb_reports add column if not exists identity_config jsonb not null default '{}'`)
  await db.query(`alter table wcpd_wb_reports add column if not exists live_report jsonb`)
  await db.query(`alter table wcpd_wb_reports add column if not exists delivery_report jsonb`)
  await db.query(`alter table wcpd_wb_reports add column if not exists share_mode text not null default 'snapshot'`)
}
async function api(enterpriseId, path, body, fetcher = fetch) {
  const key = String(process.env.WORKBUDDY_API_KEY || '').trim()
  if (!key) fail('WorkBuddy 企业 API Key 尚未配置', 503)
  const response = await fetcher(`${apiBase()}/enterprises/${enterpriseId}${path}`, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {})
  })
  const data = await response.json()
  if (!response.ok || (data.code != null && Number(data.code) !== 0)) fail('WB 用量查询失败，请核对企业权限与日期范围', 502)
  return data.data == null ? data : data.data
}
function aggregate(members, events, period, ds) {
  const users = new Map(members.map(m => [m.userId, { userId: m.userId, name: m.userName || m.userId, department: m.departmentName || '未分配部门',
    oneidUnionId: m.oneidUnionId, wecomUserId: m.wecomUserId, email: m.email, mobile: m.mobile, value: 0 }]))
  let appCredits = 0
  for (const item of events) {
    const n = Number(item.creditConsumed)
    if (item.creditConsumed == null || !Number.isFinite(n)) fail('WB 明细缺少有效 Credits，无法生成完整排名', 502)
    if (item.principalType === 'app' || !item.userId) { appCredits += n; continue }
    if (!users.has(item.userId)) users.set(item.userId, { userId: item.userId, name: item.userName || item.userId, department: item.departmentName || '未分配部门', value: 0 })
    users.get(item.userId).value += n
  }
  const people = [...users.values()].sort((a, b) => b.value - a.value), departments = new Map()
  for (const person of people) {
    if (!departments.has(person.department)) departments.set(person.department, { name: person.department, value: 0, count: 0 })
    const dept = departments.get(person.department); dept.value += person.value; dept.count++
  }
  const total = people.reduce((sum, p) => sum + p.value, 0)
  const imported = ds && ds.start === period.start && ds.end === period.end ? ds.items.slice().sort((a, b) => b.tokens - a.tokens) : null
  return identity.mergeReport({ ...period, updatedAt: new Date().toISOString(), people, sourcePeople: people, departments: [...departments.values()].sort((a, b) => b.value - a.value), total, appCredits,
    deepseek: imported, deepseekTotal: imported && imported.reduce((a, r) => ({ tokens: a.tokens + r.tokens, cost: a.cost + r.cost, requests: a.requests + r.requests }), { tokens: 0, cost: 0, requests: 0 }) })
}
async function directory(enterpriseId, call = api) {
  const members = []
  for (let page = 1; ; page++) {
    if (page > 100) fail('企业成员过多，本次未生成报表', 502)
    const result = await call(enterpriseId, `/openapi/members?pageNum=${page}&pageSize=200`)
    if (!Array.isArray(result.items)) fail('成员接口返回格式异常', 502)
    members.push(...result.items)
    if (result.items.length < 200 || (result.totalCount != null && members.length >= result.totalCount)) break
  }
  return members
}
async function collect(enterpriseId, period, ds, call = api) {
  range(period)
  const members = await directory(enterpriseId, call), events = [], seen = new Set()
  let pageToken = ''
  for (let page = 0; ; page++) {
    if (page >= 500) fail('用量明细过多，请缩小统计范围', 502)
    const result = await call(enterpriseId, '/openapi/usage/members/detail', { version: 2, pageSize: 1000, pageToken,
      timeRange: { startTime: period.start + 'T00:00:00+08:00', endTime: period.end + 'T23:59:59+08:00' } })
    if (!Array.isArray(result.items)) fail('用量明细返回格式异常', 502)
    events.push(...result.items)
    pageToken = result.nextPageToken || ''
    if (!pageToken) break
    if (seen.has(pageToken)) fail('用量分页游标重复，未发布不完整数据', 502)
    seen.add(pageToken)
  }
  return aggregate(members, events, period, ds)
}
function visibleReport(report, excluded = [], config = {}) {
  if (!report) return null
  report = identity.mergeReport(report, config)
  const hidden = new Set(excluded)
  const safe = { ...report }; delete safe.sourcePeople
  return { ...safe, memberCount: report.people.length, rankingFiltered: hidden.size > 0,
    people: report.people.filter(p => !hidden.has(p.userId) && !(p.userIds || []).some(id => hidden.has(id))).map(p => ({ name: p.name, department: p.department, value: p.value })) }
}
function exclusions(value) {
  if (!Array.isArray(value) || value.length > 20000 || value.some(v => typeof v !== 'string' || !/^[A-Za-z0-9_.:@-]{1,200}$/.test(v))) fail('隐藏成员列表格式不正确')
  return [...new Set(value)]
}
function publicConfig(row) {
  const people = [...new Map([row.live_report, row.report].filter(Boolean).flatMap(report => identity.mergeReport(report, row.identity_config).people).map(person => [person.userId, person])).values()]
  const hidden = exclusions(row.excluded_user_ids || []).map(id => people.find(p => p.userId === id || p.userIds.includes(id))?.userId || id)
  return { report: visibleReport(row.report, row.excluded_user_ids, row.identity_config), liveReport: visibleReport(row.live_report, row.excluded_user_ids, row.identity_config), deepseek: row.deepseek, schedule: schedule(row.schedule), webhookConfigured: !!row.webhook,
    excludedUserIds: [...new Set(hidden)], availableMembers: people.map(p => ({ userId: p.userId, name: p.name, department: p.department })),
    sharePath: row.share_token ? '/wb-report/' + row.share_token : '', shareMode: row.share_mode === 'live' ? 'live' : 'snapshot', lastSentAt: row.last_sent_at, lastError: row.last_error }
}
async function getRow(db, id) {
  await db.query('insert into wcpd_wb_reports(enterprise_id) values($1) on conflict do nothing', [id])
  return (await db.query('select * from wcpd_wb_reports where enterprise_id=$1', [id])).rows[0]
}
async function refresh(db, row, period) {
  const report = { ...await collect(row.enterprise_id, period, row.deepseek), viewMode: 'snapshot' }
  await db.query('update wcpd_wb_reports set report=$2, updated_at=now() where enterprise_id=$1', [row.enterprise_id, report])
  return report
}
function currentLive(report, now = new Date()) {
  const period = monthRange('current_month', now)
  return !!report && report.start === period.start && report.end === period.end
}
async function liveReport(db, row, { force = false, now = new Date(), collectReport = collect } = {}) {
  if (!force && currentLive(row.live_report, now) && +now - Date.parse(row.live_report.updatedAt) >= 0 && +now - Date.parse(row.live_report.updatedAt) < LIVE_TTL) return row.live_report
  const id = row.enterprise_id
  if (liveRequests.has(id)) return liveRequests.get(id)
  const pending = (async () => {
    const report = { ...await collectReport(id, monthRange('current_month', now), row.deepseek), viewMode: 'live' }
    await db.query('update wcpd_wb_reports set live_report=$2 where enterprise_id=$1', [id, report])
    return report
  })()
  liveRequests.set(id, pending)
  try { return await pending } finally { if (liveRequests.get(id) === pending) liveRequests.delete(id) }
}
function message(report, url) {
  const n = x => Number(x).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  return `## AI 用量排名\n> ${report.start} ～ ${report.end}\nWorkBuddy：**${n(report.total)} Credits** · ${report.memberCount == null ? report.people.length : report.memberCount} 人\n` +
    report.people.filter(p => p.value > 0).slice(0, 3).map((p, i) => `${i + 1}. ${p.name.replace(/[\r\n<>\[\]*]/g, '')}：${n(p.value)} Credits`).join('\n') +
    (report.deepseekTotal ? `\nDeepSeek：${n(report.deepseekTotal.tokens)} Token · ¥${n(report.deepseekTotal.cost)}` : '') + `\n[查看完整用量看板](${url})`
}
async function deliver(db, row, report, fetcher = fetch, scheduled = false) {
  if (!row.webhook || !row.share_token || !row.share_origin) fail('请先保存 Webhook 并开启报表分享')
  report = visibleReport(report, row.excluded_user_ids, row.identity_config)
  try {
    const response = await fetcher(webhook(row.webhook), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ msgtype: 'markdown', markdown: { content: message(report, row.share_origin + '/wb-report/' + row.share_token + (scheduled ? '?view=scheduled' : '')) } }) })
    const data = await response.json()
    if (!response.ok || data.errcode !== 0) fail('企业微信推送失败（' + (Number(data.errcode) || response.status) + '）', 502)
    await db.query("update wcpd_wb_reports set last_sent_at=now(),last_error='' where enterprise_id=$1", [row.enterprise_id])
  } catch (e) {
    // Never store URLs or transport errors which could contain the webhook key.
    await db.query("update wcpd_wb_reports set last_error='企业微信推送失败，请检查机器人配置或网络' where enterprise_id=$1", [row.enterprise_id])
    fail('企业微信推送失败，请检查机器人配置或网络', 502)
  }
}
async function tick(db, now = new Date()) {
  const rows = (await db.query("select * from wcpd_wb_reports where schedule->>'enabled'='true'")).rows
  for (const row of rows) {
    const config = schedule(row.schedule), slot = dueSlot(config, now)
    if (!slot) continue
    const claim = await db.query('insert into wcpd_wb_report_deliveries(enterprise_id,slot) values($1,$2) on conflict do nothing returning slot', [row.enterprise_id, slot])
    if (!claim.rows.length) continue
    try {
      const report = { ...await collect(row.enterprise_id, monthRange(config.period, now), row.deepseek), viewMode: 'snapshot' }
      await db.query('update wcpd_wb_reports set delivery_report=$2 where enterprise_id=$1', [row.enterprise_id, report])
      // Collection can take several minutes. Honor visibility and delivery changes made meanwhile.
      const latest = await getRow(db, row.enterprise_id)
      if (schedule(latest.schedule).enabled) await deliver(db, latest, report, fetch, true)
    }
    catch (_) { await db.query("update wcpd_wb_reports set last_error='本次定时推送失败，请检查 WB 接口和机器人配置；可手动重试' where enterprise_id=$1", [row.enterprise_id]) }
  }
}
async function start(db) {
  await init(db)
  if (worker) return
  let running = false
  const run = async () => { if (running) return; running = true; try { await tick(db) } catch (_) { console.warn('[wb-report] scheduler unavailable') } finally { running = false } }
  worker = setInterval(run, 30000); worker.unref(); run()
}
async function handle(req, res, deps) {
  const u = new URL(req.url, 'http://localhost')
  if (!u.pathname.startsWith(ROOT + '/')) return false
  const send = (status, body) => deps.sendJson(req, res, status, body)
  try {
    const db = deps.db
    if (!db) fail('报表存储未就绪', 503)
    const publicMatch = u.pathname.match(/^\/api\/auth\/workbuddy\/reports\/public\/([a-f0-9]{48})$/)
    if (publicMatch && req.method === 'GET') {
      const row = (await db.query('select * from wcpd_wb_reports where share_token=$1', [publicMatch[1]])).rows[0]
      if (!row) fail('分享已关闭或报表不存在', 404)
      const mode = u.searchParams.get('view') === 'scheduled' ? 'scheduled' : row.share_mode === 'live' ? 'live' : 'snapshot'
      let report = mode === 'scheduled' ? row.delivery_report : row.report, warning = ''
      if (mode === 'live') {
        try { report = await liveReport(db, row) }
        catch (_) { if (!currentLive(row.live_report)) fail('实时数据暂不可用，请稍后重试', 502); report = row.live_report; warning = '更新失败，正在展示最近一次数据' }
      }
      if (!report) fail('报表尚不可用', 404)
      const latest = (await db.query('select excluded_user_ids,identity_config from wcpd_wb_reports where share_token=$1', [publicMatch[1]])).rows[0]
      if (!latest) fail('分享已关闭或报表不存在', 404)
      res.setHeader('Referrer-Policy', 'no-referrer'); send(200, { report: visibleReport(report, latest.excluded_user_ids, latest.identity_config), mode: mode === 'live' ? 'live' : 'snapshot', warning }); return true
    }
    if (!deps.isAllowedOrigin(req)) fail('请求来源未获授权', 403)
    const user = await deps.authenticateRequest(req)
    if (!user || !require('./roomAcl').isSuperAdminUser(user)) fail('仅管理员可以管理用量报表', 403)
    const match = u.pathname.match(/^\/api\/auth\/workbuddy\/reports\/([A-Za-z0-9_-]{1,64})(?:\/(live|refresh|share|push|identities))?$/)
    if (!match) fail('接口不存在', 404)
    const id = match[1], action = match[2], row = await getRow(db, id)
    if (action === 'live' && req.method === 'GET') {
      const report = await liveReport(db, row, { force: u.searchParams.get('force') === '1' })
      const latest = await getRow(db, id)
      send(200, { ...publicConfig({ ...latest, live_report: report }) }); return true
    }
    if (action === 'identities' && req.method === 'GET') {
      send(200, { identityConfig: identity.validateConfig(row.identity_config), ...(u.searchParams.get('members') === '1' ? { members: await directory(id) } : {}) }); return true
    }
    if (req.method === 'GET' && !action) { send(200, publicConfig(row)); return true }
    if (req.method !== 'POST') fail('不支持的请求方法', 405)
    const body = await deps.readJsonBody(req, 1024 * 1024)
    if (action === 'identities') {
      let config; try { config = identity.validateConfig(body.identityConfig) } catch (e) { fail(e.message) }
      await db.query('update wcpd_wb_reports set identity_config=$2,updated_at=now() where enterprise_id=$1', [id, config])
      send(200, { identityConfig: config }); return true
    } else if (action === 'refresh') {
      await refresh(db, row, range(body))
    } else if (action === 'share') {
      const mode = body.mode === 'live' ? 'live' : 'snapshot'
      if (body.enabled && !(mode === 'live' ? row.live_report : row.report)) fail(mode === 'live' ? '请等待实时数据加载完成' : '请先生成指定日期报表')
      if (!body.enabled && schedule(row.schedule).enabled) fail('请先关闭定时推送，再关闭分享')
      await db.query('update wcpd_wb_reports set share_token=$2,share_origin=$3,share_mode=$4 where enterprise_id=$1', [id, body.enabled ? row.share_token || crypto.randomBytes(24).toString('hex') : null, deps.appOrigin(req), mode])
    } else if (action === 'push') {
      const mode = body.mode === 'live' ? 'live' : 'snapshot'
      if (mode !== (row.share_mode === 'live' ? 'live' : 'snapshot')) fail('请先将分享模式切换为当前看板模式')
      if (!(mode === 'live' ? row.live_report : row.report)) fail('当前看板尚不可用')
      // Explicit UI action; sends the reviewed report without collecting a new period.
      const latest = await getRow(db, id)
      await deliver(db, latest, mode === 'live' ? latest.live_report : latest.report)
    } else {
      const config = schedule(body.schedule || row.schedule), hook = body.clearWebhook ? '' : body.webhook ? webhook(body.webhook) : row.webhook
      if (config.enabled && (!hook || !row.share_token)) fail('启用推送前请配置 Webhook 并开启分享')
      const ds = Object.hasOwn(body, 'deepseek') ? deepseek(body.deepseek) : row.deepseek
      const hidden = Object.hasOwn(body, 'excludedUserIds') ? exclusions(body.excludedUserIds) : row.excluded_user_ids || []
      // Update only the requested settings so editing visibility cannot reset a delivery schedule.
      const values = [id, deps.appOrigin(req)], assignments = ['share_origin=$2']
      const assign = (column, value, cast = '') => { values.push(value); assignments.push(column + '=$' + values.length + cast) }
      if (body.webhook || body.clearWebhook) assign('webhook', hook)
      if (Object.hasOwn(body, 'schedule')) assign('schedule', config)
      if (Object.hasOwn(body, 'deepseek')) assign('deepseek', ds)
      if (Object.hasOwn(body, 'excludedUserIds')) assign('excluded_user_ids', JSON.stringify(hidden), '::jsonb')
      await db.query('update wcpd_wb_reports set ' + assignments.join(',') + ' where enterprise_id=$1', values)
    }
    send(200, publicConfig(await getRow(db, id)))
  } catch (e) { send(e.status || 500, { error: e.status ? e.message : '报表处理失败，请稍后重试' }) }
  return true
}
module.exports = { start, handle, init, date, range, deepseek, schedule, dueSlot, monthRange, webhook, aggregate, collect, deliver, tick, publicConfig, message, visibleReport, exclusions, liveReport, currentLive, LIVE_TTL }
