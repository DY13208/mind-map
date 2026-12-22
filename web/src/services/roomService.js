import { getCurrentUser } from '../utils/auth'
import { productRequest } from './productHttp'
import { userMessageFromError } from './apiError'
import { C3_SERVICE_STATUS_MATRIX } from './serviceStatus'
import {
  folderIdForApi,
  normalizeFolderId,
  normalizeRoomDto
} from './roomDto'
import { validName } from './mockStore'

function wrapList(list, extra = {}) {
  const rows = list || []
  return {
    list: rows,
    relatedFolders: extra.relatedFolders || [],
    total: extra.total != null ? extra.total : rows.length,
    limit: extra.limit != null ? extra.limit : rows.length,
    offset: extra.offset != null ? extra.offset : 0,
    nextCursor: extra.nextCursor || null
  }
}

function currentUserId() {
  const user = getCurrentUser()
  return (user && user.id) || ''
}

function toRoomDto(item, extras = {}) {
  return normalizeRoomDto(item, { currentUserId: currentUserId(), ...extras })
}

function listPath(filters = {}) {
  if (filters.trash) return '/api/files/trash'
  if (filters.favorite) return '/api/files/favorites'
  if (filters.recent) return '/api/files/recent'
  return '/api/files'
}

async function listRealRooms(filters = {}) {
  const params = new URLSearchParams()
  if (filters.q || filters.search) params.set('q', filters.q || filters.search)
  if (filters.folderId !== undefined) {
    const id = normalizeFolderId(filters.folderId)
    if (id) params.set('folderId', id)
    else params.set('folderId', 'root')
  }
  if (filters.sort) params.set('sort', filters.sort)
  if (filters.order) params.set('order', filters.order)
  if (filters.limit != null) params.set('limit', String(filters.limit))
  if (filters.offset != null) params.set('offset', String(filters.offset))
  if (filters.cursor) params.set('cursor', filters.cursor)
  if (filters.related) {
    params.set('scope', 'related')
    params.set('relatedFolder', filters.related)
  }
  if (filters.shared) params.set('shared', '1')
  const query = params.toString()
  const data = await productRequest(`${listPath(filters)}${query ? `?${query}` : ''}`)
  const foldersById = filters.foldersById || {}
  let list = (data.list || []).map(item =>
    toRoomDto(item, {
      folderName: item.folderId
        ? (foldersById[item.folderId] && foldersById[item.folderId].name) || ''
        : '根目录'
    })
  )
  if (filters.role) {
    const want = String(filters.role).toLowerCase()
    list = list.filter(room => room.role === want)
  }
  return wrapList(list, data)
}

async function getRoom(roomKey) {
  try {
    const data = await productRequest(
      `/api/files/${encodeURIComponent(roomKey)}/info`
    )
    return toRoomDto(data.file || data.room || data)
  } catch (error) {
    error.message = userMessageFromError(error)
    throw error
  }
}

export default {
  backendStatus: C3_SERVICE_STATUS_MATRIX.Room,
  listRooms: async (filters = {}) => {
    try {
      return await listRealRooms(filters)
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  getRoom,
  getRoomInfo: getRoom,
  createRoom: async (title, folderId = null) => {
    try {
      const data = await productRequest('/api/files', {
        method: 'POST',
        body: JSON.stringify({
          title: validName(title),
          folderId: normalizeFolderId(folderId)
        })
      })
      const created = data.room || data.file
      if (!created || !created.roomKey) {
        throw new Error('创建脑图未返回 roomKey')
      }
      return toRoomDto(created)
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  renameRoom: async (roomKey, title) => {
    try {
      const data = await productRequest(
        `/api/files/${encodeURIComponent(roomKey)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ title: validName(title) })
        }
      )
      return toRoomDto(data.file || data.room || data)
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  moveRoom: async (roomKey, folderId) => {
    try {
      const data = await productRequest(
        `/api/files/${encodeURIComponent(roomKey)}/move`,
        {
          method: 'POST',
          body: JSON.stringify({ folderId: folderIdForApi(folderId) })
        }
      )
      return toRoomDto(data.file || data.room || data)
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  markOpened: async roomKey => {
    try {
      const data = await productRequest(
        `/api/files/${encodeURIComponent(roomKey)}/open`,
        { method: 'POST' }
      )
      return toRoomDto(data.file || data.room || data)
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  deleteRoom: async roomKey => {
    try {
      const data = await productRequest(
        `/api/files/${encodeURIComponent(roomKey)}/trash`,
        { method: 'POST' }
      )
      return toRoomDto(data.file || data.room || data)
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  restoreRoom: async roomKey => {
    try {
      const data = await productRequest(
        `/api/files/${encodeURIComponent(roomKey)}/restore`,
        { method: 'POST' }
      )
      return toRoomDto(data.file || data.room || data)
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  permanentDelete: async roomKey => {
    try {
      await productRequest(
        `/api/files/${encodeURIComponent(roomKey)}/permanent`,
        { method: 'DELETE' }
      )
      return { ok: true }
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  toggleFavorite: async roomKey => {
    try {
      const current = await getRoom(roomKey)
      const data = await productRequest(
        `/api/files/${encodeURIComponent(roomKey)}/favorite`,
        { method: current.favorite ? 'DELETE' : 'POST' }
      )
      return toRoomDto(data.file || data.room || { ...current, favorite: !current.favorite })
    } catch (error) {
      error.message = userMessageFromError(error)
      throw error
    }
  },
  getCardPreview: async (roomKey, options = {}) => {
    try {
      const data = await productRequest(
        `/api/files/${encodeURIComponent(roomKey)}/card-preview`, options
      )
      return (data && data.preview) || data || null
    } catch (error) {
      if (error && error.name === 'AbortError') throw error
      error.message = userMessageFromError(error)
      throw error
    }
  }
}
