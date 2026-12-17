<template>
  <div
    class="finder"
    :class="{ 'is-toolbar-stacked': toolbarStacked }"
    tabindex="-1"
    data-slot="file-system"
    @keydown="onKeydown"
    @scroll.capture="onBrowserScroll"
  >
    <div class="finderBar">
      <div class="finderNav">
        <button type="button" aria-label="后退" title="后退" :disabled="!canBack && !(view === 'columns' && (columnPanels.length || columnPreview))" @click="goBack">
          <i class="el-icon-arrow-left" />
        </button>
        <button type="button" aria-label="前进" title="前进" :disabled="!canForward" @click="$emit('forward')">
          <i class="el-icon-arrow-right" />
        </button>
        <nav v-if="showCrumbs" ref="crumbs" class="finderCrumbs" aria-label="文件夹路径">
          <template v-for="(crumb, index) in crumbItems">
            <i v-if="index" :key="crumb.key + '-sep'" class="el-icon-arrow-right" aria-hidden="true" />
            <button
              :key="crumb.key"
              type="button"
              :title="crumb.name"
              :aria-current="index === crumbItems.length - 1 ? 'page' : null"
              :class="{ on: index === crumbItems.length - 1, 'is-drop': index !== crumbItems.length - 1 && dropKey === destKey(crumb.id) }"
              @click="goCrumb(index)"
              @dragover="onCrumbDragOver($event, crumb, index)"
              @dragleave="onCrumbDragLeave($event, crumb, index)"
              @drop="onCrumbDrop($event, crumb, index)"
            >{{ crumb.name }}</button>
          </template>
        </nav>
        <strong v-else-if="!compact">{{ title }}</strong>
      </div>
      <div class="finderViews" role="tablist" aria-label="视图">
        <button
          v-for="option in views"
          :key="option.value"
          type="button"
          role="tab"
          :aria-selected="view === option.value ? 'true' : 'false'"
          :title="option.label"
          :aria-label="option.label"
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
          <el-dropdown-menu slot="dropdown" class="kb-popper finderFilterMenu">
            <div class="finderFilterHead">文件类型</div>
            <el-checkbox
              v-for="group in typeOptions"
              :key="group"
              :value="typeFilters.includes(group)"
              @change="toggleType(group, $event)"
            >{{ group }}</el-checkbox>
            <div v-if="!typeOptions.length" class="finderFilterEmpty">当前没有可筛选的类型</div>
            <div class="finderFilterHead">解析状态</div>
            <button type="button" class="finderFilterChoice" :class="{ on: !status }" :aria-pressed="!status" @click="$emit('update:status', '')">全部状态</button>
            <button
              v-for="(meta, key) in statuses"
              :key="key"
              type="button"
              class="finderFilterChoice"
              :class="{ on: status === key }"
              :aria-pressed="status === key"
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
        <div class="finderPrimaryActions">
          <slot name="primary-action" />
          <button type="button" class="kbShareTrigger" aria-label="分享" :disabled="!selected" :title="selected ? '分享「' + selected.name + '」' : '先选择一个文件或文件夹'" @click="selected && run('share', selected)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.59 13.51 6.83 3.98M15.41 6.51 8.59 10.49" /></svg>
            <span v-if="!compact">分享</span>
          </button>
        </div>
      </div>
    </div>

    <div v-if="typeFilters.length" class="finderPills">
      <span v-for="group in typeFilters" :key="group" class="finderPill">
        {{ group }}
        <button type="button" :aria-label="'移除' + group + '筛选'" @click="toggleType(group, false)"><i class="el-icon-close" /></button>
      </span>
      <button type="button" class="finderClear" @click="typeFilters = []">清除</button>
    </div>

    <nav v-if="view === 'columns' && columnPanels.length" ref="columnPath" class="finderColumnPath" aria-label="文件夹路径">
      <button type="button" :class="{ 'is-drop': dropKey === destKey(folderId) }" @click="showColumn(0)" @dragover="onDestDragOver($event, folderId)" @dragleave="onDestDragLeave($event, folderId)" @drop="onDestDrop($event, folderId)">{{ title }}</button>
      <template v-for="(panel, index) in columnPanels">
        <i :key="panel.folder.key + '-separator'" class="el-icon-arrow-right" aria-hidden="true" />
        <button :key="panel.folder.key" type="button" :aria-current="index === columnPanels.length - 1 ? 'location' : null" :class="{ 'is-drop': dropKey === destKey(panel.folder.id) }" @click="showColumn(index + 1)" @dragover="onDestDragOver($event, panel.folder.id)" @dragleave="onDestDragLeave($event, panel.folder.id)" @drop="onDestDrop($event, panel.folder.id)">{{ panel.folder.name }}</button>
      </template>
    </nav>

    <div class="finderBody" :aria-busy="loading ? 'true' : 'false'" @contextmenu.prevent="onBackgroundContext">
      <div v-if="!shown.length" class="finderEmpty">{{ emptyLabel }}</div>

      <div v-else-if="view === 'icons'" class="finderIcons" role="listbox" aria-label="文件" @click.self="select(null)">
        <button
          v-for="entry in shown"
          :key="entry.key"
          type="button"
          role="option"
          :aria-selected="selectedKey === entry.key ? 'true' : 'false'"
          class="finderTile"
          :class="entryClass(entry, { on: selectedKey === entry.key })"
          draggable="true"
          @click.stop="select(entry)"
          @dblclick.stop="open(entry)"
          @contextmenu.prevent.stop="showContext($event, entry)"
          v-on="entryDrag(entry)"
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
          :class="entryClass(entry, { on: selectedKey === entry.key, checked: isChecked(entry) })"
          draggable="true"
          @click="select(entry)"
          @dblclick="open(entry)"
          @contextmenu.prevent.stop="showContext($event, entry)"
          v-on="entryDrag(entry)"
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

      <div v-else-if="view === 'columns'" class="finderColumns" :class="{ 'is-compact': compact }">
        <div
          v-for="column in visibleColumns"
          :key="column.id"
          v-show="!compact || !columnPreview"
          class="finderColumn"
          :data-column-index="column.index"
          role="group"
          :aria-label="column.label"
          :aria-busy="column.loading ? 'true' : 'false'"
        >
          <button
            v-for="entry in column.entries"
            :key="entry.key"
            type="button"
            class="finderColRow"
            :data-entry-key="entry.key"
            :class="entryClass(entry, { on: selectedKey === entry.key, trail: columnPanels[column.index] && columnPanels[column.index].folder.key === entry.key })"
            :aria-pressed="selectedKey === entry.key"
            :title="entry.name"
            draggable="true"
            @click="select(entry)"
            @dblclick.stop="entry.kind === 'folder' && open(entry)"
            @contextmenu.prevent.stop="showContext($event, entry)"
            v-on="entryDrag(entry)"
          >
            <FinderFolder v-if="entry.kind === 'folder'" small />
            <FinderFile v-else :name="entry.name" small />
            <em>{{ entry.name }}</em>
            <i v-if="entry.kind === 'folder'" class="el-icon-arrow-right" />
          </button>
          <p v-if="column.loading" class="finderColumnNote" role="status">正在加载…</p>
          <p v-else-if="column.error" class="finderColumnNote" role="alert">{{ column.error }}
            <button type="button" @click="loadColumn(columnPanels[column.index - 1])">重试</button>
          </p>
          <p v-else-if="!column.entries.length" class="finderColumnNote">此文件夹是空的</p>
        </div>
        <aside v-if="columnPreview" class="finderPreview" aria-label="文件预览">
          <header class="finderPreviewHeader">
            <button type="button" aria-label="返回当前文件夹" title="返回当前文件夹" @click="closeColumnPreview"><i class="el-icon-arrow-left" /></button>
            <FinderFile :name="columnPreview.name" small />
            <strong :title="columnPreview.name">{{ columnPreview.name }}</strong>
            <slot name="preview-actions" :file="columnPreview.raw" />
          </header>
          <div class="finderPreviewBody">
            <slot name="column-preview" :file="columnPreview.raw" />
          </div>
        </aside>
      </div>

      <div v-else class="finderGallery">
        <div class="finderStage" @contextmenu.prevent="onStageContext">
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
          <FinderActions :entry="active" :can-paste="canPaste" @command="run" />
        </aside>
        <div class="finderStrip" role="listbox" aria-label="文件">
          <button
            v-for="entry in shown"
            :key="entry.key"
            type="button"
            :title="entry.name"
            :class="entryClass(entry, { on: (active && active.key) === entry.key })"
            draggable="true"
            @click="select(entry)"
            @dblclick="open(entry)"
            @contextmenu.prevent.stop="showContext($event, entry)"
            v-on="entryDrag(entry)"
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
      <span v-if="clipboardHint"> · {{ clipboardHint }}</span>
      <span v-if="selected"> · 已选「{{ selected.name }}」</span>
      <span v-if="checked.length"> · 已勾选 {{ checked.length }} 个文件</span>
      <el-button v-if="selected" type="text" size="mini" aria-label="更多文件操作" @click="showContext($event, selected)">更多操作</el-button>
    </div>
    <KbContextMenu v-if="menu" :key="menu.key" :x="menu.x" :y="menu.y" :items="menuItems" :label="menu.background ? '文件夹操作' : '文件操作'" @close="closeContext" @command="contextCommand" />
  </div>
