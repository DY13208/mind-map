<template>
  <main class="menuAdmin">
    <div class="menuAdminCanvas">
      <header class="menuAdminHeading">
        <div class="menuAdminTitleRow">
          <div class="menuAdminTitle">
            <h1>菜单权限</h1>
            <span>关闭菜单后，用户将无法打开对应的站内页面。未配置时默认全部可见。</span>
          </div>
          <div class="menuAdminTools" role="toolbar" aria-label="页面工具">
            <ActionTooltip :content="isFocusMode ? '退出专注模式' : '专注模式'">
              <button
                type="button"
                class="menuAdminIconBtn"
                :aria-label="isFocusMode ? '退出专注模式' : '进入专注模式'"
                :aria-pressed="isFocusMode ? 'true' : 'false'"
                data-testid="menu-admin-focus-mode"
                @click="toggleFocusMode"
              >
                <i class="el-icon-full-screen" aria-hidden="true" />
              </button>
            </ActionTooltip>
            <ThemeModeToggle />
          </div>
        </div>
      </header>

      <p v-if="error" class="menuAdminAlert" role="alert">{{ error }}</p>
      <p v-if="notice" class="menuAdminNotice" role="status">{{ notice }}</p>

      <div v-if="allowed" class="menuAdminBody">
        <section class="menuAdminList" aria-label="用户列表">
          <el-input
            v-model="query"
            placeholder="搜索姓名 / 企微账号 / ID"
            clearable
            prefix-icon="el-icon-search"
            aria-label="搜索用户"
            @input="onQueryInput"
            @keyup.enter.native="search"
            @clear="search"
          />
          <div class="menuAdminListBody">
            <span :class="['menuAdminIndexToast', { 'menuAdminIndexToast--visible': toastVisible }]" aria-hidden="true">{{ toastLetter }}</span>
            <div ref="usersScroller" v-loading="loading" class="menuAdminUsers" role="listbox" aria-label="用户">
              <template v-for="group in groupedUsers">
                <div :key="'g-' + group.letter" :id="'mu-group-' + group.letter" class="menuAdminGroupHead">{{ group.letter }}</div>
                <button
                  v-for="item in group.items"
                  :key="item.userId"
                  type="button"
                  role="option"
                  :aria-selected="current && current.userId === item.userId ? 'true' : 'false'"
                  :disabled="saving"
                  :class="{ active: current && current.userId === item.userId }"
                  @click="select(item)"
                >
                  <strong>{{ item.name || item.userId }}</strong>
                  <small class="menuAdminUserMeta">
                    <span class="menuAdminUserPinyin">{{ item.wecomUserId || item.userId }}</span>
                    <span v-if="item.position" class="menuAdminUserPosition">{{ item.position }}</span>
                    <em v-if="item.superAdmin">超级管理员</em>
                    <em v-else-if="item.overridden">{{ overriddenLabel(item) }}</em>
                  </small>
                </button>
              </template>
              <p v-if="!items.length && !loading" class="empty">没有匹配的用户</p>
            </div>
            <div
              v-if="letters.length"
              class="menuAdminIndex"
              role="navigation"
              aria-label="按首字母定位"
              @mouseleave="indexHoverLetter = ''"
            >
              <button
                v-for="letter in letters"
                :key="letter"
                type="button"
                :class="{ active: indexActiveLetter === letter || indexHoverLetter === letter }"
                :aria-label="'跳转到 ' + letter"
                @click="jumpToLetter(letter)"
                @mouseenter="onIndexHover(letter)"
                @touchstart.prevent="onIndexTouch($event)"
                @touchmove.prevent="onIndexTouch($event)"
                @touchend="onIndexTouchEnd"
              >{{ letter }}</button>
            </div>
          </div>
        </section>

        <section v-if="!isMobileViewport" class="menuAdminDetail" aria-label="菜单配置">
          <template v-if="!current">
            <div class="menuAdminDetailEmpty">
              <i class="el-icon-user" aria-hidden="true"></i>
              <p>从左侧选择一位用户，配置他能看到的侧边栏菜单</p>
            </div>
          </template>
          <template v-else>
            <div class="menuAdminDetailHead">
              <div>
                <h2>{{ current.name || current.userId }}</h2>
                <p class="subtle">{{ current.wecomUserId || current.userId }}<span v-if="current.position"> · {{ current.position }}</span></p>
              </div>
              <div v-if="!reading && !isCurrentSuperAdmin" class="menuAdminActions">
                <button type="button" class="cb-btn cb-btn-sm" :disabled="saving" @click="reset">恢复默认</button>
                <button type="submit" form="menuAdminForm" class="cb-btn cb-btn-ink cb-btn-sm" :disabled="saving || !dirty">保存</button>
              </div>
            </div>
            <p v-if="reading" role="status" class="menuAdminReading">正在读取菜单配置…</p>
            <p v-else-if="isCurrentSuperAdmin" class="hint" role="status">该用户是超级管理员，菜单固定全部可见，不能配置。</p>
            <template v-else>
              <div class="menuAdminPresetBar" role="group" aria-label="选择岗位套用权限">
                <el-select
                  :value="activeTemplate.key"
                  size="small"
                  class="menuAdminPresetSelect"
                  aria-label="选择岗位模板"
                  :disabled="saving"
                  @change="applyTemplateFromSelect"
                >
                  <el-option
                    v-for="tpl in positionTemplateOptions"
                    :key="tpl.key"
                    :label="tpl.label"
                    :value="tpl.key"
                  />
                </el-select>
              </div>
              <form id="menuAdminForm" @submit.prevent="save">
              <fieldset v-for="group in configurableGroups" :key="group.key">
                <legend>{{ group.label }}</legend>
                <div class="menuAdminMenuItems">
                  <label v-for="item in group.items" :key="item.key" class="menuAdminMenuItem">
                    <input
                      type="checkbox"
                      :checked="draft[item.key] !== false"
                      :disabled="saving"
                      @change="draft[item.key] = $event.target.checked"
                    />
                    <span>{{ item.label }}</span>
                  </label>
                </div>
              </fieldset>
                <p class="menuAdminFormHint">已关闭 <strong>{{ hiddenCount }}</strong> 项菜单，其余 {{ configurableKeys.length - hiddenCount }} 项对该用户可见。修改后记得点右上角“保存”。</p>
              </form>
            </template>
          </template>
        </section>
      </div>

      <el-drawer
        v-if="isMobileViewport"
        :visible.sync="detailDrawerOpen"
        direction="btt"
        size="72%"
        :with-header="false"
        :wrapper-closable="true"
        :close-on-press-escape="true"
        :append-to-body="true"
        custom-class="menuAdminDrawer"
        @closed="onDrawerClosed"
      >
        <div class="menuAdminDrawerBody">
          <template v-if="current">
            <div class="menuAdminDetailHead">
              <div>
                <h2>{{ current.name || current.userId }}</h2>
                <p class="subtle">{{ current.wecomUserId || current.userId }}<span v-if="current.position"> · {{ current.position }}</span></p>
              </div>
              <div v-if="!reading && !isCurrentSuperAdmin" class="menuAdminActions">
                <button type="button" class="cb-btn cb-btn-sm" :disabled="saving" @click="reset">恢复默认</button>
                <button type="submit" form="menuAdminForm" class="cb-btn cb-btn-ink cb-btn-sm" :disabled="saving || !dirty">保存</button>
              </div>
            </div>
            <p v-if="reading" role="status" class="menuAdminReading">正在读取菜单配置…</p>
            <p v-else-if="isCurrentSuperAdmin" class="hint" role="status">该用户是超级管理员，菜单固定全部可见，不能配置。</p>
            <template v-else>
              <div class="menuAdminPresetBar" role="group" aria-label="选择岗位套用权限">
                <el-select
                  :value="activeTemplate.key"
                  size="small"
                  class="menuAdminPresetSelect"
                  aria-label="选择岗位模板"
                  :disabled="saving"
                  @change="applyTemplateFromSelect"
                >
                  <el-option
                    v-for="tpl in positionTemplateOptions"
                    :key="tpl.key"
                    :label="tpl.label"
                    :value="tpl.key"
                  />
                </el-select>
              </div>
              <form id="menuAdminForm" @submit.prevent="save">
              <fieldset v-for="group in configurableGroups" :key="group.key">
                <legend>{{ group.label }}</legend>
                <div class="menuAdminMenuItems">
                  <label v-for="item in group.items" :key="item.key" class="menuAdminMenuItem">
                    <input
                      type="checkbox"
                      :checked="draft[item.key] !== false"
                      :disabled="saving"
                      @change="draft[item.key] = $event.target.checked"
                    />
                    <span>{{ item.label }}</span>
                  </label>
                </div>
              </fieldset>
                <p class="menuAdminFormHint">已关闭 <strong>{{ hiddenCount }}</strong> 项菜单，其余 {{ configurableKeys.length - hiddenCount }} 项对该用户可见。</p>
              </form>
            </template>
          </template>
        </div>
      </el-drawer>
    </div>
  </main>
