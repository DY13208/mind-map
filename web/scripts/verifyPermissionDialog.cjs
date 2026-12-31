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
  assert.equal(vm.role,'Editor');assert.equal(vm.canTransferOwnership,true)
  vm.role='Manager' // Exercise an explicit choice matching the existing grant.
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
  const walk = node => [node, ...(node.children || []).flatMap(walk)]
  const hasClass = name => walk(vm._render()).some(node => node.data?.staticClass === name)
  function checkPhoneTabs() {
    const click = name => walk(vm._render()).find(n => n.data?.staticClass === name).data.on.click()
    assert.equal(hasClass('mobilePermissionTabs'), false)
    assert.equal(hasClass('phoneFilter'), true)
    click('phoneAdd')
    assert.equal(vm.mobilePermissionView, 'add')
    assert.equal(hasClass('phoneGrant'), true)
    assert.equal(hasClass('detailSection previewSection'), false)
    click('phoneSelected')
    assert.equal(hasClass('detailSection previewSection'), false)
    click('phoneSelected')
    click('phoneBack')
    assert.equal(vm.mobilePermissionView, 'existing')
  }
  async function checkPhonePaging() {
    vm.members = Array.from({length:67}, (_, i) => ({id:String(i), role:'Viewer', name:'成员'+i}))
    await Vue.nextTick()
    const controls = () => walk(vm._render()).find(n => n.data?.staticClass === 'phonePager').children.filter(n => n.tag === 'button')
    const numbers = () => controls().slice(1, -1)
    assert.deepEqual(numbers().map(b => b.children[0].text), ['1', '2', '3', '4'])
    assert.equal(controls()[0].data.attrs.disabled, true)
    for (const target of [4, 2, 1]) {
      numbers()[target - 1].data.on.click()
      await Vue.nextTick()
      assert.equal(vm.page, target)
      assert.equal(numbers()[target - 1].data.attrs['aria-current'], 'page')
    }
    for (const page of [2, 3, 4, 3, 2, 1]) {
      const button = controls().at(page > vm.page ? -1 : 0)
      assert.equal(button.data.attrs.disabled, false)
      button.data.on.click()
      await Vue.nextTick()
      assert.equal(vm.page, page)
      assert.equal(vm.pagedMembers.length, page === 4 ? 7 : 20)
      assert.equal(vm.pagedMembers[0].id, vm.filteredMembers[(page-1)*20].id)
      assert.equal(controls().at(-1).data.attrs.disabled, page === 4)
    }
    vm.members = Array.from({length:201}, (_, i) => ({id:String(i), role:'Viewer'}))
    vm.page = 10
    await Vue.nextTick()
    assert.deepEqual(vm.phonePageNumbers, [7, 8, 9, 10, 11])
    vm.members = rows
    await Vue.nextTick()
  }
  vm.isMobileViewport = true
  assert.equal(vm.usePhoneLayout, true)
  assert.equal(hasClass('phonePager'), false)
  assert.equal(hasClass('memberPager'), false)
  checkPhoneTabs()
  await checkPhonePaging()
  assert.equal(hasClass('memberPageSize'), false)
  assert.equal(vm.pagedMembers.length, 15)
  vm.members = [...rows, ...rows.slice(0, 7).map((m,i) => ({...m,id:'extra'+i}))]
  assert.equal(vm.pagedMembers.length, 20)
  assert.equal(hasClass('phonePager'), true)
  await Vue.nextTick()
  vm.page = 2
  assert.equal(vm.pagedMembers.length, 2)
  vm.members = rows
  await Vue.nextTick()
  assert.equal(vm.page, 1)
  assert.equal(hasClass('permissionFooter'), false)
  assert.equal(hasClass('removeBtn'), false)
  vm.mobilePermissionView = 'add'
  assert.equal(hasClass('phoneGrant'), true)
  vm.mobilePermissionView = 'existing'
  vm.$props.resourceType = 'room'
  assert.equal(vm.resourceDescription, '')
  assert.equal(vm.usePhoneLayout, true)
  assert.equal(vm.memberPageSize, 20)
  checkPhoneTabs()
  await checkPhonePaging()
  assert.equal(hasClass('memberPageSize'), false)
  assert.equal(hasClass('phoneTransfer'), true)
  assert.equal(hasClass('removeBtn'), false)
  vm.mobileRoleMember = {id:'inherited', role:'Viewer', folderRole:'Viewer'}
  assert.equal(hasClass('phoneRemove'), false)
  await vm.confirmPhoneRemoval()
  assert.equal(vm.mobileRoleMember.id, 'inherited')
  vm.mobileRoleMember = {id:'direct', role:'Editor', directRole:'Editor'}
  assert.equal(hasClass('phoneRemove'), true)
  vm.mobileRoleMember = null
  vm.isMobileViewport = false
  assert.equal(vm.usePhoneLayout, false)
  assert.equal(hasClass('memberPageSize'), false)
  assert.equal(vm.memberPageSize, 20)
  vm.isMobileViewport = true
  vm.$props.resourceType = 'team'
  assert.equal(vm.usePhoneLayout, false)
  assert.equal(hasClass('phonePager'), false)
  assert.equal(hasClass('removeBtn'), true)
  vm.$props.resourceType = 'folder'
  vm.$props.embedded = true
  assert.equal(vm.usePhoneLayout, false)
  vm.$props.embedded = false
  vm.isMobileViewport = false
  assert.equal(vm.usePhoneLayout, false)
  assert.equal(hasClass('removeBtn'), true)
  assert.equal(hasClass('memberPager'), false)
  assert.equal(vm.resourceDescription, '')
  assert.equal(hasClass('memberPageSize'), false)
  await vm.loadContactTotal(vm.loadVersion)
  assert.equal(vm.contactTotal, 24)
  vm.members = [...rows, ...rows.slice(0, 7).map((m,i) => ({...m,id:'desktop'+i}))]
  assert.equal(hasClass('memberPager'), true)
  assert.equal(vm.pagedMembers.length, 20)
  vm.members = rows
  vm.expandedDepartments = ['1', '2']
  function checkBoxes(id, checked, partial) {
    const findRow = node => node.key === 'd-' + id ? node :
      (node.children || []).map(findRow).find(Boolean)
    const treeRow = findRow(vm._render())
    const boxes = treeRow.children.filter(node => node.tag === 'el-checkbox')
    assert.equal(boxes.length, vm.usePhoneLayout ? 1 : 2)
    for (const box of boxes) {
      assert.equal(box.data.attrs.value, checked)
      assert.equal(box.data.attrs.indeterminate, partial)
    }
  }
  // Navigate a mixed group with its own members and two deeper levels.
  const phone = new C({propsData:{visible:false,folder:{id:'folder'}}})
  assert.equal(phone.treeRowStyle(10).paddingLeft, 'min(190px, 16%, 96px)')
  phone.isMobileViewport = true
  assert.equal(phone.treeRowStyle(10).paddingLeft, 'min(160px, 12%, 48px)')
  phone.departmentOptions = [...vm.departmentOptions,
    {id:'5',parentId:'1',name:'外部'}, {id:'3',parentId:'2',name:'设计组'}, {id:'4',parentId:'3',name:'视觉小组'}]
  phone.mobilePermissionView = 'add'
  assert.deepEqual(phone.visibleRows.map(r=>r.id), ['1'])
  await phone.openPhoneDepartment('1')
  assert.deepEqual(phone.visibleRows.filter(r=>r.type==='department').map(d=>d.id), ['2','5'])
  await phone.toggleRow(phone.visibleRows.find(r => r.type === 'member' && r.level === 0), true)
  await phone.openPhoneDepartment('2')
  assert.deepEqual(phone.visibleRows.filter(r=>r.type==='department').map(d=>d.id), ['3'])
  assert.equal(phone.visibleRows.filter(r=>r.type==='member' && r.level===0).length,12)
  await phone.toggleRow(phone.visibleRows.find(r => r.type === 'member' && r.level === 0), true)
  assert.equal(phone.selectionCount,2)
  phone.query='视觉'
  assert.deepEqual(phone.visibleRows.map(d=>d.id), ['4'])
  await phone.openPhoneDepartment('4')
  assert.equal(phone.query,'')
  assert.deepEqual(phone.phonePath.map(d=>d.id), ['','1','2','3','4'])
  assert.deepEqual(phone.visibleRows.filter(r=>r.type==='department').map(d=>d.id), [])
  assert.ok(phone.visibleRows.every(r=>r.level===0))
  await phone.phoneBack()
  assert.equal(phone.phoneDepartment.id,'3')
  await phone.openPhoneDepartment('1')
  assert.equal(phone.isRowSelected(phone.visibleRows.find(r => r.type === 'member' && r.level === 0)),true)
  assert.equal(phone.isDepartmentPartial('2'),true)
  await phone.phoneBack()
  assert.deepEqual(phone.visibleRows.map(r=>r.id), ['1'])
  await phone.phoneBack()
  assert.equal(phone.mobilePermissionView,'existing')
  assert.equal(phone.selectionCount,2)
  phone.$destroy()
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
  // The phone shows children of the current department, desktop keeps its tree.
  for (const mobile of [true, false]) {
    vm.isMobileViewport = mobile
    vm.mobilePermissionView = mobile ? 'add' : 'existing'
    await vm.toggleRow(parent, true)
    if (mobile) {
      await vm.openPhoneDepartment('1')
      assert.equal(vm.phoneDepartment.id, '1')
      assert.deepEqual(vm.visibleRows.filter(r=>r.type==='department').map(d=>d.id), ['2','3'])
      assert.equal(vm.areDepartmentMembersSelected('1'), true)
    } else checkBoxes('1', true, false)
    checkBoxes('2', true, false)
    checkBoxes('3', true, false)
    await vm.toggleDepartmentMembers('3', false)
    if (mobile) assert.equal(vm.isDepartmentPartial('1'), true)
    else checkBoxes('1', false, true)
    checkBoxes('3', false, false)
    vm.clearSelection()
  }
  function checkGrantDisabled(disabled) {
    const button = walk(vm._render()).find(n => vm.usePhoneLayout
      ? n.data?.staticClass === 'phoneConfirm'
      : n.tag === 'el-button' && n.data?.attrs?.type === 'primary' && n.data?.on?.click === vm.grantSelected)
    assert.ok(button)
    assert.equal(button.data.attrs.disabled, disabled)
  }
  vm.isMobileViewport = true
  vm.mobilePermissionView = 'add'
  await vm.toggleDepartmentMembers('3', true)
  assert.equal(vm.areDepartmentMembersSelected('3'), true)
  checkGrantDisabled(true)
  await vm.toggleRow(row, true)
  checkGrantDisabled(false)
  await vm.toggleRow(row, false)
  checkGrantDisabled(true)
  vm.clearSelection()
  vm.isMobileViewport = false
  vm.mobilePermissionView = 'existing'
  checkBoxes('3', false, false)
  await vm.toggleRow(empty, true)
  checkGrantDisabled(true)
  checkBoxes('3', true, false)
  checkBoxes('1', false, true)
  assert.equal(vm.selectionCount, 1)
  assert.deepEqual(vm.selectedUserIds, [])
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
  checkGrantDisabled(true)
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
  assert.equal(vm.memberSourceLabel({...inherited, directRole:'editor'}), '本图单独授权 · 同时继承文件夹权限')
  assert.equal(vm.isInheritedOnly(normalizeMemberDto({...inherited,acl_v2:true,override_role:'editor'})),false)
  await vm.updateRole(vm.members[0],'Inherit')
  assert.equal(patchCount,1,'UI rejects obsolete inheritance requests')
  assert.match(messages.pop(),/继承权限请到来源文件夹调整/)
  await vm.remove(vm.members[0])
  assert.equal(vm.members.length,0)
  assert.match(messages.pop(),/已移除.*访问权限/)
  vm.isMobileViewport = true
  vm.clearSelection()
  vm.mobilePermissionView = 'add'
  const clickRow = {target:{closest:() => null}}
  await vm.onPhoneTreeClick(row, clickRow)
  assert.equal(vm.isRowSelected(row), true)
  await vm.onPhoneTreeClick(row, {target:{closest:() => true}})
  assert.equal(vm.isRowSelected(row), true)
  vm.cancelPhoneSelection()
  assert.equal(vm.selectionCount, 0)
  assert.equal(vm.mobilePermissionView, 'existing')
  vm.mobilePermissionView = 'add'
  await vm.onPhoneTreeClick(row, clickRow)
  assert.equal(vm.role, 'Editor')
  let grants = 0
  setProductHttp(async (url, options={}) => {
    if (options.method === 'POST') { grants++; return patched }
    return {list:[patched]}
  })
  await vm.grantSelected()
  assert.equal(grants, 1)
  assert.equal(vm.selectionCount, 0)
  assert.equal(vm.mobilePermissionView, 'existing')
  assert.match(messages.pop(),/权限已更新/)
  const template=compiler.parseComponent(fs.readFileSync(path.join(root,'src/pages/Edit/components/CooperateDialog.vue'),'utf8')).template.content
  assert.deepEqual(compiler.compile(template).errors,[])
  assert.match(template,/<ShareFolderDialog/)
  assert(!template.includes('changeMemberRole'))
  // Late reads from a closed/switched dialog must not replace current ACL data.
  let resolveRead;setProductHttp(()=>new Promise(resolve=>{resolveRead=resolve}));const pending=vm.loadMembers();vm.loadVersion++;const current=vm.members;resolveRead({list:[{user_id:'stale',role:'owner'}]});await pending;assert.equal(vm.members,current)
  const room = new C({propsData:{visible:false,resourceType:'room',room:{roomKey:'policy'}}})
  room.$message = vm.$message
  room.members = [normalizeMemberDto({user_id:'owner',role:'owner'})]
  let saved
  let policy = {enabled:true,blocked:[{id:'old',name:'已有成员'}],revision:0}
  room.$confirm = async () => true
  setProductHttp(async (url,options={}) => {
    if (url==='/api/files/policy/viewing-policy') {
      if (options.method==='PATCH') {
        saved=JSON.parse(options.body)
        policy={enabled:saved.enabled,revision:saved.revision+1,blocked:saved.blocked.map(id=>({id,name:id}))}
      }
      return policy
    }
    if (options.method==='POST') return {user_id:JSON.parse(options.body).userId,role:JSON.parse(options.body).role}
    return {list:room.members}
  })
  assert.equal(room.canSetVisibility,true)
  room.visibilityPolicy = policy
  assert.equal(room.blacklistMode,true)
  assert.equal(room.whitelistMode,false)
  room.departmentOptions=[{id:'1',parentId:'0',name:'总部'},{id:'2',parentId:'1',name:'下属部门'}]
  room.contacts=['owner','old','new','child'].map(id=>({id,name:id,departmentIds:id==='child'?['2']:['1']}))
  room.loadedDepartmentIds=['1','2']
  room.departmentTotals={'1':3,'2':1}
  room.includeChildren=true
  await room.toggleRow({type:'department',id:'1'},true)
  assert.equal(room.pendingBlocks.length,2)
  await room.grantSelected()
  assert.deepEqual(saved,{enabled:true,revision:0,blocked:['old','new','child']})
  assert.equal(room.selectionCount,0)
  assert.equal(room.rowPermission({type:'member',contact:{id:'child'}}).tone,'blocked')
  await room.removeBlocked({id:'new'})
  assert.deepEqual(saved,{enabled:true,revision:1,blocked:['old','child']})
  await room.setWhitelistMode(true)
  assert.deepEqual(saved,{enabled:false,revision:2,blocked:['old','child']})
  assert.equal(room.whitelistMode,true)
  assert.equal(room.blacklistMode,false)
  const panel = compiler.parseComponent(fs.readFileSync(path.join(root,'src/pages/ProductShell/components/RoomBlacklistPanel.vue'),'utf8'))
  assert.deepEqual(compiler.compile(panel.template.content).errors,[])
  room.members=[]
  assert.equal(room.canSetVisibility,false)
  room.$destroy()
  vm.$destroy();setProductHttp(null)
  console.log('Permission dialog checks passed: defaults, identity badges, independent selection, no-op/delta saves, department scope/half state, filters/pagination, independent file grants, stale reads')
}
main().catch(e=>{console.error(e);process.exitCode=1})
