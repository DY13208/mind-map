import test from 'node:test'
import assert from 'node:assert/strict'
import { createWedriveTools, ToolError } from '../src/tools.mjs'
import { WecomError } from '../src/wecom.mjs'

function fakeClient(overrides = {}) {
  return {
    configured: () => true,
    async spaceInfo(spaceid) { return { spaceid, space_name: '测试空间', auth_list: { auth_info: [] } } },
    async listFiles({ spaceid, fatherid }) {
      return {
        items: [
          { fileid: `${spaceid}_d.folder`, file_name: '资料', file_type: 1, file_size: 0 },
          { fileid: `${spaceid}_f.doc`, file_name: '说明.docx', file_type: 2, file_size: 12 },
          { fileid: `${spaceid}_d.sheet`, file_name: '在线表格', file_type: 4, file_size: 0, url: 'https://doc.weixin.qq.com/smartsheet/x' }
        ],
        next_start: 3,
        has_more: false
      }
    },
    async fileInfo(fileid) { return { fileid, file_name: 'note.txt', file_size: 11, file_type: 2 } },
    async downloadTicket({ fileid, selected_ticket }) {
      assert.ok(fileid || selected_ticket)
      return { download_url: 'https://dl.example/x', cookie_name: 'authkey', cookie_value: 'cv' }
    },
    async fetchBytes() { return { buffer: Buffer.from('hello world', 'utf8'), contentType: 'text/plain' } },
    ...overrides
  }
}

test('list_files maps file types and defaults fatherid to spaceid', async () => {
  const tools = createWedriveTools({ client: fakeClient(), env: { WEDRIVE_DEFAULT_SPACEID: 's.default' } })
  const result = await tools.callTool('wedrive_list_files', {})
  assert.equal(result.spaceid, 's.default')
  assert.equal(result.fatherid, 's.default')
  assert.equal(result.items[0].file_type_name, 'folder')
  assert.equal(result.items[0].api_downloadable, false)
  assert.equal(result.items[1].file_type_name, 'file')
  assert.equal(result.items[1].api_downloadable, true)
  assert.equal(result.items[2].url, 'https://doc.weixin.qq.com/smartsheet/x')
})

test('download_file extracts text and paginates with offset/length', async () => {
  const tools = createWedriveTools({ client: fakeClient(), env: {} })
  const first = await tools.callTool('wedrive_download_file', { fileid: 'f1', length: 5 })
  assert.equal(first.text, 'hello')
  assert.equal(first.total_chars, 11)
  assert.equal(first.truncated, true)
  assert.equal(first.next_offset, 5)
  assert.equal(first.file_name, 'note.txt')
  assert.equal(first.kind, 'text')

  const second = await tools.callTool('wedrive_download_file', { fileid: 'f1', offset: 5, length: 50 })
  assert.equal(second.text, ' world')
  assert.equal(second.truncated, false)
  assert.equal(second.next_offset, null)
})

test('download_ticket works without a fileid', async () => {
  let seen
  const client = fakeClient({ async downloadTicket(t) { seen = t; return { download_url: 'https://dl.example/x', cookie_name: '', cookie_value: '' } } })
  const tools = createWedriveTools({ client, env: {} })
  const result = await tools.callTool('wedrive_download_ticket', { selected_ticket: 'ticket-123', file_name: 'a.txt' })
  assert.equal(seen.selected_ticket, 'ticket-123')
  assert.equal(result.text, 'hello world')
})

test('spaceid is required when no default is configured', async () => {
  const tools = createWedriveTools({ client: fakeClient(), env: {} })
  await assert.rejects(() => tools.callTool('wedrive_list_files', {}), err => err instanceof ToolError && err.code === 'wedrive_space_required')
})

test('WeCom permission errors surface their stable code', async () => {
  const tools = createWedriveTools({
    client: fakeClient({ async listFiles() { throw new WecomError(640008, 'permision deny') } }),
    env: { WEDRIVE_DEFAULT_SPACEID: 's.client-space' }
  })
  await assert.rejects(
    () => tools.callTool('wedrive_list_files', {}),
    err => err instanceof WecomError && err.code === 'wedrive_permission_denied' && err.errcode === 640008
  )
})
