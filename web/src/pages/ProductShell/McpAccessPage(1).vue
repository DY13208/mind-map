<template>
  <section class="productPage mcpAccessPage">
    <div class="productHeader"><div><h1>MCP 接入</h1><p>让 WorkBuddy 自动配置，或复制配置到你的 AI 客户端。</p></div></div>
    <section class="mcpPanel mcpSimplePanel" v-loading="loading">
      <div class="mcpSimpleIcon"><i class="el-icon-connection" /></div>
      <h2>连接 WCPD</h2><p class="mcpHint">按当前账号权限连接脑图与知识库，已有配置可持续使用。</p>
      <div class="mcpMethodSwitch" role="group" aria-label="配置格式">
        <button type="button" :aria-pressed="setupMethod === 'generic'" @click="setupMethod = 'generic'">WorkBuddy</button>
        <button type="button" :aria-pressed="setupMethod === 'cursor'" @click="setupMethod = 'cursor'">Cursor</button>
      </div>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <div class="mcpSimpleAction"><el-button v-if="setupMethod==='generic'" type="primary" icon="el-icon-connection" @click="openWorkbuddySetup">用 WorkBuddy 自动配置</el-button><el-button :type="setupMethod==='cursor'?'primary':'default'" icon="el-icon-document-copy" :loading="copying || loading" :disabled="!!error" @click="copyConfig">{{ copied === 'config' ? '已复制配置' : '复制配置' }}</el-button><el-button icon="el-icon-guide" @click="guideOpen=true">接入指南</el-button><el-button v-if="error" @click="loadConfig">重试</el-button></div>
      <p v-if="setupMethod==='generic'" class="mcpHint">打开 WorkBuddy 后点击发送，再按提示确认授权；客户端将合并原配置并检查连接。</p>
      <div v-if="setupLaunched" class="mcpSetupNotice" role="status"><strong>已请求打开 WorkBuddy，尚未确认连接成功</strong><p>在新任务中点击发送，按提示确认授权。首次信任和启用请按客户端提示操作。</p><el-button size="small" @click="openWorkbuddySetup">重新打开 WorkBuddy</el-button><el-button size="small" @click="copySetupPrompt">复制自动配置指令</el-button><small>没有唤起客户端时，可将指令发送到已安装的 WorkBuddy；也可使用下方图文指南。</small></div>
      <p v-if="setupMethod==='generic'" class="mcpHint">已有 MCP：粘贴到最后一个服务的 <code>}</code> 后，片段已带逗号、已去掉外层 <code>{ }</code>。<button type="button" class="mcpInlineCopy" :disabled="loading || copying || !!error" @click="copyConfig('full')">首次接入？复制完整配置</button></p>
      <div class="mcpIncluded"><span><i class="el-icon-check" />脑图</span><span v-if="wikiConfigured"><i class="el-icon-check" />文档知识库</span><span v-if="kbVisible && kbAvailable"><i class="el-icon-check" />文件知识库</span><span v-if="wedriveEnabled"><i class="el-icon-check" />微盘</span></div>
      <button class="mcpMoreToggle" type="button" :aria-expanded="advancedOpen" @click="advancedOpen = !advancedOpen">{{ advancedOpen ? '收起详情' : '查看连接详情' }}<i :class="advancedOpen ? 'el-icon-arrow-up' : 'el-icon-arrow-down'" /></button>
      <div v-if="advancedOpen" class="mcpSimpleDetails"><p class="mcpHint">配置使用当前访问地址。文件知识库凭证可在知识库的接入设置中撤销。</p><code>{{ mcpUrl }}</code><pre class="mcpConfig" v-html="highlightedConfig" /><p class="mcpHint">预览已隐藏密钥，复制按钮会带上实际凭证。首次复制建立当前账号的专用凭证，之后复用。</p></div>
    </section>
    <McpAccessGuide :visible.sync="guideOpen" :copying="copying" :can-copy="!loading && !error && !!token" :mcp-url="mcpUrl" :wiki-url="wikiMcpUrl" :kb-url="kbMcpUrl" :include-wiki="wikiConfigured" :include-file-kb="kbVisible && kbAvailable" @copy="copyConfig" />
  </section>
