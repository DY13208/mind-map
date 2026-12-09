require('./loadEnv')

const crypto = require('crypto')
const { Pool } = require('pg')
const { bearerToken, verifyMcpUserToken } = require('./mcpUserToken')
const {
  envFlag,
  isCollabV2Enabled,
  isCollabV2EventBridgeEnabled
} = require('./collabV2/flag')
const { resolveDisplayName } = require('./displayName')

const SESSION_COOKIE = 'mind_map_session'
const OAUTH_BROWSER_COOKIE = 'mind_map_oauth_browser'
const OAUTH_STATE_TTL_SECONDS = 10 * 60
const TOKEN_REFRESH_MARGIN_SECONDS = 5 * 60
const WECOM_TOKEN_ERROR_CODES = new Set([40014, 42001])
const WECOM_IP_DENIED_ERROR_CODE = 60020
const OAUTH_PROVIDER_WECOM = 'wecom'
const OAUTH_PROVIDER_ONEID = 'oneid'
const OAUTH_PROVIDER_WORKBUDDY = 'workbuddy'
const OAUTH_PROVIDER_WORKBUDDY_LINK = 'workbuddy-link'
const OAUTH_PROVIDER_WORKBUDDY_TOOL = 'workbuddy-tool'
const codeBuddyGrants = new Map()
const adminModeEvents = new (require('events').EventEmitter)()
adminModeEvents.setMaxListeners(200)

let authPool = null
let authInitialization = null
let accessTokenCache = null
let accessTokenRequest = null
/** mobile → { userId, name?, avatar?, expiresAt } for AUTH_DEV_BYPASS_MOBILE */
let devBypassMobileCache = null

function normalizeMobileForWecom(mobile) {
  let raw = String(mobile || '').trim().replace(/[\s-]/g, '')
  if (raw.startsWith('+86') && raw.length === 14) raw = raw.slice(3)
  else if (raw.startsWith('86') && raw.length === 13) raw = raw.slice(2)
  if (!/^1\d{10}$/.test(raw)) return ''
  return raw
}

class AuthError extends Error {
  constructor(code, message, status = 502) {
    super(message)
    this.name = 'AuthError'
    this.code = code
    this.status = status
  }
}

function enabledValue(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase())
}

function base64UrlJson(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function issueYiranIdentityAssertion(user, env = process.env) {
  const secret = String(env.MIND_MAP_YIRAN_SSO_SECRET || '').trim()
  if (secret.length < 32) {
    throw new AuthError('yiran_sso_unavailable', '小策单点登录共享密钥未配置', 503)
  }
  const corpId = String(user && user.corpId || '').trim()
  const wecomUserId = String(user && user.wecomUserId || '').trim()
  if (!corpId || !wecomUserId) {
    throw new AuthError('yiran_identity_missing', '当前账号缺少企业微信身份', 403)
  }
  const now = Math.floor(Date.now() / 1000)
  const payload = {
    v: 1,
    typ: 'identity_assertion',
    iss: 'mind-map',
    aud: 'yiran',
    sub: `wecom:${corpId}:${wecomUserId}`,
    corp_id: corpId,
    wecom_userid: wecomUserId,
    iat: now,
    exp: now + 90,
    jti: crypto.randomBytes(24).toString('hex')
  }
  const encoded = base64UrlJson(payload)
  const signature = crypto
    .createHmac('sha256', secret)
    .update(encoded, 'ascii')
    .digest('base64url')
  return `${encoded}.${signature}`
}

function required(env, key) {
  const value = String(env[key] || '').trim()
  if (!value) throw new Error(`启用登录时必须配置 ${key}`)
  return value
}

function positiveNumber(value, fallback, key) {
  const number = Number(value || fallback)
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`${key} 必须是正数`)
  }
  return number
}

