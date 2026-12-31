<template>
  <aside
    v-if="visible && !probing" class="wcpdCliDock" :class="{ cliDark: dark, isCompact: minimized, isPairing: pairing && !minimized, isDrawer: !pairing && !minimized }"
    data-testid="cli-panel" aria-label="WorkBuddy CLI 运行任务"
    @keydown.stop @keyup.stop @wheel.stop @mousedown.stop @pointerdown.stop @click.stop="onDockClick"
  >
    <button v-if="minimized" type="button" class="cliCompact" data-testid="cli-restore"
      :aria-label="approvalCount ? '展开运行面板，' + waitingSummary : '展开运行面板'" @click="open">
      <i :class="approvalCount ? 'el-icon-warning-outline' : count ? 'el-icon-loading' : 'el-icon-monitor'" aria-hidden="true"></i>
      <span v-if="approvalCount" role="status">{{ waitingSummary }}</span>
      <span v-else>{{ busy && !count ? '正在找回任务' : count ? count + ' 个任务运行中' : active ? stateLabel(active) : 'WorkBuddy CLI' }}</span>
      <span v-if="active && !approvalCount" class="cliCompactTitle">{{ active.title }}</span>
      <i class="el-icon-arrow-up" aria-hidden="true"></i>
    </button>
    <div v-else class="cliPanel">
      <header class="cliHeading">
        <span class="cliMark" aria-hidden="true">
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="m4 5 5 5-5 5M11 15h5" />
          </svg>
        </span>
        <div class="cliHeadingText"><strong>WorkBuddy CLI</strong></div>
        <label v-if="pairing && deviceAvailable" class="cliRemember" title="下次自动连接，公共电脑请取消勾选">
          <input v-model="remember" data-testid="cli-remember" type="checkbox" :disabled="busy || !!setupState">
          记住这台电脑
        </label>
        <span v-if="!pairing" class="cliConnBadge" :class="{ on: cliConnected }">{{ cliConnected ? '本机已连接' : '未连接' }}</span>
        <button v-if="!pairing" type="button" class="cliIcon" title="收起" aria-label="收起运行面板"
          data-testid="cli-minimize" @click="minimized = true"><i class="el-icon-minus"></i></button>
        <button type="button" class="cliIcon" title="关闭面板，已提交的任务继续运行" aria-label="关闭运行面板"
          data-testid="cli-close" @click="dismiss"><i class="el-icon-close"></i></button>
      </header>
      <div class="cliBody">
        <form v-if="pairing" @submit.prevent="pair">
          <section v-if="canQuickConnect && remember" class="cliQuick">
            <template v-if="!setupState">
              <div class="cliQuickStart">
                <button type="button" class="primary" data-testid="cli-connect-workbuddy" :disabled="busy" @click="startSetup()">
                  <i class="el-icon-connection" aria-hidden="true"></i> 一键安装并连接
                </button>
                <button type="button" data-testid="cli-connect-copy" :disabled="busy" @click="startSetup(true)">
                  <i class="el-icon-document-copy" aria-hidden="true"></i> 复制给 WorkBuddy
                </button>
              </div>
              <p>自动配对到当前 WCPD 账号，无需填写配对码。{{ pending ? '连接后请再次点击运行。' : '' }}</p>
            </template>
            <template v-else>
              <strong role="status"><i class="el-icon-loading" aria-hidden="true"></i>
                {{ setupState === 'preparing' ? '正在获取连接授权…' : '等待 WorkBuddy 启动本机 CLI…' }}
              </strong>
              <p v-if="setupState === 'waiting'">请保持此页打开。如 CodeBuddy 提示登录，请在本机确认。配对会自动完成，授权 10 分钟内有效，请勿转发。</p>
              <div class="cliQuickActions">
                <button v-if="setupState === 'waiting'" type="button" data-testid="cli-connect-copy" @click="copySetupPrompt()">复制给 WorkBuddy</button>
                <button type="button" data-testid="cli-connect-cancel" @click="stopSetup">取消连接</button>
              </div>
            </template>
          </section>
          <template v-if="pending && !setupState">
            <div class="cliPendingBanner" role="status">
              <i class="el-icon-video-play" aria-hidden="true"></i>
              <span>输入配对码后运行</span>
              <strong :title="pending.title">{{ pending.title }}</strong>
            </div>
            <p v-if="pending.autoAttach">仅发送当前 D 分支的要求和挂载资料。完成后自动挂载附件，导图成员可见。</p>
            <p v-else>所选节点、上游结果和挂载资料将发给本机 CLI 使用的模型。</p>
            <p>运行沿用本机 WorkBuddy 权限，可能直接执行命令、读写文件或发送企微消息。</p>
          </template>
          <div v-if="!setupState" class="cliPairRow">
            <input ref="pairToken" v-model.trim="token" type="password" autocomplete="off" :readonly="busy"
              data-testid="cli-pair-token" aria-label="配对码" :placeholder="canQuickConnect && remember ? '已有配对码？在这里输入' : '输入配对码'" />
            <button class="cliPairPrimary" type="submit" data-testid="cli-pair-submit" :disabled="!token || busy">
              {{ busy ? '正在连接…' : pending ? '配对并运行' : '配对' }}
            </button>
          </div>
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="taskStorageError" role="status">浏览器未能保存任务编号，刷新前请保留此页面。</p>
          <footer v-if="tasks.length">
            <button type="button" @click="closePanel">返回任务</button>
          </footer>
        </form>
        <template v-else>
          <p v-if="error" role="alert">{{ error }}</p>
          <div v-if="retryConnect" class="cliRetry">
            <button type="button" class="primary" :disabled="busy" @click="retryConnection">{{ pending ? '重新连接并运行' : '重新连接' }}</button>
            <button type="button" class="inline" :disabled="busy" @click="beginPairing(pending)">重新配对</button>
          </div>
          <details v-if="htmlReport" class="cliOutputSettings" data-testid="cli-output-settings">
            <summary>
              <i class="el-icon-setting" aria-hidden="true"></i> D 节点输出
              <span>{{ outputFormat === 'html' ? 'HTML 原文件' : '自动' }} <i class="el-icon-arrow-down" aria-hidden="true"></i></span>
            </summary>
            <label>文件格式
              <select v-model="outputFormat" data-testid="cli-d-format" @change="saveOutputSettings">
                <option value="html">HTML 原文件（可离线打开）</option>
                <option value="auto">自动（按任务生成文件或 Markdown）</option>
              </select>
            </label>
            <label>内容与排版要求
              <textarea v-model="outputRequirements" data-testid="cli-d-requirements" maxlength="1000"
                placeholder="例如，逐项展示订单明细，按日期排序，保留原表字段。" @input="saveOutputSettings"></textarea>
            </label>
            <p v-if="outputFormat === 'html'">默认保留任务所需的明细和图表，省略执行过程和固定总结。</p>
            <p>{{ storageError ? '浏览器未允许保存设置，本页内有效。' : '设置仅保存在本机浏览器。' }}从下次运行 D 节点起生效。</p>
          </details>
          <p v-if="!tasks.length && !retryConnect" role="status">{{ busy ? '正在连接本机 CLI…' : '选中一个节点，点击右上角的「运行」。' }}</p>
          <template v-else-if="active">
            <div class="cliState" role="status" :class="active.state">
              <select v-if="tasks.length > 1" v-model="selected" aria-label="切换本机任务">
                <option v-for="item in tasks" :key="item.key" :value="item.key">
                  {{ stateLabel(item) }} · {{ item.title }}
                </option>
              </select>
              <strong v-else :title="active.title">{{ active.title }}</strong>
              <span><i v-if="waiting(active)" class="el-icon-warning-outline" aria-hidden="true"></i>
                <i v-else-if="running(active) || active.publishing" class="el-icon-loading" aria-hidden="true"></i>
                {{ stateLabel(active) }}</span>
            </div>
            <p v-if="active.error" role="alert">{{ active.error }}</p>
            <p v-else-if="active.pendingMount" role="status">等待原导图同步完成后挂载附件。</p>
            <section v-if="joinLinks.length" class="cliJoin" aria-label="企业微信文档访问">
              <strong><i class="el-icon-lock" aria-hidden="true"></i> 需要加入企业微信文档</strong>
              <p>请用机器人创建者的企业微信账号打开文档。未登录时，文档页会显示官方二维码，请扫码登录。已登录可直接加入或申请访问。</p>
              <div v-for="(url, index) in joinLinks" :key="url" class="cliJoinRow">
                <a :href="url" data-testid="cli-join-link" target="_blank" rel="noopener noreferrer">
                  扫码登录并加入{{ /\/(?:smart)?sheet\//.test(url) ? '表格' : '文档' }}{{ joinLinks.length > 1 ? index + 1 : '' }}
                  <i aria-hidden="true" class="el-icon-top-right"></i>
                </a>
                <button type="button" @click="copy(url)">复制链接</button>
              </div>
            </section>
            <section v-if="activity" class="cliActivity" data-testid="cli-activity" aria-label="执行记录">
              <div class="cliActivityHead">
                <strong role="status">{{ phaseLabel }}</strong>
                <span>用时 {{ duration(activity) }}</span>
                <button v-if="activity.steps.length && (!showRecent || activity.steps.length > 3)" type="button"
                  class="inline" :aria-expanded="String(active.expanded)" @click="active.expanded = !active.expanded">
                  {{ active.expanded ? '收起' : '查看' + (activity.steps[0].seq > 1 ? '最近 ' : ' ') + activity.steps.length + ' 次工具调用' }}
                </button>
              </div>
              <ol v-if="visibleSteps.length" :key="active.key" class="cliSteps" aria-label="工具调用">
                <li v-for="step in visibleSteps" :key="step.seq" :class="step.state">
                  <i :class="stepIcon(step)" aria-hidden="true"></i>
                  <div>
                    <div class="cliAction">{{ step.title }}</div>
                    <div class="cliTool">{{ step.tool }}<span v-if="step.detail"> · {{ step.detail }}</span></div>
                  </div>
                  <div class="cliTiming">{{ stepLabel(step) }}<br>{{ duration(step) }}</div>
                </li>
              </ol>
              <p v-if="idleMessage" data-testid="cli-idle" class="cliIdle" :class="{ warn: active.checkFailed }"
                role="status">{{ idleMessage }}</p>
              <p v-if="activity.notice" role="alert">{{ activity.notice }}</p>
            </section>
            <p v-else-if="active.progress && active.text && running(active)" role="status">{{ active.progress }}</p>
            <section v-if="active.state === 'running' && active.permission"
              :key="active.key + ':' + active.permission.id" class="cliPermission" data-testid="cli-permission"
              :aria-label="active.permission.questions ? '回答 WorkBuddy 提问' : '本机操作审批'">
              <template v-if="!active.permission.questions">
                <strong>允许 WorkBuddy 使用 {{ active.permission.tool }} 吗？</strong>
                <div v-if="active.permission.detail" class="cliDetail" dir="auto">{{ active.permission.detail }}</div>
              </template>
              <div v-else-if="!active.permission.sent" class="cliQuestions">
                <fieldset v-for="(question, index) in active.permission.questions" :key="index"
                  data-testid="cli-question" :disabled="active.permission.busy || active.stopping || readonly">
                  <legend>
                    <small v-if="question.header">{{ question.header }}</small>
                    <strong>{{ question.question }}</strong>
                    <span v-if="question.multiSelect">（可多选）</span>
                  </legend>
                  <label v-for="(option, i) in question.options" :key="i">
                    <input :type="question.multiSelect ? 'checkbox' : 'radio'"
                      :name="'cli-choice-' + active.key + '-' + index"
                      :checked="question.selected.includes(i)" @change="choose(question, i, $event.target.checked)">
                    <span>{{ option.label }}<small v-if="option.description">{{ option.description }}</small></span>
                  </label>
                  <input v-model="question.text" type="text" data-testid="cli-question-text" maxlength="1000"
                    :aria-label="question.question + ' · 自填回答'"
                    :placeholder="question.options.length ? '或自行填写，替代以上选项' : '请输入回答'"
                    @input="$event.target.value.trim() && (question.selected = [])">
                </fieldset>
              </div>
              <p v-if="active.permission.error" role="alert">{{ active.permission.error }}</p>
              <p v-if="active.permission.sent" role="status">已答复，等待本机更新…</p>
              <footer v-else>
                <button type="button" :data-testid="active.permission.questions ? 'cli-skip' : 'cli-deny'"
                  :disabled="active.stopping || active.permission.busy"
                  @click="reply(active, active.permission, false)">{{ active.permission.questions ? '跳过' : '拒绝' }}</button>
                <button type="button" :data-testid="active.permission.questions ? 'cli-answer' : 'cli-allow'" class="primary"
                  :disabled="readonly || active.stopping || active.permission.busy || !readyToReply(active.permission)"
                  @click="reply(active, active.permission, true)">{{ active.permission.questions ? '提交回答' : '允许本次' }}</button>
              </footer>
            </section>
            <template v-if="active.state === 'done'">
              <section v-if="active.reportFormat === 'html'" class="cliHtmlFile" role="status">
                <i class="el-icon-document" aria-hidden="true"></i>
                <div>
                  <strong>{{ active.attachmentName }}</strong>
                  <p>{{ active.published ? '附件已挂载到原 D 节点' : active.publishing ? '正在挂载附件…' : '附件待挂载' }}</p>
                </div>
                <a v-if="htmlDownload" :href="htmlDownload" :download="active.attachmentName" data-testid="cli-html-download">
                  下载 HTML
                </a>
              </section>
              <textarea v-else-if="!active.published || active.text" :key="active.key" v-model="active.text" data-testid="cli-draft" aria-label="结果预览"
                :readonly="active.autoAttach || active.publishing || active.published" spellcheck="false"></textarea>
              <p v-if="active.autoAttach && active.reportFormat !== 'html'" role="status" class="cliAttachment">
                <i class="el-icon-paperclip" aria-hidden="true"></i>
                {{ active.published ? '附件已挂载到原 D 节点' : active.publishing ? '正在挂载附件' : '附件待挂载' }}
                · {{ active.attachmentName }}
              </p>
              <p v-else-if="!active.autoAttach">{{ active.published ? '已写入原节点。' : active.workbuddy ? '确认仅用于把结果写进导图。已执行的外部操作即时生效。' : '确认写入后，导图成员可见。' }}</p>
              <p v-if="active.reportWarning">{{ active.reportWarning }}</p>
            </template>
            <template v-else-if="running(active) || (active.state === 'interrupted' && active.text)">
              <p v-if="active.reportFormat === 'html'">仅处理当前 D 分支。完成后自动挂载 HTML 原文件，导图成员可见。</p>
              <p v-else-if="active.autoAttach">仅处理当前 D 分支。完成后自动挂载一份{{ active.reportFile ? '报告原件或运行结果' : '运行结果（Markdown）' }}，导图成员可见。</p>
              <pre v-if="!activity || active.text" :key="active.key" ref="stream" class="cliStream" data-testid="cli-stream"
                aria-label="运行输出" tabindex="0" @scroll="trackScroll">{{ active.text || progressHint }}<span
                  v-if="running(active)" class="cliCaret" aria-hidden="true"></span></pre>
              <p v-if="active.legacy">本机服务仅返回最终结果。可通过 Skill 更新本机 CLI 以启用实时输出。</p>
              <p v-else-if="!active.workbuddy">本机服务仅支持生成文字。可通过 Skill 更新本机 CLI 以启用 WorkBuddy 工具。</p>
              <p v-else-if="!active.interactions">可通过 Skill 更新本机 CLI，以查看执行记录和回答 CLI 提问。</p>
            </template>
            <footer>
              <button v-if="active.state === 'interrupted' && !retryConnect" type="button" :disabled="busy" @click="recheckTask(active)">重新查询</button>
              <button v-if="active.id && (running(active) || active.state === 'interrupted')"
                type="button" data-testid="cli-stop" :disabled="active.stopping" @click="stop(active)">停止任务</button>
              <button v-if="active.state === 'done' && active.text && active.reportFormat !== 'html'" type="button" @click="copy(active.text)">复制结果</button>
              <button v-if="active.state === 'done' && !active.published && !active.pendingMount" type="button" class="primary"
                data-testid="cli-publish" :disabled="readonly || active.publishing || !active.text.trim()"
                @click="write(active)">{{ active.autoAttach ? (active.publishing ? '挂载中…' : '重试挂载附件') : (active.publishing ? '写入中…' : '确认写入导图') }}</button>
            </footer>
          </template>
          <div v-if="cwd" class="cliConnection">
            <span :title="cwd"><i class="el-icon-folder-opened" aria-hidden="true"></i> {{ cwd }}</span>
            <button v-if="deviceTrusted" type="button" class="inline" data-testid="cli-forget"
              :disabled="busy || count > 0 || qrPending || tasks.some(item => item.publishing)"
              @click="forgetDevice">取消信任</button>
            <button v-else type="button" class="inline" @click="beginPairing()">重新配对</button>
          </div>
          <p v-if="deviceTrusted" class="cliTrusted">
            <span><i class="el-icon-circle-check" aria-hidden="true"></i> 已记住这台电脑 · 本人账号自动连接</span>
            <button v-if="canShowPairCode" type="button" class="inline" data-testid="cli-show-pair-code"
              :aria-expanded="String(!!visiblePairCode)" :disabled="busy || loadingPairCode" @click="togglePairCode">
              {{ loadingPairCode ? '正在验证…' : visiblePairCode ? '隐藏配对码' : '显示配对码' }}
            </button>
          </p>
          <p v-else-if="deviceNotice">{{ deviceNotice }}</p>
          <section v-if="visiblePairCode && canShowPairCode" class="cliPairCode" aria-label="本机配对码">
            <div>
              <code data-testid="cli-pair-code" dir="ltr" translate="no">{{ visiblePairCode }}</code>
              <button type="button" class="inline" data-testid="cli-copy-pair-code" aria-label="复制配对码"
                @click="copy(visiblePairCode)"><i class="el-icon-document-copy" aria-hidden="true"></i> 复制</button>
            </div>
            <p>在本机另一浏览器登录同一账号，勾选「记住这台电脑」后配对。配对成功后可自动连接。</p>
            <p>仅限本人使用。5 分钟内有效，使用一次或重新获取后失效。</p>
          </section>
          <section v-if="wecomQr" ref="qrArea" class="cliBotAuth" data-testid="cli-wecom-auth" aria-label="企微机器人授权">
            <div v-if="canCheckWecom">
              <strong role="status" data-testid="cli-wecom-state">{{ wecomLabel }}</strong>
              <button class="inline" type="button" :disabled="qrPending || wecomState === 'checking'" @click="refreshWecomState">刷新状态</button>
            </div>
            <div>
              <strong v-if="qrPending">企微机器人扫码授权</strong>
              <button v-else-if="wecomState !== 'checking'" type="button" data-testid="cli-wecom-start"
                :class="{inline: wecomState === 'authorized'}" @click="startWecomAuth">
                {{ wecomState === 'authorized' ? '更换机器人' : '企微机器人扫码授权' }}
              </button>
              <button v-if="qrPending" type="button" data-testid="cli-wecom-cancel"
                :disabled="qrState === 'cancelling'" @click="clearWecomAuth('cancelling')">取消</button>
            </div>
            <p v-if="!qrPending && wecomState === 'authorized'">已使用本机授权，无需重复扫码。文档访问权限由表主设置。</p>
            <p v-else-if="wecomState === 'unknown' && !qrPending">请先刷新状态。检查失败不代表需要重新授权。</p>
            <p v-else-if="wecomState !== 'checking'">请用自己的企业微信扫码。扫码换绑会改变本机使用的机器人，不能替代加入文档。</p>
            <p v-if="qrState" role="status" data-testid="cli-wecom-status">{{ qrMessage }}</p>
            <img v-if="qrImage" :src="qrImage" data-testid="cli-wecom-qr" alt="请使用企业微信扫码授权机器人"
              width="196" height="196" @load="$refs.qrArea.scrollIntoView({ block: 'nearest' })"
              @error="clearWecomAuth('failed')" />
          </section>
        </template>
      </div>
    </div>
  </aside>
</template>

<script>
import { getCurrentUser, onAuthUserChange, verifyCliAccount } from '@/utils/auth'
import { nodeAttachmentContentUrl } from '@/utils/nodeAttachmentApi'
import {
  createCliClient, isCliToolOutput, loadPairing, savePairing, beginCliSetup,
  canRememberCli, rememberCliDevice, restoreCliDevice, forgetCliDevice,
  isCliBrowserCode, addCliBrowser, requestCliPairCode
} from '@/utils/workbuddyCliClient'
import { recentCliTasks, saveCliTask, forgetCliTasks, withCliAttachmentLock } from '@/utils/workbuddyCliTasks'

function currentId() {
  const user = getCurrentUser()
  if (user && user.id != null) return String(user.id)
  return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname) ? 'local' : ''
}

async function confirmCliAccount(owner) {
  if (!(await verifyCliAccount(owner))) throw new Error('无法确认当前 WCPD 账号，请检查登录状态后重试。')
}

const OUTPUT_KEY = 'wcpd:cli-d-output:'
const LATE_RECEIPT = 'wcpd:cli-late-receipt'
const SILENCE_MS = 45000

function resultFileName(title) {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' +
    pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds())
  // Windows 文件名必须过滤全部 ASCII 控制字符。
  // eslint-disable-next-line no-control-regex
  const name = String(title || 'D').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim()
  return Array.from(name).slice(0, 42).join('') + '_运行结果_' + stamp + '.md'
}

