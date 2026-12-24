'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { parseSyncIntervalSeconds, MAX_TIMER_MS } = require('./syncInterval')

test('empty interval keeps the default 300 seconds', () => {
  assert.deepEqual(parseSyncIntervalSeconds(undefined), {
    enabled: true,
    seconds: 300,
    intervalMs: 300000
  })
  assert.equal(parseSyncIntervalSeconds('').seconds, 300)
})

test('explicit 0 disables scanning and is not treated as empty', () => {
  assert.deepEqual(parseSyncIntervalSeconds('0'), {
    enabled: false,
    seconds: 0,
    intervalMs: 0
  })
  assert.deepEqual(parseSyncIntervalSeconds(0), {
    enabled: false,
    seconds: 0,
    intervalMs: 0
  })
})

test('overflow intervals above the Node timer limit are rejected', () => {
  const parsed = parseSyncIntervalSeconds(String(Math.floor(MAX_TIMER_MS / 1000) + 1))
  assert.equal(parsed.rejected, 'overflow')
  assert.equal(parsed.seconds, 300)
  assert.equal(parsed.enabled, true)
})
