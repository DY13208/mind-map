// 仅访问当前浏览器所在电脑。禁止重定向，凭据不会发往站点后端或局域网机器。
const BASE = 'http://127.0.0.1:8798'
const SAFARI_BASE = 'https://127.0.0.1:8797'
const KEY = 'wcpd:local-cli:'

// 只允许显式配置的局域网 HTTPS 地址，不把站点的其他服务地址当成 CLI 来源。
export function cliLanOrigin(value) {
  if (!value) return ''
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.href !== url.origin + '/') return ''
    return /^(?:192\.168|10\.\d+|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(url.hostname) ? url.origin : ''
  } catch (err) {
    return ''
  }
}

// 浏览器可能把 Apple 芯片的 Mac 也报告为 MacIntel。
export function detectCliPlatform(browser) {
  const { userAgentData, userAgent = '', platform = '', maxTouchPoints = 0 } = browser || {}
  const hint = userAgentData && userAgentData.platform
  if ((userAgentData && userAgentData.mobile) || /iPhone|iPad|iPod|Android|\bCrOS\b/i.test(userAgent) ||
    (/^Mac/i.test(platform) && maxTouchPoints > 1)) return ''
  for (const value of [hint, platform, userAgent]) {
    if (/Macintosh|MacIntel|Mac OS|macOS|^Mac/i.test(value)) return 'macos'
    if (/Windows|Win32|Win64/i.test(value)) return 'windows'
    if (/Linux/i.test(value)) return 'linux'
  }
  return ''
}

// macOS Safari 会拦截 HTTPS 页面向 HTTP 回环地址发起的请求。
// Chromium 的 UA 也包含 Safari，必须排除，避免已有用户需要额外安装证书。
export function usesSafariCliHttps(browser = typeof navigator === 'undefined' ? null : navigator) {
  if (detectCliPlatform(browser) !== 'macos') return false
  const ua = browser.userAgent || ''
  return /\bSafari\//i.test(ua) && !/\b(?:Chrome|Chromium|CriOS|Firefox|FxiOS|Edg|OPR|Vivaldi)\//i.test(ua)
}

export const cliSetupSystems = {
  windows: {
    name: 'Windows', terminal: 'PowerShell', curl: 'curl.exe',
    hash: 'Get-FileHash -Algorithm SHA256 -LiteralPath "wcpd-local-cli.cjs"',
    node: '缺少时从 https://nodejs.org 安装 Windows LTS 版。',
    find: '用 where.exe codebuddy 和 npm.cmd root -g 查找已有完整 CLI。入口用 codebuddy.exe 或 @tencent-ai/codebuddy-code 包内 package.json 的 bin.codebuddy 指向的实际文件，不能传 .cmd、.ps1、.bat 或 WorkBuddy.exe。',
    install: '在 PowerShell 执行 npm.cmd install --prefix "$env:LOCALAPPDATA\\WCPD\\tools" @tencent-ai/codebuddy-code，再从该目录的 node_modules\\@tencent-ai\\codebuddy-code 解析入口。',
    startup: '当前用户的登录启动项'
  },
  macos: {
    name: 'macOS', terminal: '终端（Terminal.app，zsh）', curl: 'curl',
    hash: 'shasum -a 256 "wcpd-local-cli.cjs"',
    node: '在 Mac 上用 uname -m 核对架构。若显示 x86_64，再查 sysctl -n sysctl.proc_translated，值为 1 表示正在通过 Rosetta 运行。优先使用原生环境。用 command -v node 和 command -v npm 检查，另查 Apple 芯片的 /opt/homebrew/bin 和 Intel 的 /usr/local/bin。缺少时从 https://nodejs.org 安装匹配芯片的 macOS LTS 版。后续命令使用同一个已验证的 Node 绝对路径。',
    find: '用 command -v codebuddy、npm root -g 检查已有完整 CLI，另查 "$HOME/.local/bin/codebuddy"、/opt/homebrew/bin/codebuddy 和 /usr/local/bin/codebuddy。排除别名、WorkBuddy.app 和桌面精简版。',
    install: '在 zsh 执行 npm install --prefix "$HOME/Library/Application Support/WCPD/tools" @tencent-ai/codebuddy-code。按该目录下 node_modules/@tencent-ai/codebuddy-code/package.json 的 bin.codebuddy 解析入口。路径含空格，始终用双引号。无需 sudo 或修改系统权限。',
    startup: '当前用户的 LaunchAgent（~/Library/LaunchAgents/org.wcpd.local-cli.plist）'
  },
  linux: {
    name: 'Linux', terminal: '终端', curl: 'curl',
    hash: 'sha256sum "wcpd-local-cli.cjs"',
    node: '缺少时从 https://nodejs.org 安装 Linux LTS 版。',
    find: '用 command -v codebuddy 和 npm root -g 检查已有完整 CLI，另查 "$HOME/.local/bin/codebuddy"。',
    install: '执行 npm install --prefix "$HOME/.local/share/WCPD/tools" @tencent-ai/codebuddy-code，按该目录下 node_modules/@tencent-ai/codebuddy-code/package.json 的 bin.codebuddy 解析入口。',
    startup: '当前用户的 XDG 桌面自启动项'
  }
}