</template>

<script>
import { productRequest } from '@/services/productHttp'
import { getCurrentUser } from '@/utils/auth'
import { MENU_GROUPS } from '@/constants/menuDefs'
import ActionTooltip from '@/components/ActionTooltip.vue'
import ThemeModeToggle from './components/ThemeModeToggle.vue'
import { resolveShellMode } from '@/utils/shellMode'
import mobileViewport from '@/utils/mobileViewport'

// 超管专属项（使用统计 / WB 信息）不参与普通用户的菜单配置。
const CONFIGURABLE_GROUPS = MENU_GROUPS
  .filter(group => group.key !== 'admin')
  .map(group => ({ key: group.key, label: group.label, items: group.items.filter(item => !item.adminOnly) }))
const CONFIGURABLE_KEYS = CONFIGURABLE_GROUPS.reduce(
  (keys, group) => keys.concat(group.items.map(item => item.key)),
  []
)

// 中文姓名按拼音首字母分组，其他字符（英文/数字/符号）归到 #。
const PINYIN_BOUNDS = [
  ['A', '阿'], ['B', '八'], ['C', '嚓'], ['D', '哒'], ['E', '妸'], ['F', '发'],
  ['G', '旮'], ['H', '哈'], ['J', '讥'], ['K', '咔'], ['L', '垃'], ['M', '妈'],
  ['N', '拿'], ['O', '噢'], ['P', '趴'], ['Q', '七'], ['R', '呥'], ['S', '仨'],
  ['T', '他'], ['W', '哇'], ['X', '夕'], ['Y', '丫'], ['Z', '匝']
]
const LETTER_ORDER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'.split('')

