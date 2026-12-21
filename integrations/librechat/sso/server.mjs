import express from 'express'
import { readFileSync } from 'node:fs'
import { createLocalJWKSet } from 'jose'
import { createPublicKey } from 'node:crypto'
import { Provider, interactionPolicy } from 'oidc-provider'
import { MongoClient } from 'mongodb'
import { mongoAdapter } from './adapter.mjs'
import { currentUser, identityClaims, nativeIdentityMatches } from './identity.mjs'
import { resolveAccessToken } from './accessToken.mjs'
import { canManageAgentRequest, syncAgentRolePolicy } from './agentPolicy.mjs'
import { installSchedules } from './schedules.mjs'
import { installWorkspace, createNativeClient } from './workspace.mjs'
import { startBuiltinModeling } from './builtinModeling.mjs'
import { startBuiltinApproval } from './builtinApproval.mjs'
import { installModelKeyAudit } from './modelKeyAudit.mjs'

const env = process.env
const issuer = env.OPENID_ISSUER
const origin = new URL(issuer).origin
const prefix = new URL(issuer).pathname.replace(/\/$/, '')
const mainUrl = env.MIND_MAP_INTERNAL_URL || 'http://app:80'
const mongo = new MongoClient(env.MONGO_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 })
await mongo.connect()
const db = mongo.db()
let agentRolesSynced = await syncAgentRolePolicy(db)
const jwks = JSON.parse(readFileSync('/run/secrets/oidc-jwks.json', 'utf8'))
const oidcKeySet = createLocalJWKSet({ keys: jwks.keys.map(key => ({ ...createPublicKey({ key, format: 'jwk' }).export({ format: 'jwk' }), kid: key.kid, alg: key.alg, use: key.use })) })
await db.collection('mind_map_oidc').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
const policy = interactionPolicy.base()
policy.get('login').checks.add(new interactionPolicy.Check('main_session', 'Use current main application identity', ctx => !ctx.oidc.result?.login))
const provider = new Provider(issuer, {
  adapter: mongoAdapter(db),
  jwks,
  clients: [{
    client_id: env.OPENID_CLIENT_ID, client_secret: env.OPENID_CLIENT_SECRET,
    redirect_uris: [origin + '/ai-workspace/oauth/openid/callback'],
    response_types: ['code'], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'client_secret_post'
  }],
  claims: { openid: ['sub'], profile: ['name', 'preferred_username', 'roles'], email: ['email', 'email_verified'] },
  cookies: { keys: [env.OPENID_SESSION_SECRET], names: { session: 'mind_map_ai_oidc' }, short: { path: prefix }, long: { path: prefix } },
  features: { devInteractions: { enabled: false } },
  pkce: { required: () => true },
  // Access tokens stay opaque. LibreChat forwards the signed-in user's token to
  // MCP; the internal resolver below turns it back into that same person.
  // The main app session is the account. These tokens follow it: a week of
  // active use, and thirty days before the provider session must be renewed.
  // Nginx still rejects AI calls when the main session is gone.
  issueRefreshToken(_ctx, client) {
    return client.grantTypeAllowed('refresh_token')
  },
  rotateRefreshToken: false,
  ttl: {
    AuthorizationCode: 60,
    AccessToken: 7 * 24 * 60 * 60,
    IdToken: 7 * 24 * 60 * 60,
    Interaction: 300,
    Session: 30 * 24 * 60 * 60,
    Grant: 30 * 24 * 60 * 60,
    RefreshToken: 30 * 24 * 60 * 60
  },
  interactions: { policy, url: (_ctx, interaction) => prefix + '/interaction/' + interaction.uid },
  findAccount: async (_ctx, id) => {
    const account = await db.collection('mind_map_oidc_accounts').findOne({ _id: id })
    if (!account) return undefined
    return { accountId: id, claims: async () => account.claims }
  }
})
provider.proxy = true
provider.on('server_error', (_ctx, err) => console.error('OIDC request failed:', err.name))
const app = express()
app.set('trust proxy', 1)
app.disable('x-powered-by')
app.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
app.get('/health', (_req, res) => res.send('OK'))
await installSchedules(app, { db, prefix, mainUrl, origin, env })
await installModelKeyAudit(app, { db, mainUrl, origin })
// LibreChat presents the signed-in user's opaque access token; it maps back to the same native user.
await installWorkspace(app, {
  db,
  native: createNativeClient({ jwtSecret: env.JWT_SECRET }),
  allowedMcpHosts: String(env.WORKSPACE_MCP_ALLOWED_HOSTS || 'app:80,knowledge-mcp:18792,file-kb-mcp:18801').split(',').map(h => h.trim()).filter(Boolean),
  async resolveUser(token) {
    const access = await provider.AccessToken.find(token)
    if (!access || access.isExpired === true || access.clientId !== env.OPENID_CLIENT_ID) return null
    const account = await db.collection('mind_map_oidc_accounts').findOne({ _id: access.accountId }, { projection: { userId: 1 } })
    if (!account?.userId) return null
    return db.collection('users').findOne({ provider: 'openid', openidIssuer: issuer, openidId: access.accountId }, { projection: { _id: 1, role: 1, name: 1 } })
  }
})

// Docker-internal only. Nginx publishes /ai-identity/, not this path.
// LibreChat's MCP connection presents the signed-in user's access token;
// the response is that person's main-app id and nothing else.
async function readLimitedBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      const err = new Error('body too large')
      err.statusCode = 413
      throw err
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

