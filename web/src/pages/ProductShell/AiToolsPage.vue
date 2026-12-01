<template>
  <section class="aiToolsPage" aria-label="AI 工具">
    <div v-if="status !== 'ready'" class="aiToolsState" role="status" aria-live="polite">
      <i :class="status === 'loading' ? 'el-icon-loading' : 'el-icon-connection'" aria-hidden="true"></i>
      <h2>{{ status === 'loading' ? '正在连接 AI 工作台' : 'AI 工作台暂时无法连接' }}</h2>
      <p v-if="status === 'error'">{{ failureReason || '请稍后重试，或联系管理员检查服务。' }}</p>
      <el-button v-if="status === 'error'" size="small" @click="connect">重新连接</el-button>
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
    <AiSchedulesPanel class="aiToolsSchedules" :style="{ left: scheduleLeft + 'px' }" :visible.sync="showSchedules" />
  </section>
</template>

<script>
import { ensureBuiltinApprovalAgent } from './builtinApprovalAgent'
import AiSchedulesPanel from './components/AiSchedulesPanel.vue'
const CHROME_STYLE_ID = 'mind-map-ai-chrome'

export default {
  name: 'AiToolsPage',
  components: { AiSchedulesPanel },
  data() {
    return {
      status: 'loading',
      showSchedules: false,
      scheduleLeft: 64,
      controller: null,
      failureReason: '',
      frameUrl: '/ai-workspace/c/new',
      chromeObserver: null,
      builtinAgentId: '',
      builtinAttempted: false
    }
  },
  mounted() { this.connect() },
  watch: { '$route.query.conversation'() { this.connect() } },
  beforeDestroy() {
    this.stopChromeObserver()
    if (this.controller) this.controller.abort()
    this.controller = null
  },
  methods: {
    async connect() {
      if (this.controller) this.controller.abort()
      const controller = new AbortController()
      this.controller = controller
      this.status = 'loading'
      this.failureReason = ''
      const timer = setTimeout(() => controller.abort(), 10000)
      try {
        const response = await fetch('/ai-workspace/health', {
          credentials: 'same-origin', cache: 'no-store', signal: controller.signal
        })
        // Reject the product shell's HTML fallback as well as upstream failures.
        const body = await response.text()
        if (!response.ok || body.trim() !== 'OK') throw new Error('unavailable')
        if (this.controller !== controller) return
        if (typeof window !== 'undefined') {
          const configResponse = await fetch('/ai-workspace/api/config', {
            credentials: 'same-origin', cache: 'no-store', signal: controller.signal
          })
          if (!configResponse.ok) throw new Error('unavailable')
          const config = await configResponse.json()
          const canonical = new URL(config.serverDomain || window.location.origin)
          if (!['http:', 'https:'].includes(canonical.protocol) || canonical.username || canonical.password) throw new Error('invalid origin')
          // Never move a local browser into another deployment. Each deployment
          // configures its own OIDC callback origin; iframe URLs stay relative.
          if (canonical.origin !== window.location.origin && this.controller === controller) {
            this.failureReason = 'AI 工具的登录地址与当前页面不一致，请联系管理员检查环境配置。'
            throw new Error('AI workspace origin mismatch')
          }
        }
        if (this.controller !== controller) return
        // Skip the "使用当前账号" button. A missing LibreChat session starts
        // OpenID directly; the bridge finishes it from the main-app cookie.
        const conversation = String(this.$route.query?.conversation || '')
        let frameUrl = /^[A-Za-z0-9_-]{1,128}$/.test(conversation) ? '/ai-workspace/c/' + encodeURIComponent(conversation) : '/ai-workspace/c/new'
        const userResponse = await fetch('/ai-workspace/api/user', {
          credentials: 'same-origin', cache: 'no-store', signal: controller.signal
        })
        if (userResponse.status === 401) frameUrl = '/ai-workspace/oauth/openid'
        if (this.controller === controller) {
          this.frameUrl = frameUrl
          this.status = 'ready'
        }
      } catch (_) {
        if (this.controller === controller) this.status = 'error'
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
        const scheduleNav = doc.querySelector('[data-testid="nav-panel-schedules"]')
        if (scheduleNav && !scheduleNav.dataset.wcpdSchedules) {
          scheduleNav.dataset.wcpdSchedules = 'true'
          doc.querySelector('.mind-map-schedules-button')?.remove()
          scheduleNav.setAttribute('aria-label', '定时任务'); scheduleNav.setAttribute('title', '定时任务')
          scheduleNav.addEventListener('click', event => {
            event.preventDefault(); event.stopImmediatePropagation()
            this.scheduleLeft = Math.max(48, Math.min(96, scheduleNav.getBoundingClientRect().right + 12))
            this.showSchedules = true
          }, true)
        }
        if (!doc.__wcpdScheduleNavigation) {
          doc.__wcpdScheduleNavigation = true
          doc.addEventListener('click', event => {
            const target = event.target.closest?.('[data-testid^="nav-panel-"], [data-testid="nav-user"], a[href*="/c/"]')
            if (target && target.getAttribute('data-testid') !== 'nav-panel-schedules') this.showSchedules = false
          }, true)
        }

        for (const text of doc.querySelectorAll('[data-testid="side-panel-nav"] span, [role="tooltip"], h1, h2')) {
          if (text.textContent.trim() === 'Scheduled chats') text.textContent = '定时任务'
        }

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
        if (accounts.length && !this.builtinAttempted) {
          this.builtinAttempted = true
          ensureBuiltinApprovalAgent().then(id => {
            if (this._isDestroyed) return
            this.builtinAgentId = id
            hideStockLines()
          }).catch(error => {
            if (!this._isDestroyed) this.$message.warning(error.message)
          })
        }
        for (const account of accounts) {
          const parent = account.parentElement
          if (parent && !doc.querySelector('[data-testid="nav-panel-schedules"]') && !parent.querySelector('.mind-map-schedules-button')) {
            const clock = doc.createElement('button')
            clock.type = 'button'; clock.className = 'mind-map-ai-window mind-map-schedules-button'
            clock.title = '定时任务'; clock.setAttribute('aria-label', '定时任务')
            clock.style.cssText = 'border:0;background:transparent;cursor:pointer'
            clock.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'
            clock.addEventListener('click', () => { this.showSchedules = true })
            parent.insertBefore(clock, account)
          }
          if (parent && this.builtinAgentId && !parent.querySelector('.mind-map-approval-agent')) {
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
            parent.insertBefore(builtin, parent.querySelector('.mind-map-ai-window') || account)
          }
          if (!parent || parent.querySelector('.mind-map-ai-window:not(.mind-map-approval-agent):not(.mind-map-schedules-button)')) continue
          const link = doc.createElement('a')
          link.className = 'mind-map-ai-window'
          link.href = '/ai-workspace/c/new'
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
          parent.insertBefore(link, account)
        }
        const nodes = doc.querySelectorAll('a, span, div, p')
        for (let i = 0; i < nodes.length; i++) {
          const el = nodes[i]
          if (el.querySelector('textarea, input, button')) continue
          const text = (el.innerText || '').trim()
          if (text.length < 8 || text.length > 180) continue
          if (text.indexOf('Every AI for Everyone') !== -1 || text.indexOf('for prompts') !== -1) {
            el.style.setProperty('display', 'none', 'important')
          }
        }
      }
      hideStockLines()
      this.stopChromeObserver()
      if (typeof MutationObserver !== 'function') return
      this.chromeObserver = new MutationObserver(hideStockLines)
      this.chromeObserver.observe(doc.body, { childList: true, subtree: true, characterData: true })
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
  position: relative;
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--ui-surface, #fff);
  color: var(--ui-text, #202531);
}
.aiToolsSchedules { position: absolute; inset: 0 0 0 64px; z-index: 2; border-left: 1px solid var(--ui-border, #e7ece9); }
@media(max-width:600px) { .aiToolsSchedules { left: 0 !important; } }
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
