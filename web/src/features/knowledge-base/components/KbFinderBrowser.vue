<template>
  <div
    class="finder"
    tabindex="-1"
    data-slot="file-system"
    @keydown="onKeydown"
    @scroll.capture="onBrowserScroll"
  >
    <div class="finderBar">
      <div class="finderNav">
        <button type="button" aria-label="后退" title="后退" :disabled="!canBack" @click="$emit('back')">
          <i class="el-icon-arrow-left" />
        </button>
        <button type="button" aria-label="前进" title="前进" :disabled="!canForward" @click="$emit('forward')">
          <i class="el-icon-arrow-right" />
        </button>
        <strong v-if="!compact">{{ title }}</strong>
      </div>
      <div class="finderViews" role="tablist" aria-label="视图">
        <button
          v-for="option in views"
          :key="option.value"
          type="button"
          role="tab"
          :aria-selected="view === option.value ? 'true' : 'false'"
          :title="option.label"
          :class="{ on: view === option.value }"
          @click="view = option.value"
        >
          <i :class="option.icon" />
          <span v-if="!narrow">{{ option.label }}</span>
        </button>
      </div>
      <div class="finderTools">
        <el-select :value="sortKey" size="mini" class="finderSort" popper-class="kb-popper" aria-label="排序" @change="sortKey = $event">
          <el-option v-for="option in sorts" :key="option.key" :label="option.label" :value="option.key" />
        </el-select>
        <el-dropdown trigger="click" placement="bottom-end">
          <button type="button" class="finderGhost" :class="{ marked: typeFilters.length || status }" aria-label="筛选" title="筛选">
            <i class="el-icon-s-operation" />
          </button>
          <el-dropdown-menu slot="dropdown" class="finderFilterMenu">
            <div class="finderFilterHead">文件类型</div>
            <el-checkbox
              v-for="group in typeOptions"
              :key="group"
              :value="typeFilters.includes(group)"
              @change="toggleType(group, $event)"
            >{{ group }}</el-checkbox>
            <div v-if="!typeOptions.length" class="finderFilterEmpty">当前没有可筛选的类型</div>
            <div class="finderFilterHead">解析状态</div>
            <button type="button" class="finderFilterChoice" :class="{ on: !status }" @click="$emit('update:status', '')">全部状态</button>
            <button
              v-for="(meta, key) in statuses"
              :key="key"
              type="button"
              class="finderFilterChoice"
              :class="{ on: status === key }"
              @click="$emit('update:status', status === key ? '' : key)"
            >{{ meta.label }}</button>
          </el-dropdown-menu>
        </el-dropdown>
        <label class="finderSearch">
          <i class="el-icon-search" />
          <input
            ref="search"
            :value="query"
            type="search"
            placeholder="搜索"
            aria-label="搜索文件"
            :disabled="searchLocked"
            @input="$emit('update:query', $event.target.value)"
          />
        </label>
        <slot name="actions" />
      </div>
    </div>

    <div v-if="typeFilters.length" class="finderPills">
      <span v-for="group in typeFilters" :key="group" class="finderPill">
        {{ group }}
        <button type="button" :aria-label="'移除' + group + '筛选'" @click="toggleType(group, false)"><i class="el-icon-close" /></button>
      </span>
      <button type="button" class="finderClear" @click="typeFilters = []">清除</button>
    </div>

    <div class="finderBody" :aria-busy="loading ? 'true' : 'false'">
      <div v-if="!shown.length" class="finderEmpty">{{ emptyLabel }}</div>

      <div v-else-if="view === 'icons'" class="finderIcons" role="listbox" aria-label="文件" @click.self="select(null)">
        <button
          v-for="entry in shown"
          :key="entry.key"
          type="button"
          role="option"
          :aria-selected="selectedKey === entry.key ? 'true' : 'false'"
          class="finderTile"
          :class="{ on: selectedKey === entry.key }"
          @click.stop="select(entry)"
          @dblclick.stop="open(entry)"
          @contextmenu.prevent.stop="showContext($event, entry)"
        >
          <span class="finderGlyph" :class="{ on: selectedKey === entry.key }">
            <FinderFolder v-if="entry.kind === 'folder'" />
            <FinderFile v-else :name="entry.name" />
          </span>
          <span class="finderName" :class="{ on: selectedKey === entry.key }">{{ entry.name }}</span>
        </button>
      </div>

      <div v-else-if="view === 'list'" class="finderList">
        <div class="finderCols">
          <button type="button" @click="toggleSort('name')">名称 <i v-if="sortKey === 'name'" :class="chevron" /></button>
          <button type="button" @click="toggleSort('updatedAt')">修改时间 <i v-if="sortKey === 'updatedAt'" :class="chevron" /></button>
          <button type="button" @click="toggleSort('size')">大小 <i v-if="sortKey === 'size'" :class="chevron" /></button>
          <span>状态</span>
        </div>
        <div
          v-for="entry in shown"
          :key="entry.key"
          role="option"
          tabindex="0"
          class="finderRow"
          :class="{ on: selectedKey === entry.key, checked: isChecked(entry) }"
          @click="select(entry)"
          @dblclick="open(entry)"
          @contextmenu.prevent.stop="showContext($event, entry)"
        >
          <span class="finderRowName">
            <el-checkbox
              v-if="entry.kind === 'file'"
              :value="isChecked(entry)"
              @click.native.stop
              @change="toggleCheck(entry, $event)"
            />
            <FinderFolder v-if="entry.kind === 'folder'" small />
            <FinderFile v-else :name="entry.name" small />
            <em>{{ entry.name }}</em>
          </span>
          <span>{{ entry.when }}</span>
          <span>{{ entry.sizeLabel }}</span>
          <span><KbStatusTag v-if="entry.kind === 'file'" :status="entry.raw.status" :detail="entry.raw.error || entry.raw.statusDetail || ''" /></span>
        </div>
      </div>

      <div v-else-if="view === 'columns'" class="finderColumns">
        <div class="finderColumn" role="listbox" aria-label="当前文件夹">
          <button
            v-for="entry in shown"
            :key="entry.key"
            type="button"
            class="finderColRow"
            :class="{ on: selectedKey === entry.key, trail: trailKey === entry.key }"
            @click="select(entry)"
            @dblclick="open(entry)"
          @contextmenu.prevent.stop="showContext($event, entry)"
          >
            <FinderFolder v-if="entry.kind === 'folder'" small />
            <FinderFile v-else :name="entry.name" small />
            <em>{{ entry.name }}</em>
            <i v-if="entry.kind === 'folder'" class="el-icon-arrow-right" />
          </button>
        </div>
        <div v-if="columnLoading" class="finderColumn finderColumn--note">正在加载…</div>
        <div v-else-if="columnEntries.length" class="finderColumn" role="listbox" aria-label="子级">
          <button
            v-for="entry in columnEntries"
            :key="entry.key"
            type="button"
            class="finderColRow"
            @click="select(entry)"
            @dblclick="open(entry)"
          @contextmenu.prevent.stop="showContext($event, entry)"
          >
            <FinderFolder v-if="entry.kind === 'folder'" small />
            <FinderFile v-else :name="entry.name" small />
            <em>{{ entry.name }}</em>
          </button>
        </div>
        <aside v-if="selected && selected.kind === 'file'" class="finderPreview">
          <FinderFile :name="selected.name" large />
          <strong>{{ selected.name }}</strong>
          <p>{{ selected.kindLabel }}<template v-if="selected.sizeLabel !== '—'"> · {{ selected.sizeLabel }}</template></p>
          <KbStatusTag :status="selected.raw.status" :detail="selected.raw.error || selected.raw.statusDetail || ''" />
          <FinderActions :entry="selected" @command="run" />
        </aside>
      </div>

      <div v-else class="finderGallery">
        <div class="finderStage" @contextmenu.prevent="active && showContext($event, active)">
          <FinderFolder v-if="active && active.kind === 'folder'" large />
          <FinderFile v-else-if="active" :name="active.name" large />
        </div>
        <aside v-if="active" class="finderInfo">
          <div class="finderInfoHead">
            <FinderFolder v-if="active.kind === 'folder'" small />
            <FinderFile v-else :name="active.name" small />
            <div>
              <strong>{{ active.name }}</strong>
              <p>{{ active.kindLabel }}<template v-if="active.sizeLabel !== '—'"> · {{ active.sizeLabel }}</template></p>
            </div>
          </div>
          <dl>
            <div><dt>修改时间</dt><dd>{{ active.when }}</dd></div>
            <div v-if="active.kind === 'file'"><dt>状态</dt><dd><KbStatusTag :status="active.raw.status" :detail="active.raw.error || active.raw.statusDetail || ''" /></dd></div>
          </dl>
          <FinderActions :entry="active" @command="run" />
        </aside>
        <div class="finderStrip" role="listbox" aria-label="文件">
          <button
            v-for="entry in shown"
            :key="entry.key"
            type="button"
            :title="entry.name"
            :class="{ on: (active && active.key) === entry.key }"
            @click="select(entry)"
            @dblclick="open(entry)"
          @contextmenu.prevent.stop="showContext($event, entry)"
          >
            <FinderFolder v-if="entry.kind === 'folder'" small />
            <FinderFile v-else :name="entry.name" small />
          </button>
        </div>
      </div>
    </div>

    <div class="finderFoot" aria-live="polite">
      <span>已加载 {{ shown.length }} {{ query ? '个结果' : '项' }}</span>
      <span v-if="loading"><i class="el-icon-loading" /> 正在加载…</span>
      <button v-else-if="hasMore" class="finderLoadMore" type="button" @click="$emit('load-more')">{{ loadError || '向下滚动加载更多' }}</button>
      <span v-else> · 已全部加载</span>
      <span v-if="selected"> · 已选「{{ selected.name }}」</span>
      <span v-if="checked.length"> · 已勾选 {{ checked.length }} 个文件</span>
      <el-button v-if="selected" type="text" size="mini" aria-label="更多文件操作" @click="showContext($event, selected)">更多操作</el-button>
    </div>
    <KbContextMenu v-if="menu" :key="menu.key" :x="menu.x" :y="menu.y" :items="menuItems" @close="closeContext" @command="contextCommand" />
  </div>
