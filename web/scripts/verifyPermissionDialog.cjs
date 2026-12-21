const assert = require('assert/strict')
const fs = require('fs'), path = require('path'), Module = require('module')
const esbuild = require('esbuild'), compiler = require('vue-template-compiler')
async function main() {
  const root = path.resolve(__dirname, '..')
  const built = await esbuild.build({stdin:{resolveDir:root,contents:"export { default as Dialog } from './src/pages/ProductShell/components/ShareFolderDialog.vue';export {setProductHttp} from './src/services/productHttp';export {normalizeMemberDto,normalizeRoomDto} from './src/services/roomDto';"},bundle:true,write:false,platform:'node',format:'cjs',alias:{'@':path.join(root,'src')},plugins:[{name:'sfc-script',setup(b){b.onLoad({filter:/\.vue$/},a=>({contents:compiler.parseComponent(fs.readFileSync(a.path,'utf8')).script.content,resolveDir:path.dirname(a.path),loader:'js'}));b.onLoad({filter:/src[\\/]utils[\\/]auth\.js$/},()=>({contents:'export const getCurrentUser=()=>({id:"owner"})',loader:'js'}))}}]})
  const mod = new Module(__filename, module);mod.paths=module.paths;mod._compile(built.outputFiles[0].text,__filename)
  const {Dialog,setProductHttp,normalizeMemberDto,normalizeRoomDto}=mod.exports
  const Vue = require('vue'), C = Vue.extend(Dialog), writes=[]
  const contacts=Array.from({length:24},(_,i)=>({id:'id-'+i,userId:'wx-'+i,wecomUserId:'wx-'+i,name:'成员'+i,departmentIds:[i<12?'1':'2']}))
  let rows=[{user_id:'owner',name:'所有者',role:'owner'},...contacts.slice(0,14).map((c,i)=>({user_id:c.id,wecom_userid:c.userId,name:c.name,role:i===0?'manager':i===1?'editor':'viewer'}))].map(normalizeMemberDto)
  const vm=new C({propsData:{visible:false,folder:{id:'folder',owner:{id:'owner'}}}})
  const messages=[];vm.$message={info:m=>messages.push(m),success:m=>messages.push(m),error:m=>messages.push(m),warning:m=>messages.push(m)}
  setProductHttp(async(url,options={})=>{
    if(url.startsWith('/api/wecom/contacts')){const dep=new URL(url,'http://local').searchParams.get('departmentId');const list=contacts.filter(c=>!dep||c.departmentIds.includes(dep));return {list,total:list.length}}
    if(options.method==='POST'){writes.push(JSON.parse(options.body));return {list:rows,changed:1}}
    return {list:rows}
  })
  vm.departmentOptions=[{id:'1',parentId:'0',name:'总部'},{id:'2',parentId:'1',name:'下属部门'}]
  vm.contacts=contacts;vm.loadedDepartmentIds=['1','2'];vm.departmentTotals={'1':12,'2':12};vm.members=rows;vm.role=vm.defaultRole
  assert.equal(vm.role,'Manager');assert.equal(vm.canTransferOwnership,true)
  assert.deepEqual(vm.roleFilters.map(f=>f.count),[15,12,1,1,1])
  const row={type:'member',id:'wx-0',contact:contacts[0],name:contacts[0].name}
  assert.equal(vm.rowPermission(row).tone,'manager');assert.equal(vm.isRowSelected(row),false)
  await vm.toggleRow(row,true);assert.equal(vm.isRowSelected(row),true);assert.equal(vm.members[1].role,'Manager')
  await vm.grantSelected();assert.equal(writes.length,0);assert.match(messages.pop(),/无需保存/)
  await vm.toggleRow({type:'member',id:'wx-1',contact:contacts[1]},true)
  await vm.grantSelected();assert.deepEqual(writes[0].userIds,['wx-1']);assert.equal(writes[0].onlyChanges,true)
  await vm.toggleRow({type:'department',id:'1'},true);assert.equal(vm.selectedUserIds.length,24)
  await vm.toggleRow(row,false);assert.deepEqual(vm.selectedDepartmentIds,[]);assert.equal(vm.selectedUserIds.length,23);assert.equal(vm.isDepartmentPartial('1'),true)
  vm.clearSelection();await vm.toggleRow({type:'department',id:'1'},true)
  vm.includeChildren=false;await Vue.nextTick();await new Promise(resolve=>setImmediate(resolve));assert.equal(vm.selectedUserIds.length,12)
  const sharedTemplate = compiler.parseComponent(fs.readFileSync(
    path.join(root, 'src/pages/ProductShell/components/ShareFolderDialog.vue'), 'utf8'
  )).template.content
  assert.deepEqual(compiler.compile(sharedTemplate).errors, [])
  Object.assign(vm.$options, compiler.compileToFunctions(sharedTemplate))
  const nodes = node => [node, ...(node.children || []).flatMap(nodes)]
  const byClass = name => nodes(vm._render()).filter(node =>
    (node.data?.staticClass || '').split(' ').includes(name))
  const kb = new C({ propsData: { adapter: { label: '知识库', roleOptions: [] } } })
  Object.assign(kb.$options, compiler.compileToFunctions(sharedTemplate))
  kb.members = [{ id: 'inherited', name: '继承权限', role: 'Viewer', inheritedOnly: true }]
  for (const mobile of [true, false]) {
    kb.isMobileViewport = mobile
    const roleNodes = nodes(kb._render()).map(n => n.data?.staticClass)
    assert.ok(roleNodes.includes('ownerRoleLabel'))
    assert.ok(!roleNodes.includes('mobileMemberRole'))
    assert.ok(!roleNodes.includes('memberRoleSelect'))
    assert.ok(!roleNodes.includes('roleRemove'))
  }
  kb.$destroy()
  for (const width of [320, 390, 768, 820, 900, 1024, 1440]) {
    vm._compactQuery = { matches: width <= 900, removeListener() {} }
    vm.syncViewport()
    vm.mobilePermissionView = 'existing'
    assert.equal(byClass('existingRow').length, 10)
    assert.equal(byClass('ownerBadge').length, 0)
    assert.equal(byClass('phonePager').length, width <= 900 ? 1 : 0)
    assert.equal(byClass('permissionFooter').length, width <= 900 ? 0 : 1)
    assert.equal(byClass('removeBtn').length, width <= 900 ? 0 : 9)
    if (width <= 900) {
      assert.equal(byClass('mobileTransfer').length, 1)
      assert.equal(byClass('mobileMemberRole').length, 9)
      byClass('mobileMemberRole')[0].data.on.click()
      assert.equal(byClass('roleChoice').length, 3)
      assert.equal(byClass('roleChoice').filter(n => n.data.attrs['aria-pressed']).length, 1)
      vm.requestMobileRemoval()
      assert.equal(vm.confirmMobileRemoval, true)
      vm.closeRoleSheet()
      assert.equal(vm.confirmMobileRemoval, false)
      vm.mobilePermissionView = 'add'
      assert.equal(byClass('permissionFooter').length, 1)
    }
    vm.$props.readOnly = true
    assert.equal(byClass('mobileTransfer').length, 0)
    assert.equal(byClass('removeBtn').length + byClass('mobileMemberRole').length + byClass('permissionFooter').length, 0)
    vm.$props.readOnly = false
  }
  vm.$refs.existingList = { scrollTop: 240 }
  vm.page = 2
  await Vue.nextTick()
  assert.equal(vm.$refs.existingList.scrollTop, 0)
  vm.page = 1
  vm.memberQuery = '成员13'
  assert.deepEqual(vm.roleFilters.map(f => f.count), [1, 1, 0, 0, 0])
  vm.roleFilter = 'manager'
  assert.equal(vm.filteredMembers.length, 0)
  byClass('resetMemberFilters')[0].data.on.click()
  assert.equal(vm.filteredMembers.length, 15)
  let closed = 0
  vm.$confirm = async () => { throw new Error('continue editing') }
  await vm.requestClose(() => { closed++ })
  assert.equal(closed, 0, 'dismissal keeps pending grants')
  assert.equal(vm.selectedUserIds.length, 12)
  vm.$confirm = async () => {}
  await vm.requestClose(() => { closed++ })
  assert.equal(closed, 1)
  vm.transferTargetId = String(vm.transferCandidates[0].id)
  assert.ok(vm.transferTarget)
  vm.searchTransferCandidates()
  clearTimeout(vm.transferSearchTimer)
  assert.equal(vm.transferTargetId, '')
  await Vue.nextTick()
  vm.expandedDepartments = ['1', '2']
  function checkBoxes(id, checked, partial) {
    const findRow = node => node.key === 'd-' + id ? node :
      (node.children || []).map(findRow).find(Boolean)
    const treeRow = findRow(vm._render())
    const boxes = treeRow.children.filter(node => node.tag === 'el-checkbox')
    assert.equal(boxes.length, 2)
    for (const box of boxes) {
      assert.equal(box.data.attrs.value, checked)
      assert.equal(box.data.attrs.indeterminate, partial)
    }
  }
  const parent = { type: 'department', id: '1' }
  const child = { type: 'department', id: '2' }
  vm.clearSelection()
  vm.includeChildren = true
  await Vue.nextTick()
  await vm.toggleRow(parent, true)
  checkBoxes('1', true, false)
  checkBoxes('2', true, false)
  assert.deepEqual(vm.selectedDepartmentIds, ['1'], 'derived checks are not additional grants')
  await vm.toggleRow(child, false)
  checkBoxes('2', false, false)
  checkBoxes('1', false, true)
  assert.equal(vm.areDepartmentMembersSelected('2'), false)
  assert.equal(vm.isDepartmentPartial('1'), true)
  assert.equal(vm.selectedUserIds.length, 12)
  await vm.grantSelected()
  assert.equal(writes.length, 2)
  assert.deepEqual(writes.at(-1).departmentIds, [])
  assert(!writes.at(-1).userIds.some(id => contacts.slice(12).some(c => c.userId === id)))

  await vm.toggleRow(parent, true)
  await vm.toggleDepartmentMembers('2', false)
  assert.deepEqual(vm.selectedDepartmentIds, [])
  assert.equal(vm.selectedUserIds.length, 12)
  await vm.toggleDepartmentMembers('2', true)
  assert.equal(vm.isRowSelected(parent), true)
  assert.equal(vm.isRowSelected(child), true)
  assert.deepEqual(vm.selectedDepartmentIds, [])
  await vm.toggleRow(row, false)
  assert.equal(vm.isDepartmentPartial('1'), true)
  assert.equal(vm.areDepartmentMembersSelected('1'), false)
  await vm.toggleRow(row, true)
  assert.equal(vm.isRowSelected(parent), true)
  await vm.toggleRow(parent, false)
  assert.equal(vm.selectionCount, 0)
  assert.deepEqual(vm.explicitUserIds, [])

  // Clearing while a selection is in flight must not repopulate the tree.
  vm.loadedDepartmentIds = ['1']
  vm.contacts = contacts.slice(0, 12)
  const pendingSelection = vm.toggleRow(parent, true)
  vm.clearSelection()
  await pendingSelection
  assert.equal(vm.selectionCount, 0)
  assert.equal(vm.selectingMembers, false)

  // A search hit or a loaded sibling does not prove the whole subtree is selected.
  vm.loadedDepartmentIds = ['1']
  vm.contacts = contacts.slice(0, 12)
  vm.selectedUserIds = vm.contacts.map(c => c.userId)
  assert.equal(vm.areDepartmentMembersSelected('1'), false)
  assert.equal(vm.isDepartmentPartial('1'), true)
  await vm.toggleDepartmentMembers('1', true)
  assert.equal(vm.selectedUserIds.length, 24)
  vm.clearSelection()

  // Empty parent, child with all the eligible people, one disabled owner.
  vm.contacts = [...contacts.slice(12), { id: 'owner', departmentIds: ['2'] }]
  vm.departmentTotals = { '1': 0, '2': 13 }
  await vm.toggleRow(parent, true)
  checkBoxes('1', true, false)
  checkBoxes('2', true, false)
  assert.equal(vm.selectedUserIds.length, 12)
  assert(!vm.selectedUserIds.includes('owner'))
  await vm.toggleDepartmentMembers('2', false)
  assert.equal(vm.selectionCount, 0)
  vm.contacts = contacts
  vm.departmentTotals = { '1': 12, '2': 12 }
  const empty = { type: 'department', id: '3' }
  vm.departmentOptions.push({ id: '3', parentId: '1', name: '空部门' })
  vm.loadedDepartmentIds.push('3')
  vm.$set(vm.departmentTotals, '3', 0)
  // The phone "添加授权" tab and the tablet/desktop layout use the same tree.
  for (const mobile of [true, false]) {
    vm.isMobileViewport = mobile
    vm.mobilePermissionView = mobile ? 'add' : 'existing'
    await vm.toggleRow(parent, true)
    checkBoxes('1', true, false)
    checkBoxes('2', true, false)
    checkBoxes('3', true, false)
    await vm.toggleDepartmentMembers('3', false)
    checkBoxes('1', false, true)
    checkBoxes('3', false, false)
    vm.clearSelection()
  }
  checkBoxes('3', false, false)
  await vm.toggleRow(empty, true)
  checkBoxes('3', true, false)
  checkBoxes('1', false, true)
  assert.equal(vm.selectionCount, 1)
  assert.deepEqual(vm.selectedUserIds, [])
  assert.equal(vm.hasPendingGrant, false)
  assert.match(vm.grantHint, /暂无可授权/)
  await vm.grantSelected()
  assert.equal(writes.length, 2, 'no user grants for an empty department')
  await vm.toggleDepartmentMembers('3', false)
  assert.equal(vm.selectionCount, 0)
  // A whole branch can be empty, even when it has multiple levels.
  vm.departmentOptions.push({ id: '4', parentId: '3', name: '空子部门' })
  vm.loadedDepartmentIds.push('4')
  vm.expandedDepartments.push('3')
  vm.$set(vm.departmentTotals, '4', 0)
  await vm.toggleDepartmentMembers('3', true)
  checkBoxes('3', true, false)
  checkBoxes('4', true, false)
  assert.deepEqual(vm.selectedUserIds, [])
  await vm.toggleRow(empty, false)
  checkBoxes('4', false, false)
  assert.equal(vm.selectionCount, 0)
  await vm.toggleRow(parent, true)
  checkBoxes('3', true, false)
  checkBoxes('1', true, false)
  assert.deepEqual(vm.selectedDepartmentIds, ['1'])
  await vm.toggleRow(empty, false)
  checkBoxes('3', false, false)
  checkBoxes('1', false, true)
  assert.deepEqual(vm.selectedDepartmentIds, [])
  assert.equal(vm.selectedUserIds.length, 24)
  await vm.toggleDepartmentMembers('3', true)
  checkBoxes('1', true, false)
  await vm.toggleDepartmentMembers('1', false)
  checkBoxes('3', false, false)
  assert.equal(vm.selectionCount, 0)
  await vm.toggleDepartmentMembers('1', true)
  checkBoxes('3', true, false)
  await vm.toggleRow(row, false)
  checkBoxes('3', true, false)
  vm.clearSelection()
  checkBoxes('3', false, false)
  await vm.toggleRow(parent, true)
  vm.includeChildren = false
  await Vue.nextTick()
  await new Promise(resolve => setImmediate(resolve))
  checkBoxes('3', false, false)
  checkBoxes('1', true, false)
  vm.clearSelection()
  await vm.toggleRow(empty, true)
  checkBoxes('3', true, false)
  checkBoxes('1', false, false)
  checkBoxes('4', false, false)
  await vm.toggleRow({ type: 'member', id: 'wx-1', contact: contacts[1] }, true)
  await vm.grantSelected()
  assert.equal(writes.length, 3)
  assert.deepEqual(writes.at(-1).departmentIds, [])
  assert.deepEqual(writes.at(-1).userIds, ['wx-1'])
  vm.autoSelectMembers=false;vm.clearSelection();await vm.toggleRow({type:'department',id:'1'},true);assert.equal(vm.selectedUserIds.length,0);assert.deepEqual(vm.selectedDepartmentIds,['1'])
  vm.page=2;vm.roleFilter='viewer';await Vue.nextTick();assert.equal(vm.page,1);assert.equal(vm.filteredMembers.length,12)
  vm.memberQuery='成员13';await Vue.nextTick();assert.equal(vm.filteredMembers.length,1);vm.roleFilter='manager';await Vue.nextTick();assert.equal(vm.filteredMembers.length,0)
  vm.$props.resourceType='room';vm.members=[normalizeMemberDto({user_id:'id-0',wecom_userid:'wx-0',role:'editor',direct_role:'editor'})];vm.role='Editor'
  assert.equal(vm.isInheritedOnly(vm.members[0]),false)
  assert.equal(vm.needsRoleChange(vm.members[0]),false)
  assert.equal(vm.memberRoleSelectOptions.some(option=>option.value==='Inherit'),false)
  assert.equal(normalizeRoomDto({room_key:'room',role:'manager'}).canManage,true)
  const member=vm.members[0]
  assert.equal(vm.editableMemberRole(member),'Editor')
  let patchCount=0, removed=false
  const patched={user_id:'id-0',role:'viewer',direct_role:'viewer'}
  setProductHttp(async (url, options={})=>{
    if(options.method==='PATCH'){patchCount++;return patched}
    if(options.method==='DELETE'){removed=true;return {ok:true}}
    return {list:removed?[]:[patched]}
  })
  await vm.updateRole(member,'Viewer')
  assert.equal(patchCount,1)
  assert.equal(vm.members[0].directRole,'viewer')
  assert.equal(vm.members[0].role,'Viewer')
  assert.match(messages.pop(),/权限已更新/)
  await vm.updateRole(vm.members[0],'Viewer')
  assert.equal(patchCount,1,'Unchanged direct grant must not submit again')
  vm.$props.readOnly=true
  await vm.updateRole(vm.members[0],'Editor')
  assert.equal(patchCount,1,'Read-only mode must not submit mutations')
  vm.$props.readOnly=false
  assert.match(vm.memberSourceLabel(vm.members[0]),/本图单独授权/)
  const inherited = normalizeMemberDto({user_id:'inherited',role:'viewer',folder_role:'viewer',direct_role:null})
  assert.equal(vm.isInheritedOnly(inherited),true)
  assert.equal(vm.memberSourceLabel(inherited),'继承自文件夹')
  assert.equal(vm.isInheritedOnly(normalizeMemberDto({...inherited,acl_v2:true,override_role:'editor'})),false)
  await vm.updateRole(vm.members[0],'Inherit')
  assert.equal(patchCount,1,'UI rejects obsolete inheritance requests')
  assert.match(messages.pop(),/继承权限请到来源文件夹调整/)
  vm.$confirm = async () => { throw new Error('cancel') }
  await vm.confirmRemoval(vm.members[0])
  assert.equal(removed, false)
  vm.mobileRoleMember = inherited
  vm.requestMobileRemoval()
  assert.equal(vm.confirmMobileRemoval, false)
  vm.mobileRoleMember = vm.members[0]
  vm.requestMobileRemoval()
  assert.equal(removed, false)
  await vm.requestMobileRemoval()
  assert.equal(vm.members.length,0)
  assert.match(messages.pop(),/已移除.*访问权限/)
  const template=compiler.parseComponent(fs.readFileSync(path.join(root,'src/pages/Edit/components/CooperateDialog.vue'),'utf8')).template.content
  assert.deepEqual(compiler.compile(template).errors,[])
  assert.match(template,/<ShareFolderDialog/)
  assert(!template.includes('changeMemberRole'))
  // Late reads from a closed/switched dialog must not replace current ACL data.
  let resolveRead;setProductHttp(()=>new Promise(resolve=>{resolveRead=resolve}));const pending=vm.loadMembers();vm.loadVersion++;const current=vm.members;resolveRead({list:[{user_id:'stale',role:'owner'}]});await pending;assert.equal(vm.members,current)
  vm.$destroy();setProductHttp(null)
  console.log('Permission dialog checks passed: defaults, identity badges, independent selection, no-op/delta saves, department scope/half state, filters/pagination, independent file grants, stale reads')
}
main().catch(e=>{console.error(e);process.exitCode=1})