function parseOrigin(value, key) {
  let url
  try {
    url = new URL(value)
  } catch (err) {
    throw new Error(`${key} 必须是完整的 http(s) 地址`)
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`${key} 仅支持 http 或 https`)
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${key} 只能包含协议、域名和端口`)
  }
  return url.origin
}

function optionalHttpsUrl(value, key) {
  const input = String(value || '').trim()
  if (!input) return ''
  let url
  try {
    url = new URL(input)
  } catch (err) {
    throw new Error(`${key} 必须是完整的 HTTPS 地址`)
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error(`${key} 必须是不含账号、密码和锚点的 HTTPS 地址`)
  }
  if (url.toString().length > 2048) {
    throw new Error(`${key} 不能超过 2048 个字符`)
  }
  return url.toString()
}

function oauthEndpoint(value, key) {
  const input = String(value || '').trim()
  let url
  try {
    url = new URL(input)
  } catch (err) {
    throw new Error(`${key} 必须是完整的 http(s) 地址`)
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`${key} 仅支持 http 或 https`)
  }
  if (url.protocol !== 'https:' && !isPrivateOrLocalHost(url.hostname)) {
    throw new Error(`${key} 在非本机环境必须使用 HTTPS`)
  }
  if (url.username || url.password || url.hash) {
    throw new Error(`${key} 不能包含账号、密码或锚点`)
  }
  return url.toString()
}

function isPrivateOrLocalHost(value) {
  const hostname = String(value || '')
    .trim()
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .split(':')[0]
    .toLowerCase()
  if (!hostname || hostname === 'localhost') return true
  if (hostname === '127.0.0.1' || hostname === '::1') return true
  if (hostname.endsWith('.local')) return true

  const match = hostname.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (!match) return false
  const parts = match.slice(1).map(Number)
  if (parts[0] === 10) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  return false
}

function requestHost(req) {
  const forwarded = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim()
  return forwarded || String(req.headers.host || '').trim()
}

function isDevBypassAllowed(req) {
  return isDevBypassAllowedFor(req, config)
}

function isDevBypassAllowedFor(req, authConfig) {
  if (!authConfig.enabled || !authConfig.devBypassKey) return false
  if (isPrivateOrLocalHost(requestHost(req))) return true
  const origin = normalizeOrigin(forwardedOrigin(req))
  const allowed = (authConfig.devBypassAllowedOrigins || []).includes(origin)
  if (!allowed && !authConfig.devBypassAllowPublic) return false
  if (req.headers.origin && normalizeOrigin(req.headers.origin) !== origin) return false
  return true
}

function readConfig(env = process.env) {
  const wecomEnabled = enabledValue(env.WECOM_AUTH_ENABLED)
  const oneIdEnabled = enabledValue(env.ONEID_AUTH_ENABLED)
  const workbuddyEnabled = enabledValue(env.WORKBUDDY_AUTH_ENABLED)
  const enabled = wecomEnabled || oneIdEnabled || workbuddyEnabled
  if (!enabled) return { enabled: false }

  let corpId = ''
  let agentId = ''
  let secret = ''
  let callback = null
  if (wecomEnabled) {
    corpId = required(env, 'WECOM_CORP_ID')
    agentId = required(env, 'WECOM_AGENT_ID')
    secret = required(env, 'WECOM_SECRET')
    const redirectUri = required(env, 'WECOM_REDIRECT_URI')

    if (!/^ww[a-zA-Z0-9_-]+$/.test(corpId)) {
      throw new Error('WECOM_CORP_ID 格式不正确，应为企业微信 CorpID')
    }
    if (!/^\d+$/.test(agentId)) {
      throw new Error('WECOM_AGENT_ID 必须是数字')
    }
    try {
      callback = new URL(redirectUri)
    } catch (err) {
      throw new Error('WECOM_REDIRECT_URI 必须是完整的 http(s) 地址')
    }
    if (!['http:', 'https:'].includes(callback.protocol)) {
      throw new Error('WECOM_REDIRECT_URI 仅支持 http 或 https')
    }
    if (callback.pathname !== '/api/auth/wecom/callback') {
      throw new Error('WECOM_REDIRECT_URI 路径必须是 /api/auth/wecom/callback')
    }
    if (callback.search || callback.hash) {
      throw new Error('WECOM_REDIRECT_URI 不能包含查询参数或锚点')
    }
  }

  let oneId = null
  if (oneIdEnabled) {
    const redirectUri = oauthEndpoint(
      required(env, 'ONEID_REDIRECT_URI'),
      'ONEID_REDIRECT_URI'
    )
    const redirect = new URL(redirectUri)
    if (redirect.pathname !== '/api/auth/oneid/callback') {
      throw new Error('ONEID_REDIRECT_URI 路径必须是 /api/auth/oneid/callback')
    }
    if (redirect.search || redirect.hash) {
      throw new Error('ONEID_REDIRECT_URI 不能包含查询参数或锚点')
    }
    const issuer = oauthEndpoint(required(env, 'ONEID_ISSUER'), 'ONEID_ISSUER')
      .replace(/\/$/, '')
    const scopes = String(env.ONEID_SCOPES || 'openid profile mobile')
      .split(/\s+/)
      .map(value => value.trim())
      .filter(Boolean)
    if (!scopes.includes('openid')) scopes.unshift('openid')
    oneId = {
      clientId: required(env, 'ONEID_CLIENT_ID'),
      clientSecret: required(env, 'ONEID_CLIENT_SECRET'),
      issuer,
      authorizationEndpoint: oauthEndpoint(
        required(env, 'ONEID_AUTHORIZATION_ENDPOINT'),
        'ONEID_AUTHORIZATION_ENDPOINT'
      ),
      tokenEndpoint: oauthEndpoint(
        required(env, 'ONEID_TOKEN_ENDPOINT'),
        'ONEID_TOKEN_ENDPOINT'
      ),
      userinfoEndpoint: oauthEndpoint(
        required(env, 'ONEID_USERINFO_ENDPOINT'),
        'ONEID_USERINFO_ENDPOINT'
      ),
      redirectUri: redirect.toString(),
      scopes: Array.from(new Set(scopes)),
      loginReady: enabledValue(env.ONEID_LOGIN_READY),
      autoLogin: enabledValue(env.ONEID_AUTO_LOGIN)
    }
  }

  let workbuddy = null
  if (workbuddyEnabled) {
    const redirectUri = oauthEndpoint(
      required(env, 'WORKBUDDY_REDIRECT_URI'),
      'WORKBUDDY_REDIRECT_URI'
    )
    const redirect = new URL(redirectUri)
    if (redirect.pathname !== '/oauth/callback') {
      throw new Error('WORKBUDDY_REDIRECT_URI 路径必须是 /oauth/callback')
    }
    if (redirect.search || redirect.hash) {
      throw new Error('WORKBUDDY_REDIRECT_URI 不能包含查询参数或锚点')
    }
    const scopes = String(env.WORKBUDDY_SCOPES || 'openid')
      .split(/\s+/)
      .map(value => value.trim())
      .filter(Boolean)
    if (!scopes.includes('openid')) scopes.unshift('openid')
    workbuddy = {
      clientId: required(env, 'WORKBUDDY_CLIENT_ID'),
      clientSecret: required(env, 'WORKBUDDY_CLIENT_SECRET'),
      authorizationEndpoint: oauthEndpoint(
        env.WORKBUDDY_AUTHORIZATION_ENDPOINT ||
          'https://www.workbuddy.cn/oauth2',
        'WORKBUDDY_AUTHORIZATION_ENDPOINT'
      ),
      tokenEndpoint: oauthEndpoint(
        env.WORKBUDDY_TOKEN_ENDPOINT ||
          'https://www.workbuddy.cn/oauth2/token',
        'WORKBUDDY_TOKEN_ENDPOINT'
      ),
      userinfoEndpoint: oauthEndpoint(
        env.WORKBUDDY_USERINFO_ENDPOINT ||
          'https://www.workbuddy.cn/oauth2/userinfo',
        'WORKBUDDY_USERINFO_ENDPOINT'
      ),
      redirectUri: redirect.toString(),
      scopes: Array.from(new Set(scopes)),
      autoLogin: enabledValue(env.WORKBUDDY_AUTO_LOGIN)
    }
  }

  const sessionSecret = required(env, 'AUTH_SESSION_SECRET')
  const mcpToken = required(env, 'MCP_TOKEN')
  if (sessionSecret.length < 32) {
    throw new Error('AUTH_SESSION_SECRET 至少需要 32 个字符')
  }
  if (mcpToken.length < 32) {
    throw new Error('启用登录时 MCP_TOKEN 至少需要 32 个字符')
  }

  const appOrigin = env.AUTH_APP_ORIGIN
    ? parseOrigin(env.AUTH_APP_ORIGIN, 'AUTH_APP_ORIGIN')
    : workbuddy
      ? new URL(workbuddy.redirectUri).origin
      : oneId
        ? new URL(oneId.redirectUri).origin
        : callback.origin
  const allowedOrigins = String(env.AUTH_ALLOWED_ORIGINS || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
    .map((value, index) =>
      parseOrigin(value, `AUTH_ALLOWED_ORIGINS entry ${index + 1}`)
    )
  const qrStyleUrl = optionalHttpsUrl(
    env.WECOM_QR_STYLE_URL,
    'WECOM_QR_STYLE_URL'
  )
  const sessionTtlHours = positiveNumber(
    env.AUTH_SESSION_TTL_HOURS,
    168,
    'AUTH_SESSION_TTL_HOURS'
  )
  const sessionMaxHours = positiveNumber(
    env.AUTH_SESSION_MAX_HOURS,
    720,
    'AUTH_SESSION_MAX_HOURS'
  )
  if (sessionMaxHours < sessionTtlHours) {
    throw new Error('AUTH_SESSION_MAX_HOURS 不能小于 AUTH_SESSION_TTL_HOURS')
  }

  const cookieSecure = String(env.AUTH_COOKIE_SECURE || 'auto').toLowerCase()
  if (!['auto', 'true', 'false'].includes(cookieSecure)) {
    throw new Error('AUTH_COOKIE_SECURE 只能是 auto、true 或 false')
  }

  const devBypassKey = String(env.AUTH_DEV_BYPASS_KEY || '').trim()
  const devBypassAllowPublic = enabledValue(env.AUTH_DEV_BYPASS_ALLOW_PUBLIC)
  const devBypassAllowedOrigins = String(env.AUTH_DEV_BYPASS_ALLOWED_ORIGINS || '')
    .split(',').map(value => value.trim()).filter(Boolean)
    .map(value => {
      const origin = parseOrigin(value, 'AUTH_DEV_BYPASS_ALLOWED_ORIGINS')
      if (!origin.startsWith('https://')) throw new Error('公网开发者登录仅允许 HTTPS 地址')
      return origin
    })
  if ((devBypassAllowPublic || devBypassAllowedOrigins.length) &&
      devBypassKey === 'yiran-dev-local-bypass-key-2026-stillgroup') {
    throw new Error('公网开发者登录不能使用仓库示例密钥，请生成随机 AUTH_DEV_BYPASS_KEY')
  }
  const devBypassUserName =
    String(env.AUTH_DEV_BYPASS_USER_NAME || '本地开发者')
      .trim()
      .slice(0, 100) || '本地开发者'
  const devBypassUserId =
    String(env.AUTH_DEV_BYPASS_USER_ID || 'dev-local')
      .trim()
      .slice(0, 255) || 'dev-local'
  const rawDevBypassMobile = String(env.AUTH_DEV_BYPASS_MOBILE || '').trim()
  const devBypassMobile = rawDevBypassMobile
    ? normalizeMobileForWecom(rawDevBypassMobile)
    : ''
  if (devBypassKey && devBypassKey.length < 32) {
    throw new Error('AUTH_DEV_BYPASS_KEY 至少需要 32 个字符')
  }
  if (rawDevBypassMobile && !devBypassMobile) {
    throw new Error(
      'AUTH_DEV_BYPASS_MOBILE 须为 11 位国内手机号，可带 +86 / 86 前缀'
    )
  }

  return {
    enabled: true,
    wecomEnabled,
    oneIdEnabled,
    oneId,
    workbuddyEnabled,
    workbuddy,
    corpId,
    agentId,
    secret,
    sessionSecret,
    mcpToken,
    redirectUri: callback ? callback.toString() : '',
    appOrigin,
    allowedOrigins,
    qrStyleUrl,
    sessionTtlSeconds: Math.round(sessionTtlHours * 60 * 60),
    sessionMaxSeconds: Math.round(sessionMaxHours * 60 * 60),
    cookieSecure,
    devBypassKey,
    devBypassAllowPublic,
    devBypassAllowedOrigins,
    devBypassUserName,
    devBypassUserId,
    devBypassMobile,
    wecomApiBase: String(
      env.WECOM_API_BASE || 'https://qyapi.weixin.qq.com'
    ).replace(/\/$/, ''),
    wecomSsoBase: String(
      env.WECOM_SSO_BASE || 'https://open.work.weixin.qq.com'
    ).replace(/\/$/, '')
  }
}

const config = readConfig()

function validateMcpDirectConfig() {
  if (!envFlag('COLLAB_MCP_DIRECT', true)) return
  if (!isCollabV2Enabled() || !isCollabV2EventBridgeEnabled()) {
    throw new Error(
      'COLLAB_MCP_DIRECT requires COLLAB_V2 and COLLAB_V2_EVENT_BRIDGE to be enabled'
    )
  }
}

validateMcpDirectConfig()

function verifyMcpAuthorization(authorization, token) {
  const secret = String(
    token !== undefined && token !== null
      ? token
      : config.mcpToken || process.env.MCP_TOKEN || ''
  ).trim()
  if (!secret) return null
  const header = String(authorization || '')
  if (safeEqualString(header, `Bearer ${secret}`)) {
    return { principalId: 'mcp-service', kind: 'service' }
  }
  const user = verifyMcpUserToken(bearerToken(header), secret)
  if (!user || !user.userId) return null
  return { principalId: String(user.userId).slice(0, 160), kind: 'user' }
}

function isAuthEnabled() {
  return config.enabled
}

function createPool() {
  return new Pool({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT || 5432),
    database: process.env.PGDATABASE,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    max: 5
  })
}

async function initAuth() {
  if (!config.enabled) return
  if (authInitialization) return authInitialization

  authPool = createPool()
  authInitialization = (async () => {
    await authPool.query(`
      create table if not exists wecom_users (
        user_id text primary key,
        corp_id text not null default '',
        wecom_userid text not null default '',
        name text not null,
        avatar text not null default '',
        position text not null default '',
        departments jsonb not null default '[]'::jsonb,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        last_login_at timestamptz not null default now()
      )
    `)
    await authPool.query(
      `alter table wecom_users add column if not exists corp_id text not null default ''`
    )
    await authPool.query(
      `alter table wecom_users add column if not exists wecom_userid text not null default ''`
    )
    await authPool.query(
      `alter table wecom_users add column if not exists position text not null default ''`
    )
    await authPool.query(
      `update wecom_users set corp_id = $1 where corp_id = ''`,
      [config.corpId]
    )
    await authPool.query(
      `update wecom_users set wecom_userid = user_id where wecom_userid = ''`
    )
    await authPool.query(
      `create unique index if not exists wecom_users_corp_wecom_userid_uq
       on wecom_users(corp_id, wecom_userid)`
    )
    await authPool.query(
      `create index if not exists wecom_users_corp_name_idx
       on wecom_users(corp_id, name, user_id)`
    )
    await authPool.query(`
      create table if not exists auth_sessions (
        token_hash text primary key,
        user_id text not null references wecom_users(user_id) on delete cascade,
        created_at timestamptz not null default now(),
        last_seen_at timestamptz not null default now(),
        expires_at timestamptz not null,
        absolute_expires_at timestamptz not null
      )
    `)
    await authPool.query(`
      create index if not exists auth_sessions_user_id_idx
      on auth_sessions(user_id)
    `)
    await authPool.query(`alter table auth_sessions add column if not exists admin_view_mode boolean not null default false`)
    await authPool.query(`
      create index if not exists auth_sessions_expires_at_idx
      on auth_sessions(expires_at)
    `)
    await authPool.query(`
      create table if not exists auth_oauth_states (
        nonce_hash text primary key,
        browser_hash text not null,
        provider text not null default 'wecom',
        return_to text not null default '/',
        created_at timestamptz not null default now(),
        expires_at timestamptz not null
      )
    `)
    await authPool.query(
      `alter table auth_oauth_states
       add column if not exists provider text not null default 'wecom'`
    )
    await authPool.query(`
      create index if not exists auth_oauth_states_expires_at_idx
      on auth_oauth_states(expires_at)
    `)
    await authPool.query(`
      create table if not exists auth_external_identities (
        provider text not null,
        subject_hash text not null,
        user_id text not null references wecom_users(user_id) on delete cascade,
        created_at timestamptz not null default now(),
        last_login_at timestamptz not null default now(),
        primary key (provider, subject_hash)
      )
    `)
    await authPool.query(`
      create index if not exists auth_external_identities_user_id_idx
      on auth_external_identities(user_id)
    `)
    // 按用户的侧边栏菜单可见性：只有显式配置过的项才落库，缺省跟随默认（全部可见）。
    await authPool.query(`
      create table if not exists user_menu_overrides (
        user_id text not null,
        menu_key text not null,
        visible boolean not null,
        updated_by text not null default '',
        updated_at timestamptz not null default now(),
        primary key (user_id, menu_key)
      )
    `)
    await authPool.query(
      `delete from auth_sessions
       where expires_at <= now() or absolute_expires_at <= now()`
    )
    await authPool.query(
      'delete from auth_oauth_states where expires_at <= now()'
    )
    await require('./cogneeSso').initStore(authPool)
  })()

  try {
    await authInitialization
  } catch (err) {
    authInitialization = null
    if (authPool) await authPool.end().catch(() => {})
    authPool = null
    throw err
  }
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url')
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex')
}

function safeEqualString(left, right) {
  const leftBuffer = Buffer.from(String(left || ''))
  const rightBuffer = Buffer.from(String(right || ''))
  return (
    leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  )
}

function hmac(label, value) {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(`${label}:${value}`)
    .digest('base64url')
}

function signValue(label, value) {
  return `${value}.${hmac(label, value)}`
}

function verifySignedValue(label, signed) {
  const value = String(signed || '')
  const separator = value.lastIndexOf('.')
  if (separator <= 0) return null
  const raw = value.slice(0, separator)
  const signature = value.slice(separator + 1)
  const expected = hmac(label, raw)
  const actualBuffer = Buffer.from(signature)
  const expectedBuffer = Buffer.from(expected)
  if (actualBuffer.length !== expectedBuffer.length) return null
  return crypto.timingSafeEqual(actualBuffer, expectedBuffer) ? raw : null
}

function parseCookies(req) {
  const cookies = {}
  String(req.headers.cookie || '')
    .split(';')
    .forEach(part => {
      const separator = part.indexOf('=')
      if (separator <= 0) return
      const key = part.slice(0, separator).trim()
      const value = part.slice(separator + 1).trim()
      try {
        cookies[key] = decodeURIComponent(value)
      } catch (err) {
        cookies[key] = value
      }
    })
  return cookies
}

function isSecureRequest(req) {
  if (config.cookieSecure === 'true') return true
  if (config.cookieSecure === 'false') return false
  const forwarded = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
  return forwarded === 'https' || !!(req.socket && req.socket.encrypted)
}

function appendCookie(res, cookie) {
  const current = res.getHeader('Set-Cookie')
  if (!current) {
    res.setHeader('Set-Cookie', cookie)
    return
  }
  res.setHeader(
    'Set-Cookie',
    Array.isArray(current) ? [...current, cookie] : [current, cookie]
  )
}

function setCookie(res, req, name, value, maxAgeSeconds) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.round(maxAgeSeconds))}`
  ]
  if (isSecureRequest(req)) parts.push('Secure')
  appendCookie(res, parts.join('; '))
}

function clearCookie(res, req, name) {
  setCookie(res, req, name, '', 0)
}

function forwardedOrigin(req) {
  const protocol =
    String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim() || (req.socket && req.socket.encrypted ? 'https' : 'http')
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
  return host ? `${protocol}://${host}` : ''
}

function normalizeOrigin(value) {
  const input = String(value || '').trim()
  if (!input) return ''
  try {
    const url = new URL(input)
    if (
      (url.protocol === 'http:' && url.port === '80') ||
      (url.protocol === 'https:' && url.port === '443')
    ) {
      url.port = ''
    }
    return url.origin
  } catch (err) {
    return ''
  }
}

function defaultPort(protocol) {
  return protocol === 'https:' ? '443' : '80'
}

function originsEquivalent(a, b) {
  const left = normalizeOrigin(a)
  const right = normalizeOrigin(b)
  if (!left || !right) return false
  if (left === right) return true
  try {
    const ua = new URL(left)
    const ub = new URL(right)
    if (ua.protocol !== ub.protocol || ua.hostname !== ub.hostname) {
      return false
    }
    const portA = ua.port || defaultPort(ua.protocol)
    const portB = ub.port || defaultPort(ub.protocol)
    if (portA === portB) return true
    // AUTH_APP_ORIGIN often omits the public port while the browser Origin keeps it.
    const nonDefault = [portA, portB].filter(
      port => port !== defaultPort(ua.protocol)
    )
    return nonDefault.length <= 1
  } catch (err) {
    return false
  }
}