</template>

<script>
import KbStatusTag from './KbStatusTag.vue'
import KbContextMenu from './KbContextMenu.vue'
import { finderActions } from '../utils/finderActions'
import { FILE_STATUS } from '../constants/status'
import { formatSize, formatTime } from '../utils/format'

const VIEWS = [
  { value: 'icons', label: '图标', icon: 'el-icon-menu' },
  { value: 'list', label: '列表', icon: 'el-icon-s-operation' },
  { value: 'columns', label: '分栏', icon: 'el-icon-s-grid' },
  { value: 'gallery', label: '画廊', icon: 'el-icon-picture-outline' }
]
const SORTS = [
  { key: 'name', label: '名称' },
  { key: 'kind', label: '类型' },
  { key: 'updatedAt', label: '修改时间' },
  { key: 'size', label: '大小' }
]
const GROUPS = ['文档', '表格', '图片', '文本', '其他']

function fileName(file) {
  return file.name || file.fileName || '未命名'
}
function extension(name) {
  const dot = String(name || '').lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}
function typeGroup(name) {
  const ext = extension(name)
  if (['pdf', 'doc', 'docx', 'ppt', 'pptx'].includes(ext)) return '文档'
  if (['xls', 'xlsx', 'csv', 'tsv'].includes(ext)) return '表格'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'].includes(ext)) return '图片'
  if (['md', 'txt', 'markdown', 'json', 'yaml', 'yml'].includes(ext)) return '文本'
  return '其他'
}
function kindLabel(name, folder) {
  if (folder) return '文件夹'
  const map = {
    pdf: 'PDF 文档', doc: 'Word 文档', docx: 'Word 文档',
    xls: 'Excel 表格', xlsx: 'Excel 表格', csv: 'CSV 表格',
    ppt: '演示文稿', pptx: '演示文稿', png: 'PNG 图片', jpg: 'JPEG 图片', jpeg: 'JPEG 图片',
    gif: 'GIF 图片', webp: 'WebP 图片', svg: 'SVG 图片', md: 'Markdown', txt: '纯文本',
    json: 'JSON', zip: '压缩包'
  }
  return map[extension(name)] || (extension(name) ? extension(name).toUpperCase() : '文件')
}
function stamp(entry) {
  const raw = entry.updatedAt || entry.createdAt
  return raw ? Date.parse(raw) || 0 : 0
}

