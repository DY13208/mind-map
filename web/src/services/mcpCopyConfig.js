import { productRequest } from './productHttp'
// GET only restores an existing credential; POST is called by an explicit copy action.
export const restoreFileKbAccess = () => productRequest('/api/mcp-config/file-kb')
export const ensureFileKbAccess = () => productRequest('/api/mcp-config/file-kb', { method: 'POST' })
