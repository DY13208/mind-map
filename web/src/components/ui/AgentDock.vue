<template>
  <form
    class="agentDock"
    :class="{ expanded: expanded, working: mode === 'working' }"
    @submit.prevent="handleSubmit"
  >
    <div
      class="shell"
      :style="{ height: (expanded ? containerHeight : 48) + 'px' }"
      @mousedown="onShellMouseDown"
    >
      <textarea
        ref="textarea"
        v-model="message"
        aria-label="输入消息"
        :placeholder="placeholder"
        :disabled="mode === 'working'"
        :style="textareaStyle"
        @keydown="handleTextareaKeyDown"
        @focus="expanded = true"
        @blur="onBlur"
        @input="resizeTextarea"
      ></textarea>

      <button
        class="placeholderBtn"
        :class="{ hidden: expanded }"
        type="button"
        @click="openComposer"
      >
        <span class="logo" aria-hidden="true">
          <WcpdLogoMark />
        </span>
        <span class="placeholderText">{{ placeholder }}</span>
      </button>

      <div class="bottomBar" :class="{ hidden: !expanded }">
        <div class="modelWrap">
          <button
            class="chipBtn modelBtn"
            type="button"
            :aria-label="'选择模型，当前 ' + selectedModelName"
            :aria-expanded="modelOpen ? 'true' : 'false'"
            @mousedown.prevent
            @click.stop="toggleModelMenu"
          >
            <span class="modelMark" aria-hidden="true">
              <DeepSeekLogoMark />
            </span>
            <span class="chipText">{{ selectedModelName }}</span>
          </button>
        </div>

        <button
          class="chipBtn effortBtn"
          type="button"
          :aria-label="'思考力度，当前 ' + selectedEffortName"
          @mousedown.prevent
          @click.stop="cycleEffort"
        >
          <span class="bars" aria-hidden="true">
            <i :class="{ on: true }"></i>
            <i :class="{ on: effortIndex > 0 }"></i>
            <i :class="{ on: effortIndex > 1 }"></i>
          </span>
          <span class="chipText">{{ selectedEffortName }}</span>
        </button>
      </div>

      <div
        class="modelMenu"
        :class="{ open: modelOpen && expanded }"
        @mousedown.prevent
      >
        <button
          v-for="item in modelOptions"
          :key="item.id"
          class="modelOption"
          :class="{ active: item.id === selectedModel }"
          type="button"
          @click.stop="chooseModel(item.id)"
        >
          <span class="modelMark" aria-hidden="true">
            <DeepSeekLogoMark />
          </span>
          {{ item.name }}
        </button>
      </div>

      <button
        class="sendBtn"
        type="submit"
        :aria-label="mode === 'working' ? workingStatus : '发送'"
        :disabled="mode === 'working'"
      >
        <svg viewBox="0 0 14 14" fill="none" aria-hidden="true">
          <path
            d="M7 12V2M7 2L2.5 6.5M7 2L11.5 6.5"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>
  </form>
</template>

<script>
import WcpdLogoMark from '@/components/WcpdLogoMark.vue'
import DeepSeekLogoMark from '@/components/DeepSeekLogoMark.vue'