// 企微「去加入」带有临时访问参数。保留面板中的入口，避免它跟随自动归档进入共享导图。
function sharedResult(text) {
  return text.replace(/https:\/\/doc\.weixin\.qq\.com\/[^\s"'<>，。；（）)]+/gi, url =>
    /[?&](?:amp;)?scode=/i.test(url) ? url.split('?')[0] : url)
}

// 问题和选项按原顺序保存，回答只回传选项下标或用户填写的文字。
function questionDrafts(request) {
  const questions = request.questions
  if (request.tool !== 'AskUserQuestion' || !Array.isArray(questions) || !questions.length) return null
  return questions.map(item => ({
    header: typeof item.header === 'string' ? item.header : '',
    question: item.question,
    options: Array.isArray(item.options) ? item.options.map(({ label, description }) => ({ label, description })) : [],
    multiSelect: item.multiSelect === true,
    selected: [], text: ''
  }))
}

export default {
  props: {
    room: String,
    mapReady: { type: Boolean, default: true },
    readonly: Boolean,
    dark: Boolean,
    publish: { type: Function, required: true }
  },
  data() {
    return {
      visible: false, probing: false, pairing: false, token: '', error: '', busy: false, cwd: '',
      setupState: '',
      minimized: false, streaming: false, workbuddy: false, interactions: false,
      deviceAvailable: canRememberCli(), remember: canRememberCli(), deviceTrusted: false, deviceNotice: '', retryConnect: false,
      browserPairing: false, visiblePairCode: '', loadingPairCode: false,
      canCheckWecom: false, wecomState: '',
      wecomQr: false, qrState: '', qrImage: '', reportFile: false,
      htmlReport: false, outputFormat: 'html', outputRequirements: '', storageError: false,
      tasks: [], selected: '', pending: null, now: Date.now(), taskStorageError: false,
      labels: { preparing: '准备中', queued: '已排队', running: '运行中', done: '已完成',
        interrupted: '连接中断', failed: '执行失败', stopped: '已停止', expired: '已过期' }
    }
  },
  computed: {
    canQuickConnect() {
      return this.deviceAvailable && window.location.protocol === 'https:' && !!getCurrentUser()
    },
    active() { return this.tasks.find(item => item.key === this.selected) || this.tasks[0] },
    htmlDownload() {
      const task = this.active
      if (!task || task.reportFormat !== 'html' || !task.published || !task.attachmentId || task.room !== this.room) return ''
      return nodeAttachmentContentUrl(task.room, task.attachmentId, { download: true })
    },
    activity() { return this.active && this.active.activity },
    qrPending() { return ['starting', 'waiting', 'cancelling'].includes(this.qrState) },
    wecomLabel() {
      return {
        checking: '正在检查本机企微授权…', authorized: '企微机器人已授权',
        unauthorized: '企微机器人未授权'
      }[this.wecomState] || '暂时无法确认企微授权状态'
    },
    qrMessage() {
      return {
        starting: '正在获取授权二维码…', waiting: '请用企业微信扫码，并在手机上确认授权。',
        authorized: '企微机器人授权成功。', expired: '二维码已过期，请重新发起授权。',
        failed: '未能完成授权，请检查本机连接后重试。',
        cancelling: '正在取消授权…', cancelled: '已取消本次扫码授权。'
      }[this.qrState]
    },
    joinLinks() {
      const links = this.activity && this.activity.joinLinks
      if (!Array.isArray(links)) return []
      // 仅允许企微文档入口。此处不把 CLI 原文变成 HTML，也不自动打开链接。
      const documentLink = /^https:\/\/doc\.weixin\.qq\.com\/(?:sheet|smartsheet|doc|smartpage)\/[\w-]+(?:\?(?:scode|tab|subId|viewId)=[\w.~-]+(?:&(?:scode|tab|subId|viewId)=[\w.~-]+)*)?$/
      return [...new Set(links.filter(url => typeof url === 'string' && url.length <= 2048 && documentLink.test(url)))].slice(0, 8)
    },
    ticking() { return !!(this.visible && !this.minimized && this.activity && this.active.state === 'running') },
    idleMessage() {
      if (!this.ticking || this.active.permission || this.now - this.activity.updatedAt < SILENCE_MS) return ''
      if (this.active.checkFailed) return '暂时无法核实本机任务状态，正在自动重查。请勿重复运行。'
      if (this.now - this.activity.heartbeatAt < SILENCE_MS) return '刚收到 CLI 心跳，尚无新的执行结果。'
      if (this.now - this.active.checkedAt > SILENCE_MS) return '正在核实本机任务状态…'
      if (this.activity.phase === 'model') return '已确认本机任务仍在运行，等待模型返回下一条消息。'
      if (this.activity.phase === 'reasoning') return '已确认本机任务仍在运行，模型尚未返回新的内容。'
      return '已确认本机任务仍在运行，等待新的执行结果。'
    },
    showRecent() {
      return !this.active.permission && ['running', 'failed', 'interrupted', 'stopped'].includes(this.active.state)
    },
    visibleSteps() {
      const steps = this.activity.steps
      if (this.active.expanded) return steps
      if (!this.showRecent) return []
      // 保留较早启动、仍在等待返回的并行工具。
      const pending = steps.filter(step => step.state === 'running').slice(-3)
      if (pending.length === 3) return pending
      const last = steps.filter(step => step.state !== 'running').slice(pending.length - 3)
      return last.concat(pending).sort((a, b) => a.seq - b.seq)
    },
    phaseLabel() {
      if (this.active.permission) return this.active.permission.sent ? '已答复' : this.stateLabel(this.active)
      if (this.active.state !== 'running') return '执行记录'
      const steps = this.activity.steps
      if (this.activity.phase === 'tool' && steps.length) {
        const pending = steps.filter(step => step.state === 'running')
        if (pending.length > 1) return pending.length + ' 次工具调用进行中'
        if (pending.length === 1) return pending[0].preparing ? '正在准备工具参数' : '正在执行工具'
      }
      return {
        starting: '正在启动 CodeBuddy', model: '等待模型响应', reasoning: '模型推理中', tool: '等待工具返回',
        reply: '正在生成回答', compacting: '正在整理上下文', finishing: '正在接收结果'
      }[this.activity.phase] || '等待 CLI 返回'
    },
    approvalCount() { return this.tasks.filter(this.waiting).length },
    waitingSummary() {
      const questions = this.tasks.filter(item => this.waiting(item) && item.permission.questions).length
      const approvals = this.approvalCount - questions
      return [questions && questions + ' 个任务待回答', approvals && approvals + ' 个任务待审批'].filter(Boolean).join(' · ')
    },
    progressHint() {
      if (this.active.progress) return this.active.progress
      if (this.waiting(this.active)) return this.active.permission.questions ? '等待你的回答…' : '等待你确认本次操作…'
      if (this.active.state === 'preparing') return '正在整理节点和挂载资料…'
      if (this.active.state === 'queued') return '正在排队，等待本机 CLI 空闲…'
      return '任务已提交，等待模型输出…'
    },
    cliConnected() { return !!this.cwd && !this.retryConnect },
    canShowPairCode() {
      return this.deviceTrusted && this.cliConnected && this.visible && !this.minimized && !this.pairing && !this.probing
    },
    count() { return this.tasks.filter(this.running).length }
  },
  watch: {
    canShowPairCode(value) { if (!value) this.hidePairCode() },
    mapReady() { this.mountPending() },
    readonly() { this.mountPending() },
    ticking(value) {
      clearInterval(this._clock)
      if (value) {
        this.now = Date.now()
        this._clock = setInterval(() => { this.now = Date.now() }, 1000)
      }
    },
    approvalCount: { immediate: true, handler(value) { this.$emit('approvals', value) } },
    count: { immediate: true, handler(value) { this.$emit('count', value) } },
    cliConnected: { immediate: true, handler(value) { this.$emit('connection', value) } },
    selected() { this.followOutput() }
  },
  created() {
    this._owner = currentId()
    this.loadOutputSettings()
    this._client = null
    this._epoch = 0
    this._timers = new Map()
    this._readers = new Map()
    this._unsubscribe = onAuthUserChange(() => {
      if (this._owner === currentId()) return
      savePairing(this._owner, '')
      this.reset()
      this._owner = currentId()
      this.loadOutputSettings()
      this.restoreTasks()
    })
  },
  mounted() {
    window.addEventListener(LATE_RECEIPT, this.restoreTasks)
    window.addEventListener('visibilitychange', this.hidePairCode)
    window.addEventListener('pagehide', this.hidePairCode)
    this.restoreTasks()
  },
  beforeDestroy() {
    window.removeEventListener(LATE_RECEIPT, this.restoreTasks)
    window.removeEventListener('visibilitychange', this.hidePairCode)
    window.removeEventListener('pagehide', this.hidePairCode)
    clearInterval(this._clock)
    this._unsubscribe()
    this.reset()
  },
  methods: {
    // 离开导图仅断开监听。回来按账号和导图找回原编号，绝不重放 prompt。
    restoreTasks() {
      const records = recentCliTasks(this._owner, this.room)
        .filter(item => !this.tasks.some(task => task.key === item.key || task.id === item.id))
      if (!records.length) return
      const restored = records.map(item => ({
        ...this.newTask(item), key: item.key, id: item.id, createdAt: item.createdAt,
        restored: true, legacy: item.legacy, workbuddy: item.workbuddy, interactions: item.interactions,
        reportFile: item.reportFile, reportFormat: item.reportFormat, containerUid: item.containerUid,
        state: item.published ? 'done' : 'interrupted', published: item.published,
        attachmentId: item.attachmentId, attachmentName: item.attachmentName
      }))
      this.tasks.unshift(...restored)
      const pending = restored.find(task => !task.published)
      if (!this.selected) this.selected = (pending || this.tasks[0]).key
      if (!pending) return
      if (!this.visible) this.visible = this.minimized = true
      if (this._client) {
        for (const task of restored) {
          if (!task.published) this.recheckTask(task)
        }
      } else if (!this.pairing) {
        this.connect('', null, true)
      }
    },
    rememberTask(task) {
      if (this._owner && task.id && task.room && this.owns(task)) {
        this.taskStorageError = !saveCliTask(this._owner, task)
      }
    },
    recheckTask(task) {
      if (!this._client) return this.connect('', null)
      task.error = ''
      return this.watchTask(task)
    },
    mountPending() {
      if (!this.mapReady) return
      for (const task of this.tasks) {
        if (task.pendingMount && this.owns(task)) {
          task.pendingMount = false
          if (this.readonly) task.error = '已失去编辑权限，恢复后可重试挂载附件。'
          else this.write(task)
        }
      }
    },
    loadOutputSettings() {
      this.outputFormat = 'html'
      this.outputRequirements = ''
      this.storageError = false
      if (!this._owner) return
      try {
        const saved = JSON.parse(localStorage.getItem(OUTPUT_KEY + this._owner) || '{}')
        if (saved.format === 'auto') this.outputFormat = 'auto'
        if (typeof saved.requirements === 'string') this.outputRequirements = saved.requirements.slice(0, 1000)
      } catch (err) { this.storageError = true }
    },
    saveOutputSettings() {
      if (!this._owner || this._owner !== currentId()) return
      try {
        localStorage.setItem(OUTPUT_KEY + this._owner, JSON.stringify({
          format: this.outputFormat, requirements: this.outputRequirements
        }))
        this.storageError = false
      } catch (err) { this.storageError = true }
    },
    duration(item) {
      const sec = Math.max(0, Math.floor(((item.finishedAt || this.now) - item.startedAt) / 1000))
      if (item.finishedAt && sec === 0) return '不足 1 秒'
      if (sec < 60) return sec + ' 秒'
      return Math.floor(sec / 60) + ' 分' + (sec % 60 ? ' ' + sec % 60 + ' 秒' : '')
    },
    stepIcon(step) {
      const icons = { done: 'circle-check', failed: 'circle-close', stopped: 'remove-outline', running: 'loading' }
      return 'el-icon-' + (icons[step.state] || 'question')
    },
    stepLabel(step) {
      if (step.state === 'running') return step.preparing ? '准备中' : '执行中'
      return { done: '已完成', failed: '失败', stopped: '已停止' }[step.state] || '未收到结果'
    },
    reset() {
      this.hidePairCode()
      this.stopSetup()
      this.clearWecomAuth()
      this.wecomQr = false
      this.reportFile = false
      this.htmlReport = false
      this._epoch++
      this._timers.forEach(clearTimeout)
      this._timers.clear()
      this._readers.forEach(controller => controller.abort())
      this._readers.clear()
      this._client = null
      this.tasks = []
      this.selected = ''
      this.taskStorageError = false
      this.remember = this.deviceAvailable
      this.deviceTrusted = this.canCheckWecom = false
      this.browserPairing = false
      this.retryConnect = false
      this.deviceNotice = this.wecomState = ''
      this.visible = this.probing = this.pairing = this.busy = false
      this.minimized = this.streaming = this.workbuddy = this.interactions = false
      this.token = this.error = this.cwd = ''
      this.pending = null
    },
    valid(epoch) {
      return epoch === this._epoch && this._owner && this._owner === currentId() && !this._isDestroyed
    },
    owns(task) { return !!this.valid(task.epoch) && this.tasks.includes(task) },
    running(task) { return ['preparing', 'queued', 'running'].includes(task.state) },
    waiting(task) { return task.state === 'running' && task.permission && !task.permission.sent },
    stateLabel(task) {
      if (task.autoAttach && task.state === 'done') {
        return task.published ? '已挂载' : task.publishing ? '挂载中' : '待挂载'
      }
      if (!this.waiting(task)) return this.labels[task.state]
      return task.permission.questions ? '待回答' : '待审批'
    },
    trackScroll(event) {
      const el = event.target
      this._paused = el.scrollHeight - el.scrollTop - el.clientHeight > 24
    },
    followOutput() {
      this._paused = false
      this.scrollToLatest()
    },
    scrollToLatest() {
      this.$nextTick(() => {
        const el = this.$refs.stream
        if (el && !this._paused) el.scrollTop = el.scrollHeight
      })
    },
    onDockClick(event) {
      if (this.pairing && !this.minimized && event.target === event.currentTarget) this.dismiss()
    },
    expand() {
      this.visible = true
      this.minimized = false
      this.followOutput()
    },
    dismiss() {
      this.clearWecomAuth()
      this.visible = false
      this.probing = false
      this.closePanel()
    },
    open() {
      if (!this._owner) return this.$message.warning('请先登录 WCPD 再配对本机 CLI')
      this.restoreTasks()
      if (this.approvalCount && !this.waiting(this.active)) this.selected = this.tasks.find(this.waiting).key
      const willConnect = !this.pairing && !this.count && !this.qrPending && (!this.tasks.length ||
          this.tasks.some(item => item.state === 'interrupted' && !this._readers.has(item.key)) || this.deviceTrusted)
      this.probing = willConnect && !this._client && !this.tasks.length
      this.expand()
      if (willConnect) return this.connect('', null)
    },
    closePanel() {
      this.hidePairCode()
      this.stopSetup()
      this.pairing = false
      this.token = ''
      this.pending = null
      this.retryConnect = false
      this.error = ''
    },
    beginPairing(request = null) {
      this.stopSetup()
      this.clearWecomAuth()
      if (!this._client) this.wecomQr = false
      this.pending = request
      this.retryConnect = false
      this.minimized = false
      this.probing = false
      this.pairing = this.visible = true
      this.token = this.error = ''
      this.$nextTick(() => {
        if (this.$refs.pairToken) this.$refs.pairToken.focus()
      })
    },
    async pair() {
      if (isCliBrowserCode(this.token) && !this.remember) {
        this.error = this.deviceAvailable ? '请勾选「记住这台电脑」后再添加此浏览器。' : '请在支持安全存储的 HTTPS 浏览器中添加设备。'
        return
      }
      if (this.token && !this.setupState) await this.connect(this.token, this.pending)
    },
    hidePairCode() {
      clearTimeout(this._pairCodeTimer)
      this._pairCodeRequest = null
      this.visiblePairCode = ''
      this.loadingPairCode = false
    },
    async togglePairCode() {
      if (this.visiblePairCode) return this.hidePairCode()
      if (!this.canShowPairCode || !this._client || this.busy || this.loadingPairCode) return
      if (!this.browserPairing) return this.$message.warning('请更新并重启本机 CLI 后再添加浏览器，原有信任可保留。')
      const epoch = this._epoch
      const owner = this._owner
      const request = this._pairCodeRequest = {}
      const current = () => this._pairCodeRequest === request && this.valid(epoch) && this.canShowPairCode && !!this._client
      this.loadingPairCode = true
      try {
        const code = await requestCliPairCode(owner, current, () => confirmCliAccount(owner))
        if (!current()) return
        if (!code) throw new Error('未找到此浏览器的信任记录，请重新配对。')
        this.visiblePairCode = code
        this._pairCodeTimer = setTimeout(this.hidePairCode, 30000)
      } catch (err) {
        if (current()) this.$message.error(err.message)
      } finally {
        if (this._pairCodeRequest === request) this.loadingPairCode = false
      }
    },
    stopSetup() {
      const attempt = this._setupAttempt
      this._setupAttempt = null
      this.setupState = ''
      if (!attempt) return
      clearTimeout(attempt.timer)
      if (attempt.session) attempt.session.cancel()
    },
    async copySetupPrompt(ready) {
      const attempt = this._setupAttempt
      if (!attempt) return
      const text = session => {
        if (!session || this._setupAttempt !== attempt || Date.now() >= session.deadline) throw new Error()
        return session.prompt
      }
      try {
        // Safari 需要在点击事件内开始剪贴板操作，内容等本次授权签发后再提供。
        if (ready && typeof ClipboardItem === 'function' && navigator.clipboard.write) {
          const blob = ready.then(session => new Blob([text(session)], { type: 'text/plain' }))
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
        } else {
          await navigator.clipboard.writeText(text(ready ? await ready : attempt.session))
        }
        if (this._setupAttempt === attempt) this.$message.success('已复制。请粘贴到本机 WorkBuddy，保持本页打开。')
      } catch (err) {
        if (this._setupAttempt === attempt) this.error = '复制未完成，请允许剪贴板访问后再次点击「复制给 WorkBuddy」。'
      }
    },
    async startSetup(copyOnly = false) {
      if (this.busy || this._setupAttempt || !this.canQuickConnect || !this.remember) return
      const owner = this._owner
      const epoch = this._epoch
      const attempt = this._setupAttempt = {}
      const current = () => this.valid(epoch) && this.visible && this.pairing && this._setupAttempt === attempt
      this.token = this.error = ''
      this.setupState = 'preparing'
      try {
        const ready = beginCliSetup(owner, current, () => verifyCliAccount(owner))
        if (copyOnly) this.copySetupPrompt(ready)
        const session = await ready
        if (!session || !current()) return
        attempt.session = session
        this.setupState = 'waiting'
        if (!copyOnly) {
          const url = new URL('workbuddy://task')
          url.searchParams.set('action', 'start')
          url.searchParams.set('prompt', session.prompt)
          try { window.location.assign(url.href) } catch (err) { /* 可使用同一份提示手动打开 WorkBuddy */ }
        }
        const check = async () => {
          if (!current()) return
          if (Date.now() >= session.deadline) {
            this.stopSetup()
            this.error = '连接授权已过期，请重新连接。'
            return
          }
          try {
            const token = await session.tryConnect()
            if (!current()) return
            if (token) {
              // 自动连接只完成设备认证，不能代替用户提交等待中的节点。
              await this.connect('', null, false, { token, current })
              if (current()) this.stopSetup()
              return
            }
            attempt.timer = setTimeout(check, 3000)
          } catch (err) {
            if (!current()) return
            this.stopSetup()
            this.error = err.message
          }
        }
        attempt.timer = setTimeout(check, 1500)
      } catch (err) {
        if (!current()) return
        this.stopSetup()
        this.error = err.message
      }
    },
    async forgetDevice() {
      if (!this.deviceTrusted || this.busy || !this._client || this.count || this.qrPending) return
      if (!window.confirm('将取消此浏览器的信任并清空本面板的任务记录。其他已记住的浏览器和企微机器人授权不受影响。若这是最后一个浏览器，本机 CLI 将停止。')) return
      this.hidePairCode()
      const epoch = this._epoch
      this.busy = true
      try {
        await forgetCliDevice(this._owner, this._client)
        if (!this.valid(epoch)) return
        forgetCliTasks(this._owner)
        this.reset()
        this.beginPairing()
      } catch (err) {
        if (this.valid(epoch)) this.error = err.message
      } finally {
        if (this.valid(epoch)) this.busy = false
      }
    },
    async refreshWecomState() {
      if (!this.canCheckWecom || !this._client || this.qrPending) return
      const client = this._client
      const epoch = this._epoch
      const check = {}
      this._wecomCheck = check
      this.wecomState = 'checking'
      let state = 'unknown'
      try {
        const result = await client.wecomState()
        if (['authorized', 'unauthorized'].includes(result.state)) state = result.state
      } catch (err) { /* 连接异常不能判定企微授权已失效。 */ }
      if (this.valid(epoch) && this._wecomCheck === check && this._client === client) this.wecomState = state
    },
    startWecomAuth() {
      if (!this.wecomQr || !this._client || !this.valid(this._epoch) || this.qrPending) return
      if (this.wecomState === 'checking') return
      if (this.wecomState === 'authorized' && !window.confirm('本机企微已经授权。继续扫码可能更换当前机器人，确定要更换吗？')) return
      this.qrState = 'starting'
      // 仅点击后请求。捕获本次配对的客户端，换账号时仍能取消原有会话。
      const run = { client: this._client, epoch: this._epoch, start: this._client.startWecomAuth() }
      this._qrRun = run
      this.refreshWecomAuth(run)
    },
    async refreshWecomAuth(run) {
      if (run !== this._qrRun || !this.valid(run.epoch)) return
      try {
        let result
        if (run.id) {
          run.poll = new AbortController()
          result = await run.client.wecomAuthStatus(run.id, run.poll)
        } else {
          result = await run.start
        }
        if (run !== this._qrRun || !this.valid(run.epoch)) return
        const { id, state, qr } = result
        if (!id || typeof id !== 'string' || (run.id && run.id !== id)) throw new Error()
        run.id = id
        if (state === 'waiting' && (typeof qr !== 'string' ||
            !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(qr))) throw new Error()
        this.qrImage = state === 'waiting' ? qr : ''
        this.qrState = ['starting', 'waiting', 'authorized', 'failed', 'expired', 'cancelled'].includes(state)
          ? state : 'failed'
        if (this.qrPending) run.timer = setTimeout(() => this.refreshWecomAuth(run), 1500)
        else {
          this._qrRun = null
          this.refreshWecomState()
        }
      } catch (err) {
        if (run === this._qrRun) this.clearWecomAuth('failed')
      }
    },
    async clearWecomAuth(state = '') {
      const run = this._qrRun
      this._qrRun = null
      this.qrImage = ''
      this.qrState = state
      if (!run) return
      clearTimeout(run.timer)
      if (run.poll) run.poll.abort()
      // 首次请求可能还没返回编号，等到编号后再取消，避免遗留二维码。
      let outcome = 'failed'
      try {
        const id = run.id || (await run.start).id
        if (typeof id === 'string' && id) {
          const result = await run.client.cancelWecomAuth(id)
          if (['cancelled', 'authorized', 'expired'].includes(result.state)) outcome = result.state
        }
      } catch (err) { /* 取消未确认时不显示成功提示。 */ }
      if (this.valid(run.epoch) && this.qrState === 'cancelling' && !this._qrRun) {
        this.qrState = outcome
        this.refreshWecomState()
      }
    },
    async run(request) {
      if (!this._owner) return this.$message.warning('请先登录 WCPD 再运行')
      const existing = this.tasks.find(item => item.nodeUid === request.nodeUid &&
        (this.running(item) || item.publishing || item.pendingMount || item.state === 'interrupted'))
      if (existing) {
        this.selected = existing.key
        return this.open()
      }
      if (this.busy || this.readonly) return
      this.probing = !this._client
      this.expand()
      this.closePanel()
      return this.connect('', request)
    },
    retryConnection() {
      return this.connect('', this.pending)
    },
    async connect(token, request, restoring = false, setup = null) {
      if (this.busy || !this._owner) return
      this.hidePairCode()
      const epoch = this._epoch
      const owner = this._owner
      const current = () => this.valid(epoch) && (restoring || this.visible) && (!setup || setup.current())
      const verify = () => confirmCliAccount(owner)
      const manual = !!token
      const addingBrowser = manual && isCliBrowserCode(token)
      const remember = manual && this.remember && !addingBrowser
      this.busy = true
      this.retryConnect = false
      this.error = ''
      try {
        if (addingBrowser) {
          await verify()
          if (!current()) return
          token = await addCliBrowser(owner, token, current)
          if (!current()) return
          if (!token) throw new Error('未能验证此浏览器，请重新获取配对码。')
        }
        // 在提交前确认服务仍有效。重启后用当前账号的设备私钥恢复，绝不重放已提交的任务。
        let client = setup ? createCliClient(owner, setup.token) : manual ? null : this._client
        let trusted = addingBrowser || !!setup || (!!client && this.deviceTrusted)
        if (!manual && !client) token = loadPairing(owner)
        if (!client && token) client = createCliClient(owner, token)
        let health
        if (client) {
          try {
            if (!addingBrowser && (trusted || (remember && getCurrentUser()))) await verify()
            if (!current()) return
            health = await client.health()
          } catch (err) {
            if (!current()) return
            if (manual || setup || ![401, 403].includes(err.status)) throw err
            savePairing(owner, '')
            this._client = client = null
            this.deviceTrusted = trusted = false
          }
        }
        if (!current()) return
        if (!client) {
          token = await restoreCliDevice(owner, current, verify)
          if (!current()) return
          if (!token) {
            if (restoring) throw new Error('请连接原来的本机 CLI 找回任务，不会重新运行。')
            return this.beginPairing(request)
          }
          client = createCliClient(owner, token)
          health = await client.health()
          trusted = true
        }
        if (!current()) return
        if (!health.ok) throw new Error('本机服务未就绪')
        if (remember && health.devicePairing && getCurrentUser()) {
          try {
            trusted = await rememberCliDevice(owner, client, current)
          } catch (err) {
            if (err.status) throw err
            trusted = false
          }
        }
        if (!current()) return
        const wasConnected = this._client === client
        this._client = client
        this.deviceTrusted = trusted
        this.browserPairing = health.browserPairing === true
        this.deviceNotice = trusted || !this.remember ? '' : health.devicePairing
          ? '本次仅临时配对，请检查浏览器存储权限。'
          : '当前 CLI 仅支持临时配对。可通过 Skill 更新本机 CLI。'
        this.streaming = health.streaming === true
        this.workbuddy = health.workbuddy === true
        this.interactions = this.workbuddy && health.interactions === true
        this.wecomQr = health.wecomQr === true
        this.canCheckWecom = this.wecomQr && health.wecomStatus === true
        if (!this.canCheckWecom) this.wecomState = ''
        this.reportFile = this.workbuddy && health.reportFile === true
        this.htmlReport = this.reportFile && health.htmlReport === true
        this.cwd = health.cwd
        if (trusted || token) savePairing(owner, trusted ? '' : token)
        this.closePanel()
        if (setup) this.$message.success('已自动配对到当前 WCPD 账号。')
        for (const task of this.tasks) {
          if (task.state === 'interrupted' && task.id && !this._readers.has(task.key)) this.recheckTask(task)
        }
        if (!wasConnected || !request || this.wecomState !== 'authorized') this.refreshWecomState()
        if (request && !this.readonly) await this.start(request)
      } catch (err) {
        if (!current()) return
        if (!restoring && (manual || setup || [401, 403, 404, 409].includes(err.status))) {
          if ([401, 403].includes(err.status)) savePairing(owner, '')
          this.beginPairing(request)
        } else {
          this.pending = request
          this.retryConnect = true
        }
        this.error = err.message
      } finally {
        if (this.valid(epoch)) {
          this.busy = false
          this.probing = false
        }
      }
    },
    newTask(request) {
      return {
        key: Array.from(window.crypto.getRandomValues(new Uint32Array(4))).join('-'),
        id: '', room: this.room, epoch: this._epoch,
        createdAt: Date.now(), restored: false, pendingMount: false,
        nodeUid: request.nodeUid, title: request.title, state: 'preparing',
        autoAttach: !!request.autoAttach, reportFile: !!request.autoAttach && this.reportFile,
        reportFormat: request.autoAttach && this.htmlReport ? this.outputFormat : '',
        report: null, reportWarning: '', attachmentName: '', attachmentId: '',
        text: '', error: '', publishing: false, published: false, stopping: false, containerUid: '',
        legacy: !this.streaming, workbuddy: this.workbuddy, interactions: this.interactions,
        progress: '', permission: null, activity: null, expanded: false, checkedAt: 0, checkFailed: false
      }
    },
    async start(request) {
      const task = this.newTask(request)
      const owner = this._owner
      this.tasks.unshift(task)
      // 运行中的任务和未发布的草稿优先保留。
      if (this.tasks.length > 30) {
        this.tasks = this.tasks.filter((item, i) => i < 30 || !item.published)
      }
      this.selected = task.key
      try {
        const prompt = await request.prepare({
          workbuddy: task.workbuddy, reportFile: task.reportFile, reportFormat: task.reportFormat,
          reportRequirements: task.reportFormat ? this.outputRequirements : ''
        })
        if (!this.owns(task)) return
        if (this.readonly) throw new Error('已失去编辑权限，任务未提交')
        const result = await this._client.submit(task.key, prompt, task.workbuddy, task.interactions, task.reportFile, task.reportFormat)
        if (!result.id) throw new Error('本机服务未返回任务号')
        task.id = result.id
        task.state = result.state === 'queued' ? 'queued' : 'running'
        // 请求在路由切换后才返回时，仍按发起时的账号、房间留存回执。
        if (!this.owns(task)) {
          if (owner === currentId()) {
            saveCliTask(owner, task)
            // 离开又快速返回时，新面板可能已经挂载。
            if (window.dispatchEvent) window.dispatchEvent(new Event(LATE_RECEIPT))
          }
          return
        }
        this.rememberTask(task)
        this.watchTask(task)
      } catch (err) {
        if (!this.owns(task)) return
        task.state = 'failed'
        task.error = err.message
        if (err.status === 401 || err.status === 403) {
          this._client = null
          savePairing(this._owner, '')
          this.beginPairing(request)
          this.error = err.message
        }
      }
    },
    cancelWatch(task) {
      clearTimeout(this._timers.get(task.key))
      this._timers.delete(task.key)
      const reader = this._readers.get(task.key)
      this._readers.delete(task.key)
      if (reader) reader.abort()
    },
    interruptTask(task, err) {
      if (err.status === 404) {
        task.state = 'expired'
        task.error = '本机已找不到此任务，可能已过期或 CLI 已重启。请查看原节点或本机工作目录，未重新运行。'
        if (this._owner) forgetCliTasks(this._owner, task.key)
      } else {
        task.state = 'interrupted'
        task.error = err.message
        if ([401, 403].includes(err.status)) {
          this.hidePairCode()
          this._client = null
          savePairing(this._owner, '')
        }
      }
    },
    async watchTask(task, polling = false) {
      if (!this.owns(task) || !task.id || task.stopping) return
      this.cancelWatch(task)
      // 浏览器对同一地址的 HTTP 连接数有限，预留提交和停止任务所需的连接。
      const live = !polling && !task.legacy && task.state !== 'queued' && this._readers.size < 3
      const controller = new AbortController()
      this._readers.set(task.key, controller)
      const current = () => this.owns(task) && this._readers.get(task.key) === controller
      // 长连接可能既没断开，也没有新帧。只查原任务，查询成功不重置真实进度时间。
      let probe
      const scheduleCheck = (delay = SILENCE_MS) => {
        clearTimeout(this._timers.get(task.key))
        this._timers.set(task.key, setTimeout(async () => {
          if (!current()) return
          const check = new AbortController()
          probe = check
          try {
            const result = await this._client.status(task.id, check)
            if (current() && probe === check) receive(result, true)
          } catch (err) {
            // 请求超时也会触发 abort，只有流已更新或监听已取消才丢弃这次查询。
            if (!current() || probe !== check) return
            probe = null
            if ([401, 403, 404].includes(err.status)) {
              this.cancelWatch(task)
              this.interruptTask(task, err)
              return
            }
            task.checkFailed = true
            scheduleCheck(15000)
          }
        }, delay))
      }
      const receive = (result, checked = false) => {
        if (!current()) return
        // 查询途中如有更新的流式回执，废弃旧查询，防止覆盖已到达的审批或终态。
        if (probe && !checked) probe.abort()
        this.applyStatus(task, result)
        probe = null
        task.checkFailed = false
        if (checked || !live) task.checkedAt = Date.now()
        if (!this.running(task)) return this.cancelWatch(task)
        if (live) {
          const last = task.activity && Math.max(task.activity.updatedAt, task.activity.heartbeatAt || 0, task.checkedAt || 0)
          const elapsed = last && !task.permission ? Math.max(0, Date.now() - last) : 0
          scheduleCheck(Math.max(0, SILENCE_MS - elapsed))
        }
      }
      try {
        if (live) {
          controller.signal.addEventListener('abort', () => { if (probe) probe.abort() }, { once: true })
          scheduleCheck()
          await this._client.stream(task.id, receive, controller)
        } else {
          receive(await this._client.status(task.id, controller))
          if (current()) {
            this._timers.set(task.key, setTimeout(() => this.watchTask(task, polling), 1000))
          }
        }
      } catch (err) {
        if (!current()) return
        // 只查询已提交的任务，禁止流中断时自动重复运行节点。
        if (live) return this.watchTask(task, true)
        this.interruptTask(task, err)
      } finally {
        if (current()) this._readers.delete(task.key)
      }
    },
    applyStatus(task, result) {
      if (result.id !== task.id || !['queued', 'running', 'done', 'failed', 'stopped'].includes(result.state)) {
        throw new Error('任务回执不匹配，请重新查询')
      }
      if (['done', 'failed', 'stopped'].includes(task.state)) return
      // 快照可能重复。只接受本机给出的展示字段，同一审批保留发送状态，避免重复提交。
      const request = task.workbuddy && result.state === 'running' && result.permission
      if (!request || typeof request.id !== 'string' || !request.id ||
          typeof request.tool !== 'string' || !request.tool) {
        task.permission = null
      } else if (!task.permission || task.permission.id !== request.id) {
        task.permission = {
          id: request.id, tool: request.tool,
          questions: task.interactions ? questionDrafts(request) : null,
          detail: typeof request.detail === 'string' ? request.detail : '',
          busy: false, sent: false, error: ''
        }
      }
      const html = task.reportFormat === 'html' && result.state === 'done'
      // 本机返回的原件名称同样不能包含控制字符，拒收而不改名。
      if (html && (!result.report || result.report.type !== 'text/html' ||
          // eslint-disable-next-line no-control-regex
          !/^[^\\/:*?"<>|\x00-\x1f]+\.html$/i.test(result.report.name) || !Number.isSafeInteger(result.report.size) ||
          result.report.size <= 0 || result.report.size > 32 * 1024 * 1024)) {
        task.state = 'failed'
        task.text = ''
        task.error = '本机没有交付有效的 HTML 原文件，未挂载附件。'
        this.rememberTask(task)
        return
      }
      const text = html ? result.report.name : typeof result.text === 'string' ? result.text : ''
      if (task.interactions && result.activity && Array.isArray(result.activity.steps)) {
        task.activity = result.activity
        this.now = Date.now()
      }
      const invalid = isCliToolOutput(text)
      if (result.state === 'done' && (!text.trim() || invalid)) {
        task.state = 'failed'
        task.text = ''
        task.error = invalid
          ? '模型返回了工具调用，未生成可用正文。请先核实操作是否已完成，避免重复执行。'
          : '本机 CLI 没有返回正文。请核实操作是否已完成。'
        this.rememberTask(task)
        return
      }
      task.state = result.state
      task.error = result.error || ''
      task.progress = typeof result.progress === 'string' ? result.progress : ''
      task.text = !invalid && ['running', 'done'].includes(task.state) ? text : ''
      if (!this.running(task)) this.rememberTask(task)
      if (task.autoAttach && task.state === 'done') {
        task.report = task.reportFile && result.report || null
        task.reportWarning = result.reportWarning || ''
        task.attachmentName = task.report ? task.report.name : resultFileName(task.title)
        if (task.restored && !this.mapReady) task.pendingMount = true
        else if (this.readonly) task.error = '已失去编辑权限，恢复后可重试挂载附件。'
        else this.write(task)
      }
      if (task === this.active && this.visible && !this.minimized && this.running(task)) this.scrollToLatest()
    },
    choose(question, index, checked) {
      question.text = ''
      if (!question.multiSelect) question.selected = [index]
      else if (checked) question.selected = [...question.selected, index].sort((a, b) => a - b)
      else question.selected = question.selected.filter(i => i !== index)
    },
    readyToReply(permission) {
      return !permission.questions || permission.questions.every(item =>
        item.text.trim() ? item.text.trim().length <= 1000 : item.selected.length > 0)
    },
    async reply(task, permission, allow) {
      if (!this.owns(task) || task !== this.active || !this.waiting(task) ||
          task.permission !== permission || permission.busy || task.stopping ||
          (allow && (this.readonly || !this.readyToReply(permission)))) return
      permission.busy = true
      permission.error = ''
      try {
        const answers = allow && permission.questions
          ? permission.questions.map(item => item.text.trim() ? { text: item.text.trim() } : { selected: [...item.selected] })
          : undefined
        const response = await this._client.permission(task.id, permission.id, allow, answers)
        if (!response || response.ok !== true) throw new Error()
        // 下一条审批可能比本次 HTTP 回执更早到达，不能改动后来的审批。
        if (this.owns(task) && task.permission === permission) permission.sent = true
      } catch (err) {
        if (this.owns(task) && task.permission === permission) {
          permission.error = '本机未确认答复，请重试或停止任务。'
        }
      } finally {
        permission.busy = false
      }
    },
    async stop(task) {
      if (!this.owns(task) || task.stopping) return
      task.stopping = true
      this.cancelWatch(task)
      try {
        const result = await this._client.stop(task.id)
        if (this.owns(task)) this.applyStatus(task, result)
      } catch (err) {
        if (!this.owns(task)) return
        task.state = 'interrupted'
        task.error = '停止未确认。' + err.message
      } finally {
        task.stopping = false
      }
    },
    async write(task) {
      if (!this.owns(task) || this.readonly || task.state !== 'done' ||
          task.published || task.publishing || !task.text.trim()) return
      if (isCliToolOutput(task.text)) {
        task.error = '请移除工具调用标记后再写入导图。'
        return
      }
      task.publishing = true
      task.error = ''
      try {
        if (task.autoAttach && this._owner && task.key) {
          await withCliAttachmentLock(task, () => this.publishOnce(task))
        } else {
          await this.publishOnce(task)
        }
      } catch (err) {
        task.error = err.message || '写入失败'
      } finally {
        task.publishing = false
      }
    },
    async publishOnce(task) {
      if (!this.owns(task) || this.readonly) return
      if (task.autoAttach && this._owner && task.key) {
        const saved = recentCliTasks(this._owner, task.room).find(item =>
          item.key === task.key && item.id === task.id && item.nodeUid === task.nodeUid && item.published)
        if (saved) {
          task.attachmentId = saved.attachmentId
          task.attachmentName = saved.attachmentName
          task.published = true
          return
        }
      }
      // 挂载失败后保留已取回的原件，重试只重新写入附件，不重新执行 CLI。
      if (task.report && !task._file) {
        try {
          task._file = await this._client.report(task.id, task.report)
        } catch (err) {
          if (err.status !== 404) throw err
          if (task.reportFormat === 'html') throw new Error('HTML 原件已变更或过期，未挂载。请检查本机工作目录中的原文件。')
          task.report = null
          task.attachmentName = resultFileName(task.title)
          task.reportWarning = '本机原件已变更或过期，改为保存运行正文。'
        }
      }
      if (!this.owns(task)) return
      const markdown = task.autoAttach ? sharedResult(task.text.trim()) : task.text.trim()
      task.error = await this.publish(task, markdown, task._file) || ''
      task.published = true
      this.rememberTask(task)
      delete task._file
    },
    async copy(value) {
      try {
        await navigator.clipboard.writeText(value)
        this.$message.success('已复制')
      } catch (err) {
        this.$message.info('请选中文本后手动复制')
      }
    }
  }
}
</script>

<style lang="less">
.wcpdCliDock {
  --cli-line: #dce5e0;
  --cli-text: #17261f;
  --cli-muted: #62736a;
  --cli-accent: #087854;
  --cli-soft: #e8f4ef;
  --cli-bg: #fff;
  --cli-field: #f5f8f6;
  position: fixed;
  z-index: 1050;
  right: 20px;
  bottom: 74px;
  max-width: calc(100vw - 32px);
  width: 424px;
  border: 1px solid var(--cli-line);
  border-radius: 12px;
  box-shadow: 0 8px 28px rgba(22, 46, 35, .13), 0 1px 4px rgba(22, 46, 35, .05);
  color: var(--cli-text);
  font: 14px/1.6 Inter, "PingFang SC", "Microsoft YaHei", sans-serif;
  text-align: left;
  background: var(--cli-bg);
  pointer-events: auto;
  overflow: hidden;
  &.isCompact { width: auto; }
  @media (max-width: 520px) {
    right: 12px;
    bottom: calc(66px + env(safe-area-inset-bottom, 0px));
    max-width: calc(100vw - 24px);
  }
  .cliCompact {
    display: flex;
    align-items: center;
    gap: 10px;
    background: transparent;
    padding: 10px 14px;
    font: inherit;
    color: inherit;
    border: 0;
    cursor: pointer;
    max-width: 100%;
    .cliCompactTitle { max-width: ~"min(180px, 36vw)"; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    i { color: var(--cli-accent); }
    &:hover { background: var(--cli-field); }
  }
  &.cliDark {
    --cli-line: #465063;
    --cli-text: #edf2fb;
    --cli-muted: #b3bfd2;
    --cli-bg: #232a35;
    --cli-field: #1b222d;
    --cli-soft: #183e35;
    --cli-accent: #83ddbd;
  }
  .cliPanel {
    line-height: 1.65;
    user-select: text;
    .cliHeading {
      padding: 10px 12px 10px 16px;
      border-bottom: 1px solid var(--cli-line);
      gap: 6px;
      strong { flex: 1; font-size: 15px; font-weight: 600; }
      .cliMark, .cliIcon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: var(--cli-muted);
        font-size: 17px;
      }
      .cliIcon:hover { color: var(--cli-text); background: var(--cli-field); }
      .cliMark { margin-right: 4px; background: var(--cli-soft); color: var(--cli-accent); }
    }
    .cliBody {
      padding: 14px 16px;
      max-height: calc(100vh - 190px);
      max-height: calc(100dvh - 190px);
      overflow: auto;
      overscroll-behavior: contain;
      overflow-wrap: anywhere;
    }
    .cliJoin {
      background: var(--cli-soft);
      padding: 11px 12px;
      margin: 0 0 12px;
      border-radius: 9px;
      strong { color: var(--cli-text); }
      p { margin: 4px 0 8px; color: var(--cli-text); }
      .cliJoinRow {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-top: 6px;
        a { text-decoration: none; font-weight: 600; }
        a:hover { text-decoration: underline; }
        button { padding: 4px 9px; font-size: 12px; }
      }
    }
    .cliBotAuth {
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid var(--cli-line);
      div { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      div + div { margin-top: 6px; }
      .inline { font-size: 12px; }
      p { margin: 6px 0 0; font-size: 12px; }
      [role=status] { color: var(--cli-text); font-size: 13px; }
      img {
        display: block;
        width: 196px;
        height: auto;
        max-width: 90%;
        margin: 10px auto 0;
        padding: 8px;
        border-radius: 8px;
        background: white;
        image-rendering: pixelated;
      }
    }
    .cliActivity {
      padding: 10px 12px;
      margin: 0 0 12px;
      border: 1px solid var(--cli-line);
      border-radius: 9px;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
      .cliActivityHead {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 10px;
        strong { margin-right: auto; font-weight: 600; }
        span { color: var(--cli-muted); white-space: nowrap; font-size: 12px; }
        button.inline { font-size: 12px; }
      }
      ol.cliSteps {
        margin: 8px 0 0;
        padding: 4px 0 0;
        border-top: 1px solid var(--cli-line);
        max-height: ~"min(29vh, 246px)";
        overflow: auto;
        overscroll-behavior: contain;
        li {
          display: grid;
          grid-template-columns: 16px minmax(0, 1fr) auto;
          gap: 8px;
          align-items: start;
          padding: 6px 0;
          list-style: none;
          > i { margin-top: 3px; font-size: 15px; }
          .cliAction { color: var(--cli-text); }
          .cliTool, .cliTiming { font-size: 12px; line-height: 1.5; }
          .cliTiming { text-align: right; }
          &.running > i, &.done > i, &.running .cliTiming { color: var(--cli-accent); }
          &.running .cliAction { font-weight: 600; }
          &.failed > i, &.failed .cliTiming { color: #c3473b; }
        }
      }
      .cliIdle {
        margin: 8px 0 0;
        padding: 8px 10px;
        border-radius: 6px;
        color: var(--cli-muted);
        background: var(--cli-field);
        &.warn { color: var(--cli-text); background: rgba(231, 162, 37, .14); }
      }
    }
    .cliPermission {
      margin: 0 0 12px;
      padding: 12px;
      background: var(--cli-soft);
      border-radius: 8px;
      .cliDetail {
        margin-top: 6px;
        white-space: pre-wrap;
        max-height: 22vh;
        overflow: auto;
        overscroll-behavior: contain;
        font-size: 13px;
      }
      p { margin: 6px 0 0; }
      .cliQuestions {
        max-height: 40vh;
        overflow: auto;
        overscroll-behavior: contain;
        padding: 2px;
        fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
        fieldset + fieldset { margin-top: 18px; }
        legend { padding: 0; margin-bottom: 6px; max-width: 100%; }
        small { display: block; color: var(--cli-muted); font-size: 12px; }
        label {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          padding: 5px 0;
          font-size: 13px;
          cursor: pointer;
        }
        label input { flex: none; width: 16px; height: 16px; margin: 3px 0 0; accent-color: var(--cli-accent); }
      }
    }
    p, ol { margin: 10px 0; font-size: 13px; color: var(--cli-muted); }
    ol { padding-left: 18px; list-style: decimal; }
    li { list-style: decimal; }
    [role=alert] { color: #c3473b; }
    strong { overflow-wrap: anywhere; }
    a, button.inline { color: var(--cli-accent); text-decoration: underline; text-underline-offset: 3px; }
    button.inline { padding: 0; font: inherit; border: none; background: none; }
    .cliRemember {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--cli-muted);
      font-size: 12px;
      cursor: pointer;
      input { width: 14px; height: 14px; padding: 0; margin: 0; accent-color: var(--cli-accent); }
    }
    .cliPairRow {
      display: flex;
      gap: 10px;
      input { flex: 1; min-width: 0; margin: 0; }
      button { padding: 8px 16px; }
    }
    .cliQuick {
      margin-bottom: 16px;
      padding-bottom: 14px;
      border-bottom: 1px solid var(--cli-line);
      .cliQuickStart {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        button { flex: 1 0 auto; padding: 11px 10px; white-space: nowrap; }
        button.primary { flex-grow: 2; font-size: 14px; font-weight: 600; }
      }
      p { font-size: 12px; margin: 8px 0 0; }
      .cliQuickActions { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
    }
    .cliTrusted {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 4px 10px;
      margin-top: 6px;
      font-size: 12px;
      color: var(--cli-accent);
    }
    .cliPairCode {
      padding: 9px 10px;
      border-radius: 8px;
      background: var(--cli-field);
      > div { display: flex; align-items: center; gap: 10px; font-size: 12px; }
      code {
        flex: 1;
        min-width: 0;
        font: 14px/1.5 Consolas, Menlo, monospace;
        overflow-wrap: anywhere;
        user-select: all;
      }
      p { font-size: 12px; margin: 5px 0 0; }
    }
    .cliRetry { display: flex; align-items: center; gap: 16px; margin-bottom: 12px; }
    .cliOutputSettings {
      margin: -4px 0 13px;
      padding-bottom: 9px;
      border-bottom: 1px solid var(--cli-line);
      font-size: 13px;
      summary {
        display: flex; align-items: center; gap: 6px; cursor: pointer; padding: 3px 0;
        &::-webkit-details-marker { display: none; }
        span { margin-left: auto; color: var(--cli-accent); }
        span i { margin-left: 3px; }
      }
      &[open] summary span i { transform: rotate(180deg); }
      label { display: block; margin: 9px 0; }
      textarea { height: 84px; min-height: 68px; }
      p { font-size: 12px; margin: 3px 0; }
    }
    .cliHtmlFile {
      display: flex; align-items: center; gap: 10px;
      background: var(--cli-field); border-radius: 8px; padding: 12px;
      > i { font-size: 22px; color: var(--cli-accent); }
      div { flex: 1; min-width: 0; }
      p { margin: 2px 0 0; font-size: 12px; }
      a { white-space: nowrap; font-size: 13px; }
    }
    footer, header, .cliState, .cliConnection { display: flex; align-items: center; gap: 9px; }
    .cliConnection {
      justify-content: space-between;
      font-size: 12px;
      color: var(--cli-muted);
      border-top: 1px solid var(--cli-line);
      padding-top: 11px;
      margin-top: 14px;
    }
    .cliConnection span, .cliState strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    footer { justify-content: flex-end; margin-top: 12px; flex-wrap: wrap; }
    footer:empty { display: none; }
    .cliState {
      margin-bottom: 10px;
      justify-content: space-between;
      select { min-width: 0; width: auto; flex: 1; margin: 0; }
      span { white-space: nowrap; color: var(--cli-accent); font-size: 13px; }
      &.failed span, &.interrupted span { color: #c3473b; }
      &.stopped span { color: var(--cli-muted); }
    }
    .cliStream {
      box-sizing: border-box;
      margin: 0;
      padding: 12px;
      min-height: 94px;
      max-height: 32vh;
      overflow: auto;
      overscroll-behavior: contain;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      font: inherit;
      background: var(--cli-field);
      border-radius: 8px;
    }
    .cliCaret {
      display: inline-block;
      height: 1em;
      width: 2px;
      margin-left: 3px;
      vertical-align: text-bottom;
      background: var(--cli-accent);
      @media (prefers-reduced-motion: no-preference) { animation: cliBlink 1s steps(2) infinite; }
    }
    button, input, textarea, select {
      box-sizing: border-box;
      padding: 7px 11px;
      color: inherit;
      border: 1px solid var(--cli-line);
      background: var(--cli-bg);
      border-radius: 7px;
      font-size: 14px;
      &:focus-visible { outline: 2px solid var(--cli-accent); }
    }
    input, textarea, select { width: 100%; margin-top: 7px; }
    textarea { display: block; font: inherit; height: 26vh; min-height: 120px; resize: vertical; }
    button {
      cursor: pointer; white-space: nowrap; font-size: 13px;
      &.primary { background: #087854; border-color: #087854; color: white; }
      &:hover:not(:disabled) { border-color: var(--cli-accent); }
      &:disabled { cursor: default; opacity: .5; }
    }
  }
}
@keyframes cliBlink { 50% { opacity: .15; } }
</style>
<style lang="less">
/* ===== UI 改版：配对居中弹窗 + 日常任务右侧抽屉 ===== */
@keyframes cliBackdropIn { from { opacity: 0; } to { opacity: 1; } }
@keyframes cliModalIn { from { opacity: 0; transform: translateY(8px) scale(0.97); } to { opacity: 1; transform: none; } }
@keyframes cliDrawerIn { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: none; } }
.wcpdCliDock.isPairing {
  inset: 0;
  animation: cliBackdropIn 140ms ease-out;
  right: 0;
  bottom: 0;
  width: auto;
  max-width: none;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  border: 0;
  border-radius: 0;
  background: rgba(24, 24, 27, 0.32);
  backdrop-filter: blur(2px);
  box-shadow: none;
  overflow: auto;
  z-index: 1990;
  box-sizing: border-box;
  color: #18181b;
  .cliPanel {
    width: 464px;
    max-width: 100%;
    margin: auto;
    border: 1px solid #d8d8dc;
    border-radius: 15px;
    background: #fff;
    box-shadow: 0 18px 54px rgba(0, 0, 0, 0.13);
    overflow: hidden;
    animation: cliModalIn 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .cliPanel .cliHeading {
    padding: 18px 16px 14px 20px;
    border-bottom: 0;
    .cliMark { background: #18181b; color: #fff; }
    strong { font-size: 16px; }
    .cliRemember input { accent-color: #18181b; }
  }
  .cliBody { padding: 4px 20px 20px; max-height: calc(100vh - 140px); max-height: calc(100dvh - 140px); }
  .cliPendingBanner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--cli-field);
    font-size: 13px;
    i { color: var(--cli-accent); }
    span { color: var(--cli-muted); white-space: nowrap; }
    strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }
  .cliPairRow input {
    padding: 11px 12px;
    border-color: #d4d4d8;
    &:focus-visible { outline: none; border-color: #71717a; box-shadow: 0 0 0 3px rgba(0, 0, 0, 0.04); }
  }
  .cliPairPrimary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    background: #18181b;
    color: #fff;
    border: 0;
    border-radius: 6px;
    padding: 9px 12px;
    font-size: 13px;
    font-weight: 550;
    white-space: nowrap;
    line-height: 1.4;
    &:hover:not(:disabled) { background: #35353a; }
    &:disabled { background: #e4e4e7; color: #71717a; opacity: 1; }
  }
  @media (max-width: 420px) {
    padding: 16px 10px;
    .cliPanel .cliHeading { padding: 14px 10px; }
    .cliBody { padding: 4px 12px 14px; }
    .cliHeadingText strong { font-size: 14px; }
  }
}
.wcpdCliDock.isPairing.cliDark {
  color: #f4f4f5;
  .cliPanel { background: #18181b; border-color: #3f3f46; }
  .cliPanel .cliHeading {
    .cliMark { background: #f4f4f5; color: #18181b; }
    .cliRemember input { accent-color: #f4f4f5; }
  }
  .cliPairRow input {
    border-color: #3f3f46;
    background: #18181b;
    &:focus-visible { border-color: #a1a1aa; box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.05); }
  }
  .cliPairPrimary {
    background: #f4f4f5;
    color: #18181b;
    &:hover:not(:disabled) { background: #e4e4e7; }
    &:disabled { background: #3f3f46; border-color: #3f3f46; color: #71717a; }
  }
}

.wcpdCliDock.isDrawer {
  top: 56px;
  animation: cliDrawerIn 180ms cubic-bezier(0.16, 1, 0.3, 1);
  right: 12px;
  bottom: 58px;
  width: 384px;
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  .cliPanel { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .cliHeading {
    padding: 12px 12px 12px 14px;
    .cliHeadingText { flex: 1; min-width: 0; }
    strong { font-size: 15px; }
  }
  .cliBody { flex: 1; min-height: 0; max-height: none; padding: 12px 14px 14px; }
  .cliState {
    padding: 10px 12px;
    border: 1px solid var(--cli-line);
    border-radius: 12px;
    background: var(--cli-field);
  }
  .cliPermission { border: 1px solid #f3d59a; background: #fff8ea; border-radius: 12px; }
  .cliActivity, .cliJoin { border-radius: 12px; }
  .cliOutputSettings { margin-top: 4px; }
  @media (max-width: 520px) {
    top: 52px;
    right: 8px;
    left: 8px;
    bottom: calc(58px + env(safe-area-inset-bottom, 0px));
    width: auto;
  }
}
.wcpdCliDock.isDrawer.cliDark .cliPermission { background: rgba(230, 162, 60, 0.12); border-color: rgba(230, 162, 60, 0.35); }

.wcpdCliDock.isCompact {
  top: 56px;
  right: 12px;
  bottom: auto;
  border-radius: 999px;
}

.wcpdCliDock .cliHeadingText { flex: 1; min-width: 0; }
.wcpdCliDock .cliConnBadge {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--cli-muted);
  background: var(--cli-field);
  white-space: nowrap;
  &.on { color: var(--cli-accent); background: var(--cli-soft); }
}
</style>
