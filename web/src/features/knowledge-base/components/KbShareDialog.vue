<template>
  <div class="kbShareRoot">
    <div v-if="visible" class="kbShareMask" :style="shareTheme" @mousedown.self="close" @keydown.esc.stop="close">
      <section class="kbSharePanel" role="dialog" aria-modal="true" aria-labelledby="kb-share-title" aria-describedby="kb-share-description">
        <header class="kbShareHead">
          <div class="kbShareHeading"><h2 id="kb-share-title">{{ title }}</h2><span class="kbShareAccess"><span />链接分享</span></div>
          <p id="kb-share-description">{{ description }}</p>
          <button type="button" class="kbShareClose" aria-label="关闭" @click="close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg></button>
        </header>
        <div class="kbShareBody">
          <div class="kbShareResource">
            <span class="kbShareResourceIcon" :class="{ 'is-folder': target && target.kind === 'folder' }">
              <svg v-if="target && target.kind === 'folder'" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></svg>
              <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></svg>
            </span>
            <div><strong :title="target && target.name">{{ target && target.name || '未选择文件' }}</strong><span>{{ target && target.kind === 'folder' ? '文件夹 · 包含子文件夹' : '文件 · 保留原文件下载' }}</span></div>
          </div>
          <div class="kbShareExpiry">
            <div class="kbShareSwitchRow">
              <div><span id="kb-share-permanent">长期有效</span><p class="kbShareNote">{{ permanent ? '链接持续有效，可随时撤销' : '链接自创建起 7 天内有效' }}</p></div>
              <button type="button" class="kbShareSwitch" role="switch" :aria-checked="permanent ? 'true' : 'false'" aria-labelledby="kb-share-permanent" :disabled="creating" @click="permanent = !permanent"><i /></button>
            </div>
          </div>
          <div class="kbShareLinkSection">
            <div class="kbShareLabel"><label for="kb-share-link">分享链接</label><span>{{ permanent ? '长期有效' : '7 天有效' }}</span></div>
            <div class="kbShareField" :class="{ 'is-copied': copied }">
              <svg class="kbShareLinkIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M16 8l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 0) scale(.92)" /></svg>
              <input id="kb-share-link" ref="linkInput" readonly :value="createdUrl" placeholder="点击下方按钮，生成并复制链接" aria-label="分享链接" @focus="$event.target.select()">
              <button v-if="createdUrl" type="button" class="kbShareIconCopy" :aria-label="copied ? '已复制' : '复制链接'" :title="copied ? '已复制' : '复制链接'" :disabled="copied || creating" @click="copy">
                <svg v-if="copied" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                <svg v-else viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg>
              </button>
            </div>
            <div class="kbShareActions">
              <button type="button" class="is-primary" :disabled="creating" @click="copy">
                <svg v-if="copied" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M16 8l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 0) scale(.92)" /></svg>
                {{ creating ? '正在生成…' : copied ? '链接已复制' : '复制链接' }}
              </button>
              <button type="button" class="is-outline" :disabled="creating" @click="preview"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>预览</button>
            </div>
          </div>
          <section class="kbShareRecords" aria-label="分享记录">
            <div class="kbShareHistoryHead"><h3>分享记录 <span>{{ items.length }}</span></h3><span>可随时撤销访问</span></div>
            <p v-if="error" class="kbShareAlert" role="alert">{{ error }} <button type="button" @click="load">重试</button></p>
            <p v-else-if="loading && !items.length" class="kbShareEmpty" role="status">正在加载分享记录…</p>
            <p v-else-if="!items.length" class="kbShareEmpty">暂无分享记录，复制链接后将在这里显示</p>
            <ul v-if="items.length" class="kbShareHistory" aria-label="已创建的链接" :aria-busy="loading ? 'true' : 'false'">
              <li v-for="item in items" :key="item.id">
                <span class="kbShareHistoryIcon" :class="{ 'is-inactive': item.revokedAt || expired(item) }"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M16 8l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 0) scale(.92)" /></svg></span>
                <div class="kbShareHistoryInfo"><div><strong>{{ item.expiresAt ? '限时链接' : '长期链接' }}</strong><span class="kbShareStatus" :class="{ 'is-active': !item.revokedAt && !expired(item) }">{{ item.revokedAt ? '已撤销' : expired(item) ? '已到期' : '生效中' }}</span></div><span :title="'创建于 ' + time(item.createdAt)">{{ item.expiresAt ? time(item.expiresAt) + ' 到期' : time(item.createdAt) + ' 创建' }}</span></div>
                <button v-if="!item.revokedAt && !expired(item)" type="button" :disabled="!!revoking" @click="revoke(item)">{{ revoking === item.id ? '撤销中…' : '撤销' }}</button>
              </li>
            </ul>
          </section>
        </div>
      </section>
    </div>
  </div>