function isAllowedOrigin(req, origin = req.headers.origin) {
  if (!origin) return true
  if (!config.enabled) return true
  const normalized = normalizeOrigin(origin)
  if (!normalized) return false
  const candidates = [config.appOrigin, forwardedOrigin(req)]
    .concat(config.allowedOrigins || [])
    .filter(Boolean)
  return candidates.some(candidate => originsEquivalent(candidate, normalized))
}

// 浏览器对同源/同站请求会发送 Sec-Fetch-Site，可以在 AUTH_APP_ORIGIN 配置与实际
// 访问地址不一致时（内网 IP、反向代理换协议等）依然识别出这是本站自己发起的请求。
function fetchSite(req) {
  return String(req.headers['sec-fetch-site'] || '')
    .trim()
    .toLowerCase()
}

function isSameSiteRequest(req) {
  const site = fetchSite(req)
  return site === 'same-origin' || site === 'same-site'
}

// 退出登录不涉及数据变更，被跨站伪造的最坏结果只是掉线，因此在来源白名单之外
// 额外接受浏览器标记的同站请求，避免用户因为配置问题永远退不出去。
function isLogoutRequestAllowed(req) {
  return isAllowedOrigin(req) || isSameSiteRequest(req)
}

// GET 退出用于顶层跳转兜底，必须拒绝 <img>/<script>/<iframe> 这类子资源发起的伪造
// 请求。Sec-Fetch-Dest 恰好能区分它们：只有顶层跳转才是 document。
function isTopLevelNavigation(req) {
  const dest = String(req.headers['sec-fetch-dest'] || '')
    .trim()
    .toLowerCase()
  // 不支持 Sec-Fetch-Dest 的旧浏览器只能放行，否则它们永远退不出去。
  return !dest || dest === 'document'
}

function applyCorsHeaders(req, res, options = {}) {
  const origin = String(req.headers.origin || '')
  const allowOrigin =
    origin &&
    (isAllowedOrigin(req, origin) ||
      (options.allowSameSite && isSameSiteRequest(req)))
  if (allowOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Credentials', 'true')
    res.setHeader('Vary', 'Origin')
  } else if (!config.enabled) {
    res.setHeader('Access-Control-Allow-Origin', '*')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS,HEAD')
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, mcp-session-id, x-client-id, X-Mind-File-Name, X-Mind-Mime-Type, X-Mind-Node-Uid, X-Mind-Source-Kind, X-Mind-Force-Extract, Tus-Resumable, Upload-Length, Upload-Offset, Upload-Metadata, Upload-Defer-Length, Upload-Concat'
  )
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Location, Tus-Resumable, Upload-Offset, Upload-Length, Upload-Metadata, Tus-Version, Tus-Max-Size, Tus-Extension, X-Mind-Attachment-Id'
  )
}

function sendJson(req, res, status, payload) {
  applyCorsHeaders(req, res)
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  }
  const cookies = res.getHeader('Set-Cookie')
  if (cookies) headers['Set-Cookie'] = cookies
  res.writeHead(status, headers)
  res.end(JSON.stringify(payload))
}

function safeReturnTo(value) {
  const input = String(value || '/')
  if (!input.startsWith('/') || input.startsWith('//')) return '/'
  try {
    const url = new URL(input, 'http://mind-map.local')
    if (url.origin !== 'http://mind-map.local') return '/'
    return `${url.pathname}${url.search}${url.hash}`
  } catch (err) {
    return '/'
  }
}

function appRedirectUrl(returnTo = '/', error = '') {
  const url = new URL(safeReturnTo(returnTo), config.appOrigin)
  if (error) url.searchParams.set('auth_error', error)
  return url.toString()
}

function codeBuddyToolReturnUrl(returnTo, error) {
  const url = new URL(safeReturnTo(returnTo || '/admin/workbuddy'), config.appOrigin)
  if (error) url.searchParams.set('codebuddy_error', error)
  else url.searchParams.set('codebuddy', '1')
  return url.toString()
}

function buildWecomLoginUrl(state, options = {}) {
  if (!config.wecomEnabled) {
    throw new AuthError('wecom_disabled', '企业微信登录未启用', 404)
  }
  const url = new URL('/wwopen/sso/qrConnect', config.wecomSsoBase)
  url.searchParams.set('appid', config.corpId)
  url.searchParams.set('agentid', config.agentId)
  url.searchParams.set('redirect_uri', config.redirectUri)
  url.searchParams.set('state', state)
  url.searchParams.set('lang', 'zh')
  if (options.embedded) url.searchParams.set('login_type', 'jssdk')
  if (config.qrStyleUrl) url.searchParams.set('href', config.qrStyleUrl)
  return url.toString()
}

// 企业微信客户端内使用网页授权，可直接复用客户端登录态获取成员 UserId，
// 与 PC 浏览器的 qrConnect 扫码登录是两条不同的官方流程。
function buildWecomClientLoginUrl(state) {
  if (!config.wecomEnabled) {
    throw new AuthError('wecom_disabled', '企业微信登录未启用', 404)
  }
  const url = new URL('https://open.weixin.qq.com/connect/oauth2/authorize')
  url.searchParams.set('appid', config.corpId)
  url.searchParams.set('redirect_uri', config.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'snsapi_base')
  url.searchParams.set('state', state)
  url.searchParams.set('agentid', config.agentId)
  url.hash = 'wechat_redirect'
  return url.toString()
}

function shouldAutoLoginOneId() {
  // 企业微信和 OneID 同时开启时，以稳定可用的企业微信登录为默认入口。
  // OneID 仍可手动选择，但绝不能因租户尚未配置登录方式而劫持整个登录页。
  return Boolean(
    config.oneIdEnabled &&
      config.oneId &&
      config.oneId.loginReady &&
      config.oneId.autoLogin &&
      !config.wecomEnabled
  )
}

function buildOneIdLoginUrl(state) {
  if (!config.oneIdEnabled || !config.oneId) {
    throw new AuthError('oneid_disabled', 'OneID 单点登录未启用', 404)
  }
  const url = new URL(config.oneId.authorizationEndpoint)
  url.searchParams.set('client_id', config.oneId.clientId)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('redirect_uri', config.oneId.redirectUri)
  url.searchParams.set('scope', config.oneId.scopes.join(' '))
  url.searchParams.set('state', state)
  return url.toString()
}

function shouldAutoLoginWorkBuddy() {
  return Boolean(
    config.workbuddyEnabled &&
      config.workbuddy &&
      config.workbuddy.autoLogin
  )
}

function readWorkBuddyOAuthClient() {
  const env = process.env
  const clientId = String(env.WORKBUDDY_CLIENT_ID || '').trim()
  const clientSecret = String(env.WORKBUDDY_CLIENT_SECRET || '').trim()
  const redirectUri = String(env.WORKBUDDY_REDIRECT_URI || '').trim()
  if (!clientId || !clientSecret || !redirectUri) return null
  let redirect
  try {
    redirect = new URL(redirectUri)
  } catch (err) {
    return null
  }
  if (redirect.pathname !== '/oauth/callback' || redirect.search || redirect.hash) return null
  const scopes = String(env.WORKBUDDY_SCOPES || 'openid')
    .split(/\s+/)
    .map(value => value.trim())
    .filter(Boolean)
  if (!scopes.includes('openid')) scopes.unshift('openid')
  return {
    clientId,
    clientSecret,
    redirectUri: redirect.toString(),
    authorizationEndpoint: String(env.WORKBUDDY_AUTHORIZATION_ENDPOINT || 'https://www.workbuddy.cn/oauth2').trim(),
    tokenEndpoint: String(env.WORKBUDDY_TOKEN_ENDPOINT || 'https://www.workbuddy.cn/oauth2/token').trim(),
    userinfoEndpoint: String(env.WORKBUDDY_USERINFO_ENDPOINT || 'https://www.workbuddy.cn/oauth2/userinfo').trim(),
    scopes: Array.from(new Set(scopes))
  }
}

function buildWorkBuddyAuthorizeUrl(client, state) {
  const url = new URL(client.authorizationEndpoint)
  url.searchParams.set('client_id', client.clientId)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('redirect_uri', client.redirectUri)
  url.searchParams.set('scope', client.scopes.join(' '))
  url.searchParams.set('state', state)
  url.searchParams.set('response_mode', 'query')
  return url.toString()
}

function buildWorkBuddyLoginUrl(state) {
  if (!config.workbuddyEnabled || !config.workbuddy) {
    throw new AuthError(
      'workbuddy_disabled',
      'WorkBuddy 单点登录未启用',
      404
    )
  }
  return buildWorkBuddyAuthorizeUrl(config.workbuddy, state)
}

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

async function fetchJson(url, options = {}) {
  const retries = Number(options.retries || 0)
  const method = String(options.method || 'GET').toUpperCase()
  const body =
    options.body === undefined || options.body === null
      ? undefined
      : typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body)
  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    try {
      const headers = { Accept: 'application/json' }
      if (body !== undefined) headers['Content-Type'] = 'application/json'
      const response = await fetch(url, {
        method,
        signal: controller.signal,
        headers,
        body
      })
      if (!response.ok) {
        throw new AuthError(
          'wecom_http_error',
          `企业微信接口返回 HTTP ${response.status}`
        )
      }
      return await response.json()
    } catch (err) {
      lastError = err
      if (attempt >= retries) break
      await delay(200 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  if (lastError && lastError.name === 'AbortError') {
    throw new AuthError('wecom_timeout', '企业微信接口请求超时')
  }
  if (lastError instanceof AuthError) throw lastError
  throw new AuthError('wecom_unavailable', '企业微信接口暂不可用')
}

function wecomUrl(pathname, params) {
  const url = new URL(pathname, config.wecomApiBase)
  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.set(key, String(value))
  })
  return url
}

function successfulWecomResponse(data) {
  return Number(data && data.errcode) === 0
}

function createWecomResponseError(data, fallbackCode, fallbackMessage) {
  const rawErrcode = data && data.errcode
  const errcode =
    rawErrcode === undefined || rawErrcode === null || rawErrcode === ''
      ? NaN
      : Number(rawErrcode)
  const normalizedErrcode = Number.isFinite(errcode) ? errcode : null
  if (normalizedErrcode === WECOM_IP_DENIED_ERROR_CODE) {
    const errmsg = String((data && data.errmsg) || '')
    const ipMatch = errmsg.match(/from ip:\s*([0-9a-f:.]+)/i)
    const ipHint = ipMatch ? `，当前出口 IP：${ipMatch[1]}` : ''
    return new AuthError(
      'wecom_ip_not_allowed',
      `企业微信拒绝当前服务器出口 IP（60020${ipHint}）`,
      503
    )
  }
  return new AuthError(
    fallbackCode,
    `${fallbackMessage}（${
      normalizedErrcode === null ? 'unknown' : normalizedErrcode
    }）`
  )
}

async function getAccessToken(forceRefresh = false) {
  if (!config.wecomEnabled) {
    throw new AuthError('wecom_disabled', '企业微信登录未启用', 503)
  }
  const now = Date.now()
  if (!forceRefresh && accessTokenCache && accessTokenCache.expiresAt > now) {
    return accessTokenCache.value
  }
  if (forceRefresh) accessTokenCache = null
  if (accessTokenRequest) return accessTokenRequest

  accessTokenRequest = (async () => {
    const data = await fetchJson(
      wecomUrl('/cgi-bin/gettoken', {
        corpid: config.corpId,
        corpsecret: config.secret
      }),
      { retries: 2 }
    )
    if (!successfulWecomResponse(data) || !data.access_token) {
      throw createWecomResponseError(
        data,
        'wecom_token_failed',
        '企业微信令牌获取失败'
      )
    }
    const expiresIn = Math.max(600, Number(data.expires_in || 7200))
    accessTokenCache = {
      value: data.access_token,
      expiresAt:
        Date.now() +
        Math.max(60, expiresIn - TOKEN_REFRESH_MARGIN_SECONDS) * 1000
    }
    return accessTokenCache.value
  })()

  try {
    return await accessTokenRequest
  } finally {
    accessTokenRequest = null
  }
}

async function getIdentityResponse(code, token) {
  return fetchJson(
    wecomUrl('/cgi-bin/auth/getuserinfo', {
      access_token: token,
      code
    })
  )
}

async function getProfileResponse(userId, token) {
  return fetchJson(
    wecomUrl('/cgi-bin/user/get', {
      access_token: token,
      userid: userId
    }),
    { retries: 1 }
  )
}

async function getUserIdByMobileResponse(mobile, token) {
  return fetchJson(
    wecomUrl('/cgi-bin/user/getuserid', {
      access_token: token
    }),
    {
      method: 'POST',
      body: { mobile },
      retries: 1
    }
  )
}

/**
 * Resolve WeCom userid from AUTH_DEV_BYPASS_MOBILE via user/getuserid.
 * Cached briefly so repeated local logins do not hammer the API.
 */
