const MAX_NODES = 100

export function parseOutline(text) {
  const nodes = []
  for (const line of String(text || '').split('\n')) {
    const matched = line.match(/^(# |- |(?: {2})+- )(.*)\s{2}\[([^\]]+)\]/)
    if (!matched) continue
    const marker = matched[1]
    const depth = marker.startsWith('#') ? 0 : marker.length / 2
    const name = matched[2].replace(/\s{2}\([^)]*\)\s*$/, '').trim() || '(无标题)'
    nodes.push({ uid: matched[3], name, depth })
  }
  return nodes
}

export function scheduleWrite(url, method) {
  let path = ''
  try { path = new URL(String(url || ''), 'http://local').pathname } catch { return null }
  path = path.replace(/\/+$/, '')
  const verb = String(method || 'GET').toUpperCase()
  if (verb === 'POST' && /\/schedules$/.test(path)) return { op: 'create' }
  const matched = path.match(/\/schedules\/([^/]+)$/)
  if (matched && verb === 'PATCH') return { op: 'update', id: decodeURIComponent(matched[1]) }
  return null
}

function stateFor(win) {
  if (!win.__wcpdScheduleNodes) {
    win.__wcpdScheduleNodes = {
      nodes: [], open: false, maps: [], mapQuery: '', nodeQuery: '',
      roomKey: '', mapTitle: '', outline: [], includeChildren: false, error: '', loading: ''
    }
  }
  return win.__wcpdScheduleNodes
}

export function findScheduleDialog(doc) {
  const headings = doc.querySelectorAll('h1, h2, h3, [role="heading"]')
  for (const heading of headings) {
    const title = (heading.textContent || '').trim()
    if (title !== '新建定时任务' && title !== '编辑定时任务') continue
    const dialog = heading.closest('[role="dialog"], [role="alertdialog"]')
    if (dialog) return dialog
    let node = heading.parentElement
    while (node && node !== doc.body) {
      const text = node.textContent || ''
      if (text.includes('执行周期') && text.includes('提示词')) return node
      node = node.parentElement
    }
  }
  return null
}

function exact(root, text) {
  const all = root.querySelectorAll('label, span, p, div, h4')
  for (const el of all) {
    if (el.childElementCount === 0 && (el.textContent || '').trim() === text) return el
  }
  return null
}

function placeHost(dialog, host) {
  const label = exact(dialog, 'Project') || exact(dialog, '项目')
  const row = label && label.parentElement && label.parentElement.parentElement
  if (row && row.parentElement) {
    row.parentElement.insertBefore(host, row.nextSibling)
    return
  }
  const prompt = exact(dialog, '提示词')
  const promptBlock = prompt && (prompt.closest('div') || prompt.parentElement)
  if (promptBlock && promptBlock.parentElement) promptBlock.parentElement.insertBefore(host, promptBlock)
  else dialog.appendChild(host)
}

function authFrom(headers) {
  if (!headers) return ''
  if (typeof headers.get === 'function') return headers.get('Authorization') || headers.get('authorization') || ''
  const key = Object.keys(headers).find(name => name.toLowerCase() === 'authorization')
  return key ? headers[key] : ''
}

function instructionFrom(body) {
  if (typeof body !== 'string' || !body) return ''
  try {
    const data = JSON.parse(body)
    return typeof data.prompt === 'string' ? data.prompt : ''
  } catch { return '' }
}

function scheduleIdFrom(kind, text) {
  if (kind.op === 'update') return kind.id
  try {
    const data = JSON.parse(text || '')
    return data.id || (data.schedule && data.schedule.id) || ''
  } catch { return '' }
}

function userInstruction(prompt) {
  const text = String(prompt || '')
  const mark = '\n用户要求：\n'
  const at = text.lastIndexOf(mark)
  return (at >= 0 ? text.slice(at + mark.length) : text).trim()
}

async function attach(win, kind, body, responseText, auth) {
  const selected = stateFor(win).nodes
  if (!selected.length) return
  const scheduleId = scheduleIdFrom(kind, responseText)
  if (!scheduleId) throw new Error('任务已保存，但没有拿到任务标识，脑图节点尚未绑定')
  const dialog = findScheduleDialog(win.document)
  const area = dialog && dialog.querySelector('textarea')
  const instruction = instructionFrom(body) || (area ? area.value : '')
  const response = await win.fetch('/ai-workspace/api/wcpd-schedules/bindings', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(auth ? { Authorization: auth } : {})
    },
    body: JSON.stringify({
      scheduleId,
      instruction,
      nodes: selected.slice(0, MAX_NODES).map(node => ({
        roomKey: node.roomKey,
        uid: node.uid,
        name: node.name,
        includeChildren: node.includeChildren === true
      }))
    })
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || data.message || '脑图节点绑定失败')
  const current = stateFor(win)
  current.error = ''
  paint(win)
}