app.post('/internal/access-token', async (req, res) => {
  try {
    const raw = await readLimitedBody(req, 16384)
    let body
    try { body = JSON.parse(raw || '{}') } catch { return res.sendStatus(400) }
    const resolved = await resolveAccessToken({
      findAccessToken: token => provider.AccessToken.find(token),
      findAccount: id => db.collection('mind_map_oidc_accounts').findOne({ _id: id }, { projection: { userId: 1 } }),
      token: body && body.token
    })
    if (!resolved) return res.sendStatus(401)
    res.setHeader('Cache-Control', 'no-store')
    res.json(resolved)
  } catch (err) {
    if (err && err.statusCode === 413) return res.sendStatus(413)
    console.error('OIDC access token resolve failed:', err && err.name)
    res.sendStatus(503)
  }
})

// Called only by the main Nginx auth_request location. No identity headers are trusted.
app.get('/session', async (req, res) => {
  try {
    const user = await currentUser(req.headers.cookie, { mainUrl })
    if (!user) return res.sendStatus(401)
    const claims = identityClaims(user)
    const known = await db.collection('mind_map_oidc_accounts').findOne({ _id: claims.sub }, { projection: { userId: 1 } })
    if (!known || known.userId !== user.id) {
      await db.collection('mind_map_oidc_accounts').updateOne(
        { _id: claims.sub },
        { $set: { claims, userId: user.id } },
        { upsert: true }
      )
    }
    const uri = String(req.headers['x-original-uri'] || '')
    if (!canManageAgentRequest(user, uri, req.headers['x-original-method'])) return res.sendStatus(403)
    if (!agentRolesSynced) agentRolesSynced = await syncAgentRolePolicy(db)
    const protectedApi = /^\/ai-workspace\/(api|images|uploads)(\/|\?|$)/.test(uri)
    const publicBootstrap = /^\/ai-workspace\/api\/(config|auth\/logout)(?:\?|$)/.test(uri)
    if (protectedApi && !publicBootstrap) {
      const matches = await nativeIdentityMatches({
        authorization: req.headers.authorization, cookie: req.headers.cookie, user, db,
        jwtSecret: env.JWT_SECRET, refreshSecret: env.JWT_REFRESH_SECRET, issuer,
        oidcKeySet, clientId: env.OPENID_CLIENT_ID, findRefreshToken: token => provider.RefreshToken.find(token)
      })
      if (!matches) return res.sendStatus(401)
      // Keep native presentation in step with the main system, including removals
      // from the super-admin allowlist while an old ID token is still valid.
      await db.collection('users').updateOne({ provider: 'openid', openidIssuer: issuer, openidId: claims.sub, role: { $ne: user.superAdmin === true ? 'ADMIN' : 'USER' } }, { $set: { role: user.superAdmin === true ? 'ADMIN' : 'USER' } })
    }
    res.sendStatus(204)
  } catch { res.sendStatus(503) }
})

app.get(prefix + '/interaction/:uid', async (req, res, next) => {
  try {
    const user = await currentUser(req.headers.cookie, { mainUrl })
    if (!user) return res.redirect(302, origin + '/ai-tools?shell=full')
    const claims = identityClaims(user)
    const details = await provider.interactionDetails(req, res)
    if (details.params.client_id !== env.OPENID_CLIENT_ID) return res.sendStatus(403)
    await db.collection('mind_map_oidc_accounts').updateOne(
      { _id: claims.sub },
      { $set: { claims, userId: user.id } },
      { upsert: true }
    )
    if (details.prompt.name === 'login') {
      return provider.interactionFinished(req, res, { login: { accountId: claims.sub } }, { mergeWithLastSubmission: false })
    }
    if (details.prompt.name === 'consent') {
      if (details.session?.accountId !== claims.sub) return res.sendStatus(403)
      const grant = details.grantId ? await provider.Grant.find(details.grantId) : new provider.Grant({
        accountId: claims.sub, clientId: details.params.client_id
      })
      if (details.prompt.details.missingOIDCScope) grant.addOIDCScope(details.prompt.details.missingOIDCScope.join(' '))
      if (details.prompt.details.missingOIDCClaims) grant.addOIDCClaims(details.prompt.details.missingOIDCClaims)
      const grantId = await grant.save()
      return provider.interactionFinished(req, res, { consent: { grantId } }, { mergeWithLastSubmission: true })
    }
    res.sendStatus(403)
  } catch (err) { next(err) }
})
// The main application session is the authority on every fresh authorization.
// Do not let the provider's previous browser session retain a different main user.
// Resume/interaction cookies remain intact so PKCE, nonce and code checks are native.
app.get(prefix + '/auth', (req, _res, next) => {
  req.headers.cookie = String(req.headers.cookie || '').split(';').filter(part => {
    const name = part.trim().split('=')[0]
    return name !== 'mind_map_ai_oidc' && name !== 'mind_map_ai_oidc.sig'
  }).join(';')
  next()
})
app.use(prefix, provider.callback())
app.use((err, _req, res, _next) => { console.error('SSO failed:', err.name); res.status(503).send('登录服务暂时不可用，请返回主系统重试。') })
app.listen(3090, '0.0.0.0', () => {
  console.log('Main-session OpenID bridge listening on 3090')
  if (env.LIBRECHAT_BUILTIN_MODELING === 'true') startBuiltinModeling({ db, native: createNativeClient({ jwtSecret: env.JWT_SECRET }), issuer })
  startBuiltinApproval({ db, native: createNativeClient({ jwtSecret: env.JWT_SECRET }), issuer })
})