async function resolveDevBypassIdentityByMobile(mobile) {
  const normalized = normalizeMobileForWecom(mobile)
  if (!normalized) {
    throw new AuthError(
      'invalid_dev_mobile',
      'AUTH_DEV_BYPASS_MOBILE 须为 11 位国内手机号',
      400
    )
  }
  const now = Date.now()
  if (
    devBypassMobileCache &&
    devBypassMobileCache.mobile === normalized &&
    devBypassMobileCache.expiresAt > now
  ) {
    return {
      id: devBypassMobileCache.userId,
      name: devBypassMobileCache.name,
      avatar: devBypassMobileCache.avatar || ''
    }
  }

  let token = await getAccessToken()
  let data = await getUserIdByMobileResponse(normalized, token)
  if (WECOM_TOKEN_ERROR_CODES.has(Number(data && data.errcode))) {
    token = await getAccessToken(true)
    data = await getUserIdByMobileResponse(normalized, token)
  }
  if (!successfulWecomResponse(data)) {
    throw createWecomResponseError(
      data,
      'wecom_mobile_lookup_failed',
      '无法根据手机号查找企业微信成员'
    )
  }
  const userId = String(data.userid || data.UserId || '').trim()
  if (!userId || userId.length > 255) {
    throw new AuthError(
      'wecom_mobile_not_found',
      '企业微信中未找到该手机号对应的成员，请确认通讯录已维护手机号且应用有通讯录权限',
      404
    )
  }

  let name = ''
  let avatar = ''
  try {
    let profile = await getProfileResponse(userId, token)
    if (WECOM_TOKEN_ERROR_CODES.has(Number(profile && profile.errcode))) {
      token = await getAccessToken(true)
      profile = await getProfileResponse(userId, token)
    }
    if (successfulWecomResponse(profile)) {
      name = String(profile.name || '').slice(0, 100)
      avatar = wecomAvatarUrl(profile)
    }
  } catch (err) {
    console.warn(
      '[auth] Dev bypass profile lookup failed; using resolved UserId only'
    )
  }

  devBypassMobileCache = {
    mobile: normalized,
    userId,
    name,
    avatar,
    expiresAt: now + 30 * 60 * 1000
  }
  return { id: userId, name, avatar }
}

async function exchangeWecomCode(code) {
  const authCode = String(code || '')
  if (!authCode || authCode.length > 512) {
    throw new AuthError('missing_code', '企业微信未返回有效授权码', 400)
  }

  let token = await getAccessToken()
  let identity = await getIdentityResponse(authCode, token)
  if (WECOM_TOKEN_ERROR_CODES.has(Number(identity && identity.errcode))) {
    token = await getAccessToken(true)
    identity = await getIdentityResponse(authCode, token)
  }
  if (!successfulWecomResponse(identity)) {
    throw createWecomResponseError(
      identity,
      'wecom_identity_failed',
      '企业微信身份校验失败'
    )
  }

  const userId = String(identity.UserId || identity.userid || '').trim()
  if (!userId) {
    throw new AuthError(
      'not_enterprise_member',
      '当前扫码账号不是该企业应用的可见成员',
      403
    )
  }
  if (userId.length > 255) {
    throw new AuthError('invalid_user', '企业微信返回了无效成员身份')
  }

  let profile = null
  try {
    profile = await getProfileResponse(userId, token)
    if (WECOM_TOKEN_ERROR_CODES.has(Number(profile && profile.errcode))) {
      token = await getAccessToken(true)
      profile = await getProfileResponse(userId, token)
    }
    if (!successfulWecomResponse(profile)) {
      console.warn(
        `[auth] WeCom profile lookup failed: errcode=${
          Number(profile && profile.errcode) || 'unknown'
        }; using verified UserId`
      )
      profile = null
    }
  } catch (err) {
    console.warn('[auth] WeCom profile lookup failed; using verified UserId')
  }

  return {
    id: userId,
    corpId: config.corpId,
    name: String((profile && profile.name) || userId).slice(0, 100),
    // 通讯录真实名：拿不到 profile 时为空，不能拿 userid 覆盖已存储的好名字
    directoryName: String((profile && profile.name) || '').slice(0, 100),
    avatar: wecomAvatarUrl(profile),
    position: String((profile && profile.position) || '').slice(0, 100),
    departments: Array.isArray(profile && profile.department)
      ? profile.department.slice(0, 100)
      : []
  }
}

async function fetchOneIdJson(url, options = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.headers || {})
      },
      body: options.body,
      signal: controller.signal
    })
    const text = await response.text()
    let data = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch (err) {
      throw new AuthError(
        'oneid_invalid_response',
        'OneID 返回了无效响应',
        502
      )
    }
    if (!response.ok) {
      throw new AuthError(
        'oneid_http_error',
        `OneID 接口返回 HTTP ${response.status}`,
        502
      )
    }
    return data
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new AuthError('oneid_timeout', 'OneID 接口请求超时', 504)
    }
    if (err instanceof AuthError) throw err
    throw new AuthError('oneid_unavailable', 'OneID 服务暂不可用', 502)
  } finally {
    clearTimeout(timer)
  }
}

function oneIdClaims(data) {
  if (!data || typeof data !== 'object') return {}
  if (data.data && data.data.user && typeof data.data.user === 'object') {
    return data.data.user
  }
  if (data.data && typeof data.data === 'object') return data.data
  return data
}

function safeProfileImage(value) {
  const input = String(value || '').trim()
  return /^https?:\/\//i.test(input) ? input.slice(0, 1000) : ''
}

async function resolveOAuthWecomIdentity(claims, providerName = 'OAuth') {
  if (!config.wecomEnabled) return null
  const mobile = normalizeMobileForWecom(
    claims.mobile ||
      claims.phone_number ||
      claims.phoneNumber ||
      claims.phone ||
      claims.telephone
  )
  if (mobile) {
    try {
      const resolved = await resolveDevBypassIdentityByMobile(mobile)
      if (resolved && resolved.id) {
        return {
          id: resolved.id,
          name: resolved.name || '',
          avatar: resolved.avatar || '',
          position: '',
          departments: []
        }
      }
    } catch (err) {
      console.warn(
        `[auth] ${providerName} mobile could not be mapped to WeCom userid`
      )
    }
  }

  const username = String(
    claims.wecom_userid ||
      claims.wecomUserId ||
      claims.userid ||
      claims.user_id ||
      claims.preferred_username ||
      claims.username ||
      ''
  ).trim()
  if (!/^[a-zA-Z0-9_.@-]{1,64}$/.test(username)) return null
  try {
    let token = await getAccessToken()
    let profile = await getProfileResponse(username, token)
    if (WECOM_TOKEN_ERROR_CODES.has(Number(profile && profile.errcode))) {
      token = await getAccessToken(true)
      profile = await getProfileResponse(username, token)
    }
    if (!successfulWecomResponse(profile)) return null
    const userId = String(profile.userid || username).trim()
    if (!userId || userId.length > 255) return null
    return {
      id: userId,
      name: String(profile.name || '').slice(0, 100),
      directoryName: String(profile.name || '').slice(0, 100),
      avatar: wecomAvatarUrl(profile),
      position: String(profile.position || '').slice(0, 100),
      departments: Array.isArray(profile.department)
        ? profile.department.slice(0, 100)
        : []
    }
  } catch (err) {
    console.warn(
      `[auth] ${providerName} username could not be mapped to WeCom userid`
    )
    return null
  }
}

async function exchangeOneIdCode(code) {
  if (!config.oneIdEnabled || !config.oneId) {
    throw new AuthError('oneid_disabled', 'OneID 单点登录未启用', 404)
  }
  const authCode = String(code || '')
  if (!authCode || authCode.length > 2048) {
    throw new AuthError('oneid_missing_code', 'OneID 未返回有效授权码', 400)
  }

  const form = new URLSearchParams({
    client_id: config.oneId.clientId,
    client_secret: config.oneId.clientSecret,
    grant_type: 'authorization_code',
    code: authCode,
    redirect_uri: config.oneId.redirectUri
  })
  const rawToken = await fetchOneIdJson(config.oneId.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  })
  const token = rawToken && rawToken.data && typeof rawToken.data === 'object'
    ? rawToken.data
    : rawToken
  if (!token || token.error || !token.access_token) {
    throw new AuthError(
      'oneid_token_failed',
      'OneID 授权码交换失败',
      502
    )
  }

  const rawProfile = await fetchOneIdJson(config.oneId.userinfoEndpoint, {
    headers: { Authorization: `Bearer ${token.access_token}` }
  })
  const claims = oneIdClaims(rawProfile)
  const subject = String(
    claims.sub || claims.union_id || claims.unionId || ''
  ).trim()
  if (!subject || subject.length > 512) {
    throw new AuthError(
      'oneid_identity_failed',
      'OneID 未返回稳定的用户身份',
      502
    )
  }

  const mapped = await resolveOAuthWecomIdentity(claims, 'OneID')
  if (config.wecomEnabled && !mapped) {
    throw new AuthError(
      'oneid_account_not_linked',
      'OneID 成员无法匹配到现有企业微信账号，已阻止创建第二套账号',
      403
    )
  }
  const fallbackId = `oneid:${sha256(`${config.oneId.issuer}:${subject}`).slice(
    0,
    48
  )}`
  const fallbackCorpId = `oneid:${sha256(config.oneId.issuer).slice(0, 32)}`
  return {
    id: mapped ? mapped.id : fallbackId,
    corpId: mapped ? config.corpId : fallbackCorpId,
    // 通讯录真实名 / 已存储名优先，OneID 昵称次之，最后才是账号名
    name: resolveDisplayName({
      id: mapped ? mapped.wecomUserId || mapped.id : fallbackId,
      username: claims.preferred_username,
      name: mapped && mapped.name,
      directoryName: mapped && mapped.directoryName,
      nickname: claims.name
    }, 'OneID 用户'),
    directoryName: String((mapped && mapped.directoryName) || ''),
    nickname: String(claims.name || '').slice(0, 100),
    avatar:
      safeProfileImage(claims.picture || claims.avatar) ||
      (mapped && mapped.avatar) ||
      '',
    position: String((mapped && mapped.position) || '').slice(0, 100),
    departments: mapped && Array.isArray(mapped.departments)
      ? mapped.departments
      : []
  }
}

async function fetchWorkBuddyJson(url, options = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.headers || {})
      },
      body: options.body,
      signal: controller.signal
    })
    const text = await response.text()
    let data = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch (err) {
      throw new AuthError(
        'workbuddy_invalid_response',
        'WorkBuddy 返回了无效响应',
        502
      )
    }
    if (!response.ok) {
      throw new AuthError(
        'workbuddy_http_error',
        `WorkBuddy 接口返回 HTTP ${response.status}`,
        502
      )
    }
    return data
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new AuthError(
        'workbuddy_timeout',
        'WorkBuddy 接口请求超时',
        504
      )
    }
    if (err instanceof AuthError) throw err
    throw new AuthError(
      'workbuddy_unavailable',
      'WorkBuddy 服务暂不可用',
      502
    )
  } finally {
    clearTimeout(timer)
  }
}

function workBuddyClaims(data) {
  if (!data || typeof data !== 'object') return {}
  if (data.data && data.data.userInfo && typeof data.data.userInfo === 'object') {
    return data.data.userInfo
  }
  if (data.data && data.data.user && typeof data.data.user === 'object') {
    return data.data.user
  }
  if (data.userInfo && typeof data.userInfo === 'object') return data.userInfo
  if (data.user && typeof data.user === 'object') return data.user
  if (data.data && typeof data.data === 'object') return data.data
  return data
}

function workBuddySubject(claims) {
  return String(
    claims.sub ||
      claims.openid ||
      claims.open_id ||
      claims.openId ||
      claims.uid ||
      claims.userId ||
      ''
  ).trim()
}

async function fetchWorkBuddyIdentity(code, client = null) {
  const oauth = client || config.workbuddy
  if (!oauth) {
    throw new AuthError(
      'workbuddy_disabled',
      'WorkBuddy 单点登录未启用',
      404
    )
  }
  const authCode = String(code || '')
  if (!authCode || authCode.length > 2048) {
    throw new AuthError(
      'workbuddy_missing_code',
      'WorkBuddy 未返回有效授权码',
      400
    )
  }

  const form = new URLSearchParams({
    client_id: oauth.clientId,
    client_secret: oauth.clientSecret,
    grant_type: 'authorization_code',
    code: authCode,
    redirect_uri: oauth.redirectUri
  })
  const rawToken = await fetchWorkBuddyJson(oauth.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  })
  const token = rawToken && rawToken.data && typeof rawToken.data === 'object'
    ? rawToken.data
    : rawToken
  if (!token || token.error || !token.access_token) {
    throw new AuthError(
      'workbuddy_token_failed',
      'WorkBuddy 授权码交换失败',
      502
    )
  }

  const rawProfile = await fetchWorkBuddyJson(
    oauth.userinfoEndpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        'Content-Type': 'application/json'
      },
      body: '{}'
    }
  )
  const claims = workBuddyClaims(rawProfile)
  const subject = workBuddySubject(claims)
  if (!subject || subject.length > 512) {
    throw new AuthError(
      'workbuddy_identity_failed',
      'WorkBuddy 未返回稳定的用户身份',
      502
    )
  }

  return { subject, claims }
}