const FinderFolder = {
  name: 'FinderFolder',
  functional: true,
  props: { small: Boolean, large: Boolean },
  render(h, ctx) {
    const cls = ['finderFolder', ctx.props.small ? 'is-small' : '', ctx.props.large ? 'is-large' : ''].filter(Boolean).join(' ')
    return h('span', { class: cls, attrs: { 'aria-hidden': 'true' } })
  }
}

const TONES = {
  pdf: '#d32a61', doc: '#1a85d4', docx: '#1a85d4', xls: '#199f43', xlsx: '#199f43', csv: '#199f43',
  ppt: '#d47628', pptx: '#d47628', png: '#d32a61', jpg: '#d47628', jpeg: '#d47628', gif: '#a631be',
  md: '#199f43', txt: '#84848a', json: '#d47628', zip: '#d47628'
}

const FinderFile = {
  name: 'FinderFile',
  functional: true,
  props: { name: String, small: Boolean, large: Boolean },
  render(h, ctx) {
    const ext = extension(ctx.props.name)
    const tone = TONES[ext] || '#84848a'
    const cls = ['finderPaper', ctx.props.small ? 'is-small' : '', ctx.props.large ? 'is-large' : ''].filter(Boolean).join(' ')
    return h('span', { class: cls, style: { color: tone } }, [
      h('i', { class: ctx.props.small ? 'el-icon-document' : 'el-icon-document' }),
      ext && !ctx.props.small ? h('b', ext.slice(0, 4)) : null
    ])
  }
}

