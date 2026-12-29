<template>
  <div
    class="modelingFloat"
    :class="{ dragging: dragging, expanded: dockExpanded }"
    :style="floatStyle"
    title="拖动建模专家"
    @pointerdown="startDrag"
  >
    <div
      v-if="modelingReply || modelingError"
      class="modelingReply"
      :class="{ error: !!modelingError && !modelingReply }"
    >
      {{ modelingError && !modelingReply ? modelingError : modelingReply }}
    </div>
    <AgentDock
      ref="dock"
      :agent-name="modelingAgentName"
      :avatar-src="modelingAvatar"
      :idle-status="modelingIdle"
      working-status="正在看这张图…"
      :working="modelingBusy"
      :models="modelingModels"
      :efforts="modelingEfforts"
      :model="modelingModel"
      :effort="modelingEffort"
      @message-submit="askModelingExpert"
      @expanded-change="onDockExpanded"
      @model-change="setModelingModel"
      @effort-change="setModelingEffort"
    />
  </div>
</template>

<script>
import AgentDock from '@/components/ui/AgentDock.vue'
import {
  findModelingExpert,
  streamLibreChat,
  listLibreChatModels,
  LIBRECHAT_MODELS,
  LIBRECHAT_EFFORTS
} from '@/utils/librechatChat'

const POS_KEY = 'mindmap.modelingExpertPos'
const MODEL_KEY = 'mindmap.modelingExpertModel'
const EFFORT_KEY = 'mindmap.modelingExpertEffort'
const MODELING_AVATAR =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="12" fill="#1f2937"/><g fill="none" stroke="#f4f4f5" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M24.5 8.5h1.2a2.4 2.4 0 0 1 2.4 2.4v14.2a2.4 2.4 0 0 1-2.4 2.4H12.2a2.4 2.4 0 0 1-2.4-2.4v-1.2"/><rect x="6.2" y="6.2" width="16.8" height="18.2" rx="2.6"/></g><g fill="#f4f4f5"><circle cx="10.2" cy="16.6" r="1.3"/><circle cx="13.6" cy="12.4" r="1.3"/><circle cx="16.4" cy="18.8" r="1.3"/><circle cx="19.8" cy="15.2" r="1.3"/></g><path d="M10.2 16.6 13.6 12.4 16.4 18.8 19.8 15.2" fill="none" stroke="#f4f4f5" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  )