async function exchangeWorkBuddyCode(code) {
  const { subject, claims } = await fetchWorkBuddyIdentity(code)

  const linked = await findExternalIdentity(
    OAUTH_PROVIDER_WORKBUDDY,
    subject
  )
  const mapped = linked ||
    (await resolveOAuthWecomIdentity(claims, 'WorkBuddy'))
  if (config.wecomEnabled && !mapped) {
    throw new AuthError(
      'workbuddy_account_not_linked',
      'WorkBuddy 账号无法匹配到现有企业微信账号，已阻止创建第二套账号',
      403
    )
  }

  const fallbackId = `workbuddy:${sha256(subject).slice(0, 48)}`
  const fallbackCorpId = `workbuddy:${sha256(config.workbuddy.clientId).slice(
    0,
    32
  )}`
  return {
    id: mapped ? mapped.id : fallbackId,
    corpId: mapped ? mapped.corpId || config.corpId : fallbackCorpId,
    // 通讯录真实名 / 已存储名优先，WorkBuddy 昵称次之，最后才是账号名
    name: resolveDisplayName({
      id: mapped ? mapped.wecomUserId || mapped.id : fallbackId,
      username: claims.preferred_username || claims.username,
      name: mapped && mapped.name,
      directoryName: mapped && mapped.directoryName,
      nickname: claims.name || claims.display_name || claims.displayName
    }, 'WorkBuddy 用户'),
    directoryName: String((mapped && mapped.directoryName) || ''),
    nickname: String(
      claims.name || claims.display_name || claims.displayName || ''
    ).slice(0, 100),
    avatar:
      safeProfileImage(
        claims.picture || claims.avatar || claims.avatar_url || claims.avatarUrl
      ) ||
      (mapped && mapped.avatar) ||
      '',
    position: String((mapped && mapped.position) || '').slice(0, 100),
    departments: mapped && Array.isArray(mapped.departments)
      ? mapped.departments
      : [],
    externalProvider: OAUTH_PROVIDER_WORKBUDDY,
    externalSubject: subject
  }
}

async function linkWorkBuddyToWecom(code, currentUser) {
  if (
    !config.wecomEnabled ||
    !currentUser ||
    currentUser.corpId !== config.corpId ||
    !currentUser.wecomUserId
  ) {
    throw new AuthError(
      'workbuddy_link_session_expired',
      '请先使用企业微信登录，再绑定 WorkBuddy',
      401
    )
  }
  const { subject, claims } = await fetchWorkBuddyIdentity(code)
  const linked = await findExternalIdentity(OAUTH_PROVIDER_WORKBUDDY, subject)
  if (linked && linked.internalUserId !== currentUser.id) {
    throw new AuthError(
      'workbuddy_identity_conflict',
      '该 WorkBuddy 账号已绑定其他成员，已拒绝变更绑定',
      409
    )
  }
  const claimMatch = await resolveOAuthWecomIdentity(claims, 'WorkBuddy')
  if (claimMatch && claimMatch.id !== currentUser.wecomUserId) {
    throw new AuthError(
      'workbuddy_identity_conflict',
      'WorkBuddy 成员信息与当前企业微信账号不一致',
      409
    )
  }
  await linkExternalIdentity(
    OAUTH_PROVIDER_WORKBUDDY,
    subject,
    currentUser.id
  )
}

async function listWecomContacts(options = {}) {
  if (!config.wecomEnabled) {
    throw new AuthError('wecom_contacts_unavailable', '企业微信登录未启用', 503)
  }
  const departmentId = Number(options.departmentId || 1)
  const token = await getAccessToken()
  const data = await fetchJson(
    wecomUrl('/cgi-bin/user/list', {
      access_token: token,
      department_id:
        Number.isFinite(departmentId) && departmentId > 0 ? departmentId : 1,
      fetch_child: 1
    }),
    { retries: 1 }
  )
  if (!successfulWecomResponse(data)) {
    const code = Number(data && data.errcode)
    throw new AuthError(
      code === 60011 || code === 60012 || code === 40001
        ? 'wecom_contacts_forbidden'
        : 'wecom_contacts_failed',
      `企业微信通讯录读取失败（${Number.isFinite(code) ? code : 'unknown'}）`,
      502
    )
  }
  return (Array.isArray(data.userlist) ? data.userlist : [])
    .map(item => ({
      userId: String(item.userid || '').trim(),
      name: String(item.name || item.userid || '').slice(0, 100),
      avatar: String(item.avatar || '').slice(0, 1000),
      position: String(item.position || '').slice(0, 100),
      departments: Array.isArray(item.department)
        ? item.department.slice(0, 100)
        : []
    }))
    .filter(item => item.userId)
}

async function listWecomDepartments() {
  if (!config.wecomEnabled) throw new AuthError('wecom_contacts_unavailable', '企业微信登录未启用', 503)
  const token = await getAccessToken()
  const data = await fetchJson(wecomUrl('/cgi-bin/department/list', { access_token: token }), { retries: 1 })
  if (!successfulWecomResponse(data)) throw new AuthError('wecom_contacts_failed', '企业微信部门读取失败', 502)
  return (Array.isArray(data.department) ? data.department : []).map(item => ({ id: Number(item.id), name: String(item.name || ''), parentId: Number(item.parentid || 0), order: Number(item.order || 0) })).filter(item => item.id && item.name)
}

function wecomAvatarUrl(profile) {
  if (!profile || typeof profile !== 'object') return ''
  const candidates = [profile.avatar, profile.thumb_avatar, profile.thumbAvatar]
  for (const value of candidates) {
    const url = String(value || '').trim()
    if (/^https?:\/\//i.test(url)) return url.slice(0, 1000)
  }
  return ''
}

async function storeOAuthState(nonce, browserId, returnTo, provider) {
  await initAuth()
  await authPool.query(
    'delete from auth_oauth_states where expires_at <= now()'
  )
  await authPool.query(
    `delete from auth_sessions
     where expires_at <= now() or absolute_expires_at <= now()`
  )
  await authPool.query(
    `insert into auth_oauth_states
       (nonce_hash, browser_hash, provider, return_to, expires_at)
     values ($1, $2, $3, $4, now() + ($5::double precision * interval '1 second'))`,
    [
      sha256(nonce),
      sha256(browserId),
      provider,
      safeReturnTo(returnTo),
      OAUTH_STATE_TTL_SECONDS
    ]
  )
}

async function createOAuthChallenge(
  req,
  res,
  returnTo,
  provider = OAUTH_PROVIDER_WECOM
) {
  const cookies = parseCookies(req)
  let browserId = verifySignedValue(
    'oauth-browser',
    cookies[OAUTH_BROWSER_COOKIE]
  )
  if (!browserId) browserId = randomToken()
  setCookie(
    res,
    req,
    OAUTH_BROWSER_COOKIE,
    signValue('oauth-browser', browserId),
    OAUTH_STATE_TTL_SECONDS
  )

  const nonce = randomToken()
  await storeOAuthState(nonce, browserId, returnTo, provider)
  return signValue(`oauth-state:${provider}`, nonce)
}

async function consumeOAuthState(nonce, browserId, provider) {
  await initAuth()
  const result = await authPool.query(
    `delete from auth_oauth_states
     where nonce_hash = $1
       and browser_hash = $2
       and provider = $3
       and expires_at > now()
     returning return_to`,
    [sha256(nonce), sha256(browserId), provider]
  )
  return result.rows[0] ? safeReturnTo(result.rows[0].return_to) : null
}

async function findExternalIdentity(provider, subject) {
  await initAuth()
  const result = await authPool.query(
    `select member.user_id, member.corp_id, member.wecom_userid,
            member.name, member.avatar, member.position, member.departments
     from auth_external_identities identity
     join wecom_users member on member.user_id = identity.user_id
     where identity.provider = $1 and identity.subject_hash = $2
     limit 1`,
    [provider, sha256(subject)]
  )
  const row = result.rows[0]
  if (!row) return null
  return {
    internalUserId: row.user_id,
    id: row.wecom_userid || row.user_id,
    corpId: row.corp_id,
    wecomUserId: row.wecom_userid || row.user_id,
    name: row.name,
    avatar: row.avatar,
    position: row.position,
    departments: Array.isArray(row.departments) ? row.departments : []
  }
}

async function linkExternalIdentity(provider, subject, userId) {
  await initAuth()
  await authPool.query(
    `insert into auth_external_identities
       (provider, subject_hash, user_id, last_login_at)
     values ($1, $2, $3, now())
     on conflict (provider, subject_hash) do update set
       last_login_at = now()
     where auth_external_identities.user_id = excluded.user_id`,
    [provider, sha256(subject), userId]
  )
  const result = await authPool.query(
    `select user_id from auth_external_identities
     where provider = $1 and subject_hash = $2`,
    [provider, sha256(subject)]
  )
  if (!result.rows[0] || result.rows[0].user_id !== userId) {
    throw new AuthError(
      'workbuddy_identity_conflict',
      'WorkBuddy 账号已绑定到其他成员，已拒绝变更绑定',
      409
    )
  }
}

async function upsertUser(user) {
  const corpId = user.corpId || config.corpId
  const wecomUserId = String(user.wecomUserId || user.id || '').trim()
  if (!wecomUserId)
    throw new AuthError('invalid_user', '企业微信成员身份为空', 400)
  const internalUserId = await resolveInternalUserId(corpId, wecomUserId)
  // 只有通讯录真实名（或显式指定名字的开发/测试登录）才能覆盖已存储的名字；
  // 昵称、userid 只在库里还没有像样名字时补位。
  const directoryName = resolveDisplayName(
    { id: wecomUserId, name: user.directoryName },
    ''
  )
  const authoritativeName =
    !!directoryName && directoryName !== wecomUserId
      ? directoryName
      : user.nameAuthoritative
        ? String(user.name || '')
        : ''
  const candidateName =
    authoritativeName ||
    resolveDisplayName({ id: wecomUserId, nickname: user.nickname, name: user.name }, '')
  const result = await authPool.query(
    `insert into wecom_users
       (user_id, corp_id, wecom_userid, name, avatar, position, departments, last_login_at)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, now())
     on conflict (corp_id, wecom_userid) do update set
       name = case
         when $9::boolean and excluded.name <> ''
              and excluded.name is distinct from excluded.wecom_userid
           then excluded.name
         when wecom_users.name <> ''
              and wecom_users.name is distinct from wecom_users.wecom_userid
              and wecom_users.name is distinct from wecom_users.user_id
           then wecom_users.name
         when excluded.name <> '' then excluded.name
         else wecom_users.name
       end,
       avatar = case
         when excluded.avatar <> '' then excluded.avatar
         else wecom_users.avatar
       end,
       position = case
         when excluded.position <> '' then excluded.position
         else wecom_users.position
       end,
       departments = case
         when $8::boolean then wecom_users.departments
         else excluded.departments
       end,
       updated_at = now(),
       last_login_at = now()
     returning user_id, corp_id, wecom_userid, name`,
    [
      internalUserId,
      corpId,
      wecomUserId,
      String(candidateName || wecomUserId).slice(0, 100),
      user.avatar,
      user.position || '',
      JSON.stringify(user.departments),
      user.externalProvider === OAUTH_PROVIDER_WORKBUDDY,
      !!authoritativeName
    ]
  )
  const row = result.rows[0]
  return {
    ...user,
    id: row.user_id,
    corpId: row.corp_id,
    wecomUserId: row.wecom_userid,
    // 会话名字统一从数据库行解析，各登录方式结果一致
    name: resolveDisplayName({
      id: row.user_id,
      wecomUserId: row.wecom_userid,
      name: row.name,
      directoryName: user.directoryName,
      nickname: user.nickname
    })
  }
}

async function resolveInternalUserId(corpId, wecomUserId) {
  const existing = await authPool.query(
    `select user_id from wecom_users where corp_id = $1 and wecom_userid = $2`,
    [corpId, wecomUserId]
  )
  if (existing.rows[0]) return existing.rows[0].user_id
  const collision = await authPool.query(
    `select 1 from wecom_users where user_id = $1 and corp_id <> $2 limit 1`,
    [wecomUserId, corpId]
  )
  if (!collision.rows.length) return wecomUserId
  return collisionInternalUserId(corpId, wecomUserId)
}

function collisionInternalUserId(corpId, wecomUserId) {
  return `wecom:${sha256(`${corpId}:${wecomUserId}`).slice(0, 48)}`
}

async function upsertWecomUser(user) {
  await initAuth()
  return upsertUser(user)
}

async function createSession(userId) {
  const token = randomToken()
  await authPool.query(
    `insert into auth_sessions
       (token_hash, user_id, expires_at, absolute_expires_at)
     values (
       $1,
       $2,
       now() + ($3::double precision * interval '1 second'),
       now() + ($4::double precision * interval '1 second')
     )`,
    [sha256(token), userId, config.sessionTtlSeconds, config.sessionMaxSeconds]
  )
  return token
}

async function authenticateRequest(req) {
  if (!config.enabled) return null
  await initAuth()
  const token = parseCookies(req)[SESSION_COOKIE]
  if (!token || token.length > 256) return null

  const result = await authPool.query(
    `update auth_sessions session set
       last_seen_at = now(),
       expires_at = least(
         session.absolute_expires_at,
         now() + ($2::double precision * interval '1 second')
       )
     from wecom_users member
     where session.token_hash = $1
       and session.user_id = member.user_id
       and session.expires_at > now()
       and session.absolute_expires_at > now()
     returning
       member.user_id,
       member.corp_id,
       member.wecom_userid,
       member.name,
       member.avatar,
       member.position,
       member.departments,
       session.expires_at,
       session.admin_view_mode`,
    [sha256(token), config.sessionTtlSeconds]
  )
  const row = result.rows[0]
  if (!row) return null
  req.logAuthenticatedUserId = row.user_id
  return {
    id: row.user_id,
    corpId: row.corp_id,
    wecomUserId: row.wecom_userid,
    name: resolveDisplayName({
      id: row.user_id,
      wecomUserId: row.wecom_userid,
      name: row.name
    }),
    avatar: row.avatar,
    position: row.position || '',
    departments: Array.isArray(row.departments) ? row.departments : [],
    expiresAt: row.expires_at,
    adminViewMode: row.admin_view_mode === true && require('./roomAcl').isSuperAdminUser({ id: row.user_id, wecomUserId: row.wecom_userid })
  }
}

async function deleteRequestSession(req) {
  if (!config.enabled) return
  const token = parseCookies(req)[SESSION_COOKIE]
  if (!token || token.length > 256) return
  try {
    await initAuth()
    if (!authPool) return
    await authPool.query('delete from auth_sessions where token_hash = $1', [
      sha256(token)
    ])
  } catch (err) {
    // 退出登录必须成功：数据库不可用时仍然继续清除浏览器 Cookie。
    console.error('[auth] 撤销会话失败:', (err && err.message) || err)
  }
}

// Elevated sockets must not keep a stale copy of the session after a switch,
// logout, expiry or a change handled by another application instance.
function watchAdminMode(req, user, disconnect) {
  if (!user || !require('./roomAcl').isSuperAdminUser(user)) return () => {}
  const onChange = userId => { if (userId === user.id) disconnect() }
  adminModeEvents.on('changed', onChange)
  let pending = false
  const timer = user.adminViewMode === true ? setInterval(async () => {
    if (pending) return
    pending = true
    try {
      const fresh = await authenticateRequest(req)
      if (!fresh || fresh.adminViewMode !== true) disconnect()
    } catch (err) { disconnect() } finally { pending = false }
  }, 2000) : null
  if (timer) timer.unref()
  return () => { clearInterval(timer); adminModeEvents.off('changed', onChange) }
}

async function findActiveUser(userId) {
  const id = String(userId || '').trim()
  if (!id || id.length > 160) return null
  if (!config.enabled) return null
  await initAuth()
  if (!authPool) return null
  const result = await authPool.query(
    'select user_id, corp_id, name from wecom_users where user_id = $1',
    [id]
  )
  const row = result.rows[0]
  if (!row) return null
  return {
    id: row.user_id,
    corpId: row.corp_id || '',
    name: row.name || row.user_id
  }
}

async function authenticateWebsocketRequest(req) {
  if (!config.enabled) return { id: 'anonymous', name: 'anonymous' }
  await initAuth()
  const authorization = String(req.headers.authorization || '')
  if (safeEqualString(authorization, `Bearer ${config.mcpToken}`)) {
    return { id: 'mcp-service', name: 'MCP Service', service: true }
  }
  const mcpUser = verifyMcpUserToken(
    bearerToken(authorization),
    config.mcpToken
  )
  if (mcpUser) {
    return { id: mcpUser.userId, name: mcpUser.userId, mcp: true }
  }
  if (!isAllowedOrigin(req)) {
    const err = new Error('Forbidden')
    err.statusCode = 403
    throw err
  }
  const user = await authenticateRequest(req)
  if (!user) {
    const err = new Error('Unauthorized')
    err.statusCode = 401
    throw err
  }
  return user
}

async function requireAuthenticatedRequest(req, res) {
  const authorization = String(req.headers.authorization || '')
  const verifiedMcpSource = verifyMcpAuthorization(
    authorization,
    config.mcpToken || process.env.MCP_TOKEN || ''
  )
  if (verifiedMcpSource) {
    req.verifiedMcpSource = verifiedMcpSource
    if (config.enabled && verifiedMcpSource.kind === 'service') {
      req.authUser = { id: 'mcp-service', name: 'MCP Service', service: true }
    } else if (config.enabled && verifiedMcpSource.kind === 'user') {
      req.authUser = {
        id: verifiedMcpSource.principalId,
        name: verifiedMcpSource.principalId,
        mcp: true
      }
    }
    return true
  }
  if (!config.enabled) return true
  const method = String(req.method || 'GET').toUpperCase()
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !isAllowedOrigin(req)) {
    sendJson(req, res, 403, {
      error: '请求来源未获授权',
      code: 'origin_denied'
    })
    return false
  }
  const user = await authenticateRequest(req)
  if (!user) {
    sendJson(req, res, 401, {
      error: '请先使用企业微信扫码登录',
      code: 'unauthorized'
    })
    return false
  }
  req.authUser = user
  return true
}