function nameInitial(name) {
  const first = String(name || '').trim().charAt(0)
  if (!first) return '#'
  if (/[A-Za-z]/.test(first)) return first.toUpperCase()
  let hit = '#'
  for (const [letter, boundary] of PINYIN_BOUNDS) {
    if (first.localeCompare(boundary, 'zh-Hans-CN') >= 0) hit = letter
    else break
  }
  return hit
}

function sortByLetter(items) {
  return items.slice().sort((a, b) => {
    const la = nameInitial(a.name || a.userId)
    const lb = nameInitial(b.name || b.userId)
    if (la !== lb) return LETTER_ORDER.indexOf(la) - LETTER_ORDER.indexOf(lb)
    return String(a.name || a.userId).localeCompare(String(b.name || b.userId), 'zh-Hans-CN')
  })
}

// 岗位模板：下拉里列出真实岗位名称，每个岗位对应一套推荐可见菜单。
// 按菜单能力分档（管理类最少，研发/产品最多），同一档共享同一份菜单组合。
const MENU_ALL = ['recent', 'maps', 'favorites', 'shared', 'trash', 'teams', 'sop', 'kb', 'ai', 'mcp']
const MENU_RND = ['recent', 'maps', 'favorites', 'shared', 'teams', 'sop', 'kb', 'ai', 'mcp']
const MENU_OPS = ['recent', 'maps', 'favorites', 'shared', 'teams', 'sop', 'kb', 'ai']
const MENU_BASE = ['recent', 'maps', 'favorites', 'shared', 'teams', 'sop', 'kb']

// 岗位名称 → 菜单档位（来源：wecom_users.position 真实取值）
const POSITION_MENU_MAP = [
  { label: '研发', menus: MENU_ALL },
  { label: '研发工程师', menus: MENU_ALL },
  { label: 'ITBP', menus: MENU_ALL },
  { label: '运维', menus: MENU_ALL },
  { label: '产品', menus: MENU_RND },
  { label: '产品经理', menus: MENU_RND },
  { label: '设计', menus: MENU_RND },
  { label: '设计师', menus: MENU_RND },
  { label: '运营', menus: MENU_OPS },
  { label: '运营专员', menus: MENU_OPS },
  { label: '市场', menus: MENU_OPS },
  { label: '市场经理', menus: MENU_OPS },
  { label: '销售', menus: MENU_BASE },
  { label: '客服', menus: MENU_BASE },
  { label: '客服主管', menus: MENU_BASE },
  { label: '供应链专员', menus: MENU_BASE },
  { label: '财务', menus: MENU_BASE },
  { label: '法务', menus: MENU_BASE },
  { label: '人事', menus: MENU_BASE },
  { label: '行政', menus: MENU_BASE },
  { label: 'HRBP', menus: MENU_BASE },
  { label: '数据分析师', menus: MENU_BASE }
]

const POSITION_TEMPLATES = POSITION_MENU_MAP.map((item, index) => ({
  key: 'pos-' + index,
  label: item.label,
  menus: item.menus,
  keywords: [item.label]
}))

// 匹配不到岗位时给一个保守模板（只保留基础文件能力）
const DEFAULT_TEMPLATE = {
  key: 'default',
  label: '通用（未识别岗位）',
  menus: MENU_BASE
}

function findPositionTemplate(position) {
  const text = String(position || '').trim()
  if (!text) return DEFAULT_TEMPLATE
  const hit = POSITION_TEMPLATES.find(t => t.label === text)
  return hit || DEFAULT_TEMPLATE
}