</template>

<script>
import KbStatusTag from './KbStatusTag.vue'
import KbContextMenu from './KbContextMenu.vue'
import { finderActions, finderBackgroundActions } from '../utils/finderActions'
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
  props: { entry: Object, canPaste: Boolean },
  render(h, ctx) {
    const entry = ctx.props.entry
    if (!entry) return null
    const emit = command => ctx.listeners.command && ctx.listeners.command(command, entry)
    const items = finderActions(entry, { canPaste: ctx.props.canPaste })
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
    fetchColumn: { type: Function, default: null },
    folderId: { type: String, default: '' },
    path: { type: Array, default: () => [] },
    pathFromRoot: { type: Boolean, default: true },
    canPaste: { type: Boolean, default: false },
    cutKeys: { type: Array, default: () => [] },
    clipboardHint: { type: String, default: '' }
  },
  data() {
    return {
      menu: null, menuSequence: 0, dragging: null, dropKey: '',
      view: 'icons',
      sortKey: 'name',
      sortDir: 'asc',
      typeFilters: [],
      selectedKey: null,
      checked: [],
      columnPanels: [],
      compact: false,
      narrow: false,
      toolbarStacked: false,
      views: VIEWS,
      sorts: SORTS,
      statuses: FILE_STATUS
    }
  },
  computed: {
    menuItems() {
      if (this.menu && this.menu.background) return finderBackgroundActions({ canPaste: this.canPaste })
      return finderActions(this.menu && this.menu.entry, { canPaste: this.canPaste })
    },
    entries() {
      return this.folders.map(folder => this.decorate('folder', folder))
        .concat(this.files.map(file => this.decorate('file', file)))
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
    columns() {
      const root = { id: 'root', index: 0, label: this.title, entries: this.shown }
      return [root].concat(this.columnPanels.map((panel, index) => ({
        id: panel.folder.key,
        index: index + 1,
        label: panel.folder.name,
        entries: panel.entries,
        loading: panel.loading,
        error: panel.error
      })))
    },
    columnEntries() {
      return [].concat(...this.columnPanels.map(panel => panel.entries))
    },
    columnPreview() {
      return this.view === 'columns' && this.selected?.kind === 'file' ? this.selected : null
    },
    visibleColumns() {
      return this.columns.slice(this.compact || (this.narrow && this.columnPreview) ? -1 : -2)
    },
    selected() {
      const entries = this.view === 'columns' ? this.shown.concat(this.columnEntries) : this.shown
      return entries.find(entry => entry.key === this.selectedKey) || null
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
    },
    crumbItems() {
      const items = Array.isArray(this.path) ? this.path.filter(item => item && item.id) : []
      if (this.folderId && !items.length) return []
      const crumbs = items.map(item => ({ id: item.id, key: item.id, name: item.name || '未命名文件夹' }))
      if (!this.folderId || this.pathFromRoot) crumbs.unshift({ id: '', key: 'root', name: '全部文件' })
      return crumbs
    },
    showCrumbs() { return !this.searchLocked && this.crumbItems.length > 0 }
  },
  watch: {
    loading(value) { if (!value) this.$nextTick(this.fillViewport) },
    files() { this.pruneChecks() },
    folderId() { this.showColumn(0); this.dropKey = '' },
    path() { this.$nextTick(this.scrollCrumbs) },
    view(next) {
      if (next === 'columns' && this.selected?.kind === 'folder') this.select(this.selected)
      if (next !== 'columns') this.showColumn(0, this.selectedKey)
      this.$nextTick(this.fillViewport)
    },
    typeFilters() {
      const firstFolder = this.columnPanels[0]?.folder
      if (firstFolder && !this.shown.some(entry => entry.key === firstFolder.key)) this.showColumn(0)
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
    this.columnPanels.forEach(panel => panel.controller?.abort())
  },
  methods: {
    scrollToStart() {
      this.$el.querySelectorAll('.finderIcons, .finderList, .finderColumn, .finderStrip').forEach(el => { el.scrollTop = 0; el.scrollLeft = 0 })
    },
    primaryScroller() {
      return this.$el.querySelector('.finderIcons, .finderList, .finderColumn[data-column-index="0"], .finderStrip')
    },
    fillViewport() {
      if (this._isDestroyed || !this.$el) return
      const scrollers = this.view === 'columns'
        ? this.$el.querySelectorAll('.finderColumn')
        : [this.primaryScroller()]
      Array.from(scrollers).forEach(el => {
        if (!el || !el.clientHeight) return
        const short = el.classList.contains('finderStrip') ? el.scrollWidth <= el.clientWidth + 1 : el.scrollHeight <= el.clientHeight + 1
        if (short) this.loadFromScroller(el)
      })
    },
    onBrowserScroll(event) {
      const el = event.target
      if (!el.classList || (!el.classList.contains('finderColumn') && el !== this.primaryScroller())) return
      const remaining = el.classList.contains('finderStrip') ? el.scrollWidth - el.scrollLeft - el.clientWidth : el.scrollHeight - el.scrollTop - el.clientHeight
      if (remaining < 320) this.loadFromScroller(el)
    },
    loadFromScroller(el) {
      const index = Number(el.dataset.columnIndex) || 0
      if (!index) {
        if (!this.loading && this.hasMore && !this.loadError) this.$emit('load-more')
        return
      }
      const panel = this.columnPanels[index - 1]
      if (panel?.cursor && !panel.error) this.loadColumn(panel)
    },
    showContext(event, entry) {
      this.select(entry)
      this.openContext(event, entry)
    },
    openContext(event, entry) {
      const rect = event.currentTarget.getBoundingClientRect()
      this.menu = { entry, key: ++this.menuSequence, x: event.clientX || rect.left, y: event.clientY || rect.bottom }
    },
    onStageContext(event) {
      if (!this.active) return
      event.stopPropagation()
      this.showContext(event, this.active)
    },
    onBackgroundContext(event) {
      const target = event.target
      if (target && target.closest) {
        if (target.closest('.finderPreview') && this.columnPreview) {
          this.openContext(event, this.columnPreview)
          return
        }
        if (target.closest('.finderInfo') && this.active) {
          this.openContext(event, this.active)
          return
        }
      }
      const column = target && target.closest && target.closest('.finderColumn')
      const index = column ? Number(column.dataset.columnIndex) || 0 : 0
      let folderId = this.folderId || ''
      let folderName = this.title
      if (index > 0) {
        const panel = this.columnPanels[index - 1]
        if (panel && panel.folder) {
          folderId = panel.folder.id || ''
          folderName = panel.folder.name || folderName
        }
      }
      this.menu = {
        entry: null,
        background: true,
        folderId,
        folderName,
        key: ++this.menuSequence,
        x: event.clientX,
        y: event.clientY
      }
    },
    closeContext() { this.menu = null; this.$nextTick(() => this.$el.focus({ preventScroll: true })) },
    contextCommand(command) {
      const menu = this.menu
      this.closeContext()
      if (menu && menu.background) {
        if (command === 'refresh' && menu.folderId && menu.folderId !== (this.folderId || '')) {
          this.reloadColumnFolder(menu.folderId)
          return
        }
        this.$emit('command', { command, kind: 'background', folderId: menu.folderId || '', folderName: menu.folderName || '' })
        return
      }
      this.run(command, menu && menu.entry)
    },
    reloadColumnFolder(folderId) {
      const id = String(folderId || '')
      if (!id || id === String(this.folderId || '')) return
      const panel = this.columnPanels.find(item => item.folder && String(item.folder.id) === id)
      if (!panel) return
      panel.controller && panel.controller.abort()
      panel.entries = []
      panel.cursor = ''
      panel.error = ''
      this.loadColumn(panel)
    },
    decorate(kind, raw) {
      const entry = {
        kind, raw, id: raw.id, key: kind + ':' + raw.id,
        name: kind === 'folder' ? raw.name || '未命名文件夹' : fileName(raw),
        updatedAt: raw.updatedAt || raw.createdAt,
        size: raw.size != null ? raw.size : raw.byteSize
      }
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
      this.toolbarStacked = width > 0 && width < 1060
    },
    select(entry) {
      this.selectedKey = entry ? entry.key : null
      if (this.view !== 'columns' || !entry) return
      const index = this.columns.findIndex(column => column.entries.some(item => item.key === entry.key))
      if (index < 0) return
      const current = this.columnPanels[index]
      if (entry.kind === 'folder' && current?.folder.key === entry.key) {
        this.showColumn(index + 1, entry.key)
      } else {
        this.showColumn(index, entry.key)
        if (entry.kind === 'folder' && this.fetchColumn) {
          const panel = { folder: entry, entries: [], cursor: '', loading: false, error: '', controller: null }
          this.columnPanels.push(panel)
          this.loadColumn(panel)
          this.$nextTick(() => {
            const path = this.$refs.columnPath
            if (path) path.scrollLeft = path.scrollWidth
          })
        }
      }
    },
    showColumn(index, selectedKey = null) {
      this.columnPanels.slice(index).forEach(panel => panel.controller?.abort())
      this.columnPanels = this.columnPanels.slice(0, index)
      this.selectedKey = selectedKey
      this.$nextTick(this.fillViewport)
    },
    goBack() {
      if (this.columnPreview) this.closeColumnPreview()
      else if (this.view === 'columns' && this.columnPanels.length) this.showColumn(this.columnPanels.length - 1)
      else this.$emit('back')
    },
    closeColumnPreview() {
      const key = this.selectedKey
      this.selectedKey = null
      this.$nextTick(() => {
        const row = Array.from(this.$el.querySelectorAll('.finderColRow')).find(el => el.dataset.entryKey === key)
        if (row) row.focus({ preventScroll: true })
        this.fillViewport()
      })
    },
    open(entry) {
      if (!entry) return
      if (entry.kind === 'folder' && this.view === 'columns') {
        const index = this.columns.findIndex(column => column.entries.some(item => item.key === entry.key))
        if (index >= 0) this.$emit('open-folder', entry.raw, this.columnPanels.slice(0, index).map(panel => panel.folder.raw))
        return
      }
      this.select(entry)
      if (entry.kind === 'folder') this.$emit('open-folder', entry.raw)
      else if (this.view !== 'columns') this.$emit('open-file', entry.raw)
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
    },
    clearSelection() {
      this.checked = []
      this.showColumn(0)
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
    async loadColumn(panel) {
      if (!panel || panel.loading) return
      panel.loading = true
      panel.error = ''
      panel.controller = new AbortController()
      try {
        const result = await this.fetchColumn(panel.folder.id, panel.cursor, panel.controller.signal)
        if (!this.columnPanels.includes(panel)) return
        const entries = new Map(panel.entries.map(entry => [entry.key, entry]))
        result.items.forEach(({ kind, resource }) => {
          const entry = this.decorate(kind, resource)
          entries.set(entry.key, entry)
        })
        panel.entries = Array.from(entries.values())
        // Avoid continuously requesting a cursor that the server didn't advance.
        panel.cursor = result.nextCursor !== panel.cursor ? result.nextCursor : ''
      } catch (error) {
        if (this.columnPanels.includes(panel)) panel.error = error.message || '加载失败'
      } finally {
        if (this.columnPanels.includes(panel)) {
          panel.loading = false
          panel.controller = null
          this.$nextTick(this.fillViewport)
        }
      }
    },
    entryClass(entry, extra) {
      return Object.assign({}, extra, {
        'is-drop': entry.kind === 'folder' && this.dropKey === entry.key,
        'is-cut': this.cutKeys.includes(entry.key)
      })
    },
    entryDrag(entry) {
      return {
        dragstart: event => this.onItemDragStart(event, entry),
        dragend: () => this.onItemDragEnd(),
        dragover: event => this.onItemDragOver(event, entry),
        dragleave: event => this.onItemDragLeave(event, entry),
        drop: event => this.onItemDrop(event, entry)
      }
    },
    dragPayload(entry) {
      if (entry.kind === 'file' && this.isChecked(entry)) {
        return this.checked.filter(file => file && file.id).map(file => ({
          kind: 'file', id: file.id, name: fileName(file), folderId: file.folderId || null, parentId: null
        }))
      }
      return [{
        kind: entry.kind,
        id: entry.id,
        name: entry.name,
        folderId: entry.kind === 'file' ? (entry.raw.folderId || null) : null,
        parentId: entry.kind === 'folder' ? (entry.raw.parentId || null) : null
      }]
    },
    onItemDragStart(event, entry) {
      const items = this.dragPayload(entry).filter(item => item.id)
      if (!items.length) { event.preventDefault(); return }
      this.dragging = items
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-kb-move', '1')
      event.dataTransfer.setData('text/plain', items.map(item => item.name).join('\n'))
    },
    onItemDragEnd() { this.dragging = null; this.dropKey = '' },
    canDropOn(id) {
      return !!(this.dragging && this.dragging.length && !this.dragging.some(item => item.kind === 'folder' && item.id === id))
    },
    destKey(id) { return 'dest:' + (id || 'root') },
    onItemDragOver(event, entry) {
      if (entry.kind !== 'folder' || !this.canDropOn(entry.id)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      this.dropKey = entry.key
    },
    onItemDragLeave(event, entry) {
      if (event.currentTarget.contains(event.relatedTarget)) return
      if (this.dropKey === entry.key) this.dropKey = ''
    },
    onItemDrop(event, entry) {
      if (entry.kind !== 'folder' || !this.canDropOn(entry.id)) return
      event.preventDefault()
      event.stopPropagation()
      const items = this.dragging
      this.dragging = null
      this.dropKey = ''
      if (items && items.length) this.$emit('transfer', { items, destId: entry.id, destName: entry.name })
    },
    onDestDragOver(event, id) {
      if (!this.canDropOn(id || null)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      this.dropKey = this.destKey(id)
    },
    onDestDragLeave(event, id) {
      if (event.currentTarget.contains(event.relatedTarget)) return
      if (this.dropKey === this.destKey(id)) this.dropKey = ''
    },
    scrollCrumbs() {
      const el = this.$refs.crumbs
      if (el) el.scrollLeft = el.scrollWidth
    },
    goCrumb(index) {
      if (index === this.crumbItems.length - 1) return
      const target = this.crumbItems[index]
      const next = target.id ? this.path.slice(0, this.path.findIndex(item => item.id === target.id) + 1) : []
      this.$emit('navigate-path', next.map(item => ({ id: item.id, name: item.name })))
    },
    onCrumbDragOver(event, crumb, index) {
      if (index === this.crumbItems.length - 1) return
      this.onDestDragOver(event, crumb.id)
    },
    onCrumbDragLeave(event, crumb, index) {
      if (index === this.crumbItems.length - 1) return
      this.onDestDragLeave(event, crumb.id)
    },
    onCrumbDrop(event, crumb, index) {
      if (index === this.crumbItems.length - 1) return
      this.onDestDrop(event, crumb.id)
    },
    onDestDrop(event, id) {
      if (!this.canDropOn(id || null)) return
      event.preventDefault()
      event.stopPropagation()
      const items = this.dragging
      this.dragging = null
      this.dropKey = ''
      if (items && items.length) this.$emit('transfer', { items, destId: id || null })
    },
    onKeydown(event) {
      const target = event.target
      if (target?.closest?.('.finderPreview')) return
      if ((event.metaKey || event.ctrlKey) && event.key === 'f') {
        event.preventDefault()
        if (this.$refs.search) this.$refs.search.focus()
        return
      }
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) return
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        (this.view === 'columns' && event.key === 'Enter' && target.closest('button, a')))) return
      const index = Number(target?.closest?.('.finderColumn')?.dataset.columnIndex)
      const list = this.view === 'columns'
        ? (this.columns[index] || this.columns[this.columns.length - 1]).entries
        : this.shown
      if (!list.length) return
      if (event.key === 'Enter') {
        event.preventDefault()
        this.open(this.selected || list[0])
        return
      }
      const selectedIndex = list.findIndex(entry => entry.key === this.selectedKey)
      const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
      const next = list[Math.min(list.length - 1, Math.max(0, (selectedIndex < 0 ? 0 : selectedIndex + step)))]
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
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  flex-shrink: 0;
  padding: 8px;
  box-sizing: border-box;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-surface-muted);
}
.finderNav, .finderTools { display: flex; align-items: center; gap: 4px; min-width: 0; }
.finderTools { justify-content: flex-end; flex-wrap: wrap; }
.finderTools > * { flex-shrink: 0; }
.finderPrimaryActions { display: inline-flex; align-items: center; gap: 6px; flex-wrap: nowrap; }
.finderNav button { flex-shrink: 0; }
.finder.is-toolbar-stacked {
  .finderBar { grid-template-columns: minmax(0, 1fr) auto; }
  .finderTools { grid-column-start: 1; grid-column-end: -1; }
}
.finderNav strong { margin-left: 6px; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.finderCrumbs {
  display: flex; align-items: center; gap: 2px; min-width: 0; margin-left: 4px; overflow-x: auto;
  scrollbar-width: none;
  &::-webkit-scrollbar { display: none; }
  i { flex: none; font-size: 11px; color: var(--ui-text-secondary); }
  button {
    width: auto; max-width: 168px; height: 24px; padding: 0 6px; border-radius: 6px;
    font-size: 13px; line-height: 24px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  button.on { color: var(--ui-text); font-weight: 600; cursor: default; }
  button.is-drop { box-shadow: inset 0 0 0 2px var(--ui-primary); background: var(--ui-primary-soft, var(--ui-hover-overlay)); color: var(--ui-text); }
}
.finderNav button, .finderGhost {
  width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent;
  color: var(--ui-text-secondary); cursor: pointer;
  &:hover { background: var(--ui-hover-overlay); color: var(--ui-text); }
  &:disabled { opacity: 0.35; cursor: default; }
}
.finderNav .finderCrumbs button {
  width: auto; max-width: 168px; height: 24px; padding: 0 6px; border-radius: 6px;
  font-size: 13px; line-height: 24px;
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
    width: 100%; min-width: 0; height: 100%; box-sizing: border-box; border: 0; background: transparent; padding: 0 8px 0 26px;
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
  &.is-drop .finderGlyph { box-shadow: inset 0 0 0 2px var(--ui-primary); background: var(--ui-primary-soft, var(--ui-hover-overlay)); }
  &.is-cut { opacity: 0.45; }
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
  &.is-drop { box-shadow: inset 0 0 0 2px var(--ui-primary); }
  &.is-cut { opacity: 0.45; }
}
.finderRowName { display: flex; align-items: center; gap: 8px; min-width: 0; }
.finderRowName em { font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.finderColumnPath {
  display: flex; flex: none; align-items: center; gap: 4px; padding: 0 8px; min-width: 0; overflow-x: auto;
  border-bottom: 1px solid var(--ui-border); color: var(--ui-text-secondary);
  i { font-size: 11px; flex: none; }
  button { flex: none; min-height: 32px; padding: 0 6px; border: 0; border-radius: 6px; color: inherit; background: transparent; cursor: pointer; }
  button:hover { background: var(--ui-hover-overlay); }
  button.is-drop { box-shadow: inset 0 0 0 2px var(--ui-primary); }
}
.finderColumns { display: flex; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
.finderColumn {
  flex: 0 0 clamp(156px, 27%, 240px); min-width: 0; height: 100%; box-sizing: border-box; overflow: auto;
  overscroll-behavior-y: contain; border-right: 1px solid var(--ui-border); padding: 6px;
}
.finderColumns.is-compact .finderColumn { flex: 1; border-right: 0; }
.finderColumnNote {
  margin: 0; padding: 10px 8px; font-size: 12px; color: var(--ui-text-secondary);
  button { display: block; min-height: 32px; padding: 0; border: 0; color: var(--ui-primary); background: transparent; cursor: pointer; }
}
.finderColRow {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 28px; border: 0; border-radius: 8px;
  background: transparent; color: inherit; cursor: pointer; padding: 0 8px; text-align: left; font-size: 13px;
  em { flex: 1; min-width: 0; font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &:hover { background: var(--ui-hover-overlay); }
  &.on { background: var(--ui-primary); color: var(--ui-on-primary); }
  &.trail:not(.on) { background: var(--ui-hover-overlay); }
  &.is-drop { box-shadow: inset 0 0 0 2px var(--ui-primary); }
  &.is-cut { opacity: 0.45; }
}
.finderPreview { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.finderPreviewHeader {
  display: flex; flex: none; align-items: center; gap: 8px; min-height: 44px; padding: 0 10px; border-bottom: 1px solid var(--ui-border);
  background: var(--ui-surface-muted);
  strong { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
  button, a { display: grid; flex: none; place-items: center; width: 36px; height: 36px; padding: 0; border: 0; border-radius: 7px; background: transparent; color: inherit; cursor: pointer; text-decoration: none; }
  button:hover, a:hover { background: var(--ui-hover-overlay); }
}
.finderPreviewBody { flex: 1; display: flex; min-width: 0; min-height: 0; overflow: hidden; }
.finderInfo {
  flex: 1; min-width: 220px; padding: 20px; display: flex; flex-direction: column; align-items: center; gap: 8px; overflow: auto;
}
.finderInfo strong { font-size: 14px; text-align: center; word-break: break-word; }
.finderInfo p { margin: 0; color: var(--ui-text-secondary); font-size: 12px; }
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
    &.is-drop { box-shadow: inset 0 0 0 2px var(--ui-primary); }
    &.is-cut { opacity: 0.45; }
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
.kbShareTrigger {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 32px; padding: 0 12px;
  border: 1px solid var(--ui-border); border-radius: 6px; background: var(--ui-surface); color: var(--ui-text-secondary);
  font-size: 13px; font-weight: 500; line-height: 1; cursor: pointer;
  svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  &:hover:not(:disabled) { background: var(--ui-primary-soft); color: var(--ui-primary); border-color: var(--ui-primary); }
  &:disabled { opacity: 0.5; cursor: not-allowed; }
}
.finderActs { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; margin-top: 8px; }
.finderActs button {
  height: 26px; padding: 0 8px; border-radius: 7px; border: 1px solid var(--ui-border);
  background: var(--ui-surface); color: var(--ui-text); cursor: pointer; font-size: 12px;
  &:hover { border-color: var(--ui-border-strong); }
  &.is-danger { color: var(--ui-danger); }
}
@media (max-width: 860px) {
  .finder { height: 100%; min-height: 0; }
  .finderCols, .finderRow { grid-template-columns: minmax(0, 1fr) 72px; }
  .finderCols button:nth-child(2), .finderCols span, .finderRow > span:nth-child(2), .finderRow > span:nth-child(4) { display: none; }
  .finderGallery { grid-template-columns: 1fr; }
  .finderInfo { display: none; }
  .finderSearch { width: 120px; }
}
@media (pointer: coarse) {
  .finderColRow, .finderColumnPath button, .finderPreviewHeader button, .finderPreviewHeader a { min-height: 44px; }
}
</style>
<style lang="less">
.finderFilterMenu.el-dropdown-menu { padding: 8px 12px 10px; min-width: 168px; }
.finderFilterMenu .finderFilterHead { margin: 8px 0 4px; font-size: 11px; color: var(--ui-text-muted); }
.finderFilterMenu .finderFilterChoice {
  display: block; width: 100%; text-align: left; border: 0; background: transparent;
  min-height: 30px; padding: 4px 6px; border-radius: 6px; cursor: pointer; color: var(--ui-text); font-size: 13px;
  &:hover, &:focus-visible { background: var(--ui-primary-soft); }
  &:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: -2px; }
}
.finderFilterMenu .finderFilterChoice.on { color: var(--ui-primary); font-weight: 600; }
.finderFilterMenu .finderFilterEmpty { font-size: 12px; color: var(--ui-text-muted); }
.finderFilterMenu .el-checkbox { display: flex; align-items: center; min-height: 26px; margin: 0 0 4px; color: var(--ui-text); }
.finderFilterMenu .el-checkbox__inner { border-color: var(--ui-border); background: var(--ui-surface); }
.finderFilterMenu .el-checkbox__input.is-checked .el-checkbox__inner { border-color: var(--ui-primary); background: var(--ui-primary); }
.finderFilterMenu .el-checkbox__input.is-checked .el-checkbox__inner::after { border-color: var(--ui-on-primary); }
.finderFilterMenu .el-checkbox__input.is-checked + .el-checkbox__label { color: var(--ui-primary); }
@media (pointer: coarse) {
  .finderFilterMenu .finderFilterChoice, .finderFilterMenu .el-checkbox { min-height: 44px; }
}
</style>