function failResponse(message) {
  return new Response(JSON.stringify({ message }), { status: 422, headers: { 'Content-Type': 'application/json' } })
}

function installNet(win) {
  if (win.__wcpdScheduleNet) return
  win.__wcpdScheduleNet = true
  const origFetch = win.fetch.bind(win)
  win.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input && input.url) || ''
    const method = (init && init.method) || (input && input.method) || 'GET'
    const kind = scheduleWrite(url, method)
    const response = await origFetch(input, init)
    if (!kind || !stateFor(win).nodes.length || !response.ok || !findScheduleDialog(win.document)) return response
    try {
      const text = await response.clone().text()
      await attach(win, kind, init && init.body, text, authFrom(init && init.headers) || authFrom(input && input.headers))
      return response
    } catch (error) {
      stateFor(win).error = error.message
      paint(win)
      return failResponse(error.message)
    }
  }
  const proto = win.XMLHttpRequest && win.XMLHttpRequest.prototype
  if (!proto || proto.__wcpdSchedule) return
  proto.__wcpdSchedule = true
  const open = proto.open
  const send = proto.send
  const setHeader = proto.setRequestHeader
  const add = proto.addEventListener
  proto.open = function (method, url, ...rest) {
    this.__wcpd = { method: String(method || 'GET').toUpperCase(), url: String(url || '') }
    return open.call(this, method, url, ...rest)
  }
  proto.setRequestHeader = function (name, value) {
    if (String(name).toLowerCase() === 'authorization') this.__wcpdAuth = value
    return setHeader.call(this, name, value)
  }
  proto.addEventListener = function (type, fn, options) {
    if (type !== 'load' && type !== 'loadend') return add.call(this, type, fn, options)
    const wrapped = function (event) {
      const wait = this.__wcpdHold
      if (wait) wait.then(() => fn.call(this, event), () => fn.call(this, event))
      else fn.call(this, event)
    }
    return add.call(this, type, wrapped, options)
  }
  proto.send = function (body) {
    const meta = this.__wcpd || {}
    const kind = scheduleWrite(meta.url, meta.method)
    if (!kind || !stateFor(win).nodes.length || !findScheduleDialog(win.document)) return send.call(this, body)
    let release
    this.__wcpdHold = new Promise(resolve => { release = resolve })
    add.call(this, 'load', () => {
      const finish = async () => {
        try {
          if (this.status >= 200 && this.status < 300) await attach(win, kind, body, this.responseText, this.__wcpdAuth || '')
        } catch (error) {
          stateFor(win).error = error.message
          paint(win)
          try {
            Object.defineProperty(this, 'status', { configurable: true, value: 422 })
            Object.defineProperty(this, 'responseText', { configurable: true, value: JSON.stringify({ message: error.message }) })
          } catch { /* the picker already shows the binding error */ }
        } finally { release() }
      }
      finish()
    })
    return send.call(this, body)
  }
}