export default {
  name: 'AgentDock',
  components: { WcpdLogoMark, DeepSeekLogoMark },
  props: {
    agentName: { type: String, required: true },
    avatarSrc: { type: String, default: '' },
    className: { type: String, default: '' },
    idleStatus: { type: String, default: '就绪' },
    workingStatus: { type: String, default: '正在回复…' },
    onMessageSubmit: { type: Function, default: null },
    working: { type: Boolean, default: null },
    models: { type: Array, default: () => [] },
    efforts: { type: Array, default: () => [] },
    model: { type: String, default: '' },
    effort: { type: String, default: '' }
  },
  watch: {
    working(value) {
      if (value === true) {
        this.mode = 'working'
        this.expanded = true
      } else if (value === false && this.mode === 'working') {
        this.mode = 'idle'
      }
    },
    expanded(value) {
      this.$emit('expanded-change', value)
      if (!value) this.modelOpen = false
      if (value) {
        this.$nextTick(() => {
          this.resizeTextarea()
          if (this.mode !== 'working' && this.$refs.textarea) {
            this.$refs.textarea.focus()
            const length = this.$refs.textarea.value.length
            this.$refs.textarea.setSelectionRange(length, length)
          }
        })
      }
    },
    message() {
      if (this.expanded) this.$nextTick(() => this.resizeTextarea())
    },
    model(value) {
      if (value) this.selectedModel = value
    },
    effort(value) {
      if (value) this.selectedEffort = value
    }
  },
  data() {
    return {
      mode: 'idle',
      message: '',
      expanded: false,
      textareaHeight: 68,
      containerHeight: 116,
      modelOpen: false,
      selectedModel: this.model || ((this.models[0] && this.models[0].id) || 'deepseek-v4-pro'),
      selectedEffort: this.effort || ((this.efforts[1] && this.efforts[1].id) || 'high')
    }
  },
  computed: {
    placeholder() {
      if (this.mode === 'working') return this.workingStatus
      return '问建模专家…'
    },
    textareaStyle() {
      return {
        height: this.textareaHeight + 'px',
        opacity: this.expanded ? 1 : 0,
        transform: this.expanded ? 'none' : 'translateY(-4px) scale(0.95)',
        pointerEvents: this.expanded ? 'auto' : 'none'
      }
    },
    modelOptions() {
      return this.models && this.models.length
        ? this.models
        : [
            { id: 'deepseek-v4-pro', name: 'V4 Pro' },
            { id: 'deepseek-flash', name: 'Flash' }
          ]
    },
    effortOptions() {
      return this.efforts && this.efforts.length
        ? this.efforts
        : [
            { id: 'low', name: '低' },
            { id: 'high', name: '高' },
            { id: 'max', name: '最高' }
          ]
    },
    selectedModelName() {
      const found = this.modelOptions.find(item => item.id === this.selectedModel)
      return (found && found.name) || this.selectedModel
    },
    effortIndex() {
      const index = this.effortOptions.findIndex(item => item.id === this.selectedEffort)
      return index < 0 ? 1 : index
    },
    selectedEffortName() {
      const found = this.effortOptions[this.effortIndex]
      return (found && found.name) || this.selectedEffort
    }
  },
  mounted() {
    document.addEventListener('mousedown', this.onDocMouseDown)
  },
  beforeDestroy() {
    document.removeEventListener('mousedown', this.onDocMouseDown)
  },
  methods: {
    openComposer() {
      if (this.mode === 'working') return
      this.expanded = true
    },
    collapseComposer() {
      this.modelOpen = false
      this.expanded = false
      const textarea = this.$refs.textarea
      if (textarea && document.activeElement === textarea) textarea.blur()
    },
    onShellMouseDown(event) {
      if (!this.expanded || this.mode === 'working') return
      if (event.target === this.$refs.textarea) return
      if (event.target.closest && event.target.closest('button, textarea, .modelMenu')) return
      event.preventDefault()
      if (this.$refs.textarea) this.$refs.textarea.focus()
    },
    onDocMouseDown(event) {
      if (!this.modelOpen) return
      if (this.$el && this.$el.contains(event.target)) return
      this.modelOpen = false
    },
    onBlur() {
      window.setTimeout(() => {
        if (this.mode === 'working' || this.modelOpen) return
        if ((this.message || '').trim()) return
        if (this.$el && this.$el.contains(document.activeElement)) return
        this.expanded = false
      }, 0)
    },
    toggleModelMenu() {
      if (this.mode === 'working') return
      this.modelOpen = !this.modelOpen
    },
    chooseModel(id) {
      this.selectedModel = id
      this.modelOpen = false
      this.$emit('model-change', id)
      this.$nextTick(() => {
        if (this.$refs.textarea) this.$refs.textarea.focus()
      })
    },
    cycleEffort() {
      if (this.mode === 'working') return
      const next = this.effortOptions[(this.effortIndex + 1) % this.effortOptions.length]
      this.selectedEffort = next.id
      this.$emit('effort-change', next.id)
    },
    resizeTextarea() {
      const el = this.$refs.textarea
      if (!el) return
      el.style.height = '0px'
      const scrollHeight = el.scrollHeight
      const nextHeight = Math.max(68, Math.min(scrollHeight, 160))
      el.style.height = nextHeight + 'px'
      this.textareaHeight = nextHeight
      this.containerHeight = Math.max(116, nextHeight + 48)
    },
    submitMeta() {
      return {
        model: this.selectedModel,
        effort: this.selectedEffort
      }
    },
    async submitMessage() {
      const nextMessage = (this.message || '').trim()
      if (!nextMessage) {
        this.openComposer()
        return
      }
      this.message = ''
      this.mode = 'working'
      this.expanded = true
      this.modelOpen = false
      const meta = this.submitMeta()
      this.$emit('message-submit', nextMessage, meta)
      if (typeof this.onMessageSubmit === 'function') {
        await this.onMessageSubmit(nextMessage, meta)
      }
    },
    handleSubmit() {
      if (this.mode === 'working') return
      if (!this.expanded) {
        this.openComposer()
        return
      }
      this.submitMessage()
    },
    handleTextareaKeyDown(event) {
      if (event.key === 'Escape') {
        if (this.modelOpen) {
          this.modelOpen = false
          return
        }
        if (!(this.message || '').trim()) {
          this.expanded = false
          event.target.blur()
        }
        return
      }
      if (event.key !== 'Enter' || event.shiftKey) return
      event.preventDefault()
      this.submitMessage()
    }
  }
}
</script>

