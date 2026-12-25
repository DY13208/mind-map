/* eslint-env node */
// 超级管理员的「按用户配置侧边栏菜单」接口。
// 仅 MIND_MAP_SUPER_ADMIN_IDS 里的超管可访问；超管自身不可被配置（永远全量可见）。

const {
  USER_MENU_KEYS,
  MENU_GROUPS,
  computeMenus,
  normalizeMenusInput
} = require('./menuKeys')

const MATRIX_PATH = '/api/admin/menu-matrix'
const USER_MENUS_PATH = /^\/api\/admin\/users\/([^/]+)\/menus(\/reset)?$/

function decodeUserId(raw) {
  try {
    return decodeURIComponent(String(raw || ''))
  } catch (err) {
    return ''
  }
}

async function readOverrides(db, userIds) {
  if (!userIds.length) return new Map()
  const result = await db.query(
    `select user_id, menu_key, visible from user_menu_overrides where user_id = any($1::text[])`,
    [userIds]
  )
  const byUser = new Map()
  for (const row of result.rows) {
    if (!byUser.has(row.user_id)) byUser.set(row.user_id, {})
    byUser.get(row.user_id)[row.menu_key] = row.visible === true
  }
  return byUser
}

function viewUser(row, overrides, isSuperAdminUser) {
  const superAdmin = isSuperAdminUser({ id: row.user_id, wecomUserId: row.wecom_userid })
  if (superAdmin) overrides = {}
  return {
    userId: row.user_id,
    wecomUserId: row.wecom_userid || '',
    name: row.name || '',
    position: row.position || '',
    superAdmin,
    menus: computeMenus({ superAdmin, overrides }),
    overrides,
    overridden: Object.keys(overrides).length > 0
  }
}

// Keep the directory's pinyin boundaries and paging in the same database order.
const PINYIN_BOUNDS = [
  ['A', '阿'], ['B', '八'], ['C', '嚓'], ['D', '哒'], ['E', '妸'], ['F', '发'],
  ['G', '旮'], ['H', '哈'], ['J', '讥'], ['K', '咔'], ['L', '垃'], ['M', '妈'],
  ['N', '拿'], ['O', '噢'], ['P', '趴'], ['Q', '七'], ['R', '呥'], ['S', '仨'],
  ['T', '他'], ['W', '哇'], ['X', '夕'], ['Y', '丫'], ['Z', '匝']
]
const initialSql = `case
  when first_char ~ '^[A-Za-z]$' then upper(first_char)
  when first_char !~ '^[一-鿿]$' then '~'
  ${PINYIN_BOUNDS.slice().reverse().map(([letter, start]) =>
    `when first_char collate "zh-x-icu" >= '${start}' then '${letter}'`).join('\n  ')}
  else '~' end`

async function directoryPage(db, params) {
  const firstPage = params[3] === 0
  const result = await db.query(`
    with directory as (
      select user_id, wecom_userid, name, position, ${initialSql} as initial
      from (
        select user_id, wecom_userid, name, position,
          left(trim(coalesce(nullif(name, ''), user_id)), 1) collate "C" as first_char
        from wecom_users
        where ($1::text = '' or name ilike $2 or wecom_userid ilike $2 or user_id ilike $2)
      ) users
    ), paged as (
      select * from directory
      order by initial collate "C", name collate "zh-x-icu" nulls last, user_id
      limit $3 offset $4
    )
    select (select json_agg(paged) from paged) as items
    ${firstPage ? `, (select json_agg(counts order by initial collate "C") from (
      select initial, count(*)::int as count from directory group by initial
    ) counts) as initials` : ''}
  `, params)
  const { items, initials } = result.rows[0]
  return {
    rows: items || [],
    initials: firstPage ? (initials || []).map(({ initial, count }) =>
      ({ letter: initial === '~' ? '#' : initial, count })) : undefined
  }
}