export default {
  name: 'ModelingExpertFloat',
  components: { AgentDock },
  props: {
    mindMap: { type: Object, default: null }
  },
  data() {
    return {
      modelingAvatar: MODELING_AVATAR,
      modelingExpert: null,
      modelingLoading: false,
      modelingBusy: false,
      modelingReply: '',
      modelingError: '',
      modelingConversationId: '',
      modelingParentId: '',
      left: 24,
      top: 24,
      dragging: false,
      dragMoved: false,
      dragTarget: null,
      dragOrigin: null,
      dockExpanded: false,
      modelingModels: LIBRECHAT_MODELS.slice(),
      modelingEfforts: LIBRECHAT_EFFORTS.slice(),
      modelingModel: 'deepseek-v4-pro',
      modelingEffort: 'high'
    }
  },
  computed: {
    modelingAgentName() {
      return (this.modelingExpert && this.modelingExpert.name) || 'AI建模专家'
    },
    modelingIdle() {
      if (this.modelingLoading) return '正在连接 AI 工具'
      if (this.modelingError && !this.modelingReply) return this.modelingError
      if (this.modelingReply) return '已回复，点对话继续'
      if (this.modelingExpert) return '对接 WCPD 建模专家'
      return '打开后连接建模专家'
    },
    floatStyle() {
      return {
        left: this.left + 'px',
        top: this.top + 'px'
      }
    }
  },
  created() {
    this.restorePosition()
    this.restoreModelConfig()
    this.$bus.$on('modeling_expert_open_composer', this.openComposer)
  },
  mounted() {
    this.ensureModelingExpert()
    this.loadModelingModels()
    this.$nextTick(() => this.clampPosition())
    window.addEventListener('resize', this.clampPosition)
    document.addEventListener('pointerdown', this.collapseOnBlank, true)
  },
  beforeDestroy() {
    this.$bus.$off('modeling_expert_open_composer', this.openComposer)
    window.removeEventListener('resize', this.clampPosition)
    document.removeEventListener('pointerdown', this.collapseOnBlank, true)
    this.endDrag()
    if (this.modelingAbort) this.modelingAbort.abort()
  },
  methods: {
    openComposer() {
      this.$nextTick(() => {
        const dock = this.$refs.dock
        if (dock && typeof dock.openComposer === 'function') dock.openComposer()
        this.$nextTick(() => this.clampPosition())
      })
    },
    onDockExpanded(value) {
      this.dockExpanded = !!value
      this.$nextTick(() => this.clampPosition())
    },
    collapseOnBlank(event) {
      if (!this.dockExpanded) return
      if (this.$el && this.$el.contains(event.target)) return
      const dock = this.$refs.dock
      if (dock && typeof dock.collapseComposer === 'function') dock.collapseComposer()
    },
    restorePosition() {
      let saved = null
      try {
        saved = JSON.parse(window.localStorage.getItem(POS_KEY) || 'null')
      } catch (error) {
        saved = null
      }
      const width = 320
      const height = 64
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        this.left = saved.left
        this.top = saved.top
        return
      }
      this.left = Math.max(12, window.innerWidth - width - 28)
      this.top = Math.max(12, window.innerHeight - height - 96)
    },
    savePosition() {
      try {
        window.localStorage.setItem(
          POS_KEY,
          JSON.stringify({ left: this.left, top: this.top })
        )
      } catch (error) {
        // 隐私模式写不进位置时，这次拖动仍然生效。
      }
    },
    clampPosition() {
      const el = this.$el
      if (!el || typeof el.getBoundingClientRect !== 'function') return
      const rect = el.getBoundingClientRect()
      const margin = 12
      const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin)
      const maxTop = Math.max(margin, window.innerHeight - rect.height - margin)
      this.left = Math.min(Math.max(margin, this.left), maxLeft)
      this.top = Math.min(Math.max(margin, this.top), maxTop)
    },
    startDrag(event) {
      if (event.button != null && event.button !== 0) return
      const target = event.target
      if (target && target.closest && target.closest('textarea, .sendBtn, .modelingReply, .modelBtn, .effortBtn, .modelMenu')) {
        return
      }
      this.dragging = true
      this.dragMoved = false
      this.dragTarget = target
      this.dragOrigin = {
        x: event.clientX,
        y: event.clientY,
        left: this.left,
        top: this.top
      }
      window.addEventListener('pointermove', this.moveDrag)
      window.addEventListener('pointerup', this.endDrag)
      window.addEventListener('pointercancel', this.endDrag)
    },
    moveDrag(event) {
      if (!this.dragging || !this.dragOrigin) return
      const dx = event.clientX - this.dragOrigin.x
      const dy = event.clientY - this.dragOrigin.y
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this.dragMoved = true
      this.left = this.dragOrigin.left + dx
      this.top = this.dragOrigin.top + dy
      this.clampPosition()
    },
    endDrag() {
      if (!this.dragging) return
      const moved = this.dragMoved
      const target = this.dragTarget
      this.dragging = false
      this.dragOrigin = null
      this.dragTarget = null
      window.removeEventListener('pointermove', this.moveDrag)
      window.removeEventListener('pointerup', this.endDrag)
      window.removeEventListener('pointercancel', this.endDrag)
      this.savePosition()
      if (moved) {
        const blockClick = event => {
          event.preventDefault()
          event.stopPropagation()
          window.removeEventListener('click', blockClick, true)
        }
        window.addEventListener('click', blockClick, true)
      } else if (
        target &&
        !(target.closest && target.closest('.placeholderBtn, .sendBtn, textarea, .modelBtn, .effortBtn, .modelMenu'))
      ) {
        this.openComposer()
      }
      this.dragMoved = false
    },
    restoreModelConfig() {
      try {
        const savedModel = window.localStorage.getItem(MODEL_KEY)
        const savedEffort = window.localStorage.getItem(EFFORT_KEY)
        if (savedModel) this.modelingModel = savedModel
        if (LIBRECHAT_EFFORTS.some(item => item.id === savedEffort)) this.modelingEffort = savedEffort
      } catch (error) {
        // 读不到上次选择时，继续用建模专家的默认模型和力度。
      }
    },
    setModelingModel(model) {
      this.modelingModel = model
      try {
        window.localStorage.setItem(MODEL_KEY, model)
      } catch (error) {
        // 隐私模式写不进选择时，这次对话仍然用刚选的模型。
      }
    },
    setModelingEffort(effort) {
      this.modelingEffort = effort
      try {
        window.localStorage.setItem(EFFORT_KEY, effort)
      } catch (error) {
        // 隐私模式写不进选择时，这次对话仍然用刚选的力度。
      }
    },
    async loadModelingModels() {
      const models = await listLibreChatModels()
      if (models && models.length) this.modelingModels = models
      if (!this.modelingModels.some(item => item.id === this.modelingModel)) {
        this.modelingModel = (this.modelingModels[0] && this.modelingModels[0].id) || 'deepseek-v4-pro'
      }
    },
    async ensureModelingExpert() {
      if (this.modelingExpert || this.modelingLoading) return this.modelingExpert
      this.modelingLoading = true
      this.modelingError = ''
      try {
        this.modelingExpert = await findModelingExpert()
      } catch (error) {
        this.modelingError = (error && error.message) || '无法连接 AI 建模专家'
      } finally {
        this.modelingLoading = false
      }
      return this.modelingExpert
    },
    mapContextText() {
      const room = String(
        (this.$route && this.$route.query && this.$route.query.room) || ''
      ).trim()
      const list =
        (this.mindMap &&
          this.mindMap.renderer &&
          this.mindMap.renderer.activeNodeList) ||
        []
      const nodes = list
        .slice(0, 6)
        .map(node => {
          const data = node && node.getData ? node.getData() : {}
          const text = String((data && data.text) || '')
            .replace(/\s+/g, ' ')
            .trim()
          const uid = String((data && data.uid) || '').trim()
          if (!text && !uid) return ''
          return uid ? text + '（' + uid + '）' : text
        })
        .filter(Boolean)
      const lines = []
      if (room) lines.push('当前脑图 room_key：' + room)
      if (nodes.length) lines.push('当前选中节点：' + nodes.join('；'))
      return lines.join('\n')
    },
    async askModelingExpert(message, meta) {
      if (this.modelingBusy) return
      this.modelingBusy = true
      this.modelingError = ''
      this.modelingReply = ''
      if (this.modelingAbort) this.modelingAbort.abort()
      this.modelingAbort = typeof AbortController === 'function' ? new AbortController() : null
      try {
        const expert = this.modelingExpert || (await this.ensureModelingExpert())
        if (!expert) throw new Error(this.modelingError || '还没有连上 AI 建模专家')
        const context = this.mapContextText()
        const text = context ? context + '\n\n' + message : message
        const result = await streamLibreChat({
          messages: [{ role: 'user', content: text }],
          conversationId: this.modelingConversationId,
          parentMessageId: this.modelingParentId,
          agentId: expert.id,
          model: (meta && meta.model) || this.modelingModel || expert.model,
          reasoningEffort: (meta && meta.effort) || this.modelingEffort,
          signal: this.modelingAbort && this.modelingAbort.signal,
          onDelta: content => {
            this.modelingReply = content
          }
        })
        this.modelingConversationId = result.conversationId || this.modelingConversationId
        if (result.responseMessageId) this.modelingParentId = result.responseMessageId
        this.modelingReply = result.content || this.modelingReply || '建模专家没有返回内容'
      } catch (error) {
        if (error && error.name === 'AbortError') return
        this.modelingError = (error && error.message) || '建模专家这次没有完成'
      } finally {
        this.modelingBusy = false
        this.$nextTick(() => this.clampPosition())
      }
    }
  }
}
</script>

