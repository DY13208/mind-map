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
  getProfile: async () => {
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
      adminViewMode: user.adminViewMode === true
    }
  }
}
