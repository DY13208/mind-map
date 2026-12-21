import { checkLibreChatHealth, streamLibreChat } from './librechatChat'

/** @deprecated 仅兼容旧配置；执行统一走 AI 工具 */
export const AI_BACKEND_WORKBUDDY = 'workbuddy'
/** @deprecated 仅兼容旧配置；执行统一走 AI 工具 */
export const AI_BACKEND_XIAOCE = 'xiaoce'
/** @deprecated 旧通道名，执行已改走 AI 工具 */
export const AI_BACKEND_OPENCLAW = 'openclaw'
export const AI_BACKEND_LIBRECHAT = 'librechat'

/**
 * 统一归一化为 AI 工具。
 * OpenClaw / WorkBuddy / 小策执行路径不再作为脑图运行通道。
 */
export function normalizeAiBackend(_raw) {
  return AI_BACKEND_LIBRECHAT
}

export function getAiBackend() {
  return AI_BACKEND_LIBRECHAT
}

export function isXiaoceBackend() {
  return false
}

export function isOpenclawBackend() {
  return false
}

export function aiBackendLabel(_backend) {
  return 'AI 工具'
}

/**
 * Unified readiness check. Always returns `{ ok, backend, ... }`.
 */
export async function checkAiBackend(_backend) {
  const h = await checkLibreChatHealth()
  return {
    ok: !!(h && h.ok),
    backend: AI_BACKEND_LIBRECHAT,
    status: h && h.status,
    error: h && h.message
  }
}

export async function fetchAiModels(_backend) {
  return [
    { id: 'deepseek-flash', name: 'deepseek-flash', custom: true },
    { id: 'deepseek-v4-pro', name: 'deepseek-v4-pro', custom: true }
  ]
}

export function streamChat(options = {}) {
  return streamLibreChat(options)
}

// Prefer checkAiBackend for new code. Alias keeps SOP / toolbar working.
export const checkWorkbuddy = checkAiBackend

// 保留旧导出，避免零散 import 报错；执行不再走这些实现。
export {
  getWorkbuddyConfig,
  fetchWorkbuddyModels,
  WORKBUDDY_CUSTOM_MODEL_HINTS,
  checkWorkbuddy as checkWorkbuddyRaw
} from './workbuddyChat'
export {
  getXiaoceConfig,
  fetchXiaoceModels,
  fetchXiaoceOrganizations,
  fetchXiaoceAgents,
  checkXiaoce
} from './xiaoceChat'
export {
  getOpenclawConfig,
  checkOpenclawHealth,
  listOpenclawModels,
  saveOpenclawConfig
} from './openclawChat'
