#!/usr/bin/env node

import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { buildSopContext } from './sopContext.mjs'
import { readAttachmentKnowledge, searchAttachmentKnowledge } from './mcpAttachmentKnowledge.mjs'
import { registerLeaveTools, registerApprovalTools } from './leaveWorkflow/mcp.mjs'
import wecomDisk from './leaveWorkflow/wecomDisk.js'
import { registerHrmsTools } from './hrmsAgent/mcp.mjs'
import mcpUserToken from './mcpUserToken.js'
import oidcAccess from './oidcAccess.js'
import requestErrorLog from './requestErrorLog.js'
import {
  resolveAttachmentUploadInput,
  uploadAttachmentAndMountNode
} from './mcpAttachmentUpload.mjs'
import {
  createUploadTicket,
  getUploadTicket,
  saveTicketBytes,
  discardUploadTicket,
  MAX_UPLOAD_BYTES as MAX_TICKET_UPLOAD_BYTES
} from './mcpUploadTickets.mjs'
import {
  createAttachmentDownloadTicket,
  downloadPublicBase,
  handleAttachmentDownload
} from './mcpDownloadTickets.mjs'
import { deleteNodeAttachment } from './mcpAttachmentDelete.mjs'
import mcpSubmitGateModule from './mcpSubmitGate.js'
import mcpHyperlink from './mcpHyperlink.js'
import performanceDiagnosticsModule from './performanceDiagnostics.js'
import { createMcpHttpLifecycle, createMcpReadApi, installMcpToolDiagnostics } from './mcpHttpDiagnostics.mjs'
import { installMcpUsage, tagUsageError } from './mcpUsage.mjs'
import { buildErrorHint, errorHintText } from './mcpErrorHints.mjs'
import { looksLikeUid, normalizeSelector, recoverNodeNotFound } from './mcpSelector.mjs'
import { createMcpErrorLog } from './mcpErrorLog.mjs'
import { buildInstructions } from './mcpInstructions.mjs'
import { createMcpSessions } from './mcpSessions.mjs'
import { installCompactToolList, installMcpToolPolicy, parseToolsets } from './mcpToolPolicy.mjs'
import mcpWriteGuidance from './mcpWriteGuidance.js'
import nodeKnowledgeMount from './nodeKnowledgeMount.js'
import {
  addMapRef as addMapRefOp,
  updateMapRef as updateMapRefOp,
  removeMapRef as removeMapRefOp
} from './mcpMapRef.mjs'

const { bearerToken, verifyMcpUserToken, issueMcpUserToken } = mcpUserToken
const { resolveOidcUserId } = oidcAccess
const { createMcpSubmitGate } = mcpSubmitGateModule
const { hyperlinkFields } = mcpHyperlink
const { buildWriteGuidance, decorateBatchResult } = mcpWriteGuidance
const UPDATE_EXPECTED_HELP = '完整点号键，例如 {"uid":"目标UID","__fv.text":12}，不能写成 {"__fv":{"text":12}}。取自 query_nodes(include_write_hints=true) 的 items[i].write_hints.update.text/note/hyperlink，只合并所改字段组；hyperlink 与 hyperlinkTitle 共用 __fv.hyperlink。顶层 version 不能代替字段版本，示例数字不能复用。'
const mcpDiagnostics = performanceDiagnosticsModule
mcpDiagnostics.start()

const API = (process.env.MIND_MAP_API || 'http://127.0.0.1:1234').replace(
  /\/$/,
  ''
)
const MCP_PORT = Number(process.env.MCP_PORT || 3847)
const MCP_HOST = process.env.MCP_HOST || '0.0.0.0'
const MCP_TOKEN = process.env.MCP_TOKEN || ''
const mcpSubmitGate = createMcpSubmitGate()
// Collab V2 requireClientId rejects empty clientId on all writes; MCP tools
// historically only sent business fields. Stable per-process id keeps ops
// attributable without forcing every tool payload to pass clientId.
const MCP_CLIENT_ID =
  String(process.env.MCP_CLIENT_ID || '')
    .trim()
    .slice(0, 160) || `mcp-${randomUUID()}`

const logMcpError = createMcpErrorLog()

function ok(data) {
  const content = [{ type: 'text', text: JSON.stringify(data) }]
  if (data && data.download_url) {
    content.push({
      type: 'resource_link',
      uri: data.download_url,
      name: data.file_name || 'attachment',
      description: '短期有效的原文件下载地址',
      ...(data.mime_type ? { mimeType: data.mime_type } : {}),
      ...(data.size != null && Number.isFinite(Number(data.size)) && Number(data.size) >= 0
        ? { size: Number(data.size) }
        : {})
    })
  }
  return {
    content
  }
}

function batchFailureCode(data) {
  const items = Array.isArray(data && data.items) ? data.items : []
  const failed = items.find(item => item && item.status === 'failed' && item.code)
  const code = failed && typeof failed.code === 'string' ? failed.code : ''
  return /^[A-Z][A-Z0-9_]{1,79}$/.test(code) ? code : 'BATCH_FAILED'
}

function okWrite(data, context) {
  if (context) data = decorateBatchResult(data, context)
  if (data && data.outcome === 'all_failed') {
    const code = batchFailureCode(data)
    const payload = { ...data, ok: false, code }
    return tagUsageError({
      isError: true,
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      structuredContent: payload
    }, { code })
  }
  if (data && data.outcome === 'partial') {
    const items = Array.isArray(data.items) ? data.items : []
    const succeeded = Number.isFinite(Number(data.count))
      ? Number(data.count)
      : items.filter(item => item && item.status === 'applied').length
    const failed = Number.isFinite(Number(data.failed))
      ? Number(data.failed)
      : items.filter(item => item && item.status === 'failed').length
    const warnings = Array.isArray(data.warnings) ? data.warnings : []
    return ok({
      ...data,
      ok: false,
      warnings: [
        `部分成功：成功 ${succeeded} 项，失败 ${failed} 项。请逐项检查 items，不能按 items 条数当作全部成功。`,
        ...warnings
      ]
    })
  }
  return ok(data)
}

function fail(err, context) {
  const guidance = context && context.tool ? buildWriteGuidance(err, context) : null
  const hint = guidance || err.outcomeUnknown ? null : buildErrorHint(err, context || {})
  const result = {
    isError: true,
    content: [{
      type: 'text',
      text: (err.message || String(err)) + (guidance ? `\n${guidance.message}` : errorHintText(hint))
    }]
  }
  if (
    guidance || hint || err.operationId || err.details ||
    err.code === 'MCP_WRITE_BUSY' ||
    err.code === 'MCP_WRITE_QUEUE_TIMEOUT'
  ) {
    result.structuredContent = {
      code: err.code || 'MCP_WRITE_ERROR',
      statusCode: Number(err.statusCode || 0),
      ...(Number(err.retryAfterMs) > 0
        ? { retryAfterMs: Number(err.retryAfterMs) }
        : {}),
      ...(err.operationId ? { operation_id: err.operationId } : {}),
      ...(Number.isSafeInteger(Number(err.pinnedBaseVersion)) &&
      Number(err.pinnedBaseVersion) >= 0
        ? { base_revision: Number(err.pinnedBaseVersion) }
        : {}),
      ...(typeof err.writeSubmitted === 'boolean'
        ? { writeSubmitted: err.writeSubmitted }
        : {}),
      outcome: err.outcomeUnknown ? 'unknown' : 'rejected',
      outcomeUnknown: !!err.outcomeUnknown,
      ...(err.details ? { details: err.details } : {}),
      ...(guidance ? { guidance } : {}),
      ...(hint ? { hint } : {})
    }
  }
  return tagUsageError(result, err)
}

function jsonFail(err, fallbackCode, hint = buildErrorHint(err)) {
  return tagUsageError({
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          ok: false,
          code: err.code || fallbackCode,
          error: err.message || String(err),
          statusCode: err.statusCode || 0,
          ...(err.details ? { details: err.details } : {}),
          ...(hint ? { hint } : {})
        })
      }
    ]
  }, { code: err.code || fallbackCode })
}

function historyFail(err) {
  return jsonFail(err, 'HISTORY_ERROR')
}

function attachmentDeleteFail(err) {
  return jsonFail(err, 'ATTACHMENT_DELETE_ERROR')
}

function attachmentUploadFail(err) {
  const details = err.details || {}
  if (err.code === 'ATTACHMENT_UPLOAD_FAILED' && details.upload_outcome === 'rejected') {
    return jsonFail(err, 'ATTACHMENT_UPLOAD_ERROR', buildErrorHint({ code: details.cause_code }) || {
      code: err.code,
      next_action: 'fix_arguments',
      retry_same_arguments: false,
      message: '服务端拒绝了本次上传，文件未保存：按 details.cause_message 修正文件或参数后再上传。'
    })
  }
  return jsonFail(err, 'ATTACHMENT_UPLOAD_ERROR')
}

function historySummary(summary = {}) {
  return {
    inserted: Number(summary.inserted || 0),
    updated: Number(summary.updated || 0),
    deleted: Number(summary.deleted || 0),
    moved: Number(summary.moved || 0)
  }
}

function historyVersion(version = {}) {
  return {
    versionId: version.versionId || '',
    revision: version.revision == null ? null : Number(version.revision),
    checkpointRevision: Number(version.checkpointRevision || 0),
    name: version.name || '',
    type: version.type || '',
    createdBy: version.createdBy || '',
    createdById: version.createdById || '',
    createdAt: version.createdAt || '',
    description: version.description || '',
    source: version.source || '',
    sourceKind: version.sourceKind || '',
    editors: Array.isArray(version.editors) ? version.editors : [],
    summary: historySummary(version.summary),
    summaryStatus: version.summaryStatus || 'pending',
    summaryText: version.summaryText || '',
    availability: version.availability || 'readable',
    readOnly: version.readOnly !== false,
    capabilities: version.capabilities || {}
  }
}

function historyCoverage(data = {}) {
  return {
    earliestAvailableRevision: Number(data.earliestAvailableRevision || 0),
    currentRevision: Number(data.currentRevision || 0),
    completeFromRevision: Number(data.completeFromRevision || 0),
    historyStartRevision: Number(data.historyStartRevision || 0)
  }
}

