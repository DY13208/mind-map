// Run only against an explicit disposable PostgreSQL database. All fixtures and
// schema migration checks are enclosed in a transaction that is rolled back.
const assert = require('assert/strict')
const { Client } = require('../simple-mind-map/node_modules/pg')
const acl = require('../simple-mind-map/bin/roomAcl')
const { handleFileSystemApi } = require('../simple-mind-map/bin/fileSystem/http')
async function main() {
  assert.equal(process.env.PERMISSION_TEST_DISPOSABLE, '1', 'Set PERMISSION_TEST_DISPOSABLE=1 for a disposable DB')
  assert.ok(process.env.PGDATABASE && process.env.PGPORT, 'Explicit PGDATABASE and PGPORT required')
  const db = new Client(); await db.connect()
  try {
    await db.query('begin')
    const schema = 'permission_check_' + process.pid
    await db.query(`create schema ${schema}`)
    await db.query(`set local search_path to ${schema}`)
    await db.query(`create table rooms(room_key text primary key, owner_id text, team_id uuid, folder_id uuid, deleted_at timestamptz, updated_at timestamptz default now());
      create table room_tombstones(room_key text primary key);
      create table folder_members(folder_id uuid, user_id text, role text, created_at timestamptz default now(), updated_at timestamptz default now(), primary key(folder_id,user_id));
      create table wecom_users(user_id text, wecom_userid text, corp_id text, name text, avatar text, departments jsonb default '[]');
      create table room_members(room_key text references rooms(room_key), user_id text, role text not null,
        created_at timestamptz default now(), updated_at timestamptz default now(), primary key(room_key,user_id),
        constraint room_members_role_chk check(role in ('owner','editor','viewer')));
      insert into rooms(room_key,owner_id,folder_id) values('test-room','owner','3bc65a38-f88b-4119-b64b-64d6c4692987');
      insert into room_members(room_key,user_id,role) values('test-room','owner','owner');`)
    await acl.initSchema(db)
    await acl.initSchema(db) // Existing deployments and repeated startup.
    await acl.setMember(db,'test-room','manager','manager','owner')
    await acl.setMember(db,'test-room','editor','editor','owner')
    await acl.setMember(db,'test-room','viewer','viewer','owner')
    await db.query("insert into folder_members(folder_id,user_id,role) values('3bc65a38-f88b-4119-b64b-64d6c4692987','manager','manager')")
    await acl.initSchema(db)
    assert.equal((await acl.getAccess(db,'test-room','manager')).role,'manager','Restart migration must preserve a direct manager grant')
    for (const id of ['manager','editor','viewer']) {
      for (const action of ['view','edit','manage']) {
        const allowed = id==='manager' || action==='view' || (id==='editor'&&action==='edit')
        const request = {forceAcl:true,authUser:{id}}
        if (allowed) await acl.assertRoomAccess(db,request,'test-room',action)
        else await assert.rejects(acl.assertRoomAccess(db,request,'test-room',action),e=>e.statusCode===403)
      }
    }
    await acl.setMember(db,'test-room','guest','viewer','manager')
    await acl.setMember(db,'test-room','guest','editor','manager')
    await assert.rejects(acl.setMember(db,'test-room','guest','owner','manager'),e=>e.code==='OWNER_REQUIRED')
    await assert.rejects(acl.setMember(db,'test-room','owner','editor','manager'),e=>e.code==='OWNER_REQUIRED')
    await assert.rejects(acl.removeMember(db,'test-room','owner','','manager'),e=>e.code==='OWNER_REQUIRED')
    await assert.rejects(acl.transferOwnership({query:db.query.bind(db)},'test-room','guest','manager'),e=>e.statusCode===403)
    await acl.removeMember(db,'test-room','guest','','manager')
    await acl.setFolderRole(db,'test-room','inherited','manager','3bc65a38-f88b-4119-b64b-64d6c4692987')
    assert.equal((await acl.getAccess(db,'test-room','inherited')).role,'editor','Folder manager must retain inherited editor semantics')
    await acl.setFolderRole(db,'test-room','manager','viewer','3bc65a38-f88b-4119-b64b-64d6c4692987')
    assert.equal((await acl.getAccess(db,'test-room','manager')).role,'manager','Inherited access cannot demote direct manager')
    await acl.removeMember(db,'test-room','manager','','owner')
    assert.equal((await acl.getAccess(db,'test-room','manager')).role,'viewer','Removing direct access preserves inherited viewer')
    // Per-file viewer/editor settings win in both directions and survive
    // folder permission changes until inheritance is restored.
    await acl.setFolderRole(db,'test-room','viewer','editor','3bc65a38-f88b-4119-b64b-64d6c4692987')
    assert.equal((await acl.getAccess(db,'test-room','viewer')).role,'viewer','Per-file viewer must cap a folder editor grant')
    await assert.rejects(acl.setMember(db,'test-room','viewer','inherit','owner'), e=>e.code==='BAD_REQUEST')
    await acl.removeMember(db,'test-room','viewer','','owner')
    assert.equal((await acl.getAccess(db,'test-room','viewer')).role,'editor','Restoring inherit adopts the current folder grant')
    await acl.setFolderRole(db,'test-room','viewer','viewer','3bc65a38-f88b-4119-b64b-64d6c4692987')
    assert.equal((await acl.getAccess(db,'test-room','viewer')).role,'viewer','Inherit follows later folder changes')
    await acl.setMember(db,'test-room','viewer','editor','owner')
    assert.equal((await acl.getAccess(db,'test-room','viewer')).role,'editor','Per-file editor must raise a folder viewer grant')
    await acl.setFolderRole(db,'test-room','viewer','editor','3bc65a38-f88b-4119-b64b-64d6c4692987')
    assert.equal((await acl.getAccess(db,'test-room','viewer')).role,'editor','Folder updates must not clear the per-file setting')
    // SQL/JS parity for the override-aware resolver.
    for(const override of [null,'viewer','editor','manager']) for(const team of [null,'viewer','editor']) for(const folder of [null,'viewer','editor','manager']) {
      const js=acl.resolveMemberRole({acl_v2:true,override_role:override,team_role:team,folder_role:folder})
      const sql=`select ${acl.sqlResolveMemberRole('null::text','$1::text','$2::text','null::text','$3::text','true')} as role`
      const row=(await db.query(sql,[team,folder,override])).rows[0]
      assert.equal(row.role,js||null,`override=${override} team=${team} folder=${folder}`)
    }
    // Check parity of SQL and JS role composition for all existing grant sources.
    for(const direct of [null,'viewer','editor','manager','owner']) for(const team of [null,'viewer','editor']) for(const folder of [null,'viewer','editor','manager']) {
      const sql=`select ${acl.sqlEffectiveRole('$1::text','$2::text','$3::text')} as role`
      assert.equal((await db.query(sql,[direct,team,folder])).rows[0].role,acl.effectiveRole(direct,team,folder)||null)
    }
    await db.query(`create table folders(id uuid primary key,parent_id uuid,team_id uuid,inherit_acl boolean,deleted_at timestamptz);
      insert into folders(id) values('62e90c76-0312-4c02-8804-f1cb105d4089');
      insert into rooms(room_key,owner_id,folder_id) values('bulk-room','owner','62e90c76-0312-4c02-8804-f1cb105d4089');
      insert into folder_members(folder_id,user_id,role,updated_at) values('62e90c76-0312-4c02-8804-f1cb105d4089','manager','manager','2020-01-01'),('62e90c76-0312-4c02-8804-f1cb105d4089','editor','viewer','2020-01-01');
      insert into wecom_users(user_id,wecom_userid,corp_id,name) values('owner','wx-owner','corp','Owner'),('manager','wx-manager','corp','Manager'),('editor','wx-editor','corp','Editor'),('new','wx-new','corp','New');`)
    await acl.ensureOwner(db,'bulk-room','owner')
    await db.query(`alter table rooms add title text, add cos_key text, add created_at timestamptz,
      add content_updated_at timestamptz, add version integer, add metadata jsonb, add nodes jsonb,
      add deleted_by text, add deleted_from_folder_id uuid, add node_counts_generation bigint;
      create table room_user_state(room_key text, user_id text, is_favorite boolean, last_opened_at timestamptz);
      insert into rooms(room_key) values('ownerless')`)
    assert.equal((await acl.getAccess(db,'ownerless','new')).role,'viewer')
    await db.query("insert into wecom_users(user_id,corp_id) values('external','other')")
    assert.equal((await acl.getAccess(db,'ownerless','external')).role,null)
    const pg = require('../simple-mind-map/bin/fileSystem/pgStore').createPgFileStore(db)
    const fs = require('../simple-mind-map/bin/fileSystem/engine').createFileSystem({store:pg})
    const key = 'visibility-room'
    await pg.insertRoom({room_key:key, title:'Visibility', owner_id:'owner'})
    await acl.ensureOwner(db,key,'owner')
    const owner = {id:'owner',bypass:false,corpId:'corp'}
    const request = {authUser:{id:'new'},forceAcl:true,headers:{cookie:'share=test'}}
    const listed = async () => (await fs.listRooms({userId:'new',shared:true})).list.find(r=>r.roomKey===key)
    const policy = (enabled,blocked,revision) => acl.viewingPolicy(db,key,owner,{enabled,blocked,revision})
    assert.equal((await acl.getAccess(db,'test-room','new')).role,'viewer')
    assert.equal((await acl.getAccess(db,key,'external')).role,null)
    assert.equal((await acl.assertRoomAccess(db,{...request,headers:{}},key,'view')).role,'viewer')
    await assert.rejects(acl.assertRoomAccess(db,{...request,headers:{}},key,'edit'),{statusCode:403})
    assert.equal((await listed()).role,'viewer')
    await acl.setMember(db,key,'new','editor','owner')
    await assert.rejects(policy(true,['owner'],0),{statusCode:400})
    await assert.rejects(acl.viewingPolicy(db,key,{id:'new',bypass:false},{enabled:false,blocked:[],revision:0}),{statusCode:409})
    assert.equal((await policy(true,['wx-new'],0)).blocked[0].name,'New')
    await assert.rejects(policy(true,[],0),{statusCode:409})
    await assert.rejects(acl.assertRoomAccess(db,request,key,'view'),{statusCode:403})
    assert.equal(await listed(),undefined)
    assert.equal((await acl.listAccessibleRooms(db,{userId:'new'})).list.some(r=>r.room_key===key),false)
    await policy(false,['new'],1)
    assert.equal((await listed()).role,'editor')
    await policy(true,[],2)
    assert.equal((await acl.getAccess(db,key,'new')).role,'editor')
    await acl.removeMember(db,key,'new','','owner')
    assert.equal((await listed()).role,'viewer')
    await policy(false,[],3)
    await acl.initSchema(db)
    assert.equal(await listed(),undefined)
    assert.equal((await acl.getAccess(db,'test-room','new')).role,'viewer')
    const store = {kind:'pg',query:db.query.bind(db),withTx:fn=>fn(db),setFolderInheritance:(id,flag)=>db.query('update folders set inherit_acl=$2 where id=$1',[id,flag]),getFolder:async()=>({id:'62e90c76-0312-4c02-8804-f1cb105d4089',created_by:'owner'}),listFolderMembers:async id=>(await db.query('select * from folder_members where folder_id=$1',[id])).rows}
    const req={url:'/api/folders/62e90c76-0312-4c02-8804-f1cb105d4089/members/bulk',method:'POST',authUser:{id:'owner',corpId:'corp'}}
    const body={userIds:['wx-owner','wx-manager','wx-editor','wx-new','wx-new'],role:'manager',onlyChanges:true}
    const call=async()=>{const res={writeHead(code){this.code=code},end(data){this.body=JSON.parse(data)}};await handleFileSystemApi(req,res,{engine:{store},body});assert.equal(res.code,200,JSON.stringify(res.body));return res.body}
    const first=await call();assert.equal(first.changed,2);assert.equal(first.unchanged,1)
    assert.equal((await acl.getAccess(db,'bulk-room','new')).role,'editor')
    assert.equal((await db.query("select actor_id from room_acl_audit where room_key='bulk-room' and user_id='new'")).rows[0].actor_id,'owner')
    const repeat=await call();assert.equal(repeat.changed,0);assert.equal(repeat.unchanged,3)
    assert.equal((await db.query("select extract(year from updated_at)::int as year from folder_members where folder_id='62e90c76-0312-4c02-8804-f1cb105d4089' and user_id='manager'")).rows[0].year,2020)
    assert.equal((await acl.getAccess(db,'bulk-room','owner')).role,'owner')
    await acl.transferOwnership({query:db.query.bind(db)},'test-room','editor','owner')
    assert.equal((await acl.getAccess(db,'test-room','editor')).role,'owner')
    assert.equal((await acl.getAccess(db,'test-room','owner')).role,'editor')
    console.log('Permission ACL PostgreSQL checks passed: visibility, blacklist, migration, role matrix, ownership guards, inheritance, SQL/JS parity, actual bulk changes and duplicate suppression')
  } finally { await db.query('rollback'); await db.end() }
}
main().catch(error=>{console.error(error);process.exitCode=1})