</template>

<script>
import hljs from 'highlight.js/lib/core'
import json from 'highlight.js/lib/languages/json'
import { userMessageFromError } from '@/services/apiError'
import productService from '@/services/productService'
import { getRuntimeConfig } from '@/utils/runtimeConfig'
import { restoreFileKbAccess, ensureFileKbAccess } from '@/services/mcpCopyConfig'
import { formatMcpConfig } from '@/services/mcpConfigFormat'
import { workbuddySetupLink, workbuddySetupPrompt } from '@/services/workbuddySetup'
import mcpNames from '../../../../simple-mind-map/shared/mcpNames'
import McpAccessGuide from './components/McpAccessGuide.vue'
import {
  KB_TOKEN_ENV,
  KB_TOKEN_PLACEHOLDER,
  fileKbAccessConfig,
  kbEnabled,
  kbPageEnabled,
  mcpEndpoint,
  withFileKbServer
} from '@/features/knowledge-base/utils/format'

hljs.registerLanguage('json', json)

export default {
  name: 'McpAccessPage',
  components: { McpAccessGuide },
  data() {
    return {
      mcpUrl: getRuntimeConfig().mcpUrl,
      token: '',
      wikiToken: '',
      wikiMcpPath: '/knowledge-mcp/mcp',
      wikiConfigured: false,
      wedriveEnabled: false,
      wedriveMcpPath: '/wedrive-mcp/mcp',
      loading: false,
      copying: false,
      error: '',
      copied: '',
      setupMethod: 'generic',
      setupLaunched: false,
      advancedOpen: false,
      guideOpen: false,
      showAuthorization: false,
      copyTimer: null,
      kbVisible: kbPageEnabled(),
      kbAvailable: kbEnabled(),
      kbPlaceholder: KB_TOKEN_PLACEHOLDER,
      kbTokenEnv: KB_TOKEN_ENV,
      kbClaudePlaceholder: '${' + KB_TOKEN_ENV + '}',
      kbTokenState: 'unknown',
      kbTokenCount: 0,
      kbTokenError: '',
      kbIssuing: false,
      kbPlainToken: '',
      kbIssuedPrefix: ''
    }
  },
  computed: {
    highlightedConfig() {
      const preview = this.showAuthorization
        ? this.configText
        : JSON.stringify(
            JSON.parse(this.configText),
            (key, value) =>
              key === 'Authorization' ? 'Bearer ••••••••••••' : value,
            2
          )
      return hljs.highlight('json', formatMcpConfig(JSON.parse(preview), this.setupMethod==='cursor'?'full':'append'), true).value
    },
    workbuddySetupText() {
      return workbuddySetupPrompt(this.mcpUrl)
    },
    wikiMcpUrl() {
      if (typeof window === 'undefined' || !window.location) {
        return this.wikiMcpPath
      }
      return `${window.location.origin}${this.wikiMcpPath}`
    },
    wedriveMcpUrl() {
      if (typeof window === 'undefined' || !window.location) {
        return this.wedriveMcpPath
      }
      return `${window.location.origin}${this.wedriveMcpPath}`
    },
    kbMcpUrl() {
      if (typeof window === 'undefined' || !window.location) {
        return mcpEndpoint({ origin: '' })
      }
      return mcpEndpoint(window.location)
    },
    kbConfigText() {
      return fileKbAccessConfig(this.kbMcpUrl, this.kbPlainToken)
    },
    kbEnvTemplateText() {
      return fileKbAccessConfig(this.kbMcpUrl)
    },
    // Restore the managed credential into memory; never persist plaintext in the browser.
    kbIncluded() {
      return Boolean(this.kbVisible && this.kbAvailable && this.kbPlainToken)
    },
    configText() {
      const servers = {
        [mcpNames.mindMap]: {
          type: 'http',
          url: this.mcpUrl,
          disabled: false,
          headers: {
            Authorization: `Bearer ${this.token}`
          }
        }
      }
      if (this.wikiConfigured && this.wikiToken) {
        servers[mcpNames.wiki] = {
          type: 'http',
          url: this.wikiMcpUrl,
          disabled: false,
          headers: {
            Authorization: `Bearer ${this.wikiToken}`
          }
        }
      }
      if (this.wedriveEnabled && this.token) {
        servers[mcpNames.wedrive] = {
          type: 'http',
          url: this.wedriveMcpUrl,
          disabled: false,
          headers: {
            Authorization: `Bearer ${this.token}`
          }
        }
      }
      return JSON.stringify(
        withFileKbServer(
          servers,
          this.kbIncluded ? this.kbMcpUrl : '',
          this.kbPlainToken
        ),
        null,
        2
      )
    }
  },
  created() {
    this.loadConfig()
    this.loadKbTokens()
  },
  beforeDestroy() {
    clearTimeout(this.copyTimer)
    this.clearKbIssued()
  },
  methods: {
    openWorkbuddySetup() {
      try {
        window.location.assign(workbuddySetupLink(this.mcpUrl))
        this.setupLaunched = true
      } catch (_) { this.$message.error('无法打开 WorkBuddy，请复制自动配置指令') }
    },
    copySetupPrompt() { return this.copyText(this.workbuddySetupText, 'setup') },
    async copyConfig(format) {
      if (this.copying || this.loading || this.error || !this.token) return
      this.copying = true
      try {
        if (this.kbVisible && this.kbAvailable) {
          const access = await ensureFileKbAccess()
          if (!access.token) throw new Error('无法获取文件知识库配置，请重试')
          this.kbPlainToken = access.token
        }
        const mode = ['append','full'].includes(format) ? format : this.setupMethod === 'cursor' ? 'full' : 'append'
        const config = formatMcpConfig(JSON.parse(this.configText), mode)
        await this.copyText(config, 'config')
      } catch (error) { this.$message.error(error.message || '配置获取失败，请重试') } finally { this.copying = false }
    },
    async loadConfig() {
      if (this.loading) return
      this.loading = true
      this.error = ''
      try {
        const data = await productService.getMcpConfig()
        this.token = String((data && data.token) || '')
        this.wikiToken = String((data && data.wikiToken) || '')
        this.wikiMcpPath = String(
          (data && data.wikiMcpPath) || '/knowledge-mcp/mcp'
        )
        this.wikiConfigured = Boolean(
          data && data.wikiConfigured && this.wikiToken
        )
        this.wedriveEnabled = Boolean(data && data.wedriveEnabled)
        this.wedriveMcpPath = String(
          (data && data.wedriveMcpPath) || '/wedrive-mcp/mcp'
        )
        if (!this.token) throw new Error('MCP 服务未返回可用密钥')
      } catch (error) {
        this.token = ''
        this.wikiToken = ''
        this.wikiConfigured = false
        this.wedriveEnabled = false
        this.error = userMessageFromError(error)
      } finally {
        this.loading = false
      }
    },
    // Loading the page restores an existing credential without creating a new one.
    async loadKbTokens() {
      if (!this.kbVisible || !this.kbAvailable) return
      const before = this.kbPlainToken
      this.kbTokenState = 'loading'
      this.kbTokenError = ''
      try {
        const access = await restoreFileKbAccess()
        if (this._isDestroyed || this.kbPlainToken !== before || this.copying) return
        this.kbPlainToken = access.token || ''
        this.kbTokenCount = access.token ? 1 : 0
        this.kbTokenState = this.kbTokenCount > 0 ? 'ready' : 'none'
      } catch (error) {
        this.kbTokenCount = 0
        this.kbTokenState = 'error'
        this.kbTokenError = (error && error.message) || '请求失败'
      }
    },
    clearKbIssued() {
      this.kbPlainToken = ''
      this.kbIssuedPrefix = ''
    },
    async copyText(text, kind) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text)
        } else {
          const input = document.createElement('textarea')
          input.value = text
          input.setAttribute('readonly', '')
          input.style.position = 'fixed'
          input.style.opacity = '0'
          document.body.appendChild(input)
          input.select()
          const copied = document.execCommand('copy')
          document.body.removeChild(input)
          if (!copied) throw new Error('copy failed')
        }
        this.copied = kind
        const msg =
          kind === 'workbuddy'
            ? '接入指令已复制，请发送给自己的 WorkBuddy'
            : kind === 'config'
            ? 'MCP 配置已复制'
            : kind === 'wikiUrl'
            ? 'Wiki MCP 地址已复制'
            : kind === 'kbUrl'
            ? '文件知识库 MCP 地址已复制'
            : kind === 'kbConfig'
            ? '文件知识库 MCP 配置已复制（含令牌，请妥善保管）'
            : kind === 'kbTemplate'
            ? `环境变量写法已复制，请在本机设置 ${KB_TOKEN_ENV}`
            : 'MCP 地址已复制'
        this.$message.success(msg)
        clearTimeout(this.copyTimer)
        this.copyTimer = setTimeout(() => {
          this.copied = ''
        }, 1800)
      } catch (error) {
        this.$message.error('复制失败，请选中文本后手动复制')
      }
    }
  }
}
</script>

