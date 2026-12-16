'use strict'
const fs = require('fs/promises')
const crypto = require('crypto')
const JSZip = require('jszip')
const tar = require('tar-stream')
const zlib = require('zlib')
const { Readable } = require('stream')
const { pipeline } = require('stream/promises')
const YAML = require('yaml')
const access = require('./access')
const { withTx } = require('./tx')
const { classify } = require('./fileTypes')
const { extOf } = require('./limits')
const { decodeText } = require('./text')
const { httpError } = require('./errors')
const LIMIT = 50 * 1024 * 1024, MAX_FILES = 1000

function safePath(value) {
  const s = String(value).replace(/\\/g,'/')
  if (!s || s.startsWith('/') || s.includes('//') || /^[a-z]:/i.test(s) || /[\u0000-\u001f\u007f]/.test(s) || s.split('/').some(p => p==='..' || p==='.' || p.length>255) || s.split('/').filter(Boolean).length>32) throw httpError(400,'unsafe_archive_path','压缩包包含不安全路径')
  return s.replace(/\/$/,'')
}
async function archiveEntries(buffer, name) {
  if (buffer.length>LIMIT) throw httpError(413,'package_too_large','技能包最大 50 MB')
  const entries=[], seen=new Set(); let total=0, count=0
  function addDirectory(name) {
    const path=safePath(name)
    if (++count>MAX_FILES || seen.has(path)) throw httpError(400,'invalid_archive','压缩包项目过多或存在重复路径')
    seen.add(path); entries.push({path,data:Buffer.alloc(0),directory:true})
  }
  async function add(name, stream, size) {
    const path=safePath(name)
    if (++count>MAX_FILES || seen.has(path)) throw httpError(400,'invalid_archive','压缩包文件过多或存在重复路径')
    seen.add(path)
    if (size>LIMIT-total) throw httpError(413,'package_too_large','解压后总大小不能超过 50 MB')
    const chunks=[]
    for await (const chunk of stream) {
      total+=chunk.length
      if(total>LIMIT)throw httpError(413,'package_too_large','解压后总大小不能超过 50 MB')
      chunks.push(chunk)
    }
    entries.push({path,data:Buffer.concat(chunks)})
  }
  if (/\.(zip|skill)$/i.test(name)) {
    let zip
    try { zip=await JSZip.loadAsync(buffer,{createFolders:false}) } catch (_) { throw httpError(400,'invalid_archive','无法读取 ZIP / skill 压缩包') }
    for(const e of Object.values(zip.files)) {
      safePath(e.unsafeOriginalName || e.name)
      if(e.dir) {addDirectory(e.name);continue}
      if(((Number(e.unixPermissions)||0)&0xf000)===0xa000)throw httpError(400,'archive_link','不支持压缩包中的符号链接')
      await add(e.name,new Readable().wrap(e.nodeStream('nodebuffer')),e._data?.uncompressedSize||0)
    }
  } else {
    const extract=tar.extract()
    extract.on('entry',(header,stream,next)=>{
      try {
        safePath(header.name)
        if(header.type==='directory') {addDirectory(header.name);stream.resume();stream.on('end',next);return}
        if(header.type!=='file')throw httpError(400,'archive_link','仅支持普通文件和目录，不支持链接或设备')
        add(header.name,stream,header.size).then(()=>next(),err=>extract.destroy(err))
      } catch(err) { extract.destroy(err) }
    })
    try { await pipeline(Readable.from([buffer]), ...(/\.(gz|tgz)$/i.test(name)?[zlib.createGunzip()]:[]),extract) }
    catch(err) {throw err.status?err:httpError(400,'invalid_archive','无法读取 tar 压缩包')}
  }
  // A file cannot also be an ancestor directory.
  const filePaths=new Set(entries.filter(e=>!e.directory).map(e=>e.path))
  for(const e of entries) {const parts=e.path.split('/');parts.pop();while(parts.length){if(filePaths.has(parts.join('/')))throw httpError(400,'invalid_archive','文件与目录路径冲突');parts.pop()}}
  return entries
}
function manifest(entries) {
  entries=entries.filter(e=>!e.directory)
  const skills=entries.filter(e=>e.path.split('/').pop()==='SKILL.md')
  let skill=null, skillError=null
  if(skills.length===1) {
    const entry=skills[0], body=decodeText(entry.data)
    try {
      const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body)
      if(!match)throw new Error('SKILL.md 缺少 YAML 元数据')
      if(match[1].length>65536)throw new Error('SKILL.md 元数据过大')
      const meta=YAML.parse(match[1],{maxAliasCount:20})
      if(typeof meta?.name!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(meta.name)||meta.name.length>64||typeof meta.description!=='string'||!meta.description.trim()||meta.description.length>1024)throw new Error('SKILL.md 需要有效的 name 和 description')
      skill={name:meta.name,description:meta.description,root:entry.path.slice(0,-'SKILL.md'.length)}
    } catch(err) {skillError=err.message}
  } else skillError=skills.length?'包含多个 SKILL.md，请分别导入技能目录':'未找到 SKILL.md；仍可展开为普通文件'
  return {skill,skillError,totalBytes:entries.reduce((n,e)=>n+e.data.length,0),files:entries.map(e=>({path:e.path,size:e.data.length,processingKind:classify(e.path.split('/').pop(),e.data.subarray(0,8192)).kind}))}
}
function createPackages(pool,storage,queue,config) {
  async function load(user,kind,id) {
    await access.requireRole(pool,user,kind,id,'viewer')
    if(kind==='file') {
      const f=(await pool.query('select * from kb.files where id=$1 and deleted_at is null',[id])).rows[0]
      if(!f || f.processing_kind!=='archive')throw httpError(400,'not_archive')
      if(Number(f.size)>LIMIT)throw httpError(413,'package_too_large','技能包最大 50 MB')
      return archiveEntries(await fs.readFile(storage.resolveKey(f.storage_key)),f.name)
    }
    // Check each descendant, rather than exporting a partial tree that silently loses files.
    const rows=(await pool.query(`with recursive dirs as (
      select id,name,''::text path from kb.folders where id=$1 and deleted_at is null
      union all select c.id,c.name,d.path||c.name||'/' from kb.folders c join dirs d on c.parent_id=d.id where c.deleted_at is null
    ) select f.*,d.path,d.id dir_id from dirs d left join kb.files f on f.folder_id=d.id and f.deleted_at is null limit 1002`,[id])).rows
    if(rows.length>MAX_FILES)throw httpError(413,'package_too_large','最多支持 1000 个文件')
    let total=0;const entries=[]
    for(const f of rows) {
      await access.requireRole(pool,user,'folder',f.dir_id,'viewer')
      if(!f.id)continue
      await access.requireRole(pool,user,'file',f.id,'viewer')
      total+=Number(f.size);if(total>LIMIT)throw httpError(413,'package_too_large','目录总大小不能超过 50 MB')
      entries.push({path:safePath(f.path+f.name),data:await fs.readFile(storage.resolveKey(f.storage_key))})
    }
    return entries
  }
  async function inspect(user,kind,id) { return manifest(await load(user,kind,id)) }
  async function zip(user,kind,id) {
    const entries=await load(user,kind,id), info=manifest(entries)
    if(!info.skill)throw httpError(400,'invalid_skill',info.skillError)
    const zip=new JSZip()
    for(const e of entries.filter(e=>e.path.startsWith(info.skill.root))) { const path=e.path.slice(info.skill.root.length);if(e.directory)zip.folder(path);else zip.file(path,e.data) }
    return {name:info.skill.name+'.zip',buffer:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})}
  }
  async function download(user,id) {
    const entries=await load(user,'folder',id)
    const folder=(await pool.query('select name from kb.folders where id=$1 and deleted_at is null',[id])).rows[0]
    if(!folder)throw httpError(404,'missing')
    const dirs=(await pool.query(`with recursive dirs as (
      select id,''::text path from kb.folders where id=$1 and deleted_at is null
      union all select c.id,d.path||c.name||'/' from kb.folders c join dirs d on c.parent_id=d.id where c.deleted_at is null
    ) select id,path from dirs where path<>''`,[id])).rows
    if(dirs.length>MAX_FILES)throw httpError(413,'package_too_large','最多支持 1000 个文件')
    for(const dir of dirs) await access.requireRole(pool,user,'folder',dir.id,'viewer')
    return folderArchive(folder.name, entries, dirs.map(dir=>safePath(dir.path.replace(/\/$/,''))))
  }
  async function expand(user,id) {
    await access.requireRole(pool,user,'file',id,'editor')
    const archive=(await pool.query('select * from kb.files where id=$1 and deleted_at is null',[id])).rows[0]
    if(archive.folder_id)await access.requireRole(pool,user,'folder',archive.folder_id,'editor')
    const entries=await load(user,'file',id)
    const result=await withTx(pool,async c=>{
      await c.query("select pg_advisory_xact_lock(hashtext('kb.upload.admission'))")
      const root=(await c.query("insert into kb.folders(owner_id,parent_id,name,path) values($1,$2,$3,rtrim(coalesce((select path from kb.folders where id=$2),''),'/')||'/'||$3) returning id",[user.id,archive.folder_id,archive.name.replace(/\.(zip|skill|tar\.gz|tgz|tar)$/i,'').slice(0,245)+'-展开'])).rows[0].id
      const dirs=new Map([['',root]])
      for(const entry of entries) {
        const parts=entry.path.split('/'), name=entry.directory?null:parts.pop();let parent=root,path=''
        for(const part of parts) {
          path=path?path+'/'+part:part
          if(!dirs.has(path)){dirs.set(path,(await c.query("insert into kb.folders(owner_id,parent_id,name,path) values($1,$2,$3,rtrim((select path from kb.folders where id=$2),'/')||'/'||$3) returning id",[user.id,parent,part])).rows[0].id)}
          parent=dirs.get(path)
        }
        if(entry.directory)continue
        const sha=crypto.createHash('sha256').update(entry.data).digest('hex'),temp=storage.tmpPath()
        await fs.writeFile(temp,entry.data)
        const key=await storage.commitTemp(temp,sha),type=classify(name,entry.data.subarray(0,8192)), processable=['text','document'].includes(type.kind)&&entry.data.length>0
        const file=(await c.query(`insert into kb.files(owner_id,created_by,folder_id,name,ext,mime,size,sha256,storage_key,status,processing_kind,status_detail)
          values($1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,[user.id,parent,name,extOf(name),type.mime,entry.data.length,sha,key,processable?'pending':'stored',type.kind,processable?'已保存，等待建立索引':'仅存储，可下载原文件'])).rows[0]
        if(processable)await c.query('insert into kb.parse_runs(file_id,options) values($1,$2)',[file.id,{source:'upload'}])
      }
      await c.query("insert into kb.audit(actor,action,target,meta) values($1,'archive.expand',$2,$3)",[user.id,id,{folderId:root,files:entries.length}])
      return {folderId:root,count:entries.filter(e=>!e.directory).length}
    })
    await require('./admission').admitUploads(pool,queue,config).catch(()=>{})
    return result
  }
  return {inspect,zip,expand,download}
}
async function folderArchive(name, entries, directories=[]) {
  const base=String(name||'文件夹').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').trim().slice(0,180)||'文件夹'
  const zip=new JSZip()
  zip.folder(base)
  for(const dir of directories) zip.folder(base+'/'+dir)
  for(const entry of entries) zip.file(base+'/'+entry.path, entry.data)
  return {name:base+'.zip', buffer:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})}
}
module.exports={safePath,archiveEntries,manifest,createPackages,folderArchive}