</template>
<script>
import kbApi from '../services/kbApi'

export default {
  name: 'KbShareDialog',
  props: { visible: Boolean, target: { type: Object, default: null } },
  data() {
    return { shareTheme: {}, permanent: false, creating: false, loading: false, revoking: '', copied: false, createdId: '', createdUrl: '', linkDays: null, items: [], error: '', loadSeq: 0, copyTimer: 0 }
  },
  computed: {
    title() { return this.target && this.target.kind === 'folder' ? '分享文件夹' : '分享文件' },
    description() {
      return this.target && this.target.kind === 'folder' ? '获得链接的人无需登录，即可浏览文件夹及其中的文件。' : '获得链接的人无需登录，即可查看和下载文件。'
    }
  },
  watch: {
    visible(value) { if (value) this.open() },
    permanent() { this.createdUrl = ''; this.createdId = ''; this.linkDays = null; this.copied = false },
    target() { if (this.visible) this.open() }
  },
  mounted() { this.syncShareTheme(); document.body.appendChild(this.$el) },
  beforeDestroy() {
    clearTimeout(this.copyTimer)
    if (this.$el && this.$el.parentNode) this.$el.parentNode.removeChild(this.$el)
  },
  methods: {
    close() { this.$emit('update:visible', false) },
    syncShareTheme() {
      const host = this.$parent && this.$parent.$el
      if (!host || host.nodeType !== 1) return
      const styles = window.getComputedStyle(host)
      const theme = {}
      for (let index = 0; index < styles.length; index++) {
        const name = styles[index]
        if (name.startsWith('--ui-')) theme[name] = styles.getPropertyValue(name)
      }
      this.shareTheme = theme
    },
    open() {
      this.syncShareTheme()
      this.createdId = ''
      this.createdUrl = ''
      this.linkDays = null
      this.copied = false
      this.permanent = false
      this.items = []
      this.load()
    },
    async load() {
      if (!this.target) return
      const id = this.target.id
      const kind = this.target.kind
      const seq = ++this.loadSeq
      this.loading = true
      this.error = ''
      try {
        const result = await kbApi.listShares(kind, id)
        if (seq === this.loadSeq && this.target && id === this.target.id) this.items = result.items || []
      } catch (e) {
        if (seq === this.loadSeq) this.error = '已创建的链接加载失败'
      } finally {
        if (seq === this.loadSeq) this.loading = false
      }
    },
    async ensureLink() {
      const days = this.permanent ? 0 : 7
      if (this.createdUrl && this.linkDays === days) return this.createdUrl
      if (!this.target || this.creating) return ''
      const id = this.target.id
      const kind = this.target.kind
      this.creating = true
      try {
        const result = await kbApi.createShare(kind, id, { expiresInDays: days })
        if (!this.visible || !this.target || this.target.id !== id) return ''
        this.createdId = result.id
        this.linkDays = days
        this.createdUrl = new URL(result.url, window.location.origin).href
        await this.load()
        return this.createdUrl
      } catch (e) {
        this.$message.error(e.message || '生成失败')
        return ''
      } finally { this.creating = false }
    },
    async copy() {
      const url = await this.ensureLink()
      if (!url) return
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(url)
        else {
          this.$refs.linkInput.select()
          if (!document.execCommand('copy')) throw new Error('copy failed')
        }
        this.copied = true
        clearTimeout(this.copyTimer)
        this.copyTimer = setTimeout(() => { this.copied = false }, 1500)
      } catch (_) { this.$message.error('复制失败，请选中地址手动复制') }
    },
    async preview() {
      const url = await this.ensureLink()
      if (url) window.open(url, '_blank', 'noopener')
    },
    async revoke(item) {
      if (!this.target || this.revoking) return
      this.revoking = item.id
      try {
        await kbApi.revokeShare(this.target.kind, this.target.id, item.id)
        if (this.createdId === item.id) { this.createdId = ''; this.createdUrl = ''; this.linkDays = null }
        this.$message.success('链接已撤销')
        await this.load()
      } catch (e) { this.$message.error(e.message || '撤销失败') }
      finally { this.revoking = '' }
    },
    expired(item) { return item.expiresAt && new Date(item.expiresAt).getTime() <= Date.now() },
    time(value) { return value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '' }
  }
}
</script>
<style lang="less">
.kbShareRoot { display: contents; }
.kbShareMask { position: fixed; inset: 0; z-index: 3000; display: grid; place-items: center; padding: 24px; box-sizing: border-box; background: rgba(17, 27, 23, .36); backdrop-filter: blur(3px); }
.kbSharePanel {
  position: relative; display: flex; flex-direction: column; width: 100%; max-width: 480px; max-height: calc(100dvh - 48px); box-sizing: border-box; overflow: hidden;
  border: 1px solid var(--ui-border, #e3e9e6); border-radius: 18px; background: var(--ui-surface, #fff); color: var(--ui-text, #1b2c24);
  box-shadow: 0 24px 80px rgba(16, 40, 28, .2), 0 4px 16px rgba(16, 40, 28, .06); font: 14px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  button, input { font: inherit; }
  button { -webkit-tap-highlight-color: transparent; transition: background .15s, color .15s; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--ui-primary, #087854); outline-offset: 3px; }
  svg { display: block; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; flex-shrink: 0; }
}
.kbShareHead { flex-shrink: 0; padding: 25px 26px 0; }
.kbShareHeading { display: flex; align-items: center; gap: 10px; padding-right: 30px; }
.kbShareHead h2 { margin: 0; font-size: 20px; line-height: 28px; font-weight: 650; letter-spacing: -.4px; }
.kbShareHead p { margin: 7px 0 0; font-size: 12px; line-height: 1.7; color: var(--ui-text-secondary, #66756e); }
.kbShareAccess { display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 5px; color: var(--ui-primary, #087854); background: var(--ui-primary-soft, #e8f4ef); font-size: 10px; white-space: nowrap; }
.kbShareAccess > span { width: 4px; height: 4px; border-radius: 50%; background: currentColor; }
.kbShareClose { position: absolute; top: 22px; right: 21px; display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--ui-text-muted, #7b8982); cursor: pointer; &:hover { background: var(--ui-surface-muted, #f1f5f3); color: var(--ui-text, #1b2c24); } }
.kbShareBody { display: flex; flex-direction: column; gap: 20px; padding: 20px 26px 24px; overflow-y: auto; overscroll-behavior: contain; }
.kbShareResource { display: flex; align-items: center; gap: 12px; padding: 13px 14px; border: 1px solid var(--ui-border, #e3e9e6); border-radius: 10px; background: var(--ui-surface-muted, #f5f8f6); }
.kbShareResourceIcon { display: grid; place-items: center; width: 38px; height: 42px; flex-shrink: 0; border-radius: 8px; background: var(--ui-surface, #fff); box-shadow: 0 1px 3px rgba(24, 50, 34, .05); color: var(--ui-primary, #087854); svg { width: 23px; height: 23px; } &.is-folder { color: #b9842f; } }
.kbShareResource > div { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.kbShareResource strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 600; }
.kbShareResource div > span { color: var(--ui-text-muted, #7b8982); font-size: 11px; }
.kbShareSwitchRow { display: flex; align-items: center; justify-content: space-between; gap: 16px; font-size: 13px; }
.kbShareNote { margin: 4px 0 0; color: var(--ui-text-muted, #7b8982); font-size: 11px; }
.kbShareSwitch { position: relative; width: 36px; height: 21px; padding: 0; flex-shrink: 0; border: 0; border-radius: 20px; background: var(--ui-border-strong, #cdd7d1); cursor: pointer;
  i { position: absolute; top: 3px; left: 3px; width: 15px; height: 15px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, .12); transition: transform .15s; }
  &[aria-checked="true"] { background: var(--ui-primary, #087854); i { transform: translateX(15px); } } &:disabled { cursor: wait; opacity: .6; }
}
.kbShareLabel { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; font-size: 12px; label { font-weight: 500; } > span { color: var(--ui-text-muted, #7b8982); font-size: 11px; } }
.kbShareField { position: relative; display: flex; align-items: center; height: 42px; border: 1px solid var(--ui-border, #dfe7e2); border-radius: 8px; background: var(--ui-surface, #fff); &:focus-within { border-color: var(--ui-primary, #087854); } &.is-copied { border-color: var(--ui-primary, #087854); } }
.kbShareLinkIcon { margin-left: 12px; color: var(--ui-text-muted, #7b8982); }
.kbShareField input { width: 100%; min-width: 0; height: 100%; padding: 0 9px; box-sizing: border-box; border: 0; border-radius: 8px; outline: none; background: transparent; color: inherit; font-size: 12px; text-overflow: ellipsis; &::placeholder { color: var(--ui-text-muted, #7b8982); } &:focus-visible { outline: 0; } }
.kbShareIconCopy { display: grid; place-items: center; width: 36px; height: 36px; flex-shrink: 0; margin-right: 3px; padding: 0; border: 0; border-radius: 6px; color: var(--ui-text-muted, #7b8982); background: transparent; cursor: pointer; &:hover:not(:disabled) { background: var(--ui-surface-muted, #f1f5f3); color: var(--ui-primary, #087854); } &:disabled { color: var(--ui-primary, #087854); cursor: default; } }
.kbShareActions { display: flex; gap: 10px; margin-top: 12px; button { height: 40px; display: inline-flex; align-items: center; justify-content: center; gap: 7px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; &:disabled { opacity: .55; cursor: wait; } } }
.kbShareActions .is-primary { flex: 1; border: 1px solid transparent; background: var(--ui-primary, #087854); color: var(--ui-on-primary, #fff); &:hover:not(:disabled) { filter: brightness(.94); } }
.kbShareActions .is-outline { width: 112px; border: 1px solid var(--ui-border, #dfe7e2); background: var(--ui-surface, #fff); color: inherit; &:hover:not(:disabled) { background: var(--ui-surface-muted, #f1f5f3); } }
.kbShareRecords { padding-top: 17px; border-top: 1px solid var(--ui-border, #e7ece9); }
.kbShareHistoryHead { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 5px; h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; font-weight: 600; } h3 span { min-width: 18px; padding: 0 4px; box-sizing: border-box; border-radius: 4px; background: var(--ui-surface-muted, #f1f5f3); color: var(--ui-text-secondary, #66756e); font-size: 10px; text-align: center; font-weight: 400; } > span { color: var(--ui-text-muted, #7b8982); font-size: 10px; } }
.kbShareHistory { list-style: none; margin: 0; padding: 0; max-height: 190px; overflow-y: auto; overscroll-behavior: contain; li { display: flex; align-items: center; gap: 10px; min-height: 64px; padding: 10px 0; box-sizing: border-box; } li + li { border-top: 1px solid var(--ui-border, #edf0ee); } button { flex-shrink: 0; margin-left: auto; padding: 5px 8px; border: 1px solid var(--ui-border, #e3e9e6); border-radius: 6px; background: transparent; color: var(--ui-text-secondary, #66756e); font-size: 11px; cursor: pointer; &:hover:not(:disabled) { border-color: #e4b8b8; color: #b54747; background: rgba(181, 71, 71, .04); } &:disabled { opacity: .5; cursor: wait; } } }
.kbShareHistoryIcon { display: grid; place-items: center; width: 30px; height: 30px; flex-shrink: 0; border-radius: 8px; background: var(--ui-primary-soft, #e8f4ef); color: var(--ui-primary, #087854); svg { width: 15px; height: 15px; } &.is-inactive { background: var(--ui-surface-muted, #f1f5f3); color: var(--ui-text-muted, #7b8982); } }
.kbShareHistoryInfo { display: flex; flex-direction: column; gap: 3px; min-width: 0; > div { display: flex; align-items: center; gap: 7px; } strong { font-size: 12px; font-weight: 500; } > span { font-size: 10px; color: var(--ui-text-muted, #7b8982); } }
.kbShareStatus { font-size: 10px; color: var(--ui-text-muted, #7b8982); &.is-active { color: var(--ui-primary, #087854); } }
.kbShareEmpty { margin: 0; padding: 18px 0 8px; text-align: center; color: var(--ui-text-muted, #7b8982); font-size: 11px; }
.kbShareAlert { margin: 12px 0; color: var(--ui-danger, #c2410c); font-size: 12px; button { padding: 0 4px; border: 0; background: transparent; color: var(--ui-primary, #087854); cursor: pointer; } }
@media (max-width: 520px) { .kbShareMask { padding: 16px; } .kbSharePanel { max-height: calc(100dvh - 32px); border-radius: 14px; } .kbShareHead { padding: 22px 20px 0; } .kbShareBody { padding: 18px 20px 20px; gap: 18px; } .kbShareHead h2 { font-size: 19px; } .kbShareClose { top: 20px; right: 16px; } .kbShareActions .is-outline { width: 96px; } }
@media (prefers-reduced-motion: reduce) { .kbSharePanel button, .kbShareSwitch i { transition: none; } }
</style>