<style lang="less" scoped>
.agentDock {
  width: 100%;
  max-width: 320px;
  margin: 0 auto;
  transition: max-width 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.agentDock.expanded {
  max-width: 480px;
}

.shell {
  position: relative;
  width: 100%;
  overflow: hidden;
  border: 1px solid rgba(16, 24, 40, 0.08);
  border-radius: 24px;
  background: #fff;
  box-shadow: 0 8px 24px rgba(16, 24, 40, 0.1);
  transition: height 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275),
    box-shadow 0.2s ease, border-color 0.2s ease;
}

.agentDock.expanded .shell {
  overflow: visible;
}

.shell:focus-within {
  border-color: rgba(16, 24, 40, 0.16);
  box-shadow: 0 8px 24px rgba(16, 24, 40, 0.12);
}

textarea {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  z-index: 1;
  box-sizing: border-box;
  width: 100%;
  resize: none;
  overflow-y: auto;
  border: 0;
  background: transparent;
  padding: 14px 48px 8px 16px;
  color: #111827;
  font: inherit;
  font-size: 14px;
  line-height: 22px;
  outline: none;
  transition: opacity 0.3s ease-out, transform 0.3s ease-out,
    height 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);

  &::placeholder {
    color: rgba(107, 114, 128, 0.8);
    font-weight: 500;
  }

  &:disabled {
    color: #6b7280;
  }
}

.placeholderBtn {
  position: absolute;
  top: 0;
  right: 48px;
  left: 0;
  z-index: 1;
  display: flex;
  height: 48px;
  align-items: center;
  gap: 10px;
  border: 0;
  background: transparent;
  padding: 0 0 0 14px;
  color: rgba(107, 114, 128, 0.8);
  font: inherit;
  text-align: left;
  cursor: text;
  transition: opacity 0.3s ease-out, transform 0.3s ease-out;

  &.hidden {
    opacity: 0;
    transform: translateY(4px) scale(1.05);
    pointer-events: none;
  }
}

.placeholderText {
  overflow: hidden;
  font-size: 14px;
  font-weight: 500;
  line-height: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bottomBar {
  position: absolute;
  right: 48px;
  bottom: 8px;
  left: 12px;
  z-index: 4;
  display: flex;
  height: 32px;
  align-items: center;
  gap: 2px;
  transition: opacity 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275),
    transform 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);

  &.hidden {
    opacity: 0;
    transform: translateY(8px);
    pointer-events: none;
  }
}

.modelWrap {
  position: static;
}

.chipBtn {
  display: inline-flex;
  height: 28px;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  padding: 0 8px;
  color: rgba(17, 24, 39, 0.55);
  cursor: pointer;

  &:hover {
    background: rgba(16, 24, 40, 0.06);
    color: #111827;
  }
}

.chipText {
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.modelMark {
  display: flex;
  width: 16px;
  height: 16px;
  align-items: center;
  justify-content: center;
  color: #4d6bfe;

  svg {
    display: block;
    width: 16px;
    height: 16px;
  }
}

.bars {
  display: inline-flex;
  height: 12px;
  align-items: flex-end;
  gap: 2px;

  i {
    display: block;
    width: 2.5px;
    border-radius: 1px;
    background: currentColor;
    opacity: 0.28;

    &:nth-child(1) { height: 5px; }
    &:nth-child(2) { height: 8px; }
    &:nth-child(3) { height: 12px; }

    &.on {
      opacity: 1;
    }
  }
}

.modelMenu {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 12px;
  z-index: 8;
  display: flex;
  width: 168px;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
  border: 1px solid rgba(16, 24, 40, 0.08);
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.96);
  box-shadow: 0 16px 32px rgba(16, 24, 40, 0.14);
  opacity: 0;
  transform: translateY(8px) scale(0.96);
  pointer-events: none;
  transition: opacity 0.2s ease, transform 0.2s ease;

  &.open {
    opacity: 1;
    transform: none;
    pointer-events: auto;
  }
}

.modelOption {
  display: flex;
  height: 32px;
  align-items: center;
  gap: 8px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  padding: 0 10px;
  color: rgba(17, 24, 39, 0.8);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;

  &:hover,
  &.active {
    background: rgba(16, 24, 40, 0.06);
    color: #111827;
  }
}

.logo {
  display: flex;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  color: #111827;

  svg {
    display: block;
    width: 20px;
    height: 20px;
  }
}

.sendBtn {
  position: absolute;
  right: 8px;
  bottom: 8px;
  z-index: 3;
  display: flex;
  width: 32px;
  height: 32px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: #171717;
  color: #fff;
  cursor: pointer;
  transition: opacity 0.2s ease;

  svg {
    display: block;
    width: 14px;
    height: 14px;
  }

  &:hover:not(:disabled) {
    opacity: 0.9;
  }

  &:disabled {
    opacity: 0.45;
    cursor: default;
  }
}

@media (prefers-reduced-motion: reduce) {
  .agentDock,
  .shell,
  textarea,
  .placeholderBtn,
  .bottomBar,
  .modelMenu,
  .sendBtn {
    transition: none;
  }
}
</style>
