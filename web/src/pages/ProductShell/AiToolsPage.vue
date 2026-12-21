<template>
  <section class="aiToolsPage" aria-label="AI 工具">
    <div v-if="status !== 'ready'" class="aiToolsState" role="status" aria-live="polite">
      <i :class="status === 'loading' ? 'el-icon-loading' : 'el-icon-connection'" aria-hidden="true"></i>
      <h2>{{ status === 'loading' ? '正在连接 AI 工作台' : failureTitle }}</h2>
      <p v-if="status === 'error'">{{ failureReason || '请稍后重试，或联系管理员检查服务。' }}</p>
      <el-button v-if="status === 'error'" size="small" @click="reconnect">重新连接</el-button>
    </div>
    <iframe
      v-else
      ref="workspace"
      class="aiToolsFrame"
      :src="frameUrl"
      title="LibreChat 智能体工作台"
      data-testid="ai-tools-frame"
      allow="clipboard-write"
      referrerpolicy="same-origin"
      @load="quietChrome"
    />
  </section>
</template>

<script>
import { ensureBuiltinApprovalAgent } from './builtinApprovalAgent'
import { hideRedundantUploadPanel } from './hideRedundantUploadPanel'
import { installScheduleNodePicker } from './scheduleNodePicker'
const CHROME_STYLE_ID = 'mind-map-ai-chrome'