const FinderActions = {
  name: 'FinderActions',
  functional: true,
  props: { entry: Object },
  render(h, ctx) {
    const entry = ctx.props.entry
    if (!entry) return null
    const emit = command => ctx.listeners.command && ctx.listeners.command(command, entry)
    const items = finderActions(entry)
    return h('div', { class: 'finderActs' }, items.map(([command, label]) => h('button', {
      attrs: { type: 'button' },
      class: command === 'delete' ? 'is-danger' : '',
      on: { click: () => emit(command) }
    }, label)))
  }
}

export default {
  name: 'KbFinderBrowser',
  components: { KbContextMenu, KbStatusTag, FinderFolder, FinderFile, FinderActions },
  props: {
    folders: { type: Array, default: () => [] },
    files: { type: Array, default: () => [] },
    title: { type: String, default: '全部文件' },
    query: { type: String, default: '' },
    status: { type: String, default: '' },
    searchLocked: { type: Boolean, default: false },
    loading: { type: Boolean, default: false },
    hasMore: { type: Boolean, default: false },
    loadError: { type: String, default: '' },
    canBack: { type: Boolean, default: false },
    canForward: { type: Boolean, default: false },
    fetchColumn: { type: Function, default: null }
  },
  data() {
    return {
      menu: null, menuSequence: 0,
      view: 'icons',
      sortKey: 'name',
      sortDir: 'asc',
      typeFilters: [],
      selectedKey: null,
      checked: [],
      columnEntries: [],
      columnLoading: false,
      trailKey: null,
      compact: false,
      narrow: false,
      views: VIEWS,
      sorts: SORTS,
      statuses: FILE_STATUS
    }
  },
  computed: {
    menuItems() { return finderActions(this.menu && this.menu.entry) },
    entries() {
      const folders = this.folders.map(folder => this.decorate({
        kind: 'folder',
        key: 'folder:' + folder.id,
        id: folder.id,
        name: folder.name || '未命名文件夹',
        updatedAt: folder.updatedAt || folder.createdAt,
        raw: folder
      }))
      const files = this.files.map(file => this.decorate({
        kind: 'file',
        key: 'file:' + file.id,
        id: file.id,
        name: fileName(file),
        updatedAt: file.updatedAt || file.createdAt,
        size: file.size != null ? file.size : file.byteSize,
        raw: file
      }))
      return folders.concat(files)
    },
    typeOptions() {
      const present = new Set(this.entries.filter(entry => entry.kind === 'file').map(entry => entry.group))
      return GROUPS.filter(group => present.has(group))
    },
    shown() {
      const query = String(this.query || '').trim().toLowerCase()
      const list = this.entries.filter(entry => {
        if (query && entry.name.toLowerCase().indexOf(query) === -1) return false
        if (!this.typeFilters.length) return true
        if (entry.kind === 'folder') return false
        return this.typeFilters.includes(entry.group)
      })
      const dir = this.sortDir === 'asc' ? 1 : -1
      return list.slice().sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
        let result = 0
        if (this.sortKey === 'size') result = (a.size || 0) - (b.size || 0)
        else if (this.sortKey === 'updatedAt') result = stamp(a) - stamp(b)
        else if (this.sortKey === 'kind') result = a.kindLabel.localeCompare(b.kindLabel, 'zh')
        else result = a.name.localeCompare(b.name, 'zh', { numeric: true, sensitivity: 'base' })
        if (!result) result = a.name.localeCompare(b.name, 'zh', { numeric: true })
        return result * dir
      })
    },
    selected() {
      return this.shown.find(entry => entry.key === this.selectedKey) || null
    },
    active() {
      return this.selected || this.shown[0] || null
    },
    emptyLabel() {
      if (this.loading) return '正在加载…'
      if (String(this.query || '').trim()) return '没有找到「' + String(this.query).trim() + '」'
      if (this.typeFilters.length || this.status) return '没有符合筛选的项目'
      return '此文件夹是空的'
    },
    chevron() {
      return this.sortDir === 'asc' ? 'el-icon-caret-top' : 'el-icon-caret-bottom'
    }
  },
  watch: {
    loading(value) { if (!value) this.$nextTick(this.fillViewport) },
    files() { this.pruneChecks() },
    selectedKey(key) {
      const entry = this.entries.find(item => item.key === key)
      this.columnEntries = []
      this.trailKey = entry && entry.kind === 'folder' ? key : null
      if (entry && entry.kind === 'folder' && this.view === 'columns') this.loadColumn(entry)
    },
    view(next) {
      if (next === 'columns' && this.selected && this.selected.kind === 'folder') this.loadColumn(this.selected)
    }
  },
  mounted() {
    this.measure()
    this.$nextTick(this.fillViewport)
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.measure())
      this.observer.observe(this.$el)
    }
  },
  beforeDestroy() {
    if (this.observer) this.observer.disconnect()
  },
  methods: {
    scrollToStart() {
      this.$el.querySelectorAll('.finderIcons, .finderList, .finderColumn, .finderStrip').forEach(el => { el.scrollTop = 0; el.scrollLeft = 0 })
    },
    primaryScroller() {
      return this.$el.querySelector('.finderIcons, .finderList, .finderColumn, .finderStrip')
    },
    fillViewport() {
      if (this.loading || !this.hasMore || this.loadError) return
      const el = this.primaryScroller()
      if (!el || !el.clientHeight) return
      const short = el.classList.contains('finderStrip') ? el.scrollWidth <= el.clientWidth + 1 : el.scrollHeight <= el.clientHeight + 1
      if (short) this.$emit('load-more')
    },
    onBrowserScroll(event) {
      if (this.loading || !this.hasMore || this.loadError) return
      const el = event.target
      if (el !== this.primaryScroller()) return
      const remaining = el.classList.contains('finderStrip') ? el.scrollWidth - el.scrollLeft - el.clientWidth : el.scrollHeight - el.scrollTop - el.clientHeight
      if (remaining < 320) this.$emit('load-more')
    },
    showContext(event, entry) {
      this.select(entry)
      const rect = event.currentTarget.getBoundingClientRect()
      this.menu = { entry, key: ++this.menuSequence, x: event.clientX || rect.left, y: event.clientY || rect.bottom }
    },
    closeContext() { this.menu = null; this.$nextTick(() => this.$el.focus({ preventScroll: true })) },
    contextCommand(command) { const entry = this.menu && this.menu.entry; this.closeContext(); this.run(command, entry) },
    decorate(entry) {
      entry.group = entry.kind === 'file' ? typeGroup(entry.name) : '文件夹'
      entry.kindLabel = kindLabel(entry.name, entry.kind === 'folder')
      entry.when = formatTime(entry.updatedAt)
      entry.sizeLabel = entry.kind === 'file' && entry.size != null ? formatSize(entry.size) : '—'
      return entry
    },
    measure() {
      const width = this.$el ? this.$el.clientWidth : 0
      this.compact = width > 0 && width < 560
      this.narrow = width > 0 && width < 860
    },
    select(entry) {
      this.selectedKey = entry ? entry.key : null
    },
    open(entry) {
      if (!entry) return
      this.select(entry)
      if (entry.kind === 'folder') this.$emit('open-folder', entry.raw)
      else this.$emit('open-file', entry.raw)
    },
    run(command, entry) {
      const target = entry || this.selected
      if (!target) return
      if (command === 'open') return this.open(target)
      if (command === 'acl' && target.kind === 'folder') {
        this.$emit('folder-acl', target.raw)
        return
      }
      this.$emit('command', { command, file: target.raw, kind: target.kind })
    },
    isChecked(entry) {
      return this.checked.some(file => file.id === entry.id)
    },
    toggleCheck(entry, on) {
      this.checked = this.checked.filter(file => file.id !== entry.id)
      if (on) this.checked.push(entry.raw)
      this.$emit('check', this.checked.slice())
    },
    pruneChecks() {
      const ids = new Set(this.files.map(file => file.id))
      const next = this.checked.filter(file => ids.has(file.id))
      if (next.length !== this.checked.length) {
        this.checked = next
        this.$emit('check', next.slice())
      }
      if (this.selected && this.selected.kind === 'file' && !ids.has(this.selected.id)) this.selectedKey = null
    },
    clearSelection() {
      this.checked = []
      this.selectedKey = null
      this.$emit('check', [])
    },
    selectAll(files) {
      this.checked = (files || []).slice()
      this.$emit('check', this.checked.slice())
    },
    toggleType(group, on) {
      this.typeFilters = on ? this.typeFilters.concat(group) : this.typeFilters.filter(item => item !== group)
    },
    toggleSort(key) {
      if (this.sortKey === key) this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc'
      else {
        this.sortKey = key
        this.sortDir = key === 'name' || key === 'kind' ? 'asc' : 'desc'
      }
    },
    async loadColumn(entry) {
      if (!this.fetchColumn) return
      const id = entry.id
      this.columnLoading = true
      try {
        const result = await this.fetchColumn(id)
        if (!this.selected || this.selected.id !== id) return
        const folders = (result.folders || []).map(folder => this.decorate({
          kind: 'folder', key: 'col:' + folder.id, id: folder.id, name: folder.name || '未命名文件夹', raw: folder
        }))
        const files = (result.files || []).map(file => this.decorate({
          kind: 'file', key: 'colfile:' + file.id, id: file.id, name: fileName(file),
          size: file.size != null ? file.size : file.byteSize, raw: file, updatedAt: file.updatedAt
        }))
        this.columnEntries = folders.concat(files)
      } catch (_) {
        this.columnEntries = []
      } finally {
        this.columnLoading = false
      }
    },
    onKeydown(event) {
      if ((event.metaKey || event.ctrlKey) && event.key === 'f') {
        event.preventDefault()
        if (this.$refs.search) this.$refs.search.focus()
        return
      }
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) return
      const target = event.target
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const list = this.shown
      if (!list.length) return
      if (event.key === 'Enter') {
        event.preventDefault()
        this.open(this.selected || list[0])
        return
      }
      const index = list.findIndex(entry => entry.key === this.selectedKey)
      const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
      const next = list[Math.min(list.length - 1, Math.max(0, (index < 0 ? 0 : index + step)))]
      if (next) {
        event.preventDefault()
        this.select(next)
      }
    }
  }
}
</script>

