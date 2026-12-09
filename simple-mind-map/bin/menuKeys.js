/* eslint-env node */
// 侧边栏菜单键：用户级可见性配置的合法取值。
// 必须与前端 web/src/constants/menuDefs.js 保持一致（新增菜单两处一起改）。
// 说明：usage / wb 属于超管专属功能，不参与普通用户的可见性配置。

const USER_MENU_KEYS = [
  'recent',
  'maps',
  'favorites',
  'shared',
  'trash',
  'teams',
  'sop',
  'kb',
  'ai',
  'mcp',
  'cognee'
]

const ADMIN_ONLY_MENU_KEYS = ['usage', 'wb']

const MENU_GROUPS = [
  { key: 'files', label: '文件', menus: ['recent', 'maps', 'favorites', 'shared', 'trash'] },
  { key: 'spaces', label: '空间', menus: ['teams', 'sop', 'kb'] },
  { key: 'tools', label: '工具', menus: ['ai', 'mcp', 'cognee'] }
]

function isUserMenuKey(key) {
  return USER_MENU_KEYS.includes(String(key || ''))
}

// 有效菜单 = 超管看到全部；有覆盖取覆盖；没有覆盖默认全部可见。
// overrides 里只存显式配置过的项，缺省一律按「可见」处理。
function computeMenus({ superAdmin = false, overrides = null } = {}) {
  if (superAdmin) return USER_MENU_KEYS.concat(ADMIN_ONLY_MENU_KEYS)
  const map = overrides && typeof overrides === 'object' ? overrides : {}
  return USER_MENU_KEYS.filter(key => map[key] !== false)
}

// 校验写入体 { menus: { sop: false } }：只认已知 key、只认布尔值、不接受空对象。
function normalizeMenusInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'BAD_MENUS' }
  }
  const entries = Object.entries(input)
  if (!entries.length || entries.length > USER_MENU_KEYS.length) {
    return { ok: false, error: 'BAD_MENUS' }
  }
  const menus = {}
  for (const [key, value] of entries) {
    if (!isUserMenuKey(key)) return { ok: false, error: 'BAD_MENU_KEY' }
    if (typeof value !== 'boolean') return { ok: false, error: 'BAD_MENU_VALUE' }
    menus[key] = value
  }
  return { ok: true, menus }
}

module.exports = {
  USER_MENU_KEYS,
  ADMIN_ONLY_MENU_KEYS,
  MENU_GROUPS,
  isUserMenuKey,
  computeMenus,
  normalizeMenusInput
}
