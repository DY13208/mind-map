<template>
  <div class="browserWorkspace">
    <div v-if="state !== 'ready' || !streamReady || !windowReady" class="attachmentViewerState browserStreamCover" :role="state === 'failed' || streamTimedOut ? 'alert' : 'status'">
      <i :class="state === 'failed' || streamTimedOut ? 'el-icon-warning-outline' : 'el-icon-loading'"></i>
      <strong>{{ coverMessage }}</strong>
      <el-button v-if="state === 'failed' || streamTimedOut" size="small" @click="state === 'failed' ? open() : reconnectView()">重新连接</el-button>
    </div>
    <iframe v-if="viewPath && state === 'ready'" ref="streamFrame" :key="generation" :src="viewPath" :style="{ opacity: streamReady && windowReady ? 1 : 0 }" @load="onViewLoad"
      title="WCPD 浏览器" allow="clipboard-read; clipboard-write; fullscreen; autoplay"
      allowfullscreen referrerpolicy="no-referrer"></iframe>
  </div>
</template>

<script>
import { onAuthUserChange } from '@/utils/auth'

// Chromium owns navigation, tabs, authentication and the persistent profile.
export default {
  props: { url: { type: String, required: true }, resume: Boolean, openId: String },
  data: () => ({ state: 'starting', message: '正在连接浏览器…', viewPath: '', generation: 0, streamReady: false, streamTimedOut: false, windowReady: true }),
  computed: {
    coverMessage() {
      if (this.state !== 'ready') return this.message
      if (!this.windowReady) return '正在恢复浏览器窗口…'
      return this.streamTimedOut ? '浏览器画面尚未就绪，请重新连接' : '正在连接浏览器画面…'
    }
  },
  watch: { url() { this.open() } },
  mounted() {
    window.addEventListener('message', this.onStreamMessage)
    this.open()
    this._removeAuthListener = onAuthUserChange(() => {
      this.viewPath = ''; this.state = 'failed'; this.message = '登录状态已改变，请重新连接浏览器'
      clearTimeout(this._timer)
      if (this._request) this._request.abort()
      if (this._checkRequest) this._checkRequest.abort()
    })
  },
  beforeDestroy() {
    clearTimeout(this._timer)
    clearTimeout(this._streamTimer)
    window.removeEventListener('message', this.onStreamMessage)
    if (this._request) this._request.abort()
    if (this._checkRequest) this._checkRequest.abort()
    if (this._removeAuthListener) this._removeAuthListener()
  },
  methods: {
    onStreamMessage(event) {
      const frame = this.$refs && this.$refs.streamFrame
      if (!frame || event.source !== frame.contentWindow || event.origin !== window.location.origin || !event.data || event.data.type !== 'wcpd-browser-stream') return
      this.streamReady = event.data.ready === true
      this.streamTimedOut = false
      this.armStreamTimeout()
    },
    armStreamTimeout() {
      clearTimeout(this._streamTimer)
      if (!this.streamReady) this._streamTimer = setTimeout(() => { this.streamTimedOut = true }, 25000)
    },
    onViewLoad() {
      const frame = this.$refs && this.$refs.streamFrame
      try { this.streamReady = Boolean(frame && frame.contentWindow.__WCPD_STREAM_READY__ === true) } catch (_) { this.streamReady = false }
      this.armStreamTimeout()
    },
    reconnectView() {
      this.streamReady = false; this.streamTimedOut = false; this.generation++
    },
    scheduleCheck(delay) {
      clearTimeout(this._timer)
      if (this._isDestroyed || this._isBeingDestroyed || this.state === 'failed') return
      const interval = this.state === 'ready' ? 2000 : this.state === 'reconnecting' ? 1000 : 500
      this._timer = setTimeout(() => this.checkConnection(), delay === undefined ? interval : delay)
    },
    async open() {
      clearTimeout(this._timer)
      if (this._checkRequest) this._checkRequest.abort()
      this._checkRequest = null; this._checking = false
      if (this._request) this._request.abort()
      const request = new AbortController()
      this._request = request
      const timeout = setTimeout(() => request.abort(), 12000)
      this.state = 'starting'; this.message = '正在连接浏览器…'; this.viewPath = ''
      this.streamReady = false; this.streamTimedOut = false; this.windowReady = true
      clearTimeout(this._streamTimer)
      try {
        const resume = this.resume && !this._resumeAttempted
        this._resumeAttempted = true
        const response = await fetch(resume ? '/api/browser/resume' : '/api/browser/open', resume
          ? { method: 'POST', credentials: 'same-origin', signal: request.signal }
          : { method: 'POST', credentials: 'same-origin', signal: request.signal,
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: this.url, openId: this.openId }) })
        if (!response.ok) {
          const data = await response.json().catch(() => ({}))
          throw new Error(data.code || String(response.status))
        }
        const data = await response.json()
        if (this._request !== request) return
        if (data.viewPath !== '/browser/view/') throw new Error('invalid view path')
        this.viewPath = data.viewPath; this.generation++
        this.state = data.state === 'ready' ? 'ready' : 'starting'
        this.message = data.state === 'recovering' ? '正在恢复浏览器会话…' : '正在准备浏览器，请稍候…'
        this.scheduleCheck(this.state === 'ready' ? undefined : 0)
      } catch (error) {
        if (this._request !== request) return
        this.state = 'failed'
        const messages = {
          browser_forbidden: '浏览器访问授权已失效，请重新登录',
          browser_disabled: '浏览器功能尚未启用，请联系管理员',
          capacity_exceeded: '浏览器使用人数已达上限，请稍后重试',
          target_denied: '此网址尚未获准通过浏览器访问，请联系管理员配置访问范围'
        }
        this.message = messages[error.message] || '浏览器暂时不可用，请稍后重试'
      } finally { clearTimeout(timeout) }
    },
    async checkConnection() {
      if (this._checking) return
      this._checking = true
      const controller = new AbortController()
      this._checkRequest = controller
      const timeout = setTimeout(() => controller.abort(), 4000)
      const request = this._request
      try {
        const response = await fetch('/api/browser/status', { credentials: 'same-origin', signal: controller.signal })
        if (this._request !== request || this._isDestroyed) return
        if (response.status === 403 || response.status === 404) {
          this.viewPath = ''; this.state = 'failed'; this.message = '浏览器访问授权已失效，请重新登录'
          clearTimeout(this._timer); return
        }
        if (!response.ok) throw new Error('unavailable')
        const data = await response.json()
        if (this._request !== request || this._isDestroyed) return
        if (['failed', 'stopped', 'stopping'].includes(data.state)) {
          this.viewPath = ''; this.state = 'failed'; this.message = data.state === 'stopped' ? '浏览器已休眠，点击重新连接继续使用' : '浏览器暂时不可用，请重新连接'
          clearTimeout(this._timer); return
        }
        if (data.state === 'recovering') {
          const resumed = await fetch('/api/browser/resume', { method: 'POST', credentials: 'same-origin', signal: controller.signal })
          if (!resumed.ok) throw new Error('unavailable')
        }
        this.windowReady = data.windowReady !== false
        if (data.state !== 'ready') { this.state = 'starting'; return }
        if (this.state !== 'ready') { this.streamReady = false; this.streamTimedOut = false; this.generation++; this.state = 'ready' }
      } catch (_) {
        if (this._request !== request || this._isDestroyed) return
        this.state = 'reconnecting'; this.message = '连接中断，正在重新连接…'
      } finally {
        clearTimeout(timeout)
        if (this._checkRequest === controller) {
          this._checkRequest = null; this._checking = false
          if (this._request === request && !this._isDestroyed) this.scheduleCheck()
        }
      }
    }
  }
}
</script>

<style scoped>
.browserWorkspace { position: relative; flex: 1; min-width: 0; height: 100%; background: #f7f9fc; }
.browserStreamCover { position: absolute; inset: 0; z-index: 1; background: #f7f9fc; }
.browserWorkspace iframe { border: 0; height: 100%; width: 100%; }
</style>