export default {
  name: 'AiToolsPage',
  data() {
    return {
      status: 'loading',
      controller: null,
      failureReason: '',
      failureTitle: 'AI 工作台暂时无法连接',
      frameUrl: '/ai-workspace/c/new',
      chromeObserver: null,
      chromeFrame: 0,
      builtinAgentId: '',
      builtinAttempted: false,
      builtinRetryAt: 0,
      openidRedirected: false
    }
  },
  mounted() { this.connect() },
  activated() { this.syncConversation() },
  watch: { '$route.query.conversation'() { this.syncConversation() } },
  beforeDestroy() {
    this.stopChromeObserver()
    if (this.controller) this.controller.abort()
    this.controller = null
  },
  methods: {
    conversationUrl() {
      const conversation = String(this.$route.query?.conversation || '')
      return /^[A-Za-z0-9_-]{1,128}$/.test(conversation) ? '/ai-workspace/c/' + encodeURIComponent(conversation) : '/ai-workspace/c/new'
    },
    reconnect() {
      this.openidRedirected = false
      this.builtinAttempted = false
      this.connect()
    },
    syncConversation() {
      if (this.status !== 'ready') { this.connect(); return }
      const next = this.conversationUrl()
      const frame = this.$refs.workspace
      let current = ''
      try { current = frame && frame.contentWindow ? frame.contentWindow.location.pathname + frame.contentWindow.location.search : '' } catch (_) { current = '' }
      if (this.frameUrl === next && (!current || current.endsWith(next.replace('/ai-workspace', '')) || current.includes(next))) return
      this.frameUrl = next
      if (frame && frame.contentWindow) frame.contentWindow.location.replace(next)
    },
    fail(title, reason) {
      this.failureTitle = title
      this.failureReason = reason
      this.status = 'error'
    },
    async connect() {
      if (this.status === 'ready' && this.$refs && this.$refs.workspace) { this.syncConversation(); return }
      if (this.controller) this.controller.abort()
      const controller = new AbortController()
      this.controller = controller
      this.status = 'loading'
      this.failureReason = ''
      this.failureTitle = 'AI 工作台暂时无法连接'
      const timer = setTimeout(() => controller.abort(), 10000)
      try {
        const response = await fetch('/ai-workspace/health', {
          credentials: 'same-origin', cache: 'no-store', signal: controller.signal
        })
        // Reject the product shell's HTML fallback as well as upstream failures.
        const body = await response.text()
        if (body.trim().startsWith('<')) throw Object.assign(new Error('html'), { kind: 'proxy' })
        if (!response.ok || body.trim() !== 'OK') throw Object.assign(new Error('unavailable'), { kind: 'down' })
        if (this.controller !== controller) return
        if (typeof window !== 'undefined') {
          const configResponse = await fetch('/ai-workspace/api/config', {
            credentials: 'same-origin', cache: 'no-store', signal: controller.signal
          })
          if (configResponse.status === 401) throw Object.assign(new Error('auth'), { kind: 'auth' })
          if (!configResponse.ok) throw Object.assign(new Error('unavailable'), { kind: 'down' })
          const config = await configResponse.json()
          const canonical = new URL(config.serverDomain || window.location.origin)
          if (!['http:', 'https:'].includes(canonical.protocol) || canonical.username || canonical.password) throw new Error('invalid origin')
          // Never move a local browser into another deployment. Each deployment
          // configures its own OIDC callback origin; iframe URLs stay relative.
          if (canonical.origin !== window.location.origin && this.controller === controller) {
            this.fail('登录地址不一致', 'AI 工具的登录地址与当前页面不一致，请联系管理员检查环境配置。')
            throw new Error('AI workspace origin mismatch')
          }
        }
        if (this.controller !== controller) return
        // The LibreChat token lives in the iframe, not in this page's request.
        // Probing /api/user from here is always unauthenticated and used to start
        // a fresh OpenID login on every visit. Load the workspace directly; a
        // genuinely missing session is sent to OpenID once from the login page.
        if (this.controller === controller) {
          this.frameUrl = this.conversationUrl()
          this.status = 'ready'
        }
      } catch (error) {
        if (this.controller !== controller || this.status === 'error') return
        if (error && error.name === 'AbortError') this.fail('连接超时', 'AI 工作台在 10 秒内没有响应，请重试。')
        else if (error && error.kind === 'auth') this.fail('登录已过期', '请重新登录主系统后再打开 AI 工具。')
        else if (error && error.kind === 'proxy') this.fail('网关未接通 AI 服务', '当前地址返回了主站页面，请联系管理员检查反向代理。')
        else this.fail('AI 工作台暂时无法连接', 'AI 服务未就绪，请稍后重试，或联系管理员检查服务。')
      } finally {
        clearTimeout(timer)
        if (this.controller === controller) this.controller = null
      }
    },
    quietChrome() {
      const frame = this.$refs.workspace
      let doc
      try { doc = frame && frame.contentDocument } catch (_) { doc = null }
      if (!doc || !doc.head || !doc.body) return
      const path = doc.location.pathname || ''
      if (/\/login\/?$/.test(path)) {
        const oauthError = new URL(doc.location.href).searchParams.get('error')
        if (oauthError) {
          this.fail('登录没有完成', 'AI 工具登录失败，请重新连接。')
          return
        }
        if (!this.openidRedirected) {
          this.openidRedirected = true
          frame.contentWindow.location.replace('/ai-workspace/oauth/openid')
        }
        return
      }
      const conversation = String(this.$route.query?.conversation || '')
      if (/^[A-Za-z0-9_-]{1,128}$/.test(conversation) && doc.location.pathname.endsWith('/c/new')) {
        frame.contentWindow.location.replace('/ai-workspace/c/' + encodeURIComponent(conversation)); return
      }
      if (!doc.getElementById(CHROME_STYLE_ID)) {
        const style = doc.createElement('style')
        style.id = CHROME_STYLE_ID
        style.textContent = '[id^="composer-hint-"]{display:none!important}.mind-map-ai-window{display:flex;align-items:center;justify-content:center;width:36px;height:36px;margin-bottom:8px;border-radius:8px;color:inherit;text-decoration:none}.mind-map-ai-window:hover{background:var(--surface-nav-hover,rgba(128,128,128,.12))}.mind-map-ai-window:focus-visible{outline:2px solid currentColor;outline-offset:2px}'
        doc.head.appendChild(style)
      }
      const hideStockLines = () => {
        // SSO's synthetic email is an identity key, not useful account copy.
        for (const note of doc.querySelectorAll('.popover-ui > [role="note"]')) {
          if (!/^[a-f\d]{24,}(?:@users\.mindmap\.invalid)?$/i.test((note.textContent || '').trim())) continue
          note.style.setProperty('display', 'none', 'important')
          const separator = note.nextElementSibling
          if (separator && (separator.tagName === 'HR' || separator.getAttribute('role') === 'separator')) separator.style.setProperty('display', 'none', 'important')
        }
        // The native account trigger is a stable integration anchor in LibreChat.
        // Keep the independent-window action in the AI rail, directly above it.
        const accounts = doc.querySelectorAll('[data-testid="nav-user"]')
        if (accounts.length && !this.builtinAttempted && Date.now() >= this.builtinRetryAt) {
          this.builtinAttempted = true
          ensureBuiltinApprovalAgent().then(id => {
            if (this._isDestroyed) return
            this.builtinAgentId = id
            hideStockLines()
          }).catch(error => {
            if (this._isDestroyed) return
            this.builtinAttempted = false
            this.builtinRetryAt = Date.now() + 8000
            this.$message.warning(error.message)
          })
        }
        // These controls used to be inserted into LibreChat's own nav. React then
        // failed its next render and replaced the chat with a blank page.
        const account = accounts[0]
        let rail = doc.getElementById('mind-map-ai-rail')
        if (account) {
          if (!rail) {
            rail = doc.createElement('div')
            rail.id = 'mind-map-ai-rail'
            rail.style.cssText = 'position:fixed;z-index:30;display:flex;flex-direction:column;gap:4px;width:36px;'
            doc.body.appendChild(rail)
          }
          const rect = account.getBoundingClientRect()
          const view = doc.defaultView
          const height = rail.offsetHeight || 76
          const width = 36
          rail.hidden = rect.width === 0
          rail.style.transform = 'none'
          rail.style.left = Math.min(Math.max(8, rect.left), Math.max(8, view.innerWidth - width - 8)) + 'px'
          rail.style.top = Math.min(Math.max(8, rect.top - height - 8), Math.max(8, view.innerHeight - height - 8)) + 'px'
          if (this.builtinAgentId && !rail.querySelector('.mind-map-approval-agent')) {
            const builtin = doc.createElement('a')
            builtin.className = 'mind-map-ai-window mind-map-approval-agent'
            builtin.href = '/ai-workspace/c/new?agent_id=' + encodeURIComponent(this.builtinAgentId)
            builtin.title = '审批流助手（内置）'
            builtin.setAttribute('aria-label', '审批流助手（内置）')
            const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
            icon.setAttribute('width', '20')
            icon.setAttribute('height', '20')
            icon.setAttribute('viewBox', '0 0 24 24')
            icon.setAttribute('fill', 'none')
            icon.setAttribute('stroke', 'currentColor')
            icon.setAttribute('stroke-width', '1.8')
            icon.setAttribute('aria-hidden', 'true')
            const shape = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
            shape.setAttribute('d', 'M9 6h11M9 12h11M9 18h11M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2')
            icon.appendChild(shape)
            builtin.appendChild(icon)
            rail.appendChild(builtin)
          }
          const existingWindow = rail.querySelector('.mind-map-ai-window:not(.mind-map-approval-agent)')
          if (existingWindow) existingWindow.href = (doc.location.pathname || '/ai-workspace/c/new') + (doc.location.search || '')
          if (!existingWindow) {
            const link = doc.createElement('a')
            link.className = 'mind-map-ai-window'
            link.href = (doc.location.pathname || '/ai-workspace/c/new') + (doc.location.search || '')
            link.target = '_blank'
            link.rel = 'noopener noreferrer'
            link.title = '独立窗口打开 AI 工具'
            link.setAttribute('aria-label', '独立窗口打开 AI 工具')
            link.setAttribute('data-testid', 'ai-tools-window')
            const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
            svg.setAttribute('width', '20')
            svg.setAttribute('height', '20')
            svg.setAttribute('viewBox', '0 0 24 24')
            svg.setAttribute('fill', 'none')
            svg.setAttribute('stroke', 'currentColor')
            svg.setAttribute('stroke-width', '1.8')
            svg.setAttribute('aria-hidden', 'true')
            const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
            path.setAttribute('d', 'M7 17 17 7M7 7h10v10')
            svg.appendChild(path)
            link.appendChild(svg)
            rail.appendChild(link)
          }
        }
        for (const el of doc.querySelectorAll('footer, [class*="footer"]')) {
          const text = (el.innerText || '').trim()
          if (text.indexOf('Every AI for Everyone') !== -1 || text.indexOf('for prompts') !== -1) {
            el.style.setProperty('display', 'none', 'important')
          }
        }
        hideRedundantUploadPanel(doc)
        installScheduleNodePicker(doc)
      }
      hideStockLines()
      this.stopChromeObserver()
      if (typeof MutationObserver !== 'function') return
      this.chromeObserver = new MutationObserver(() => {
        if (this.chromeFrame) return
        this.chromeFrame = doc.defaultView.requestAnimationFrame(() => { this.chromeFrame = 0; hideStockLines() })
      })
      this.chromeObserver.observe(doc.body, { childList: true, subtree: true })
    },
    stopChromeObserver() {
      if (this.chromeObserver) this.chromeObserver.disconnect()
      this.chromeObserver = null
    }
  }
}
</script>

<style lang="less" scoped>
.aiToolsPage {
  height: 100%;
  min-height: 0;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--ui-surface, #fff);
  color: var(--ui-text, #202531);
}
@media (max-width: 767px) {
  .aiToolsPage {
    height: calc(100dvh - 56px - 68px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  }
}
.aiToolsFrame { flex: 1; min-height: 0; width: 100%; border: 0; }
.aiToolsState {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  text-align: center;
  > i { font-size: 30px; color: var(--ui-text-secondary, #667085); }
  h2 { font-size: 17px; margin: 16px 0 8px; }
  p { color: var(--ui-text-secondary, #667085); font-size: 14px; }
}
</style>