function downloadInstructions(origin, pathname, tlsHost, curl) {
  const lan = cliLanOrigin(origin)
  const address = origin + pathname
  const fallback = '若下载失败或证书报错，请让我在网页上下载，不要跳过证书校验。'
  if (lan && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(tlsHost || '') && /^\/[\w./-]+$/.test(pathname)) {
    // --resolve 仅影响这次请求，直连内网地址同时按证书域名校验 HTTPS。
    const url = new URL(lan)
    const port = url.port || '443'
    const resolve = tlsHost + ':' + port + ':' + url.hostname
    url.hostname = tlsHost
    return [
      '脚本的局域网地址是 ' + address + ' 。请在我的用户目录下新建临时目录，用以下命令直连内网 IP 并校验证书。',
      curl + ' --fail --show-error --silent --noproxy "*" --resolve "' + resolve +
        '" --output "wcpd-local-cli.cjs" "' + url.origin + pathname + '"',
      fallback
    ].join('\n')
  }
  return '从 ' + address + ' 下载 wcpd-local-cli.cjs 到我的用户目录。' + fallback
}

// 只拼接站点和公开资源地址，不传入账号、任务、配对码或页面查询参数。
export function buildCliSetupPrompt(pageUrl, scriptUrl, sha256, { lanOrigin, tlsHost, useCurrent, platform = 'windows', safari = usesSafariCliHttps() } = {}) {
  if (!Object.prototype.hasOwnProperty.call(cliSetupSystems, platform)) return ''
  const system = cliSetupSystems[platform]
  const secure = platform === 'macos' && safari
  const page = new URL(pageUrl)
  const lan = cliLanOrigin(lanOrigin)
  const local = /^(?:127\.0\.0\.1|localhost|\[::1\])$/.test(page.hostname)
  const origin = (useCurrent == null ? !local : useCurrent) ? page.origin : lan || page.origin
  const useLanDownload = lan && (origin === lan || local)
  const script = new URL(scriptUrl, pageUrl)
  const source = script.origin === page.origin && /^https?:$/.test(script.protocol)
    ? downloadInstructions(useLanDownload ? lan : page.origin, script.pathname, useLanDownload && tlsHost, system.curl)
    : '请让我在 WCPD 配对窗口下载 wcpd-local-cli.cjs 并告诉你文件位置。'
  return [
    '请在我的 ' + system.name + ' 电脑上安装 WCPD 本机 CLI，允许通过' + system.startup + '自动启动。只连接我登录 WCPD 的站点 ' + origin + ' 。如本机系统不符，请先提醒我在 WCPD 切换安装系统并重新复制。',
    '1. 使用当前系统用户、本人 WorkBuddy、自己的企微连接器和可信项目目录，沿用个人和项目的 CODEBUDDY.md。目录不明确时先问我。不要改写记忆、导出对话、复制任何人的机器人凭据或更改权限策略。',
    '2. 检查 127.0.0.1:8798' + (secure ? ' 和 127.0.0.1:8797。Safari 需要 HTTPS，仅有 8798 时需升级本机服务' : '') + '。如果服务已在运行，不要终止进程或重复启动。先让我在 WCPD 的「运行」旁点击下拉箭头尝试连接。旧版本需要升级时，等任务结束并由我停止原进程后再安装。端口空闲时检查 Node.js 20+ 和 npm。' + system.node,
    '3. ' + source + ' 在下载目录执行 ' + system.hash + ' 核对 SHA-256，只有完全匹配才可运行。下文的 wcpd-local-cli.cjs 都换成刚校验的脚本绝对路径。\n' + sha256,
    '4. 先执行 node "wcpd-local-cli.cjs" --check-cli。它用 --version 验证完整版 CLI，成功只输出入口绝对路径。成功就复用，跳到第 5 步。仅安装 WorkBuddy 桌面版可能无法独立登录。',
    '若提示「找不到 codebuddy」、仅有桌面精简版或版本检查失败，请你先修复，不要直接重试登录。' + system.find,
    '对找到的可信入口执行 node "wcpd-local-cli.cjs" --check-cli --cli "实际入口绝对路径"。验证通过就跳到第 5 步。',
    '没有可用的完整 CLI 时，按 https://www.workbuddy.ai/docs/zh/cli/installation 补装官方包。' + system.install + '补装后用上面的 --check-cli --cli 命令复查。仍未通过就停止并说明失败原因，不要让我自己找路径或反复运行失败的命令。',
    '5. 以下两条命令的“入口绝对路径”都替换为上一步验证通过的同一真实路径，保留双引号。打开仅我可见的独立' + system.terminal + '窗口，切换到可信工作目录，不捕获输出。需要登录才执行第一条，等我本人登录并退出 CLI 后再执行第二条。保留首次启动窗口。无法开独立终端时给我替换好路径的可执行命令。',
    'node "wcpd-local-cli.cjs" --login --cli "入口绝对路径"',
    'node "wcpd-local-cli.cjs" --install --origin "' + origin + '" --cwd "." --cli "入口绝对路径"' + (secure ? ' --https' : ''),
    ...(secure ? [
      'Safari 首次使用或换证时，请提醒我将 ~/Library/Application Support/WCPD/local-cli/https/127.0.0.1.crt 导入「钥匙串访问」的「登录」钥匙串。我本人会核对终端显示的 SHA-256 指纹，双击证书展开「信任」，仅将 SSL 设为「始终信任」。不要替我更改系统信任、读取或传输 server.key，也不要跳过证书校验。等待我完成后再检查连接。'
    ] : []),
    '6. 用带 Origin: ' + origin + ' 的无凭据 OPTIONS 请求检查 ' + (secure ? SAFARI_BASE : BASE) + '/health，确认返回 204 且允许该站点。不要提交测试任务。首次连接提醒我用本人的企业微信登录 WCPD，在「运行」里勾选「记住这台电脑」并自己输入终端配对码。等窗口提示已配对并在后台运行后即可关闭。不要读取、记录、复制或发回配对码、二维码、密码和密钥。',
    '7. 复用本机 WorkBuddy 的企业微信连接器。找不到命令时先检查 WorkBuddy 自带的连接器目录，确实未安装时引导我在 WorkBuddy 中添加企业微信连接器。仅用 wecom-cli auth show --status 检查状态。authorized 直接复用，切勿重复初始化或换绑。unauthorized 才提醒我在 WCPD 面板中用自己的企业微信扫码。状态未知时请先刷新面板状态，切勿自行重置。WCPD 登录与机器人授权分开，单份文档没有权限请检查文档共享。'
  ].join('\n')
}

