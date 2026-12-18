import {
  getStrWithBrFromHtml,
  checkNodeOuter,
  focusInput,
  selectAllInput,
  htmlEscape,
  handleInputPasteText,
  checkSmmFormatData,
  getTextFromHtml,
  isWhite,
  getVisibleColorFromTheme,
  trimNodeEditText
} from '../../utils'
import {
  ERROR_TYPES,
  CONSTANTS,
  noneRichTextNodeLineHeight
} from '../../constants/constant'
import mapRefUtil from '../../utils/mapRef'

const SMM_NODE_EDIT_WRAP = 'smm-node-edit-wrap'

//  节点文字编辑类
export default class TextEdit {
  //  构造函数
  constructor(renderer) {
    this.renderer = renderer
    this.mindMap = renderer.mindMap
    // 当前编辑的节点
    this.currentNode = null
    // 文本编辑框
    this.textEditNode = null
    // 文本编辑框是否显示
    this.showTextEdit = false
    // 如果编辑过程中缩放画布了，那么缓存当前编辑的内容
    this.cacheEditingText = ''
    this.editSessionId = null
    this.isEditSessionComposing = false
    this.hasBodyMousedown = false
    this.textNodePaddingX = 5
    this.textNodePaddingY = 3
    this.isNeedUpdateTextEditNode = false
    this.mindMap.addEditNodeClass(SMM_NODE_EDIT_WRAP)
    this.bindEvent()
  }

  //  事件
  bindEvent() {
    this.show = this.show.bind(this)
    this.onScale = this.onScale.bind(this)
    this.onKeydown = this.onKeydown.bind(this)
    // 节点双击事件：子脑图节点打开预览，不进入文字编辑
    this.mindMap.on('node_dblclick', (node, e, isInserting) => {
      if (
        !isInserting &&
        node &&
        mapRefUtil.normalizeMapRef(node.getData && node.getData('mapRef'))
      ) {
        const ref = mapRefUtil.normalizeMapRef(node.getData('mapRef'))
        this.mindMap.emit('map_ref_click', node, ref)
        return
      }
      this.show({ node, e, isInserting })
    })
    // 点击事件
    this.mindMap.on('draw_click', () => {
      // 隐藏文本编辑框
      this.hideEditTextBox()
    })
    this.mindMap.on('body_mousedown', () => {
      this.hasBodyMousedown = true
    })
    this.mindMap.on('body_click', () => {
      if (!this.hasBodyMousedown) return
      this.hasBodyMousedown = false
      // 隐藏文本编辑框
      if (this.mindMap.opt.isEndNodeTextEditOnClickOuter) {
        this.hideEditTextBox()
      }
    })
    this.mindMap.on('svg_mousedown', () => {
      // 隐藏文本编辑框
      this.hideEditTextBox()
    })
    // 展开收缩按钮点击事件
    this.mindMap.on('expand_btn_click', () => {
      this.hideEditTextBox()
    })
    // 节点激活前事件
    this.mindMap.on('before_node_active', () => {
      this.hideEditTextBox()
    })
    // 鼠标滚动事件
    this.mindMap.on('mousewheel', () => {
      if (
        this.mindMap.opt.mousewheelAction === CONSTANTS.MOUSE_WHEEL_ACTION.MOVE
      ) {
        this.hideEditTextBox()
      }
    })
    // 注册编辑快捷键
    this.mindMap.keyCommand.addShortcut('F2', () => {
      if (this.renderer.activeNodeList.length <= 0) {
        return
      }
      this.show({
        node: this.renderer.activeNodeList[0],
        forceEdit: true
      })
    })
    this.mindMap.on('scale', this.onScale)
    // 监听按键事件，判断是否自动进入文本编辑模式
    if (this.mindMap.opt.enableAutoEnterTextEditWhenKeydown) {
      window.addEventListener('keydown', this.onKeydown)
    }
    this.mindMap.on('beforeDestroy', () => {
      this.unBindEvent()
    })
    this.mindMap.on('after_update_config', (opt, lastOpt) => {
      if (
        opt.openRealtimeRenderOnNodeTextEdit !==
        lastOpt.openRealtimeRenderOnNodeTextEdit
      ) {
        if (this.mindMap.richText) {
          this.mindMap.richText.onOpenRealtimeRenderOnNodeTextEditConfigUpdate(
            opt.openRealtimeRenderOnNodeTextEdit
          )
        } else {
          this.onOpenRealtimeRenderOnNodeTextEditConfigUpdate(
            opt.openRealtimeRenderOnNodeTextEdit
          )
        }
      }
      if (
        opt.enableAutoEnterTextEditWhenKeydown !==
        lastOpt.enableAutoEnterTextEditWhenKeydown
      ) {
        window[
          opt.enableAutoEnterTextEditWhenKeydown
            ? 'addEventListener'
            : 'removeEventListener'
        ]('keydown', this.onKeydown)
      }
    })
    // 正在编辑文本时，给节点添加了图标等其他内容时需要更新编辑框的位置
    this.mindMap.on('afterExecCommand', () => {
      if (!this.isShowTextEdit()) return
      this.isNeedUpdateTextEditNode = true
    })
    this.mindMap.on('node_tree_render_end', () => {
      if (!this.isShowTextEdit()) return
      if (this.isNeedUpdateTextEditNode) {
        this.isNeedUpdateTextEditNode = false
        this.updateTextEditNode()
      }
    })
  }

