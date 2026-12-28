<template>
  <div class="kb-folder-tree">
    <div class="kb-tree-head">
      <span>文件夹</span>
      <span class="kb-tree-actions">
        <el-tooltip content="搜索全部文件" :visible-arrow="false" placement="top">
          <el-button type="text" icon="el-icon-search" class="kb-icon-btn" aria-label="搜索全部文件" :aria-expanded="String(searchOpen)" @click="toggleSearch" />
        </el-tooltip>
        <el-tooltip content="新建文件夹" :visible-arrow="false" placement="top">
          <el-button type="text" icon="el-icon-folder-add" class="kb-icon-btn" aria-label="新建文件夹" @click="createFolder()" />
        </el-tooltip>
        <el-tooltip content="刷新" :visible-arrow="false" placement="top">
          <el-button type="text" icon="el-icon-refresh-right" class="kb-icon-btn" aria-label="刷新" @click="load" />
        </el-tooltip>
      </span>
    </div>
    <el-input v-if="searchOpen" ref="fileSearch" :value="searchQuery" size="small" prefix-icon="el-icon-search" placeholder="搜索全部文件名" aria-label="搜索全部文件名" clearable class="kb-tree-search" @input="$emit('search', $event)" @keydown.esc.native="closeSearch" />
    <div v-if="checkedFolders.length" class="kb-folder-batch">
      <span>已选 {{ checkedFolders.length }} 个文件夹</span>
      <el-button size="mini" icon="el-icon-lock" @click="$emit('batch-acl', checkedFolders.slice())">批量设置权限</el-button>
      <el-button type="text" size="mini" @click="clearChecked">清空</el-button>
    </div>
    <div class="kb-tree-root" :class="{ active: !value }" @click="select('')">
      <i class="el-icon-files" aria-hidden="true" />全部文件
    </div>
    <div v-if="error" class="kb-tree-hint">
      {{ error.kind === 'not_ready' ? '文件夹接口等待后端实现' : error.message }}
      <el-button type="text" class="kb-link" @click="load">重试</el-button>
    </div>
    <el-tree
      v-if="treeKey && !error"
      ref="tree"
      :key="treeKey"
      lazy
      show-checkbox
      check-strictly
      :load="loadNode"
      node-key="id"
      :props="treeProps"
      :expand-on-click-node="false"
      highlight-current
      empty-text="暂无文件夹：点右上角新建，或在上传面板选择文件夹上传"
      @node-click="onNodeClick"
      @check-change="onCheckedChange"
    >
      <span slot-scope="{ node, data }" class="kb-tree-node" :class="{ 'is-more': data.__more }">
        <template v-if="data.__more">
          <i :class="data.loading ? 'el-icon-loading' : 'el-icon-more-outline'" aria-hidden="true" />
          <span class="kb-tree-label">{{ data.loading ? '加载中…' : '加载更多' }}</span>
        </template>
        <template v-else>
          <i class="el-icon-folder" aria-hidden="true" />
          <span class="kb-tree-label" :title="data.name">{{ data.name }}</span>
          <button class="kb-tree-permission" type="button" :aria-label="`设置${data.name}的权限`" @click.stop="$emit('acl', { type: 'folder', id: data.id, name: data.name })"><i class="el-icon-lock" />权限</button>
          <el-dropdown trigger="click" size="small" @command="c => onCommand(c, data, node)" @click.native.stop>
            <i class="el-icon-more kb-tree-more" aria-label="更多" />
            <el-dropdown-menu slot="dropdown" :visible-arrow="false">
              <el-dropdown-item command="create" icon="el-icon-folder-add">新建文件夹</el-dropdown-item>
              <el-dropdown-item command="acl" icon="el-icon-lock">权限设置</el-dropdown-item>
              <el-dropdown-item command="rename" icon="el-icon-edit">重命名</el-dropdown-item>
              <el-dropdown-item command="delete" icon="el-icon-delete">删除</el-dropdown-item>
            </el-dropdown-menu>
          </el-dropdown>
        </template>
      </span>
    </el-tree>
    <KbDeleteDialog :visible.sync="deleteVisible" kind="folder" :name="deleteName" :folder-id="deleteTarget ? deleteTarget.id : ''" :busy="deleteBusy" :error="deleteError" @confirm="confirmDelete" />
  </div>