function redirect(res, location) {
  res.writeHead(302, {
    Location: location,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer'
  })
  res.end()
}

function publicUser(user) {
  const roomAcl = require('./roomAcl')
  return {
    id: user.id,
    corpId: user.corpId,
    wecomUserId: user.wecomUserId || user.id,
    name: resolveDisplayName(user),
    avatar: user.avatar,
    departments: user.departments,
    expiresAt: user.expiresAt,
    superAdmin: roomAcl.isSuperAdminUser(user),
    adminViewMode: roomAcl.isSuperAdminUser(user) && user.adminViewMode === true
  }
}

// 读取该用户的菜单覆盖项；任何异常都退化为「没有覆盖」，不能影响登录。
async function loadMenuOverrides(userId) {
  if (!authPool || !userId) return null
  try {
    const result = await authPool.query(
      'select menu_key, visible from user_menu_overrides where user_id = $1',
      [userId]
    )
    const overrides = {}
    for (const row of result.rows) overrides[row.menu_key] = row.visible === true
    return overrides
  } catch (err) {
    return null
  }
}

async function publicUserWithMenus(user) {
  const base = publicUser(user)
  const { computeMenus } = require('./menuKeys')
  const overrides = base.superAdmin ? null : await loadMenuOverrides(base.id)
  return {
    ...base,
    menus: computeMenus({ superAdmin: base.superAdmin, overrides }),
    canAdminMenus: base.superAdmin === true
  }
}

function maskMobileHint(mobile) {
  const normalized = normalizeMobileForWecom(mobile)
  if (!normalized) return ''
  return `${normalized.slice(0, 3)}****${normalized.slice(-4)}`
}

function readJsonBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', chunk => {
      raw += chunk
      if (raw.length > limit) {
        reject(new Error('payload too large'))
        req.destroy()
      }
    })
    req.on('end', () => {
      if (!raw) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch (err) {
        reject(new Error('invalid json'))
      }
    })
    req.on('error', reject)
  })
}

async function createDevBypassSession(req, res, options = {}) {
  const rawOverride = String(options.mobile || '').trim()
  const overrideMobile = normalizeMobileForWecom(rawOverride)
  if (rawOverride && !overrideMobile) {
    throw new AuthError(
      'invalid_dev_mobile',
      '手机号须为 11 位国内号码，可带 +86 / 86 前缀',
      400
    )
  }
  const mobile = overrideMobile || config.devBypassMobile
  let wecomUserId = config.devBypassUserId
  let name = config.devBypassUserName
  let avatar = ''
  let resolvedMobile = ''
  if (mobile) {
    const resolved = await resolveDevBypassIdentityByMobile(mobile)
    wecomUserId = resolved.id
    if (resolved.name) name = resolved.name
    avatar = resolved.avatar || ''
    resolvedMobile = mobile
  }
  const user = {
    id: wecomUserId,
    corpId: config.corpId,
    name,
    nameAuthoritative: !!name && name !== wecomUserId,
    avatar,
    departments: []
  }
  const stored = await upsertUser(user)
  user.name = stored.name
  const session = await createSession(stored.id)
  user.id = stored.id
  user.wecomUserId = stored.wecomUserId
  user.corpId = stored.corpId || config.corpId
  setCookie(res, req, SESSION_COOKIE, session, config.sessionMaxSeconds)
  return {
    id: user.id,
    corpId: user.corpId,
    wecomUserId: user.wecomUserId,
    name: user.name,
    avatar: user.avatar,
    departments: user.departments,
    resolvedMobile: maskMobileHint(resolvedMobile)
  }
}

function hostnamesEquivalent(a, b) {
  const left = String(a || '').toLowerCase()
  const right = String(b || '').toLowerCase()
  if (!left || !right) return false
  if (left === right) return true
  const loopbacks = new Set(['localhost', '127.0.0.1', '::1'])
  return loopbacks.has(left) && loopbacks.has(right)
}

// 退出后回到用户实际打开的前端地址。开发态页面在 :8081、接口在 :1234 时，
// 不能用接口自己的 Host，否则顶层跳转兜底会落到协作服务空白页。
function requestAppOrigin(req) {
  const refererOrigin = normalizeOrigin(
    req.headers.referer || req.headers.referrer || ''
  )
  const headerOrigin = normalizeOrigin(req.headers.origin || '')
  const app = normalizeOrigin(config.appOrigin)
  const forwarded = normalizeOrigin(forwardedOrigin(req))
  const looksLikeApp = origin => {
    if (!origin) return false
    if (app && originsEquivalent(origin, app)) return true
    if (isAllowedOrigin(req, origin)) return true
    const known = [app, forwarded].filter(Boolean)
    try {
      const host = new URL(origin).hostname
      return known.some(value =>
        hostnamesEquivalent(host, new URL(value).hostname)
      )
    } catch (err) {
      return false
    }
  }
  if (looksLikeApp(refererOrigin)) return refererOrigin
  if (looksLikeApp(headerOrigin)) return headerOrigin
  return app || forwarded || headerOrigin || refererOrigin
}

function logoutRedirectUrl(req, returnTo) {
  const base = requestAppOrigin(req) || config.appOrigin
  const path = safeReturnTo(returnTo || '/')
  try {
    return new URL(path, base).toString()
  } catch (err) {
    return path
  }
}

async function performLogout(req, res) {
  require('./browserGateway').revoke(req)
  await deleteRequestSession(req)
  clearCookie(res, req, SESSION_COOKIE)
  clearCookie(res, req, OAUTH_BROWSER_COOKIE)
}