export function loadPairing(userId) {
  try {
    return sessionStorage.getItem(KEY + userId) || ''
  } catch (err) {
    return ''
  }
}

export function savePairing(userId, token) {
  try {
    if (token) sessionStorage.setItem(KEY + userId, token)
    else sessionStorage.removeItem(KEY + userId)
  } catch (err) {
    // 不允许 sessionStorage 的浏览器只保留当前组件的连接。
  }
}

// 旧版服务的 result 有时是模型打印的工具调用，也可能以 Markdown 转义的形式返回。
// 新服务会在本机过滤，浏览器仍需保护旧版轮询、断线回退和手工回写。
export function isCliToolOutput(text) {
  return /(?:<|&lt;)[\\\s/]*(?:[|｜]|(?:DSML|tool[_-]?(?:calls?|use|results?)|function[_-]?calls?|invoke|parameter|think(?:ing)?|analysis)\b)/i.test(text)
}

async function readSnapshots(response, onSnapshot) {
  if (!response.body || !response.body.getReader ||
      !/^application\/x-ndjson\b/i.test(response.headers.get('content-type') || '')) {
    throw new Error('本机服务暂不支持实时输出')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  // 最终正文可能被拆为许多网络块。按行组装一次，避免反复扫描已收到的大段正文。
  let fragments = []
  try {
    while (true) {
      const { value, done } = await reader.read()
      const lines = decoder.decode(value, { stream: !done }).split('\n')
      const tail = done ? '' : lines.pop()
      for (const part of lines) {
        if (part) fragments.push(part)
        const line = fragments.join('')
        fragments = []
        if (!line.trim()) continue
        const snapshot = JSON.parse(line)
        onSnapshot(snapshot)
        if (['done', 'stopped', 'failed'].includes(snapshot.state)) return
      }
      if (tail) fragments.push(tail)
      if (done) throw new Error('实时输出中断')
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

// 设备信任按浏览器站点、WCPD 用户隔离。IndexedDB 仅保存不可导出的私钥和对应公钥。
// 不将长期访问令牌、配对码或任何企微身份信息写到磁盘。
function withDeviceStore(userId, action, value) {
  return new Promise((resolve, reject) => {
    const dbOpen = indexedDB.open('wcpd-cli-devices', 1)
    dbOpen.onupgradeneeded = () => dbOpen.result.createObjectStore('keys')
    dbOpen.onerror = () => reject(dbOpen.error)
    dbOpen.onsuccess = () => {
      const db = dbOpen.result
      try {
        const tx = db.transaction('keys', action === 'get' ? 'readonly' : 'readwrite')
        const store = tx.objectStore('keys')
        const req = action === 'add' ? store.add(value, userId) : store[action](userId)
        tx.oncomplete = () => resolve(req.result)
        tx.onabort = () => reject(tx.error)
      } catch (err) { reject(err) }
      finally { db.close() }
    }
  })
}

function toBase64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

export function canRememberCli() {
  try {
    return !!(window.isSecureContext && window.crypto && window.crypto.subtle && window.indexedDB)
  } catch (err) { return false }
}

async function deviceKeys(userId) {
  if (!userId || !canRememberCli()) throw new Error('请使用 HTTPS 和支持本机存储的浏览器')
  let keys = await withDeviceStore(userId, 'get')
  if (!keys) {
    keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    // 先确保浏览器可以保存 CryptoKey，再在服务中登记。并发页面使用同一把钥匙。
    try { await withDeviceStore(userId, 'add', keys) } catch (err) {
      keys = await withDeviceStore(userId, 'get')
      if (!keys) throw err
    }
  }
  if (!keys.privateKey || keys.privateKey.extractable) throw new Error('浏览器设备密钥不可用。')
  return keys
}

export async function rememberCliDevice(userId, client, current) {
  const keys = await deviceKeys(userId)
  const publicKey = toBase64(await crypto.subtle.exportKey('spki', keys.publicKey))
  if (!current()) return false
  const result = await client.registerDevice(publicKey)
  return result.ok === true
}

// 面板签发的单次码只用于登记新公钥，不能作为本机任务令牌或写入会话存储。
export function isCliBrowserCode(code) {
  return /^WCPD-[A-Za-z0-9_-]{20}$/.test(code)
}

export async function addCliBrowser(userId, code, current) {
  const keys = await deviceKeys(userId)
  const publicKey = toBase64(await crypto.subtle.exportKey('spki', keys.publicKey))
  if (!current()) return ''
  const result = await localRequest(userId, code)('/device/add', { publicKey })
  if (!result.ok || !current()) return ''
  // 只登记公钥。新浏览器必须用自己的私钥完成验证才能取得独立连接。
  return signDeviceChallenge(keys, localRequest(userId), current)
}

async function useTrustedDevice(userId, current, verify, options) {
  if (!userId || !canRememberCli()) return ''
  const keys = await withDeviceStore(userId, 'get').catch(() => null)
  if (!keys || !keys.privateKey || keys.privateKey.extractable || !current()) return ''
  await verify()
  if (!current()) return ''
  return signDeviceChallenge(keys, localRequest(userId), current, options)
}

export function restoreCliDevice(userId, current, verify) {
  return useTrustedDevice(userId, current, verify)
}

export function requestCliPairCode(userId, current, verify) {
  return useTrustedDevice(userId, current, verify, { pairCode: true })
}

async function signDeviceChallenge(keys, request, current, { verify, setupId, pairCode } = {}) {
  const { challenge } = await request('/device/challenge', setupId ? { setupId } : {})
  if (!current() || typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return ''
  if (verify && !(await verify())) throw new Error('WCPD 登录状态已变更，请重新登录后再连接。')
  if (!current()) return ''
  const message = pairCode ? 'wcpd:pair-code:' + challenge : challenge
  const bytes = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' },
    keys.privateKey, new TextEncoder().encode(message))
  if (!current()) return ''
  const proof = { challenge, signature: toBase64(bytes) }
  if (pairCode) {
    const { code } = await request('/device/pair-code', proof)
    return current() && isCliBrowserCode(code) ? code : ''
  }
  const result = await request('/device/restore', proof)
  return current() && typeof result.token === 'string' ? result.token : ''
}

const SETUP_API = '/api/kb/cli-setup/'
// 此发布包与 WCPD 文件库副本逐字节一致。分享站只提供离线包，不接收授权。
const CONNECT_ZIP = 'https://share.liangce.ai/s/g8bbs55yyg/file/EBQzlmLGcte78vxnVkTFNz3w8b7H6dZFsOW_PKWKd7o'
const CONNECT_SHA256 = '4a91da1d8a3ec45c3e434b80f6c4dca54d532299edb7ebb99a2c4bf131da085e'

async function setupPost(action, body) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(SETUP_API + action, {
      method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: controller.signal, keepalive: action === 'cancel'
    })
    if ([401, 403].includes(response.status)) throw new Error('请用本人账号登录 WCPD 后再连接。')
    if (response.status === 429) throw new Error('请求过于频繁，请稍后再试。')
    if (response.status === 503) {
      const error = await response.json().catch(() => null)
      if (error && error.code === 'cli_setup_package_invalid') throw new Error('连接 Skill 与发布版本不一致，请联系管理员更新安装包。')
    }
    if (!response.ok) throw new Error('文件知识库暂时无法提供连接 Skill。可用配对码连接。')
    return await response.json()
  } finally { clearTimeout(timer) }
}

export function cancelCliSetup(ticket) {
  return setupPost('cancel', { ticket }).catch(() => {})
}

// 提示中只允许服务端签发的本次安装资料。不得拼入导图、查询参数、Cookie 或本机 API 令牌。
export function buildCliConnectPrompt(setup, origin, safari = usesSafariCliHttps()) {
  const { ticket, sha256, downloadUrl, expiresAt } = setup
  const expires = Date.parse(expiresAt)
  if (!origin.startsWith('https://') || new URL(origin).origin !== origin ||
      typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(ticket) ||
      !Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + 660000) {
    throw new Error('连接授权无效或已过期，请重新发起。')
  }
  if (downloadUrl !== CONNECT_ZIP || sha256 !== CONNECT_SHA256) {
    throw new Error('连接 Skill 的下载地址或版本不一致，请刷新页面重试。')
  }
  return [
    '请帮我安装「wcpd-cli-connect」v2.4.0。',
    '下载地址（永久有效）：' + downloadUrl,
    '下载后解压，先阅读里面的说明，再安装到你当前使用的客户端，完成后告诉我怎么开始使用。',
    '匿名下载，解压前核对 SHA-256 ' + sha256,
    '优先复用本机 WorkBuddy 对 CodeBuddy 的授权，缺失时按说明打开 --login 由我确认，勿提取凭据。',
    '在 Skill 目录执行 node scripts/start.cjs --origin "' + origin + '"' + (safari ? ' --https' : ''),
    '脚本 POST ' + origin + SETUP_API + 'redeem 自动配对当前账号。末行仅走 stdin，勿回显、落盘或发分享站。到期 ' + new Date(expires).toISOString(),
    ticket
  ].join('\n')
}

export async function beginCliSetup(userId, current, verify) {
  if (window.location.protocol !== 'https:' || !await verify() || !current()) {
    throw new Error('请在 HTTPS 页面确认 WCPD 登录状态后再连接。')
  }
  const keys = await deviceKeys(userId)
  const publicKey = toBase64(await crypto.subtle.exportKey('spki', keys.publicKey))
  if (!current()) return null
  const setup = await setupPost('session', { userId, publicKey })
  let issued = false
  try {
    if (!current()) return null
    const prompt = buildCliConnectPrompt(setup, window.location.origin)
    const deadline = Date.parse(setup.expiresAt)
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(setup.ticket))
    const setupId = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    if (!current()) return null
    const request = localRequest(userId)
    issued = true
    return {
      prompt, deadline,
      cancel: () => cancelCliSetup(setup.ticket),
      // 本机就绪前只探测回环地址。签名之前重新验证登录状态，避免每轮探测都调用后台。
      async tryConnect() {
        const valid = () => current() && Date.now() < deadline
        if (!valid()) return ''
        let checkingAccount = false
        try {
          return await signDeviceChallenge(keys, request, valid, {
            setupId,
            async verify() {
              checkingAccount = true
              const ok = await verify()
              if (ok) checkingAccount = false
              return ok
            }
          })
        } catch (error) {
          if (checkingAccount || error.status === 403 || error.status === 409) throw error
          return ''
        }
      }
    }
  } finally {
    if (!issued && setup && setup.ticket) cancelCliSetup(setup.ticket)
  }
}

export async function forgetCliDevice(userId, client) {
  const result = await client.forgetDevice()
  if (!result.ok) throw new Error('本机未确认取消信任')
  savePairing(userId, '')
  await withDeviceStore(userId, 'delete').catch(() => {})
}

function localRequest(userId, token) {
  // 同一连接的设备恢复、任务、实时进度与报告下载固定使用同一个入口，不降级或重发。
  const base = usesSafariCliHttps() ? SAFARI_BASE : BASE
  return async function request(path, body, controller = new AbortController(), { onSnapshot, report } = {}) {
    const timeout = setTimeout(() => controller.abort(), report ? 60000 : 10000)
    let res
    try {
      res = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          'X-WCPD-User': encodeURIComponent(userId),
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      })
      if (onSnapshot && res.ok) {
        // 首包仍有连接超时。排队和生成时可能长时间没有新内容。
        clearTimeout(timeout)
        return await readSnapshots(res, onSnapshot)
      }
      if (report && res.ok) {
        const blob = await res.blob()
        if (!blob.size || blob.size !== report.size) throw new Error('报告文件不完整')
        return new File([blob], report.name, { type: report.type })
      }
      const data = await res.json()
      if (!res.ok) {
        const error = new Error(data.error || '本机 CLI 请求失败')
        error.status = res.status
        throw error
      }
      return data
    } catch (err) {
      if (err.status) throw err
      if (!res && base === SAFARI_BASE && !controller.signal.aborted) {
        throw new Error('Safari 无法连接本机 CLI。请确认已启动 ' + SAFARI_BASE +
          '，并检查本机 HTTPS 证书是否受信任，Safari 是否允许该站点访问本地网络。')
      }
      if (onSnapshot) throw err
      if (report) throw new Error('读取本机报告失败，请检查 CLI 连接后重试挂载。')
      throw new Error('无法连接本机 CLI。请检查启动窗口、站点地址以及浏览器的本地网络访问权限。')
    } finally {
      clearTimeout(timeout)
    }
  }
}