const ERROR_TEXT = {
  FORBIDDEN: '仅超级管理员可以配置菜单权限',
  USER_NOT_FOUND: '该用户不存在或已离职',
  TARGET_IS_SUPER_ADMIN: '超级管理员固定全部可见，不能配置',
  BAD_MENUS: '提交的配置为空或不合法',
  BAD_MENU_KEY: '提交了未知的菜单项',
  BAD_MENU_VALUE: '菜单开关只能是开或关',
  METHOD_NOT_ALLOWED: '请求方式不正确',
  MENU_STORE_ERROR: '保存失败，请稍后重试'
}

export default {
  name: 'AdminMenusPage',
  components: { ActionTooltip, ThemeModeToggle },
  mixins: [mobileViewport],
  data() {
    return {
      allowed: true,
      loading: false,
      listVersion: 0,
      selectionVersion: 0,
      reading: false,
      saving: false,
      error: '',
      notice: '',
      query: '',
      pageSize: 100,
      items: [],
      current: null,
      draft: {},
      indexHoverLetter: '',
      indexActiveLetter: '',
      toastLetter: '',
      toastVisible: false,
      detailDrawerOpen: false,
      presetTemplateKey: ''
    }
  },
  computed: {
    configurableGroups() {
      return CONFIGURABLE_GROUPS
    },
    configurableKeys() {
      return CONFIGURABLE_KEYS
    },
    isCurrentSuperAdmin() {
      const user = this.current
      if (!user) return false
      return user.superAdmin === true
    },
    dirty() {
      if (!this.current) return false
      const original = this.originalDraft()
      return this.configurableKeys.some(key => Boolean(this.draft[key] !== false) !== Boolean(original[key] !== false))
    },
    hiddenCount() {
      return this.configurableKeys.filter(key => this.draft[key] === false).length
    },
    positionTemplate() {
      return findPositionTemplate(this.current && this.current.position)
    },
    positionTemplateOptions() {
      return POSITION_TEMPLATES.concat([DEFAULT_TEMPLATE])
    },
    activeTemplate() {
      const key = this.presetTemplateKey || this.positionTemplate.key
      return this.positionTemplateOptions.find(t => t.key === key) || this.positionTemplate
    },
    isFocusMode() {
      return resolveShellMode(this.$route) === 'focus'
    },
    groupedUsers() {
      const groups = []
      const byLetter = {}
      sortByLetter(this.items).forEach(item => {
        const letter = nameInitial(item.name || item.userId)
        if (!byLetter[letter]) {
          byLetter[letter] = { letter, items: [] }
          groups.push(byLetter[letter])
        }
        byLetter[letter].items.push(item)
      })
      return groups
    },
    letters() {
      return this.groupedUsers.map(group => group.letter)
    }
  },
  beforeDestroy() {
    if (this._queryTimer) clearTimeout(this._queryTimer)
    if (this._toastTimer) clearTimeout(this._toastTimer)
  },
  created() {
    // 路由守卫之外的双保险，与 /admin/usage 的写法保持一致。
    const user = getCurrentUser()
    this.allowed = Boolean(user && user.superAdmin === true && user.canAdminMenus === true)
    if (!this.allowed) {
      this.error = ERROR_TEXT.FORBIDDEN
      return
    }
    this.load()
  },
  methods: {
    describeError(code, fallback) {
      return ERROR_TEXT[code] || fallback || '操作失败，请稍后重试'
    },
    originalDraft() {
      const menus = (this.current && this.current.menus) || []
      const result = {}
      this.configurableKeys.forEach(key => { result[key] = menus.includes(key) })
      return result
    },
    syncDraft() {
      const original = this.originalDraft()
      const draft = {}
      this.configurableKeys.forEach(key => { draft[key] = original[key] })
      this.draft = draft
    },
    async load() {
      const version = ++this.listVersion
      this.error = ''
      this.loading = true
      try {
        // 通讯录模式：一次拉全部（后端上限 100/页），按姓名首字母分组后滚动查看。
        const params = new URLSearchParams({ q: this.query.trim(), page: '1', pageSize: String(this.pageSize) })
        const data = await productRequest(`/api/admin/menu-matrix?${params.toString()}`)
        if (version !== this.listVersion) return
        this.items = data.items || []
      } catch (err) {
        if (version !== this.listVersion) return
        this.error = this.describeError(err && err.code, (err && err.message) || '用户列表加载失败')
        this.items = []
      } finally {
        if (version === this.listVersion) this.loading = false
      }
    },
    search() {
      this.load()
    },
    onQueryInput() {
      // 手机通讯录式实时过滤：输入后短防抖再请求
      if (this._queryTimer) clearTimeout(this._queryTimer)
      this._queryTimer = setTimeout(() => this.load(), 250)
    },
    overriddenLabel(item) {
      const menus = item.menus || []
      const hidden = this.configurableKeys.filter(key => !menus.includes(key)).length
      return hidden ? `已配置 · 关闭 ${hidden} 项` : '已配置'
    },
    showIndexToast(letter) {
      if (!letter) return
      this.toastLetter = letter
      this.toastVisible = true
      if (this._toastTimer) clearTimeout(this._toastTimer)
      this._toastTimer = setTimeout(() => { this.toastVisible = false }, 900)
    },
    jumpToLetter(letter) {
      this.indexActiveLetter = letter
      this.showIndexToast(letter)
      const scroller = this.$refs.usersScroller
      if (!scroller) return
      const head = scroller.querySelector('#mu-group-' + letter)
      if (!head) return
      // 组标题是 sticky：滚动后 rect.top 会吸在容器顶部，导致算出的目标=当前 scrollTop。
      // 改用组内第一个用户按钮（非 sticky），位置始终稳定。
      const anchor = head.nextElementSibling || head
      const scrollerRect = scroller.getBoundingClientRect()
      const anchorRect = anchor.getBoundingClientRect()
      const top = anchorRect.top - scrollerRect.top + scroller.scrollTop
      scroller.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
    },
    onIndexHover(letter) {
      this.indexHoverLetter = letter
      this.showIndexToast(letter)
    },
    onIndexTouch(event) {
      const touch = event.touches && event.touches[0]
      if (!touch) return
      const el = document.elementFromPoint(touch.clientX, touch.clientY)
      const btn = el && el.closest ? el.closest('.menuAdminIndex button') : null
      if (btn && btn.textContent) {
        const letter = btn.textContent.trim()
        if (letter !== this.indexHoverLetter) {
          this.indexHoverLetter = letter
          this.jumpToLetter(letter)
        }
      }
    },
    onIndexTouchEnd() {
      this.indexHoverLetter = ''
    },
    toggleFocusMode() {
      this.$router.push({
        path: this.$route.path,
        query: { ...this.$route.query, shell: this.isFocusMode ? 'full' : 'focus' },
        hash: this.$route.hash
      })
    },
    async select(item) {
      if (this.saving) return
      if (this.current && this.current.userId === item.userId) {
        if (this.isMobileViewport) this.detailDrawerOpen = true
        return
      }
      if (this.dirty) {
        try {
          await this.$confirm('当前用户有未保存的修改，切换后会丢失，是否继续？', '未保存的修改', {
            type: 'warning',
            confirmButtonText: '放弃修改',
            cancelButtonText: '继续编辑'
          })
        } catch (_) { return }
      }
      if (this.isMobileViewport) this.detailDrawerOpen = true
      const version = ++this.selectionVersion
      this.reading = true
      this.notice = ''
      this.error = ''
      this.presetTemplateKey = ''
      this.current = item
      this.draft = {}
      try {
        const data = await productRequest(`/api/admin/users/${encodeURIComponent(item.userId)}/menus`)
        if (version !== this.selectionVersion) return
        if (data.userId !== item.userId) throw new Error('用户信息不匹配，请重试')
        this.current = data
        this.syncDraft()
      } catch (err) {
        if (version !== this.selectionVersion) return
        this.current = null
        this.error = this.describeError(err && err.code, (err && err.message) || '读取失败')
      } finally {
        if (version === this.selectionVersion) this.reading = false
      }
    },
    async save() {
      if (!this.current || this.reading || this.saving || this.isCurrentSuperAdmin) return
      this.saving = true
      this.error = ''
      this.notice = ''
      try {
        const menus = {}
        this.configurableKeys.forEach(key => { menus[key] = this.draft[key] !== false })
        const data = await productRequest(`/api/admin/users/${encodeURIComponent(this.current.userId)}/menus`, {
          method: 'PUT',
          body: JSON.stringify({ menus })
        })
        this.current = data
        this.syncDraft()
        this.notice = '已保存'
        this.patchListItem(data)
        if (this.$message) this.$message.success('已保存')
      } catch (err) {
        this.error = this.describeError(err && err.code, (err && err.message) || '保存失败')
      } finally {
        this.saving = false
      }
    },
    async reset() {
      if (!this.current || this.reading || this.saving || this.isCurrentSuperAdmin) return
      try {
        await this.$confirm(`确定将「${this.current.name || this.current.userId}」的菜单恢复为全部可见？`, '恢复默认', {
          type: 'warning',
          confirmButtonText: '恢复默认',
          cancelButtonText: '取消'
        })
      } catch (_) { return }
      this.saving = true
      this.error = ''
      this.notice = ''
      try {
        const data = await productRequest(`/api/admin/users/${encodeURIComponent(this.current.userId)}/menus/reset`, { method: 'PUT' })
        this.current = data
        this.syncDraft()
        this.notice = '已恢复默认（全部可见）'
        this.patchListItem(data)
        if (this.$message) this.$message.success('已恢复默认（全部可见）')
      } catch (err) {
        this.error = this.describeError(err && err.code, (err && err.message) || '恢复失败')
      } finally {
        this.saving = false
      }
    },
    patchListItem(data) {
      const index = this.items.findIndex(item => item.userId === data.userId)
      if (index === -1) return
      const menus = data.menus || []
      this.$set(this.items, index, Object.assign({}, this.items[index], { menus, overridden: Boolean(data.overridden) }))
    },
    applyTemplate(tpl) {
      if (!this.current || this.reading || this.saving || this.isCurrentSuperAdmin) return
      const allowed = new Set(tpl.menus)
      const draft = {}
      this.configurableKeys.forEach(key => { draft[key] = allowed.has(key) })
      this.draft = draft
      if (this.$message) this.$message.info(`已套用「${tpl.label}」模板，点击「保存」生效`)
    },
    applyTemplateFromSelect(key) {
      this.presetTemplateKey = key
      const tpl = this.positionTemplateOptions.find(t => t.key === key)
      if (tpl) this.applyTemplate(tpl)
    },
    onDrawerClosed() {
      // 抽屉关闭后丢弃未保存的草稿，下次点开重新读取
      if (this.dirty) {
        this.draft = {}
        if (this.current && !this.current.menus) this.current = Object.assign({}, this.current, { menus: this.originalDraft() })
        this.syncDraft()
      }
    }
  }
}
</script>

