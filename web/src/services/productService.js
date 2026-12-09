import { getCurrentUser, setCurrentUser } from '../utils/auth'
import { productRequest } from './productHttp'

export default {
  backendStatus: 'REAL',
  getMcpConfig: () => productRequest('/api/mcp-config'),
  setAdminViewMode: async enabled => {
    const result = await productRequest('/api/auth/admin-view-mode', {
      method: 'POST', body: JSON.stringify({ enabled })
    })
    setCurrentUser(result.user)
    return result.user
  },
  getMyActivity: (days = 371) =>
    productRequest('/api/users/me/activity?days=' + encodeURIComponent(days)),
  getProfile: async ({ refresh = false } = {}) => {
    // 个人页重新确认服务端身份，避免沿用登录时缓存的管理员资格。
    if (refresh) {
      const result = await productRequest('/api/auth/me')
      setCurrentUser(result.user || null)
    }
    const user = getCurrentUser()
    if (!user || !user.id) {
      const err = new Error('请先使用企业微信登录')
      err.code = 'unauthorized'
      throw err
    }
    return {
      id: user.id,
      name: user.name || user.id,
      avatar: user.avatar || '',
      superAdmin: user.superAdmin === true,
      adminViewMode: user.adminViewMode === true,
      menus: Array.isArray(user.menus) ? user.menus : null,
      canAdminMenus: user.canAdminMenus === true
    }
  }
}