export function createCliClient(userId, token) {
  if (!userId || !token) throw new Error('请先配对本机 CLI')
  const request = localRequest(userId, token)
  return {
    health: () => request('/health'),
    registerDevice: publicKey => request('/device/register', { publicKey }),
    forgetDevice: () => request('/device/forget', {}),
    wecomState: () => request('/wecom/auth/status'),
    startWecomAuth: () => request('/wecom/auth/start', {}),
    wecomAuthStatus: (id, controller) => request('/wecom/auth/' + encodeURIComponent(id), null, controller),
    cancelWecomAuth: id => request('/wecom/auth/' + encodeURIComponent(id) + '/cancel', {}),
    submit: (requestId, prompt, workbuddy = false, interactions = false, reportFile = false, reportFormat) => request('/jobs', {
      requestId, prompt, ...(workbuddy === true ? { workbuddy: true } : {}),
      ...(workbuddy === true && reportFile === true ? { reportFile: true } : {}),
      ...(workbuddy && reportFile && reportFormat === 'html' ? { reportFormat: 'html' } : {}),
      ...(workbuddy === true && interactions === true ? { interactions: true } : {})
    }),
    // 审批只引用本机待处理请求，工具名、输入和执行参数均由 CLI 持有。
    permission: (jobId, id, allow, answers) => request('/jobs/' + encodeURIComponent(jobId) + '/permission', {
      id, allow, ...(allow === true && Array.isArray(answers) && answers.length ? { answers } : {})
    }),
    status: (id, controller) => request('/jobs/' + encodeURIComponent(id), null, controller),
    stream: (id, onSnapshot, controller) =>
      request('/jobs/' + encodeURIComponent(id) + '/stream', null, controller, { onSnapshot }),
    report: (id, report) => request('/jobs/' + encodeURIComponent(id) + '/report', null, undefined, { report }),
    stop: id => request('/jobs/' + encodeURIComponent(id) + '/stop', {})
  }
}
