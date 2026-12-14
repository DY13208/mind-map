// 侧边栏菜单定义：key 必须与后端 simple-mind-map/bin/menuKeys.js 保持一致。
// 新增/删除菜单时两处一起改，否则配置项会失效（前端不认的 key 后端也不会接受）。
export const MENU_GROUPS = [
  {
    key: 'files',
    label: '文件',
    items: [
      { key: 'recent', label: '最近', icon: 'el-icon-time', path: '/files/recent' },
      { key: 'maps', label: '脑图', icon: 'el-icon-files', path: '/files' },
      { key: 'favorites', label: '收藏', icon: 'el-icon-star-off', path: '/files/favorites' },
      { key: 'shared', label: '共享', icon: 'el-icon-user', path: '/files/shared' },
      { key: 'trash', label: '回收站', icon: 'el-icon-delete', path: '/files/trash' }
    ]
  },
  {
    key: 'spaces',
    label: '空间',
    items: [
      { key: 'teams', label: '我的团队', icon: 'el-icon-office-building', path: '/spaces' },
      { key: 'sop', label: 'SOP台账', icon: 'el-icon-notebook-2', path: '/sop' },
      { key: 'kb', label: '文件知识库', icon: 'el-icon-collection', path: '/kb', requiresKb: true }
    ]
  },
  {
    key: 'tools',
    label: '工具',
    items: [
      { key: 'usage', label: '使用统计', icon: 'el-icon-data-analysis', path: '/admin/usage', adminOnly: true },
      { key: 'wb', label: 'WB 信息', icon: 'el-icon-connection', path: '/admin/workbuddy', adminOnly: true, testid: 'nav-workbuddy' },
      { key: 'ai', label: 'AI 工具', icon: 'el-icon-magic-stick', path: '/ai-tools', testid: 'nav-ai-tools' },
      { key: 'mcp', label: 'MCP 接入', icon: 'el-icon-connection', path: '/mcp-access' },
      {
        key: 'cognee',
        path: '/cognee',
        label: 'Cognee',
        icon: 'el-icon-search',
        href: 'https://xx.stillgroup.net:3030/dashboard',
        title: 'Cognee 知识图谱（新标签页打开）'
      }
    ]
  },
  {
    key: 'admin',
    label: '管理',
    items: [
      { key: 'menus', label: '菜单权限', icon: 'el-icon-setting', path: '/admin/menus', adminOnly: true }
    ]
  }
]

export const MENU_KEYS = MENU_GROUPS.reduce(
  (keys, group) => keys.concat(group.items.map(item => item.key)),
  []
)

// 判定规则集中在这里，模板只负责渲染。
// menus 为 null（老后端没返回）时按"全部可见"兜底，保证前后端可以分别上线。
export function isMenuItemVisible(item, { menus, isAdmin, kbEnabled } = {}) {
  if (!item) return false
  if (item.adminOnly) return Boolean(isAdmin)
  if (item.requiresKb && !kbEnabled) return false
  if (isAdmin || !Array.isArray(menus)) return true
  return menus.includes(item.key)
}

const menuItems = MENU_GROUPS.reduce((items, group) => items.concat(group.items), [])

function menuForPath(path) {
  const value = String(path || '').toLowerCase().replace(/\/+$/, '').replace(/^\/my-maps(?=\/|$)/, '/files')
  if (value.startsWith('/files/folder/')) return menuItems.find(item => item.key === 'maps')
  if (value.startsWith('/spaces/')) return menuItems.find(item => item.key === 'teams')
  if (value.startsWith('/kb/') && !value.startsWith('/kb/s/')) return menuItems.find(item => item.key === 'kb')
  return menuItems.find(item => item.path === value)
}

export function menuKeyForPath(path) {
  const item = menuForPath(path)
  return item ? item.key : ''
}

export function canOpenMenuPath(path, profile, kbEnabled = true) {
  const item = menuForPath(path)
  return !item || isMenuItemVisible(item, {
    menus: profile && profile.menus,
    isAdmin: Boolean(profile && profile.superAdmin),
    kbEnabled
  })
}
