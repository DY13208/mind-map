export function finderBackgroundActions(options = {}) {
  return [
    ['new-folder', '新建文件夹'],
    ['upload', '上传文件'],
    ['sep'],
    ...(options.canPaste ? [['paste', '粘贴', 'Ctrl+V']] : []),
    ['refresh', '刷新']
  ]
}

export function finderActions(entry, options = {}) {
  if (!entry) return []
  const paste = options.canPaste ? [['paste', '粘贴']] : []
  if (entry.kind === 'folder') return [
    ['open', '打开'], ['download', '下载'], ['copy', '复制'], ['cut', '剪切'], ...paste,
    ['search', '检索文件夹内容'], ['share', '分享'], ['rename', '重命名'], ['acl', '设置权限'],
    ['package', '检查技能目录'], ['delete', '删除']
  ]
  const file = entry.raw || {}
  return [
    ['open', '打开'],
    ...(file.status === 'stored' ? [] : [['parse', '查看解析'], ['data', '查看数据']]),
    ['copy', '复制'], ['cut', '剪切'], ...paste,
    ['acl', '设置权限'], ['share', '分享'], ['direct-link', '下载直链'], ['move', '移动到…'],
    ...(['archive', 'binary'].includes(file.processingKind) || file.status === 'stored' ? [] : [['reparse', '重新解析']]),
    ...(file.processingKind === 'archive' ? [['package', '检查 / 展开技能包']] : []), ['delete', '删除']
  ]
}