  // 解绑事件
  unBindEvent() {
    window.removeEventListener('keydown', this.onKeydown)
  }

  // 按键事件
  onKeydown(e) {
    if (e.target !== document.body) return
    const activeNodeList = this.mindMap.renderer.activeNodeList
    if (activeNodeList.length <= 0 || activeNodeList.length > 1) return
    const node = activeNodeList[0]
    // 当正在输入中文或英文或数字时，如果没有按下组合键，那么自动进入文本编辑模式
    if (node && this.checkIsAutoEnterTextEditKey(e)) {
      // 忽略第一个键值，避免中文输入法时进入编辑会导致第一个键值变成字母的问题
      // 带来的问题是按的第一下纯粹是进入文本编辑，但没有变成输入
      e.preventDefault()
      this.show({
        node,
        e,
        isInserting: false,
        isFromKeyDown: true
      })
    }
  }

  // 判断是否是自动进入文本编模式的按钮
  checkIsAutoEnterTextEditKey(e) {
    const keyCode = e.keyCode
    return (
      (keyCode === 229 ||
        (keyCode >= 65 && keyCode <= 90) ||
        (keyCode >= 48 && keyCode <= 57)) &&
      !this.mindMap.keyCommand.hasCombinationKey(e)
    )
  }

  //  注册临时快捷键
  registerTmpShortcut() {
    this.mindMap.keyCommand.addShortcut('Enter', () => {
      this.hideEditTextBox()
    })
    this.mindMap.keyCommand.addShortcut('Tab', () => {
      this.hideEditTextBox()
    })
  }

  // 获取当前文本编辑框是否处于显示状态，也就是是否处在文本编辑状态
  isShowTextEdit() {
    if (this.mindMap.richText) {
      return this.mindMap.richText.showTextEdit
    }
    return this.showTextEdit
  }

  // 设置文本编辑框是否处于显示状态
  setIsShowTextEdit(val) {
    this.showTextEdit = val
    if (val) {
      this.mindMap.keyCommand.stopCheckInSvg()
    } else {
      this.mindMap.keyCommand.recoveryCheckInSvg()
    }
  }