async function handleAuthApi(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1')
  const pathname = url.pathname
  if (!pathname.startsWith('/api/auth/') && pathname !== '/oauth/callback') {
    return false
  }

  applyCorsHeaders(req, res)
  if (req.method === 'OPTIONS') {
    if (!isAllowedOrigin(req)) {
      res.writeHead(403)
    } else {
      res.writeHead(204)
    }
    res.end()
    return true
  }

  if (pathname === '/api/auth/config' && req.method === 'GET') {
    sendJson(req, res, 200, {
      enabled: config.enabled,
      wecomEnabled: Boolean(config.wecomEnabled),
      oneIdEnabled: Boolean(config.oneIdEnabled),
      oneIdLoginReady: Boolean(config.oneId && config.oneId.loginReady),
      oneIdAutoLogin: shouldAutoLoginOneId(),
      workbuddyEnabled: Boolean(config.workbuddyEnabled),
      workbuddyLoginReady: Boolean(
        config.workbuddyEnabled && config.workbuddy
      ),
      workbuddyAutoLogin: shouldAutoLoginWorkBuddy(),
      loginPath: config.wecomEnabled ? '/api/auth/login' : null,
      wecomClientLoginPath: config.wecomEnabled
        ? '/api/auth/wecom/client-login'
        : null,
      oneIdLoginPath: config.oneIdEnabled ? '/api/auth/oneid/login' : null,
      workbuddyLoginPath: config.workbuddyEnabled
        ? '/api/auth/workbuddy/login'
        : null,
      devBypassAvailable: isDevBypassAllowed(req),
      devBypassMobileHint: isDevBypassAllowed(req)
        ? maskMobileHint(config.devBypassMobile)
        : ''
    })
    return true
  }

  if (await require('./wbUsageReport').handle(req, res, {
    db: require('./storage').getPool(), sendJson, authenticateRequest, isAllowedOrigin,
    readJsonBody, appOrigin: requestAppOrigin
  })) return true

  if (pathname === '/api/auth/workbuddy/admin' && req.method === 'GET') {
    if (!isAllowedOrigin(req)) {
      sendJson(req, res, 403, { error: '请求来源未获授权', code: 'origin_denied' })
      return true
    }
    const user = await authenticateRequest(req)
    if (!user) {
      sendJson(req, res, 401, { error: '请先登录', code: 'unauthorized' })
      return true
    }
    const roomAcl = require('./roomAcl')
    if (!roomAcl.isSuperAdminUser(user)) {
      sendJson(req, res, 403, { error: '仅管理员可以查看 WorkBuddy 配置', code: 'FORBIDDEN' })
      return true
    }
    const apiKey = String(process.env.WORKBUDDY_API_KEY || '').trim()
    const client = readWorkBuddyOAuthClient()
    const grant = codeBuddyGrants.get(user.id) || null
    sendJson(req, res, 200, {
      clientReady: Boolean(client),
      clientId: client ? client.clientId : '',
      redirectUri: client ? client.redirectUri : '',
      scopes: client ? client.scopes : [],
      toolLoginPath: client ? '/api/auth/workbuddy/tool/login' : '',
      apiKeyConfigured: apiKey.length > 0,
      apiKeyHint: apiKey.length > 8 ? `${apiKey.slice(0, 3)}…${apiKey.slice(-4)}` : '',
      enterpriseId: String(process.env.WORKBUDDY_ENTERPRISE_ID || '').trim(),
      apiBase: require('./workbuddyOpenApi').apiBase(),
      credential: grant
    })
    return true
  }

  if (pathname === '/api/auth/workbuddy/openapi' && req.method === 'POST') {
    await require('./workbuddyOpenApi').handleWorkbuddyOpenApiCall(req, res, {
      sendJson,
      authenticateRequest,
      isAllowedOrigin
    })
    return true
  }

  if (await require('./cogneeSso').handleCogneeSsoApi(req, res, {
    authenticateRequest,
    sendJson,
    readJsonBody,
    authEnabled: config.enabled && config.wecomEnabled,
    getPool: async () => { await initAuth(); return authPool }
  })) return true

  if (pathname === '/api/auth/yiran-token' && req.method === 'POST') {
    if (!isAllowedOrigin(req)) {
      sendJson(req, res, 403, { error: '请求来源未获授权', code: 'origin_denied' })
      return true
    }
    const user = await authenticateRequest(req)
    if (!user) {
      sendJson(req, res, 401, { error: '请先登录', code: 'unauthorized' })
      return true
    }
    try {
      sendJson(req, res, 200, {
        assertion: issueYiranIdentityAssertion(user),
        expiresIn: 90,
        wecomUserId: user.wecomUserId || user.id,
        corpId: user.corpId || config.corpId
      })
    } catch (err) {
      sendJson(req, res, err.status || 500, {
        error: err.message || '无法签发小策登录票据',
        code: err.code || 'yiran_sso_failed'
      })
    }
    return true
  }

  if (
    await require('./wikiSso').handleWikiSsoApi(req, res, {
      authenticateRequest,
      sendJson,
      isAllowedOrigin,
      applyCorsHeaders
    })
  ) {
    return true
  }

  if (pathname === '/api/auth/me' && req.method === 'GET') {
    if (!config.enabled) {
      sendJson(req, res, 200, { enabled: false, authenticated: false })
      return true
    }
    const user = await authenticateRequest(req)
    sendJson(req, res, 200, {
      enabled: true,
      wecomEnabled: Boolean(config.wecomEnabled),
      oneIdEnabled: Boolean(config.oneIdEnabled),
      oneIdLoginReady: Boolean(config.oneId && config.oneId.loginReady),
      oneIdAutoLogin: shouldAutoLoginOneId(),
      workbuddyEnabled: Boolean(config.workbuddyEnabled),
      workbuddyLoginReady: Boolean(
        config.workbuddyEnabled && config.workbuddy
      ),
      workbuddyAutoLogin: shouldAutoLoginWorkBuddy(),
      authenticated: !!user,
      user: user ? await publicUserWithMenus(user) : null,
      devBypassAvailable: isDevBypassAllowed(req),
      devBypassMobileHint: isDevBypassAllowed(req)
        ? maskMobileHint(config.devBypassMobile)
        : ''
    })
    return true
  }

  if (pathname === '/api/auth/admin-view-mode' && req.method === 'POST') {
    if (!isAllowedOrigin(req)) {
      sendJson(req, res, 403, { error: '请求来源未获授权', code: 'origin_denied' })
      return true
    }
    const user = await authenticateRequest(req)
    if (!user || !require('./roomAcl').isSuperAdminUser(user)) {
      sendJson(req, res, user ? 403 : 401, { error: '仅配置的超级管理员可切换此模式', code: 'FORBIDDEN' })
      return true
    }
    const body = await readJsonBody(req)
    if (!body || typeof body.enabled !== 'boolean') {
      sendJson(req, res, 400, { error: '请选择开启或关闭', code: 'BAD_REQUEST' })
      return true
    }
    const tokenHash = sha256(parseCookies(req)[SESSION_COOKIE])
    const changed = await authPool.query(`update auth_sessions set admin_view_mode = $2
      where token_hash = $1 and expires_at > now() and absolute_expires_at > now() returning user_id`, [tokenHash, body.enabled])
    if (!changed.rowCount) {
      sendJson(req, res, 401, { error: '登录已过期，请重新登录', code: 'unauthorized' })
      return true
    }
    user.adminViewMode = body.enabled
    adminModeEvents.emit('changed', user.id)
    console.info('[auth] super-admin mode changed', user.id, body.enabled)
    res.setHeader('Cache-Control', 'no-store')
    sendJson(req, res, 200, { ok: true, user: await publicUserWithMenus(user) })
    return true
  }

  // 退出登录放在「未启用」分支之前：关闭企业微信登录后遗留的 Cookie 也要能清掉。
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    if (!isLogoutRequestAllowed(req)) {
      sendJson(req, res, 403, {
        error: '请求来源未获授权',
        code: 'origin_denied'
      })
      return true
    }
    await performLogout(req, res)
    applyCorsHeaders(req, res, { allowSameSite: true })
    res.writeHead(204, { 'Cache-Control': 'no-store' })
    res.end()
    return true
  }

  // 顶层跳转退出：不经过 CORS，是前端 POST 失败时的兜底通道。
  if (pathname === '/api/auth/logout' && req.method === 'GET') {
    if (!isTopLevelNavigation(req)) {
      sendJson(req, res, 403, {
        error: '请求来源未获授权',
        code: 'origin_denied'
      })
      return true
    }
    await performLogout(req, res)
    redirect(res, logoutRedirectUrl(req, url.searchParams.get('return_to')))
    return true
  }

  if (!config.enabled) {
    sendJson(req, res, 404, {
      error: '企业微信登录未启用',
      code: 'auth_disabled'
    })
    return true
  }

  if (pathname === '/api/auth/workbuddy/tool/login' && req.method === 'GET') {
    const currentUser = await authenticateRequest(req)
    const roomAcl = require('./roomAcl')
    if (!currentUser || !roomAcl.isSuperAdminUser(currentUser)) {
      sendJson(req, res, 403, {
        error: '仅管理员可以使用 CodeBuddy 凭证工具',
        code: 'FORBIDDEN'
      })
      return true
    }
    const client = readWorkBuddyOAuthClient()
    if (!client) {
      sendJson(req, res, 404, {
        error: 'CodeBuddy 授权尚未配置',
        code: 'workbuddy_disabled'
      })
      return true
    }
    const state = await createOAuthChallenge(
      req,
      res,
      url.searchParams.get('return_to') || '/admin/workbuddy',
      OAUTH_PROVIDER_WORKBUDDY_TOOL
    )
    redirect(res, buildWorkBuddyAuthorizeUrl(client, state))
    return true
  }

  if (pathname === '/api/auth/workbuddy/login' && req.method === 'GET') {
    if (!config.workbuddyEnabled || !config.workbuddy) {
      sendJson(req, res, 404, {
        error: 'WorkBuddy 单点登录未启用',
        code: 'workbuddy_disabled'
      })
      return true
    }
    const state = await createOAuthChallenge(
      req,
      res,
      url.searchParams.get('return_to'),
      OAUTH_PROVIDER_WORKBUDDY
    )
    redirect(res, buildWorkBuddyLoginUrl(state))
    return true
  }

  if (pathname === '/api/auth/workbuddy/link' && req.method === 'POST') {
    if (!req.headers.origin || !isAllowedOrigin(req) || fetchSite(req) === 'cross-site') {
      sendJson(req, res, 403, {
        error: '请求来源未获授权',
        code: 'origin_denied'
      })
      return true
    }
    if (!config.workbuddyEnabled || !config.wecomEnabled) {
      sendJson(req, res, 404, {
        error: 'WorkBuddy 账号绑定未启用',
        code: 'workbuddy_disabled'
      })
      return true
    }
    const currentUser = await authenticateRequest(req)
    if (!currentUser || currentUser.corpId !== config.corpId) {
      sendJson(req, res, 401, {
        error: '请先使用企业微信登录',
        code: 'workbuddy_link_session_expired'
      })
      return true
    }
    const state = await createOAuthChallenge(
      req,
      res,
      url.searchParams.get('return_to'),
      OAUTH_PROVIDER_WORKBUDDY_LINK
    )
    sendJson(req, res, 200, { authorizeUrl: buildWorkBuddyLoginUrl(state) })
    return true
  }

  if (pathname === '/oauth/callback' && req.method === 'GET') {
    let returnTo = '/'
    try {
      const signedState = url.searchParams.get('state')
      const toolNonce = verifySignedValue(
        `oauth-state:${OAUTH_PROVIDER_WORKBUDDY_TOOL}`,
        signedState
      )
      if (toolNonce) {
        const browserId = verifySignedValue(
          'oauth-browser',
          parseCookies(req)[OAUTH_BROWSER_COOKIE]
        )
        const returnTo = browserId
          ? await consumeOAuthState(toolNonce, browserId, OAUTH_PROVIDER_WORKBUDDY_TOOL)
          : null
        const back = returnTo || '/admin/workbuddy'
        const currentUser = await authenticateRequest(req)
        const roomAcl = require('./roomAcl')
        if (!returnTo || !browserId || !currentUser || !roomAcl.isSuperAdminUser(currentUser)) {
          redirect(res, codeBuddyToolReturnUrl(back, 'codebuddy_state'))
          return true
        }
        if (url.searchParams.get('error')) {
          redirect(res, codeBuddyToolReturnUrl(back, 'codebuddy_denied'))
          return true
        }
        try {
          const client = readWorkBuddyOAuthClient()
          const { subject, claims } = await fetchWorkBuddyIdentity(
            url.searchParams.get('code'),
            client
          )
          codeBuddyGrants.set(currentUser.id, {
            name: String(claims.name || claims.display_name || claims.displayName || claims.preferred_username || subject).slice(0, 100),
            subject,
            obtainedAt: new Date().toISOString()
          })
          redirect(res, codeBuddyToolReturnUrl(back, ''))
        } catch (err) {
          const code = err instanceof AuthError ? err.code : 'codebuddy_failed'
          console.error(`[auth] CodeBuddy tool exchange failed: ${code}`)
          redirect(res, codeBuddyToolReturnUrl(back, code))
        }
        return true
      }
      const linkNonce = verifySignedValue(
        `oauth-state:${OAUTH_PROVIDER_WORKBUDDY_LINK}`,
        signedState
      )
      const provider = linkNonce
        ? OAUTH_PROVIDER_WORKBUDDY_LINK
        : OAUTH_PROVIDER_WORKBUDDY
      const nonce = linkNonce || verifySignedValue(
        `oauth-state:${OAUTH_PROVIDER_WORKBUDDY}`,
        signedState
      )
      const browserId = verifySignedValue(
        'oauth-browser',
        parseCookies(req)[OAUTH_BROWSER_COOKIE]
      )
      if (!nonce || !browserId) {
        throw new AuthError(
          'workbuddy_invalid_state',
          'WorkBuddy 登录状态校验失败',
          400
        )
      }
      const consumedReturnTo = await consumeOAuthState(
        nonce,
        browserId,
        provider
      )
      if (!consumedReturnTo) {
        throw new AuthError(
          'workbuddy_expired_state',
          'WorkBuddy 登录状态已过期，请重新登录',
          400
        )
      }
      returnTo = consumedReturnTo
      if (url.searchParams.get('error')) {
        throw new AuthError(
          'workbuddy_access_denied',
          'WorkBuddy 登录未完成',
          401
        )
      }
      if (provider === OAUTH_PROVIDER_WORKBUDDY_LINK) {
        const currentUser = await authenticateRequest(req)
        await linkWorkBuddyToWecom(url.searchParams.get('code'), currentUser)
        const successUrl = new URL(appRedirectUrl(returnTo))
        successUrl.searchParams.set('workbuddy_linked', '1')
        redirect(res, successUrl.toString())
      } else {
        const user = await exchangeWorkBuddyCode(url.searchParams.get('code'))
        const stored = await upsertUser(user)
        await linkExternalIdentity(
          user.externalProvider,
          user.externalSubject,
          stored.id
        )
        const session = await createSession(stored.id)
        setCookie(res, req, SESSION_COOKIE, session, config.sessionMaxSeconds)
        redirect(res, appRedirectUrl(returnTo))
      }
    } catch (err) {
      const code =
        err instanceof AuthError ? err.code : 'workbuddy_unavailable'
      const message = err && err.message ? err.message : 'unknown error'
      console.error(
        `[auth] WorkBuddy callback failed: code=${code}; ${message}`
      )
      redirect(res, appRedirectUrl(returnTo, code))
    }
    return true
  }

  if (pathname === '/api/auth/oneid/login' && req.method === 'GET') {
    if (!config.oneIdEnabled) {
      sendJson(req, res, 404, {
        error: 'OneID 单点登录未启用',
        code: 'oneid_disabled'
      })
      return true
    }
    if (!config.oneId || !config.oneId.loginReady) {
      sendJson(req, res, 503, {
        error: 'WorkBuddy 单点登录认证源尚未上架',
        code: 'oneid_not_ready'
      })
      return true
    }
    const state = await createOAuthChallenge(
      req,
      res,
      url.searchParams.get('return_to'),
      OAUTH_PROVIDER_ONEID
    )
    redirect(res, buildOneIdLoginUrl(state))
    return true
  }

  if (pathname === '/api/auth/oneid/callback' && req.method === 'GET') {
    let returnTo = '/'
    try {
      const nonce = verifySignedValue(
        `oauth-state:${OAUTH_PROVIDER_ONEID}`,
        url.searchParams.get('state')
      )
      const browserId = verifySignedValue(
        'oauth-browser',
        parseCookies(req)[OAUTH_BROWSER_COOKIE]
      )
      if (!nonce || !browserId) {
        throw new AuthError('invalid_state', 'OneID 登录状态校验失败', 400)
      }
      const consumedReturnTo = await consumeOAuthState(
        nonce,
        browserId,
        OAUTH_PROVIDER_ONEID
      )
      if (!consumedReturnTo) {
        throw new AuthError(
          'expired_state',
          'OneID 登录状态已过期，请重新登录',
          400
        )
      }
      returnTo = consumedReturnTo
      if (url.searchParams.get('error')) {
        throw new AuthError(
          'oneid_access_denied',
          'OneID 登录未完成',
          401
        )
      }
      const user = await exchangeOneIdCode(url.searchParams.get('code'))
      const stored = await upsertUser(user)
      const session = await createSession(stored.id)
      setCookie(res, req, SESSION_COOKIE, session, config.sessionMaxSeconds)
      redirect(res, appRedirectUrl(returnTo))
    } catch (err) {
      const code = err instanceof AuthError ? err.code : 'oneid_unavailable'
      const message = err && err.message ? err.message : 'unknown error'
      console.error(`[auth] OneID callback failed: code=${code}; ${message}`)
      redirect(res, appRedirectUrl(returnTo, code))
    }
    return true
  }

  if (pathname === '/api/auth/qr' && req.method === 'GET') {
    if (!config.wecomEnabled) {
      sendJson(req, res, 404, {
        error: '企业微信登录未启用',
        code: 'wecom_disabled'
      })
      return true
    }
    const state = await createOAuthChallenge(
      req,
      res,
      url.searchParams.get('return_to'),
      OAUTH_PROVIDER_WECOM
    )
    sendJson(req, res, 200, {
      loginUrl: buildWecomLoginUrl(state, { embedded: true }),
      expiresIn: OAUTH_STATE_TTL_SECONDS,
      corpId: config.corpId,
      agentId: config.agentId,
      redirectUri: config.redirectUri,
      state
    })
    return true
  }

  if (
    pathname === '/api/auth/wecom/client-login' &&
    req.method === 'GET'
  ) {
    if (!config.wecomEnabled) {
      sendJson(req, res, 404, {
        error: '企业微信登录未启用',
        code: 'wecom_disabled'
      })
      return true
    }
    const state = await createOAuthChallenge(
      req,
      res,
      url.searchParams.get('return_to'),
      OAUTH_PROVIDER_WECOM
    )
    redirect(res, buildWecomClientLoginUrl(state))
    return true
  }

  if (pathname === '/api/auth/login' && req.method === 'GET') {
    if (!config.wecomEnabled) {
      sendJson(req, res, 404, {
        error: '企业微信登录未启用',
        code: 'wecom_disabled'
      })
      return true
    }
    const state = await createOAuthChallenge(
      req,
      res,
      url.searchParams.get('return_to'),
      OAUTH_PROVIDER_WECOM
    )
    redirect(res, buildWecomLoginUrl(state))
    return true
  }

  if (pathname === '/api/auth/wecom/callback' && req.method === 'GET') {
    if (!config.wecomEnabled) {
      sendJson(req, res, 404, {
        error: '企业微信登录未启用',
        code: 'wecom_disabled'
      })
      return true
    }
    let returnTo = '/'
    try {
      const nonce = verifySignedValue(
        `oauth-state:${OAUTH_PROVIDER_WECOM}`,
        url.searchParams.get('state')
      )
      const browserId = verifySignedValue(
        'oauth-browser',
        parseCookies(req)[OAUTH_BROWSER_COOKIE]
      )
      if (!nonce || !browserId) {
        throw new AuthError('invalid_state', '登录状态校验失败', 400)
      }
      const consumedReturnTo = await consumeOAuthState(
        nonce,
        browserId,
        OAUTH_PROVIDER_WECOM
      )
      if (!consumedReturnTo) {
        throw new AuthError(
          'expired_state',
          '登录二维码已过期，请重新扫码',
          400
        )
      }
      returnTo = consumedReturnTo
      const user = await exchangeWecomCode(url.searchParams.get('code'))
      const stored = await upsertUser(user)
      const session = await createSession(stored.id)
      user.id = stored.id
      user.wecomUserId = stored.wecomUserId
      user.name = stored.name
      setCookie(res, req, SESSION_COOKIE, session, config.sessionMaxSeconds)
      redirect(res, appRedirectUrl(returnTo))
    } catch (err) {
      const code = err instanceof AuthError ? err.code : 'auth_unavailable'
      const message = err && err.message ? err.message : 'unknown error'
      console.error(`[auth] WeCom callback failed: code=${code}; ${message}`)
      redirect(res, appRedirectUrl(returnTo, code))
    }
    return true
  }

  if (
    pathname === '/api/auth/e2e-identity' &&
    req.method === 'POST' &&
    /^(1|true|yes)$/i.test(String(process.env.COLLAB_E2E || ''))
  ) {
    let body = {}
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(req, res, 400, { error: '请求体格式无效', code: 'invalid_body' })
      return true
    }
    try {
      const identity = await createTestIdentity(body)
      setCookie(
        res,
        req,
        SESSION_COOKIE,
        identity.token,
        config.sessionMaxSeconds
      )
      sendJson(req, res, 200, identity)
    } catch (err) {
      sendJson(req, res, 500, {
        error: err.message || 'e2e identity failed',
        code: 'E2E_IDENTITY'
      })
    }
    return true
  }

  if (pathname === '/api/auth/dev-login' && req.method === 'POST') {
    if (!isDevBypassAllowed(req)) {
      sendJson(req, res, 404, { error: 'not found' })
      return true
    }
    if (!isAllowedOrigin(req)) {
      sendJson(req, res, 403, {
        error: '请求来源未获授权',
        code: 'origin_denied'
      })
      return true
    }
    let body = {}
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(req, res, 400, {
        error: '请求体格式无效',
        code: 'invalid_body'
      })
      return true
    }
    const key = String(body.key || req.headers['x-dev-auth-key'] || '').trim()
    if (!key || !safeEqualString(key, config.devBypassKey)) {
      sendJson(req, res, 401, {
        error: '开发者密钥无效',
        code: 'invalid_dev_key'
      })
      return true
    }
    try {
      const user = await createDevBypassSession(req, res, {
        mobile: body.mobile
      })
      sendJson(req, res, 200, {
        authenticated: true,
        user: await publicUserWithMenus(user),
        resolvedMobile: user.resolvedMobile || ''
      })
    } catch (err) {
      console.error('[auth] Dev bypass login failed:', err.message || err)
      if (err instanceof AuthError) {
        sendJson(req, res, err.status || 502, {
          error: err.message,
          code: err.code
        })
        return true
      }
      sendJson(req, res, 502, {
        error: '开发者登录失败',
        code: 'auth_unavailable'
      })
    }
    return true
  }

  if (
    (pathname === '/api/auth/check' || pathname === '/api/auth/me') &&
    req.method === 'GET'
  ) {
    const user = await authenticateRequest(req)
    if (!user) {
      sendJson(req, res, 401, { error: 'unauthorized', code: 'unauthorized' })
    } else {
      sendJson(req, res, 200, { ok: true, user: await publicUserWithMenus(user) })
    }
    return true
  }

  sendJson(req, res, 404, { error: 'not found' })
  return true
}