</template>
<script>
import kbApi from '../services/kbApi'
import KbDeleteDialog from './KbDeleteDialog.vue'
// 懒加载：展开节点时才按 parent_id 请求直接子级；子级过多时分页，末尾出现「加载更多」伪节点
const PAGE = 100
let moreSeq = 0
export default {
  name: 'KbFolderTree',
  components: { KbDeleteDialog },
  props: { value: { type: String, default: '' }, searchQuery: { type: String, default: '' } },
  data() {
    return {
      treeKey: 1,
      deleteVisible: false, deleteName: '', deleteBusy: false, deleteError: '', deleteTarget: null, deleteNode: null,
      searchOpen: false,
      error: null,
      checkedFolders: [],
      treeProps: {
        label: 'name',
        children: 'children',
        disabled: d => !!d.__more,
        isLeaf: d => !!d.__more || d.hasChildren === false || d.childCount === 0
      }
    }
  },
  methods: {
    toggleSearch() {
      if (this.searchOpen) return this.closeSearch()
      this.searchOpen = true
      this.$nextTick(() => { if (this.$refs.fileSearch) this.$refs.fileSearch.focus() })
    },
    closeSearch() {
      this.searchOpen = false
      this.$emit('search', '')
    },
    load() {
      this.error = null
      this.checkedFolders = []
      this.treeKey += 1
    },
    onCheckedChange() {
      const tree = this.$refs.tree
      this.checkedFolders = tree ? tree.getCheckedNodes().filter(f => !f.__more).map(f => ({ id: f.id, name: f.name })) : []
    },
    clearChecked() {
      if (this.$refs.tree) this.$refs.tree.setCheckedKeys([])
      this.checkedFolders = []
    },
    async fetch(parentId, cursor) {
      const { items, nextCursor } = await kbApi.listFolders({ parentId, limit: PAGE, cursor })
      if (!parentId && !cursor) this.$emit('roots', { items, hasMore: !!nextCursor })
      const list = items.map(f => ({ ...f }))
      if (nextCursor) list.push({ id: '__more_' + ++moreSeq, __more: true, parentId: parentId || '', cursor: nextCursor, loading: false })
      return list
    },
    async loadNode(node, resolve) {
      const parentId = node.level === 0 ? '' : node.data.id
      try {
        resolve(await this.fetch(parentId))
      } catch (e) {
        if (node.level === 0) this.error = e
        else this.$message.error(e.message)
        resolve([])
      }
    },
    async loadMore(data, node) {
      if (data.loading) return
      data.loading = true
      try {
        const list = await this.fetch(data.parentId, data.cursor)
        const tree = this.$refs.tree
        const parentNode = node.parent
        list.forEach(item => tree.append(item, parentNode.level === 0 ? null : parentNode))
        tree.remove(data)
      } catch (e) {
        data.loading = false
        this.$message.error(e.message)
      }
    },
    pathOf(node) {
      const path = []
      let n = node
      while (n && n.level > 0) {
        path.unshift({ id: n.data.id, name: n.data.name })
        n = n.parent
      }
      return path
    },
    onNodeClick(data, node) {
      if (data.__more) return this.loadMore(data, node)
      this.$emit('input', data.id)
      this.$emit('path', this.pathOf(node))
    },
    select(id) {
      if (!id) {
        this.$emit('input', '')
        this.$emit('path', [])
        if (this.$refs.tree) this.$refs.tree.setCurrentKey(null)
        return
      }
      const node = this.$refs.tree && this.$refs.tree.getNode(id)
      if (node) this.onNodeClick(node.data, node)
    },
    refreshNode(id) {
      this.clearChecked()
      const tree = this.$refs.tree
      const node = id && tree ? tree.getNode(id) : null
      if (!node) return this.load()
      node.loaded = false
      node.isLeaf = false
      node.childNodes.splice(0)
      node.expand()
    },
    async createFolder(parentId = this.value) {
      try {
        const { value } = await this.$prompt('文件夹名称', '新建文件夹', { inputPattern: /\S/, inputErrorMessage: '请输入名称', confirmButtonText: '创建', cancelButtonText: '取消' })
        await kbApi.createFolder({ name: value.trim(), parentId: parentId || undefined })
        this.$message.success('已创建')
        this.refreshNode(parentId)
      } catch (e) {
        if (e && e.__kb) this.$message.error(e.message)
      }
    },
    async onCommand(cmd, folder, node) {
      if (cmd === 'create') return this.createFolder(folder.id)
      if (cmd === 'acl') return this.$emit('acl', { type: 'folder', id: folder.id, name: folder.name })
      try {
        if (cmd === 'rename') {
          const { value } = await this.$prompt('新名称', '重命名文件夹', { inputValue: folder.name, inputPattern: /\S/, inputErrorMessage: '请输入名称', confirmButtonText: '保存', cancelButtonText: '取消' })
          await kbApi.renameFolder(folder.id, value.trim())
          this.$set(folder, 'name', value.trim())
        } else if (cmd === 'delete') {
          this.deleteTarget = folder
          this.deleteNode = node
          this.deleteName = folder.name || ''
          this.deleteError = ''
          this.deleteVisible = true
          return
        }
        this.$message.success('操作成功')
      } catch (e) {
        if (e && e.__kb) this.$message.error(e.message)
      }
    },
    async confirmDelete() {
      if (this.deleteBusy || !this.deleteTarget) return
      this.deleteBusy = true
      this.deleteError = ''
      try {
        await kbApi.deleteFolder(this.deleteTarget.id)
        if (this.value === this.deleteTarget.id) this.select('')
        if (this.deleteNode) this.$refs.tree.remove(this.deleteNode)
        this.onCheckedChange()
        this.deleteVisible = false
        this.$message.success('已删除')
      } catch (e) {
        this.deleteError = (e && e.message) || '删除失败，请重试'
      } finally {
        this.deleteBusy = false
      }
    }
  }
}
</script>
<style scoped lang="less">
.kb-folder-tree {
  font-size: 13px;
  color: var(--ui-text);
}
.kb-tree-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
  color: var(--ui-text-secondary);
  padding: 0 4px 6px;
}
.kb-icon-btn {
  padding: 4px;
  font-size: 16px;
  font-weight: 700;
  color: var(--ui-text-secondary);
  &:hover { color: var(--ui-primary); }
}
.kb-tree-actions { display: flex; align-items: center; }
.kb-tree-search { margin: 4px 0 10px; }
.kb-tree-root {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 8px;
  border-radius: var(--ui-radius-sm);
  cursor: pointer;
  font-weight: 600;
  &:hover { background: var(--ui-hover-overlay); }
  &.active { background: var(--ui-primary-soft); color: var(--ui-primary); }
}
.kb-link { color: var(--ui-primary); font-weight: 600; padding: 0 2px; &:hover, &:focus { color: var(--ui-primary-hover); } }
.kb-tree-node.is-more { color: var(--ui-primary); font-weight: 600; }
.kb-tree-hint {
  padding: 10px 8px;
  color: var(--ui-text-muted);
  line-height: 1.6;
}
.kb-tree-node {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding-right: 6px;
  i { font-weight: 700; }
}
.kb-tree-label {
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.5;
}
.kb-tree-more {
  color: var(--ui-text-muted);
}
.kb-folder-batch { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 0; font-size: 12px; }
.kb-tree-permission { border: 0; background: transparent; color: var(--ui-primary); font: inherit; font-size: 12px; padding: 4px; cursor: pointer; white-space: nowrap; }
.kb-tree-permission:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
.kb-tree-node:hover .kb-tree-more { visibility: visible; }
::v-deep .el-tree {
  background: transparent;
  color: var(--ui-text);
  // 多行空提示按内容撑开，避免默认绝对居中后覆盖上方的根目录。
  .el-tree__empty-block {
    min-height: 0;
    padding: 16px 8px 8px;
  }
  .el-tree__empty-text {
    position: static;
    display: block;
    width: auto;
    transform: none;
    font-size: 12px;
    line-height: 1.7;
    color: var(--ui-text-secondary);
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: left;
  }
  .el-tree-node__content { border-radius: var(--ui-radius-sm); height: auto; min-height: 32px; padding-top: 4px; padding-bottom: 4px; box-sizing: border-box; }
  .el-tree-node__content:hover { background: var(--ui-hover-overlay); }
  &.el-tree--highlight-current .el-tree-node.is-current > .el-tree-node__content {
    background: var(--ui-primary-soft);
    color: var(--ui-primary);
  }
}
</style>