  // 显示文本编辑框
  // isInserting：是否是刚创建的节点
  // isFromKeyDown：是否是在按键事件进入的编辑
  async show({
    node,
    isInserting = false,
    isFromKeyDown = false,
    isFromScale = false,
    forceEdit = false
  }) {
    // 使用了自定义节点内容那么不响应编辑事件
    if (node.isUseCustomNodeContent()) {
      return
    }
    // 子脑图：双击/自动输入 → 预览；F2(forceEdit) 仍可改名
    const mapRef = mapRefUtil.normalizeMapRef(
      node && node.getData && node.getData('mapRef')
    )
    if (mapRef && !isInserting && !forceEdit) {
      this.mindMap.emit('map_ref_click', node, mapRef)
      return
    }
    const cooperate = this.mindMap && this.mindMap.cooperate
    const richTextEditor = this.mindMap.richText
    const isRichTextActive = !!(richTextEditor && richTextEditor.showTextEdit)
    const activeEditor = isRichTextActive ? richTextEditor : this
    const activeNode = isRichTextActive
      ? richTextEditor.node
      : this.currentNode
    const activeSessionId = activeEditor && activeEditor.editSessionId
    const isExistingScaleSession =
      isFromScale &&
      activeNode === node &&
      activeSessionId &&
      cooperate &&
      typeof cooperate.getEditSession === 'function' &&
      cooperate.getEditSession(activeSessionId)
    if (
      !isExistingScaleSession &&
      cooperate &&
      typeof cooperate.canBeginNodeEdit === 'function' &&
      !cooperate.canBeginNodeEdit(node)
    ) {
      return
    }
    // 如果有正在编辑中的节点，那么先结束它
    const currentEditNode = this.getCurrentEditNode()
    if (currentEditNode) {
      const hidden = await Promise.resolve(this.hideEditTextBox())
      if (hidden === false) return
    }
    const { beforeTextEdit, openRealtimeRenderOnNodeTextEdit } =
      this.mindMap.opt
    if (typeof beforeTextEdit === 'function') {
      let isShow = false
      try {
        isShow = await beforeTextEdit(node, isInserting)
      } catch (error) {
        isShow = false
        this.mindMap.opt.errorHandler(ERROR_TYPES.BEFORE_TEXT_EDIT_ERROR, error)
      }
      if (!isShow) return
    }
    const { offsetLeft, offsetTop } = checkNodeOuter(this.mindMap, node)
    this.mindMap.view.translateXY(offsetLeft, offsetTop)
    const g = node._textData.node
    // 需要先显示，不然宽高获取到的可能是0
    if (openRealtimeRenderOnNodeTextEdit) {
      g.show()
    }
    const rect = g.node.getBoundingClientRect()
    // 如果开启了大小实时更新，那么直接隐藏节点原文本
    if (openRealtimeRenderOnNodeTextEdit) {
      g.hide()
    }
    const params = {
      node,
      rect,
      isInserting,
      isFromKeyDown,
      isFromScale
    }
    if (this.mindMap.richText) {
      this.mindMap.richText.showEditText(params)
      return
    }
    this.currentNode = node
    this.showEditTextBox(params)
  }

  // 当openRealtimeRenderOnNodeTextEdit配置更新后需要更新编辑框样式
  onOpenRealtimeRenderOnNodeTextEditConfigUpdate(
    openRealtimeRenderOnNodeTextEdit
  ) {
    if (!this.textEditNode) return
    this.textEditNode.style.background = openRealtimeRenderOnNodeTextEdit
      ? 'transparent'
      : this.currentNode
      ? this.getBackground(this.currentNode)
      : ''
    this.textEditNode.style.boxShadow = openRealtimeRenderOnNodeTextEdit
      ? 'none'
      : '0 0 20px rgba(0,0,0,.5)'
  }

  // 处理画布缩放
  onScale() {
    const node = this.getCurrentEditNode()
    if (!node) return
    if (this.mindMap.richText) {
      this.mindMap.richText.cacheEditingText =
        this.mindMap.richText.getEditText()
      this.mindMap.richText.showTextEdit = false
    } else {
      this.cacheEditingText = this.getEditText()
      this.setIsShowTextEdit(false)
    }
    this.show({
      node,
      isFromScale: true
    })
  }