function ensureStyle(doc) {
  if (doc.getElementById('wcpd-schedule-node-style')) return
  const style = doc.createElement('style')
  style.id = 'wcpd-schedule-node-style'
  style.textContent = `
    .wcpd-node-picker { position: relative; margin: 14px 0 4px; font: 13px/1.45 ui-sans-serif, "Segoe UI", sans-serif; color: #1f2933; }
    .wcpd-node-picker-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
    .wcpd-node-picker-head span { font-weight: 650; }
    .wcpd-node-picker button, .wcpd-node-picker input { font: inherit; }
    .wcpd-node-open, .wcpd-node-chip button { border: 1px solid #d6dbe3; background: #fff; color: inherit; border-radius: 8px; }
    .wcpd-node-open { height: 34px; padding: 0 12px; cursor: pointer; }
    .wcpd-node-open:hover { border-color: #0f6e56; color: #0f6e56; }
    .wcpd-node-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .wcpd-node-chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 4px 4px 4px 8px; border-radius: 999px; background: #e7f5ef; color: #0f513b; }
    .wcpd-node-chip b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 280px; }
    .wcpd-node-chip button { width: 22px; height: 22px; border: 0; background: transparent; cursor: pointer; border-radius: 999px; }
    .wcpd-node-hint, .wcpd-node-error { margin: 8px 0 0; }
    .wcpd-node-hint { color: #667085; }
    .wcpd-node-error { color: #b42318; }
    .wcpd-node-panel { position: absolute; z-index: 40; left: 0; right: 0; top: calc(100% + 6px); display: grid; grid-template-columns: minmax(180px, 240px) 1fr; gap: 12px; padding: 12px; background: #fff; border: 1px solid #e4e7ec; border-radius: 12px; box-shadow: 0 16px 40px rgba(16, 24, 40, .14); }
    .wcpd-node-panel input[type="search"] { width: 100%; box-sizing: border-box; height: 32px; margin-bottom: 8px; padding: 0 8px; border: 1px solid #d6dbe3; border-radius: 8px; }
    .wcpd-node-panel ul { list-style: none; margin: 0; padding: 0; max-height: 240px; overflow: auto; }
    .wcpd-node-panel li { padding: 7px 8px; border-radius: 8px; cursor: pointer; }
    .wcpd-node-panel li:hover, .wcpd-node-panel li[aria-current="true"] { background: #f2f4f7; }
    .wcpd-node-panel li[aria-selected="true"] { background: #e7f5ef; }
    .wcpd-node-children { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; color: #344054; }
    .wcpd-node-empty { color: #667085; padding: 8px; }
  `
  doc.head.appendChild(style)
}

function paint(win) {
  const host = win.__wcpdScheduleHost
  if (!host || !host.isConnected) return
  const state = stateFor(win)
  const chips = host.querySelector('[data-chips]')
  const error = host.querySelector('[data-error]')
  const panel = host.querySelector('[data-panel]')
  const maps = host.querySelector('[data-maps]')
  const nodes = host.querySelector('[data-nodes]')
  const toggle = host.querySelector('[data-act="toggle"]')
  chips.replaceChildren(...state.nodes.map(node => {
    const chip = host.ownerDocument.createElement('span')
    chip.className = 'wcpd-node-chip'
    const label = host.ownerDocument.createElement('b')
    label.textContent = node.name
    label.title = node.includeChildren ? '读取时包含子节点' : '只读取此节点'
    const remove = host.ownerDocument.createElement('button')
    remove.type = 'button'
    remove.textContent = '×'
    remove.setAttribute('aria-label', '移除' + node.name)
    remove.addEventListener('click', () => {
      state.nodes = state.nodes.filter(item => item.uid !== node.uid || item.roomKey !== node.roomKey)
      paint(win)
    })
    chip.append(label, remove)
    return chip
  }))
  error.hidden = !state.error
  error.textContent = state.error || ''
  panel.hidden = !state.open
  toggle.setAttribute('aria-expanded', state.open ? 'true' : 'false')
  toggle.textContent = state.open ? '收起' : (state.nodes.length ? '继续选择' : '选择节点')
  const mapQuery = state.mapQuery.trim().toLowerCase()
  const visibleMaps = state.maps.filter(map => !mapQuery || map.title.toLowerCase().includes(mapQuery))
  maps.replaceChildren()
  if (state.loading === 'maps') maps.append(note(host, '正在加载脑图…'))
  else if (!visibleMaps.length) maps.append(note(host, state.maps.length ? '没有匹配的脑图' : '还没有可读取的脑图'))
  else visibleMaps.forEach(map => maps.append(row(host, map.title, state.roomKey === map.roomKey, false, () => chooseMap(win, map))))
  const nodeQuery = state.nodeQuery.trim().toLowerCase()
  const visibleNodes = state.outline.filter(node => !nodeQuery || node.name.toLowerCase().includes(nodeQuery))
  nodes.replaceChildren()
  if (state.loading === 'nodes') nodes.append(note(host, '正在加载节点…'))
  else if (!state.roomKey) nodes.append(note(host, '先选择左侧的一张脑图'))
  else if (!visibleNodes.length) nodes.append(note(host, '这张脑图里没有匹配的节点'))
  else visibleNodes.forEach(node => {
    const selected = state.nodes.some(item => item.uid === node.uid && item.roomKey === state.roomKey)
    const item = row(host, node.name, false, selected, () => toggleNode(win, node))
    item.style.paddingLeft = (8 + node.depth * 14) + 'px'
    nodes.append(item)
  })
}

