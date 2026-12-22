// Tool definitions for the WeDrive MCP server (read / download only).
import { z } from 'zod'
import { describeFile } from './wecom.mjs'
import { extractText, sliceText } from './extract.mjs'

const DEFAULT_TEXT_CHARS = 4000
const MAX_TEXT_CHARS = 20000

export const TOOLS = [
  {
    name: 'wedrive_space_info',
    description: '获取企业微信微盘空间的名称、成员权限等信息。spaceid 可省略（使用服务端配置的默认空间）。只读。'
  },
  {
    name: 'wedrive_list_files',
    description: '列出企业微信微盘中某个空间/目录下的文件与文件夹（分页）。file_type: 1 文件夹、2 普通文件、3 文档、4 表格、5 收集表、6 幻灯片。只读。'
  },
  {
    name: 'wedrive_file_info',
    description: '获取企业微信微盘中某个文件的详情（文件名、大小、类型、md5 等）。只读。'
  },
  {
    name: 'wedrive_download_file',
    description: '按 fileid 下载微盘文件并取回文本内容（支持 txt/md/csv/json/html、docx、xlsx/xls、pdf、pptx）。返回 { file_name, kind, text, total_chars, truncated, next_offset }，超长文本用 offset/length 分页继续读。只读。'
  },
  {
    name: 'wedrive_download_ticket',
    description: '按企业微信 JS-SDK 文件选择器返回的 selected_ticket 下载文件并取回文本内容（适用于“全员”等客户端创建的共享空间：先由用户在企微客户端选文件拿到 ticket，再调用本工具）。只读。'
  }
]

export const TOOL_FIELDS = {
  wedrive_space_info: {
    spaceid: z.string().min(1).max(200).optional().describe('微盘空间 spaceid（s. 开头）；省略时使用 WEDRIVE_DEFAULT_SPACEID')
  },
  wedrive_list_files: {
    spaceid: z.string().min(1).max(200).optional().describe('微盘空间 spaceid；省略时使用 WEDRIVE_DEFAULT_SPACEID'),
    fatherid: z.string().min(1).max(200).optional().describe('目录 fileid；省略时为空间根目录（等于 spaceid）'),
    sort_type: z.number().int().min(1).max(6).optional().describe('1 名字升序 2 名字降序 3 大小升序 4 大小降序 5 修改时间升序 6 修改时间降序'),
    start: z.number().int().min(0).optional().describe('分页起点，首次传 0'),
    limit: z.number().int().min(1).max(1000).optional().describe('单次最大条数（≤1000，默认 100）')
  },
  wedrive_file_info: {
    fileid: z.string().min(1).max(300).describe('文件 fileid')
  },
  wedrive_download_file: {
    fileid: z.string().min(1).max(300).describe('文件 fileid（仅普通文件 file_type=2 可下载）'),
    offset: z.number().int().min(0).optional().describe('文本分页起点（默认 0）'),
    length: z.number().int().min(1).max(MAX_TEXT_CHARS).optional().describe('本次返回的最大字符数（默认 4000）'),
    file_name: z.string().max(500).optional().describe('可选：文件名提示，用于判断解析器（一般不需要传）')
  },
  wedrive_download_ticket: {
    selected_ticket: z.string().min(1).max(4000).describe('企微 JS-SDK 文件选择器返回的 selectedTicket（30 分钟有效）'),
    file_name: z.string().max(500).optional().describe('可选：文件名提示，用于选择解析器'),
    offset: z.number().int().min(0).optional().describe('文本分页起点（默认 0）'),
    length: z.number().int().min(1).max(MAX_TEXT_CHARS).optional().describe('本次返回的最大字符数（默认 4000）')
  }
}

export class ToolError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function clampInt(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.floor(n)))
}

function resolveSpace(env, args) {
  const spaceid = String((args && args.spaceid) || env.WEDRIVE_DEFAULT_SPACEID || '').trim()
  if (!spaceid) {
    throw new ToolError('wedrive_space_required', '未提供 spaceid，且服务端未配置 WEDRIVE_DEFAULT_SPACEID。')
  }
  return spaceid
}

async function downloadAndRead(client, env, { fileid, selected_ticket, file_name, offset, length }) {
  const ticket = await client.downloadTicket({ fileid, selected_ticket })
  const { buffer, contentType } = await client.fetchBytes(ticket)

  let info = null
  if (fileid) {
    try { info = await client.fileInfo(fileid) } catch (_) { /* metadata is best effort */ }
  }
  const name = String((info && info.file_name) || file_name || '').trim()
  const extracted = await extractText({ buffer, fileName: name, mime: contentType })
  const sliced = sliceText(extracted.text, {
    offset: clampInt(offset, 0, 0, Number.MAX_SAFE_INTEGER),
    length: clampInt(length, DEFAULT_TEXT_CHARS, 1, MAX_TEXT_CHARS),
    maxChars: clampInt(env.WEDRIVE_MAX_TEXT_CHARS, MAX_TEXT_CHARS, 1, 200000)
  })

  return {
    ...(fileid ? { fileid } : {}),
    file_name: name,
    file_size: Number((info && info.file_size) || buffer.length),
    downloaded_bytes: buffer.length,
    mime: contentType || '',
    kind: extracted.kind,
    parser: extracted.parser,
    ...(extracted.note ? { note: extracted.note } : {}),
    ...sliced
  }
}

export function createWedriveTools({ client, env = process.env } = {}) {
  return {
    async callTool(name, args = {}) {
      switch (name) {
        case 'wedrive_space_info': {
          const spaceid = resolveSpace(env, args)
          const info = await client.spaceInfo(spaceid)
          return { spaceid, ...info }
        }
        case 'wedrive_list_files': {
          const spaceid = resolveSpace(env, args)
          const fatherid = String((args && args.fatherid) || spaceid).trim()
          const result = await client.listFiles({
            spaceid,
            fatherid,
            sort_type: clampInt(args && args.sort_type, 5, 1, 6),
            start: clampInt(args && args.start, 0, 0, Number.MAX_SAFE_INTEGER),
            limit: clampInt(args && args.limit, 100, 1, 1000)
          })
          return {
            spaceid,
            fatherid,
            items: result.items.map(describeFile),
            next_start: result.next_start,
            has_more: result.has_more
          }
        }
        case 'wedrive_file_info': {
          const fileid = String((args && args.fileid) || '').trim()
          if (!fileid) throw new ToolError('wedrive_fileid_required', 'fileid 不能为空')
          const info = await client.fileInfo(fileid)
          return describeFile(info)
        }
        case 'wedrive_download_file': {
          const fileid = String((args && args.fileid) || '').trim()
          if (!fileid) throw new ToolError('wedrive_fileid_required', 'fileid 不能为空')
          return downloadAndRead(client, env, {
            fileid,
            file_name: args && args.file_name,
            offset: args && args.offset,
            length: args && args.length
          })
        }
        case 'wedrive_download_ticket': {
          const selected_ticket = String((args && args.selected_ticket) || '').trim()
          if (!selected_ticket) throw new ToolError('wedrive_ticket_required', 'selected_ticket 不能为空')
          return downloadAndRead(client, env, {
            selected_ticket,
            file_name: args && args.file_name,
            offset: args && args.offset,
            length: args && args.length
          })
        }
        default:
          throw new ToolError('unknown_tool', `未知工具: ${name}`)
      }
    }
  }
}

export { DEFAULT_TEXT_CHARS, MAX_TEXT_CHARS }
