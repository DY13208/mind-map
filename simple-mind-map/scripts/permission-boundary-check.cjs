// Disposable local PostgreSQL only. Never reads workspace/production credentials.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const http = require('node:http')
const docker = args => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
const container = 'wcpd-permission-check-' + process.pid
let pool, server
async function main() {
  assert.match(docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']), /^(npipe:|unix:)/)
  docker(['run', '-d', '--rm', '--name', container, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:16-alpine'])
  try {
    for (let i = 0; ; i++) {
      try { docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']); break } catch (error) {
        if (i > 35) throw error
        await new Promise(resolve => setTimeout(resolve, 200))
      }
    }
    Object.assign(process.env, {
      MIND_MAP_SKIP_ROOT_ENV: '1', COLLAB_E2E: '1', WECOM_AUTH_ENABLED: '1',
      ONEID_AUTH_ENABLED: '0', WORKBUDDY_AUTH_ENABLED: '0',
      WECOM_CORP_ID: 'wwfixture', WECOM_AGENT_ID: '1', WECOM_SECRET: 'fixture-secret',
      WECOM_REDIRECT_URI: 'http://127.0.0.1/api/auth/wecom/callback',
      AUTH_APP_ORIGIN: 'http://127.0.0.1', AUTH_SESSION_SECRET: 'fixture-session-secret-at-least-32-characters',
      MIND_MAP_SUPER_ADMIN_IDS: 'admin', PGHOST: '127.0.0.1', PGUSER: 'postgres',
      MCP_TOKEN: 'fixture-mcp-secret-at-least-32-characters',
      PGDATABASE: 'postgres', PGPASSWORD: '', PGPORT: docker(['port', container, '5432/tcp']).split(':').pop()
    })
    const auth = require('../bin/auth')
    const acl = require('../bin/roomAcl')
    const { Pool } = require('pg')
    pool = new Pool()
    await auth.initAuth()
    const admin = await auth.createTestIdentity({ userId: 'admin' })
    const secondSession = await auth.createTestIdentity({ userId: 'admin' })
    const ordinary = await auth.createTestIdentity({ userId: 'ordinary' })
    server = http.createServer((req, res) => auth.handleAuthApi(req, res).catch(error => {
      res.writeHead(500); res.end(JSON.stringify({ error: error.message }))
    }))
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const base = 'http://127.0.0.1:' + server.address().port
    const call = async (identity, enabled, origin = 'http://127.0.0.1') => {
      const response = await fetch(base + '/api/auth/admin-view-mode', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: 'mind_map_session=' + (identity?.token || '') },
        body: JSON.stringify({ enabled })
      })
      return { status: response.status, body: await response.json() }
    }
    const request = identity => ({ headers: { cookie: 'mind_map_session=' + identity.token } })
    const actor = async identity => acl.actorFromReq({ authUser: await auth.authenticateRequest(request(identity)) })
    assert.equal((await actor(admin)).bypass, false, 'admin defaults to normal ACL')
    assert.equal((await call(ordinary, true)).status, 403)
    assert.equal((await call(null, true)).status, 401)
    assert.equal((await call(admin, true, 'https://untrusted.example')).status, 403)
    assert.equal((await call(admin, 'true')).status, 400)
    assert.equal((await call(admin, true)).status, 200)
    assert.equal((await actor(admin)).bypass, true)
    assert.equal((await actor(secondSession)).bypass, false, 'new session stays off')
    assert.equal((await actor(ordinary)).bypass, false)
    let disconnected = false
    let stop = auth.watchAdminMode(request(admin), await auth.authenticateRequest(request(admin)), () => { disconnected = true })
    assert.equal((await call(admin, false)).status, 200)
    assert.equal(disconnected, true, 'switch drops cached elevated sockets immediately')
    stop()
    assert.equal((await actor(admin)).bypass, false)
    await call(admin, true)
    disconnected = false
    stop = auth.watchAdminMode(request(admin), await auth.authenticateRequest(request(admin)), () => { disconnected = true })
    await pool.query('update auth_sessions set admin_view_mode = false')
    await new Promise(resolve => setTimeout(resolve, 2300))
    assert.equal(disconnected, true, 'cross-instance change invalidates sockets')
    stop()
    console.log('PASS: server session default, eligibility, ordinary user denial, CSRF, boolean validation, session isolation, socket revocation')

    await pool.query(`create table rooms(room_key text primary key,title text,cos_key text,nodes jsonb,version bigint default 0,
      metadata jsonb default '{}',node_counts_generation bigint default 0,team_id text,created_at timestamptz default now(),updated_at timestamptz default now(),owner_id text);
      create table room_tombstones(room_key text primary key);`)
    await acl.initSchema(pool)
    await require('../bin/fileSystem/schema').initFileSystemSchema(pool)
    const { createPgFileStore } = require('../bin/fileSystem/pgStore')
    const { inheritedMembers, withInheritanceTransaction } = require('../bin/fileSystem/folderInheritance')
    const { handleFileSystemApi } = require('../bin/fileSystem/http')
    const store = createPgFileStore(pool)
    const root = await store.insertFolder({ name: 'shared-parent', created_by: 'ordinary' })
    const child = await store.insertFolder({ name: 'three-members', parent_id: root.id, created_by: 'ordinary' })
    const leaf = await store.insertFolder({ name: 'inherited-child', parent_id: child.id, created_by: 'ordinary' })
    await store.setFolderMember(root.id, 'outsider', 'editor')
    for (const id of ['a', 'b', 'c']) await store.setFolderMember(child.id, id, 'viewer')
    for (const key of ['existing', 'leaf-room']) {
      await store.insertRoom({ room_key: key, title: key, owner_id: 'ordinary', folder_id: key === 'existing' ? child.id : leaf.id })
      await pool.query("insert into room_members(room_key,user_id,role,direct_role) values($1,'ordinary','owner','owner')", [key])
    }
    await withInheritanceTransaction(store, async (db, refresh) => refresh({ folderId: root.id }))
    assert.equal((await acl.getAccess(pool, 'existing', 'outsider')).role, 'editor', 'reproduces ancestor leak')
    await pool.query("insert into room_members(room_key,user_id,role,direct_role,source) values('existing','direct','viewer','viewer','direct_share')")
    await pool.query("insert into room_members(room_key,user_id,role,override_role,acl_v2,source) values('existing','override','editor','editor',true,'override')")
    const { repair } = require('./repair-folder-boundary.cjs')
    const preview = await repair(pool, { folderId: child.id, expectedOwner: 'ordinary', expectedMembers: 3 })
    assert.equal(preview.applied, false)
    assert.equal(preview.revokedRows, 2)
    assert.equal((await acl.getAccess(pool, 'existing', 'outsider')).role, 'editor', 'repair preview does not change grants')
    await assert.rejects(repair(pool, { folderId: child.id, apply: true, expectedOwner: 'wrong', expectedMembers: 3 }))
    const folderRequest = async (identity, method, body) => {
      const req = { url: '/api/folders/' + child.id + '/members', method, authUser: { id: identity }, headers: {} }
      const res = { status: 0, body: null, writeHead(code) { this.status = code }, end(value) { this.body = JSON.parse(String(value)) } }
      await handleFileSystemApi(req, res, { engine: { store }, body })
      return res
    }
    assert.equal((await folderRequest('ordinary', 'POST', { userId: 'a', role: 'viewer' })).status, 200)
    assert.equal((await store.getFolder(child.id)).inherit_acl, false, 'explicit member API establishes boundary')
    assert.equal((await folderRequest('outsider', 'GET')).status, 403, 'member API cannot leak private folder members')
    assert.equal((await acl.getAccess(pool, 'existing', 'outsider')).role, null)
    assert.equal((await acl.getAccess(pool, 'leaf-room', 'outsider')).role, null)
    assert.equal((await acl.getAccess(pool, 'existing', 'a')).role, 'viewer')
    assert.equal((await acl.getAccess(pool, 'leaf-room', 'a')).role, 'viewer')
    assert.equal((await acl.getAccess(pool, 'existing', 'ordinary')).role, 'owner')
    assert.equal((await acl.getAccess(pool, 'existing', 'direct')).role, 'viewer')
    assert.equal((await acl.getAccess(pool, 'existing', 'override')).role, 'editor')
    assert.equal((await inheritedMembers(store, leaf.id)).length, 3)
    assert.deepEqual((await store.listFolders({ userId: 'outsider' })).map(f => f.id), [root.id])
    assert.equal((await store.listFolders({ userId: 'a' })).length, 2)
    assert.equal((await store.listFolders({ userId: 'direct' })).length, 0, 'a file share must not reveal its private folder')
    assert.equal((await store.listFolders({ userId: 'override' })).length, 0, 'a file override must not reveal its private folder')
    await store.insertRoom({ room_key: 'new', title: 'new', owner_id: 'ordinary', folder_id: child.id })
    await withInheritanceTransaction(store, async (db, refresh) => refresh({ roomKey: 'new' }))
    assert.equal((await acl.getAccess(pool, 'new', 'outsider')).role, null)
    assert.equal((await acl.getAccess(pool, 'new', 'c')).role, 'viewer')
    await withInheritanceTransaction(store, async (db, refresh) => {
      for (const id of ['a', 'b', 'c']) await store.removeFolderMember(child.id, id, db)
      await refresh({ folderId: child.id })
    })
    assert.deepEqual(await inheritedMembers(store, leaf.id), [], 'removing last member never reopens parent inheritance')
    await acl.initSchema(pool)
    assert.equal((await acl.getAccess(pool, 'existing', 'outsider')).role, null, 'restart does not restore revoked grants')
    const applied = await repair(pool, { folderId: child.id, apply: true, expectedOwner: 'ordinary', expectedMembers: 0 })
    assert.equal(applied.applied, true)
    assert.equal((await pool.query('select count(*)::int as n from folder_acl_repair_backups where id=$1', [applied.backupId])).rows[0].n, 1)
    console.log('PASS: PostgreSQL ancestor boundary, descendant propagation, existing revocation, new files, folder listing, direct/override/owner preservation, restart')
  } finally {
    if (server) await new Promise(resolve => server.close(resolve))
    if (pool) await pool.end()
    docker(['rm', '-f', container])
  }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1) })
