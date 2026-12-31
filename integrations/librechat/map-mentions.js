/* WCPD references for the native composer, including standalone windows. */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  else if (root && root.document) api.install(root)
})(typeof window === 'undefined' ? null : window, function () {
  const COMMAND = '@WCPD '
  function mentionAt(text, caret) {
    const match = /(^|[\s（(])@wcpd(?=$|[ \t\u3400-\u9fff])[ \t]*([^\n@]*)$/i.exec(String(text).slice(0, caret))
    return match ? { start: match.index + match[1].length, end: caret, query: match[2].trim().slice(0, 100) } : null
  }
  function nativeQuery(value) {
    const match = /^wcpd(?=$|[ \t\u3400-\u9fff])[ \t]*(.*)$/i.exec(value)
    return match ? match[1].trim() : null
  }
  function outlineNodes(text) {
    const nodes = [], parents = []
    for (const line of String(text || '').split('\n')) {
      const m = /^(# |- |(?: {2})+- )(.*)\s{2}\[([^\]]+)\]/.exec(line)
      if (!m) continue
      const depth = m[1].startsWith('#') ? 0 : m[1].length / 2
      const name = m[2].replace(/\s{2}\([^)]*\)\s*$/, '').trim() || '未命名节点'
      parents.length = depth
      parents[depth] = name
      nodes.push({ uid: m[3], name, depth, path: parents.filter(Boolean).join(' / ') })
    }
    return nodes
  }
  function refKey(ref) { return ref.roomKey + ':' + (ref.uid || '') }
  function referenceText(text, refs, origin) {
    if (!refs.length) return text
    const escape = value => String(value).replace(/[\\\[\]<>\r\n]/g, ' ')
    const links = refs.map(ref => {
      const url = new URL('/', origin)
      url.searchParams.set('room', ref.roomKey)
      if (ref.uid) url.searchParams.set('node', ref.uid)
      const label = ref.title + (ref.uid ? ' / ' + ref.path + (ref.includeChildren ? '（含子节点）' : '（仅此节点）') : '（完整 WCPD）')
      return '- [' + escape(label) + '](' + url.href + ')'
    })
    return text.trimEnd() + '\n\n引用 WCPD：\n' + links.join('\n') + '\n\n请先通过 WCPD 工具读取引用的最新内容，按链接中的 room 和 node 精确定位。本次修改范围仅限以上引用；节点引用按标注决定是否包含子节点。修改前展示方案并确认；若需修改其他 WCPD 或范围，先向我说明并取得确认。'
  }
  function modelKeyRequest(apiKey) {
    const value = String(apiKey || '').trim()
    if (!/^[\x21-\x7e]{8,500}$/.test(value)) return null
    return { ops: [{ op: 'upsertEntry', fieldPath: 'endpoints.custom', entry: { name: 'DeepSeek', apiKey: value } }] }
  }
  function chatRequest(url, method) {
    let path
    try { path = new URL(String(url), 'http://local').pathname } catch { return false }
    return String(method || 'GET').toUpperCase() === 'POST' && /^\/(?:ai-workspace\/)?api\/agents\/chat(?:\/[^/]+)?\/?$/.test(path) && !/\/(?:resume|abort|stream|queued-turns)\/?$/.test(path)
  }
  function install(win) {
    if (win.__wcpdMapMentions) return
    win.__wcpdMapMentions = true
    const doc = win.document, states = new Map()
    let current, panel, list, note, nodeInput, back, children, request, timer, revision = 0, results = [], active = 0, mode = 'maps', selectedMap, nodes = [], cursor = '', nativeArea, route = win.location.pathname + win.location.search
    const el = (tag, text, cls) => { const n = doc.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n }
    const stateOf = area => states.get(area)
    // Keep this bar on document.body. Inserting it into the composer makes React
    // drop the whole chat on its next render, which is the white screen after load.
    function plusButton(area) {
      const form = area.closest('form') || area.parentElement
      if (!form) return null
      const areaRect = area.getBoundingClientRect()
      let best = null
      let bestLeft = Infinity
      for (const button of form.querySelectorAll('button')) {
        if (button.closest('.wcpd-map-reference-bar')) continue
        const rect = button.getBoundingClientRect()
        if (rect.width < 8 || rect.width > 56 || rect.height < 8) continue
        if (rect.left > areaRect.left + areaRect.width * 0.45) continue
        if (rect.top < areaRect.top + areaRect.height * 0.35) continue
        if (rect.left < bestLeft) { best = button; bestLeft = rect.left }
      }
      return best
    }
    function placeBar(state) {
      const areaRect = state.area.getBoundingClientRect()
      const visible = areaRect.width > 40 && areaRect.bottom > 0 && areaRect.top < win.innerHeight
      state.host.hidden = !visible
      if (!visible) return
      const plus = plusButton(state.area)
      const anchor = plus ? plus.getBoundingClientRect() : { right: areaRect.left + 8, top: areaRect.bottom - 34, height: 32 }
      const size = Math.max(28, Math.min(36, anchor.height || 32))
      state.host.style.left = Math.max(8, Math.min(win.innerWidth - size - 8, anchor.right + 6)) + 'px'
      state.host.style.top = Math.max(8, anchor.top + ((anchor.height || size) - size) / 2) + 'px'
      state.trigger.style.width = size + 'px'
      state.trigger.style.height = size + 'px'
    }
    const areaOf = target => target && target.matches && target.matches('textarea[data-testid="text-input"]') ? target : null
    function setArea(area, value, caret) {
      Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value').set.call(area, value)
      area.dispatchEvent(new win.Event('input', { bubbles: true }))
      area.focus()
      area.setSelectionRange(caret, caret)
    }
    function close() {
      revision++
      if (request) request.abort()
      win.clearTimeout(timer)
      if (panel) panel.hidden = true
      if (current) { current.area.removeAttribute('aria-controls'); current.area.removeAttribute('aria-activedescendant'); current.area.removeAttribute('aria-expanded') }
      current = null
    }
    function position() {
      if (!current || panel.hidden) return
      const rect = current.area.getBoundingClientRect(), width = Math.min(600, win.innerWidth - 24, Math.max(rect.width, 300))
      panel.style.width = width + 'px'
      panel.style.left = Math.max(12, Math.min(rect.left, win.innerWidth - width - 12)) + 'px'
      const availableAbove = rect.top - 12, below = win.innerHeight - rect.bottom - 12
      const up = availableAbove >= Math.min(320, below)
      panel.style.maxHeight = Math.max(120, Math.min(380, up ? availableAbove : below)) + 'px'
      panel.style.top = up ? '' : (rect.bottom + 8) + 'px'
      panel.style.bottom = up ? (win.innerHeight - rect.top + 8) + 'px' : ''
    }
    function drawChips(state) {
      state.chips.replaceChildren()
      for (const ref of state.refs) {
        const chip = el('span', '', 'wcpd-map-chip')
        const label = el('span', ref.title + (ref.uid ? ' / ' + ref.name : ' · 完整 WCPD'))
        label.title = ref.uid ? ref.path + (ref.includeChildren ? '（含子节点）' : '（仅此节点）') : ref.title
        const remove = el('button', '×')
        remove.type = 'button'; remove.setAttribute('aria-label', '移除引用：' + label.textContent)
        remove.addEventListener('click', () => { state.refs = state.refs.filter(r => refKey(r) !== refKey(ref)); drawChips(state); state.area.focus() })
        chip.append(label, remove); state.chips.append(chip)
      }
    }
    function choose(item) {
      if (!current) return
      const state = current, mark = state.mark
      const ref = mode === 'maps' ? { roomKey: item.roomKey, title: item.title } : { roomKey: selectedMap.roomKey, title: selectedMap.title, ...item, includeChildren: children.checked }
      if (state.refs.length >= 10 && !state.refs.some(r => refKey(r) === refKey(ref))) { note.textContent = '最多引用 10 个 WCPD 或节点'; return }
      state.refs = state.refs.filter(r => refKey(r) !== refKey(ref)).concat(ref)
      close(); drawChips(state)
      const value = state.area.value
      setArea(state.area, value.slice(0, mark.start) + value.slice(mark.end), mark.start)
    }
    function paint() {
      list.replaceChildren()
      results.forEach((item, index) => {
        const row = el('div', '', 'wcpd-map-option')
        row.id = 'wcpd-map-option-' + index; row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(index === active))
        const select = el('button', '', 'wcpd-map-pick')
        select.type = 'button'
        select.append(el('strong', item.title || item.name), el('small', mode === 'maps' ? '引用完整 WCPD' : item.path))
        select.addEventListener('click', () => choose(item))
        row.append(select)
        if (mode === 'maps') {
          const drill = el('button', '选节点', 'wcpd-map-drill'); drill.type = 'button'
          drill.setAttribute('aria-label', '选择“' + item.title + '”中的节点')
          drill.addEventListener('click', () => openNodes(item)); row.append(drill)
        }
        list.append(row)
      })
      if (cursor && mode === 'maps') {
        const more = el('button', '加载更多 WCPD', 'wcpd-map-more'); more.type = 'button'
        more.addEventListener('click', () => searchMaps(current.mark.query, true)); list.append(more)
      }
      if (current) {
        current.area.setAttribute('aria-activedescendant', results.length ? 'wcpd-map-option-' + active : '')
        const row = list.querySelector('[aria-selected="true"]')
        if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' })
      }
      position()
    }
    async function searchMaps(query, append = false) {
      if (!current) return
      if (request) request.abort()
      request = new win.AbortController()
      const token = ++revision
      note.textContent = '正在搜索 WCPD…'
      if (!append) { results = []; active = 0; cursor = ''; paint() }
      const params = new URLSearchParams({ q: query, scope: 'accessible', limit: '20', sort: 'updatedAt', order: 'desc', ...(append && cursor ? { cursor } : {}) })
      try {
        const response = await win.fetch('/api/files?' + params, { credentials: 'same-origin', cache: 'no-store', signal: request.signal })
        const data = await response.json()
        if (token !== revision || !current) return
        if (!response.ok) throw new Error(response.status === 401 ? '登录已过期，请重新登录' : '无法搜索 WCPD，请重试')
        const found = (data.list || []).filter(m => m.roomKey).map(m => ({ roomKey: m.roomKey, title: m.title || '未命名 WCPD' }))
        results = append ? [...new Map(results.concat(found).map(m => [m.roomKey, m])).values()] : found
        cursor = data.nextCursor || ''
        note.textContent = results.length ? '↑ ↓ 选择 · Enter 引用 · → 选择节点 · Esc 关闭' : '没有找到匹配的 WCPD，换个关键词试试'
        paint()
      } catch (e) { if (e.name !== 'AbortError' && token === revision && current) { note.textContent = e.message; paint() } }
    }
    async function openNodes(map) {
      if (!current) return
      if (request) request.abort()
      win.clearTimeout(timer)
      request = new win.AbortController()
      const token = ++revision
      mode = 'nodes'; selectedMap = map; results = []; active = 0; cursor = ''; nodes = []
      back.hidden = false; back.textContent = '‹ 返回 WCPD 列表 · ' + map.title
      nodeInput.hidden = false; children.parentElement.hidden = false; nodeInput.value = ''
      note.textContent = '正在读取节点…'; paint(); nodeInput.focus()
      try {
        const response = await win.fetch('/api/files/' + encodeURIComponent(map.roomKey) + '/outline?max_nodes=10000', { credentials: 'same-origin', cache: 'no-store', signal: request.signal })
        const data = await response.json()
        if (token !== revision || !current) return
        if (!response.ok) throw new Error('无法读取此 WCPD 的节点，请检查权限后重试')
        nodes = outlineNodes(data.outline); results = nodes
        note.textContent = nodes.length >= 10000 ? '当前显示前 10000 个节点，可选择上级节点并包含子节点' : (nodes.length ? '选择要处理的节点' : '此 WCPD 暂无可选节点')
        paint()
      } catch (e) { if (e.name !== 'AbortError' && token === revision && current) note.textContent = e.message }
    }
    function open(state, mark) {
      const same = current === state && current.mark && current.mark.query === mark.query && !panel.hidden && mode === 'maps'
      current = state; state.mark = mark
      if (same) return
      revision++
      if (request) request.abort()
      mode = 'maps'; selectedMap = null
      back.hidden = true; nodeInput.hidden = true; children.parentElement.hidden = true
      panel.hidden = false
      state.area.setAttribute('aria-controls', 'wcpd-map-list'); state.area.setAttribute('aria-expanded', 'true')
      win.clearTimeout(timer)
      timer = win.setTimeout(() => searchMaps(mark.query), 160)
      note.textContent = '搜索可访问的 WCPD…'; results = []; cursor = ''; active = 0; paint()
    }
    function inspect(area) {
      const state = stateOf(area)
      if (!state) return
      const mark = mentionAt(area.value, area.selectionStart)
      if (mark) open(state, mark)
      else if (current === state) close()
    }
    function nativeMention(input) {
      return input && input.matches && input.matches('input[role="combobox"]') && ((input.getAttribute('aria-activedescendant') || '').startsWith('mention-item-') || /端点、助手或预设|Mention an endpoint/.test(input.placeholder || ''))
    }
    function takeNative(input, query) {
      const area = nativeArea && nativeArea.isConnected ? nativeArea : doc.querySelector('textarea[data-testid="text-input"]')
      if (!area || !stateOf(area)) return
      input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      win.setTimeout(() => { const value = area.value; const prefix = value && !/\s$/.test(value) ? ' ' : ''; setArea(area, value + prefix + COMMAND + query, value.length + prefix.length + COMMAND.length + query.length); inspect(area) }, 0)
    }
    function setup() {
      const nextRoute = win.location.pathname + win.location.search
      if (nextRoute !== route) { route = nextRoute; close(); for (const state of states.values()) { state.refs = []; drawChips(state) } }
      for (const [area, state] of states) if (!area.isConnected) { state.host.remove(); states.delete(area); if (current === state) close() }
      for (const area of doc.querySelectorAll('textarea[data-testid="text-input"]')) {
        if (states.has(area)) {
          const state = stateOf(area)
          if (!state.host.isConnected) doc.body.append(state.host)
          placeBar(state)
          continue
        }
        const host = el('div', '', 'wcpd-map-reference-bar'), chips = el('div', '', 'wcpd-map-chips')
        const trigger = el('button', '', 'wcpd-map-trigger'); trigger.type = 'button'; trigger.title = '引用 WCPD'; trigger.setAttribute('aria-label', '引用 WCPD')
        trigger.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"><path d="M198 48h12a25 25 0 0 1 25 25v146a25 25 0 0 1-25 25H76a25 25 0 0 1-25-25v-13"/><rect x="22" y="14" width="176" height="192" rx="28"/><path d="m61 124 36-44 28 68 35-39" stroke-width="12"/></g><g fill="currentColor"><circle cx="61" cy="124" r="14"/><circle cx="97" cy="80" r="14"/><circle cx="125" cy="148" r="14"/><circle cx="160" cy="109" r="14"/></g></svg>'
        const state = { area, host, chips, trigger, refs: [] }; states.set(area, state)
        trigger.addEventListener('click', () => { const at = area.selectionStart; const text = area.value; const prefix = at && !/\s$/.test(text.slice(0, at)) ? ' ' : ''; setArea(area, text.slice(0, at) + prefix + COMMAND + text.slice(at), at + prefix.length + COMMAND.length); inspect(area) })
        host.append(trigger, chips)
        doc.body.append(host)
        placeBar(state)
      }
      for (const input of doc.querySelectorAll('input[role="combobox"]')) {
        if (!nativeMention(input) || input.parentElement.querySelector('[data-wcpd-map-entry]')) continue
        const entry = el('button', '引用 WCPD · 输入“wcpd”后继续搜索，大小写不限', 'wcpd-map-native-entry'); entry.type = 'button'; entry.dataset.wcpdMapEntry = 'true'
        entry.addEventListener('mousedown', e => e.preventDefault())
        entry.addEventListener('click', () => takeNative(input, ''))
        input.parentElement.insertBefore(entry, input)
      }
    }
    function decorate(url, method, body) {
      if (!chatRequest(url, method) || typeof body !== 'string') return { body }
      let data
      try { data = JSON.parse(body) } catch { return { body } }
      if (typeof data.text !== 'string' || data.wcpd_map_references) return { body }
      const focused = doc.activeElement
      const state = [...states.values()].find(s => s.area === focused || (s.area.closest('form') && s.area.closest('form').contains(focused))) || stateOf(nativeArea)
      if (!state || !state.refs.length) return { body }
      const refs = state.refs.map(r => ({ ...r }))
      data.text = referenceText(data.text, refs, win.location.origin)
      data.wcpd_map_references = refs
      return { body: JSON.stringify(data), accepted() { state.refs = state.refs.filter(r => !refs.some(sent => refKey(sent) === refKey(r))); drawChips(state) } }
    }
    let modelNav, modelPanel, modelNote, modelInput, modelSave, modelAudit, modelLoaded = false, modelActive = false
    function rewriteMask(value) {
      if (!value || value.includes('/ai-workspace/assets/langfuse-icon-monochrome.svg')) return value
      if (!value.includes('/assets/langfuse-icon-monochrome.svg')) return value
      return value.replaceAll('/assets/langfuse-icon-monochrome.svg', '/ai-workspace/assets/langfuse-icon-monochrome.svg')
    }
    function fixLangfuseIcons() {
      for (const node of doc.querySelectorAll('[style*="langfuse-icon-monochrome"]')) {
        for (const prop of ['webkitMask', 'mask']) {
          const next = rewriteMask(node.style[prop])
          if (next !== node.style[prop]) node.style[prop] = next
        }
      }
    }
    function settingsDialog() {
      const input = doc.querySelector('input[placeholder="Search settings"], input[placeholder="搜索设置"], input[aria-label="Search settings"], input[aria-label="搜索设置"]')
      const dialog = input && input.closest('[role="dialog"]')
      if (!dialog) return null
      const title = dialog.querySelector('h1, h2')
      return title && /^(设置|Settings)$/.test(title.textContent.trim()) ? dialog : null
    }
    function settingsTabs(dialog) {
      return dialog.querySelector('[role="tablist"]') || dialog.querySelector('[aria-label="设置"], [aria-label="Settings"]')
    }
    function settingsPanel(dialog) {
      return dialog.querySelector('[role="tabpanel"][data-state="active"], [role="tabpanel"]:not([hidden]), [aria-live="polite"][aria-label]')
    }
    function keyPreview(payload, secret) {
      const found = []
      const walk = value => {
        if (!value || typeof value !== 'object') return
        if (value.name === 'DeepSeek' && typeof value.apiKeyPreview === 'string') found.push(value.apiKeyPreview)
        for (const item of Object.values(value)) walk(item)
      }
      walk(payload)
      return found.find(item => item.length > 0 && item.length <= 24 && (!secret || !item.includes(secret))) || ''
    }
    function ensureModelKey() {
      if (modelNav) return
      const chrome = el('style')
      chrome.textContent = '.wcpd-model-key-nav{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;border:0;background:transparent;color:inherit;cursor:pointer;text-align:left}.wcpd-model-key-nav[hidden],.wcpd-model-key-panel[hidden]{display:none!important}.wcpd-model-key-nav svg{width:16px;height:16px;flex:none}.wcpd-model-key-nav[data-state=active]{background:rgb(var(--surface-secondary,243 244 246));color:rgb(var(--text-primary,17 24 39))}.wcpd-model-key-panel{box-sizing:border-box;color:rgb(var(--text-primary,17 24 39));padding:8px 4px 20px;overflow:auto}.wcpd-model-key-panel h3{margin:0 0 8px;font-size:16px}.wcpd-model-key-panel p{margin:0 0 14px;color:rgb(var(--text-secondary,75 85 99))}.wcpd-model-key-panel label{display:block;font-size:13px;margin-bottom:6px}.wcpd-model-key-panel input{width:100%;box-sizing:border-box;border:1px solid rgb(var(--border-medium,229 231 235));border-radius:8px;background:transparent;color:inherit;padding:8px 10px}.wcpd-model-key-panel .wcpd-model-key-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}.wcpd-model-key-panel button{border:0;border-radius:8px;padding:8px 14px;cursor:pointer}.wcpd-model-key-save{background:#0f766e;color:#fff}.wcpd-model-key-save:disabled{opacity:.6;cursor:default}.wcpd-chat-filter{display:block;width:calc(100% - 16px);margin:8px;box-sizing:border-box;border:1px solid rgb(var(--border-medium,229 231 235));border-radius:8px;background:transparent;color:inherit;padding:7px 10px;font:13px/1.4 system-ui}'
      doc.head.append(chrome)
      modelNav = el('button', '', 'wcpd-model-key-nav')
      modelNav.type = 'button'
      modelNav.hidden = true
      modelNav.setAttribute('aria-label', '模型密钥')
      modelNav.setAttribute('data-state', 'inactive')
      const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
      icon.setAttribute('viewBox', '0 0 24 24')
      icon.setAttribute('fill', 'none')
      icon.setAttribute('stroke', 'currentColor')
      icon.setAttribute('stroke-width', '1.8')
      icon.setAttribute('aria-hidden', 'true')
      const shape = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
      shape.setAttribute('d', 'M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4')
      icon.append(shape)
      modelNav.append(icon, doc.createTextNode('模型密钥'))
      modelNav.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); showModelKey() })
      win.fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' }).then(response => response.ok ? response.json() : null).then(profile => {
        modelNav.dataset.allowed = profile && profile.user && profile.user.superAdmin === true ? '1' : '0'
        placeModelKey()
      }).catch(() => { modelNav.dataset.allowed = '0'; modelNav.hidden = true })
      modelPanel = el('section', '', 'wcpd-model-key-panel')
      modelPanel.hidden = true
      modelPanel.setAttribute('aria-label', '模型密钥')
      const heading = el('h3', '模型密钥')
      const help = el('p', '这里修改 DeepSeek 的调用密钥，保存后对所有人生效。Langfuse 页的 Public key 和 Secret key 用来记录追踪。账户页的 API key 用来新建访问令牌，创建之后只能删除。')
      const label = el('label', '新的 API Key')
      label.htmlFor = 'wcpd-model-key-input'
      modelInput = el('input')
      modelInput.id = label.htmlFor
      modelInput.type = 'password'
      modelInput.autocomplete = 'new-password'
      modelInput.placeholder = 'sk-...'
      modelInput.setAttribute('aria-label', '新的 API Key')
      modelNote = el('p', '打开后会显示当前密钥的掩码。原文不会出现在这里。')
      modelNote.setAttribute('role', 'status')
      modelAudit = el('p', '')
      const actions = el('div', '', 'wcpd-model-key-actions')
      modelSave = el('button', '保存', 'wcpd-model-key-save')
      modelSave.type = 'button'
      modelSave.addEventListener('click', saveModelKey)
      actions.append(modelSave)
      modelPanel.append(heading, help, label, modelInput, modelNote, modelAudit, actions)
      doc.addEventListener('click', event => {
        if (!modelActive) return
        const dialog = settingsDialog()
        if (!dialog || !dialog.contains(event.target) || modelNav.contains(event.target) || modelPanel.contains(event.target)) return
        const tab = event.target.closest && event.target.closest('[role="tab"], button')
        if (tab && dialog.contains(tab) && tab !== modelNav) hideModelKey()
      }, true)
    }
    function paintModelNav(dialog) {
      const tabs = settingsTabs(dialog)
      const sample = tabs && [...tabs.querySelectorAll('[role="tab"], button')].find(button => button !== modelNav)
      if (sample && modelNav.className !== sample.className + ' wcpd-model-key-nav') modelNav.className = sample.className + ' wcpd-model-key-nav'
      modelNav.setAttribute('data-state', modelActive ? 'active' : 'inactive')
      modelNav.setAttribute('aria-selected', String(modelActive))
    }
    function hideModelKey() {
      modelActive = false
      if (modelInput) modelInput.value = ''
      if (modelNav) modelNav.setAttribute('data-state', 'inactive')
      if (modelPanel) modelPanel.hidden = true
      const dialog = settingsDialog()
      const panel = dialog && settingsPanel(dialog)
      if (panel && panel.dataset.wcpdModelKeyHidden === '1') {
        panel.style.removeProperty('display')
        delete panel.dataset.wcpdModelKeyHidden
      }
    }
    function showModelKey() {
      const dialog = settingsDialog()
      if (!dialog || modelNav.dataset.allowed !== '1' || modelSaving) return
      modelActive = true
      modelLoaded = false
      paintModelNav(dialog)
      const panel = settingsPanel(dialog)
      if (panel) {
        panel.dataset.wcpdModelKeyHidden = '1'
        panel.style.setProperty('display', 'none', 'important')
        if (modelPanel.parentElement !== panel.parentElement) panel.parentElement.append(modelPanel)
      } else if (modelPanel.parentElement !== dialog) dialog.append(modelPanel)
      modelPanel.hidden = false
      loadModelKey()
    }
    function placeModelKey() {
      ensureModelKey()
      const dialog = settingsDialog()
      if (!dialog) {
        hideModelKey()
        if (modelNav) modelNav.hidden = true
        if (modelInput) modelInput.value = ''
        modelLoaded = false
        return
      }
      const tabs = settingsTabs(dialog)
      const search = dialog.querySelector('input[placeholder="Search settings"], input[placeholder="搜索设置"], input[aria-label="Search settings"], input[aria-label="搜索设置"]')
      const query = (search && search.value || '').trim()
      modelNav.hidden = modelNav.dataset.allowed !== '1' || !!(query && !'模型密钥'.includes(query) && !'model key'.includes(query.toLowerCase()))
      if (tabs && modelNav.parentElement !== tabs) tabs.append(modelNav)
      else if (!tabs && modelNav.parentElement !== dialog) dialog.append(modelNav)
      paintModelNav(dialog)
      if (!modelActive) { modelPanel.hidden = true; return }
      const panel = settingsPanel(dialog)
      if (panel) {
        panel.dataset.wcpdModelKeyHidden = '1'
        panel.style.setProperty('display', 'none', 'important')
        if (modelPanel.parentElement !== panel.parentElement) panel.parentElement.append(modelPanel)
      }
      modelPanel.hidden = false
    }
    let modelSaving = false
    async function workspaceRequest(path, body) {
      const refresh = await win.fetch('/ai-workspace/api/auth/refresh', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'X-Requested-With': 'XMLHttpRequest' }
      })
      if (!refresh.ok) return refresh
      const session = await refresh.json()
      if (!session?.token) throw new Error('Missing workspace session')
      return win.fetch('/ai-workspace/api/' + path, {
        method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + session.token, 'X-Requested-With': 'XMLHttpRequest',
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      })
    }
    function denied(response) {
      if (response.status !== 401 && response.status !== 403) return false
      modelInput.disabled = modelSave.disabled = true
      modelInput.value = ''
      modelNote.textContent = response.status === 401 || response.url.endsWith('/auth/refresh')
        ? 'AI 工作台登录已失效，请重新登录后再试。'
        : '当前账号无权修改模型密钥，请确认超级管理员权限。'
      return true
    }
    async function loadModelKey() {
      if (modelLoaded) return
      modelLoaded = true
      modelInput.disabled = modelSave.disabled = true
      modelNote.textContent = '正在核对管理员权限…'
      modelAudit.textContent = ''
      try {
        const response = await workspaceRequest('admin/config/role/__base__')
        if (denied(response)) return
        const payload = await response.json()
        // A fresh installation has no __base__ override until the first save.
        if (!response.ok && !(response.status === 404 && payload.code === 'CONFIG_NOT_FOUND')) throw new Error('Config unavailable')
        modelInput.disabled = modelSave.disabled = false
        const preview = keyPreview(payload, '')
        modelNote.textContent = preview ? '当前密钥 ' + preview + '。填写新密钥可以替换它。' : '当前使用服务器配置的密钥，原文不会显示。填写新密钥可以替换它。'
        await loadModelKeyAudit()
      } catch {
        modelLoaded = false
        modelNote.textContent = '暂时读不到当前密钥状态，请重新打开模型密钥。'
      }
    }
    async function loadModelKeyAudit() {
      try {
        const response = await win.fetch('/ai-workspace/api/wcpd-model-key/audit', { credentials: 'same-origin', cache: 'no-store' })
        const payload = response.ok ? await response.json() : null
        modelAudit.textContent = payload && payload.actor ? '最近一次由 ' + payload.actor + ' 于 ' + new Date(payload.at).toLocaleString('zh-CN', { hour12: false }) + ' 更新。' : ''
      } catch { modelAudit.textContent = '' }
    }
    async function saveModelKey() {
      if (modelSaving || modelInput.disabled || modelNav.dataset.allowed !== '1') return
      const request = modelKeyRequest(modelInput.value)
      if (!request) { modelNote.textContent = '请输入 8 到 500 位、不含空格的密钥。'; return }
      if (!win.confirm('保存后，所有人的下一轮对话都会使用这把新密钥。确定替换吗？')) return
      const secret = request.ops[0].entry.apiKey
      modelSaving = true
      modelSave.disabled = true
      modelInput.readOnly = true
      modelNote.textContent = '正在保存'
      try {
        const response = await workspaceRequest('admin/config/role/__base__/changes', request)
        if (denied(response)) return
        const payload = await response.json()
        if (!response.ok || !payload.written || payload.skipped?.length || payload.ignored?.length) {
          modelNote.textContent = payload.unchanged?.length ? '密钥未发生变化。' : '未确认密钥生效，请检查模型配置后再试。'
          return
        }
        modelInput.value = ''
        const preview = keyPreview(payload, secret)
        modelNote.textContent = preview ? '已更新，当前密钥 ' + preview + '。下一轮对话会使用它。' : '已更新。下一轮对话会使用新密钥。'
        await win.fetch('/ai-workspace/api/wcpd-model-key/audit', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ preview: preview || '' })
        }).catch(() => {})
        await loadModelKeyAudit()
      } catch {
        modelNote.textContent = '没有保存成功，请稍后再试。'
      } finally {
        modelSaving = false
        modelInput.readOnly = false
        modelSave.disabled = modelInput.disabled
      }
    }
    function filterConversations() {
      const nav = doc.querySelector('nav[aria-label="对话"], nav[aria-label="Chat history"], nav[aria-label="Conversations"], [data-testid="chat-history"]')
        || [...doc.querySelectorAll('nav')].find(node => node.querySelector('a[href*="/c/"]'))
      if (!nav) return
      let input = nav.querySelector('.wcpd-chat-filter')
      if (!input) {
        input = el('input', '', 'wcpd-chat-filter')
        input.type = 'search'
        input.placeholder = '搜索对话标题和内容'
        input.setAttribute('aria-label', '搜索对话标题和内容')
        input.addEventListener('input', filterConversations)
        nav.insertBefore(input, nav.firstChild)
      }
      const query = input.value.trim()
      win.clearTimeout(input._wcpdSearchTimer)
      input._wcpdSearchTimer = win.setTimeout(() => applyConversationSearch(nav, query), 220)
    }
    async function applyConversationSearch(nav, query) {
      const links = [...nav.querySelectorAll('a[href*="/c/"]')]
      if (!query) {
        for (const link of links) {
          const row = link.closest('li, [data-testid], div') || link
          row.hidden = false
        }
        return
      }
      let matched = null
      try {
        const found = await searchConversations(query)
        matched = new Set(found.map(item => String(item.conversationId || item.id || '')).filter(Boolean))
      } catch { matched = null }
      const needle = query.toLocaleLowerCase()
      for (const link of links) {
        const row = link.closest('li, [data-testid], div') || link
        const href = link.getAttribute('href') || ''
        const id = (href.match(/\/c\/([^/?#]+)/) || [])[1] || ''
        const text = (link.textContent || '').toLocaleLowerCase()
        row.hidden = matched ? !(matched.has(id) || text.includes(needle)) : !text.includes(needle)
      }
    }
    async function searchConversations(query) {
      const response = await workspaceRequest('convos?limit=25&search=' + encodeURIComponent(query))
      const data = response.ok ? await response.json() : {}
      if (!response.ok) throw new Error('search')
      return data.conversations || []
    }
    function start() {
      const style = el('style')
      style.textContent = `.wcpd-map-reference-bar{position:fixed;z-index:40;display:flex;align-items:center;gap:6px;width:max-content;max-width:min(240px,calc(100vw - 16px));padding:0;background:transparent;color:var(--text-secondary,#666);font:13px/1.5 system-ui}.wcpd-map-reference-bar[hidden]{display:none!important}.wcpd-map-trigger,.wcpd-map-native-entry{border:0;background:transparent;color:inherit;cursor:pointer;padding:0;border-radius:8px}.wcpd-map-trigger{display:inline-flex;align-items:center;justify-content:center}.wcpd-map-trigger svg{width:18px;height:18px}.wcpd-map-trigger:hover,.wcpd-map-native-entry:hover{background:var(--surface-hover,#eef5f1);color:#087f5b}.wcpd-map-chips:empty{display:none}.wcpd-map-chips{display:flex;flex-wrap:wrap;gap:4px}.wcpd-map-chip{display:inline-flex;align-items:center;gap:5px;background:var(--surface-tertiary,#edf7f2);color:var(--text-primary,#164c3e);border-radius:7px;padding:3px 7px;max-width:340px}.wcpd-map-chip>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wcpd-map-chip button{border:0;background:none;color:inherit;cursor:pointer}.wcpd-map-popover{position:fixed;z-index:1000;box-sizing:border-box;border:1px solid var(--border-light,#ddd);border-radius:14px;box-shadow:0 8px 30px #0002;background:var(--surface-primary,#fff);color:var(--text-primary,#202531);padding:10px;overflow:auto;font:14px/1.5 system-ui}.wcpd-map-popover[hidden],.wcpd-map-popover [hidden]{display:none!important}.wcpd-map-popover header{display:flex;justify-content:space-between;align-items:center;font-weight:600;padding:2px 4px 8px}.wcpd-map-popover header button,.wcpd-map-back{border:0;background:none;color:inherit;cursor:pointer}.wcpd-map-help{font-size:12px;color:var(--text-secondary,#777);padding:6px 4px}.wcpd-map-list{max-height:245px;overflow:auto}.wcpd-map-option{display:flex;align-items:center;border-radius:9px}.wcpd-map-option[aria-selected=true],.wcpd-map-option:hover{background:var(--surface-hover,#f1f6f3)}.wcpd-map-pick{flex:1;text-align:left;min-width:0;border:0;background:none;color:inherit;padding:9px;cursor:pointer}.wcpd-map-pick strong,.wcpd-map-pick small{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.wcpd-map-pick strong{font-weight:500}.wcpd-map-pick small{color:var(--text-secondary,#777);font-size:12px}.wcpd-map-drill,.wcpd-map-more{border:1px solid var(--border-light,#ddd);background:transparent;color:inherit;border-radius:7px;padding:4px 9px;margin-right:7px;cursor:pointer}.wcpd-map-popover input[type=search]{width:100%;background:transparent;color:inherit;border:1px solid var(--border-light,#ddd);border-radius:8px;padding:7px;margin:6px 0}.wcpd-map-popover label{font-size:12px;display:block;padding:4px}.wcpd-map-native-entry{display:block;text-align:left;width:100%;font-size:13px}`
      // Native theme variables contain RGB channels (e.g. "255 255 255").
      style.textContent = style.textContent.replace(/var\((--[\w-]+),#([0-9a-f]{3}|[0-9a-f]{6})\)/g, (_match, name, hex) => {
        const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex
        const channels = [0, 2, 4].map(at => parseInt(full.slice(at, at + 2), 16)).join(' ')
        return 'rgb(var(' + name + ',' + channels + '))'
      })
      doc.head.append(style)
      panel = el('section', '', 'wcpd-map-popover'); panel.hidden = true; panel.setAttribute('aria-label', '引用 WCPD')
      const header = el('header', '引用 WCPD'), dismiss = el('button', '×'); dismiss.type = 'button'; dismiss.setAttribute('aria-label', '关闭 WCPD 搜索'); dismiss.addEventListener('click', close); header.append(dismiss)
      back = el('button', '', 'wcpd-map-back'); back.type = 'button'; back.hidden = true
      back.addEventListener('click', () => { if (current) open(current, current.mark); mode = 'maps' })
      nodeInput = el('input'); nodeInput.type = 'search'; nodeInput.placeholder = '搜索此 WCPD 中的节点'; nodeInput.setAttribute('aria-label', nodeInput.placeholder); nodeInput.hidden = true
      nodeInput.addEventListener('input', () => { const q = nodeInput.value.toLocaleLowerCase(); results = nodes.filter(n => n.path.toLocaleLowerCase().includes(q)); active = 0; paint() })
      const scope = el('label', ' 包含子节点'); scope.hidden = true; children = el('input'); children.type = 'checkbox'; children.checked = true; scope.prepend(children)
      note = el('p', '', 'wcpd-map-help'); note.setAttribute('role', 'status')
      list = el('div', '', 'wcpd-map-list'); list.id = 'wcpd-map-list'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'WCPD 搜索结果')
      panel.append(header, back, nodeInput, scope, note, list); doc.body.append(panel)
      doc.addEventListener('focusin', e => { const area = areaOf(e.target); if (area) nativeArea = area }, true)
      doc.addEventListener('input', e => { if (e.isComposing) return; const area = areaOf(e.target); if (area) { nativeArea = area; inspect(area) } else if (nativeMention(e.target) && nativeQuery(e.target.value) !== null) takeNative(e.target, nativeQuery(e.target.value)) }, true)
      doc.addEventListener('compositionend', e => { const area = areaOf(e.target); if (area) win.setTimeout(() => inspect(area), 0); else if (nativeMention(e.target) && nativeQuery(e.target.value) !== null) takeNative(e.target, nativeQuery(e.target.value)) }, true)
      doc.addEventListener('keyup', e => { const area = areaOf(e.target); if (area && mentionAt(area.value, area.selectionStart)) e.stopImmediatePropagation() }, true)
      doc.addEventListener('keydown', e => {
        if (!current || panel.hidden || e.isComposing || e.keyCode === 229) return
        if (e.target !== current.area && !panel.contains(e.target)) return
        if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); const area = current.area; close(); area.focus(); return }
        if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'ArrowRight'].includes(e.key)) {
          if (e.key === 'ArrowRight' && (mode !== 'maps' || !results[active])) return
          if (e.key === 'Tab' && !results.length) { close(); return }
          e.preventDefault(); e.stopImmediatePropagation()
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { active = results.length ? (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length : 0; paint() }
          else if (results[active]) { if (e.key === 'ArrowRight') openNodes(results[active]); else choose(results[active]) }
        }
      }, true)
      doc.addEventListener('pointerdown', e => { if (current && !panel.contains(e.target) && e.target !== current.area && !current.host.contains(e.target)) close() }, true)
      const placeBars = () => { for (const state of states.values()) if (state.area.isConnected) placeBar(state) }
      win.addEventListener('resize', () => { position(); placeBars() }); win.addEventListener('scroll', () => { position(); placeBars() }, true)
      const originalFetch = win.fetch.bind(win)
      win.fetch = async (input, init = {}) => {
        const patch = decorate(typeof input === 'string' ? input : input.url, init.method || input.method, init.body)
        const response = await originalFetch(input, { ...init, ...(patch.body !== init.body ? { body: patch.body } : {}) })
        if (response.ok && patch.accepted) patch.accepted()
        return response
      }
      const proto = win.XMLHttpRequest.prototype, originalOpen = proto.open, originalSend = proto.send
      proto.open = function (method, url, ...rest) { this.__wcpdMapRequest = { method, url }; return originalOpen.call(this, method, url, ...rest) }
      proto.send = function (body) { const meta = this.__wcpdMapRequest || {}; const patch = decorate(meta.url, meta.method, body); if (patch.accepted) this.addEventListener('load', () => { if (this.status >= 200 && this.status < 300) patch.accepted() }, { once: true }); return originalSend.call(this, patch.body) }
      let scheduled = false
      new win.MutationObserver(() => { if (scheduled) return; scheduled = true; win.requestAnimationFrame(() => { scheduled = false; setup(); fixLangfuseIcons(); placeModelKey(); filterConversations() }) }).observe(doc.body, { childList: true, subtree: true })
      setup()
      fixLangfuseIcons()
      placeModelKey()
      filterConversations()
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true })
    else start()
  }
  return { mentionAt, nativeQuery, outlineNodes, referenceText, chatRequest, modelKeyRequest, install }
})