<style lang="less" scoped>
.mcpAccessPage .mcpSimplePanel { max-width: 740px; margin: 24px auto 0; padding: 36px 28px; text-align: center;
  h2 { margin: 18px 0 10px; font-size: 23px; }
  .mcpMethodSwitch { display: inline-flex; margin: 20px auto; }
  > .mcpHint { width: 100%; max-width: none; margin-left: auto; margin-right: auto; text-align: center; }
}
.mcpSimpleIcon { display: inline-flex; align-items: center; justify-content: center; width: 58px; height: 58px; border-radius: 17px; background: var(--ui-primary-soft); color: var(--ui-primary); font-size: 29px; }
.mcpSimpleAction { margin: 6px 0 20px; .el-button--primary { min-width: 160px; border-radius: 9px; padding: 13px 24px; } }
.mcpSetupNotice { width: 100%; margin: 0 0 18px; padding: 18px; border: 1px solid var(--ui-border); border-radius: 12px; background: var(--ui-surface-muted); text-align: center; p { margin: 8px 0 14px; font-size: 13px; } small { display: block; margin-top: 12px; color: var(--ui-text-secondary); line-height: 1.6; } }
.mcpInlineCopy { border: 0; background: none; color: var(--ui-primary); font: inherit; cursor: pointer; padding: 0 3px; text-decoration: underline; }
.mcpInlineCopy:disabled { opacity: .5; cursor: default; }
.mcpIncluded { display: flex; flex-wrap: wrap; justify-content: center; gap: 16px; font-size: 12px; color: var(--ui-text-secondary); i { color: var(--ui-primary); margin-right: 5px; } }
.mcpMoreToggle { display: inline-flex; align-items: center; gap: 8px; margin-top: 28px; background: none; border: 0; padding: 6px; color: var(--ui-text-secondary); cursor: pointer; font-size: 12px; }
.mcpSimpleDetails { margin-top: 20px; border-top: 1px solid var(--ui-border); padding-top: 16px; text-align: left; code { overflow-wrap: anywhere; font-size: 12px; } pre { padding: 16px; border-radius: 10px; background: var(--ui-surface-muted); white-space: pre-wrap; overflow-wrap: anywhere; } }
.productPage.mcpAccessPage {
  max-width: 1200px;
  margin: 0 auto;
  color: var(--ui-text);
  .productHeader {
    margin-bottom: 20px;
  }
}
.mcpAccessContent {
  min-height: 240px;
}
.mcpPanel {
  padding: 20px 24px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-lg);
  background: var(--ui-surface);
  & + & {
    margin-top: 16px;
  }
}
.mcpSectionHead {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  margin-bottom: 18px;
  h2 {
    margin: 0;
    font-size: 16px;
    line-height: 1.5;
  }
  p {
    margin: 4px 0 0;
    color: var(--ui-text-secondary);
    font-size: 13px;
    line-height: 1.6;
  }
}
h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.6;
}
.mcpMethodSwitch {
  display: flex;
  flex-shrink: 0;
  padding: 3px;
  gap: 3px;
  background: var(--ui-surface-muted);
  border-radius: var(--ui-radius-md);
  button {
    padding: 8px 14px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--ui-text-secondary);
    font: inherit;
    font-size: 13px;
    cursor: pointer;
    &[aria-pressed='true'] {
      background: var(--ui-surface);
      color: var(--ui-primary);
      border-color: var(--ui-border);
      font-weight: 600;
    }
    &:hover {
      color: var(--ui-primary);
    }
  }
}
button:focus-visible,
pre:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 3px;
}
.mcpSetupBody {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  > div {
    min-width: 0;
  }
  > .el-button {
    flex-shrink: 0;
  }
}
.mcpSteps {
  margin: 10px 0;
  padding-left: 20px;
  font-size: 13px;
  line-height: 1.9;
  li {
    padding-left: 3px;
  }
}
.mcpHint {
  max-width: 75ch;
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--ui-text-secondary);
}
.mcpServices {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 24px;
}
.mcpService {
  min-width: 0;
}
.mcpServiceLabel {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
  > code {
    font-size: 12px;
    color: var(--ui-text-secondary);
  }
}
.mcpAddress {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 6px 6px 12px;
  background: var(--ui-surface-muted);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-md);
  > code {
    min-width: 0;
    flex: 1;
    overflow: auto;
    white-space: nowrap;
    font: 12px/1.6 Consolas, monospace;
  }
  .el-button {
    flex-shrink: 0;
  }
}
.mcpUnavailable {
  font-size: 12px;
  color: #865b14;
}
.mcpWikiWarn {
  margin-top: 16px;
}
.mcpAddressKb {
  flex-wrap: wrap;
  > code {
    flex: 1 1 180px;
  }
  .el-button {
    margin: 0;
  }
}
.mcpKbPanel {
  margin: 8px 0 0 6px;
  padding: 2px 0 2px 12px;
  border-left: 2px solid var(--ui-border);
}
.mcpKbActions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
  .el-button {
    margin: 0;
  }
}
.mcpKbIssued {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin-top: 12px;
  .el-alert {
    width: 100%;
  }
}
.mcpKbGuide {
  margin-top: 12px;
  font-size: 12px;
  color: var(--ui-text-secondary);
  summary {
    cursor: pointer;
    color: var(--ui-text);
  }
  .mcpSteps {
    font-size: 12px;
  }
}
.mcpAdvanced {
  padding: 0;
}
.mcpDisclosure {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 24px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  strong {
    font-size: 16px;
  }
  &:hover {
    background: var(--ui-surface-muted);
  }
}
.mcpDisclosureHint {
  margin-left: 16px;
  font-size: 12px;
  color: var(--ui-text-secondary);
}
.mcpDisclosureAction {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--ui-text-secondary);
  i {
    margin-left: 6px;
  }
}
.mcpAdvancedContent {
  padding: 0 24px 20px;
}
.mcpConfigToolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin: 6px 0 12px;
  font-size: 12px;
  color: var(--ui-text-secondary);
  > div {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .el-button {
    margin: 0;
  }
}
pre {
  max-height: 320px;
  overflow: auto;
  margin: 0;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-muted);
  color: #20372d;
  font: 12px/1.75 Consolas, 'SFMono-Regular', monospace;
  white-space: pre;
  /deep/ .hljs-attr {
    color: #205e48;
  }
  /deep/ .hljs-string {
    color: #775022;
  }
  /deep/ .hljs-literal,
  /deep/ .hljs-number {
    color: #465fa1;
  }
}
.mcpSecurityNote {
  display: flex;
  align-items: baseline;
  gap: 7px;
  margin: 14px 0 0;
  color: var(--ui-text-secondary);
  font-size: 12px;
  line-height: 1.7;
}
@media (max-width: 900px) {
  .mcpServices {
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
  }
}
@media (max-width: 680px) {
  .mcpPanel {
    padding: 18px 16px;
  }
  .mcpSectionHead,
  .mcpSetupBody {
    flex-direction: column;
    align-items: flex-start;
    gap: 16px;
  }
  .mcpAdvanced {
    padding: 0;
  }
  .mcpDisclosure {
    padding: 18px 16px;
  }
  .mcpDisclosureHint {
    display: block;
    margin: 4px 0 0;
  }
  .mcpAdvancedContent {
    padding: 0 16px 18px;
  }
}
</style>
