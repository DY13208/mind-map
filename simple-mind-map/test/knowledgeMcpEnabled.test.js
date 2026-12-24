const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { knowledgeMcpEnabled, knowledgeMcpConfigured } = require('../bin/knowledgeMcpToken')

const root = path.resolve(__dirname, '../..')

test('knowledge MCP stays enabled unless the switch is explicitly off', () => {
  assert.equal(knowledgeMcpEnabled({}), true)
  assert.equal(knowledgeMcpEnabled({ KNOWLEDGE_MCP_ENABLED: '' }), true)
  assert.equal(knowledgeMcpEnabled({ KNOWLEDGE_MCP_ENABLED: 'true' }), true)
  for (const value of ['false', '0', 'off', 'no', 'FALSE']) {
    assert.equal(knowledgeMcpEnabled({ KNOWLEDGE_MCP_ENABLED: value }), false)
  }
  assert.equal(knowledgeMcpConfigured({ KNOWLEDGE_MCP_JWT_SECRET: 'secret' }), true)
  assert.equal(knowledgeMcpConfigured({ KNOWLEDGE_MCP_JWT_SECRET: 'secret', KNOWLEDGE_MCP_ENABLED: 'false' }), false)
  assert.equal(knowledgeMcpConfigured({ KNOWLEDGE_MCP_ENABLED: 'true' }), false)
})

test('startup files honor the knowledge MCP switch and keep the default on', () => {
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8')
  const start = fs.readFileSync(path.join(root, 'docker/start.sh'), 'utf8')
  const nginx = fs.readFileSync(path.join(root, 'docker/nginx.conf'), 'utf8')
  const dockerUp = fs.readFileSync(path.join(root, 'scripts/docker-up.js'), 'utf8')
  const wikiUp = fs.readFileSync(path.join(root, 'scripts/wiki-compiler-up.js'), 'utf8')
  const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8')

  assert.match(compose, /KNOWLEDGE_MCP_ENABLED: \$\{KNOWLEDGE_MCP_ENABLED:-true\}/)
  assert.match(compose, /replicas: \$\{KNOWLEDGE_MCP_REPLICAS:-1\}/)
  assert.doesNotMatch(compose, /knowledge-mcp:\n\s+condition: service_healthy/)
  assert.match(start, /KNOWLEDGE_MCP_ENABLED:-true/)
  assert.match(start, /__KNOWLEDGE_MCP_ENABLED__/)
  assert.match(nginx, /map "__KNOWLEDGE_MCP_ENABLED__" \$knowledge_mcp_enabled/)
  assert.match(nginx, /knowledge_mcp_disabled/)
  assert.match(nginx, /rewrite \^\/knowledge-mcp\/\(\.\*\)\$ \/\$1 break;/)
  assert.match(nginx, /resolver 127\.0\.0\.11/)
  assert.match(dockerUp, /knowledgeMcpEnabled\(\)/)
  assert.match(dockerUp, /KNOWLEDGE_MCP_REPLICAS = '0'/)
  assert.match(wikiUp, /knowledgeMcpEnabled \? \['knowledge-mcp'\]/)
  assert.match(example, /^KNOWLEDGE_MCP_ENABLED=true$/m)
})