async function apiRequest(pathName, options = {}) {
  const {
    timeoutMs = 25000,
    headers,
    authorization,
    signal: requestSignal,
    requireWriteReceipt = false,
    ...rest
  } = options
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const signal = requestSignal
    ? AbortSignal.any([timeoutSignal, requestSignal])
    : timeoutSignal
  const res = await fetch(`${API}${pathName}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': MCP_CLIENT_ID,
      ...(authorization
        ? { Authorization: authorization }
        : MCP_TOKEN
          ? { Authorization: `Bearer ${MCP_TOKEN}` }
          : {}),
      ...(headers || {})
    },
    signal
  })
  const data = await res.json().catch(() => ({}))
  if (res.ok && requireWriteReceipt &&
      (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length)) {
    const error = new Error('写入回执未能完整读取，请用同一 operation_id 核实结果')
    error.code = 'MCP_WRITE_RESPONSE_UNREADABLE'
    throw error
  }
  if (!res.ok) {
    const error = new Error(
      data.error || res.statusText || `HTTP ${res.status}`
    )
    error.code = data.code || `HTTP_${res.status}`
    error.statusCode = res.status
    if (data.details) error.details = data.details
    if (Array.isArray(data.candidates)) {
      error.candidates = data.candidates
      error.details = { ...(error.details || {}), candidates: data.candidates }
    }
    if (Number(data.retryAfterMs) > 0) {
      error.retryAfterMs = Number(data.retryAfterMs)
    }
    throw error
  }
  return data
}

function createServer(authorization, { local = false, publicBaseUrl = '', toolsets = parseToolsets(process.env.MCP_TOOLSETS) } = {}) {
  const effectiveAuthorization = authorization || (MCP_TOKEN ? `Bearer ${MCP_TOKEN}` : '')
  const api = (pathName, options = {}) =>
    apiRequest(pathName, { ...options, authorization: effectiveAuthorization })
  const readApi = createMcpReadApi(api, mcpDiagnostics)
  const currentMapRevision = async (roomKey, signal) => {
    const data = await api(
      `/api/files/${encodeURIComponent(roomKey)}?format=meta`,
      { signal }
    )
    const revision = Number(
      data.currentRevision != null
        ? data.currentRevision
        : data.revision != null
          ? data.revision
          : data.version
    )
    if (!Number.isSafeInteger(revision) || revision < 0) {
      const err = new Error('无法获取导图当前修订号')
      err.code = 'REVISION_UNAVAILABLE'
      throw err
    }
    return revision
  }
  const writeMap = async (
    roomKey,
    pathName,
    method,
    body,
    {
      signal,
      timeoutMs = 25000,
      baseVersion,
      onBaseVersion,
      operationId,
      writeType
    } = {}
  ) => {
    const estimatedBytes = Buffer.byteLength(JSON.stringify(body || {}), 'utf8')
    const before = mcpSubmitGate.status()
    const writeStarted = Date.now()
    const enqueuedAt = writeStarted
    let writeSubmitted = false
    const type = writeType || body.type || method.toLowerCase()
    mcpDiagnostics.record({
      kind: 'mcp-queue',
      roomKey,
      operationId,
      source: 'mcp',
      type,
      stage: 'enqueue',
      outcome:
        before.activeGlobal >= before.limits.maxGlobal ||
        (before.activeByRoom[roomKey] || 0) >= before.limits.maxPerRoom
          ? 'queued'
          : 'started',
      queueDepth: before.queuedGlobal,
      queuedBytes: before.queuedBytes
    })
    try {
      return await mcpSubmitGate.run(
        roomKey,
        async () => {
          const queueStartedAt = Date.now()
          const queue = mcpSubmitGate.status()
          mcpDiagnostics.record({
            kind: 'mcp-queue',
            roomKey,
            operationId,
            source: 'mcp',
            type,
            stage: 'start',
            outcome: 'started',
            durationMs: queueStartedAt - enqueuedAt,
            queueDepth: queue.queuedGlobal,
            queuedBytes: queue.queuedBytes
          })
          const selectedBaseVersion =
            baseVersion == null ? await currentMapRevision(roomKey, signal) : Number(baseVersion)
          if (typeof onBaseVersion === 'function') onBaseVersion(selectedBaseVersion)
          try {
            const serializedBody = JSON.stringify({
              ...body,
              baseVersion: selectedBaseVersion
            })
            writeSubmitted = true
            const result = await api(pathName, {
              method,
              timeoutMs,
              signal,
              requireWriteReceipt: Boolean(operationId),
              headers: {
                'x-mcp-queue-depth': String(queue.queuedGlobal),
                'x-mcp-queue-bytes': String(queue.queuedBytes),
                'x-mcp-queue-active': String(queue.activeGlobal),
                ...(operationId ? { 'x-operation-id': operationId } : {})
              },
              body: serializedBody
            })
            const responseOutcome =
              ['applied', 'partial', 'all_failed', 'duplicate'].includes(
                String(result && result.outcome)
              )
                ? String(result.outcome)
                : result && result.duplicate
                  ? 'duplicate'
                  : result && result.ok === false
                    ? 'all_failed'
                    : 'applied'
            mcpDiagnostics.record({
              kind: 'mcp-write',
              roomKey,
              operationId,
              source: 'mcp',
              type,
              path: 'rest',
              stage: 'response',
              outcome: responseOutcome,
              durationMs: Date.now() - writeStarted,
              ok: true
            })
            return result
          } catch (err) {
            err.writeSubmitted = writeSubmitted
            const definitelyNotApplied = new Set([
              'MCP_WRITE_BUSY',
              'MCP_WRITE_QUEUE_TIMEOUT',
              'MCP_WRITE_ABORTED',
              'MCP_DIRECT_UNAVAILABLE',
              'BAD_BATCH_REQUEST',
              'MCP_DIRECT_REFERENCE_UNAVAILABLE',
              'MCP_BATCH_RECEIPT_SCHEMA_MISSING',
              'MCP_OPERATION_RECEIPT_SCHEMA_MISSING'
            ])
            err.outcomeUnknown =
              !definitelyNotApplied.has(String(err.code || '')) &&
              ![400, 403, 409, 423, 429].includes(Number(err.statusCode)) &&
              (!err.statusCode || Number(err.statusCode) >= 500)
            mcpDiagnostics.record({
              kind: 'mcp-write',
              roomKey,
              operationId,
              source: 'mcp',
              type,
              path: 'rest',
              stage: 'response',
              outcome: err.outcomeUnknown ? 'unknown' : 'rejected',
              code: err.code || 'MCP_WRITE_ERROR',
              durationMs: Date.now() - writeStarted,
              ok: false
            })
            throw err
          }
        },
        { signal, estimatedBytes }
      )
    } catch (err) {
      if (typeof err.writeSubmitted !== 'boolean') {
        err.writeSubmitted = writeSubmitted
      }
      mcpDiagnostics.record({
        kind: 'mcp-queue',
        roomKey,
        operationId,
        source: 'mcp',
        type,
        stage: 'reject',
        outcome: 'failed',
        code: err.code || 'MCP_WRITE_ERROR',
        queueDepth: mcpSubmitGate.status().queuedGlobal,
        queuedBytes: mcpSubmitGate.status().queuedBytes
      })
      throw err
    }
  }
  const isTransientNodeWriteError = (err, signal) => {
    if (signal && signal.aborted) return false
    if (
      err.code === 'MCP_WRITE_BUSY' ||
      err.code === 'MCP_WRITE_QUEUE_TIMEOUT' ||
      err.statusCode === 429
    ) {
      return true
    }
    if (err.statusCode) return false
    return (
      err.name === 'TypeError' ||
      err.name === 'AbortError' ||
      err.name === 'TimeoutError' ||
        err.code === 'MCP_WRITE_RESPONSE_UNREADABLE' ||
      ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET'].includes(
        err.code
      )
    )
  }
  const waitBeforeRetry = (delayMs, signal) =>
    new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        const error = new Error('MCP 写入已取消')
        error.name = 'AbortError'
        return reject(error)
      }
      const onAbort = () => {
        clearTimeout(timer)
        const error = new Error('MCP 写入已取消')
        error.name = 'AbortError'
        reject(error)
      }
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort)
        resolve()
      }, Math.max(1, Math.min(5000, Number(delayMs) || 250)))
      if (signal) signal.addEventListener('abort', onAbort, { once: true })
    })
  const writeNodeMap = async (
    roomKey,
    pathName,
    method,
    body,
    operationId,
    { signal, baseRevision, writeType } = {}
  ) => {
    const stableBody = { ...body, operation_id: operationId }
    let unknownObserved = false
    let submittedObserved = false
    let pinnedBaseVersion =
      baseRevision == null ? null : Number(baseRevision)
    if (
      pinnedBaseVersion != null &&
      (!Number.isSafeInteger(pinnedBaseVersion) || pinnedBaseVersion < 0)
    ) {
      const err = new Error('base_revision 必须是非负整数')
      err.code = 'BAD_BASE_REVISION'
      err.statusCode = 400
      err.operationId = operationId
      err.writeSubmitted = false
      throw err
    }
    for (let retry = 0; retry <= 3; retry += 1) {
      try {
        const result = await writeMap(roomKey, pathName, method, stableBody, {
          signal,
          timeoutMs: 65000,
          baseVersion: pinnedBaseVersion,
          onBaseVersion: revision => {
            if (pinnedBaseVersion == null) pinnedBaseVersion = revision
          },
          operationId,
          writeType: writeType || stableBody.type || method.toLowerCase()
        })
        return result && typeof result === 'object' && !Array.isArray(result)
          ? { ...result, base_revision: pinnedBaseVersion }
          : result
      } catch (err) {
        err.operationId = operationId
        unknownObserved = unknownObserved || err.outcomeUnknown === true
        submittedObserved = submittedObserved || err.writeSubmitted === true
        err.writeSubmitted = submittedObserved
        if (Number.isSafeInteger(pinnedBaseVersion) && pinnedBaseVersion >= 0) {
          err.pinnedBaseVersion = pinnedBaseVersion
        }
        if (retry >= 3 || !isTransientNodeWriteError(err, signal)) {
          if (unknownObserved) err.outcomeUnknown = true
          throw err
        }
        try {
          await waitBeforeRetry(err.retryAfterMs, signal)
        } catch (waitError) {
          waitError.operationId = operationId
          waitError.writeSubmitted = submittedObserved
          if (Number.isSafeInteger(pinnedBaseVersion) && pinnedBaseVersion >= 0) {
            waitError.pinnedBaseVersion = pinnedBaseVersion
          }
          if (unknownObserved) waitError.outcomeUnknown = true
          throw waitError
        }
      }
    }
    throw new Error('MCP 节点写入重试失败')
  }
  const server = new McpServer(
    {
      name: 'mind-map',
      version: '1.4.0'
    },
    {
      instructions: buildInstructions(toolsets)
    }
  )

  installMcpUsage(server, events => api('/api/usage/mcp', {
    method: 'POST', body: JSON.stringify({ events }), timeoutMs: 3000
  }), { onError: logMcpError || undefined })
  installMcpToolDiagnostics(server, mcpDiagnostics)
  installMcpToolPolicy(server, toolsets)
  registerLeaveTools(server, { api, z, ok, fail })
  registerApprovalTools(server, {
    api, z, ok, fail,
    downloadWecomFile: local ? wecomDisk.downloadWecomDiskFile : undefined
  })
  registerHrmsTools(server, { api, z, ok, fail })

  server.tool(
    'get_performance_diagnostics',
    '只读生产性能诊断（仅超级管理员）。返回最近15分钟的MCP/HTTP/事务/浏览器性能采样，不包含节点内容或原始日志。浏览器需 perfDiagnostics=1 才有渲染采样；无采样不代表没有卡顿。',
    {
      room_key: z.string().max(100).optional().describe('按房间过滤；不填则读全进程'),
      after: z.number().int().nonnegative().optional().describe('上次返回的 cursor；只返回其后的事件'),
      since: z.number().int().nonnegative().optional().describe('采样起点 Unix 毫秒时间戳'),
      writer_after: z.number().int().nonnegative().optional().describe('MCP网关进程独立游标；不能复用服务端 after')
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ room_key, after, since, writer_after }) => {
      try {
        const params = new URLSearchParams()
        if (room_key) params.set('room', room_key)
        if (after != null) params.set('after', String(after))
        if (since != null) params.set('since', String(since))
        const backend = await api(`/api/diagnostics/performance?${params}`)
        return ok({
          ...backend,
          mcpWriter: {
            processId: process.pid,
            queue: mcpSubmitGate.status(),
            samples: mcpDiagnostics.snapshot({
              roomKey: room_key || '',
              after: writer_after,
              since
            })
          }
        })
      } catch (err) { return fail(err) }
    }
  )
  server.tool(
    'list_maps',
    '按标题筛选并分页列出当前用户可见的思维导图房间。默认每页20个，最多100个；has_more=true时将next_cursor原样传回继续读取，直到false。',
    {
      limit: z.number().int().min(1).max(100).default(20).describe('每页数量，默认20，最大100'),
      cursor: z.string().min(1).describe('上一页返回的 next_cursor').optional(),
      query: z.string().trim().describe('按房间标题筛选，不搜索节点正文').optional()
    },
    async ({ limit, cursor, query }) => {
      try {
        const params = new URLSearchParams({ limit: String(limit || 20) })
        if (cursor) params.set('cursor', cursor)
        if (query) params.set('q', query)
        const data = await readApi('list_maps', `/api/files?${params.toString()}`)
        const nextCursor = data.nextCursor || data.next_cursor || null
        return ok({
          ...data,
          has_more: !!nextCursor,
          next_cursor: nextCursor
        })
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'list_automatic_d_nodes',
    '跨当前身份可读的全部脑图，分页列出标题以 D：或 D: 开头、且标题本身含“自动”的节点（兼容富文本；不含 D1/D2、C/P/A、备注和后代）。返回 room_key、uid、标题预览及版本。has_more=true 时原样传 next_cursor，不能凭一页判断总数；complete=false 且 has_more=false 表示有未索引脑图，见 incomplete_reason。只读候选，“非自动”等标题也会命中，执行前必须用 query_nodes 读取当前节点/子树并判断任务、C/P 及授权。跨页不是固定快照，定时任务每轮从首页扫描并按 room_key+uid 去重。',
    {
      limit: z.number().int().min(1).max(200).default(50).describe('每页候选数，默认50，最大200'),
      cursor: z.string().min(1).max(4096).describe('上一页返回的 next_cursor，必须原样传回').optional()
    },
    { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async ({ limit, cursor }) => {
      try {
        const params = new URLSearchParams({ limit: String(limit || 50) })
        if (cursor) params.set('cursor', cursor)
        return ok(await readApi('list_automatic_d_nodes', `/api/automation/d-nodes?${params}`))
      } catch (err) {
        return { ...fail(err), structuredContent: {
          code: err.code || 'AUTOMATIC_D_QUERY_FAILED', statusCode: Number(err.statusCode || 0),
          restart_from_first_page: err.code === 'INVALID_CURSOR'
        } }
      }
    }
  )

  server.tool(
    'create_map',
    '新建一张导图并返回房间号、分享链接。人类用 share_url 即可加入同一房间协同。',
    {
      title: z.string().describe('根节点标题').optional(),
      room_key: z.string().describe('可选自定义房间号').optional()
    },
    async ({ title, room_key }) => {
      try {
        return ok(
          await api('/api/files', {
            method: 'POST',
            body: JSON.stringify({ title, room_key })
          })
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'get_map',
    '仅在用户明确要求整图概览或完整大纲时读取整张导图。不得用它定位某个节点、读取直属子节点/子树/路径/层级；这些场景必须使用 query_nodes。format=outline 默认最多 800 节点；format=full 超大图会截断。',
    {
      room_key: z.string().describe('房间号'),
      format: z
        .enum(['outline', 'full'])
        .describe('outline=只返回大纲；full=只返回完整树')
        .optional(),
      max_nodes: z
        .number()
        .int()
        .min(1)
        .max(5000)
        .describe('outline/full 最大节点数，默认 800')
        .optional()
    },
    async ({ room_key, format, max_nodes }) => {
      try {
        const mode = format === 'full' ? 'full' : 'outline'
        const qs =
          mode === 'outline'
            ? `?format=outline&max_nodes=${max_nodes || 800}`
            : `?format=full&max_nodes=${max_nodes || 800}`
        return ok(
          await api(`/api/files/${encodeURIComponent(room_key)}${qs}`, {
            timeoutMs: 25000
          })
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'list_versions',
    '列出导图历史版本，只返回版本元数据和新增、修改、删除、移动计数，不返回历史脑图内容。回滚时必须使用本工具返回的 versionId 和 currentRevision。',
    {
      room_key: z.string().min(1).describe('房间号'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .describe('每页数量，默认20，最大100')
        .optional(),
      cursor: z.string().min(1).describe('上一页返回的分页游标').optional(),
      type: z
        .enum(['AUTO', 'MANUAL', 'IMPORT', 'PRE_RESTORE', 'RESTORE', 'LEGACY'])
        .describe('版本类型筛选')
        .optional(),
      created_by: z.string().min(1).describe('创建人用户ID筛选').optional(),
      from: z.string().min(1).describe('创建时间起点，ISO 8601').optional(),
      to: z.string().min(1).describe('创建时间终点，ISO 8601').optional()
    },
    async ({ room_key, limit, cursor, type, created_by, from, to }) => {
      try {
        const params = new URLSearchParams()
        if (limit != null) params.set('limit', String(limit))
        if (cursor) params.set('cursor', cursor)
        if (type) params.set('type', type)
        if (created_by) params.set('createdBy', created_by)
        if (from) params.set('from', from)
        if (to) params.set('to', to)
        const query = params.toString()
        const data = await api(
          `/api/files/${encodeURIComponent(room_key)}/versions${query ? `?${query}` : ''}`
        )
        return ok({
          ok: true,
          versions: (data.versions || []).map(historyVersion),
          nextCursor: data.nextCursor || null,
          ...historyCoverage(data)
        })
      } catch (err) {
        return historyFail(err)
      }
    }
  )

  server.tool(
    'get_version',
    '读取一个历史版本的元数据和新增、修改、删除、移动计数，不返回该版本的脑图内容。',
    {
      room_key: z.string().min(1).describe('房间号'),
      version_id: z.string().min(1).describe('list_versions 返回的版本ID')
    },
    async ({ room_key, version_id }) => {
      try {
        const data = await api(
          `/api/files/${encodeURIComponent(room_key)}/versions/${encodeURIComponent(version_id)}`
        )
        return ok({
          ok: true,
          version: historyVersion(data.version || {}),
          ...historyCoverage(data)
        })
      } catch (err) {
        return historyFail(err)
      }
    }
  )

  server.tool(
    'create_version',
    '为当前导图创建一个手动历史版本，需要房间编辑权限。返回版本元数据和变更计数，不返回脑图内容。',
    {
      room_key: z.string().min(1).describe('房间号'),
      name: z.string().trim().min(1).describe('版本名称'),
      description: z.string().describe('可选版本说明').optional()
    },
    async ({ room_key, name, description }) => {
      try {
        const data = await api(
          `/api/files/${encodeURIComponent(room_key)}/versions`,
          {
            method: 'POST',
            body: JSON.stringify({ name, description: description || '' })
          }
        )
        return ok({
          ok: true,
          version: historyVersion(data.version || {}),
          ...historyCoverage(data)
        })
      } catch (err) {
        return historyFail(err)
      }
    }
  )

  server.tool(
    'restore_version',
    '将导图回滚到指定历史版本，需要管理权限。调用前必须先用 list_versions 和 get_version 展示目标版本及变更摘要，取得用户明确确认；confirm 必须为 true。发生 RESTORE_CONFLICT 时重新查询并再次确认，禁止自动重试。',
    {
      room_key: z.string().min(1).describe('房间号'),
      version_id: z.string().min(1).describe('已向用户确认的目标版本ID'),
      expected_current_revision: z
        .number()
        .int()
        .nonnegative()
        .describe('list_versions 返回的 currentRevision'),
      confirm: z.literal(true).describe('已获得用户明确回滚确认，必须为 true')
    },
    async ({ room_key, version_id, expected_current_revision }) => {
      const idempotencyKey = randomUUID()
      try {
        const data = await api(
          `/api/files/${encodeURIComponent(room_key)}/versions/${encodeURIComponent(
            version_id
          )}/restore`,
          {
            method: 'POST',
            headers: { 'Idempotency-Key': idempotencyKey },
            body: JSON.stringify({
              expectedCurrentRevision: expected_current_revision,
              clientId: MCP_CLIENT_ID,
              idempotencyKey
            })
          }
        )
        return ok({
          ok: true,
          fromRevision: Number(data.fromRevision),
          targetRevision:
            data.targetRevision == null ? null : Number(data.targetRevision),
          newRevision: Number(data.newRevision),
          preRestoreVersionId: data.preRestoreVersionId || '',
          restoreVersionId: data.restoreVersionId || '',
          ...historyCoverage(data)
        })
      } catch (err) {
        return historyFail(err)
      }
    }
  )

  server.tool(
    'search_nodes',
    '在指定导图里按文字搜索节点。只需要少量候选时传较小的 limit，返回更少结果；默认最多200条。',
    {
      room_key: z.string().describe('房间号'),
      query: z.string().describe('搜索关键词'),
      limit: z.number().int().min(1).max(200).describe('最多返回的候选数，默认200').optional()
    },
    async ({ room_key, query, limit = 200 }) => {
      try {
        return ok(
          await readApi(
            'search_nodes',
            `/api/files/${encodeURIComponent(
              room_key
            )}/search?q=${encodeURIComponent(query)}&limit=${limit}`
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'query_nodes',
    '按 UID、多个 UID、名称或路径定向读取节点、子节点、同级、子树、链路和层级，这类读取不得改用 get_map。只读。多个已知 UID 用 selector {"type":"uids","values":[...]} 且 scope=self，一次最多 50 个；未找到的 UID 在 missing_uids，尚未返回的在 pending_uids。同级用 scope=siblings。名称 fuzzy 只返回候选；默认只搜标题，备注用 search_in=note 或 all。列清单用 projection=summary。写前条件可与 summary 一起取，不必为此改用 full。子树校验或附件预览仍会改用 full。has_more=true 或 pending_uids 非空时必须原样传 next_cursor 继续读取，直到 false。returned 是本页条数。include_write_hints=true 返回 write_hints.update，可直接用作 expected。',
    {
      room_key: z.string().describe('房间号'),
      selector: z.preprocess(normalizeSelector, z
        .object({
          type: z.enum(['uid', 'uids', 'name', 'path']).describe('定位方式'),
          value: z.string().describe('uid 或节点名称；path 和 uids 不使用').optional(),
          values: z.array(z.string()).max(50).describe('多个节点 UID；仅 uids 使用，scope 必须为 self').optional(),
          segments: z.array(z.string()).describe('从根到目标的完整名称路径；仅 path 使用').optional(),
          match: z.enum(['exact', 'fuzzy']).describe('名称匹配方式，默认 exact；fuzzy 只返回候选').optional(),
          search_in: z.enum(['title', 'note', 'all']).describe('fuzzy 搜索范围，默认 title；note 搜备注，all 搜标题和备注').optional()
        })
        .describe('目标节点，例如 {"type":"uid","value":"<uid>"} 或 {"type":"uids","values":["<uid>"]}。除 scope=level 且 level_mode=absolute 外都必须提供')
        .optional()),
      scope: z
        .enum(['self', 'children', 'siblings', 'subtree', 'path', 'level'])
        .describe('self=目标自身；children=直属子节点；siblings=同一父节点下的同级节点；subtree=目标及后代；path=根到目标；level=层级节点'),
      level: z.number().int().min(0).describe('scope=level 时必填；根或相对锚点为第 0 层').optional(),
      level_mode: z
        .enum(['absolute', 'relative'])
        .describe('absolute=全图层级且不传 selector；relative=目标节点下的层级')
        .optional(),
      projection: z.enum(['full', 'summary'])
        .describe('默认 full。summary 返回 UID、层级、限长的纯文本标题与路径，省略备注、附件及其他数据。可与 include_write_hints 同时使用。子树校验或附件预览会改用 full。')
        .optional(),
      include_write_hints: z.boolean().describe('可选写入条件提示，默认关闭；true 时按字段组返回 write_hints.update。projection=summary 时仍只返回标题和写入条件，不含备注正文。续页保持该选项不变').optional(),
      search_in: z.enum(['title', 'note', 'all']).describe('名称 fuzzy 的搜索范围，默认 title。也可写在 selector.search_in').optional(),
      attachment_content: z.enum(['metadata', 'preview']).describe('附件正文返回模式；MCP默认metadata，只返回附件元数据；preview显式返回原节点预览。翻页时保持相同模式').optional(),
      include_subtree_token: z
        .boolean()
        .describe('scope=self 且 selector.type 为 uid 或 uids 时返回子树校验值；删除前用于并发保护')
        .optional(),
      page_size: z.number().int().min(1).max(5000).describe('每页最多节点数，默认 800').optional(),
      byte_limit: z.number().int().min(4096).max(98304).describe('单页 JSON 的 UTF-8 字节预算，默认 65536，最大 98304；续页保持相同预算').optional(),
      cursor: z.string().describe('上次返回的 next_cursor，用于继续读取').optional(),
      uids: z.array(z.string()).max(50).describe('多个节点 UID 的兼容写法；优先使用 selector.type=uids。传入后按 scope=self 批量读取').optional()
    },
    async ({ room_key, ...body }) => {
      const runQuery = query => readApi('query_nodes', `/api/files/${encodeURIComponent(room_key)}/nodes/query`, {
        method: 'POST',
        body: JSON.stringify({ ...query, attachment_content: query.attachment_content || 'metadata' }),
        timeoutMs: 25000
      })
      try {
        return ok(await runQuery(body))
      } catch (err) {
        const recovered = await recoverNodeNotFound(err, body, runQuery)
        if (recovered) return ok(recovered)
        const uid = body.selector && body.selector.type === 'uid' ? body.selector.value : ''
        return fail(err, err.code === 'MISSING_SELECTOR' ? {
          nextCall: { tool: 'query_nodes', args: { room_key, selector: { type: 'name', value: '<节点名称>', match: 'fuzzy' }, scope: 'self' } }
        } : err.code === 'NODE_NOT_FOUND' && uid ? {
          nextCall: { tool: 'query_nodes', args: { room_key, scope: 'level', level_mode: 'absolute', level: 1 } }
        } : err.code === 'NODE_TOO_LARGE' ? {
          nextCall: { tool: 'query_nodes', args: { room_key, ...(body.selector ? { selector: body.selector } : {}), scope: body.scope || 'self', projection: 'summary' } }
        } : undefined)
      }
    }
  )

  server.tool(
    'build_sop_context',
    '按节点 UID 只读采集 SOP 所需的脑图事实上下文；读取路径、子节点、后代和同级节点。附件默认只返回元数据；按任务用 relevant 搜 Wiki 片段，明确通读时用 full 返回首份附件首段。Wiki 未同步或不可用时会按需回退读取当前附件已解析文本首段，并提供 next_read 续读。不调用 get_map，不修改节点。',
    {
      room_key: z.string().min(1).describe('房间号'),
      node_uid: z.string().min(1).describe('目标节点 UID；同名节点必须使用准确 UID'),
      attachment_mode: z.enum(['metadata', 'relevant', 'full']).default('metadata').describe('metadata只返回当前附件引用；relevant按query检索Wiki，必要时返回一页原附件预览；full只返回首份附件首段，按next_read原样续读'),
      query: z.string().max(2000).describe('relevant模式必填的任务检索词').optional()
    },
    async ({ room_key, node_uid, attachment_mode, query }) => {
      try {
        return ok(await buildSopContext(room_key, node_uid, api, { attachment_mode, query }))
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'search_attachment_knowledge',
    '先校验节点当前 attachmentId，再优先检索 Wiki 已解析正文。Wiki 无命中、未同步或索引不可用时，只回退读取当前首份附件的一个最多4000字符原文页；它是预览，不是检索命中，并会列出未检查的附件引用。不会自动读取全文或其他附件。权限拒绝、附件未挂载或不存在时不回退。',
    {
      room_key: z.string().min(1).describe('房间号'),
      node_uid: z.string().min(1).describe('当前挂载附件的节点 UID'),
      attachment_id: z.string().min(1).describe('可选：限定为该节点的某个附件').optional(),
      query: z.string().trim().min(1).max(2000).describe('要查找的具体问题或关键词'),
      top_k: z.number().int().min(1).max(5).default(3).describe('最多返回片段数，默认3')
    },
    async ({ ...body }) => {
      try {
        return ok(await searchAttachmentKnowledge(api, body))
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'read_attachment_knowledge',
    '先校验节点当前 attachmentId，再优先读取 Wiki。Wiki 首次未同步或不可用时，回退读取当前附件已有解析文本的一页并标记 source_backend=attachment；pending/processing/failed 状态原样返回，不重新解析。续读必须把 next_read 里的 source_backend、offset、expected_content_hash、expected_version 和（如有）expected_attachment_updated_at 原样传回。Wiki cursor 续读失效时返回 stale/restart_required，不切换来源接续。complete=true只表示服务端解析文本读到末尾，不代表原文件或 OCR 内容完整。',
    {
      room_key: z.string().min(1).describe('房间号'),
      node_uid: z.string().min(1).describe('当前挂载附件的节点 UID'),
      attachment_id: z.string().min(1).describe('附件 ID'),
      source_backend: z.enum(['wiki', 'attachment']).default('wiki').describe('续读时原样传回结果的 source_backend；默认从Wiki开始'),
      cursor: z.string().max(4096).describe('同一 generation 返回的续读游标').optional(),
      offset: z.number().int().min(0).max(10000000).describe('source_backend=attachment时的原文偏移，来自next_read').optional(),
      expected_content_hash: z.string().max(256).describe('原文续读校验字段，来自next_read').optional(),
      expected_version: z.number().int().min(0).describe('节点版本续读校验字段，来自next_read').optional(),
      expected_attachment_updated_at: z.string().max(128).describe('附件更新时间续读校验字段，存在时必须原样传回').optional(),
      fallback_reason: z.string().max(100).describe('原样传回next_read中的回退原因').optional(),
      length: z.number().int().min(1).max(10000).default(4000).describe('Wiki最多10000字符；原附件每页最多4000字符')
    },
    async ({ ...body }) => {
      try {
        return ok(await readAttachmentKnowledge(api, body))
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'export_room_tree',
    '服务端一次性完整导出单个脑图房间。内部读取当前 room 快照并遍历全部节点，直到没有未访问子节点、没有未处理游标。不要用 query_nodes 自己翻页拼整图。默认返回 JSON。节点数不超过 500 时内联返回 room、summary、nodes、edges、references；超过 500 时写入 .tmp/mindmap-exports/<room_key>--r<revision>.json（或 ndjson）并只返回 export_path 与摘要。complete 为 true 才表示已读完；能取得节点总数时还必须 expected_node_count 等于 exported_node_count。只读，不修改导图。',
    {
      room_key: z.string().describe('房间号'),
      include_notes: z
        .boolean()
        .describe('是否导出节点备注，默认 true')
        .optional(),
      include_references: z
        .boolean()
        .describe('是否导出超链接、脑图引用和关联线，默认 true')
        .optional(),
      format: z
        .enum(['json', 'ndjson'])
        .describe('导出格式，默认 json。大房间写入文件时使用该格式')
        .optional()
    },
    async ({ room_key, include_notes, include_references, format }) => {
      try {
        return ok(
          await api(`/api/files/${encodeURIComponent(room_key)}/export-tree`, {
            method: 'POST',
            headers: { 'x-mcp-tool': 'export_room_tree' },
            body: JSON.stringify({
              include_notes,
              include_references,
              format
            }),
            timeoutMs: 60000
          })
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'read_room_export',
    '分页读取 export_room_tree 已经写好的导出文件。不会重新遍历脑图，也不会调用 query_nodes。仅当无法直接打开 export_path 时使用。has_more 为 true 时把 next_offset 作为下一次 offset，直到 false。',
    {
      room_key: z.string().describe('房间号'),
      revision: z
        .number()
        .int()
        .min(0)
        .describe('导出时的修订号；省略则读取该房间最新一份导出')
        .optional(),
      offset: z
        .number()
        .int()
        .min(0)
        .describe('节点偏移，默认 0')
        .optional(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .describe('本页节点数，默认 200，最大 1000')
        .optional(),
      format: z
        .enum(['json', 'ndjson'])
        .describe('要读取的导出格式；省略时优先 json')
        .optional()
    },
    async ({ room_key, revision, offset, limit, format }) => {
      try {
        const qs = new URLSearchParams()
        if (revision != null) qs.set('revision', String(revision))
        if (offset != null) qs.set('offset', String(offset))
        if (limit != null) qs.set('limit', String(limit))
        if (format) qs.set('format', format)
        const suffix = qs.toString() ? `?${qs.toString()}` : ''
        return ok(
          await api(
            `/api/files/${encodeURIComponent(room_key)}/export-tree${suffix}`,
            {
              timeoutMs: 60000,
              headers: { 'x-mcp-tool': 'read_room_export' }
            }
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'list_attachments',
    '列出导图里的附件及其解析状态，只返回元数据不返回正文。传 node_uid 只看该节点的附件。正文通常从关联 Wiki 检索；read_attachment 仅作按需回退读取。不会修改导图。',
    {
      room_key: z.string().describe('房间号'),
      node_uid: z
        .string()
        .describe('只列出该节点的附件；省略则列出整张导图的附件')
        .optional(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .describe('最多返回条数，默认 50')
        .optional()
    },
    async ({ room_key, node_uid, limit }) => {
      try {
        const qs = new URLSearchParams()
        if (node_uid) qs.set('node_uid', node_uid)
        if (limit) qs.set('limit', String(limit))
        const suffix = qs.toString() ? `?${qs.toString()}` : ''
        return ok(
          await api(
            `/api/files/${encodeURIComponent(room_key)}/attachments${suffix}`
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'read_attachment',
    '低层回退：分页读取指定附件已解析的正文，仅在 Wiki 未就绪/不可用或用户要求核验原附件时使用；平时用 search_attachment_knowledge 和 read_attachment_knowledge。has_more=true 时用 next_offset 继续。status 不是 ready 表示尚未解析成功，按 status 和 error_message 说明，正在解析则稍后重试，空正文不代表文件没有内容。压缩包不读取包内内容。读完只表示服务端解析文本读完，不保证原文件或 OCR 内容完整。只读。',
    {
      room_key: z.string().describe('房间号'),
      attachment_id: z
        .string()
        .describe('附件 id，来自节点 data.attachmentId、大纲附件标记或 list_attachments'),
      offset: z
        .number()
        .int()
        .min(0)
        .describe('从第几个字符开始读，默认 0；续读时传上次的 next_offset')
        .optional(),
      length: z
        .number()
        .int()
        .min(1)
        .max(20000)
        .describe('本次最多读取字符数，默认 4000')
        .optional()
    },
    async ({ room_key, attachment_id, offset, length }) => {
      try {
        const qs = new URLSearchParams()
        if (offset) qs.set('offset', String(offset))
        if (length) qs.set('limit', String(length))
        const suffix = qs.toString() ? `?${qs.toString()}` : ''
        return ok(
          await api(
            `/api/files/${encodeURIComponent(
              room_key
            )}/attachments/${encodeURIComponent(attachment_id)}/text${suffix}`,
            { timeoutMs: 25000 }
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'get_attachment_download_url',
    '为当前账号可查看的脑图附件签发短期原文件下载地址。ZIP、RAR、7Z、TAR、GZ 等压缩包会按原始字节下载，不经过 MCP JSON 或 base64。地址默认 15 分钟有效，过期后可再次调用本工具生成新地址；下载本身不会修改导图。',
    {
      room_key: z.string().describe('房间号'),
      attachment_id: z
        .string()
        .describe('附件 id，来自节点 data.attachmentId 或 list_attachments'),
      ttl_sec: z
        .number()
        .int()
        .min(60)
        .max(3600)
        .describe('下载地址有效秒数，默认 900，范围 60-3600')
        .optional()
    },
    async ({ room_key, attachment_id, ttl_sec }) => {
      try {
        const result = await api(
          `/api/files/${encodeURIComponent(room_key)}/attachments/${encodeURIComponent(attachment_id)}`,
          { timeoutMs: 15000 }
        )
        const attachment = (result && result.attachment) || {}
        if (!attachment.id) {
          const error = new Error('附件不存在或当前账号无权查看')
          error.code = 'ATTACHMENT_NOT_FOUND'
          throw error
        }
        return ok(createAttachmentDownloadTicket({
          roomKey: room_key,
          attachmentId: attachment.id,
          fileName: attachment.fileName || attachment.file_name || 'attachment',
          mimeType: attachment.mimeType || attachment.mime_type || 'application/octet-stream',
          size: attachment.byteSize ?? attachment.byte_size ?? attachment.size,
          authorization: effectiveAuthorization,
          publicBaseUrl,
          ttlSec: ttl_sec
        }))
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'delete_attachment',
    '从指定节点解绑附件并通过协作操作同步修订、广播和历史。附件对象会保留，不会物理删除；如果节点已换成其他附件会返回冲突。node 支持 uid、完整标题或路径；同名节点必须改用 uid/完整路径。修改 SOP 节点前必须先获得用户确认并传 confirm_sop_change=true。',
    {
      room_key: z.string().describe('房间号'),
      node: z
        .string()
        .describe('要解绑附件的节点 uid、完整标题或路径；有同名时使用 uid'),
      attachment_id: z
        .string()
        .describe('要从节点解绑的附件 id，来自节点 data 或 list_attachments'),
      confirm_sop_change: z
        .boolean()
        .describe('目标节点属于 SOP 时，必须先获用户确认并传 true')
        .optional()
    },
    async ({ room_key, node, attachment_id, confirm_sop_change }) => {
      try {
        const baseVersion = await currentMapRevision(room_key)
        return ok(
          await deleteNodeAttachment({
            api,
            roomKey: room_key,
            node,
            attachmentId: attachment_id,
            baseVersion,
            confirmSopChange: confirm_sop_change === true
          })
        )
      } catch (err) {
        return attachmentDeleteFail(err)
      }
    }
  )

  server.tool(
    'create_upload_ticket',
    '给「agent 侧本地文件」签发一次性直传票据。当文件在 MCP 进程所在容器里读不到时（远端部署、WorkBuddy 本机产物），走这条路：① 本工具返回 upload_id 与 upload_url；② 用 curl -s -X POST --data-binary @<本地文件绝对路径> "<upload_url>" 把原始字节直传（不要 base64）；③ 调 upload_attachment 并传入 upload_id 完成挂载。票据一次性使用、默认 15 分钟过期，且绑定 room_key 与节点，不能跨房间或跨节点使用。字节流不经由模型生成，因此不会像 content_base64 那样在大文件上出错。',
    {
      room_key: z.string().describe('房间号'),
      node: z
        .string()
        .describe('要挂载的节点 uid，或完整标题/路径（与 update_node 相同）')
        .optional(),
      file_name: z.string().describe('文件名（含扩展名）').optional(),
      mime_type: z.string().describe('可选 MIME，缺省按扩展名推断').optional(),
      ttl_sec: z
        .number()
        .describe('票据有效期秒数，60-3600，默认 900')
        .optional()
    },
    async ({ room_key, node, file_name, mime_type, ttl_sec }) => {
      try {
        return ok(
          createUploadTicket({
            roomKey: room_key,
            nodeRef: node,
            fileName: file_name,
            mimeType: mime_type,
            ttlSec: ttl_sec
          })
        )
      } catch (err) {
        return attachmentUploadFail(err)
      }
    }
  )

  server.tool(
    'upload_attachment',
    '上传文件并挂到节点（等同网页工具栏「附件」）。产物必须用本工具，禁止把路径或「请拖到节点」写进 note/text。审批申请材料禁止使用本工具，改用 upload_approval_attachment。file_path、content_base64、source_url、upload_id 四选一；文件在 Agent 本机而 MCP 读不到时先 create_upload_ticket。节点已有附件时替换当前指向：相同内容复用附件 id，不同内容生成新 id，旧文件保留在房间文件库和历史中。支持 txt/md/csv/pdf/docx/xlsx/html、常见图片及 ZIP/RAR/7Z/TAR/GZ/BZ2/XZ、TGZ/TBZ2/TXZ 压缩包，压缩包只存储不解包。文件保存后立即返回 attachment.id 与 content_url，正文解析在后台继续；attachment.status 为 processing 时稍后用 list_attachments 或 read_attachment 查看结果。已保存但挂载失败时返回 attachment_id 供诊断，不会重复上传或删除文件。',
    {
      room_key: z.string().describe('房间号'),
      node: z
        .string()
        .describe('要挂载的节点 uid，或完整标题/路径（与 update_node 相同）'),
      file_name: z
        .string()
        .describe('文件名（含扩展名）；file_path 时可省略，默认取路径末段')
        .optional(),
      mime_type: z.string().describe('可选 MIME，缺省按扩展名推断').optional(),
      file_path: z
        .string()
        .describe(
          'MCP 进程可读的本机绝对/相对路径'
        )
        .optional(),
      content_base64: z
        .string()
        .describe('文件内容的 base64')
        .optional(),
      source_url: z
        .string()
        .describe(
          '可下载的 http(s) URL'
        )
        .optional(),
      upload_id: z
        .string()
        .describe(
          'create_upload_ticket 签发且已直传完字节的票据 id'
        )
        .optional(),
      confirm_sop_change: z
        .boolean()
        .describe('目标节点属于 SOP 时，必须先获用户确认并传 true')
        .optional()
    },
    async ({
      room_key,
      node,
      file_name,
      mime_type,
      file_path,
      content_base64,
      source_url,
      upload_id,
      confirm_sop_change
    }) => {
      try {
        const resolved = await resolveAttachmentUploadInput({
          room_key,
          node,
          file_name,
          mime_type,
          file_path,
          content_base64,
          source_url,
          upload_id
        })
        const result = await uploadAttachmentAndMountNode({
          api,
          roomKey: room_key,
          nodeRef: resolved.nodeUid || node,
          uploadInput: resolved,
          confirmSopChange: confirm_sop_change === true,
          operationId: randomUUID()
        })
        if (resolved.uploadId) result.upload_id = resolved.uploadId
        return ok(result)
      } catch (err) {
        return attachmentUploadFail(err)
      } finally {
        // 票据一次性：无论挂载成败都释放临时文件，重试须重新签发
        if (upload_id) discardUploadTicket(upload_id)
      }
    }
  )

  // ---- 节点评论 ----
  const locateNodeUid = async (roomKey, node) => {
    const located = await api(
      `/api/files/${encodeURIComponent(roomKey)}/locate?uid=${encodeURIComponent(node)}`,
      { timeoutMs: 15000 }
    )
    const uid = String((located && located.uid) || '').trim()
    if (!uid) {
      const err = new Error('找不到唯一节点，请改用节点 uid 或完整路径')
      err.code = 'NODE_NOT_FOUND'
      err.statusCode = 404
      throw err
    }
    return uid
  }
  const commentPath = (roomKey, uid) =>
    `/api/files/${encodeURIComponent(roomKey)}/nodes/${encodeURIComponent(uid)}/comments`
  // 评论写入同样按房间串行排队，避免与其他 MCP 写入抢锁
  const writeComment = (roomKey, fn, extra = {}) =>
    mcpSubmitGate.run(roomKey, fn, { signal: extra && extra.signal, estimatedBytes: 4096 })
  const mentionSchema = z
    .array(
      z.object({
        user_id: z.string().describe('被 @ 成员的用户 id').optional(),
        name: z.string().min(1).describe('被 @ 成员的显示名，正文里应包含 @name')
      })
    )
    .max(20)
    .describe('@ 的成员列表')
    .optional()
  const toMentions = list =>
    Array.isArray(list) ? list.map(m => ({ userId: m.user_id || '', name: m.name })) : undefined

  server.tool(
    'list_node_comments',
    '读取单个节点的全部评论（按时间正序，已删除的不返回）以及是否已解决。node 支持 uid、完整标题或路径；同名节点用 uid。只读。',
    {
      room_key: z.string().describe('房间号'),
      node: z.string().describe('节点 uid、完整标题或路径')
    },
    async ({ room_key, node }) => {
      try {
        const uid = await locateNodeUid(room_key, node)
        return ok(await api(commentPath(room_key, uid), { timeoutMs: 20000 }))
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'list_comments',
    '在整张导图里检索评论，按时间倒序分页。可按未解决、@某人、作者、起始时间、关键词筛选。has_more=true 时原样传 next_cursor 继续。只读。',
    {
      room_key: z.string().describe('房间号'),
      unresolved: z.boolean().describe('只看未解决的讨论').optional(),
      mentioned: z.string().describe('只看 @ 了该用户（user_id 或显示名）的评论').optional(),
      author: z.string().describe('只看该 user_id 发表的评论').optional(),
      since: z.string().describe('只看该时间之后的评论，ISO 时间或毫秒时间戳').optional(),
      query: z.string().describe('评论正文关键词').optional(),
      limit: z.number().int().min(1).max(200).describe('每页条数，默认 50').optional(),
      cursor: z.string().describe('上次返回的 next_cursor').optional()
    },
    async ({ room_key, unresolved, mentioned, author, since, query, limit, cursor }) => {
      try {
        const params = new URLSearchParams()
        if (unresolved) params.set('unresolved', '1')
        if (mentioned) params.set('mentioned', mentioned)
        if (author) params.set('author', author)
        if (since) params.set('since', since)
        if (query) params.set('q', query)
        if (limit) params.set('limit', String(limit))
        if (cursor) params.set('cursor', cursor)
        const qs = params.toString()
        return ok(
          await api(`/api/files/${encodeURIComponent(room_key)}/comments${qs ? `?${qs}` : ''}`, {
            timeoutMs: 25000
          })
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'add_comment',
    '给节点发表一条评论（与网页「评论」相同，所有在线用户实时看到）。评论人是当前授权用户。content 最长 2000 字，单节点最多 500 条。可传 comment_id 作为幂等键：超时后用同一 comment_id 重试不会重复发表。',
    {
      room_key: z.string().describe('房间号'),
      node: z.string().describe('节点 uid、完整标题或路径'),
      content: z.string().min(1).max(2000).describe('评论正文'),
      mentions: mentionSchema,
      comment_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/).describe('可选幂等 id').optional()
    },
    async ({ room_key, node, content, mentions, comment_id }, extra = {}) => {
      try {
        const uid = await locateNodeUid(room_key, node)
        return ok(
          await writeComment(
            room_key,
            () =>
              api(commentPath(room_key, uid), {
                method: 'POST',
                timeoutMs: 30000,
                body: JSON.stringify({ id: comment_id, content, mentions: toMentions(mentions) })
              }),
            extra
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'reply_comment',
    '回复节点上的某条评论（reply_to 为被回复评论的 id，来自 list_node_comments）。回复会重新打开已解决的讨论。其余规则同 add_comment。',
    {
      room_key: z.string().describe('房间号'),
      node: z.string().describe('节点 uid、完整标题或路径'),
      reply_to: z.string().describe('被回复的评论 id'),
      content: z.string().min(1).max(2000).describe('回复正文'),
      mentions: mentionSchema,
      comment_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/).describe('可选幂等 id').optional()
    },
    async ({ room_key, node, reply_to, content, mentions, comment_id }, extra = {}) => {
      try {
        const uid = await locateNodeUid(room_key, node)
        return ok(
          await writeComment(
            room_key,
            () =>
              api(commentPath(room_key, uid), {
                method: 'POST',
                timeoutMs: 30000,
                body: JSON.stringify({
                  id: comment_id,
                  content,
                  reply_to,
                  mentions: toMentions(mentions)
                })
              }),
            extra
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'delete_comment',
    '删除节点上的一条评论。只能删除自己的评论；房主/管理员可删除任何人的。重复删除是幂等的。',
    {
      room_key: z.string().describe('房间号'),
      node: z.string().describe('节点 uid、完整标题或路径'),
      comment_id: z.string().describe('要删除的评论 id')
    },
    async ({ room_key, node, comment_id }, extra = {}) => {
      try {
        const uid = await locateNodeUid(room_key, node)
        return ok(
          await writeComment(
            room_key,
            () =>
              api(`${commentPath(room_key, uid)}/${encodeURIComponent(comment_id)}`, {
                method: 'DELETE',
                timeoutMs: 30000
              }),
            extra
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'resolve_comment',
    '把节点的评论讨论标记为已解决（归档），或传 resolved=false 重新打开。',
    {
      room_key: z.string().describe('房间号'),
      node: z.string().describe('节点 uid、完整标题或路径'),
      resolved: z.boolean().describe('true=解决（默认），false=重新打开').optional()
    },
    async ({ room_key, node, resolved }, extra = {}) => {
      try {
        const uid = await locateNodeUid(room_key, node)
        return ok(
          await writeComment(
            room_key,
            () =>
              api(`${commentPath(room_key, uid)}/resolve`, {
                method: 'POST',
                timeoutMs: 30000,
                body: JSON.stringify({ resolved: resolved !== false })
              }),
            extra
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'list_todos',
    '列出导图「待办」分支中的任务。默认不返回已完成任务；这不是执行工具，不会修改导图。',
    {
      room_key: z.string().describe('房间号'),
      include_completed: z
        .boolean()
        .describe('是否同时返回已完成任务，默认false')
        .optional()
    },
    async ({ room_key, include_completed }) => {
      try {
        const qs = include_completed ? '?include_completed=true' : ''
        return ok(
          await api(`/api/files/${encodeURIComponent(room_key)}/todos${qs}`)
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'prepare_todo',
    '处理任何业务待办前必须先调用。读取任务子树，匹配任意SOP目标，并返回其C检查项、P计划、版本和候选项。若match_status=needs_confirmation，先在对话中请用户选择候选SOP；若not_found，任务留在待办。该工具不会执行业务，也不会修改导图。',
    {
      room_key: z.string().describe('房间号'),
      task: z.string().describe('待办任务uid或任务标题'),
      sop: z
        .string()
        .describe('可选，用户确认后的SOP目标uid、标题或完整路径')
        .optional()
    },
    async ({ room_key, task, sop }) => {
      try {
        return ok(
          await api(
            `/api/files/${encodeURIComponent(room_key)}/todos/prepare`,
            {
              method: 'POST',
              body: JSON.stringify({ task, sop })
            }
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'complete_todo',
    'AI完成P后调用。必须逐项提交prepare_todo返回的全部C叶子检查结果；仅当全部passed=true且SOP版本未变化时，才把整棵任务从「待办」移动到「已完成」。执行过程和错误不要写进导图。',
    {
      room_key: z.string().describe('房间号'),
      task: z.string().describe('待办任务uid或任务标题'),
      sop_uid: z.string().describe('prepare_todo返回的matched_sop.uid'),
      sop_version: z.string().describe('prepare_todo返回的matched_sop.version'),
      check_results: z
        .array(
          z.object({
            check_uid: z.string().describe('C叶子检查项uid'),
            passed: z.boolean().describe('该检查项是否已经通过'),
            evidence: z
              .string()
              .describe('可选验收依据，仅用于本次校验，不写入思维导图')
              .optional()
          })
        )
        .describe('全部C叶子检查项的结果'),
      summary: z
        .string()
        .describe('可选精简完成结果；保存为任务元数据，不新增过程节点')
        .optional()
    },
    async ({ room_key, ...body }) => {
      try {
        return ok(
          await api(
            `/api/files/${encodeURIComponent(room_key)}/todos/complete`,
            {
              method: 'POST',
              body: JSON.stringify(body)
            }
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'propose_sop_improvement',
    '发现任意业务SOP的C或P存在缺失时生成结构化建议。此工具只返回建议和proposal_id，不修改思维导图；必须先把建议展示给用户确认。',
    {
      room_key: z.string().describe('房间号'),
      sop_uid: z.string().describe('要完善的SOP目标uid'),
      section: z.enum(['C', 'P']).describe('修改C检查规则或P执行计划'),
      action: z.enum(['add', 'update', 'delete']).describe('建议的修改动作'),
      node_uid: z
        .string()
        .describe('update/delete时必填，必须是对应C/P下的内容节点uid')
        .optional(),
      content: z.string().describe('add/update时的新节点内容').optional(),
      reason: z.string().describe('提出修改的业务原因')
    },
    async ({ room_key, ...body }) => {
      try {
        return ok(
          await api(
            `/api/files/${encodeURIComponent(room_key)}/sop/proposals`,
            {
              method: 'POST',
              body: JSON.stringify(body)
            }
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'apply_sop_improvement',
    '仅在用户已经明确同意propose_sop_improvement展示的建议后调用。建议内容、proposal_id和SOP版本必须一致，否则拒绝写入。',
    {
      room_key: z.string().describe('房间号'),
      proposal_id: z
        .string()
        .describe('propose_sop_improvement返回的proposal_id'),
      sop_uid: z.string().describe('建议中的sop_uid'),
      sop_version: z.string().describe('建议中的sop_version'),
      section: z.enum(['C', 'P']).describe('建议中的section'),
      action: z.enum(['add', 'update', 'delete']).describe('建议中的action'),
      node_uid: z.string().describe('建议中的node_uid').optional(),
      content: z.string().describe('建议中的content').optional(),
      reason: z.string().describe('建议中的reason'),
      user_confirmed: z
        .boolean()
        .describe('只有用户在当前对话明确同意后才能传true')
    },
    async ({ room_key, ...body }) => {
      try {
        return ok(
          await api(
            `/api/files/${encodeURIComponent(room_key)}/sop/proposals/apply`,
            {
              method: 'POST',
              body: JSON.stringify(body)
            }
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'add_map_ref',
    '给节点添加/设置子脑图引用（等同网页「插入子脑图」）。target_map_id 为目标导图 room_key；不传 target_node 时绑定整张导图；传 target_node 时默认 mirror 定位到节点并植入目标子树（本地子节点可双向对照，不含跨房附件物理复制）。不能引用当前房间自身。成功返回 uid 与 mapRef。',
    {
      room_key: z.string().describe('当前导图房间号'),
      node: z
        .string()
        .describe('要挂子脑图的宿主节点 uid、完整标题或路径'),
      target_map_id: z.string().describe('目标导图 room_key（mapId）'),
      target_node: z
        .string()
        .describe(
          '可选：目标导图中的节点 uid/标题/路径。提供时默认按镜像同步定位到该节点并植入子树'
        )
        .optional(),
      sync_mode: z
        .enum(['map', 'mirror'])
        .describe(
          'map=只绑定引用不植入子树；mirror=定位到节点并植入子树。传了 target_node 且未指定时默认 mirror'
        )
        .optional(),
      title: z
        .string()
        .describe('可选：覆盖宿主节点显示标题；默认用目标节点/导图名')
        .optional(),
      implant: z
        .boolean()
        .describe('mirror 时是否植入子树，默认 true；false 只写 mapRef 元数据')
        .optional(),
      confirm_sop_change: z
        .boolean()
        .describe('宿主属于 SOP 时，必须先获用户确认并传 true')
        .optional(),
      operation_id: z
        .string()
        .uuid()
        .describe('可选幂等请求ID，超时后使用同一ID重试')
        .optional(),
      base_revision: z
        .number()
        .int()
        .min(0)
        .describe('可选预期基准修订号')
        .optional()
    },
    async (
      {
        room_key,
        node,
        target_map_id,
        target_node,
        sync_mode,
        title,
        implant,
        confirm_sop_change,
        operation_id,
        base_revision
      },
      extra = {}
    ) => {
      try {
        const mode =
          sync_mode ||
          (target_node ? 'mirror' : 'map')
        return okWrite(
          await addMapRefOp({
            api,
            writeNodeMap,
            roomKey: room_key,
            node,
            targetMapId: target_map_id,
            targetNodeId: target_node,
            syncMode: mode === 'mirror' ? 'mirror' : '',
            title,
            implant: implant !== false,
            confirmSopChange: confirm_sop_change === true,
            operationId: operation_id || randomUUID(),
            baseRevision: base_revision,
            signal: extra && extra.signal
          })
        )
      } catch (err) {
        return fail(err, {
          tool: 'add_map_ref',
          args: { node, target_map_id, target_node, sync_mode }
        })
      }
    }
  )

  server.tool(
    'update_map_ref',
    '编辑节点上已有的子脑图引用：可改目标导图、目标节点或同步模式。默认只更新 mapRef 元数据；reimplant=true 且改为 mirror 时会按新目标重新植入子树。节点没有 mapRef 时会报错，应改用 add_map_ref。',
    {
      room_key: z.string().describe('当前导图房间号'),
      node: z.string().describe('已挂子脑图的宿主节点 uid、标题或路径'),
      target_map_id: z
        .string()
        .describe('新的目标导图 room_key；省略则保留原目标图')
        .optional(),
      target_node: z
        .string()
        .describe(
          '新的目标节点；传空字符串表示改为绑定整张导图；省略则保留原目标节点'
        )
        .optional(),
      sync_mode: z
        .enum(['map', 'mirror'])
        .describe('map=整图绑定；mirror=定位节点镜像。省略则保留原模式')
        .optional(),
      title: z.string().describe('可选：同时改宿主显示标题').optional(),
      reimplant: z
        .boolean()
        .describe('为 true 且最终为 mirror 时，按新目标重新植入子树')
        .optional(),
      confirm_sop_change: z
        .boolean()
        .describe('宿主属于 SOP 时，必须先获用户确认并传 true')
        .optional(),
      operation_id: z.string().uuid().describe('可选幂等请求ID').optional(),
      base_revision: z.number().int().min(0).describe('可选预期基准修订号').optional()
    },
    async (
      {
        room_key,
        node,
        target_map_id,
        target_node,
        sync_mode,
        title,
        reimplant,
        confirm_sop_change,
        operation_id,
        base_revision
      },
      extra = {}
    ) => {
      try {
        return okWrite(
          await updateMapRefOp({
            api,
            writeNodeMap,
            roomKey: room_key,
            node,
            targetMapId: target_map_id,
            targetNodeId: target_node,
            syncMode:
              sync_mode === undefined
                ? undefined
                : sync_mode === 'mirror'
                  ? 'mirror'
                  : '',
            title,
            reimplant: reimplant === true,
            confirmSopChange: confirm_sop_change === true,
            operationId: operation_id || randomUUID(),
            baseRevision: base_revision,
            signal: extra && extra.signal
          })
        )
      } catch (err) {
        return fail(err, {
          tool: 'update_map_ref',
          args: { node, target_map_id, target_node, sync_mode }
        })
      }
    }
  )

  server.tool(
    'remove_map_ref',
    '移除节点上的子脑图引用（等同网页「移除子脑图」）。只清除 mapRef，本地子节点保留，不再跨图同步。节点本来没有引用时返回 removed=false。',
    {
      room_key: z.string().describe('当前导图房间号'),
      node: z.string().describe('要移除子脑图引用的节点 uid、标题或路径'),
      confirm_sop_change: z
        .boolean()
        .describe('节点属于 SOP 时，必须先获用户确认并传 true')
        .optional(),
      operation_id: z.string().uuid().describe('可选幂等请求ID').optional(),
      base_revision: z.number().int().min(0).describe('可选预期基准修订号').optional()
    },
    async (
      {
        room_key,
        node,
        confirm_sop_change,
        operation_id,
        base_revision
      },
      extra = {}
    ) => {
      try {
        return okWrite(
          await removeMapRefOp({
            api,
            writeNodeMap,
            roomKey: room_key,
            node,
            confirmSopChange: confirm_sop_change === true,
            operationId: operation_id || randomUUID(),
            baseRevision: base_revision,
            signal: extra && extra.signal
          })
        )
      } catch (err) {
        return fail(err, { tool: 'remove_map_ref', args: { node } })
      }
    }
  )

  server.tool(
    'add_node',
    '在指定节点下新增子节点。parent 可以是 uid、root，或路径如「根节点/产品」。成功只返回 uid，不返回整图。',
    {
      room_key: z.string().describe('房间号'),
      text: z.string().describe('节点文字'),
      parent: z
        .string()
        .describe('父节点 uid / root / 文字路径，默认加到根下')
        .optional(),
      note: z.string().describe('可选备注').optional(),
      hyperlink: z
        .string()
        .describe(
          '可选 HTTP/HTTPS 超链接。禁止 file:// 或本机盘符路径（如 D:\\a.html）；本地文件必须用 upload_attachment。空字符串表示不设置'
        )
        .optional(),
      hyperlinkTitle: z
        .string()
        .describe('可选超链接标题，对应 data.hyperlinkTitle')
        .optional(),
      confirm_sop_change: z
        .boolean()
        .describe('父节点属于SOP时，必须先获得用户确认并传true')
        .optional(),
      operation_id: z.string().uuid().describe('可选幂等请求ID，超时后使用同一ID重试').optional(),
      base_revision: z.number().int().min(0).describe('可选预期基准修订号；版本恢复冲突后不会自动换基准重试').optional()
    },
    async ({
      room_key,
      text,
      parent,
      note,
      hyperlink,
      hyperlinkTitle,
      confirm_sop_change,
      operation_id,
      base_revision
    }, extra = {}) => {
      try {
        return okWrite(
          await writeNodeMap(
            room_key,
            `/api/files/${encodeURIComponent(room_key)}/nodes`,
            'POST',
            {
              text,
              parent: parent || 'root',
              note,
              ...hyperlinkFields({ hyperlink, hyperlinkTitle }),
              confirm_sop_change
            },
            operation_id || randomUUID(),
            {
              signal: extra && extra.signal,
              baseRevision: base_revision,
              writeType: 'node.insert'
            }
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'set_node_knowledge_files',
    '替换一个节点的文件知识库挂载。先用 file-kb MCP 查询文件或文件夹 UUID，再用 query_nodes(scope=self, include_write_hints=true) 获取目标 UID 和 write_hints.update.knowledgeFiles 作为 expected。items 是保存后的完整列表，空列表为取消全部挂载。文件夹递归包含可访问的子文件。个人账号需同时具备脑图编辑和对应文件知识库查看权限。',
    {
      room_key: z.string().min(1).describe('房间号'),
      node_uid: z.string().min(1).max(200).describe('query_nodes 返回的准确 UID'),
      items: z.array(z.object({
        kind: z.enum(['file', 'folder']),
        id: z.string().uuid()
      }).strict()).max(nodeKnowledgeMount.MAX_REFERENCES).describe('保存后的完整挂载列表，只提供类型和 UUID'),
      expected: z.object({
        uid: z.string().min(1).max(200),
        '__fv.knowledgeFiles': z.number().int().min(0)
      }).strict().describe('复制 write_hints.update.knowledgeFiles，原样保留点号键'),
      confirm_sop_change: z.boolean().optional().describe('适用 SOP 写保护时，取得用户确认后传 true'),
      operation_id: z.string().uuid().optional().describe('幂等请求 ID，不确定是否已保存时以原参数重试'),
      base_revision: z.number().int().min(0).optional().describe('可选脑图修订号')
    },
    { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    async ({ room_key, node_uid, items, expected, confirm_sop_change, operation_id, base_revision }, extra = {}) => {
      const context = { tool: 'set_node_knowledge_files', args: { node_uid, expected } }
      try {
        return okWrite(await writeNodeMap(
          room_key,
          `/api/files/${encodeURIComponent(room_key)}/nodes/${encodeURIComponent(node_uid)}/knowledge-files`,
          'PATCH',
          { items, expected, confirm_sop_change },
          operation_id || randomUUID(),
          { signal: extra.signal, baseRevision: base_revision, writeType: 'node.update' }
        ), context)
      } catch (err) {
        return fail(err, context)
      }
    }
  )

  server.tool(
    'update_node',
    '修改节点文字、备注或超链接，成功只返回 uid。修改前 query_nodes(include_write_hints=true)，把所改字段组的 write_hints.update 对象放入 expected；点号键不可拆成嵌套对象，base_revision 不能替代字段版本。text 传纯文字，不传 HTML。hyperlink/hyperlinkTitle 对应 data 同名字段，空字符串表示清除。禁止用 note/text 写本机路径或挂载说明，挂文件用 upload_attachment。node 优先用 uid，也可用完整标题、部分文字或 根/父/子 路径。超时结果不确定时用相同 operation_id 重试核验。',
    {
      room_key: z.string().describe('房间号'),
      node: z.string().describe('节点 uid 或文字路径'),
      text: z.string().describe('新文字').optional(),
      note: z.string().describe('新备注').optional(),
      hyperlink: z
        .string()
        .describe(
          'HTTP/HTTPS 超链接。不传保持原链接；空字符串清除。禁止 file:// 或本机路径，本地文件用 upload_attachment'
        )
        .optional(),
      hyperlinkTitle: z
        .string()
        .describe('超链接标题。不传则保持原标题；空字符串清除')
        .optional(),
      expected: z
        .record(z.any())
        .describe(UPDATE_EXPECTED_HELP)
        .optional(),
      confirm_sop_change: z
        .boolean()
        .describe('节点属于SOP时，必须先获得用户确认并传true')
        .optional(),
      operation_id: z.string().uuid().describe('可选幂等请求ID，超时后使用同一ID重试').optional(),
      base_revision: z.number().int().min(0).describe('可选预期基准修订号；版本恢复冲突后不会自动换基准重试').optional()
    },
    async ({
      room_key,
      node,
      text,
      note,
      hyperlink,
      hyperlinkTitle,
      expected,
      confirm_sop_change,
      operation_id,
      base_revision
    }, extra = {}) => {
      try {
        return okWrite(
          await writeNodeMap(
            room_key,
            `/api/files/${encodeURIComponent(
              room_key
            )}/nodes/${encodeURIComponent(node)}`,
            'PATCH',
            {
              text,
              note,
              ...hyperlinkFields({ hyperlink, hyperlinkTitle }),
              ...(expected ? { expected } : {}),
              confirm_sop_change
            },
            operation_id || randomUUID(),
            {
              signal: extra && extra.signal,
              baseRevision: base_revision,
              writeType: 'node.update'
            }
          )
        )
      } catch (err) {
        return fail(err, { tool: 'update_node', args: { node, text, note, hyperlink, hyperlinkTitle, expected } })
      }
    }
  )

  server.tool(
    'move_node',
    '把节点移动到指定父节点，保留 uid、子树、附件、超链接和历史关联。必填 uid 和 parent_uid（可为 root），不支持标题路径；node/parent 是兼容别名，不能与它们冲突。expected 必须提供 uid、原 parent_uid 和 position；指定 index 时还需 anchor_uid/anchor_parent_uid/anchor_position 与 anchor_side=before|after，目标父节点确实为空时改用 target_empty=true。省略 index 时追加到末尾。',
    {
      room_key: z.string().describe('房间号'),
      uid: z.string().trim().min(1).describe('要移动的节点 UID；与 node 至少提供一个').optional(),
      parent_uid: z.string().trim().min(1).describe('目标父节点 UID 或 root；与 parent 至少提供一个').optional(),
      node: z.string().trim().min(1).describe('uid 的兼容别名').optional(),
      parent: z.string().trim().min(1).describe('parent_uid 的兼容别名').optional(),
      index: z.number().int().min(0).describe('目标父节点下的零基位置；省略时追加到末尾').optional(),
      expected: z
        .record(z.any())
        .describe('并发前置条件，必需键见工具说明；可选 target_* 三元组保护目标父节点')
        .optional(),
      confirm_sop_change: z
        .boolean()
        .describe('节点或父节点属于SOP时，必须先获得用户确认并传true')
        .optional(),
      operation_id: z.string().uuid().describe('可选幂等请求ID，超时后使用同一ID重试').optional(),
      base_revision: z.number().int().min(0).describe('可选预期基准修订号；版本恢复冲突后不会自动换基准重试').optional()
    },
    async ({ room_key, uid, parent_uid, node, parent, index, expected, confirm_sop_change, operation_id, base_revision }, extra = {}) => {
      try {
        if ((!uid && !node) || (!parent_uid && !parent) ||
          (uid && node && uid !== node) ||
          (parent_uid && parent && parent_uid !== parent)) {
          const error = new Error('move_node 需要 uid 和 parent_uid；兼容别名不能与它们冲突')
          error.code = 'MCP_MOVE_REFERENCE_INVALID'
          error.statusCode = 400
          error.operationId = operation_id || randomUUID()
          error.writeSubmitted = false
          throw error
        }
        const nodeUid = uid || node
        const parentUid = parent_uid || parent
        return okWrite(
          await writeNodeMap(
            room_key,
            `/api/files/${encodeURIComponent(room_key)}/nodes/${encodeURIComponent(nodeUid)}`,
            'PATCH',
            {
              parent_uid: parentUid,
              ...(index == null ? {} : { index }),
              ...(expected ? { expected } : {}),
              confirm_sop_change
            },
            operation_id || randomUUID(),
            {
              signal: extra && extra.signal,
              baseRevision: base_revision,
              writeType: 'node.move'
            }
          )
        )
      } catch (err) {
        return fail(err, { tool: 'move_node', args: { op: 'move', expected } })
      }
    }
  )

  server.tool(
    'delete_node',
    '删除节点及其全部子节点。不能删根节点。必须先调用 query_nodes(selector={"type":"uid","value":"<uid>"}, scope="self", include_subtree_token=true)，再把返回的 uid 和 subtree_token 作为 expected 传入；缺少时会被拒绝。成功只返回 uid，不返回整图。',
    {
      room_key: z.string().describe('房间号'),
      node: z.string().describe('节点 uid 或文字路径'),
      expected: z
        .record(z.any())
        .describe('并发前置条件：必需 uid 与通过 query_nodes include_subtree_token 取得的 subtree_token')
        .optional(),
      confirm_sop_change: z
        .boolean()
        .describe('节点属于SOP时，必须先获得用户确认并传true')
        .optional(),
      operation_id: z.string().uuid().describe('可选幂等请求ID，超时后使用同一ID重试').optional(),
      base_revision: z.number().int().min(0).describe('可选预期基准修订号；版本恢复冲突后不会自动换基准重试').optional()
    },
    async ({ room_key, node, expected, confirm_sop_change, operation_id, base_revision }, extra = {}) => {
      try {
        return okWrite(
          await writeNodeMap(
            room_key,
            `/api/files/${encodeURIComponent(
              room_key
            )}/nodes/${encodeURIComponent(node)}`,
            'DELETE',
            { ...(expected ? { expected } : {}), confirm_sop_change },
            operation_id || randomUUID(),
            {
              signal: extra && extra.signal,
              baseRevision: base_revision,
              writeType: 'node.delete'
            }
          )
        )
      } catch (err) {
        const uid = String((expected && expected.uid) || node || '')
        return fail(err, {
          tool: 'delete_node',
          args: { op: 'delete', expected },
          nextCall: /^PRECONDITION_/.test(String(err.code || '')) ? {
            tool: 'query_nodes',
            args: {
              room_key,
              selector: { type: looksLikeUid(uid) ? 'uid' : 'name', value: uid },
              scope: 'self',
              include_subtree_token: true
            }
          } : undefined
        })
      }
    }
  )

  server.tool(
    'apply_nodes',
    '一次提交最多 100 个新增、修改、移动或删除操作，成功项目共用一个版本号。已知多节点意图必须用本工具，禁止循环单项工具；单个节点用对应单项工具。parent 和 node 可以是 uid、root、完整标题或 根/父/子 路径，提交前会解析成 uid；同名无法唯一确定时整批拒绝。同批新建的节点要自带 uid，供后续操作引用。text 传纯文字。修改、移动、删除已有节点仍须带 expected。失败项目回滚到保存点并逐项返回结果；depends_on 填此前项目的零基索引，依赖失败的项目状态为 dependency_failed；全批失败时不增加版本。超过 100 项分批调用。REPLACE_CONFLICT 必须报告并等待用户指示；PRECONDITION_REQUIRED 按失败项的 guidance 处理。仅 Direct 和房间节点表就绪时支持，不可用会明确报错，不走 legacy 批量写。',
    {
      room_key: z.string().describe('房间号'),
      operations: z
        .array(
          z.object({
            op: z.enum(['add', 'update', 'move', 'delete']).describe('add 新增，update 修改，move 移动，delete 删除'),
            parent: z.string().describe('add 的父节点，或 move 的目标父节点 uid/root').optional(),
            node: z.string().describe('update/move/delete 的节点 uid；add 时可指定新节点 uid').optional(),
            index: z.number().int().min(0).describe('add/move 的零基同级位置；省略时追加').optional(),
            depends_on: z.array(z.number().int().min(0).max(99)).describe('依赖的此前操作零基索引；任一依赖失败则本项返回 dependency_failed').optional(),
            text: z.string().describe('节点文字').optional(),
            note: z.string().describe('备注').optional(),
            hyperlink: z
              .string()
              .describe(
                'HTTP/HTTPS 超链接。复制时传原 data.hyperlink；空字符串清除。禁止 file:// 或本机路径，本地文件用 upload_attachment'
              )
              .optional(),
            hyperlinkTitle: z
              .string()
              .describe('超链接标题，对应 data.hyperlinkTitle；空字符串清除')
              .optional(),
            expected: z
              .record(z.any())
              .describe('update：同 update_node 的 expected，例如 {"uid":"目标UID","__fv.text":12}；改超链接用 "__fv.hyperlink"。move：同 move_node，index 写在操作上，不能放进 expected。delete：同 delete_node，uid 与 subtree_token。')
              .optional(),
            confirm_sop_change: z
              .boolean()
              .describe('目标属于 SOP 时必须先获用户确认并传 true')
              .optional()
          })
        )
        .min(1)
        .max(100)
        .describe('最多 100 条，按顺序执行'),
      operation_id: z.string().uuid().describe('可选幂等请求ID，超时后使用同一ID重试并复用原逐项结果').optional(),
      base_revision: z.number().int().min(0).describe('可选预期基准修订号；版本恢复冲突后不会自动换基准重试').optional()
    },
    async ({ room_key, operations, operation_id, base_revision }, extra = {}) => {
      try {
        for (let index = 0; index < operations.length; index += 1) {
          const item = operations[index]
          const dependencies = item.depends_on || []
          if ((item.op !== 'add' && !String(item.node || '').trim()) ||
            (item.op === 'move' && !String(item.parent || '').trim()) ||
            dependencies.some(dependency => dependency >= index) ||
            new Set(dependencies).size !== dependencies.length) {
            const error = new Error(`apply_nodes 第 ${index} 项缺少必填节点引用，或 depends_on 不是互不重复的此前项下标`)
            error.code = 'BAD_BATCH_REQUEST'
            error.statusCode = 400
            error.operationId = operation_id || randomUUID()
            error.writeSubmitted = false
            throw error
          }
        }
        const resolved = new Map()
        const resolveBatchRef = async ref => {
          const value = String(ref || '').trim()
          if (!value || value === 'root' || looksLikeUid(value)) return value
          if (resolved.has(value)) return resolved.get(value)
          // Custom UIDs are not always UUIDs. Confirm the ref is already a live UID
          // before treating it as a title or path.
          try {
            const found = await api(`/api/files/${encodeURIComponent(room_key)}/nodes/query`, {
              method: 'POST',
              timeoutMs: 15000,
              body: JSON.stringify({
                selector: { type: 'uid', value },
                scope: 'self',
                projection: 'summary',
                attachment_content: 'metadata'
              })
            })
            const uid = String((found && found.resolved_target && found.resolved_target.uid) || '').trim()
            if (uid) {
              resolved.set(value, uid)
              return uid
            }
          } catch (err) {
            if (err.code !== 'NODE_NOT_FOUND') throw err
          }
          if (!value.includes('/')) {
            try {
              const found = await api(`/api/files/${encodeURIComponent(room_key)}/nodes/query`, {
                method: 'POST',
                timeoutMs: 15000,
                body: JSON.stringify({
                  selector: { type: 'name', value, match: 'exact' },
                  scope: 'self',
                  projection: 'summary',
                  attachment_content: 'metadata'
                })
              })
              const uid = String((found && found.resolved_target && found.resolved_target.uid) || '').trim()
              if (uid) {
                resolved.set(value, uid)
                return uid
              }
            } catch (err) {
              if (err.code !== 'NODE_NOT_FOUND') throw err
            }
          }
          const uid = await locateNodeUid(room_key, value)
          resolved.set(value, uid)
          return uid
        }
        const resolvedOperations = []
        for (const item of operations) {
          const next = { ...item }
          if (item.op === 'add' || item.op === 'move') next.parent = await resolveBatchRef(item.parent || 'root')
          if (item.op !== 'add') next.node = await resolveBatchRef(item.node)
          resolvedOperations.push(next)
        }
        const ops = resolvedOperations.map(item => {
          const confirm = item.confirm_sop_change
          if (item.op === 'add') {
            return {
              type: 'node.insert',
              payload: {
                parentUid: item.parent || 'root',
                ...(item.node ? { uid: item.node } : {}),
                ...(item.text != null ? { text: item.text } : {}),
                ...(item.note != null ? { note: item.note } : {}),
                ...(item.index != null ? { index: item.index } : {}),
                ...hyperlinkFields(item),
                ...(confirm != null ? { confirm_sop_change: confirm } : {})
              },
              ...(item.depends_on ? { depends_on: item.depends_on } : {})
            }
          }
          if (item.op === 'update') {
            const patch = {
              ...(item.text != null ? { text: item.text } : {}),
              ...(item.note != null ? { note: item.note } : {}),
              ...hyperlinkFields(item)
            }
            return {
              type: 'node.update',
              payload: {
                uid: item.node,
                patch,
                ...(item.expected ? { expected: item.expected } : {}),
                ...(confirm != null ? { confirm_sop_change: confirm } : {})
              },
              ...(item.depends_on ? { depends_on: item.depends_on } : {})
            }
          }
          if (item.op === 'move') {
            return {
              type: 'node.move',
              payload: {
                uid: item.node,
                parentUid: item.parent,
                ...(item.index != null ? { index: item.index } : {}),
                ...(item.expected ? { expected: item.expected } : {}),
                ...(confirm != null ? { confirm_sop_change: confirm } : {})
              },
              ...(item.depends_on ? { depends_on: item.depends_on } : {})
            }
          }
          return {
            type: 'node.delete',
            payload: {
              uid: item.node,
              ...(item.expected ? { expected: item.expected } : {}),
              ...(confirm != null ? { confirm_sop_change: confirm } : {})
            },
            ...(item.depends_on ? { depends_on: item.depends_on } : {})
          }
        })
        return okWrite(
          await writeNodeMap(
            room_key,
            `/api/maps/${encodeURIComponent(room_key)}/operations`,
            'POST',
            { type: 'node.batch', payload: { ops } },
            operation_id || randomUUID(),
            {
              signal: extra && extra.signal,
              baseRevision: base_revision,
              writeType: 'node.batch'
            }
          ),
          { tool: 'apply_nodes', args: { operations } }
        )
      } catch (err) {
        return fail(err, { tool: 'apply_nodes', args: { operations } })
      }
    }
  )

  server.tool(
    'replace_tree',
    '用完整树一次性覆盖整张导图，原有节点全部被替换。仅在用户明确要求生成或覆盖整图时使用，局部修改用节点工具。base_revision 必须是制定新内容时所读到的房间修订号；期间有人改过导图会返回 REPLACE_CONFLICT，须报告并等待用户指示，禁止换成最新修订号直接重提。只返回版本等元数据，不回传整图。',
    {
      room_key: z.string().describe('房间号'),
      title: z.string().describe('可选标题').optional(),
      tree: z.any().describe('思维导图树，{ data: { text }, children: [] }'),
      base_revision: z
        .number()
        .int()
        .min(0)
        .describe('query_nodes、get_map 或 export_room_tree 返回的房间修订号；刚用 create_map 新建的导图取其返回的 version'),
      confirm_sop_change: z
        .boolean()
        .describe('覆盖含SOP的导图前，必须先获得用户确认并传true')
        .optional(),
      operation_id: z.string().uuid().describe('可选幂等请求ID，超时后使用同一ID和原内容重试').optional()
    },
    async ({ room_key, title, tree, base_revision, confirm_sop_change, operation_id }, extra = {}) => {
      try {
        const result = await writeNodeMap(
          room_key,
          `/api/files/${encodeURIComponent(room_key)}/replace`,
          'POST',
          { title, tree, confirm_sop_change, require_base_match: true },
          operation_id || randomUUID(),
          { signal: extra.signal, baseRevision: base_revision, writeType: 'map.replace' }
        )
        return ok({
          ok: true,
          room_key,
          title: result.title,
          version: result.version,
          base_revision: result.base_revision,
          duplicate: !!result.duplicate,
          share_url: result.share_url,
          updated_at: result.updated_at
        })
      } catch (err) {
        return fail(err, { tool: 'replace_tree' })
      }
    }
  )

  server.tool(
    'rename_map',
    '重命名导图房间标题',
    {
      room_key: z.string().describe('房间号'),
      title: z.string().describe('新标题')
    },
    async ({ room_key, title }) => {
      try {
        return ok(
          await writeMap(
            room_key,
            `/api/files/${encodeURIComponent(room_key)}`,
            'PATCH',
            { title }
          )
        )
      } catch (err) {
        return fail(err)
      }
    }
  )

  server.tool(
    'delete_map',
    '把整张导图移入回收站，需要管理权限。调用前必须向用户展示导图标题并取得明确确认，confirm 必须为 true。所有人将无法再打开该导图；可在网页回收站恢复，彻底删除也只能在网页操作。',
    {
      room_key: z.string().describe('房间号'),
      confirm: z.literal(true).describe('已获得用户对删除该导图的明确确认，必须为 true')
    },
    async ({ room_key }) => {
      const trashed = { ok: true, room_key, trashed: true, restorable: true }
      try {
        const data = await api(`/api/files/${encodeURIComponent(room_key)}/trash`, {
          method: 'POST',
          body: '{}'
        })
        return ok({ ...trashed, title: data.file && data.file.title })
      } catch (err) {
        if (err.code === 'ROOM_TRASHED') return ok({ ...trashed, already_trashed: true })
        return fail(err)
      }
    }
  )

  server.tool(
    'get_share_link',
    '生成给人类打开的网页协同链接，打开后自动加入同一房间',
    {
      room_key: z.string().describe('房间号')
    },
    async ({ room_key }) => {
      try {
        const data = await api(
          `/api/files/${encodeURIComponent(room_key)}?format=meta`
        )
        return ok({
          room_key,
          title: data.title,
          share_url: data.share_url
        })
      } catch (err) {
        return fail(err)
      }
    }
  )

  installCompactToolList(server)
  return server
}

// Service and personal MCP tokens keep working. A signed-in LibreChat user
// instead presents their own OpenID access token, which resolves to that user.
async function resolveMcpAuthorization(req) {
  if (!MCP_TOKEN) return { status: 401 }
  const header = String(req.headers.authorization || '')
  if (header === `Bearer ${MCP_TOKEN}`) {
    return { authorization: header, userId: 'mcp-service' }
  }
  const raw = bearerToken(header)
  const mcpUser = raw ? verifyMcpUserToken(raw, MCP_TOKEN) : null
  if (mcpUser) return { authorization: header, userId: mcpUser.userId }
  if (!raw) return { status: 401 }
  let userId
  try {
    userId = await resolveOidcUserId(raw)
  } catch (err) {
    return { status: (err && err.statusCode) || 503 }
  }
  if (!userId) return { status: 401 }
  try {
    const authMod = await import('./auth.js')
    const auth = authMod.default || authMod
    const person = await auth.findActiveUser(userId)
    if (!person) return { status: 401 }
    return {
      authorization: `Bearer ${issueMcpUserToken(person.id, MCP_TOKEN)}`,
      userId: person.id
    }
  } catch {
    return { status: 503 }
  }
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, mcp-session-id, MCP-Protocol-Version, x-mcp-request-id'
  )
  res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id')
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve(undefined)
      try {
        resolve(JSON.parse(raw))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function sendSessionError(res, sessionId, id = null) {
  // Authentication has already succeeded. A lost transport is not an expired
  // credential: 401 would incorrectly send OAuth clients back to authorization.
  res.writeHead(sessionId ? 404 : 400, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(JSON.stringify({
    jsonrpc: '2.0',
    error: {
      code: -32001,
      message: sessionId
        ? 'Session expired, please reinitialize'
        : 'MCP-Session-Id is required, please initialize first'
    },
    id
  }))
}

// 一次性直传票据的 HTTP 入口：POST/PUT /mcp-upload/<id>，body 为原始字节。
// 票据在 create_upload_ticket 签发、upload_attachment 消费，成功落盘后
// 通知 agent 下一步带 upload_id 调 upload_attachment。
async function handleTicketUpload(req, res, url) {
  const sendJson = (code, payload) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(payload))
  }
  if (req.method !== 'POST' && req.method !== 'PUT') {
    sendJson(405, { error: 'method not allowed, use POST or PUT' })
    return
  }
  const uploadId = decodeURIComponent(url.pathname.slice('/mcp-upload/'.length))
  const ticket = getUploadTicket(uploadId)
  if (!ticket) {
    sendJson(404, {
      error: 'TICKET_NOT_FOUND',
      message: '上传票据不存在或已过期，请重新调用 create_upload_ticket'
    })
    return
  }
  if (ticket.receivedAt) {
    sendJson(409, { error: 'TICKET_ALREADY_USED', message: '该票据已接收过文件，请重新签发' })
    return
  }
  const declared = Number(req.headers['content-length'] || 0)
  if (declared > MAX_TICKET_UPLOAD_BYTES) {
    sendJson(413, {
      error: 'PAYLOAD_TOO_LARGE',
      message: `文件过大（${declared} 字节，上限 ${MAX_TICKET_UPLOAD_BYTES}）`
    })
    return
  }

  const chunks = []
  let received = 0
  let aborted = false
  await new Promise((resolve, reject) => {
    req.on('data', chunk => {
      if (aborted) return
      received += chunk.length
      if (received > MAX_TICKET_UPLOAD_BYTES) {
        aborted = true
        chunks.length = 0
        req.resume() // 排空剩余字节，避免连接被粗暴截断
        resolve()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', resolve)
    req.on('error', reject)
  })
  if (aborted) {
    sendJson(413, {
      error: 'PAYLOAD_TOO_LARGE',
      message: `文件超过上限（${MAX_TICKET_UPLOAD_BYTES} 字节），传输已中止`
    })
    return
  }

  const result = await saveTicketBytes(uploadId, Buffer.concat(chunks))
  if (!result.ok) {
    const code = result.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400
    sendJson(code, { error: result.code, message: result.message })
    return
  }
  sendJson(200, {
    ok: true,
    upload_id: uploadId,
    bytes: result.ticket.bytes,
    file_name: ticket.fileName || undefined,
    next:
      '字节已接收。调用 upload_attachment 时传 upload_id="' +
      uploadId +
      '"（加上 room_key' +
      (ticket.nodeRef ? ' 和 node="' + ticket.nodeRef + '"' : '') +
      '）完成挂载；本票据为一次性，挂载后即作废。'
  })
}

async function startHttp() {
  const sessions = createMcpSessions()
  sessions.startSweeper()

  const httpServer = http.createServer(async (req, res) => {
    setCors(res)
    const url = new URL(
      req.url || '/',
      `http://${req.headers.host || 'localhost'}`
    )
    // Download paths contain a bearer-like random ticket and must never enter
    // request logs. Normal MCP traffic keeps the existing diagnostics.
    if (!url.pathname.startsWith('/mcp-download/')) {
      requestErrorLog.observeRequestErrors(req, res, 'mcp')
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, api: API, sessions: sessions.size() }))
      return
    }

    if (url.pathname.startsWith('/mcp-upload/')) {
      await handleTicketUpload(req, res, url)
      return
    }

    if (url.pathname.startsWith('/mcp-download/')) {
      await handleAttachmentDownload(req, res, url, { apiBase: API })
      return
    }

    if (url.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'not found' }))
      return
    }

    const httpLifecycle = createMcpHttpLifecycle(req, res, mcpDiagnostics)

    const resolved = await resolveMcpAuthorization(req)
    if (!resolved.authorization) {
      const status = resolved.status === 503 ? 503 : 401
      httpLifecycle?.markAuthorization(status)
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: status === 503 ? 'unavailable' : 'unauthorized' }))
      return
    }
    httpLifecycle?.markAuthorization(200)
    const authorization = resolved.authorization
    const userId = resolved.userId
    req.authUser = { id: userId }

    try {
      const sessionId = req.headers['mcp-session-id']
      if (req.method === 'POST') {
        const body = await readJson(req)
        if (body && body.method === 'tools/call') {
          req.logMcpTool = body.params && body.params.name
          req.logRoomKey = body.params && body.params.arguments && body.params.arguments.room_key
        }
        httpLifecycle?.markBodyParsed(body)
        let transport = sessions.get(sessionId, userId)
        if (!transport && isInitializeRequest(body)) {
          // ?toolsets=core,files limits this connection; omitted means the server default.
          let toolsets
          try {
            toolsets = parseToolsets(url.searchParams.get('toolsets') || process.env.MCP_TOOLSETS)
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32602, message: err.message },
              id: body.id ?? null
            }))
            return
          }
          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: id => {
              sessions.add(id, transport, userId)
              sessions.track(id, res)
            }
          })
          transport.onclose = () => {
            if (transport.sessionId) sessions.remove(transport.sessionId)
          }
          const server = createServer(authorization, {
            publicBaseUrl: downloadPublicBase(req),
            toolsets
          })
          await server.connect(transport)
        }
        if (!transport) {
          sendSessionError(res, sessionId, body && body.id != null ? body.id : null)
          return
        }
        httpLifecycle?.markTransportDispatched()
        sessions.track(sessionId, res)
        await transport.handleRequest(req, res, body)
        return
      }

      const transport = sessions.get(sessionId, userId)
      if (!transport) {
        sendSessionError(res, sessionId)
        return
      }
      httpLifecycle?.markTransportDispatched()
      sessions.track(sessionId, res)
      await transport.handleRequest(req, res)
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, {
          'Content-Type': 'application/json; charset=utf-8'
        })
        res.end(JSON.stringify({ error: err.message || 'mcp error' }))
      }
    }
  })

  httpServer.listen(MCP_PORT, MCP_HOST, () => {
    console.error(`Mind-map MCP HTTP: http://${MCP_HOST}:${MCP_PORT}/mcp`)
    console.error(`Collab API: ${API}`)
  })
}

async function startStdio() {
  const server = createServer(undefined, {
    local: true,
    publicBaseUrl: downloadPublicBase(null)
  })
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

const httpMode = process.argv.includes('--http')
if (httpMode) {
  startHttp().catch(err => {
    console.error(err)
    process.exit(1)
  })
} else {
  startStdio().catch(err => {
    console.error(err)
    process.exit(1)
  })
}
