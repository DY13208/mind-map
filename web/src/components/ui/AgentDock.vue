<template>
  <form :class="['agentDock', className]" @submit.prevent="handleSubmit">
    <div class="shell">
      <div class="bar">
        <img
          class="avatar"
          :src="avatarSrc"
          alt=""
          width="36"
          height="36"
          aria-hidden="true"
        />
        <div class="identity">
          <p class="name">{{ agentName }}</p>
          <div class="statusSlot">
            <transition name="dockStatus">
              <p :key="mode" class="status">
                {{ mode === 'working' ? workingStatus : idleStatus }}
              </p>
            </transition>
          </div>
        </div>
        <div class="actions">
          <button class="dockBtn" type="button" @click="$emit('voice')">
            <span class="icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 3.25a2.75 2.75 0 0 0-2.75 2.75v5a2.75 2.75 0 0 0 5.5 0v-5A2.75 2.75 0 0 0 12 3.25Z"
                  stroke="currentColor"
                  stroke-width="2"
                />
                <path
                  d="M6.25 11.25a5.75 5.75 0 0 0 11.5 0M12 17v3.25"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </svg>
            </span>
            <span>Voice</span>
            <kbd>V</kbd>
          </button>
          <button class="dockBtn" type="submit">
            <span class="icon" aria-hidden="true">
              <svg v-if="mode === 'composing'" viewBox="0 0 24 24">
                <path
                  fill="currentColor"
                  d="M3.4 11.2 20.2 3.6c.7-.3 1.4.4 1.1 1.1l-7.6 16.8c-.3.8-1.5.7-1.7-.1l-2-6.3-6.3-2c-.8-.2-.9-1.4-.3-1.7Z"
                />
              </svg>
              <svg v-else viewBox="0 0 24 24" fill="none">
                <path
                  d="M6.2 17.8 4.4 20.2c-.3.4-.9.2-.9-.3V7.4A3.4 3.4 0 0 1 6.9 4h10.2A3.4 3.4 0 0 1 20.5 7.4v6.2a3.4 3.4 0 0 1-3.4 3.4H8.1c-.4 0-.8.1-1.1.4Z"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <span>{{ mode === 'composing' ? 'Send' : 'Chat' }}</span>
            <kbd>C</kbd>
          </button>
        </div>
      </div>

      <div
        class="composer"
        :class="{ open: mode === 'composing' }"
        :aria-hidden="mode !== 'composing' ? 'true' : 'false'"
      >
        <div class="composerInner">
          <button
            class="close"
            type="button"
            aria-label="Close composer"
            @click="mode = 'idle'"
          >
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M7 7l10 10M17 7 7 17"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
              />
            </svg>
          </button>
          <textarea
            ref="textarea"
            v-model="message"
            aria-label="Message agent"
            placeholder="Type something here..."
            :tabindex="mode === 'composing' ? 0 : -1"
            @keydown="handleTextareaKeyDown"
          ></textarea>
        </div>
      </div>
    </div>
  </form>
</template>

<script>
export default {
  name: 'AgentDock',
  props: {
    agentName: { type: String, required: true },
    avatarSrc: { type: String, required: true },
    className: { type: String, default: '' },
    idleStatus: { type: String, default: 'Ready' },
    workingStatus: { type: String, default: 'Working...' },
    onMessageSubmit: { type: Function, default: null },
    working: { type: Boolean, default: null }
  },
  watch: {
    working(value) {
      if (value === true) this.mode = 'working'
      else if (value === false && this.mode === 'working') this.mode = 'idle'
    }
  },
  data() {
    return {
      mode: 'idle',
      message: ''
    }
  },
  methods: {
    openComposer() {
      this.mode = 'composing'
      this.$nextTick(() => {
        if (this.$refs.textarea) this.$refs.textarea.focus()
      })
    },
    async submitMessage() {
      const nextMessage = (this.message || '').trim()
      if (!nextMessage) {
        this.openComposer()
        return
      }
      this.message = ''
      this.mode = 'working'
      this.$emit('message-submit', nextMessage)
      if (typeof this.onMessageSubmit === 'function') {
        await this.onMessageSubmit(nextMessage)
      }
    },
    handleSubmit() {
      if (this.mode === 'composing') {
        this.submitMessage()
        return
      }
      this.openComposer()
    },
    handleTextareaKeyDown(event) {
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
  margin: 0;
}

.shell {
  display: flex;
  width: 100%;
  flex-direction: column-reverse;
  overflow: hidden;
  border-radius: 16px;
  background: #0a0a0a;
  padding: 8px;
  color: #fff;
  box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1),
    0 4px 6px -4px rgba(0, 0, 0, 0.1);
}

.bar {
  display: flex;
  align-items: center;
  gap: 12px;
}

.avatar {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 12px;
  object-fit: cover;
  background: rgba(255, 255, 255, 0.08);
}

.identity {
  min-width: 0;
  flex: 1;
}

.name {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
  line-height: 1;
}

.statusSlot {
  position: relative;
  height: 16px;
  margin-top: 4px;
  overflow: hidden;
}

.status {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 16px;
  color: #a3a3a3;
}

.actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
}

.dockBtn {
  display: flex;
  height: 36px;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  padding: 0 6px;
  color: inherit;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;

  &:hover {
    background: rgba(255, 255, 255, 0.1);
  }

  kbd {
    display: flex;
    width: 24px;
    height: 24px;
    align-items: center;
    justify-content: center;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.1);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
  }
}

.icon {
  display: block;
  width: 16px;
  height: 16px;

  svg {
    display: block;
    width: 16px;
    height: 16px;
  }
}

.composer {
  height: 0;
  overflow: hidden;
  opacity: 0;
  transition: height 0.3s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.3s cubic-bezier(0.22, 1, 0.36, 1);

  &.open {
    height: 120px;
    opacity: 1;
  }
}

.composerInner {
  position: relative;
  margin-bottom: 8px;
}

.close {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 1;
  display: flex;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  padding: 0;
  color: #a3a3a3;
  cursor: pointer;

  svg {
    width: 14px;
    height: 14px;
  }

  &:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }
}

textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 112px;
  resize: none;
  border: 0;
  background: transparent;
  padding: 8px 36px 8px 8px;
  color: #fff;
  font: inherit;
  font-size: 14px;
  line-height: 24px;
  outline: none;

  &::placeholder {
    color: #737373;
  }
}

.dockStatus-enter-active,
.dockStatus-leave-active {
  transition: opacity 0.16s ease-out, transform 0.16s ease-out;
}

.dockStatus-enter,
.dockStatus-leave-to {
  opacity: 0;
}

.dockStatus-enter {
  transform: translateY(6px);
}

.dockStatus-leave-to {
  transform: translateY(-6px);
}

@media (prefers-reduced-motion: reduce) {
  .composer,
  .dockStatus-enter-active,
  .dockStatus-leave-active {
    transition: none;
  }
}
</style>