function isAllowedOriginFor(req, origin, authConfig) {
  if (!origin) return true
  if (!authConfig || !authConfig.enabled) return true
  const normalized = normalizeOrigin(origin)
  if (!normalized) return false
  const candidates = [authConfig.appOrigin, forwardedOrigin(req)]
    .concat(authConfig.allowedOrigins || [])
    .filter(Boolean)
  return candidates.some(candidate => originsEquivalent(candidate, normalized))
}

async function createTestIdentity(options = {}) {
  if (!/^(1|true|yes)$/i.test(String(process.env.COLLAB_E2E || ''))) {
    throw new Error('createTestIdentity requires COLLAB_E2E=1')
  }
  await initAuth()
  const user = {
    id: String(options.userId || 'e2e-user').slice(0, 160),
    corpId: config.corpId,
    name: String(options.name || options.userId || 'E2E'),
    nameAuthoritative: !!options.name,
    avatar: '',
    departments: []
  }
  const stored = await upsertUser(user)
  const token = await createSession(stored.id)
  return {
    userId: stored.id,
    wecomUserId: stored.wecomUserId,
    name: stored.name,
    token
  }
}

module.exports = {
  watchAdminMode,
  adminModeEvents,
  initAuth,
  isAuthEnabled,
  handleAuthApi,
  authenticateRequest,
  authenticateWebsocketRequest,
  findActiveUser,
  requireAuthenticatedRequest,
  verifyMcpAuthorization,
  applyCorsHeaders,
  isAllowedOrigin,
  createTestIdentity,
  listWecomContacts,
  listWecomDepartments,
  upsertWecomUser,
  resolveInternalUserId,
  resolveDisplayName,
  __test: {
    readConfig,
    safeReturnTo,
    signValue,
    verifySignedValue,
    buildWecomLoginUrl,
    buildWecomClientLoginUrl,
    buildOneIdLoginUrl,
    buildWorkBuddyLoginUrl,
    oneIdClaims,
    workBuddyClaims,
    workBuddySubject,
    createWecomResponseError,
    isPrivateOrLocalHost,
    isDevBypassAllowed,
    isDevBypassAllowedFor,
    normalizeOrigin,
    originsEquivalent,
    forwardedOrigin,
    isAllowedOriginFor,
    issueYiranIdentityAssertion,
    wecomAvatarUrl,
    isLogoutRequestAllowed,
    isTopLevelNavigation,
    isSameSiteRequest,
    requestAppOrigin,
    logoutRedirectUrl,
    hostnamesEquivalent,
    collisionInternalUserId,
    normalizeMobileForWecom
  }
}
