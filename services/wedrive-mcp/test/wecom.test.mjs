import test from 'node:test'
import assert from 'node:assert/strict'
import { WecomClient, WecomError, errorCodeFor } from '../src/wecom.mjs'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

test('access_token is fetched once and cached across calls', async () => {
  const calls = []
  const fetchImpl = async url => {
    calls.push(url)
    if (url.includes('/cgi-bin/gettoken')) return jsonResponse({ errcode: 0, access_token: 'tok-1', expires_in: 7200 })
    return jsonResponse({ errcode: 0, file_list: { item: [{ fileid: 'f1', file_name: 'a.txt', file_type: 2 }] }, next_start: 1, has_more: false })
  }
  const client = new WecomClient({ corpId: 'ww1', corpSecret: 's1', fetchImpl, now: () => 1_000_000 })
  const result = await client.listFiles({ spaceid: 's.space', fatherid: 's.space' })
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].file_name, 'a.txt')
  await client.fileInfo('f1').catch(() => {})
  const gettokenCalls = calls.filter(u => u.includes('gettoken'))
  assert.equal(gettokenCalls.length, 1)
})

test('wedrive error codes are mapped to stable codes', async () => {
  assert.equal(errorCodeFor(640008), 'wedrive_permission_denied')
  assert.equal(errorCodeFor(40203), 'wedrive_deprecated_param')
  assert.equal(errorCodeFor(640026), 'wedrive_invalid_spaceid')
  assert.equal(errorCodeFor(60020), 'wecom_ip_not_allowed')

  const fetchImpl = async url => {
    if (url.includes('/cgi-bin/gettoken')) return jsonResponse({ errcode: 0, access_token: 'tok', expires_in: 7200 })
    return jsonResponse({ errcode: 640008, errmsg: 'permision deny' })
  }
  const client = new WecomClient({ corpId: 'ww1', corpSecret: 's1', fetchImpl })
  await assert.rejects(
    client.listFiles({ spaceid: 's.client-space', fatherid: 's.client-space' }),
    err => err instanceof WecomError && err.errcode === 640008 && err.code === 'wedrive_permission_denied'
  )
})

test('expired token (42001) triggers one refresh and retry', async () => {
  let tokenCalls = 0
  let listCalls = 0
  const fetchImpl = async url => {
    if (url.includes('/cgi-bin/gettoken')) {
      tokenCalls += 1
      return jsonResponse({ errcode: 0, access_token: `tok-${tokenCalls}`, expires_in: 7200 })
    }
    listCalls += 1
    if (listCalls === 1) return jsonResponse({ errcode: 42001, errmsg: 'access_token expired' })
    return jsonResponse({ errcode: 0, file_list: { item: [] }, next_start: 0, has_more: false })
  }
  const client = new WecomClient({ corpId: 'ww1', corpSecret: 's1', fetchImpl })
  const result = await client.listFiles({ spaceid: 's.space', fatherid: 's.space' })
  assert.deepEqual(result.items, [])
  assert.equal(tokenCalls, 2)
  assert.equal(listCalls, 2)
})

test('download flow sends cookie and enforces max bytes', async () => {
  const fetchImpl = async (url, init = {}) => {
    if (url.includes('/cgi-bin/gettoken')) return jsonResponse({ errcode: 0, access_token: 'tok', expires_in: 7200 })
    if (url.includes('/cgi-bin/wedrive/file_download')) {
      return jsonResponse({ errcode: 0, download_url: 'https://dl.example/x', cookie_name: 'authkey', cookie_value: 'cv' })
    }
    if (url === 'https://dl.example/x') {
      assert.equal(init.headers.Cookie, 'authkey=cv')
      return new Response('hello microdisk', { status: 200, headers: { 'Content-Type': 'text/plain' } })
    }
    throw new Error(`unexpected ${url}`)
  }
  const client = new WecomClient({ corpId: 'ww1', corpSecret: 's1', fetchImpl })
  const ticket = await client.downloadTicket({ fileid: 'f1' })
  const { buffer, contentType } = await client.fetchBytes(ticket)
  assert.equal(buffer.toString('utf8'), 'hello microdisk')
  assert.equal(contentType, 'text/plain')

  const small = new WecomClient({ corpId: 'ww1', corpSecret: 's1', fetchImpl, maxFileBytes: 4 })
  const t2 = await small.downloadTicket({ fileid: 'f1' })
  await assert.rejects(small.fetchBytes(t2), err => err.code === 'wedrive_file_too_large')
})
