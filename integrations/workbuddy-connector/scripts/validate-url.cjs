const assert = require('node:assert/strict')

function validateMcpUrlTemplate(value) {
  assert.equal(typeof value, 'string', 'MCP URL must be a string')
  assert.match(value, /^(?:https?|\$\{SCHEMA\}):\/\//, 'MCP URL template must expose its protocol before substitution')
  const rendered = value.replace(/\$\{SCHEMA\}/g, 'https').replace(/\$\{[A-Z_0-9]+\}/g, 'placeholder')
  const url = new URL(rendered)
  assert.equal(url.protocol, 'https:', 'Remote connector URL must use HTTPS')
  assert.ok(url.hostname, 'MCP URL needs a host')
  assert.ok(!url.username && !url.password, 'MCP URL authority must not contain userinfo')
  return url
}

module.exports = { validateMcpUrlTemplate }
