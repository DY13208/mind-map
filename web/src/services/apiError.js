const MESSAGES = {
  unauthorized: '请先使用企业微信登录',
  AUTH_TIMEOUT: '登录状态确认超时，请重试',
  FORBIDDEN: '没有权限执行该操作',
  SHARE_RECIPIENT_DENIED: '当前账号不是分享接收人，请切换到被指定的账号后重试',
  ROOM_NOT_FOUND: '找不到该脑图',
  FOLDER_NOT_FOUND: '找不到该文件夹',
  FOLDER_NOT_EMPTY: '该文件夹中还有脑图或子文件夹，请先移动内容后再删除。',
  FOLDER_CONTENTS_CHANGED: '文件夹内容已变化，请重新确认处理方式。',
  INVALID_MOVE: '无法移动到该位置',
  INVALID_FOLDER_NAME: '请输入有效的文件夹名称',
  FOLDER_NAME_CONFLICT: '已存在同名文件夹',
  HISTORY_REVISION_UNAVAILABLE: '该历史版本的资源已不可用',
  HISTORY_OPS_GAP: '该历史版本不完整，无法预览',
  HISTORY_REPLAY_FAILED: '该历史版本不完整，无法预览',
  HISTORY_REPLAY_UNSUPPORTED: '该历史版本加载失败',
  CHECKPOINT_CORRUPTED: '该历史版本加载失败',
  STALE_AFTER_VERSION_RESTORE: '脑图已恢复到新版本，本地未提交修改未自动合并',
  RESTORE_CONFLICT: '脑图已有更新，请刷新后再恢复',
  VERSION_CONFLICT: '脑图已有更新，请刷新后再恢复',
  VERSION_NOT_FOUND: '找不到该历史版本',
  ROOM_TRASHED: '该脑图已在回收站，无法打开',
  ROOM_NOT_TRASHED: '只能对回收站中的脑图执行该操作',
  TRASH_BACKEND_PENDING: '回收站尚未接入，暂不可删除真实脑图'
}

export function userMessageFromError(error) {
  if (!error) return '操作失败，请重试'
  const code = String(error.code || '')
  if (MESSAGES[code]) return MESSAGES[code]
  const status = Number(error.statusCode || error.status || 0)
  if (status === 401) return MESSAGES.unauthorized
  if (status === 403) return MESSAGES.FORBIDDEN
  const msg = String(error.message || '')
  if (
    error.name === 'ChunkLoadError' ||
    /Loading (?:CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module/i.test(
      msg
    )
  ) {
    return '页面资源已更新，正在刷新或请刷新后重试'
  }
  if (
    /Failed to fetch|NetworkError|Load failed|Network request failed|ERR_NETWORK/i.test(
      msg
    )
  ) {
    return '网络连接异常，请检查网络后重试'
  }
  return msg || '操作失败，请重试'
}

export function wrapHttpError(data, status) {
  const rawCode = String((data && (data.code || data.error)) || '')
  const err = new Error(
    (data && (data.error || data.message)) || 'request failed'
  )
  err.code = MESSAGES[rawCode] ? rawCode : (data && data.code) || (status === 401 ? 'unauthorized' : '')
  err.statusCode = status
  err.message = userMessageFromError(err)
  return err
}