  //  显示文本编辑框
  showEditTextBox({ node, rect, isInserting, isFromKeyDown, isFromScale }) {
    if (this.showTextEdit) return
    const {
      nodeTextEditZIndex,
      textAutoWrapWidth,
      selectTextOnEnterEditText,
      openRealtimeRenderOnNodeTextEdit,
      autoEmptyTextWhenKeydownEnterEdit
    } = this.mindMap.opt
    if (!isFromScale) {
      this.mindMap.emit('before_show_text_edit', node)
    }
    this.registerTmpShortcut()
    if (!this.textEditNode) {
      this.textEditNode = document.createElement('div')
      this.textEditNode.classList.add(SMM_NODE_EDIT_WRAP)
      this.textEditNode.style.cssText = `
        position: fixed;
        box-sizing: border-box;
        ${
          openRealtimeRenderOnNodeTextEdit
            ? ''
            : `box-shadow: 0 0 20px rgba(0,0,0,.5);`
        }
        padding: ${this.textNodePaddingY}px ${this.textNodePaddingX}px;
        margin-left: -${this.textNodePaddingX}px;
        margin-top: -${this.textNodePaddingY}px;
        outline: none; 
        word-break: break-all;
        line-break: anywhere;
      `
      this.textEditNode.setAttribute('contenteditable', true)
      this.textEditNode.addEventListener('keyup', e => {
        e.stopPropagation()
      })
      this.textEditNode.addEventListener('click', e => {
        e.stopPropagation()
      })
      this.textEditNode.addEventListener('mousedown', e => {
        e.stopPropagation()
      })
      this.textEditNode.addEventListener('keydown', e => {
        if (this.checkIsAutoEnterTextEditKey(e)) {
          e.stopPropagation()
        }
      })
      this.textEditNode.addEventListener('paste', e => {
        const text = e.clipboardData.getData('text')
        const { isSmm, data } = checkSmmFormatData(text)
        if (isSmm && data[0] && data[0].data) {
          // 只取第一个节点的纯文本
          handleInputPasteText(e, getTextFromHtml(data[0].data.text))
        } else {
          handleInputPasteText(e)
        }
        this.emitTextChangeEvent()
      })
      this.textEditNode.addEventListener('input', () => {
        this._editTextTouched = true
        this.emitTextChangeEvent()
      })
      this.textEditNode.addEventListener('compositionstart', () => {
        this.setEditSessionComposing(true)
      })
      this.textEditNode.addEventListener('compositionend', () => {
        this.syncEditSessionDraft()
        this.setEditSessionComposing(false)
      })
      const targetNode =
        this.mindMap.opt.customInnerElsAppendTo || document.body
      targetNode.appendChild(this.textEditNode)
    }
    const scale = this.mindMap.view.scale
    const fontSize = node.style.merge('fontSize')
    const textLines = String(this.cacheEditingText || (node.getData('text') ?? ''))
      .split(/\n/gim)
      .map(item => {
        return htmlEscape(item)
      })
    const isMultiLine = node._textData.node.attr('data-ismultiLine') === 'true'
    node.style.domText(this.textEditNode, scale)
    if (!openRealtimeRenderOnNodeTextEdit) {
      this.textEditNode.style.background = this.getBackground(node)
    }
    this.textEditNode.style.zIndex = nodeTextEditZIndex
    if (isFromKeyDown && autoEmptyTextWhenKeydownEnterEdit) {
      this.textEditNode.innerHTML = ''
    } else {
      this.textEditNode.innerHTML = textLines.join('<br>')
    }
    this.textEditNode.style.minWidth =
      rect.width + this.textNodePaddingX * 2 + 'px'
    this.textEditNode.style.minHeight = rect.height + 'px'
    this.textEditNode.style.left = Math.floor(rect.left) + 'px'
    this.textEditNode.style.top = Math.floor(rect.top) + 'px'
    this.textEditNode.style.display = 'block'
    this.textEditNode.style.maxWidth =
      (node.hasCustomWidth() ? node.customTextWidth : textAutoWrapWidth) * scale + 'px'
    if (isMultiLine) {
      this.textEditNode.style.lineHeight = noneRichTextNodeLineHeight
      this.textEditNode.style.transform = `translateY(${
        (((noneRichTextNodeLineHeight - 1) * fontSize) / 2) * scale
      }px)`
    } else {
      this.textEditNode.style.lineHeight = 'normal'
    }
    this.setIsShowTextEdit(true)
    // 选中文本
    // if (!this.cacheEditingText) {
    //   selectAllInput(this.textEditNode)
    // }
    if (isInserting || (selectTextOnEnterEditText && !isFromKeyDown)) {
      selectAllInput(this.textEditNode)
    } else {
      focusInput(this.textEditNode)
    }
    this.cacheEditingText = ''
    // 本次编辑里用户是否真的动过内容（见 hideEditTextBox 的假空保护）
    this._editTextTouched = false
    this.beginEditSession(node, isFromScale)
  }

  // 概要节点自身与概要子树内的节点都不存在服务端节点行，不能建协同编辑会话。
  isVirtualGeneralizationNode(node, cooperate) {
    if (!node) return false
    if (node.isGeneralization) return true
    if (cooperate && typeof cooperate.isGeneralizationScopeNode === 'function') {
      return !!cooperate.isGeneralizationScopeNode(node)
    }
    return false
  }

