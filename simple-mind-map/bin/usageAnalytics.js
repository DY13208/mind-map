'use strict'
const { randomUUID } = require('node:crypto')
const TZ = 'Asia/Shanghai'
const SOURCES = new Set(['human', 'mcp', 'unknown'])
const KINDS = new Set(['visit', 'edit', 'tool'])
const ID = /^[a-zA-Z0-9_.:@/-]{1,160}$/
const UUID = /^[a-f0-9-]{36}$/i
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,79}$/
const CLIENT_ID = /^[a-zA-Z0-9_.:-]{8,80}$/
const PAGE_PATH = /^\/[a-zA-Z0-9_./-]{0,159}$/
const ONLINE_TTL_SEC = 180
const ONLINE_PATHS = new Set(['/api/admin/usage', '/api/admin/usage/events', '/api/admin/usage/history', '/api/admin/usage/online', '/api/usage/visit', '/api/usage/page', '/api/usage/mcp', '/api/usage/heartbeat', '/api/usage/leave'])
let pool, timer, flushing, starting, historyCache
const queue = []
const recentPageViews = new Map()
const PAGE_VIEW_GAP_MS = 60000
const SKIP_PAGE_PATHS = new Set(['/admin/usage'])

async function initialize(db) {
  await db.query(`create table if not exists wcpd_usage_events (
    event_key text primary key, user_id text not null, source text not null,
    kind text not null, action text not null, room_key text not null default '',
    outcome text not null, duration_ms integer, created_at timestamptz not null default now(),
    check (source in ('human','mcp','unknown')), check (kind in ('visit','edit','tool'))
  )`)
  await db.query(`alter table wcpd_usage_events add column if not exists error_code text`)
  await db.query(`create index if not exists wcpd_usage_time_idx on wcpd_usage_events(created_at desc)`)
  await db.query(`create index if not exists wcpd_usage_user_time_idx on wcpd_usage_events(user_id, created_at desc)`)
  await db.query(`create table if not exists wcpd_usage_state (id boolean primary key default true check(id), started_at timestamptz not null default now())`)
  await db.query(`insert into wcpd_usage_state(id) values(true) on conflict do nothing`)
  await db.query(`create table if not exists wcpd_online_presence (
    user_id text not null, client_id text not null, path text not null default '/',
    room_key text not null default '', last_seen timestamptz not null default now(),
    primary key (user_id, client_id)
  )`)
  await db.query(`create index if not exists wcpd_online_seen_idx on wcpd_online_presence(last_seen desc)`)
  await db.query(`create table if not exists wcpd_online_peak (
    day date primary key, peak integer not null default 0, updated_at timestamptz not null default now()
  )`)
}
function likeEscape(value) {
  return String(value || '').replace(/[\\%_]/g, '\\$&')
}
function sanitizeClientId(value) {
  const id = String(value || '').trim()
  return CLIENT_ID.test(id) ? id : null
}
function sanitizePath(value) {
  const text = String(value || '').split(/[?#]/)[0].slice(0, 160)
  return PAGE_PATH.test(text) ? text : '/'
}
function sanitizeRoomKey(value) {
  const room = String(value || '').trim()
  return room && ID.test(room) ? room : ''
}
async function pruneOnline(db, ttlSec = ONLINE_TTL_SEC) {
  await db.query(`delete from wcpd_online_presence where last_seen < now() - ($1::int * interval '1 second')`, [ttlSec])
}
async function beatOnline(db, userId, body = {}) {
  const clientId = sanitizeClientId(body.clientId)
  if (!userId || !clientId) return null
  await db.query(`insert into wcpd_online_presence(user_id, client_id, path, room_key, last_seen)
    values ($1,$2,$3,$4,now())
    on conflict (user_id, client_id) do update set path=excluded.path, room_key=excluded.room_key, last_seen=now()`,
    [String(userId), clientId, sanitizePath(body.path), sanitizeRoomKey(body.roomKey)])
  return { clientId }
}
async function leaveOnline(db, userId, body = {}) {
  if (!userId) return false
  const clientId = sanitizeClientId(body.clientId)
  if (clientId) await db.query(`delete from wcpd_online_presence where user_id=$1 and client_id=$2`, [String(userId), clientId])
  else await db.query(`delete from wcpd_online_presence where user_id=$1`, [String(userId)])
  return true
}
async function onlineSnapshot(db, ttlSec = ONLINE_TTL_SEC) {
  await pruneOnline(db, ttlSec)
  const count = await db.query(`select count(distinct user_id)::int as count from wcpd_online_presence
    where last_seen >= now() - ($1::int * interval '1 second')`, [ttlSec])
  let users
  try {
    users = await db.query(`with live as (
        select distinct on (user_id) user_id, path, room_key, last_seen
        from wcpd_online_presence
        where last_seen >= now() - ($1::int * interval '1 second')
        order by user_id, last_seen desc
      )
      select l.user_id, coalesce(u.name, l.user_id) as name, u.avatar, l.path, l.room_key, l.last_seen,
        (select count(*)::int from wcpd_online_presence p
          where p.user_id=l.user_id and p.last_seen >= now() - ($1::int * interval '1 second')) as tabs,
        (select coalesce(json_agg(json_build_object('path', p.path, 'room_key', p.room_key) order by p.last_seen desc), '[]'::json)
          from wcpd_online_presence p
          where p.user_id=l.user_id and p.last_seen >= now() - ($1::int * interval '1 second')) as places
      from live l left join wecom_users u on u.user_id=l.user_id
      order by l.last_seen desc, l.user_id limit 200`, [ttlSec])
  } catch (err) {
    if (err.code !== '42P01') throw err
    users = await db.query(`with live as (
        select distinct on (user_id) user_id, path, room_key, last_seen
        from wcpd_online_presence
        where last_seen >= now() - ($1::int * interval '1 second')
        order by user_id, last_seen desc
      )
      select l.user_id, l.user_id as name, null::text as avatar, l.path, l.room_key, l.last_seen,
        (select count(*)::int from wcpd_online_presence p
          where p.user_id=l.user_id and p.last_seen >= now() - ($1::int * interval '1 second')) as tabs,
        (select coalesce(json_agg(json_build_object('path', p.path, 'room_key', p.room_key) order by p.last_seen desc), '[]'::json)
          from wcpd_online_presence p
          where p.user_id=l.user_id and p.last_seen >= now() - ($1::int * interval '1 second')) as places
      from live l order by l.last_seen desc, l.user_id limit 200`, [ttlSec])
  }
  const liveCount = count.rows[0]?.count || 0
  await db.query(`insert into wcpd_online_peak(day, peak, updated_at)
    values ((now() at time zone '${TZ}')::date, $1, now())
    on conflict (day) do update set peak = greatest(wcpd_online_peak.peak, excluded.peak), updated_at=now()`, [liveCount])
  const peak = await db.query(`select peak from wcpd_online_peak where day=(now() at time zone '${TZ}')::date`)
  return { ttlSec, count: liveCount, peakToday: peak.rows[0]?.peak || liveCount, users: users.rows, updatedAt: new Date().toISOString() }
}
function sanitize(input) {
  if (!input || !ID.test(String(input.userId || '')) || !SOURCES.has(input.source) || !KINDS.has(input.kind)) return null
  if (!ID.test(String(input.action || ''))) return null
  const room = String(input.roomKey || '')
  if (room && !ID.test(room)) return null
  const key = String(input.eventKey || randomUUID())
  if (!/^[a-zA-Z0-9_.:@/-]{1,240}$/.test(key)) return null
  const outcome = input.outcome === 'error' ? 'error' : 'success'
  const code = String(input.errorCode || '')
  return { event_key: key, user_id: String(input.userId), source: input.source,
    kind: input.kind, action: input.action, room_key: room, outcome,
    error_code: outcome === 'error' && ERROR_CODE.test(code) ? code : null,
    duration_ms: Number.isFinite(input.durationMs) ? Math.max(0, Math.min(86400000, Math.round(input.durationMs))) : null,
    created_at: new Date().toISOString() }
}
function record(input) {
  const row = sanitize(input)
  if (!pool || !row) return false
  // Bounded, batched metadata writes never delay editing or MCP responses.
  if (queue.length >= 5000) { console.warn('[usage] queue full; event omitted'); return false }
  queue.push(row)
  return true
}
async function flush() {
  if (!pool || flushing || !queue.length) return flushing
  const batch = queue.splice(0, 500)
  flushing = pool.query(`insert into wcpd_usage_events
    (event_key,user_id,source,kind,action,room_key,outcome,error_code,duration_ms,created_at)
    select event_key,user_id,source,kind,action,room_key,outcome,error_code,duration_ms,created_at
    from jsonb_to_recordset($1::jsonb) as e(event_key text,user_id text,source text,kind text,action text,
      room_key text,outcome text,error_code text,duration_ms integer,created_at timestamptz)
    on conflict(event_key) do nothing`, [JSON.stringify(batch)])
    .catch(() => { queue.unshift(...batch.slice(0, Math.max(0, 5000 - queue.length))); console.warn('[usage] persistence delayed') })
    .finally(() => { flushing = null })
  return flushing
}
function operationSource(options = {}) {
  if (options.mcpRequest) return 'mcp'
  return ['socket', 'http', 'node-share'].includes(options.diagnosticSource) ? 'human' : 'unknown'
}
function recordOperation(event) {
  const op = event && event.operation
  if (!op) return false
  return record({ userId: op.actor_id, source: SOURCES.has(event.usageSource) ? event.usageSource : 'unknown',
    kind: 'edit', action: op.operation_type, roomKey: event.roomKey,
    eventKey: `edit:${event.roomKey}:${op.operation_id}`, outcome: 'success' })
}
async function start(db, operations) {
  if (starting) return starting
  starting = initialize(db).then(() => {
    pool = db
    operations.on('committed', recordOperation)
    timer = setInterval(flush, 1000); timer.unref()
    const retention = setInterval(() => {
      db.query(`delete from wcpd_usage_events where created_at < now() - interval '90 days'`)
        .catch(() => console.warn('[usage] retention cleanup delayed'))
      db.query(`delete from wcpd_online_presence where last_seen < now() - interval '1 day'`)
        .catch(() => console.warn('[usage] online presence cleanup delayed'))
    }, 3600000)
    retention.unref()
  }).catch(err => { starting = null; throw err })
  return starting
}
function validDate(value) {
  const text=String(value||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return null
  const d=new Date(text+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===text?text:null
}
function filters(params) {
  const days = Math.max(1, Math.min(90, Math.floor(Number(params.get('days')) || 30)))
  const source = SOURCES.has(params.get('source')) ? params.get('source') : ''
  const user = String(params.get('user') || '').slice(0, 160)
  const q = String(params.get('q') || '').trim().slice(0, 160)
  const asset = String(params.get('asset') || '').trim().slice(0, 160)
  const activeOnly = params.get('active') !== '0'
  const offset = Math.min(100000, Math.max(0, Math.floor(Number(params.get('offset')) || 0)))
  const pageSize = [20, 50, 100].includes(Number(params.get('pageSize'))) ? Number(params.get('pageSize')) : 100
  let startDate=validDate(params.get('start')),endDate=validDate(params.get('end'))
  if(!startDate||!endDate||startDate>endDate){startDate=null;endDate=null}
  if(startDate&&Date.parse(endDate)-Date.parse(startDate)>365*86400000)startDate=new Date(Date.parse(endDate)-365*86400000).toISOString().slice(0,10)
  const sort=Object.hasOwn(USER_SORTS,params.get('sort'))?params.get('sort'):'last_active'
  const order=params.get('order')==='asc'?'asc':'desc'
  return { days, source, user, q, qLike: likeEscape(q), asset, assetLike: likeEscape(asset), activeOnly, offset, pageSize, startDate, endDate, sort, order }
}
const USER_SORTS={name:'coalesce(u.name,i.user_id)',active_days:'coalesce(a.active_days,0)',human_activity:'coalesce(a.visits,0)+coalesce(a.human_edits,0)',mcp_activity:'coalesce(a.mcp_calls,0)+coalesce(a.mcp_edits,0)',last_active:'a.last_active'}
const USER_MATCH = `((
  $2::text <> '' and user_id = $2
) or (
  $2::text = '' and (
    $6::text = ''
    or user_id ilike '%' || $6 || '%' escape '\\'
    or user_id in (select user_id from wecom_users where name ilike '%' || $6 || '%' escape '\\' or user_id ilike '%' || $6 || '%' escape '\\')
  )
))`
const WHERE = `created_at >= (coalesce($4::date, (now() at time zone '${TZ}')::date - ($1::int - 1))::timestamp at time zone '${TZ}')
  and created_at < ((coalesce($5::date,(now() at time zone '${TZ}')::date)+1)::timestamp at time zone '${TZ}')
  and ${USER_MATCH} and ($3::text = '' or source = $3)
  and not (action = 'page.view' and room_key = '/admin/usage')`
const HISTORY = `select room_key,operation_id,actor_id,operation_type,created_at from room_operations
  union select room_key,operation_id,actor_id,operation_type,created_at from room_operations_archive`
async function historyMetadata(db){
  if (historyCache && Date.now() - historyCache.at < 60000) return historyCache.value
  try{
    const r=await db.query(`select
      ((select count(*) from room_operations) + (select count(*) from room_operations_archive))::int as count,
      (select min(created_at) from (select min(created_at) as created_at from room_operations union all select min(created_at) from room_operations_archive) s) as earliest,
      (select max(created_at) from (select max(created_at) as created_at from room_operations union all select max(created_at) from room_operations_archive) s) as latest`)
    const value={available:true,...r.rows[0],source:'operation_log',attribution:'unknown'}
    historyCache={at:Date.now(),value}
    return value
  } catch(e){
    if(e.code==='42P01')return {available:false,count:0,source:'operation_log',attribution:'unknown'}
    throw e
  }
}
async function report(db, params) {
  const f = filters(params), args = [f.days, f.user, f.source, f.startDate, f.endDate, f.qLike]
  const [summary, daily, users, actions, state, hourly, userCount, topUsers, assets, history, errorCodes] = await Promise.all([
    db.query(`select count(*) filter(where kind='visit' and source='human')::int as visits,
      count(*) filter(where kind='visit' and source='human' and action='page.view')::int as page_visits,
      count(*) filter(where kind='visit' and source='human' and action='map.open')::int as map_visits,
      count(*) filter(where kind='edit' and source='human')::int as human_edits,
      count(*) filter(where kind='edit' and source='mcp')::int as mcp_edits,
      count(*) filter(where kind='edit' and source='unknown')::int as unknown_edits,
      count(*) filter(where kind='tool' and source='mcp')::int as mcp_calls,
      count(*) filter(where kind='tool' and source='mcp' and outcome='error')::int as tool_errors,
      count(distinct user_id) filter(where source='human')::int as human_users,
      count(distinct user_id) filter(where source='mcp')::int as mcp_users
      from wcpd_usage_events where ${WHERE}`, args),
    db.query(`select to_char(created_at at time zone '${TZ}','YYYY-MM-DD') as day,
      count(distinct user_id) filter(where source='human')::int as human_users,
      count(*) filter(where kind='visit' and source='human')::int as visits,
      count(*) filter(where kind='visit' and source='human' and action='page.view')::int as page_visits,
      count(*) filter(where kind='visit' and source='human' and action='map.open')::int as map_visits,
      count(*) filter(where kind='edit' and source='human')::int as human_edits,
      count(*) filter(where kind='edit' and source='mcp')::int as mcp_edits,
      count(*) filter(where kind='tool' and source='mcp')::int as mcp_calls,
      count(*) filter(where source='human')::int as human_events,
      count(*) filter(where source='mcp')::int as mcp_events,
      count(*) filter(where source='unknown')::int as unknown_events
      from wcpd_usage_events where ${WHERE} group by 1 order by 1`, args),
    db.query(`with activity as (select user_id,
      count(distinct (created_at at time zone '${TZ}')::date) filter(where source='human')::int as active_days,
      count(*) filter(where kind='visit' and source='human')::int as visits,
      count(*) filter(where kind='edit' and source='human')::int as human_edits,
      count(*) filter(where kind='edit' and source='mcp')::int as mcp_edits,
      count(*) filter(where kind='tool' and source='mcp')::int as mcp_calls,
      max(created_at) as last_active from wcpd_usage_events where ${WHERE} group by user_id),
      identities as (select user_id from wecom_users union select user_id from activity)
      select i.user_id,coalesce(u.name,i.user_id) as name,u.avatar,a.active_days,a.visits,a.human_edits,a.mcp_edits,a.mcp_calls,a.last_active
      from identities i left join wecom_users u on u.user_id=i.user_id left join activity a on a.user_id=i.user_id
      where (($2::text<>'' and i.user_id=$2) or ($2::text='' and ($6::text='' or i.user_id ilike '%'||$6||'%' escape '\\' or coalesce(u.name,'') ilike '%'||$6||'%' escape '\\')))
        and ($9::boolean = false or a.last_active is not null)
      order by ${USER_SORTS[f.sort]} ${f.order} nulls last,i.user_id limit $8 offset $7`, args.concat(f.offset, f.pageSize, f.activeOnly)),
    db.query(`select source,kind,action,count(*)::int as count,
      count(*) filter(where outcome='error')::int as errors,
      round(avg(duration_ms))::int as average_ms
      from wcpd_usage_events where ${WHERE} group by source,kind,action order by count(*) desc limit 50`, args),
    db.query(`select started_at,to_char(now() at time zone '${TZ}','YYYY-MM-DD') as today from wcpd_usage_state where id=true`),
    db.query(`select to_char(created_at at time zone '${TZ}','YYYY-MM-DD') as day,
      extract(isodow from created_at at time zone '${TZ}')::int as weekday,
      extract(hour from created_at at time zone '${TZ}')::int as hour,
      count(*) filter(where source='human')::int as human,
      count(*) filter(where source='mcp')::int as mcp,
      count(*) filter(where source='unknown')::int as unknown,
      count(*)::int as total from wcpd_usage_events where ${WHERE}
      group by 1,2,3 order by 1,3`, args),
    db.query(`with identities as (select user_id from wecom_users
      union select user_id from wcpd_usage_events where ${WHERE})
      select count(*)::int as total from identities i left join wecom_users u on u.user_id=i.user_id
      left join (select user_id, max(created_at) as last_active from wcpd_usage_events where ${WHERE} group by user_id) a on a.user_id=i.user_id
      where (($2::text<>'' and i.user_id=$2) or ($2::text='' and ($6::text='' or i.user_id ilike '%'||$6||'%' escape '\\' or coalesce(u.name,'') ilike '%'||$6||'%' escape '\\')))
        and ($7::boolean = false or a.last_active is not null)`, args.concat(f.activeOnly)),
    db.query(`with ranked as (select user_id,count(*) filter(where source='human' and kind in ('visit','edit'))::int as activity_count,
      count(distinct (created_at at time zone '${TZ}')::date) filter(where source='human')::int as active_days,
      count(*) filter(where kind='visit' and source='human')::int as visits,count(*) filter(where kind='edit' and source='human')::int as human_edits,
      count(*) filter(where kind='tool' and source='mcp')::int as mcp_calls,count(*) filter(where kind='edit' and source='mcp')::int as mcp_edits,max(created_at) as last_active
      from wcpd_usage_events where ${WHERE} group by user_id having count(*) filter(where source='human' and kind in ('visit','edit'))>0)
      select a.*,coalesce(u.name,a.user_id) as name,u.avatar from ranked a left join wecom_users u on u.user_id=a.user_id
      order by a.activity_count desc,a.user_id limit 10`,args),
    db.query(`with ranked as (select room_key,count(*)::int as events,
      count(*) filter(where kind='visit' and source='human')::int as visits,
      count(*) filter(where kind='edit' and source='human')::int as human_edits,
      count(*) filter(where kind='tool' and source='mcp')::int as mcp_calls,
      count(*) filter(where kind='edit' and source='mcp')::int as mcp_edits,
      count(distinct user_id)::int as users,max(created_at) as last_active
      from wcpd_usage_events where ${WHERE} and room_key<>'' and room_key not like '/%' group by room_key)
      select a.*,coalesce(r.title,a.room_key) as title from ranked a left join rooms r on r.room_key=a.room_key
      where ($7::text='' or coalesce(r.title,a.room_key) ilike '%'||$7||'%' escape '\\' or a.room_key ilike '%'||$7||'%' escape '\\')
      order by a.events desc,a.room_key limit 50`, args.concat(f.assetLike)),
    historyMetadata(db),
    db.query(`select source,kind,action,coalesce(error_code,'UNRECORDED') as code,count(*)::int as count
      from wcpd_usage_events where ${WHERE} and outcome='error'
      group by 1,2,3,4 order by count(*) desc limit 200`, args)
  ])
  const codesByAction = new Map()
  for (const r of errorCodes.rows) {
    const key = `${r.source}\u0000${r.kind}\u0000${r.action}`
    if (!codesByAction.has(key)) codesByAction.set(key, [])
    codesByAction.get(key).push({ code: r.code, count: r.count })
  }
  const actionRows = actions.rows.map(r => ({ ...r, error_codes: codesByAction.get(`${r.source}\u0000${r.kind}\u0000${r.action}`) || [] }))
  return { ...f, timezone: TZ, startedAt: state.rows[0]?.started_at, today: state.rows[0]?.today,
    summary: summary.rows[0], daily: daily.rows, users: users.rows, usersTotal: userCount.rows[0]?.total || 0,
    actions: actionRows, hourly: hourly.rows, topUsers:topUsers.rows, assets:assets.rows, history, dataSource:'recorded_events' }
}
async function timeline(db, params) {
  const f = filters(params), args = [f.days, f.user, f.source, f.startDate, f.endDate, f.qLike]
  const action = String(params.get('action') || '').slice(0, 160), room = String(params.get('room') || '').slice(0,160)
  const result = await db.query(`select e.user_id,coalesce(u.name,e.user_id) as user_name,e.source,e.kind,e.action,
    e.room_key,coalesce(r.title, case when e.room_key like '/%' then e.room_key end) as map_title,e.outcome,e.error_code,e.duration_ms,e.created_at,e.action as event_action
    from (select * from wcpd_usage_events where ${WHERE} and ($8::text='' or action=$8) and ($9::text='' or room_key=$9) order by created_at desc,event_key desc limit 51 offset $7) e
    left join wecom_users u on u.user_id=e.user_id left join rooms r on r.room_key=e.room_key
    order by e.created_at desc,e.event_key desc`, args.concat(f.offset, action, room))
  return { ...f, action, items: result.rows.slice(0, 50), hasMore: result.rows.length > 50 }
}
async function historyTimeline(db,params){
  const f=filters(params),metadata=await historyMetadata(db)
  if(!metadata.available)return {...f,metadata,items:[],hasMore:false}
  const all=params.get('all')==='1', action=String(params.get('action')||'').slice(0,160), room=String(params.get('room')||'').slice(0,160)
  const args=[f.user,f.startDate,f.endDate,f.days,all,f.offset,action,room,f.qLike]
  const r=await db.query(`with retained as (${HISTORY})
    select o.actor_id as user_id,coalesce(u.name,nullif(o.actor_id,''),'未知账号') as user_name,'unknown' as source,
      'edit' as kind,o.operation_type as action,o.room_key,coalesce(r.title,o.room_key) as map_title,
      'success' as outcome,o.created_at,o.operation_id,'operation_log' as evidence
    from retained o left join wecom_users u on u.user_id=o.actor_id left join rooms r on r.room_key=o.room_key
    where (($1::text<>'' and o.actor_id=$1) or ($1::text='' and ($9::text='' or o.actor_id ilike '%'||$9||'%' escape '\\' or coalesce(u.name,'') ilike '%'||$9||'%' escape '\\')))
      and ($7::text='' or o.operation_type=$7) and ($8::text='' or o.room_key=$8)
      and ($5::boolean or (o.created_at >= (coalesce($2::date,(now() at time zone '${TZ}')::date-($4::int-1))::timestamp at time zone '${TZ}')
      and o.created_at < ((coalesce($3::date,(now() at time zone '${TZ}')::date)+1)::timestamp at time zone '${TZ}')))
    order by o.created_at desc,o.room_key,o.operation_id limit 51 offset $6`,args)
  return {...f,metadata,all,items:r.rows.slice(0,50),hasMore:r.rows.length>50}
}
async function handleApi(req, res, pathname, deps) {
  if (!ONLINE_PATHS.has(pathname)) return false
  const { sendJson, readBody, db, roomAcl } = deps
  const reply = (code, body) => { sendJson(res, code, body); return true }
  const user = req.authUser
  if (pathname.startsWith('/api/admin/')) {
    if (!user?.id || user.service || user.mcp || req.verifiedMcpSource || !roomAcl.isSuperAdminUser(user)) return reply(403, { code: 'FORBIDDEN' })
    if (req.method !== 'GET') return reply(405, { code: 'METHOD_NOT_ALLOWED' })
    if (pathname.endsWith('/online')) return reply(200, { ok: true, ...(await onlineSnapshot(db)) })
    await flush()
    const params = new URL(req.url, 'http://localhost').searchParams
    const data = pathname.endsWith('/history') ? await historyTimeline(db,params) : pathname.endsWith('/events') ? await timeline(db, params) : await report(db, params)
    return reply(200, { ok: true, ...data })
  }
  if (req.method !== 'POST') return reply(405, { code: 'METHOD_NOT_ALLOWED' })
  if (!user?.id) return reply(401, { code: 'UNAUTHORIZED' })
  if (pathname === '/api/usage/heartbeat' || pathname === '/api/usage/leave') {
    if (user.service || user.mcp || req.verifiedMcpSource) return reply(403, { code: 'HUMAN_SESSION_REQUIRED' })
    const body = await readBody(req)
    if (pathname.endsWith('/leave')) {
      await leaveOnline(db, user.id, body || {})
      return reply(202, { ok: true })
    }
    const accepted = await beatOnline(db, user.id, body || {})
    if (!accepted) return reply(400, { code: 'BAD_HEARTBEAT' })
    return reply(202, { ok: true, accepted: true })
  }
  if (pathname.endsWith('/mcp')) {
    if (!req.verifiedMcpSource) return reply(403, { code: 'MCP_SOURCE_REQUIRED' })
    const body = await readBody(req)
    if (!Array.isArray(body.events) || body.events.length > 100) return reply(400, { code: 'BAD_USAGE_EVENTS' })
    let accepted = 0
    for (const event of body.events) {
      if (!event || !UUID.test(String(event.id || '')) || !ID.test(String(event.tool || ''))) continue
      if (record({ userId: user.id, source: 'mcp', kind: 'tool', action: event.tool,
        roomKey: event.roomKey, eventKey: 'tool:' + event.id, outcome: event.outcome,
        errorCode: event.errorCode, durationMs: event.durationMs })) accepted++
    }
    return reply(202, { accepted })
  }
  if (user.service || user.mcp || req.verifiedMcpSource) return reply(403, { code: 'HUMAN_SESSION_REQUIRED' })
  const body = await readBody(req)
  if (pathname === '/api/usage/page') {
    if (!UUID.test(String(body.pageId || ''))) return reply(400, { code: 'BAD_PAGE_VIEW' })
    const path = sanitizePath(body.path)
    if (SKIP_PAGE_PATHS.has(path)) return reply(202, { accepted: false, skipped: 'admin_usage' })
    const stamp = `${user.id}\0${path}`
    const now = Date.now()
    if ((recentPageViews.get(stamp) || 0) > now - PAGE_VIEW_GAP_MS) return reply(202, { accepted: false, skipped: 'duplicate' })
    recentPageViews.set(stamp, now)
    const accepted = record({ userId: user.id, source: 'human', kind: 'visit', action: 'page.view',
      roomKey: path, eventKey: `page:${user.id}:${body.pageId}` })
    return reply(202, { accepted })
  }
  if (!UUID.test(String(body.visitId || '')) || !ID.test(String(body.roomKey || ''))) return reply(400, { code: 'BAD_VISIT' })
  await roomAcl.assertRoomAccess(db, req, body.roomKey, 'view')
  const accepted = record({ userId: user.id, source: 'human', kind: 'visit', action: 'map.open',
    roomKey: body.roomKey, eventKey: `visit:${user.id}:${body.visitId}` })
  return reply(202, { accepted })
}
module.exports = { initialize, sanitize, record, flush, operationSource, recordOperation, start, filters, report, timeline, historyTimeline, historyMetadata, handleApi, ONLINE_TTL_SEC, sanitizeClientId, sanitizePath, sanitizeRoomKey, likeEscape, beatOnline, leaveOnline, onlineSnapshot }
