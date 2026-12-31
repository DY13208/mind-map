'use strict'
const { withTx } = require('./tx')
const { receiveFiles, cleanup } = require('./upload')
const { sanitizeName, duplicateCandidates, extOf, EXCEL } = require('./limits')
const access = require('./access')
const { rootSourceSql } = require('./rootBrowse')
const readApi = require('./read')
const { previewExcel } = require('./structurer/excel')
const { colLetter } = require('./structurer/header')
const { createBatches } = require('./batches')
const { createDirectLinks, PUBLIC_FILE } = require('./directLinks')
const { createCliSetup } = require('./cliSetup')
const { createShareLinks, PUBLIC_SHARE } = require('./shareLinks')
const { normalizeMappings, carryConfirmed } = require('./structurer/mapping')
const { instrumentPool, measureUpload, scope } = require('./metrics')
const { retryAfterMsFor } = require('./errors')
const { smartQuery } = require('./geekcloud/smart')
const { FORBIDDEN_REASONS } = require('./geekcloud/policy')
const { deleteFolderTree } = require('./folderDelete')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES = new Set(['stored', 'pending', 'parsing', 'structuring', 'done', 'partial', 'failed'])

function send(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(payload)
}
class HttpError extends Error { constructor(status, code, msg) { super(msg || code); this.status = status; this.code = code } }

function readJson(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'body_too_large')); req.destroy() } else chunks.push(c) })
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch (_) { reject(new HttpError(400, 'bad_json')) } })
    req.on('error', reject)
  })
}

// Visibility is the four-level check. A configured super-admin flag does not bypass it.
function ownerClause(user, alias, params, kind = 'file') {
  return access.visibleSql(user, kind, alias, params)
}

function fileView(f) {
  return {
    id: f.id, folderId: f.folder_id, name: f.name, ext: f.ext, mime: f.mime, size: Number(f.size), sha256: f.sha256,
    processingKind: f.processing_kind, status: f.status, statusDetail: f.status_detail, error: f.error, parseVersion: f.parse_version,
    currentRunId: f.current_run_id, createdAt: f.created_at, updatedAt: f.updated_at
  }
}