  beginEditSession(node, isFromScale) {
    const cooperate = this.mindMap && this.mindMap.cooperate
    if (!cooperate || !cooperate.httpCollabMode || !cooperate.collabV2Adapter) return
    if (isFromScale && this.editSessionId && cooperate.getEditSession(this.editSessionId)) {
      this.syncEditSessionDraft()
      return
    }
    // 概要是虚拟节点：服务端没有 gen uid 对应的节点行，以 gen uid 建编辑
    // 会话并提交 node.update 必然被 NODE_DELETED 拒绝（同步失败）。
    // 概要文本编辑改走 SET_NODE_TEXT 命令兜底，由 Cooperate 的
    // collectGeneralizationOwners → syncHttpGeneralization(owner) 通道
    // 合并进 owner 节点的 generalization 字段落库（与 ADD/REMOVE_GENERALIZATION 同路）。
    // 概要子树内的子节点同样是虚拟的，一样不能建编辑会话。
    if (node && this.isVirtualGeneralizationNode(node, cooperate)) {
      this.editSessionId = null
      return
    }
    const uid = node && node.getData && node.getData('uid')
    if (!uid) return
    const session = cooperate.beginEditSession({
      uid,
      fields: ['text', 'textMentions'],
      kind: 'text',
      initialDraft: { text: this.getEditText() }
    })
    this.editSessionId = session && session.id
    this.syncEditSessionDraft()
  }

  syncEditSessionDraft() {
    const cooperate = this.mindMap && this.mindMap.cooperate
    if (!this.editSessionId || !cooperate || !cooperate.updateEditSessionDraft) return
    cooperate.updateEditSessionDraft(this.editSessionId, { text: this.getEditText() })
  }

  setEditSessionComposing(composing) {
    this.isEditSessionComposing = !!composing
    const cooperate = this.mindMap && this.mindMap.cooperate
    if (this.editSessionId && cooperate && cooperate.setEditSessionComposing) {
      cooperate.setEditSessionComposing(this.editSessionId, composing)
    }
  }

  // 派发节点文本编辑事件
  emitTextChangeEvent() {
    this.syncEditSessionDraft()
    this.mindMap.emit('node_text_edit_change', {
      node: this.currentNode,
      text: this.getEditText(),
      richText: false
    })
  }

  // 更新文本编辑框的大小和位置
  updateTextEditNode() {
    if (this.mindMap.richText) {
      this.mindMap.richText.updateTextEditNode()
      return
    }
    if (!this.showTextEdit || !this.currentNode) {
      return
    }
    const rect = this.currentNode._textData.node.node.getBoundingClientRect()
    this.textEditNode.style.minWidth =
      rect.width + this.textNodePaddingX * 2 + 'px'
    this.textEditNode.style.minHeight =
      rect.height + this.textNodePaddingY * 2 + 'px'
    this.textEditNode.style.left = Math.floor(rect.left) + 'px'
    this.textEditNode.style.top = Math.floor(rect.top) + 'px'
  }

  // 获取编辑区域的背景填充
  getBackground(node) {
    const gradientStyle = node.style.merge('gradientStyle')
    // 当前使用的是渐变色背景
    if (gradientStyle) {
      const startColor = node.style.merge('startColor')
      const endColor = node.style.merge('endColor')
      return `linear-gradient(to right, ${startColor}, ${endColor})`
    } else {
      // 单色背景
      const bgColor = node.style.merge('fillColor')
      const color = node.style.merge('color')
      // 默认使用节点的填充色，否则如果节点颜色是白色的话编辑时看不见
      return bgColor === 'transparent'
        ? isWhite(color)
          ? getVisibleColorFromTheme(this.mindMap.themeConfig)
          : '#fff'
        : bgColor
    }
  }

  // 删除文本编辑元素
  removeTextEditEl() {
    if (this.mindMap.richText) {
      this.mindMap.richText.removeTextEditEl()
      return
    }
    if (!this.textEditNode) return
    const targetNode = this.mindMap.opt.customInnerElsAppendTo || document.body
    targetNode.removeChild(this.textEditNode)
  }

  // 获取当前正在编辑的内容
  getEditText() {
    return getStrWithBrFromHtml(this.textEditNode.innerHTML)
  }