function note(host, text) {
  const item = host.ownerDocument.createElement('li')
  item.className = 'wcpd-node-empty'
  item.textContent = text
  return item
}

function row(host, text, current, selected, onClick) {
  const item = host.ownerDocument.createElement('li')
  item.textContent = text
  if (current) item.setAttribute('aria-current', 'true')
  if (selected) item.setAttribute('aria-selected', 'true')
  item.addEventListener('click', onClick)
  return item
}

async function loadMaps(win) {
  const state = stateFor(win)
  state.loading = 'maps'
  state.error = ''
  paint(win)
  try {
    const maps = []
    let cursor = ''
    for (let page = 0; page < 5; page += 1) {
      const query = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) })
      const response = await win.fetch('/api/files?' + query.toString(), { credentials: 'same-origin', cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || '无法加载脑图列表')
      maps.push(...(data.list || []).map(item => ({ roomKey: item.roomKey, title: item.title || '未命名' })))
      cursor = data.nextCursor || ''
      if (!cursor) break
    }
    state.maps = maps
  } catch (error) {
    state.error = error.message
  } finally {
    state.loading = ''
    paint(win)
  }
}

async function chooseMap(win, map) {
  const state = stateFor(win)
  state.roomKey = map.roomKey
  state.mapTitle = map.title
  state.loading = 'nodes'
  state.outline = []
  paint(win)
  try {
    const response = await win.fetch('/api/files/' + encodeURIComponent(map.roomKey) + '/outline?max_nodes=10000', { credentials: 'same-origin', cache: 'no-store' })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || '无法加载这张脑图的节点')
    state.outline = parseOutline(data.outline)
    if (!state.outline.length) state.error = '这张脑图还没有可选节点'
  } catch (error) {
    state.error = error.message
  } finally {
    state.loading = ''
    paint(win)
  }
}

function toggleNode(win, node) {
  const state = stateFor(win)
  const key = item => item.uid === node.uid && item.roomKey === state.roomKey
  if (state.nodes.some(key)) state.nodes = state.nodes.filter(item => !key(item))
  else if (state.nodes.length >= MAX_NODES) state.error = '最多选择 ' + MAX_NODES + ' 个节点'
  else {
    state.error = ''
    state.nodes = state.nodes.concat([{
      roomKey: state.roomKey,
      uid: node.uid,
      name: (state.mapTitle ? state.mapTitle + ' / ' : '') + node.name,
      includeChildren: state.includeChildren === true
    }])
  }
  paint(win)
}