function createApi({ pool, storage, queue, config, limiter, geekcloud = null, cliSetupOptions = {} }) {
  instrumentPool(pool)
  const batches = createBatches(pool, queue)
  const directLinks = createDirectLinks(pool)
  const cliSetup = createCliSetup({ pool, storage, config, limiter, ...cliSetupOptions })
  const shareLinks = createShareLinks(pool)
  const packages = require('./packages').createPackages(pool,storage,queue,config)
  async function getFolder(db, user, id, minRole) {
    await access.requireRole(db, user, 'folder', id, minRole)
    const r = await db.query('select * from kb.folders where id = $1 and deleted_at is null', [id])
    if (!r.rows[0]) throw new HttpError(404, 'missing')
    return r.rows[0]
  }
  async function getFile(db, user, id, minRole) {
    if (minRole === 'viewer') return access.loadVisibleFile(db, user, id)
    await access.requireRole(db, user, 'file', id, minRole)
    const r = await db.query('select * from kb.files where id = $1 and deleted_at is null', [id])
    if (!r.rows[0]) throw new HttpError(404, 'missing')
    return r.rows[0]
  }

  async function upload(req, res, user, url) {
    const uploadStarted=performance.now(), uploadRss=process.memoryUsage().rss
    const batchId=url.searchParams.get('batch_id') || url.searchParams.get('batchId') || null
    if(batchId) { const b=await batches.load(pool,user,batchId); if(b.sealed_at||b.control==='cancelled')throw new HttpError(409,'batch_closed') }
    if(Array.isArray(user.scopeFolderIds) && !url.searchParams.get('folder_id') && !url.searchParams.get('folderId'))throw new HttpError(403,'folder_required')
    const len = Number(req.headers['content-length'] || 0)
    if (len && len > config.maxBatchBytes) throw new HttpError(413, 'batch_too_large')
    if (!/^multipart\/form-data/i.test(String(req.headers['content-type'] || ''))) throw new HttpError(415, 'multipart_required')
    const lease = limiter.acquire(user.id)
    if (!lease.ok) throw new HttpError(429, lease.code)
    let received
    try {
      received = await receiveFiles(req, { storage, maxFileBytes: config.maxFileBytes, maxFiles: config.maxFilesPerBatch, maxBatchBytes: config.maxBatchBytes })
    } finally { lease.release() }
    const { accepted, rejected, fields } = received
    if (received.filesLimit) rejected.push({ name: '*', code: 'too_many_files' })
    try {
      const folderId = url.searchParams.get('folderId') || url.searchParams.get('folder_id') || fields.folderId || fields.folder_id || null
      if (folderId) await getFolder(pool, user, folderId, 'editor')
      if (accepted.length && !limiter.take(user.id, accepted.length)) {
        const err = new HttpError(429, 'rate_limited')
        err.retryAfterMs = limiter.retryAfterMs(user.id)
        throw err
      }
      if(batchId) for(const r of rejected) await batches.reject(user,batchId,{key:String(url.searchParams.get('client_key')||'rejected:'+r.name).slice(0,300),name:r.name,error:r.code,uploadMetrics:{uploadMs:performance.now()-uploadStarted,rssBytes:process.memoryUsage().rss}})
      const results = []
      for (const f of accepted) {
        const key = await storage.commitTemp(f.tmp, f.sha256)
        const out = await withTx(pool, async c => {
          await c.query("select pg_advisory_xact_lock(hashtext('kb.upload.admission'))")
          async function recorded(result,runId) {
            if(batchId) await batches.attach(c,user,batchId,{file:result,runId,duplicate:!!result.duplicate,name:f.name,
              clientKey: String(url.searchParams.get('client_key') || f.sha256+':'+f.name).slice(0,300),
              metrics:{uploadMs:performance.now()-uploadStarted,rssPeakBytes:Math.max(uploadRss,process.memoryUsage().rss,scope.getStore()?.rssPeakBytes||0),bytes:f.size,dbMs:scope.getStore()?.dbMs||0,dbWriteMs:scope.getStore()?.dbWriteMs||0}})
            return {...result,batchId}
          }
          const dup = await c.query(
            `select * from kb.files where owner_id = $1 and team_id is null and sha256 = $2 and folder_id is not distinct from $3::uuid and name=$4 and deleted_at is null`, [user.id, f.sha256, folderId, f.name])
          if (dup.rows[0]) {
            if (dup.rows[0].owner_id !== user.id) throw new HttpError(404, 'missing')
            await getFile(c,user,dup.rows[0].id,'viewer')
            const rid=(await c.query('select id from kb.parse_runs where file_id=$1 order by created_at desc limit 1',[dup.rows[0].id])).rows[0]?.id
            return recorded({ ...fileView(dup.rows[0]), duplicate: true },rid)
          }
          const processable = ['document','text'].includes(f.processingKind) && f.size > 0
          const ins = await c.query(
            `insert into kb.files (folder_id, owner_id, name, ext, mime, size, sha256, storage_key, status, created_by,processing_kind,status_detail)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,$10,$11)
             returning *`, [folderId, user.id, f.name, f.ext, f.mime, f.size, f.sha256, key, processable?'pending':'stored',f.processingKind,processable?'已保存，等待建立索引':'仅存储，可下载原文件'])
          const file = ins.rows[0]
          const run = processable ? await c.query(`insert into kb.parse_runs (file_id, options) values ($1, $2) returning id`, [file.id, { source: 'upload', batchId }]) : {rows:[]}
          await c.query(`insert into kb.audit (actor, action, target, meta) values ($1,'file.upload',$2,$3)`, [user.id, file.id, { name: f.name, size: f.size, sha256: f.sha256 }])
          return recorded({ ...fileView(file), duplicate: false },run.rows[0]?.id || null)
        })
        results.push(out)
      }
      const created = results.filter(r => !r.duplicate).length
      // Admission failure must never turn a committed upload into an upload error.
      await require('./admission').admitUploads(pool,queue,config).catch(err => console.error('[file-kb] admission:',err.code||err.message))
      const status = created ? 201 : results.length ? 200 : (rejected.some(r => r.code === 'file_too_large') ? 413 : 400)
      // Single-file upload (frontend contract: field `file`) returns the file object itself;
      // batch keeps { files, rejected }. Both carry files/rejected.
      const body = results.length === 1 && accepted.length === 1 ? { ...results[0], files: results, rejected } : { files: results, rejected }
      if (!results.length && rejected.length) { body.code = rejected[0].code; body.error = rejected[0].code }
      send(res, status, body)
    } catch (err) {
      await cleanup(accepted)
      throw err
    }
  }

  function pageParams(url, def = 50, max = 200) {
    const pageSize = Math.min(Math.max(Number(url.searchParams.get('pageSize') || url.searchParams.get('limit')) || def, 1), max)
    const page = Math.max(Number(url.searchParams.get('page')) || 1, 1)
    return { page, pageSize, offset: (page - 1) * pageSize }
  }
  const qp = (url, ...names) => { for (const n of names) { const v = url.searchParams.get(n); if (v != null && v !== '') return v } return null }

  async function listFiles(res, user, url) {
    const params = []
    const where = ['f.deleted_at is null', ownerClause(user, 'f', params)]
    const folderId = qp(url, 'folderId', 'folder_id')
    if (folderId) { if (!UUID.test(folderId)) throw new HttpError(400, 'bad_folder_id'); params.push(folderId); where.push(`f.folder_id = $${params.length}`) }
    const status = url.searchParams.get('status')
    if (status) { if (!STATUSES.has(status)) throw new HttpError(400, 'bad_status'); params.push(status); where.push(`f.status = $${params.length}`) }
    const q = url.searchParams.get('q')
    if (q) { params.push(`%${q.replace(/[%_\\]/g, m => '\\' + m).slice(0, 200)}%`); where.push(`f.name ilike $${params.length}`) }
    const idsRaw = url.searchParams.get('ids')
    if (idsRaw) {
      const ids = idsRaw.split(',').map(s => s.trim()).filter(Boolean)
      if (!ids.length || ids.length > 50 || ids.some(id => !UUID.test(id))) throw new HttpError(400, 'bad_ids')
      params.push(ids)
      where.push(`f.id = any($${params.length}::uuid[])`)
    }
    const cursor = url.searchParams.get('cursor')
    const { page, pageSize, offset } = pageParams(url)
    const total = cursor ? null : (await pool.query(`select count(*)::int n from kb.files f where ${where.join(' and ')}`, params)).rows[0].n
    if (cursor) {
      const [ts, id] = Buffer.from(cursor, 'base64url').toString().split('|')
      if (!UUID.test(id || '') || isNaN(Date.parse(ts))) throw new HttpError(400, 'bad_cursor')
      params.push(ts, id); where.push(`(f.updated_at, f.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
    }
    params.push(pageSize + 1)
    const lim = `$${params.length}`
    let off = ''
    if (!cursor && offset) { params.push(offset); off = ` offset $${params.length}` }
    // Keep the database's microsecond precision in the cursor; JS Date is millisecond-only.
    const r = await pool.query(
      `select f.*, to_char(f.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_updated_at
        from kb.files f where ${where.join(' and ')} order by f.updated_at desc, f.id desc limit ${lim}${off}`, params)
    const rows = r.rows.slice(0, pageSize)
    const last = rows[rows.length - 1]
    const next = r.rows.length > pageSize ? Buffer.from(`${last.cursor_updated_at}|${last.id}`).toString('base64url') : null
    const items = rows.map(fileView)
    send(res, 200, { items, files: items, total, page, pageSize, nextCursor: next, next_cursor: next })
  }

  async function fileDetail(res, user, id) {
    const f = await getFile(pool, user, id, 'viewer')
    const runs = await pool.query(`select id, status, docling_status, error, raw_json_key is not null as has_raw, stats, created_at, started_at, finished_at from kb.parse_runs where file_id = $1 order by created_at desc limit 10`, [id])
    const jobs = await pool.query(`select id, kind, resource_class, batch_id, state, attempts, max_attempts, run_after, last_error, deferred_count, first_started_at, metrics, updated_at from kb.jobs where file_id = $1 order by id desc limit 20`, [id])
    const counts = f.current_run_id ? (await pool.query(
      `select (select count(*)::int from kb.blocks where run_id = $1) blocks, (select count(*)::int from kb.records where run_id = $1) records, (select count(*)::int from kb.fields where run_id = $1) fields`, [f.current_run_id])).rows[0] : null
    send(res, 200, { ...fileView(f), runs: runs.rows, jobs: jobs.rows, counts })
  }

  async function updateFile(req, res, user, id) {
    const body = await readJson(req)
    const out = await withTx(pool, async c => {
      const f = await getFile(c, user, id, 'editor')
      const sets = []
      const params = [f.id]
      let nextName = f.name
      if (body.name != null) {
        if (!String(body.name).trim()) throw new HttpError(400, 'name_required')
        nextName = sanitizeName(body.name)
        params.push(nextName); sets.push(`name = $${params.length}`)
      }
      const folderKey = Object.prototype.hasOwnProperty.call(body, 'folderId') ? 'folderId'
        : Object.prototype.hasOwnProperty.call(body, 'folder_id') ? 'folder_id' : ''
      let moving = false
      let nextFolder = f.folder_id
      if (folderKey) {
        const raw = body[folderKey]
        const dest = raw == null || raw === '' ? null : String(raw)
        if (dest && !UUID.test(dest)) throw new HttpError(400, 'bad_folder_id')
        if (String(dest || '') !== String(f.folder_id || '')) {
          if (Array.isArray(user.scopeFolderIds) && !dest) throw new HttpError(403, 'folder_required')
          if (dest) await getFolder(c, user, dest, 'editor')
          moving = true
          nextFolder = dest
          params.push(dest); sets.push(`folder_id = $${params.length}`)
        }
      }
      if (!sets.length) return f
      const clash = await c.query(
        `select id from kb.files
          where deleted_at is null and id <> $1
            and owner_id = $2
            and coalesce(team_id, '') = coalesce($3, '')
            and coalesce(folder_id, '00000000-0000-0000-0000-000000000000'::uuid)
              = coalesce($4::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
            and name = $5 and sha256 = $6
          limit 1`,
        [f.id, f.owner_id, f.team_id || '', nextFolder, nextName, f.sha256])
      if (clash.rows[0]) throw new HttpError(409, 'file_exists', '目标位置已有相同内容的同名文件')
      let r
      try {
        r = await c.query(`update kb.files set ${sets.join(', ')}, updated_at = now() where id = $1 returning *`, params)
      } catch (err) {
        if (err && err.code === '23505') throw new HttpError(409, 'file_exists', '目标位置已有相同内容的同名文件')
        throw err
      }
      await c.query(
        `insert into kb.audit (actor, action, target, meta) values ($1,$2,$3,$4)`,
        [user.id, moving ? 'file.move' : 'file.update', f.id, moving ? { fromFolderId: f.folder_id, folderId: nextFolder, name: nextName } : body])
      return r.rows[0]
    })
    send(res, 200, fileView(out))
  }

  function blockView(b) {
    return {
      id: String(b.id), seq: b.seq, type: b.type, text: b.text, page: b.page,
      lineStart:b.line_start, lineEnd:b.line_end,
      bbox: b.bbox && Array.isArray(b.bbox.norm) ? b.bbox.norm : readApi.bboxOf(b.bbox), rawBbox: b.bbox,
      sheet: b.sheet, row: b.data && b.data.row != null ? b.data.row : null, cell: b.cell_range,
      headingPath: b.heading_path || [], table: b.data || null
    }
  }

  async function fileBlocks(res, user, id, url) {
    const f = await getFile(pool, user, id, 'viewer')
    const { page, pageSize, offset } = pageParams(url, 200, 500)
    if (!f.current_run_id) return send(res, 200, { items: [], blocks: [], total: 0, page, pageSize, nextCursor: null, next_cursor: null, status: f.status })
    const params = [f.current_run_id]
    const where = ['run_id = $1']
    const cursor = url.searchParams.get('cursor')
    if (cursor) {
      let seq
      try { seq = JSON.parse(Buffer.from(cursor, 'base64url').toString()) } catch (_) { throw new HttpError(400, 'bad_cursor') }
      if (!Number.isInteger(seq) || seq < 0) throw new HttpError(400, 'bad_cursor')
      params.push(seq)
      where.push(`seq > $${params.length}`)
    }
    const total = (await pool.query('select count(*)::int n from kb.blocks where run_id = $1', [f.current_run_id])).rows[0].n
    params.push(pageSize + 1)
    const lim = params.length
    let offSql = ''
    if (!cursor && offset) { params.push(offset); offSql = ` offset $${params.length}` }
    const r = await pool.query(
      `select id, seq, type, text, page, bbox, sheet, cell_range, heading_path, data, line_start, line_end from kb.blocks where ${where.join(' and ')} order by seq limit $${lim}${offSql}`,
      params)
    const rows = r.rows.slice(0, pageSize)
    const items = rows.map(blockView)
    const next = r.rows.length > pageSize ? Buffer.from(JSON.stringify(rows[rows.length - 1].seq)).toString('base64url') : null
    send(res, 200, { items, blocks: items, total, page, pageSize, runId: f.current_run_id, nextCursor: next, next_cursor: next })
  }

  async function shareText(res, code, fileId) {
    const link = await shareLinks.authorizeFile(code, fileId)
    const file = await getFile(pool, link.user, link.fileId, 'viewer')
    if (!shareLinks.textExt(file.ext)) throw new HttpError(415, 'not_text')
    const fs = require('fs')
    const fh = await fs.promises.open(storage.resolveKey(file.storage_key), 'r').catch(() => null)
    if (!fh) throw new HttpError(410, 'object_missing')
    try {
      const st = await fh.stat()
      const len = Math.min(Number(st.size), shareLinks.textLimit)
      const buf = Buffer.alloc(len)
      if (len) await fh.read(buf, 0, len, 0)
      send(res, 200, { name: file.name, mime: file.mime, text: buf.toString('utf8'), truncated: Number(st.size) > len })
    } finally { await fh.close() }
  }

  const MEDIA_MIME = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4' }
  const INLINE_SAFE = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'])
  async function fileRaw(req, res, user, id) {
    const f = await getFile(pool, user, id, 'viewer')
    const filePath = storage.resolveKey(f.storage_key)
    const st = await require('fs').promises.stat(filePath).catch(() => null)
    if (!st) throw new HttpError(410, 'object_missing')
    const mediaMime = MEDIA_MIME[f.ext]
    const inline = INLINE_SAFE.has(f.ext) || !!mediaMime
    const enc = encodeURIComponent(f.name)
    const headers = {
      'Content-Type': mediaMime || (inline ? f.mime : (f.ext === 'xlsx' || f.ext === 'xls' || f.ext === 'docx' || f.ext === 'pptx' ? f.mime : 'application/octet-stream')),
      'Content-Length': st.size,
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${enc}"; filename*=UTF-8''${enc}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ETag: `"${f.sha256}"`
    }
    // html/md/csv etc. are never rendered same-origin; non-inline types get a sandbox CSP as well.
    if (!inline) headers['Content-Security-Policy'] = "sandbox; default-src 'none'"
    if (req.headers['if-none-match'] === headers.ETag) { res.writeHead(304, { ETag: headers.ETag }); return res.end() }
    let range = null
    // Native media players request byte ranges for seeking without downloading the whole file.
    if (req.method !== 'HEAD' && req.headers.range && (!req.headers['if-range'] || req.headers['if-range'] === headers.ETag)) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
      const start = match && match[1] ? Number(match[1]) : match && match[2] ? Math.max(0, st.size - Number(match[2])) : NaN
      const end = match && match[1] && match[2] ? Math.min(st.size - 1, Number(match[2])) : st.size - 1
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= st.size || (match && !match[1] && Number(match[2]) === 0)) {
        res.writeHead(416, { ...headers, 'Content-Length': 0, 'Content-Range': `bytes */${st.size}` })
        return res.end()
      }
      range = { start, end }
      headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`
      headers['Content-Length'] = end - start + 1
    }
    res.writeHead(range ? 206 : 200, headers)
    if (req.method === 'HEAD') return res.end()
    await new Promise((resolve, reject) => {
      const s = require('fs').createReadStream(filePath, range || undefined)
      s.on('error', reject); res.on('close', resolve); s.pipe(res)
    })
  }

  const FIELD_TYPE = { int: 'number', numeric: 'number', date: 'date', bool: 'string', text: 'string' }
  const SPECIAL_COL = { sku: 'sku', price: 'price', stock: 'stock', record_date: 'record_date', date: 'record_date' }

  async function listFields(res, user, url) {
    const fileId = qp(url, 'fileId', 'file_id')
    if (!fileId) throw new HttpError(400, 'fileId_required')
    const f = await getFile(pool, user, fileId, 'viewer')
    if (!f.current_run_id) return send(res, 200, { fields: [] })
    const run = (await pool.query('select stats from kb.parse_runs where id = $1', [f.current_run_id])).rows[0]
    const special = (run && run.stats && run.stats.special) || {}
    const r = await pool.query('select sheet, col_index, name, inferred_type, header_row, confidence, confirmed, table_index from kb.fields where run_id = $1 order by sheet, table_index, col_index', [f.current_run_id])
    const fields = r.rows.map(x => {
      const sp = Object.entries(special[x.sheet] || {}).find(([, name]) => name === x.name)
      return {
        key: x.name, label: x.name, type: sp ? (sp[0] === 'record_date' ? 'date' : sp[0]) : FIELD_TYPE[x.inferred_type] || 'string',
        sheet: x.sheet, colIndex: x.col_index, inferredType: x.inferred_type, column: sp ? sp[0] : null,
        headerRow: x.header_row, confidence: x.confidence == null ? null : Number(x.confidence), confirmed: x.confirmed !== false, tableIndex: x.table_index
      }
    })
    send(res, 200, { fields })
  }

  async function listRecords(res, user, url) {
    const body = await readApi.queryRecords(pool, user, {
      fileId: qp(url, 'fileId', 'file_id'), filters: url.searchParams.get('filters') || [],
      limit: qp(url, 'limit', 'pageSize'), page: url.searchParams.get('page'),
      cursor: url.searchParams.get('cursor'), sheet: url.searchParams.get('sheet'), tableIndex: url.searchParams.get('table_index')
    })
    send(res, 200, body)
  }

  async function reparse(res, user, id) {
    const out = await withTx(pool, async c => {
      const f = await getFile(c, user, id, 'editor')
      if (['archive','binary'].includes(f.processing_kind) || Number(f.size)===0) throw new HttpError(400,'storage_only','此附件仅存储，无需解析')
      await c.query('select id from kb.files where id = $1 for update', [f.id])
      const active = await c.query(`select id from kb.parse_runs where file_id = $1 and status in ('queued','running')`, [f.id])
      if (active.rows.length) throw new HttpError(409, 'job_in_progress')
      const run = await c.query(`insert into kb.parse_runs (file_id, options) values ($1, $2) returning id`, [f.id, { source: 'reparse', by: user.id }])
      const jobId = await queue.enqueue(c, { fileId: f.id, runId: run.rows[0].id, kind: 'parse' })
      await c.query(`update kb.files set status = 'pending', status_detail = 'reparse queued', updated_at = now() where id = $1`, [f.id])
      await c.query(`insert into kb.audit (actor, action, target) values ($1,'file.reparse',$2)`, [user.id, f.id])
      return { id: f.id, status: 'pending', runId: run.rows[0].id, jobId: jobId == null ? null : String(jobId) }
    })
    send(res, 202, out)
  }

  // Failures the user can act on: the latest job of a live file they can see.
  // Jobs superseded by a newer run and files in the recycle bin are excluded.
  async function listFailedJobs(res, user, url) {
    const params = []
    const visible = ownerClause(user, 'f', params)
    params.push(user.id)
    const roleOf = `kb.effective_role('file', f.id, $${params.length})`
    params.push(Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 100))
    const r = await pool.query(
      `select j.id, j.file_id, j.kind, j.attempts, j.max_attempts, j.last_error, j.updated_at,
              f.name, f.ext, f.status, ${roleOf} as role, count(*) over ()::int as total
       from kb.jobs j join kb.files f on f.id = j.file_id
       where j.state = 'failed' and f.deleted_at is null and ${visible}
         and not exists (select 1 from kb.jobs n where n.file_id = j.file_id and n.id > j.id)
       order by j.updated_at desc limit $${params.length}`, params)
    const items = r.rows.map(j => ({
      id: String(j.id), fileId: j.file_id, fileName: j.name, ext: j.ext, fileStatus: j.status,
      kind: j.kind, attempts: j.attempts, maxAttempts: j.max_attempts, lastError: j.last_error,
      failedAt: j.updated_at, canRetry: access.rank(j.role) >= access.rank('editor')
    }))
    send(res, 200, { items, total: r.rows[0] ? r.rows[0].total : 0 })
  }

  async function dismissJob(res, user, id) {
    if (!/^\d{1,18}$/.test(id)) throw new HttpError(400, 'bad_job_id')
    await withTx(pool, async c => {
      const j = (await c.query('select id, file_id, state from kb.jobs where id = $1 for update', [id])).rows[0]
      if (!j) throw new HttpError(404, 'missing')
      await getFile(c, user, j.file_id, 'editor')
      if (j.state !== 'failed') throw new HttpError(409, 'job_not_failed')
      await c.query(`update kb.jobs set state = 'cancelled', updated_at = now() where id = $1`, [j.id])
      await c.query(`insert into kb.audit (actor, action, target, meta) values ($1,'job.dismiss',$2,$3)`, [user.id, j.file_id, { jobId: String(j.id) }])
    })
    send(res, 200, { id: String(id), dismissed: true })
  }

  function parseStructureBody(body) {
    const list = Array.isArray(body && body.sheets) ? body.sheets : []
    if (!list.length || list.length>100) throw new HttpError(400, 'bad_layout')
    return list.map(s => {
      if (!s || typeof s.sheet !== 'string' || !s.sheet.trim()) throw new HttpError(400, 'bad_layout')
      if (s.mode != null && !['table', 'form', 'skip'].includes(s.mode)) throw new HttpError(400, 'bad_layout')
      if (s.mode === 'skip') return { sheet: s.sheet.trim().slice(0, 200), mode: 'skip', headerRows: [], dataStartRow: null }
      const headerRows = [...new Set((Array.isArray(s.headerRows) ? s.headerRows : []).map(Number))]
        .filter(n => Number.isInteger(n) && n > 0 && n < 1000000)
        .sort((a, b) => a - b)
      const dataStartRow = Number(s.dataStartRow)
      if (!headerRows.length || headerRows.length>10 || !Number.isInteger(dataStartRow) || dataStartRow <= headerRows[headerRows.length - 1]) {
        throw new HttpError(400, 'bad_layout')
      }
      const columns = (Array.isArray(s.columns) ? s.columns : []).filter(c => c && Number.isInteger(Number(c.index)) && Number(c.index) >= 0 && Number(c.index) < 500 && String(c.name || '').trim())
        .map(c => ({ index: Number(c.index), name: String(c.name).trim().slice(0, 200) }))
      const columnOverrides=s.columnOverrides == null ? null : s.columnOverrides
      if(columnOverrides != null && (!Array.isArray(columnOverrides)||columnOverrides.some(c=>!Number.isInteger(c.index)||c.index<0||c.index>=500||typeof c.name!=='string'||!c.name.trim()||c.name.length>200)))throw new HttpError(400,'bad_layout')
      return { sheet: s.sheet.trim().slice(0, 200), headerRows, dataStartRow, columns, columnOverrides, mode: s.mode || 'table', form: s.form }
    })
  }

  function previewQuery(url) {
    const sheet = url && (url.searchParams.get('sheet') || null)
    const fromRaw = url && (url.searchParams.get('from_row') || url.searchParams.get('fromRow'))
    const limitRaw = url && url.searchParams.get('limit')
    const fromRow = fromRaw == null || fromRaw === '' ? 1 : Number(fromRaw)
    const limit = limitRaw == null || limitRaw === '' ? 12 : Number(limitRaw)
    if (!Number.isInteger(fromRow) || fromRow < 1 || fromRow > 1000000) throw new HttpError(400, 'bad_layout')
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, 'bad_layout')
    return { sheet, fromRow, limit }
  }

  async function fileLayout(res, user, id, url) {
    const page = previewQuery(url)
    const f = await getFile(pool, user, id, 'viewer')
    if (!EXCEL.has(f.ext)) throw new HttpError(415, 'not_excel')
    const preview = await previewExcel(storage.resolveKey(f.storage_key), { fromRow: page.fromRow, limit: page.limit, sheet: page.sheet, maxRows: page.limit, maxCols: 80 })
    const run = f.current_run_id
      ? (await pool.query('select stats from kb.parse_runs where id = $1', [f.current_run_id])).rows[0]
      : null
    const sheets = preview.sheets.map(sheet => {
      const region = (sheet.regions && sheet.regions[0]) || { headerRows: [], dataStartRow: null, confidence: 0, needsConfirmation: true, headers: [] }
      const appliedSheet = run && run.stats && run.stats.layout && Array.isArray(run.stats.layout.sheets)
        ? run.stats.layout.sheets.find(s => s.sheet === sheet.name)
        : null
      const applied = appliedSheet && appliedSheet.regions && appliedSheet.regions[0]
      const skipped = applied && applied.confirmed && applied.mode === 'skip'
      const headers = skipped ? [] : applied && applied.confirmed && Array.isArray(applied.headers) && applied.headers.length ? applied.headers : (region.headers || [])
      const headerRows = skipped ? [] : applied && applied.confirmed && applied.headerRows && applied.headerRows.length ? applied.headerRows : (region.headerRows || [])
      const dataStartRow = skipped ? null : applied && applied.confirmed && applied.dataStartRow ? applied.dataStartRow : region.dataStartRow
      const mode = applied && applied.confirmed ? (applied.mode || 'table') : (region.mode || 'table')
      const width = Math.max(mode === 'form' ? 0 : headers.length, ...sheet.preview.map(r => (r.values || []).length), 0)
      return {
        name: sheet.name,
        mode,
        form: applied && applied.confirmed ? applied.form : region.form,
        reason: applied && applied.confirmed ? applied.reason : region.reason,
        merges: sheet.merges || [],
        rowCount: sheet.rowCount,
        columnCount: sheet.columnCount,
        mappingVersion: 2,
        columnsAreSnapshot: true,
        confidence: applied && applied.confirmed ? 1 : region.confidence,
        needsConfirmation: applied && applied.confirmed ? false : region.needsConfirmation === true,
        confirmed: !!(applied && applied.confirmed),
        headerRows,
        dataStartRow,
        regions: sheet.regions,
        columns: headers.map((name, index) => ({
          index,
          letter: colLetter(index),
          name,
          samples: mode === 'form' ? [] : sheet.preview.filter(r => dataStartRow && r.row >= dataStartRow && !headerRows.includes(r.row)).slice(0, 3).map(r => (r.values && r.values[index] != null ? r.values[index] : ''))
        })),
        previewFromRow: sheet.previewFromRow || page.fromRow,
        previewLimit: sheet.previewLimit || page.limit,
        rowCountExact: sheet.rowCountExact === true,
        preview: sheet.preview.map(r => ({ row: r.row, values: Array.from({ length: width }, (_, i) => (r.values && r.values[i] != null ? r.values[i] : null)) }))
      }
    })
    send(res, 200, { fileId: f.id, sheet: page.sheet, fromRow: page.fromRow, limit: page.limit, sheets })
  }

  async function restructure(req, res, user, id) {
    const body = await readJson(req, 262144)
    let sheets = parseStructureBody(body)
    const out = await withTx(pool, async c => {
      const f = await getFile(c, user, id, 'editor')
      if (!EXCEL.has(f.ext)) throw new HttpError(415, 'not_excel')
      await c.query('select id from kb.files where id = $1 for update', [f.id])
      const active = await c.query(`select id from kb.jobs where file_id = $1 and state in ('queued','running')`, [f.id])
      if (active.rows.length) throw new HttpError(409, 'job_in_progress')
      const preview=await previewExcel(storage.resolveKey(f.storage_key),{maxCols:500,selectedBySheet:Object.fromEntries(sheets.map(s=>[s.sheet,s.headerRows]))})
      const current=f.current_run_id?(await c.query('select stats, options from kb.parse_runs where id=$1',[f.current_run_id])).rows[0]:null
      sheets=carryConfirmed(normalizeMappings(sheets,preview,current?.stats?.layout),current?.options?.structure)
      const options = { source: 'structure', by: user.id, structure: { confirmed: true, sheets } }
      const run = await c.query(
        `insert into kb.parse_runs (file_id, options, raw_json_key, docling_status)
         select f.id, $2::jsonb, p.raw_json_key, p.docling_status
         from kb.files f left join kb.parse_runs p on p.id = f.current_run_id
         where f.id = $1
         returning id`,
        [f.id, JSON.stringify(options)])
      const jobId = await queue.enqueue(c, { fileId: f.id, runId: run.rows[0].id, kind: 'structure' })
      await c.query(`update kb.files set status = 'structuring', status_detail = 'structure queued', updated_at = now() where id = $1`, [f.id])
      await c.query(`insert into kb.audit (actor, action, target) values ($1,'file.structure',$2)`, [user.id, f.id])
      return { id: f.id, status: 'structuring', runId: run.rows[0].id, jobId: jobId == null ? null : String(jobId) }
    })
    send(res, 202, out)
  }

  async function deleteFile(res, user, id) {
    await withTx(pool, async c => {
      const f = await getFile(c, user, id, 'manager')
      await c.query(`update kb.files set deleted_at = now(), updated_at = now() where id = $1`, [f.id])
      await c.query(`update kb.jobs set state = 'cancelled', lease_token = null, locked_until = null, updated_at = now() where file_id = $1 and state in ('queued','running')`, [f.id])
      await c.query(`insert into kb.audit (actor, action, target) values ($1,'file.delete',$2)`, [user.id, f.id])
    })
    send(res, 200, { id, deleted: true })
  }

  const folderView = f => ({ id: f.id, parentId: f.parent_id, name: f.name, path: f.path, createdAt: f.created_at, updatedAt: f.updated_at, effectiveRole: f.role || 'owner', inherit: f.inherit_acl !== false })

  async function createFolder(req, res, user) {
    const body = await readJson(req)
    if (!body.name || !String(body.name).trim()) throw new HttpError(400, 'name_required')
    const name = sanitizeName(body.name)
    const parentId = body.parentId || body.parent_id || null
    if (Array.isArray(user.scopeFolderIds) && !parentId) throw new HttpError(403, 'folder_required')
    let parentPath = '/'
    if (parentId) {
      const parent = await getFolder(pool, user, parentId, 'editor')
      await access.assertNoCycle(pool, null, parent.id)
      parentPath = parent.path
    }
    const path = `${parentPath.replace(/\/$/, '')}/${name}`
    if (body.reuse !== true) {
      const r = await pool.query(
        `insert into kb.folders (owner_id, parent_id, name, path) values ($1,$2,$3,$4) returning *`,
        [user.id, parentId, name, path])
      return send(res, 201, folderView(r.rows[0]))
    }
    // reuse: folder upload asks for "this name under this parent" and gets the existing folder
    // when the caller can write into it. Serialized per (parent, name) so concurrent calls make one.
    // At the root only the caller's own folders are reused; elsewhere any sibling the caller can edit.
    const out = await withTx(pool, async c => {
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`kb.folder.ensure:${parentId || 'root:' + user.id}:${name}`])
      const same = await c.query(
        `select * from kb.folders
          where parent_id is not distinct from $1 and name = $2 and deleted_at is null
            and ($1::uuid is not null or owner_id = $3)
          order by created_at, id limit 20`, [parentId, name, user.id])
      for (const row of same.rows) {
        const role = await access.effectiveRole(c, 'folder', row.id, user)
        if (access.rank(role) >= access.rank('editor')) return { status: 200, row: { ...row, role }, reused: true }
      }
      const r = await c.query(
        `insert into kb.folders (owner_id, parent_id, name, path) values ($1,$2,$3,$4) returning *`,
        [user.id, parentId, name, path])
      return { status: 201, row: r.rows[0], reused: false }
    })
    send(res, out.status, { ...folderView(out.row), reused: out.reused })
  }

  async function listFolders(res, user, url) {
    const params = []
    const parent = qp(url, 'parentId', 'parent_id')
    const search = String(url.searchParams.get('q') || '').trim().slice(0, 200)
    const root = (!parent && !search) || parent === 'root'
    const where = []
    let fromSql
    // Root = top-level folders plus visible folders whose parent the caller cannot see
    // (e.g. a subfolder shared directly), so shared folders are reachable from the tree.
    if (root) {
      const extra = []
      if (search) {
        params.push(`%${search.replace(/[%_\\]/g, value => '\\' + value)}%`)
        extra.push(`f.name ilike $${params.length}`)
      }
      fromSql = rootSourceSql(user, 'folder', 'f', params, extra)
    } else {
      where.push('f.deleted_at is null', ownerClause(user, 'f', params, 'folder'))
      if (search) {
        params.push(`%${search.replace(/[%_\\]/g, value => '\\' + value)}%`)
        where.push(`f.name ilike $${params.length}`)
      }
      if (parent) { if (!UUID.test(parent)) throw new HttpError(400, 'bad_parent_id'); params.push(parent); where.push(`f.parent_id = $${params.length}`) }
      fromSql = `kb.folders f where ${where.join(' and ')}`
    }
    const cursor = url.searchParams.get('cursor')
    if (cursor) {
      let decoded
      try { decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString()) } catch (_) { throw new HttpError(400, 'bad_cursor') }
      if (!Array.isArray(decoded) || decoded.length !== 2 || typeof decoded[0] !== 'string' || !UUID.test(String(decoded[1]))) throw new HttpError(400, 'bad_cursor')
      params.push(decoded[0], decoded[1])
      const keyset = `(f.name, f.id) > ($${params.length - 1}, $${params.length}::uuid)`
      fromSql = root ? `${fromSql} where ${keyset}` : `${fromSql} and ${keyset}`
    }
    const { pageSize } = pageParams(url, 100, 200)
    params.push(user.id)
    const roleParam = params.length
    params.push(pageSize + 1)
    const r = await pool.query(
      `select f.*, kb.effective_role('folder', f.id, $${roleParam}) as role,
              exists(select 1 from kb.folders c where c.parent_id = f.id and c.deleted_at is null and kb.effective_role('folder', c.id, $${roleParam}) is not null) as has_children
         from ${fromSql} order by f.name, f.id limit $${params.length}`, params)
    const rows = r.rows.slice(0, pageSize)
    const items = rows.map(row => ({ ...folderView(row), hasChildren: row.has_children === true }))
    const next = r.rows.length > pageSize ? Buffer.from(JSON.stringify([rows[rows.length - 1].name, rows[rows.length - 1].id])).toString('base64url') : null
    send(res, 200, { items, folders: items, nextCursor: next, next_cursor: next })
  }

  async function renameFolder(req, res, user, id) {
    const body = await readJson(req)
    if (!body.name || !String(body.name).trim()) throw new HttpError(400, 'name_required')
    const f = await getFolder(pool, user, id, 'editor')
    const stamp = body.updatedAt || body.updated_at
    if (stamp && new Date(stamp).getTime() !== new Date(f.updated_at).getTime()) throw new HttpError(409, 'stale_update')
    const parentId = Object.prototype.hasOwnProperty.call(body, 'parentId') ? (body.parentId || null) : undefined
    const name = sanitizeName(body.name)
    const moving = parentId !== undefined && String(parentId || '') !== String(f.parent_id || '')
    if (parentId !== undefined) {
      if (Array.isArray(user.scopeFolderIds) && !parentId) throw new HttpError(403, 'folder_required')
      await getFolder(pool, user, id, 'manager')
      if (parentId) await getFolder(pool, user, parentId, 'editor')
      await access.assertNoCycle(pool, id, parentId)
    }
    let row
    if (moving) {
      const parent = parentId ? await getFolder(pool, user, parentId, 'editor') : null
      const base = parent ? String(parent.path || '').replace(/\/$/, '') : ''
      const r = await pool.query(
        `with recursive walk as (
           select id, $2::text as path, 0 as n from kb.folders where id = $1 and deleted_at is null
           union all
           select c.id, w.path || '/' || c.name, w.n + 1
             from kb.folders c
             join walk w on c.parent_id = w.id
            where c.deleted_at is null and w.n < 64
         )
         update kb.folders f set
           name = case when f.id = $1 then $3 else f.name end,
           parent_id = case when f.id = $1 then $4::uuid else f.parent_id end,
           path = walk.path,
           updated_at = now()
         from walk where f.id = walk.id
         returning f.*`,
        [id, `${base}/${name}`, name, parentId])
      row = r.rows.find(item => item.id === id)
    } else {
      const r = await pool.query(
        `update kb.folders set name = $2,
           parent_id = case when $3::boolean then $4::uuid else parent_id end,
           updated_at = now() where id = $1 returning *`,
        [id, name, parentId !== undefined, parentId || null])
      row = r.rows[0]
    }
    if (!row) throw new HttpError(404, 'missing')
    row.role = await access.effectiveRole(pool, 'folder', id, user)
    send(res, 200, folderView(row))
  }

  async function freshName(db, candidates, takenSql, params) {
    const taken = new Set((await db.query(takenSql, params.concat([candidates]))).rows.map(row => row.name))
    const name = candidates.find(item => !taken.has(item))
    if (!name) throw new HttpError(409, 'file_exists', '目标位置已有相同内容的同名文件')
    return name
  }

  async function insertFileCopy(db, user, file, folderId, name) {
    const processable = ['document', 'text'].includes(file.processing_kind) && Number(file.size) > 0
    let created
    try {
      created = (await db.query(
        `insert into kb.files (folder_id, owner_id, name, ext, mime, size, sha256, storage_key, status, created_by, processing_kind, status_detail)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,$10,$11) returning *`,
        [folderId, user.id, name, extOf(name), file.mime, file.size, file.sha256, file.storage_key, processable ? 'pending' : 'stored', file.processing_kind || 'document', processable ? '已保存，等待建立索引' : '仅存储，可下载原文件'])).rows[0]
    } catch (err) {
      if (err && err.code === '23505') throw new HttpError(409, 'file_exists', '目标位置已有相同内容的同名文件')
      throw err
    }
    if (processable) await db.query('insert into kb.parse_runs (file_id, options) values ($1,$2)', [created.id, { source: 'copy', from: file.id }])
    await db.query(`insert into kb.audit (actor, action, target, meta) values ($1,'file.copy',$2,$3)`, [user.id, created.id, { from: file.id, folderId, name }])
    return { file: created, processable }
  }

  async function copyFile(req, res, user, id) {
    const body = await readJson(req)
    const source = await getFile(pool, user, id, 'viewer')
    const hasFolder = Object.prototype.hasOwnProperty.call(body, 'folderId') || Object.prototype.hasOwnProperty.call(body, 'folder_id')
    const folderId = hasFolder ? (body.folderId || body.folder_id || null) : source.folder_id
    if (folderId && !UUID.test(String(folderId))) throw new HttpError(400, 'bad_folder_id')
    if (Array.isArray(user.scopeFolderIds) && !folderId) throw new HttpError(403, 'folder_required')
    if (folderId) await getFolder(pool, user, folderId, 'editor')
    const out = await withTx(pool, async c => {
      const name = await freshName(c, duplicateCandidates(source.name, true),
        `select name from kb.files
          where deleted_at is null and owner_id = $1 and coalesce(team_id, '') = ''
            and folder_id is not distinct from $2::uuid and sha256 = $3 and name = any($4::text[])`,
        [user.id, folderId, source.sha256])
      return insertFileCopy(c, user, source, folderId, name)
    })
    if (out.processable) await require('./admission').admitUploads(pool, queue, config).catch(() => {})
    send(res, 201, fileView(out.file))
  }

  async function copyFolder(req, res, user, id) {
    const body = await readJson(req)
    const source = await getFolder(pool, user, id, 'viewer')
    const hasParent = Object.prototype.hasOwnProperty.call(body, 'parentId') || Object.prototype.hasOwnProperty.call(body, 'parent_id')
    const parentId = hasParent ? (body.parentId || body.parent_id || null) : source.parent_id
    if (parentId && !UUID.test(String(parentId))) throw new HttpError(400, 'bad_parent_id')
    if (Array.isArray(user.scopeFolderIds) && !parentId) throw new HttpError(403, 'folder_required')
    let parentPath = '/'
    if (parentId) {
      const parent = await getFolder(pool, user, parentId, 'editor')
      await access.assertNoCycle(pool, id, parentId)
      parentPath = parent.path || '/'
    }
    const dirs = (await pool.query(
      `with recursive walk as (
         select id, parent_id, name, 0 as n from kb.folders where id = $1 and deleted_at is null
         union all
         select c.id, c.parent_id, c.name, w.n + 1
           from kb.folders c join walk w on c.parent_id = w.id
          where c.deleted_at is null and w.n < 64
       ) select * from walk order by n, name, id`, [id])).rows
    const visible = []
    const skipped = new Set()
    for (const dir of dirs) {
      if (skipped.has(dir.parent_id)) { skipped.add(dir.id); continue }
      if (dir.id !== id && !(await access.effectiveRole(pool, 'folder', dir.id, user))) { skipped.add(dir.id); continue }
      visible.push(dir)
    }
    if (dirs.some(dir => dir.n >= 63) || visible.length > 200) throw new HttpError(413, 'folder_too_large', '一次最多复制 200 个文件夹、1000 个文件')
    const files = visible.length ? (await pool.query(
      'select * from kb.files where deleted_at is null and folder_id = any($1::uuid[])',
      [visible.map(dir => dir.id)])).rows : []
    if (files.length > 1000) throw new HttpError(413, 'folder_too_large', '一次最多复制 200 个文件夹、1000 个文件')
    const readable = []
    for (const file of files) {
      if (await access.effectiveRole(pool, 'file', file.id, user)) readable.push(file)
    }
    const out = await withTx(pool, async c => {
      const rootName = await freshName(c, duplicateCandidates(source.name, false),
        `select name from kb.folders where deleted_at is null and parent_id is not distinct from $1::uuid and name = any($2::text[])`,
        [parentId])
      const idMap = new Map()
      const pathMap = new Map()
      let copiedFiles = 0
      let processable = false
      for (const dir of visible) {
        const destParent = dir.id === id ? parentId : idMap.get(dir.parent_id)
        if (dir.id !== id && !destParent) continue
        const name = dir.id === id ? rootName : dir.name
        const base = dir.id === id ? String(parentPath || '').replace(/\/$/, '') : pathMap.get(dir.parent_id)
        const path = `${base}/${name}`
        const created = (await c.query(
          'insert into kb.folders (owner_id, parent_id, name, path) values ($1,$2,$3,$4) returning id',
          [user.id, destParent, name, path])).rows[0]
        idMap.set(dir.id, created.id)
        pathMap.set(dir.id, path)
      }
      for (const file of readable) {
        const dest = idMap.get(file.folder_id)
        if (!dest) continue
        const copied = await insertFileCopy(c, user, file, dest, file.name)
        copiedFiles += 1
        processable = processable || copied.processable
      }
      await c.query(`insert into kb.audit (actor, action, target, meta) values ($1,'folder.copy',$2,$3)`, [user.id, idMap.get(id), { from: id, parentId, folders: idMap.size, files: copiedFiles }])
      return { id: idMap.get(id), folders: idMap.size, files: copiedFiles, processable }
    })
    if (out.processable) await require('./admission').admitUploads(pool, queue, config).catch(() => {})
    send(res, 201, out)
  }

  async function deleteFolder(res, user, id) {
    const out = await withTx(pool, async c => {
      await getFolder(c, user, id, 'manager')
      return deleteFolderTree(c, user, id)
    })
    send(res, 200, out)
  }

  function route(req, res, user, pathname, method, url) {
    let m
    if (method === 'POST' && (m = /^\/api\/kb\/cli-setup\/(session|redeem|cancel)$/.exec(pathname))) {
      return cliSetup(req, user, m[1]).then(body => send(res, 200, body))
    }
    if ((m = /^\/api\/kb\/folders\/([^/]+)\/download$/.exec(pathname)) && method === 'GET') {
      return packages.download(user, m[1]).then(out => {
        res.writeHead(200, { ...readApi.rawHeaders({ name: out.name, mime: 'application/zip' }), 'Content-Length': out.buffer.length })
        res.end(out.buffer)
      })
    }
    if ((m = /^\/api\/kb\/(files|folders)\/([^/]+)\/package(?:\/(zip|expand))?$/.exec(pathname))) {
      const kind=m[1]==='files'?'file':'folder', id=m[2], action=m[3]
      if(method==='GET'&&!action)return packages.inspect(user,kind,id).then(body=>send(res,200,body))
      if(method==='GET'&&action==='zip')return packages.zip(user,kind,id).then(out=>{
        res.writeHead(200,{...readApi.rawHeaders({name:out.name,mime:'application/zip'}),'Content-Length':out.buffer.length});res.end(out.buffer)
      })
      if(method==='POST'&&action==='expand'&&kind==='file')return packages.expand(user,id).then(body=>send(res,201,body))
    }
    if ((m = PUBLIC_FILE.exec(pathname)) && (method === 'GET' || method === 'HEAD')) {
      return directLinks.resolve(m[1]).then(link => fileRaw(req, res, link.user, link.fileId))
    }
    if ((m = PUBLIC_SHARE.exec(pathname)) && (method === 'GET' || method === 'HEAD')) {
      const code = m[1]
      const rest = m[2] || ''
      if (!rest) return shareLinks.open(code).then(body => send(res, 200, body))
      if (rest === 'entries') return shareLinks.entries(code, url).then(body => send(res, 200, body))
      const filePart = /^files\/([0-9a-f-]{36})\/(raw|text)$/i.exec(rest)
      if (filePart && filePart[2].toLowerCase() === 'raw') {
        return shareLinks.authorizeFile(code, filePart[1]).then(link => fileRaw(req, res, link.user, link.fileId))
      }
      if (filePart && method === 'GET') return shareText(res, code, filePart[1])
    }
    if ((m = /^\/api\/kb\/(files|folders)\/([^/]+)\/shares(?:\/([^/]+))?$/.exec(pathname))) {
      const kind = m[1] === 'files' ? 'file' : 'folder'
      const targetId = decodeURIComponent(m[2])
      const linkId = m[3] ? decodeURIComponent(m[3]) : ''
      const visible = () => (kind === 'file' ? getFile(pool, user, targetId, 'viewer') : getFolder(pool, user, targetId, 'viewer'))
      if (method === 'GET' && !linkId) return visible().then(() => shareLinks.list(user, kind, targetId)).then(body => send(res, 200, body))
      if (method === 'POST' && !linkId) return readJson(req).then(body => shareLinks.create(user, kind, targetId, body || {})).then(body => send(res, 201, body))
      if (method === 'DELETE' && linkId) return shareLinks.revoke(user, kind, targetId, linkId).then(body => send(res, 200, body))
    }
    if ((m = /^\/api\/kb\/files\/([^/]+)\/direct-links(?:\/([^/]+))?$/.exec(pathname))) {
      const fileId = m[1], linkId = m[2]
      if (method === 'GET' && !linkId) return getFile(pool, user, fileId, 'viewer').then(() => directLinks.list(user, fileId)).then(body => send(res, 200, body))
      if (method === 'POST' && !linkId) return getFile(pool, user, fileId, 'viewer').then(file => readJson(req).then(body => directLinks.create(user, file, body || {}))).then(body => send(res, 201, body))
      if (method === 'DELETE' && linkId) return directLinks.revoke(user, fileId, linkId).then(body => send(res, 200, body))
    }
    if(pathname==='/api/kb/batches' && method==='POST') return readJson(req).then(b=>batches.create(user,b)).then(b=>send(res,201,b))
    if(pathname==='/api/kb/batches' && method==='GET') return batches.list(user,{cursor:url.searchParams.get('cursor'),limit:url.searchParams.get('limit')}).then(b=>send(res,200,b))
    if((m=/^\/api\/kb\/batches\/([^/]+)(?:\/(items|metrics|seal|pause|resume|cancel|retry))?$/.exec(pathname))){
      const id=m[1],action=m[2]
      if(method==='GET' && !action)return batches.status(user,id).then(b=>send(res,200,b))
      if(method==='GET' && action==='items')return batches.items(user,id,{after:url.searchParams.get('cursor'),limit:url.searchParams.get('limit')}).then(b=>send(res,200,b))
      if(method==='GET' && action==='metrics')return batches.metrics(user,id).then(b=>send(res,200,b))
      if(method==='POST' && ['seal','pause','resume','cancel','retry'].includes(action))return batches.control(user,id,action).then(b=>send(res,200,b))
    }
    if (pathname === '/api/kb/skills' && method === 'GET') {
      return readApi.listKnowledgeSkills(pool, user, {
        folderId: url.searchParams.get('folderId') || url.searchParams.get('folder_id') || undefined,
        q: url.searchParams.get('q') || '',
        cursor: url.searchParams.get('cursor') || undefined,
        limit: url.searchParams.get('limit')
      }).then(body => send(res, 200, body))
    }
    if (pathname === '/api/kb/files' && method === 'POST') return measureUpload(()=>upload(req, res, user, url))
    if (pathname === '/api/kb/files' && method === 'GET') return listFiles(res, user, url)
    if (pathname === '/api/kb/browser' && method === 'GET') {
      return require('./browser').listBrowser(pool, user, {
        folderId: url.searchParams.get('folder_id') || '', q: url.searchParams.get('q') || '',
        status: url.searchParams.get('status') || '', cursor: url.searchParams.get('cursor') || '',
        limit: url.searchParams.get('limit'), global: url.searchParams.get('global') === '1'
      }).then(result => send(res, 200, { items: result.rows.map(row => ({ kind: row.kind === 0 ? 'folder' : 'file', resource: row.kind === 0
        ? { id: row.resource.id, name: row.resource.name, parentId: row.resource.parent_id, createdAt: row.resource.created_at, updatedAt: row.resource.updated_at }
        : fileView(row.resource) })), nextCursor: result.nextCursor }))
    }
    if ((m = /^\/api\/kb\/files\/([^/]+)$/.exec(pathname))) {
      if (method === 'GET') return fileDetail(res, user, m[1])
      if (method === 'PATCH') return updateFile(req, res, user, m[1])
      if (method === 'DELETE') return deleteFile(res, user, m[1])
    }
    if ((m = /^\/api\/kb\/files\/([^/]+)\/blocks$/.exec(pathname)) && method === 'GET') return fileBlocks(res, user, m[1], url)
    if ((m = /^\/api\/kb\/files\/([^/]+)\/raw$/.exec(pathname)) && (method === 'GET' || method === 'HEAD')) return fileRaw(req, res, user, m[1])
    if (pathname === '/api/kb/fields' && method === 'GET') return listFields(res, user, url)
    if (pathname === '/api/kb/records' && method === 'GET') return listRecords(res, user, url)
    if ((m = /^\/api\/kb\/files\/([^/]+)\/copy$/.exec(pathname)) && method === 'POST') return copyFile(req, res, user, m[1])
    if ((m = /^\/api\/kb\/files\/([^/]+)\/reparse$/.exec(pathname)) && method === 'POST') return reparse(res, user, m[1])
    if (pathname === '/api/kb/jobs/failed' && method === 'GET') return listFailedJobs(res, user, url)
    if ((m = /^\/api\/kb\/jobs\/([^/]+)\/dismiss$/.exec(pathname)) && method === 'POST') return dismissJob(res, user, m[1])
    if ((m = /^\/api\/kb\/files\/([^/]+)\/layout$/.exec(pathname)) && method === 'GET') return fileLayout(res, user, m[1], url)
    if ((m = /^\/api\/kb\/files\/([^/]+)\/structure$/.exec(pathname)) && method === 'POST') return restructure(req, res, user, m[1])
    if ((m = /^\/api\/kb\/folders\/([^/]+)\/copy$/.exec(pathname)) && method === 'POST') return copyFolder(req, res, user, m[1])
    if (pathname === '/api/kb/folders' && method === 'POST') return createFolder(req, res, user)
    if (pathname === '/api/kb/folders' && method === 'GET') return listFolders(res, user, url)
    if ((m = /^\/api\/kb\/folders\/([^/]+)\/files$/.exec(pathname)) && method === 'GET') {
      return readApi.listFolderFiles(pool, user, {folderId: m[1], cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit')}).then(body => send(res, 200, body))
    }
    if ((m = /^\/api\/kb\/folders\/([^/]+)$/.exec(pathname))) {
      if (method === 'GET') return getFolder(pool, user, m[1], 'viewer').then(folder => send(res, 200, folderView(folder)))
      if (method === 'PATCH') return renameFolder(req, res, user, m[1])
      if (method === 'DELETE') return deleteFolder(res, user, m[1])
    }
    if (pathname === '/api/kb/search' && method === 'GET') {
      return readApi.search(pool, user, {
        q: url.searchParams.get('q') || '',
        mode: url.searchParams.get('mode') || 'hybrid',
        limit: url.searchParams.get('limit') || 20,
        folderId: url.searchParams.get('folder_id') || url.searchParams.get('folderId') || undefined,
        cursor: url.searchParams.get('cursor') || undefined
      }).then(body => send(res, 200, body))
    }
    if ((m = /^\/api\/kb\/acl\/(file|folder)\/([^/]+)\/visibility$/.exec(pathname)) && method === 'PUT') {
      const type = m[1]
      const id = decodeURIComponent(m[2])
      return readJson(req).then(body => access.setCompanyEdit(pool, user, type, id, body)).then(body => send(res, 200, body))
    }
    if ((m = /^\/api\/kb\/acl\/(file|folder)\/([^/]+)\/transfer$/.exec(pathname)) && method === 'POST') {
      const type = m[1]
      const id = decodeURIComponent(m[2])
      return readJson(req).then(body => access.transferOwner(pool, user, type, id, body)).then(body => send(res, 200, body))
    }
    if ((m = /^\/api\/kb\/acl\/(file|folder)\/([^/]+)$/.exec(pathname)) && ['GET', 'PUT', 'DELETE'].includes(method)) {
      const type = m[1]
      const id = decodeURIComponent(m[2])
      const named = body => require('./aclNames').withAclNames(pool, body)
      if (method === 'GET') return access.describeAcl(pool, user, type, id).then(named).then(body => send(res, 200, body))
      return readJson(req).then(body => (method === 'PUT' ? access.putGrant(pool, user, type, id, body) : access.deleteGrant(pool, user, type, id, body))).then(named).then(body => send(res, 200, body))
    }
    if (pathname === '/api/kb/mcp/status' && method === 'GET') {
      return pool.query(`select token_prefix from kb.mcp_tokens where user_id = $1 and revoked_at is null order by created_at desc limit 1`, [user.id]).then(row => send(res, 200, {
        ok: true, url: '/file-kb-mcp/mcp', transport: 'streamable-http', version: '2025-06-18', tokenPrefix: row.rows[0] ? row.rows[0].token_prefix : null
      }))
    }
    if (pathname === '/api/kb/mcp/tools' && method === 'GET') return send(res, 200, { tools: readApi.TOOLS })
    if (pathname === '/api/kb/mcp/call' && method === 'POST') {
      return readJson(req).then(body => {
        if (body.userId && body.userId !== user.id) throw new HttpError(403, 'forbidden')
        return readApi.callTool(pool, user, body.tool, body.arguments || {})
      }).then(body => send(res, 200, body))
    }
    if (pathname === '/api/kb/smart-query' && method === 'POST') {
      return readJson(req).then(body => smartQuery({ db: pool, geekcloud, via: 'api' }, user, body || {})).then(body => send(res, 200, body))
    }
    if (pathname === '/api/kb/geekcloud/status' && method === 'GET') {
      return Promise.resolve(send(res, 200, geekcloud ? geekcloud.status(user) : { enabled: false, configured: false, connection: { state: 'disabled' } }))
    }
    if (pathname === '/api/kb/geekcloud/check' && method === 'POST') {
      if (!geekcloud) return Promise.resolve(send(res, 200, { ok: false, state: 'disabled', reason: 'geekcloud_disabled' }))
      return geekcloud.check(user).then(body => {
        if (FORBIDDEN_REASONS.includes(body.reason)) throw new HttpError(403, body.reason)
        send(res, 200, body)
      })
    }
    if (pathname === '/api/kb/geekcloud/calls' && method === 'GET') return geekcloudCalls(res, user)
    if (pathname === '/api/kb/mcp/tokens' && method === 'GET') return listTokens(res, user)
    if (pathname === '/api/kb/mcp/tokens' && method === 'POST') return createToken(req, res, user)
    if ((m = /^\/api\/kb\/mcp\/tokens\/([^/]+)$/.exec(pathname)) && method === 'DELETE') return revokeToken(res, user, decodeURIComponent(m[1]))
    return null
  }

  function tokenView(row) {
    return {
      id: row.id,
      name: row.name,
      tokenPrefix: row.token_prefix,
      scopes: row.scopes || [],
      scopeFolderIds: row.scope_folder_ids || [],
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      lastUsedAt: row.last_used_at
    }
  }

  // Own calls only: other users' SKUs and errors are not visible here.
  async function geekcloudCalls(res, user) {
    const rows = await pool.query(
      `select at, action, target, meta from kb.audit
        where actor = $1 and action in ('geekcloud.call', 'geekcloud.check')
        order by at desc limit 20`, [user.id])
    const items = rows.rows.map(r => ({
      at: r.at, action: r.action, tool: r.target, status: r.meta && r.meta.status, code: (r.meta && r.meta.code) || null,
      durationMs: r.meta && r.meta.durationMs, via: (r.meta && r.meta.via) || null, sku: (r.meta && r.meta.sku) || null
    }))
    send(res, 200, { items })
  }

  async function listTokens(res, user) {
    const rows = await pool.query(
      `select id, name, token_prefix, scopes, scope_folder_ids, created_at, expires_at, revoked_at, last_used_at
         from kb.mcp_tokens where user_id = $1 order by created_at desc limit 50`, [user.id])
    const items = rows.rows.map(tokenView)
    send(res, 200, { items, tokens: items })
  }

  async function createToken(req, res, user) {
    const crypto = require('crypto')
    const body = await readJson(req)
    if (body.userId && body.userId !== user.id) throw new HttpError(403, 'forbidden')
    const allowed = ['kb:read', 'kb:write', 'kb:admin', 'geekcloud:read']
    const asked = Array.isArray(body.scopes) && body.scopes.length ? [...new Set(body.scopes.map(String))] : ['kb:read', 'kb:write']
    if (asked.some(s => !allowed.includes(s))) throw new HttpError(400, 'bad_scope')
    const callerScopes = user.via === 'token' ? (user.scopes || []) : allowed
    if (asked.some(s => !callerScopes.includes(s))) throw new HttpError(403, 'forbidden')
    // Default tokens can read and write. Admin tokens remain unavailable. Folder ACL still applies.
    if (!asked.includes('kb:read') || asked.some(s => s !== 'kb:read' && s !== 'kb:write' && s !== 'geekcloud:read')) throw new HttpError(400, 'bad_scope')
    const scope = Array.isArray(body.scopeFolderIds) && body.scopeFolderIds.length ? body.scopeFolderIds : null
    if (scope && scope.some(id => !UUID.test(id))) throw new HttpError(400, 'bad_folder_id')
    if (scope && asked.includes('geekcloud:read')) throw new HttpError(400, 'geekcloud_scope_folder_conflict')
    if (user.via === 'token' && Array.isArray(user.scopeFolderIds)) {
      if (!scope || !scope.length) throw new HttpError(403, 'forbidden')
      for (const folderId of scope) {
        const ok = await pool.query('select kb.folder_in_scope($1, $2::uuid[]) as ok', [folderId, user.scopeFolderIds])
        if (!ok.rows[0] || ok.rows[0].ok !== true) throw new HttpError(403, 'forbidden')
      }
    } else if (scope) {
      for (const folderId of scope) await getFolder(pool, user, folderId, 'viewer')
    }
    // No ttl -> server default; default unset -> permanent (null), revocable any time.
    // An optional max (FILE_KB_MCP_TOKEN_MAX_TTL_DAYS) forbids permanent tokens and longer ttls.
    const maxDays = (config && config.mcpTokenMaxTtlDays) || null
    let defaultDays = (config && config.mcpTokenDefaultTtlDays) || null
    if (maxDays) defaultDays = Math.min(defaultDays || maxDays, maxDays)
    const limitDays = maxDays || 36500
    let expiresAt = null
    if (body.permanent === true && maxDays) throw new HttpError(400, 'bad_ttl')
    if (body.ttlDays != null && body.ttlDays !== '') {
      const days = Number(body.ttlDays)
      if (!Number.isInteger(days) || days < 1 || days > limitDays) throw new HttpError(400, 'bad_ttl')
      expiresAt = new Date(Date.now() + days * 86400000)
    } else if (body.expiresAt) {
      const when = new Date(body.expiresAt)
      if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now() || when.getTime() > Date.now() + limitDays * 86400000) {
        throw new HttpError(400, 'bad_ttl')
      }
      expiresAt = when
    } else if (body.permanent !== true && defaultDays) {
      expiresAt = new Date(Date.now() + defaultDays * 86400000)
    }
    const raw = crypto.randomBytes(32).toString('hex')
    const hash = crypto.createHash('sha256').update(raw).digest('hex')
    const prefix = raw.slice(0, 8)
    const name = String(body.name || '外部客户端').trim().slice(0, 80) || '外部客户端'
    const inserted = await withTx(pool, async c => {
      const row = await c.query(
        `insert into kb.mcp_tokens (user_id, name, token_prefix, token_hash, scopes, scope_folder_ids, expires_at)
         values ($1,$2,$3,$4,$5,$6,$7) returning id, expires_at`,
        [user.id, name, prefix, hash, asked, scope, expiresAt])
      await c.query(`insert into kb.audit (actor, action, target, meta) values ($1,'mcp.token',$2,$3)`, [user.id, prefix, { folders: scope, scopes: asked }])
      return row.rows[0]
    })
    send(res, 201, {
      id: inserted.id, name, tokenPrefix: prefix, token: raw, scopes: asked,
      scopeFolderIds: scope || [], expiresAt: inserted.expires_at
    })
  }

  async function revokeToken(res, user, id) {
    if (!UUID.test(id)) throw new HttpError(400, 'bad_token_id')
    const out = await withTx(pool, async c => {
      const row = await c.query(
        `update kb.mcp_tokens set revoked_at = now()
          where id = $1 and user_id = $2 and revoked_at is null
          returning id, token_prefix`, [id, user.id])
      if (row.rows[0]) {
        await c.query(`insert into kb.audit (actor, action, target, meta) values ($1,'mcp.token.revoke',$2,$3)`, [user.id, row.rows[0].token_prefix, { id }])
        return { id, revoked: true }
      }
      const existing = await c.query('select id from kb.mcp_tokens where id = $1 and user_id = $2', [id, user.id])
      if (!existing.rows[0]) throw new HttpError(404, 'missing')
      return { id, revoked: true }
    })
    send(res, 200, out)
  }

  // Returns true when the request was handled (response sent), false when no route matched.
  return async function handle(req, res, user, pathname, method, url) {
    const p = route(req, res, user, pathname, method, url)
    if (!p) return false
    try {
      await p
    } catch (err) {
      if (err instanceof HttpError || err.status) {
        if (err.status===429 && res.setHeader) {
          const retryAfterMs = retryAfterMsFor(err.code, err.retryAfterMs)
          res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))))
          if (!res.headersSent) send(res, err.status, { error: err.message, code: err.code, retryAfterMs })
        } else if (!res.headersSent) send(res, err.status, { error: err.message, code: err.code })
      } else throw err
    }
    return true
  }
}

module.exports = { createApi, HttpError }