  //  隐藏文本编辑框
  hideEditTextBox() {
    if (this.mindMap.richText) {
      return this.mindMap.richText.hideEditText()
    }
    // svg_mousedown / before_node_active / body_click can end the same edit
    // before its asynchronous ACK arrives. Submit that edit only once.
    if (this._hideEditTextPromise) return this._hideEditTextPromise
    if (!this.showTextEdit) {
      return
    }
    if (this.isEditSessionComposing) return Promise.resolve(false)
    const currentNode = this.currentNode
    let text = trimNodeEditText(this.getEditText(), false)
    // 编辑框被重置导致的「假空」不能覆盖节点原文本：用户没动过内容却拿到
    // 空字符串，就沿用节点当前文本。用户真的删空会遇到 input 事件，走正常提交。
    if (!text && !this._editTextTouched && currentNode && currentNode.getData) {
      const committed = currentNode.getData('text')
      if (committed) text = committed
    }
    const cooperate = this.mindMap && this.mindMap.cooperate
    const sessionId = this.editSessionId
    const patch = { text }
    this.mindMap.emit('before_node_text_edit_commit', currentNode, patch)
    const finish = editSessionSaved => {
      this.currentNode = null
      this.editSessionId = null
      this.isEditSessionComposing = false
      this.textEditNode.style.display = 'none'
      this.textEditNode.innerHTML = ''
      this.textEditNode.style.fontFamily = 'inherit'
      this.textEditNode.style.fontSize = 'inherit'
      this.textEditNode.style.fontWeight = 'normal'
      this.textEditNode.style.transform = 'translateY(0)'
      this.setIsShowTextEdit(false)
      if (!editSessionSaved) {
        this.mindMap.execCommand('SET_NODE_TEXT', currentNode, text)
        if (Object.prototype.hasOwnProperty.call(patch, 'textMentions')) this.mindMap.execCommand('SET_NODE_DATA', currentNode, { textMentions: patch.textMentions })
        this.mindMap.render()
      }
      this.mindMap.emit(
        'hide_text_edit',
        this.textEditNode,
        this.renderer.activeNodeList,
        currentNode,
        { editSessionSaved: !!editSessionSaved }
      )
      return true
    }
    if (sessionId) {
      const session =
        cooperate &&
        typeof cooperate.getEditSession === 'function' &&
        cooperate.getEditSession(sessionId)
      if (
        !session ||
        !session.baseVersions ||
        !Object.prototype.hasOwnProperty.call(session.baseVersions, 'text') ||
        typeof session.baseVersions.text !== 'number' ||
        !Number.isFinite(session.baseVersions.text) ||
        session.baseVersions.text < 0 ||
        !cooperate ||
        typeof cooperate.commitEditSession !== 'function'
      ) {
        // A protected editor must never fall back to an unconditional command
        // when its edit session or captured field-version baseline is missing.
        return Promise.resolve(false)
      }
      let finishHide
      this._hideEditTextPromise = new Promise(resolve => {
        finishHide = resolve
      })
      try {
        this.syncEditSessionDraft()
        try {
          if (typeof cooperate.applyLocalNodeText === 'function') {
            cooperate.applyLocalNodeText(currentNode, patch, false)
          }
        } catch (err) {
          // The draft stays on the edit session even if the local paint fails.
        }
        if (typeof cooperate.enqueueEditSessionCommit === 'function') {
          cooperate.enqueueEditSessionCommit(sessionId, patch)
        } else {
          cooperate.commitEditSession(sessionId, patch).catch(() => {})
        }
        finishHide(finish(true))
      } catch (err) {
        finishHide(false)
      }
      this._hideEditTextPromise.finally(() => {
        this._hideEditTextPromise = null
      })
      return this._hideEditTextPromise
    }
    return finish(false)
  }

  // Explicitly discard a conflict draft without issuing a node write.
  discardEditSession(id) {
    if (
      !id ||
      !this.editSessionId ||
      String(this.editSessionId) !== String(id)
    ) {
      return false
    }
    const currentNode = this.currentNode
    this.currentNode = null
    this.editSessionId = null
    this.isEditSessionComposing = false
    this.cacheEditingText = ''
    if (this.textEditNode) {
      this.textEditNode.style.display = 'none'
      this.textEditNode.innerHTML = ''
      this.textEditNode.style.fontFamily = 'inherit'
      this.textEditNode.style.fontSize = 'inherit'
      this.textEditNode.style.fontWeight = 'normal'
      this.textEditNode.style.transform = 'translateY(0)'
    }
    const textNode = currentNode && currentNode._textData && currentNode._textData.node
    if (
      this.mindMap.opt.openRealtimeRenderOnNodeTextEdit &&
      textNode &&
      typeof textNode.show === 'function'
    ) {
      textNode.show()
    }
    this.setIsShowTextEdit(false)
    this.mindMap.emit(
      'hide_text_edit',
      this.textEditNode,
      this.renderer.activeNodeList,
      currentNode,
      { editSessionSaved: true, editSessionDiscarded: true }
    )
    return true
  }

  // 获取当前正在编辑中的节点实例
  getCurrentEditNode() {
    if (this.mindMap.richText) {
      return this.mindMap.richText.node
    }
    return this.currentNode
  }
}
