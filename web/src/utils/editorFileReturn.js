import roomService from '@/services/roomService'
import { navigateToFileList } from './fileNavigation'

/** 按当前脑图归属返回，跨脑图时重新读取详情，临时请求失败不得被当作根目录。 */
export async function returnFromEditor(router, route, file, notify) {
  const query = (route && route.query) || {}
  const room = String(query.room || '')
  let metadata = file && String(file.roomKey || file.id || '') === room ? file : null
  if (!metadata && room) {
    try {
      metadata = await roomService.getRoomInfo(room)
    } catch (error) {
      const status = error && (error.statusCode || error.status)
      if (status !== 403 && status !== 404) throw error
    }
  }
  // 请求期间用户已经离开或切换脑图时，不再把新页面带回旧目录。
  if (router.currentRoute && router.currentRoute !== route &&
      router.currentRoute.fullPath !== route.fullPath) return false
  await navigateToFileList(router, { route, file: metadata, notify })
  return true
}
