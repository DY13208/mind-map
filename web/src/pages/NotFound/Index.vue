<template>
  <main ref="screen" class="p4c-root" aria-labelledby="missing-title" @click="retune">
    <h1 id="missing-title" class="p4c-hidden">WCPD · 404 页面未找到</h1>
    <div v-if="fallback" class="p4c-fallback">
      <strong>WCPD · 404</strong>
      <p>找不到这个页面</p>
      <a href="/files">返回首页</a>
    </div>
    <template v-else>
      <div class="p4c-pic" :data-power="power ? 'on' : 'off'">
        <div ref="fit" class="p4c-flicker">
          <canvas ref="dot" aria-hidden="true"></canvas>
          <canvas ref="low" class="p4c-bloom" aria-hidden="true"></canvas>
          <p class="p4c-message" aria-live="polite">{{ power ? message : '屏幕已关闭' }}</p>
          <a class="p4c-link" href="/files" :tabindex="power ? 0 : -1"
             @click.stop @pointerenter="hover(true)" @pointerleave="hover(false)"
             @focus="hover(true)" @blur="hover(false)">
            <span>返回首页</span>
          </a>
        </div>
        <div class="p4c-roll"></div>
      </div>
      <div class="p4c-dot" :data-power="power ? 'on' : 'off'"></div>
      <div class="p4c-glass"></div>
      <div class="p4c-controls" @click.stop>
        <button v-if="power" class="p4c-knob" type="button" title="点击屏幕也可换台" @click="retune">换台</button>
        <a v-else class="p4c-knob" href="/files">返回首页</a>
        <button class="p4c-knob" type="button" :aria-label="powerLabel" :title="powerLabel"
                :aria-pressed="String(power)" @click="togglePower">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M5 4.2a5 5 0 1 0 6 0M8 2.2v5.2" />
          </svg>
        </button>
      </div>
    </template>
  </main>
</template>

<script>
import { mountScreen } from './screen'

const messages = ['找不到这个页面', '这个频道没有信号', '请检查链接是否正确', '点下方回到工作台']

export default {
  name: 'NotFound',
  data: () => ({ power: true, channel: 1, fallback: false }),
  computed: {
    message() { return messages[(this.channel - 1) % messages.length] },
    powerLabel() { return this.power ? '关闭屏幕' : '打开屏幕' }
  },
  mounted() {
    this.previousTitle = document.title
    document.title = '404 · 页面未找到 · WCPD'
    if (window.ResizeObserver && window.IntersectionObserver) {
      this.tv = mountScreen(this.$refs, channel => { this.channel = channel }, power => { this.power = power })
    }
    this.fallback = !this.tv
  },
  beforeDestroy() {
    if (this.tv) this.tv.destroy()
    if (document.title === '404 · 页面未找到 · WCPD') document.title = this.previousTitle
  },
  methods: {
    retune() { if (this.tv) this.tv.retune() },
    togglePower() { this.tv.togglePower() },
    hover(active) { this.tv.hover(active) }
  }
}
</script>

<style src="./crt.css"></style>
<style>
.p4c-root {
  position: fixed; inset: 0; overflow: hidden; isolation: isolate;
  background: #130c11; color: #ffc1d3; cursor: pointer; user-select: none;
  font-family: "PingFang SC", "Microsoft YaHei", sans-serif;
}
.p4c-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.p4c-pic, .p4c-glass, .p4c-fallback { position: absolute; inset: 0; display: flex; justify-content: center; align-items: center; }
.p4c-flicker { position: relative; flex: none; }
.p4c-flicker canvas { position: absolute; inset: 0; width: 100%; height: 100%; max-width: none; }
.p4c-bloom { filter: blur(5px) saturate(1.25) contrast(1.35); mix-blend-mode: screen; opacity: .6; }
.p4c-message, .p4c-link span {
  position: absolute; left: 50%; transform: translate(-50%,-50%); margin: 0;
  white-space: nowrap; font-weight: 700; letter-spacing: .12em;
}
.p4c-message {
  top: var(--message-y); font-size: clamp(15px, calc(6.5 * var(--cell)), 42px);
  color: #ffd0dc; text-shadow: 0 0 12px #ff689e;
}
.p4c-link { position: absolute; display: block; }
.p4c-link span {
  top: var(--label-y); padding: .35em 1em; border-radius: .3em;
  font-size: clamp(14px, calc(5 * var(--cell)), 28px); color: #300f22; background: #ffabc4;
}
.p4c-link:hover span, .p4c-link:focus-visible span { background: #ffe0e9; box-shadow: 0 0 20px #ff709e; }
.p4c-dot { position: absolute; top: 50%; left: 50%; width: 6px; height: 6px; border-radius: 50%; background: white; box-shadow: 0 0 20px #ff8fab; }
.p4c-roll { position: absolute; inset: 0 0 auto; height: 30%; background: linear-gradient(transparent,#ff8fab0c,transparent); pointer-events: none; }
.p4c-glass { pointer-events: none; background: radial-gradient(125% 120%,transparent 46%,#0007 80%),linear-gradient(165deg,#ffffff10,transparent 36%); box-shadow: inset 0 0 80px #0008; }
.p4c-controls { position: absolute; top: max(12px, env(safe-area-inset-top)); right: max(12px, env(safe-area-inset-right)); display: flex; gap: 8px; }
.p4c-root .p4c-knob {
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  background: #241219de; border: 1px solid #ff8fab66; color: #ffc1d3;
  min-width: 40px; height: 40px; box-sizing: border-box; border-radius: 24px;
  padding: 0 11px; font-size: 13px; text-decoration: none;
}
.p4c-fallback { flex-direction: column; font-size: 24px; gap: 20px; }
.p4c-fallback a { color: inherit; text-decoration: underline; }
</style>