function build(host, win) {
  const doc = host.ownerDocument
  host.className = 'wcpd-node-picker'
  host.innerHTML = `
    <div class="wcpd-node-picker-head"><span>脑图节点</span><button type="button" class="wcpd-node-open" data-act="toggle" aria-expanded="false">选择节点</button></div>
    <div class="wcpd-node-chips" data-chips></div>
    <p class="wcpd-node-hint">从一张脑图中选择节点。保存后，定时报告助手会按计划读取这些节点，不会修改脑图。</p>
    <p class="wcpd-node-error" data-error hidden></p>
    <div class="wcpd-node-panel" data-panel hidden>
      <div><input type="search" data-map-q placeholder="搜索脑图" aria-label="搜索脑图"><ul data-maps></ul></div>
      <div>
        <input type="search" data-node-q placeholder="搜索节点" aria-label="搜索节点">
        <label class="wcpd-node-children"><input type="checkbox" data-children>包含子节点</label>
        <ul data-nodes></ul>
      </div>
    </div>`
  host.addEventListener('mousedown', event => event.stopPropagation())
  host.addEventListener('keydown', event => { if (event.key === 'Enter') event.stopPropagation() })
  host.querySelector('[data-act="toggle"]').addEventListener('click', () => {
    const state = stateFor(win)
    state.open = !state.open
    if (state.open && !state.maps.length) loadMaps(win)
    else paint(win)
  })
  host.querySelector('[data-map-q]').addEventListener('input', event => { stateFor(win).mapQuery = event.target.value; paint(win) })
  host.querySelector('[data-node-q]').addEventListener('input', event => { stateFor(win).nodeQuery = event.target.value; paint(win) })
  host.querySelector('[data-children]').addEventListener('change', event => {
    const state = stateFor(win)
    state.includeChildren = event.target.checked
    state.nodes = state.nodes.map(node => ({ ...node, includeChildren: state.includeChildren }))
    paint(win)
  })
  for (const input of host.querySelectorAll('input')) input.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault() })
  paint(win)
}

async function restore(dialog, win) {
  const area = [...dialog.querySelectorAll('textarea')].find(el => /binding_id="[0-9a-f-]{36}"/.test(el.value || ''))
  if (!area) return
  const id = /binding_id="([0-9a-f-]{36})"/.exec(area.value)[1]
  try {
    const response = await win.fetch('/ai-workspace/api/wcpd-schedules/tasks', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } })
    const data = await response.json().catch(() => ({}))
    const task = (data.tasks || []).find(item => item.id === id)
    if (!task) return
    const state = stateFor(win)
    state.nodes = (task.nodes || []).map(node => ({ ...node, includeChildren: node.includeChildren === true }))
    state.includeChildren = state.nodes.some(node => node.includeChildren)
    const box = win.__wcpdScheduleHost && win.__wcpdScheduleHost.querySelector('[data-children]')
    if (box) box.checked = state.includeChildren
    paint(win)
    const plain = userInstruction(area.value)
    const proto = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value')
    if (proto && plain && plain !== area.value) {
      proto.set.call(area, plain)
      area.dispatchEvent(new win.Event('input', { bubbles: true }))
    }
  } catch { /* opening the editor still works when the previous binding cannot be listed */ }
}

export function installScheduleNodePicker(doc) {
  const win = doc && doc.defaultView
  if (!win || !doc.body) return
  installNet(win)
  const dialog = findScheduleDialog(doc)
  if (!dialog) {
    win.clearTimeout(win.__wcpdScheduleReset)
    win.__wcpdScheduleReset = win.setTimeout(() => {
      if (!findScheduleDialog(doc)) {
        const state = stateFor(win)
        state.nodes = []
        state.open = false
        state.error = ''
      }
    }, 700)
    return
  }
  win.clearTimeout(win.__wcpdScheduleReset)
  ensureStyle(doc)
  let host = dialog.querySelector('[data-wcpd-node-picker]')
  if (!host) {
    host = win.__wcpdScheduleHost && win.__wcpdScheduleHost.ownerDocument === doc ? win.__wcpdScheduleHost : doc.createElement('div')
    host.setAttribute('data-wcpd-node-picker', '')
    win.__wcpdScheduleHost = host
    placeHost(dialog, host)
  }
  if (!host.__built) {
    host.__built = true
    build(host, win)
  }
  if (!dialog.dataset.wcpdNodesRestored) {
    dialog.dataset.wcpdNodesRestored = '1'
    paint(win)
    let left = 4
    const attempt = () => {
      if (!dialog.isConnected || dialog.dataset.wcpdNodesLoaded) return
      const area = [...dialog.querySelectorAll('textarea')].find(el => /binding_id="[0-9a-f-]{36}"/.test(el.value || ''))
      if (!area && left > 0) { left -= 1; win.setTimeout(attempt, 300); return }
      if (!area) return
      dialog.dataset.wcpdNodesLoaded = '1'
      restore(dialog, win)
    }
    win.setTimeout(attempt, 300)
  }
}