async function listMatrix(db, searchParams, isSuperAdminUser) {
  const q = String(searchParams.get('q') || '').trim().slice(0, 100)
  const pageSize = Math.min(Math.max(Number(searchParams.get('pageSize')) || 20, 1), 100)
  const page = Math.max(Number(searchParams.get('page')) || 1, 1)
  const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`
  const params = [q, like, pageSize + 1, (page - 1) * pageSize]
  const result = searchParams.get('directory') === '1' ? await directoryPage(db, params) : await db.query(
    `select user_id, wecom_userid, name, position from wecom_users
      where ($1::text = '' or name ilike $2 or wecom_userid ilike $2 or user_id ilike $2)
      order by name nulls last, user_id
      limit $3 offset $4`,
    params
  )
  const rows = result.rows.slice(0, pageSize)
  const overrides = await readOverrides(db, rows.map(row => row.user_id))
  return {
    items: rows.map(row => viewUser(row, overrides.get(row.user_id) || {}, isSuperAdminUser)),
    page,
    pageSize,
    hasMore: result.rows.length > pageSize,
    initials: result.initials,
    groups: MENU_GROUPS,
    menuKeys: USER_MENU_KEYS
  }
}

async function getOne(db, userId, isSuperAdminUser) {
  const found = await db.query(
    `select user_id, wecom_userid, name, position from wecom_users where user_id = $1`,
    [userId]
  )
  if (!found.rows.length) return null
  const overrides = await readOverrides(db, [userId])
  return {
    ...viewUser(found.rows[0], overrides.get(userId) || {}, isSuperAdminUser),
    groups: MENU_GROUPS,
    menuKeys: USER_MENU_KEYS
  }
}

async function saveOne(db, userId, menus, actorId) {
  const keys = Object.keys(menus)
  const values = keys.map(key => menus[key])
  await db.query(
    `insert into user_menu_overrides (user_id, menu_key, visible, updated_by, updated_at)
     select $1::text, key, value, $3::text, now()
       from unnest($2::text[], $4::boolean[]) as input(key, value)
     on conflict (user_id, menu_key) do update
       set visible = excluded.visible, updated_by = excluded.updated_by, updated_at = now()`,
    [userId, keys, actorId || '', values]
  )
}

async function resetOne(db, userId) {
  await db.query('delete from user_menu_overrides where user_id = $1', [userId])
}

async function handleApi(req, res, pathname, deps) {
  const match = USER_MENUS_PATH.exec(pathname)
  if (pathname !== MATRIX_PATH && !match) return false

  const { db, isSuperAdminUser, readBody, sendJson } = deps
  const reply = (code, body) => {
    sendJson(res, code, body)
    return true
  }

  const user = req && req.authUser
  if (!user || !user.id || !isSuperAdminUser(user)) {
    return reply(403, { code: 'FORBIDDEN' })
  }

  try {
    if (pathname === MATRIX_PATH) {
      if (req.method !== 'GET') return reply(405, { code: 'METHOD_NOT_ALLOWED' })
      const params = new URL(req.url, 'http://localhost').searchParams
      return reply(200, { ok: true, ...(await listMatrix(db, params, isSuperAdminUser)) })
    }

    const userId = decodeUserId(match[1])
    const reset = Boolean(match[2])
    if (!userId) return reply(400, { code: 'BAD_USER' })

    if (reset) {
      if (req.method !== 'PUT' && req.method !== 'POST') return reply(405, { code: 'METHOD_NOT_ALLOWED' })
      const target = await getOne(db, userId, isSuperAdminUser)
      if (!target) return reply(404, { code: 'USER_NOT_FOUND' })
      if (target.superAdmin) {
        return reply(400, { code: 'TARGET_IS_SUPER_ADMIN' })
      }
      await resetOne(db, userId)
      return reply(200, { ok: true, ...(await getOne(db, userId, isSuperAdminUser)) })
    }

    if (req.method === 'GET') {
      const data = await getOne(db, userId, isSuperAdminUser)
      return data ? reply(200, { ok: true, ...data }) : reply(404, { code: 'USER_NOT_FOUND' })
    }
    if (req.method !== 'PUT') return reply(405, { code: 'METHOD_NOT_ALLOWED' })

    const body = await readBody(req)
    const normalized = normalizeMenusInput(body && body.menus)
    if (!normalized.ok) return reply(400, { code: normalized.error })

    const target = await getOne(db, userId, isSuperAdminUser)
    if (!target) return reply(404, { code: 'USER_NOT_FOUND' })
    if (target.superAdmin) {
      return reply(400, { code: 'TARGET_IS_SUPER_ADMIN' })
    }

    await saveOne(db, userId, normalized.menus, user.id)
    return reply(200, { ok: true, ...(await getOne(db, userId, isSuperAdminUser)) })
  } catch (err) {
    return reply(500, {
      code: 'MENU_STORE_ERROR',
      message: String((err && err.message) || err).slice(0, 200)
    })
  }
}

module.exports = {
  handleApi,
  listMatrix,
  getOne,
  saveOne,
  resetOne
}