<style scoped lang="less">
.finder {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  height: 100%;
  box-sizing: border-box;
  border: 1px solid var(--ui-border);
  border-radius: 16px;
  background: var(--ui-surface);
  color: var(--ui-text);
  overflow: hidden;
  outline: none;
}
.finderBar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 8px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-surface-muted);
}
.finderNav, .finderTools { display: flex; align-items: center; gap: 4px; min-width: 0; }
.finderTools { justify-content: flex-end; }
.finderNav strong { margin-left: 6px; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.finderNav button, .finderGhost {
  width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent;
  color: var(--ui-text-secondary); cursor: pointer;
  &:hover { background: var(--ui-hover-overlay); color: var(--ui-text); }
  &:disabled { opacity: 0.35; cursor: default; }
}
.finderGhost { position: relative; }
.finderGhost.marked::after {
  content: ''; position: absolute; top: 5px; right: 5px; width: 6px; height: 6px; border-radius: 50%; background: var(--ui-primary);
}
.finderViews {
  display: flex; padding: 2px; border-radius: 10px; background: var(--ui-surface); border: 1px solid var(--ui-border);
  button {
    height: 28px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent;
    color: var(--ui-text-secondary); cursor: pointer; display: flex; align-items: center; gap: 4px; font-size: 12px;
    &.on { background: var(--ui-primary); color: var(--ui-on-primary); }
  }
}
.finderSort { width: 108px; }
.finderSearch {
  position: relative; display: flex; align-items: center; width: 168px; height: 28px;
  border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-surface);
  i { position: absolute; left: 8px; color: var(--ui-text-muted); font-size: 12px; }
  input {
    width: 100%; height: 100%; border: 0; background: transparent; padding: 0 8px 0 26px;
    color: var(--ui-text); outline: none; font-size: 13px;
  }
}
.finderPills {
  display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
  padding: 6px 10px; border-bottom: 1px solid var(--ui-border); background: var(--ui-surface-muted); font-size: 12px;
}
.finderPill {
  display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 6px;
  border-radius: 6px; background: var(--ui-primary-soft); color: var(--ui-primary);
  button { border: 0; background: transparent; color: inherit; cursor: pointer; padding: 0; }
}
.finderClear { border: 0; background: transparent; color: var(--ui-text-secondary); cursor: pointer; }
.finderBody { position: relative; flex: 1; min-height: 0; }
.finderLoadMore { border: 0; background: transparent; color: var(--ui-primary); cursor: pointer; font: inherit; }
.finderEmpty {
  height: 100%; display: flex; align-items: center; justify-content: center;
  color: var(--ui-text-secondary); font-size: 13px;
}
.finderIcons {
  height: 100%; overflow: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: 12px 4px; align-content: start; padding: 12px;
}
.finderTile {
  display: flex; flex-direction: column; align-items: center; gap: 6px; border: 0; background: transparent;
  cursor: pointer; padding: 0; color: inherit;
}
.finderGlyph { display: flex; width: 80px; height: 64px; align-items: center; justify-content: center; border-radius: 10px; }
.finderGlyph.on { background: var(--ui-hover-overlay); }
.finderName {
  max-width: 100%; padding: 1px 6px; border-radius: 4px; font-size: 12px; line-height: 1.3;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; text-align: center;
}
.finderName.on { background: var(--ui-primary); color: var(--ui-on-primary); }
.finderList { height: 100%; overflow: auto; }
.finderCols, .finderRow {
  display: grid; grid-template-columns: minmax(0, 1fr) 168px 88px 120px; gap: 8px; align-items: center;
  padding: 0 16px 0 16px;
}
.finderCols {
  position: sticky; top: 0; z-index: 1; height: 32px; border-bottom: 1px solid var(--ui-border);
  background: var(--ui-surface); color: var(--ui-text-secondary); font-size: 12px;
  button { border: 0; background: transparent; color: inherit; cursor: pointer; text-align: left; padding: 0; }
}
.finderRow {
  width: 100%; box-sizing: border-box; height: 36px; border: 0; border-bottom: 1px solid var(--ui-border); background: transparent;
  color: inherit; cursor: pointer; text-align: left; font-size: 13px;
  &:hover { background: var(--ui-hover-overlay); }
  &.on { background: var(--ui-primary); color: var(--ui-on-primary); }
}
.finderRowName { display: flex; align-items: center; gap: 8px; min-width: 0; }
.finderRowName em { font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.finderColumns { display: flex; height: 100%; min-width: 0; overflow: auto; }
.finderColumn { width: 240px; flex: none; height: 100%; overflow: auto; border-right: 1px solid var(--ui-border); padding: 6px; }
.finderColumn--note { color: var(--ui-text-secondary); font-size: 12px; padding: 12px; }
.finderColRow {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 28px; border: 0; border-radius: 8px;
  background: transparent; color: inherit; cursor: pointer; padding: 0 8px; text-align: left; font-size: 13px;
  em { flex: 1; min-width: 0; font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &:hover { background: var(--ui-hover-overlay); }
  &.on { background: var(--ui-primary); color: var(--ui-on-primary); }
  &.trail:not(.on) { background: var(--ui-hover-overlay); }
}
.finderPreview, .finderInfo {
  flex: 1; min-width: 220px; padding: 20px; display: flex; flex-direction: column; align-items: center; gap: 8px; overflow: auto;
}
.finderPreview strong, .finderInfo strong { font-size: 14px; text-align: center; word-break: break-word; }
.finderPreview p, .finderInfo p { margin: 0; color: var(--ui-text-secondary); font-size: 12px; }
.finderGallery { min-height: 0; overflow: hidden; display: grid; grid-template-columns: minmax(0, 1fr) 240px; grid-template-rows: minmax(0, 1fr) 80px; height: 100%; }
.finderStage { display: flex; align-items: center; justify-content: center; min-width: 0; }
.finderInfo { min-width: 0; box-sizing: border-box; border-left: 1px solid var(--ui-border); align-items: stretch; }
.finderInfoHead { display: flex; gap: 10px; align-items: center; }
.finderInfo dl { margin: 8px 0 0; }
.finderInfo dl div { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; margin-top: 6px; }
.finderInfo dt { color: var(--ui-text-secondary); }
.finderInfo dd { margin: 0; }
.finderStrip {
  grid-column-start: 1; grid-column-end: -1; display: flex; gap: 6px; align-items: center; overflow: auto;
  border-top: 1px solid var(--ui-border); padding: 8px; background: var(--ui-surface-muted);
  button {
    display: flex; align-items: center; justify-content: center; padding: 0;
    width: 56px; height: 56px; flex: none; border: 1px solid transparent; border-radius: 10px; background: transparent; cursor: pointer;
    .finderFolder { width: 36px; height: 28px; }
    .finderPaper { width: 32px; height: 40px; border-radius: 5px; background: var(--ui-surface); box-shadow: 0 1px 3px #18372b16; i { font-size: 22px; } }
    &:hover { background: var(--ui-hover-overlay); }
    &.on { border-color: var(--ui-border-strong); background: var(--ui-hover-overlay); }
  }
}
.finderFoot {
  min-height: 32px; flex-shrink: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px; padding: 3px 8px;
  border-top: 1px solid var(--ui-border); background: var(--ui-surface-muted);
  color: var(--ui-text-secondary); font-size: 12px;
}
.finderFolder {
  width: 52px; height: 40px; display: block;
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 50'%3E%3Cdefs%3E%3ClinearGradient id='b' x1='0' x2='0' y1='0' y2='1'%3E%3Cstop offset='0' stop-color='%233dabf5'/%3E%3Cstop offset='1' stop-color='%231d84dd'/%3E%3C/linearGradient%3E%3ClinearGradient id='f' x1='0' x2='0' y1='0' y2='1'%3E%3Cstop offset='0' stop-color='%237accfb'/%3E%3Cstop offset='1' stop-color='%2337a0ef'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M5 10c0-3.31 2.69-6 6-6h10.9c1.6 0 3.13.7 4.18 1.9l1.5 1.73a3.5 3.5 0 0 0 2.64 1.22H54c2.76 0 5 2.24 5 5V40c0 3.87-3.13 7-7 7H12c-3.87 0-7-3.13-7-7V10Z' fill='url(%23b)'/%3E%3Cpath d='M5 15.5h54V40c0 3.87-3.13 7-7 7H12c-3.87 0-7-3.13-7-7V15.5Z' fill='url(%23f)'/%3E%3C/svg%3E") center / contain no-repeat;
  filter: drop-shadow(0 1px 1px rgba(20, 40, 70, 0.18));
}
.finderFolder.is-small { width: 18px; height: 14px; filter: none; }
.finderFolder.is-large { width: 148px; height: 116px; }
.finderPaper {
  width: 48px; height: 60px; border-radius: 6px; background: #fff; color: #84848a;
  box-shadow: 0 1px 2px rgba(20, 30, 50, 0.12); display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 2px;
  i { font-size: 18px; }
  b { font-size: 9px; letter-spacing: 0.04em; text-transform: uppercase; }
}
.finderPaper.is-small { width: 16px; height: 16px; box-shadow: none; background: transparent; i { font-size: 14px; } }
.finderPaper.is-large { width: 120px; height: 156px; i { font-size: 36px; } b { font-size: 13px; } }
.finderActs { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; margin-top: 8px; }
.finderActs button {
  height: 26px; padding: 0 8px; border-radius: 7px; border: 1px solid var(--ui-border);
  background: var(--ui-surface); color: var(--ui-text); cursor: pointer; font-size: 12px;
  &:hover { border-color: var(--ui-border-strong); }
  &.is-danger { color: var(--ui-danger); }
}
@media (max-width: 860px) {
  .finderBar { grid-template-columns: 1fr; height: auto; padding: 8px; }
  .finder { height: 100%; min-height: 0; }
  .finderCols, .finderRow { grid-template-columns: minmax(0, 1fr) 72px; }
  .finderCols button:nth-child(2), .finderCols span, .finderRow > span:nth-child(2), .finderRow > span:nth-child(4) { display: none; }
  .finderGallery { grid-template-columns: 1fr; }
  .finderInfo { display: none; }
  .finderSearch { width: 120px; }
}
</style>
<style lang="less">
.finderFilterMenu.el-dropdown-menu { padding: 8px 12px 10px; min-width: 168px; }
.finderFilterMenu .finderFilterHead { margin: 8px 0 4px; font-size: 11px; color: var(--ui-text-muted); }
.finderFilterMenu .finderFilterChoice {
  display: block; width: 100%; text-align: left; border: 0; background: transparent;
  padding: 4px 0; cursor: pointer; color: var(--ui-text); font-size: 13px;
}
.finderFilterMenu .finderFilterChoice.on { color: var(--ui-primary); font-weight: 600; }
.finderFilterMenu .finderFilterEmpty { font-size: 12px; color: var(--ui-text-muted); }
.finderFilterMenu .el-checkbox { display: flex; margin: 0 0 4px; }
</style>