<style lang="less" scoped>
.modelingFloat {
  position: fixed;
  z-index: 16;
  width: min(320px, calc(100vw - 24px));
  touch-action: none;
  user-select: none;
  transition: width 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);

  &.expanded {
    width: min(480px, calc(100vw - 24px));
  }

  &.dragging {
    cursor: grabbing;
  }
}

.modelingReply {
  max-height: 180px;
  overflow: auto;
  margin-bottom: 8px;
  padding: 10px 12px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.94);
  color: #1d2939;
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
  touch-action: auto;
  cursor: auto;
  box-shadow: 0 10px 24px rgba(16, 24, 40, 0.12);

  &.error {
    background: #fef3f2;
    color: #b42318;
  }
}

/deep/ .agentDock .shell,
/deep/ .agentDock .logo,
/deep/ .agentDock .placeholderBtn {
  cursor: grab;
}

/deep/ .agentDock .chipBtn,
/deep/ .agentDock .modelOption {
  cursor: pointer;
}

/deep/ .agentDock textarea {
  cursor: text;
  user-select: text;
}

.modelingFloat.dragging,
.modelingFloat.dragging /deep/ .agentDock .shell,
.modelingFloat.dragging /deep/ .agentDock .logo,
.modelingFloat.dragging /deep/ .agentDock .placeholderBtn {
  cursor: grabbing;
}
</style>