<style scoped>
.menuAdmin {
  height: 100%;
  overflow: auto;
  color: var(--ui-text);
  --ma-muted: var(--ui-text-secondary);
  --ma-primary: var(--ui-primary);
  --ma-primary-soft: var(--ui-primary-soft);
  --ma-line: var(--ui-border);
}
.menuAdminCanvas {
  width: 100%;
  max-width: 1480px;
  margin: 0 auto;
  padding: 22px 24px 40px;
  box-sizing: border-box;
}
.menuAdminHeading { margin-bottom: 14px; }
.menuAdminTitleRow { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.menuAdminTitle { min-width: 0; }
.menuAdminTitle h1 { margin: 0 0 6px; font-size: 22px; line-height: 1.2; }
.menuAdminTitle span { display: block; color: var(--ma-muted); font-size: 13px; line-height: 1.5; }
.menuAdminTools { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; }
.menuAdminIconBtn {
  width: 36px; height: 36px;
  display: inline-grid; place-items: center;
  padding: 0; border: 0; border-radius: 8px;
  background: transparent; color: var(--ma-muted); cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
  font-size: 18px; line-height: 1;
}
.menuAdminIconBtn:hover { background: var(--ui-surface-muted); color: var(--ma-primary); }
.menuAdminIconBtn:focus-visible { outline: 2px solid var(--ui-focus); outline-offset: 2px; }
.menuAdminIconBtn[aria-pressed='true'] { background: var(--ui-primary-soft); color: var(--ma-primary); }

.menuAdminAlert { margin: 0 0 12px; padding: 10px 12px; border-radius: 8px; background: #fdecea; color: #b42318; }
.menuAdminNotice { margin: 0 0 12px; padding: 10px 12px; border-radius: 8px; background: #e8f4ef; color: #087854; }
.menuAdminBody { display: grid; grid-template-columns: minmax(260px, 30%) minmax(0, 1fr); gap: 16px; align-items: stretch; height: calc(100vh - 170px); min-height: 420px; }
.menuAdminList, .menuAdminDetail { border: 1px solid var(--ma-line); border-radius: 12px; padding: 14px; background: var(--ui-surface); }
.menuAdminDetail { display: flex; flex-direction: column; min-height: 0; }
.menuAdminList { display: flex; flex-direction: column; min-height: 0; position: relative; }
.menuAdminListBody { position: relative; flex: 1; min-height: 0; display: flex; margin-top: 12px; }
.menuAdminUsers { flex: 1; min-width: 0; height: 100%; min-height: 0; overflow: auto; padding-right: 36px; }
.menuAdminGroupHead {
  position: sticky; top: 0; z-index: 1;
  padding: 6px 10px 4px; font-size: 12px; font-weight: 700; color: var(--ma-primary);
  background: var(--ui-surface);
}
.menuAdminUsers button { display: flex; flex-direction: column; align-items: flex-start; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; text-align: left; cursor: pointer; }
.menuAdminUsers button:hover { background: var(--ui-surface-muted); }
.menuAdminUsers button.active { background: var(--ui-primary-soft); }
.menuAdminUsers small { color: var(--ma-muted); font-size: 12px; }
.menuAdminUsers em { font-size: 11px; color: var(--ma-primary); font-style: normal; }
.menuAdminUsers .empty, .menuAdminDetail .empty { padding: 24px 0; color: var(--ma-muted); text-align: center; }
.menuAdminIndex {
  position: absolute; right: 16px; top: 0; bottom: 0; z-index: 2;
  width: 20px; overflow: hidden;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 0; user-select: none; -webkit-user-select: none; touch-action: none;
}
.menuAdminIndex button {
  flex: 1 1 0; min-height: 0; width: 20px; padding: 0; border: 0; border-radius: 5px;
  display: flex; align-items: center; justify-content: center;
  background: transparent; color: var(--ma-muted); font-size: 11px; font-weight: 700; line-height: 1;
  cursor: pointer; transition: color 0.12s ease, background 0.12s ease;
}
.menuAdminIndex button:hover { color: var(--ma-primary); background: var(--ui-primary-soft); }
.menuAdminIndex button.active { color: #fff; background: var(--ma-primary); }

/* 右上角字母提示：悬停/点击/触摸滑动时出现，自动淡出 */
.menuAdminIndexToast {
  position: absolute; top: 8px; right: 44px; z-index: 3;
  width: 44px; height: 44px; display: grid; place-items: center;
  border-radius: 50%; background: var(--ma-primary); color: #fff;
  font-size: 20px; font-weight: 700; line-height: 1;
  pointer-events: none;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
  opacity: 0; transform: scale(0.8);
  transition: opacity 0.25s ease, transform 0.25s ease;
}
.menuAdminIndexToast--visible { opacity: 1; transform: scale(1); }

.menuAdminDetailHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.menuAdminDetailHead h2 { margin: 0 0 4px; font-size: 18px; }
.menuAdminDetail .subtle { margin: 0; color: var(--ma-muted); font-size: 12px; }
.menuAdminActions { display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0; }
.menuAdminDetail .hint { margin: 0 0 14px; padding: 10px 12px; border-radius: 8px; background: var(--ui-primary-soft); color: var(--ma-primary); }
/* 岗位下拉：选中岗位模板即套用 */
.menuAdminPresetBar { margin: 0 0 14px; }
.menuAdminPresetSelect { width: 220px; }
.menuAdminReading { margin: 0 0 14px; color: var(--ma-muted); font-size: 13px; }
.menuAdminDetail fieldset { margin: 0 0 16px; padding: 0 0 6px; border: 0; }
.menuAdminDetail legend { font-weight: 600; margin-bottom: 8px; font-size: 14px; }
.menuAdminMenuItems { display: flex; flex-wrap: wrap; gap: 8px 20px; }
.menuAdminMenuItem { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; cursor: pointer; }
.menuAdminMenuItem input { width: 15px; height: 15px; accent-color: var(--ui-primary); cursor: pointer; }
.menuAdminFormHint { margin: 4px 0 0; color: var(--ma-muted); font-size: 12px; line-height: 1.6; }
.menuAdminDetailEmpty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 60px 20px; color: var(--ma-muted); text-align: center; }
.menuAdminDetailEmpty i { font-size: 36px; opacity: 0.35; }
.menuAdminDetailEmpty p { margin: 0; font-size: 13px; }

.cb-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  height: 34px; padding: 0 13px; border: 0;
  border-radius: 999px; background: var(--ui-surface-muted);
  box-shadow: inset 0 0 0 1px var(--ui-border-strong);
  color: var(--ui-text); font-weight: 600; font-size: 12.5px; white-space: nowrap;
  cursor: pointer; transition: background-color 0.2s, color 0.2s;
}
.cb-btn:hover { background: var(--ui-surface-muted); }
.cb-btn-ink { background: var(--ui-primary); color: #fff; box-shadow: none; }
.cb-btn-ink:hover { background: var(--ui-primary-hover); }
.cb-btn:disabled { opacity: 0.5; cursor: default; }
.cb-btn:focus-visible { outline: 2px solid var(--ui-focus); outline-offset: 2px; }

@media (max-width: 1100px) {
  .menuAdminBody { grid-template-columns: minmax(220px, 34%) minmax(0, 1fr); gap: 12px; }
}
@media (max-width: 767px) {
  .menuAdminCanvas { padding: 14px 12px 32px; }
  .menuAdminBody { grid-template-columns: 1fr; grid-template-rows: auto; height: auto; min-height: 0; }
  .menuAdminList { flex: none; height: calc(100vh - 246px); height: calc(100dvh - 246px); min-height: 380px; }
  .menuAdminUsers { flex: 1; height: auto; min-height: 0; padding-right: 30px; }
  .menuAdminIndex { right: 10px; width: 22px; }
  .menuAdminIndex button { width: 22px; font-size: 10px; }
  .menuAdminTitleRow { align-items: center; gap: 8px; }
  .menuAdminTitle h1 { font-size: 20px; }
  .menuAdminTitle span { display: none; }
  .menuAdminIconBtn { width: 44px; height: 44px; }
  .menuAdminList { padding: 12px; }
}
@media (max-width: 767px) and (max-height: 480px) {
  .menuAdminList { height: 340px; }
}
@media (min-width: 768px) and (max-width: 1100px) and (pointer: coarse) {
  .menuAdminIconBtn { width: 44px; height: 44px; }
  .menuAdminUsers button { min-height: 44px; }
  .cb-btn { min-height: 40px; }
}

.menuAdminUserMeta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.menuAdminUserPinyin { color: var(--ma-muted); }
.menuAdminUserPosition { color: var(--ma-muted); }
.menuAdminUserMeta em { font-size: 11px; color: var(--ma-primary); font-style: normal; background: var(--ui-primary-soft); border-radius: 4px; padding: 0 4px; }
</style>

<style lang="less">
.menuAdminDrawer {
  .el-drawer__body { padding: 0; overflow: auto; }
  .menuAdminDrawerBody {
    padding: 16px;
    max-height: 100%;
    overflow: auto;
    box-sizing: border-box;
    --ui-surface: #ffffff;
    --ui-surface-muted: #f1f5f3;
    --ui-border: #e7ece9;
    --ui-border-strong: #cbd8d2;
    --ui-text: #17261f;
    --ui-text-secondary: #66756e;
    --ui-primary: #087854;
    --ui-primary-hover: #066646;
    --ui-primary-soft: #e8f4ef;
    background: var(--ui-surface);
    color: var(--ui-text);
    --ma-muted: var(--ui-text-secondary);
    --ma-primary: var(--ui-primary);
    --ma-line: var(--ui-border);
  }
  html.shellDark .menuAdminDrawer .menuAdminDrawerBody {
    --ui-surface: #232c34;
    --ui-surface-muted: #2b3640;
    --ui-border: #3a4652;
    --ui-border-strong: #4f5d6b;
    --ui-text: #e8eef4;
    --ui-text-secondary: #a8b6c4;
    --ui-primary: #2dd4bf;
    --ui-primary-hover: #5eead4;
    --ui-primary-soft: rgba(45, 212, 191, 0.16);
  }
  .menuAdminDetailHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
  .menuAdminDetailHead h2 { margin: 0 0 4px; font-size: 18px; color: var(--ui-text); }
  .menuAdminDetailHead .subtle { margin: 0; color: var(--ma-muted); font-size: 12px; }
  .menuAdminActions { display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0; }
  .menuAdminReading { margin: 0 0 14px; color: var(--ma-muted); font-size: 13px; }
  .menuAdminDrawerBody .hint { margin: 0 0 14px; padding: 10px 12px; border-radius: 8px; background: var(--ui-primary-soft); color: var(--ma-primary); }
  .menuAdminDrawerBody fieldset { margin: 0 0 16px; padding: 0 0 6px; border: 0; }
  .menuAdminDrawerBody legend { font-weight: 600; margin-bottom: 8px; font-size: 14px; color: var(--ui-text); }
  .menuAdminDrawerBody .menuAdminMenuItems { display: flex; flex-wrap: wrap; gap: 8px 20px; }
  .menuAdminDrawerBody .menuAdminMenuItem { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; cursor: pointer; }
  .menuAdminDrawerBody .menuAdminMenuItem input { width: 15px; height: 15px; accent-color: var(--ui-primary); cursor: pointer; }
  .menuAdminDrawerBody .menuAdminFormHint { margin: 4px 0 0; color: var(--ma-muted); font-size: 12px; line-height: 1.6; }
  .menuAdminPresetBar { margin: 0 0 14px; }
  .menuAdminPresetSelect { width: 100%; }
  .menuAdminDrawerBody .cb-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 7px;
    height: 34px; padding: 0 13px; border: 0; border-radius: 999px;
    background: var(--ui-surface-muted); box-shadow: inset 0 0 0 1px var(--ui-border-strong);
    color: var(--ui-text); font-weight: 600; font-size: 12.5px; white-space: nowrap; cursor: pointer;
  }
  .menuAdminDrawerBody .cb-btn-ink { background: var(--ui-primary); color: #fff; box-shadow: none; }
  .menuAdminDrawerBody .cb-btn:disabled { opacity: 0.5; cursor: default; }
}
</style>
