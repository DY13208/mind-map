<template>
  <component
    :is="embedded ? 'section' : 'el-dialog'"
    :class="{ permissionEmbedded: embedded, permissionReadOnly: readOnly }"
    :visible.sync="shown"
    custom-class="folderPermissionDialog"
    width="1080px"
    :close-on-click-modal="false"
    :show-close="false"
  >
    <div v-loading="loading || busy" :class="['permissionDialogBody', 'mobilePermission-' + mobilePermissionView, { phonePermissions: usePhoneLayout, filePermissions: isFileDialog, permissionRedesign: !usePhoneLayout }]">
      <header v-if="usePhoneLayout" class="phoneHeading">
        <div class="phoneTop">
          <template v-if="mobilePermissionView === 'existing'">
            <span class="phonePath"><i :class="isRoom ? 'el-icon-share' : 'el-icon-folder-opened'" /> {{ resourceName }}</span>
            <button class="phoneClose" type="button" aria-label="关闭" @click="shown = false"><i class="el-icon-close" /></button>
          </template>
          <template v-else>
            <button class="phoneBack" type="button" :aria-label="query || phonePath.length > 1 ? '返回上一级' : '返回权限列表'" @click="phoneBack"><i class="el-icon-arrow-left" /></button>
            <button class="phoneCancel" type="button" :disabled="busy" @click="cancelPhoneSelection">取消</button>
          </template>
        </div>
        <div class="phoneTitle">
          <h2>{{ mobilePermissionView === 'existing' ? (canSetVisibility ? permissionTitle : resourceTitle) : '添加成员' }}</h2>
          <div v-if="mobilePermissionView === 'existing'" class="phoneTitleActions">
            <label v-if="canSetVisibility && mobilePermissionView === 'existing'" class="modeSwitch" title="开启后为黑名单模式；关闭后为白名单模式">
              <span>黑名单</span>
              <el-switch :value="blacklistMode" :disabled="busy || !visibilityPolicy" aria-label="黑名单模式" @change="setWhitelistMode(!$event)" />
            </label>
            <button v-if="!readOnly && mobilePermissionView === 'existing'" class="phoneAdd" type="button"
              :aria-label="selectionCount ? '添加成员，已选 ' + selectionCount + ' 个对象' : '添加成员'"
              :title="selectionCount ? '已选 ' + selectionCount + ' 个对象，点击继续选择' : '添加成员'"
              @click="mobilePermissionView = 'add'">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 5 0 0 1 14 0v2H2M19 7v6m-3-3h6"/>
              </svg>
              <b>添加</b>
              <span v-if="selectionCount" class="phoneAddCount" aria-hidden="true">{{ selectionCount }}</span>
            </button>
          </div>
        </div>
      </header>
      <header v-else class="permissionHeader">
        <div :class="['resourceIcon', { room: isRoom, team: isTeam }]">
          <svg v-if="!usePhoneLayout" class="shieldMark" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/></svg>
          <i
            v-else
            :class="
              adapter && adapter.icon
                ? adapter.icon
                : isTeam
                ? 'el-icon-office-building'
                : isRoom
                ? 'el-icon-document'
                : 'el-icon-folder'
            "
          />
        </div>
        <div>
          <h2>{{ canSetVisibility ? permissionTitle : resourceTitle }}</h2>
          <p>
            <template v-if="canSetVisibility">管理成员访问权限与可见范围</template>
            <template v-else><strong>{{ resourceName }}</strong><template v-if="!usePhoneLayout && resourceDescription"> · {{ resourceDescription }}</template></template>
          </p>
        </div>
        <button
          v-if="!embedded"
          class="closeBtn"
          type="button"
          aria-label="关闭"
          @click="shown = false"
        >
          ×
        </button>
      </header>
      <nav v-if="!usePhoneLayout && !canSetVisibility" class="mobilePermissionTabs" aria-label="权限工作视图">
        <button :class="{ active: mobilePermissionView === 'existing' }" @click="mobilePermissionView = 'existing'">已有权限</button>
        <button v-if="!readOnly" :class="{ active: mobilePermissionView === 'add' }" @click="mobilePermissionView = 'add'">添加授权 · {{ selectionCount }}</button>
      </nav>
      <div class="permissionWorkspace">
        <section v-if="!readOnly" class="organizationPane" aria-label="组织成员选择">
          <div v-if="!usePhoneLayout" class="paneHeader">
            <div>
              <h3>组织架构</h3>
              <span v-if="isFileDialog && !usePhoneLayout">{{ departmentOptions.length }} 个部门<template v-if="contactTotal !== null"> · {{ contactTotal }} 位成员</template></span>
              <span v-else>{{ departmentOptions.length }} 个部门 · 成员按需加载</span>
            </div>
            <button
              v-if="!isFileDialog && expandedDepartments.length"
              type="button"
              @click="collapseAllDepartments"
            >
              全部收起
            </button>
            <span v-else class="paneAction">选择成员</span>
          </div>
          <div class="treeToolbar">
            <el-input
              v-model.trim="query"
              size="small"
              prefix-icon="el-icon-search"
              clearable
              placeholder="搜索部门或成员"
            />
          </div>
          <nav v-if="usePhoneLayout" ref="phoneCrumbs" class="phoneCrumbs" aria-label="部门路径">
            <span v-if="query">搜索结果</span>
            <template v-else>
              <button v-for="(part, index) in phonePath" :key="part.id" type="button"
                :aria-current="index === phonePath.length - 1 ? 'location' : null"
                @click="openPhoneDepartment(part.id)">
                <i v-if="index" class="el-icon-arrow-right" aria-hidden="true" />{{ part.name }}
              </button>
            </template>
          </nav>
          <div ref="directoryList" v-loading="searching" class="organizationTree" role="tree">
            <div
              v-for="row in visibleRows"
              :key="row.key"
              :class="['treeRow', row.type, { selected: isRowSelected(row), authorized: !!rowPermission(row) }]"
              :style="treeRowStyle(row.level)"
              role="treeitem"
              :aria-level="row.level + 1"
              :aria-expanded="row.type === 'department' ? treeExpandedIds.includes(row.id) : null"
              @click="onPhoneTreeClick(row, $event)"
            >
              <button
                v-if="row.type === 'department' && row.hasChildren"
                class="expandBtn"
                type="button"
                :aria-label="
                  usePhoneLayout ? '进入部门' : treeExpandedIds.includes(row.id) ? '收起部门' : '展开部门'
                "
                @click="usePhoneLayout ? openPhoneDepartment(row.id) : toggleDepartment(row.id)"
              >
                <i
                  :class="
                    treeExpandedIds.includes(row.id)
                      ? 'el-icon-arrow-down'
                      : 'el-icon-arrow-right'
                  "
                /></button
              ><span v-else class="expandSpacer" />
              <el-checkbox
                :value="usePhoneLayout && row.type === 'department' ? areDepartmentMembersSelected(row.id) : isRowSelected(row)"
                :disabled="selectingMembers || (row.type === 'member' && isOwnerMember(row.contact))"
                :aria-label="`选择${row.name}`"
                :indeterminate="
                  row.type === 'department' && (usePhoneLayout || autoSelectMembers) && isDepartmentPartial(row.id)
                "
                @change="usePhoneLayout && row.type === 'department' ? toggleDepartmentMembers(row.id, $event) : toggleRow(row, $event)"
              />
              <span v-if="row.type === 'department'" class="treeIcon"
                ><i class="el-icon-office-building"/></span
              ><el-avatar v-else-if="usePhoneLayout" class="memberAvatar" :size="34" :src="phoneAvatar(row.contact)">{{ avatarText(row.contact) }}</el-avatar><span v-else class="memberAvatar">{{
                avatarText(row.contact)
              }}</span>
              <span class="treeLabel"
                ><strong>{{ row.name }}</strong
                ><small v-if="row.type === 'department'">{{
                  departmentCountLabel(row.id)
                }}</small
                ><small v-else>{{
                  row.contact.position || '成员'
                }}</small></span
              >
              <span
                v-if="showTreeRoleSelect(row)"
                class="treeRoleControl"
                @click.stop
                @mousedown.stop
                @dblclick.stop
                @keydown.stop
              >
                <el-dropdown
                  class="treeRoleDropdown"
                  trigger="click"
                  placement="bottom-end"
                  @command="chooseTreeRole(row, $event)"
                  @visible-change="setTreeRoleMenu(row, $event)"
                >
                  <button
                    type="button"
                    :class="['treeRoleSelect', { isDefault: !existingMember(row.contact), isOpen: openTreeRole === row.key, isSaving: savingTreeRole === row.key }]"
                    :disabled="busy || loading || selectingMembers"
                    :aria-label="`设置${row.name}的权限：${treeRoleValue(row) ? roleLabel(treeRoleValue(row)) : '默认可编辑'}`"
                    :aria-expanded="String(openTreeRole === row.key)"
                    :title="existingMember(row.contact) ? '修改后立即保存' : '全员可见模式下默认可编辑；选择权限后立即保存'"
                  >
                    <span>{{ treeRoleValue(row) ? roleLabel(treeRoleValue(row)) : '默认可编辑' }}</span>
                    <svg v-if="savingTreeRole === row.key" class="treeRoleSpinner" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.6" opacity=".25"/><path d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
                    <svg v-else class="treeRoleChevron" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                  </button>
                  <el-dropdown-menu slot="dropdown" :class="['treeRoleMenu', { 'treeRoleMenu--dark': treeRoleDark }]">
                    <el-dropdown-item
                      v-for="option in memberRoleSelectOptions"
                      :key="option.value"
                      :command="option.value"
                      :disabled="option.disabled"
                      :class="{ active: (treeRoleValue(row) || 'Editor') === option.value }"
                    >
                      <span>{{ option.title }}<small v-if="!treeRoleValue(row) && option.value === 'Editor'" class="treeRoleDefaultHint">默认</small></span>
                      <svg v-if="(treeRoleValue(row) || 'Editor') === option.value" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </el-dropdown-item>
                  </el-dropdown-menu>
                </el-dropdown>
              </span>
              <button
                v-if="!showTreeRoleSelect(row) && (!usePhoneLayout || row.type === 'member') && rowPermission(row)"
                type="button"
                :class="['permissionBadge', rowPermission(row).tone]"
                :aria-label="`${row.name}已有权限：${rowPermission(row).label}`"
                @click="inspectRowPermission(row)"
              ><i class="el-icon-check" />{{ rowPermission(row).label }}</button>
              <el-checkbox
                v-if="!usePhoneLayout && row.type === 'department'"
                class="departmentMemberToggle"
                :value="areDepartmentMembersSelected(row.id)"
                :indeterminate="isDepartmentPartial(row.id)"
                :disabled="selectingMembers || loadingDepartmentIds.includes(String(row.id))"
                @change="toggleDepartmentMembers(row.id, $event)"
                >勾选全部成员</el-checkbox
              ><span
                v-if="row.type === 'member' && inheritedByDepartment(row)"
                class="inheritedTag"
                >随部门</span
              >
            </div>
            <div v-if="!visibleRows.length" class="treeEmpty" role="status" aria-live="polite">
              <i
                :class="query ? 'el-icon-search' : 'el-icon-office-building'"
              /><span>{{
                searching ? '正在搜索成员…' : query ? '未找到匹配的部门或成员' :
                  activePhoneDepartmentId ? (loadingDepartmentIds.includes(activePhoneDepartmentId) ? '正在加载成员…' : '暂无直属成员或下级部门') : '企业通讯录暂无可选成员'
              }}</span>
            </div>
          </div>
          <div v-if="!usePhoneLayout" class="treeFooter">
            <span>{{ selectionCount ? '已选 ' + selectionSummary : '尚未选择部门或成员' }}</span>
            <button type="button" :disabled="!selectionCount || selectingMembers" @click="clearSelection">清空选择</button>
          </div>
        </section>
        <aside v-show="!usePhoneLayout || mobilePermissionView === 'existing' || phoneDetails" :class="['permissionDetailPane', { withBlacklist: blacklistMode }]" aria-label="授权设置与预览">
          <div v-if="!usePhoneLayout && canSetVisibility" class="paneHeader configHeader visibilityModeBar">
            <div>
              <h3>可见范围</h3>
              <span>{{ !visibilityPolicy ? '正在读取可见范围…' : whitelistMode ? '仅下方已授权成员可访问；切至黑名单模式后企业成员默认可编辑' : '企业成员默认可编辑，黑名单成员除外；可按需单独调整成员权限' }}</span>
            </div>
            <div class="visibilitySeg" role="radiogroup" aria-label="可见范围">
              <button type="button" role="radio" :aria-checked="String(whitelistMode)" :class="{ active: !!visibilityPolicy && whitelistMode }" :disabled="busy || !visibilityPolicy" @click="!whitelistMode && setWhitelistMode(true)">指定成员可见</button>
              <button type="button" role="radio" :aria-checked="String(blacklistMode)" :class="{ active: blacklistMode }" :disabled="busy || !visibilityPolicy" @click="whitelistMode && setWhitelistMode(false)">全员可见 · 黑名单</button>
            </div>
          </div>
          <div v-else-if="kbVisibility" class="visibilityModeBar">
            <div>
              <h3>{{ kbVisibility.enabled ? '企业全员默认可编辑' : '仅已授权成员可见' }}</h3>
              <span>{{ kbVisibility.enabled ? '单独授权优先，移除后恢复继承或默认权限' : '包含从上级继承的成员授权' }}</span>
            </div>
            <select v-if="!readOnly" aria-label="资料可见范围" :disabled="busy || loadFailed"
              :value="String(kbVisibility.mode)" @change="changeKbVisibility($event.target)">
              <option v-if="kbVisibility.canInherit" value="null">继承上级</option>
              <option value="false">指定成员可见</option>
              <option value="true">全员可编辑</option>
            </select>
          </div>
          <div v-else-if="!usePhoneLayout" class="paneHeader configHeader visibilityModeBar plainModeBar">
            <div>
              <h3>权限配置</h3>
              <span>{{ resourceName }}</span>
            </div>
          </div>
          <section v-if="!readOnly && usePhoneLayout" class="detailSection selectedSection">
            <div class="detailTitle">
              <h3>已选对象</h3>
              <span class="selectionCount">{{ selectionCount }}</span>
              <button
                v-if="selectionCount"
                type="button"
                @click="clearSelection"
              >
                清空
              </button>
            </div>
            <div v-if="selectedEntities.length" class="selectedList">
              <div
                v-for="item in selectedEntities"
                :key="item.key"
                class="selectedItem"
              >
                <span :class="['selectedIcon', item.type]"
                  ><i
                    :class="
                      item.type === 'department'
                        ? 'el-icon-office-building'
                        : 'el-icon-user'
                    "/></span
                ><span
                  ><strong>{{ item.name }}</strong
                  ><small>{{ item.caption }}</small></span
                ><button
                  type="button"
                  aria-label="移除"
                  :disabled="selectingMembers"
                  @click="removeSelection(item)"
                >
                  ×
                </button>
              </div>
            </div>
            <div v-else class="selectionEmpty">
              <i class="el-icon-user" /><span>选择部门或成员后，在此确认本次授权对象</span>
            </div>
          </section>
          <template>
          <section v-if="!readOnly && !usePhoneLayout" class="detailSection pendingGrantBar" :class="{ hasSelection: selectionCount > 0 }">
            <p v-if="!selectionCount" class="pendingGrantHint"><i class="el-icon-info" aria-hidden="true" />{{ blacklistMode ? '勾选左侧成员加入黑名单；用名字后的下拉框设置权限' : '在左侧勾选部门或成员后，可在此设置本次权限' }}</p>
            <template v-else>
              <div class="pendingGrantTop">
                <div class="pendingChips">
                  <span class="pendingGrantLabel">{{ blacklistMode ? '待加入黑名单' : '待授权' }} ({{ selectionCount }})</span>
                  <span v-for="item in selectedEntities" :key="item.key" class="pendingChip" :title="item.caption">
                    <span :class="['pendingChipIcon', item.type]"><i :class="item.type === 'department' ? 'el-icon-office-building' : 'el-icon-user'" /></span
                    ><span class="pendingChipName">{{ item.name }}</span
                    ><button type="button" aria-label="移除" :disabled="selectingMembers" @click="removeSelection(item)">×</button>
                  </span>
                </div>
                <div v-if="!blacklistMode" class="pendingRoleSeg" role="radiogroup" aria-label="本次授权权限">
                  <button
                    v-for="option in roleOptions"
                    :key="option.value"
                    type="button"
                    role="radio"
                    :aria-checked="String(role === option.value)"
                    :class="{ active: role === option.value }"
                    :disabled="option.disabled || selectingMembers"
                    :title="option.caption"
                    @click="role = option.value"
                  >{{ option.title }}</button>
                </div>
              </div>
              <div v-if="displayedDepartmentIds.length || adapter" class="pendingGrantBottom">
                <div class="applicationSettings pendingDeptOpts">
                  <template v-if="displayedDepartmentIds.length">
                    <el-checkbox v-model="autoSelectMembers" :disabled="selectingMembers"
                      >勾选部门时自动选中全部成员</el-checkbox
                    ><el-checkbox v-model="includeChildren" :disabled="selectingMembers"
                      >部门授权包含下属部门</el-checkbox
                  ></template
                  ><el-tooltip
                    v-if="adapter"
                    content="暂不可用：文件知识库尚未支持按部门或团队整体授权，保存时按所选成员逐人授权，部门后续新成员不会自动获得权限"
                    placement="top"
                    ><span class="adapterDisabledOption"
                      ><el-checkbox :value="false" disabled
                        >按部门/团队整体授权（暂不可用）</el-checkbox
                      ></span
                    ></el-tooltip
                  >
                </div>
                <span class="pendingGrantNote">{{ blacklistMode ? '点击右下角「加入黑名单」生效' : '点击右下角「保存授权」生效' }}</span>
              </div>
              <div v-else class="pendingGrantBottom pendingGrantBottomEnd">
                <span class="pendingGrantNote">{{ blacklistMode ? '点击右下角「加入黑名单」生效' : '点击右下角「保存授权」生效' }}</span>
              </div>
            </template>
          </section>
          <div v-if="blacklistMode && (!usePhoneLayout || mobilePermissionView === 'existing')" class="blacklistViewTabs" role="tablist" aria-label="查看范围成员">
            <button type="button" role="tab" :class="{ active: blacklistView === 'blocked' }" :aria-selected="String(blacklistView === 'blocked')" @click="blacklistView = 'blocked'">黑名单成员 {{ visibilityPolicy.blocked.length }}</button>
            <button type="button" role="tab" :class="{ active: blacklistView === 'granted' }" :aria-selected="String(blacklistView === 'granted')" @click="blacklistView = 'granted'">授权记录 {{ members.length }}</button>
          </div>
          <RoomBlacklistPanel
            v-if="blacklistMode && visibilityPolicy && (!usePhoneLayout || mobilePermissionView === 'existing')"
            v-show="blacklistView === 'blocked'"
            ref="blacklist"
            :policy="visibilityPolicy"
            :phone="usePhoneLayout"
            :busy="busy"
            :read-only="readOnly"
            :role-options="memberRoleSelectOptions"
            :role-of="blockedRole"
            hide-policy
            @remove="removeBlocked"
            @role="updateBlockedRole"
          />
          <section v-show="!blacklistMode || blacklistView === 'granted'" ref="existingSection" class="detailSection existingSection" :data-layout="(isFileDialog ? 0 : 1).toString() + (!usePhoneLayout && memberPageCount > 1 ? 1 : 0).toString()">
            <div v-if="!isFileDialog" class="detailTitle">
              <h3>已有权限</h3>
              <div class="existingMeta">
                <span class="memberCount">{{ filteredMembers.length }} 人</span>
                <el-select
                  v-model="pageSize"
                  class="memberPageSize"
                  size="mini"
                  aria-label="每页显示人数"
                >
                  <el-option :value="10" label="10 条/页" />
                  <el-option :value="20" label="20 条/页" />
                  <el-option :value="50" label="50 条/页" />
                </el-select>
              </div>
            </div>
            <label v-if="usePhoneLayout" class="phoneFilter">
              <span>{{ roleFilter ? roleLabel(roleFilter) : '全部成员' }}</span>
              <span>{{ filteredMembers.length }}</span><i class="el-icon-arrow-down" />
              <select v-model="roleFilter" aria-label="按权限筛选">
                <option v-for="f in roleFilters" :key="f.value" :value="f.value">{{ f.value ? f.label : '全部成员' }} · {{ f.count }}</option>
              </select>
            </label>
            <div v-else class="permissionFilters" role="tablist" aria-label="按权限筛选">
              <button v-for="filter in roleFilters" :key="filter.value" type="button"
                role="tab" :aria-selected="roleFilter === filter.value"
                :class="['permissionFilter', { active: roleFilter === filter.value }]"
                @click="roleFilter = filter.value"
              >{{ filter.label }} <span>{{ filter.count }}</span></button>
            </div>
            <div class="existingSearch">
              <el-input
                v-model.trim="memberQuery"
                size="mini"
                prefix-icon="el-icon-search"
                clearable
                :placeholder="usePhoneLayout ? '搜索成员' : '搜索已有权限成员'"
              />
            </div>
            <div ref="existingList" class="existingList">
              <div v-if="filteredMembers.length" class="existingHead">
                <span>对象</span><span>{{ isRoom && !readOnly ? '单独设置' : '权限' }}</span><span v-if="!readOnly">操作</span>
              </div>
              <div
                v-for="member in pagedMembers"
                :key="member.id"
                class="existingRow"
              >
                <el-avatar v-if="usePhoneLayout" :key="member.avatar" class="memberAvatar small" :size="46" :src="phoneAvatar(member)">{{ avatarText(member) }}</el-avatar><span v-else class="memberAvatar small">{{ avatarText(member) }}</span
                ><span class="existingIdentity"
                  ><strong>{{ member.name || member.id }} <svg v-if="usePhoneLayout && isOwnerRole(member.role)" width="16" height="15" viewBox="0 0 20 18" fill="#dca338" aria-label="所有者"><path d="M1 4l5 4 4-7 4 7 5-4-2 10H3zM3 15h14v2H3z"/></svg></strong
                  ><small v-if="blacklistMode && isBlacklisted(member)" class="blacklistedNote">已在黑名单，当前无法查看</small>
                  <small v-else-if="usePhoneLayout && isOwnerRole(member.role)">{{ showPhoneTransfer ? '所有者' : '' }}</small>
                  <small v-else-if="usePhoneLayout && isRoom">{{ memberSourceLabel(member) }}</small>
                  <small v-else-if="!usePhoneLayout || member.department">{{ member.department || '成员' }}<template v-if="memberSourceLabel(member)"> · {{ memberSourceLabel(member) }}</template></small></span
                ><span
                  v-if="isOwnerRole(member.role) || readOnly || (adapter && member.inheritedOnly)"
                  class="ownerRoleLabel"
                  ><button v-if="showPhoneTransfer && isOwnerRole(member.role)" class="phoneTransfer" type="button" @click="openTransferDialog(member)">转移所有权</button>
                  <template v-else>{{ roleLabel(member.role) }}</template></span
                ><button v-else-if="isMobileViewport" type="button" class="mobileMemberRole" :aria-label="`修改${member.name || member.id}的权限`" @click="mobileRoleMember = member">{{ roleLabel(editableMemberRole(member)) || '可查看' }} <i class="el-icon-arrow-down" /></button><el-select
                  v-else
                  size="mini"
                  popper-class="permissionRolePopper"
                  :class="['memberRoleSelect', String(member.role).toLowerCase()]"
                  :value="editableMemberRole(member)"
                  :aria-label="`修改${member.name || member.id}的权限`"
                  @change="updateRole(member, $event)"
                  ><el-option
                    v-for="option in memberRoleSelectOptions"
                    :key="option.value"
                    :label="option.label"
                    :value="option.value" :disabled="option.disabled"/></el-select
                ><template v-if="!usePhoneLayout && !readOnly && isOwnerRole(member.role)">
                  <button
                    v-if="canTransferOwnership"
                    class="transferBtn"
                    type="button"
                    @click="openTransferDialog(member)"
                  >
                    转移所有权
                  </button>
                  <span v-else class="ownerBadge">所有者</span>
                </template>
                <button
                  v-else-if="!usePhoneLayout && !readOnly"
                  class="removeBtn"
                  :disabled="isInheritedOnly(member)"
                  :title="isInheritedOnly(member) ? '该成员的权限来自继承，请到来源处调整' : kbVisibility ? '移除单独授权，恢复继承或默认权限' : member.folderRole ? '移除单独授权；文件夹继承权限仍保留' : '移除该成员对此文件的访问权限'"
                  :aria-label="`移除${member.name || member.id}的单独授权`"
                  type="button"
                  @click="remove(member)"
                >
                  移除单独授权
                </button>
              </div>
              <p v-if="!filteredMembers.length && !loading" class="existingEmpty">
                {{
                  memberQuery || roleFilter
                    ? '未找到匹配的已有权限成员'
                    : '暂未添加成员'
                }}
              </p>
            </div>
            <nav v-if="usePhoneLayout && memberPageCount > 1" class="phonePager" aria-label="成员翻页">
              <button type="button" aria-label="上一页" :disabled="page <= 1" @click="page--">
                <i class="el-icon-arrow-left" aria-hidden="true" />
              </button>
              <button
                v-for="number in phonePageNumbers"
                :key="number"
                type="button"
                :aria-label="'第 ' + number + ' 页'"
                :aria-current="page === number ? 'page' : null"
                @click="page = number"
              >{{ number }}</button>
              <button type="button" aria-label="下一页" :disabled="page >= memberPageCount" @click="page++">
                <i class="el-icon-arrow-right" aria-hidden="true" />
              </button>
            </nav>
            <el-pagination
              v-else-if="!usePhoneLayout && memberPageCount > 1"
              class="memberPager"
              small
              layout="prev, pager, next"
              :current-page.sync="page"
              :page-size="memberPageSize"
              :total="filteredMembers.length"
            />
          </section>
          </template>
        </aside>
      </div>
    </div>
    <el-drawer :visible="!!mobileRoleMember" direction="btt" size="auto" :with-header="false" append-to-body custom-class="mobileActionSheet" @close="mobileRoleMember = null">
      <header><strong>{{ mobileRoleMember && mobileRoleMember.name }} · 权限</strong><button aria-label="关闭权限选项" @click="mobileRoleMember = null"><i class="el-icon-close" /></button></header>
      <div v-if="usePhoneLayout && mobileRoleMember" class="phonePermissionActions">
        <p>选择权限后立即生效</p>
        <button v-for="option in memberRoleSelectOptions" :key="option.value" type="button"
          :disabled="option.disabled || busy" :aria-pressed="option.value === editableMemberRole(mobileRoleMember)"
          @click="updateRole(mobileRoleMember, option.value); mobileRoleMember = null">
          {{ option.label }} <i v-if="option.value === editableMemberRole(mobileRoleMember)" class="el-icon-check" />
        </button>
        <button v-if="!isInheritedOnly(mobileRoleMember)" class="phoneRemove" type="button" :disabled="busy" @click="confirmPhoneRemoval">移除单独授权</button>
      </div>
      <div v-else class="mobileActionGrid"><button v-for="option in memberRoleSelectOptions" :key="option.value" :disabled="option.disabled || busy" @click="updateRole(mobileRoleMember, option.value); mobileRoleMember = null">{{ option.label }}</button></div>
    </el-drawer>
    <el-dialog
      :visible.sync="transferVisible"
      append-to-body
      width="420px"
      title="转移所有权"
      custom-class="ownershipTransferDialog"
      :close-on-click-modal="false"
    >
      <p class="transferHint">
        将「{{ resourceName }}」的所有者权限转移给{{ isTeam ? '其他团队成员' : '其他企业成员' }}。转移后你将保留管理/编辑权限，但不再是所有者。
      </p>
      <el-input
        v-model="transferQuery"
        clearable
        prefix-icon="el-icon-search"
        :placeholder="isTeam ? '搜索团队成员姓名或账号' : '搜索企业成员姓名或账号'"
        style="margin-bottom: 12px"
        @input="searchTransferCandidates"
      />
      <el-select
        v-model="transferTargetId"
        :loading="transferSearching"
        clearable
        placeholder="选择新的所有者"
        style="width: 100%"
      >
        <el-option
          v-for="candidate in transferCandidates"
          :key="candidate.id"
          :label="candidate.name || candidate.id"
          :value="String(candidate.id)"
        >
          <span>{{ candidate.name || candidate.id }}</span>
          <small style="float: right; color: #909399">{{
            candidate.transferContact ? '企业成员' : roleLabel(candidate.role)
          }}</small>
        </el-option>
      </el-select>
      <el-button
        v-if="transferNextCursor"
        type="text"
        :loading="transferSearching"
        @click="loadTransferContacts(true)"
      >加载更多成员</el-button>
      <p v-if="isTeam" class="transferHint">只能转移给已加入团队的成员。</p>
      <span slot="footer">
        <el-button @click="transferVisible = false">取消</el-button>
        <el-button
          type="primary"
          :disabled="!transferTargetId"
          :loading="busy"
          @click="confirmTransferOwnership"
          >确认转移</el-button
        >
      </span>
    </el-dialog>
    <div v-if="usePhoneLayout && !readOnly && mobilePermissionView === 'add'" slot="footer" class="phoneGrant">
      <div class="phoneSummary">
        <button type="button" class="phoneSelected" :aria-expanded="phoneDetails" @click="phoneDetails = !phoneDetails">
          <span v-for="item in selectedEntities.slice(0, 2)" :key="item.key" class="phoneInitial">{{ avatarText(item) }}</span>
          已选 {{ selectionCount }}{{ displayedDepartmentIds.length ? ' 项' : ' 人' }}
          <i :class="phoneDetails ? 'el-icon-arrow-down' : 'el-icon-arrow-up'" />
        </button>
        <label v-if="!blacklistMode" class="phoneRole"><i class="el-icon-edit" />{{ roleLabel(role) }}<i class="el-icon-arrow-down" />
          <select v-model="role" aria-label="本次授权权限">
            <option v-for="option in roleOptions" :key="option.value" :value="option.value" :disabled="option.disabled">{{ option.title }}</option>
          </select>
        </label>
      </div>
      <button type="button" class="phoneConfirm" :disabled="grantDisabled" @click="grantSelected">
        {{ loadFailed ? '加载失败，请重新打开' : busy ? '正在保存…' : selectingMembers ? '正在选择…' : blacklistMode ? '加入黑名单' : '确认授权' }}
      </button>
    </div>
    <span v-if="!readOnly && !usePhoneLayout" slot="footer" class="permissionFooter">
      <span class="footerHint"><i class="el-icon-info" /> {{ footerHintText }}</span>
      <span>
        <el-button v-if="!embedded" @click="shown = false">取消</el-button>
        <el-button
          type="primary"
          :disabled="grantDisabled"
          :loading="busy"
          @click="grantSelected"
        >{{ busy ? '正在保存…' : blacklistMode ? '加入黑名单' : '保存授权' }}</el-button>
      </span>
    </span>
  </component>
</template>

<script>
import RoomBlacklistPanel from './RoomBlacklistPanel.vue'
import folderService from '@/services/folderService'
import mobileViewport from '@/utils/mobileViewport'
import shareService from '@/services/shareService'
import teamService from '@/services/teamService'
import { getCurrentUser } from '@/utils/auth'
export default {
  name: 'ShareFolderDialog',
  mixins: [mobileViewport],
  components: { RoomBlacklistPanel },
  props: {
    visible: Boolean,
    embedded: Boolean,
    readOnly: Boolean,
    folder: Object,
    room: Object,
    team: Object,
    resourceType: {
      type: String,
      default: 'folder',
      validator: value => ['folder', 'room', 'team'].includes(value)
    },
    // Optional data adapter for non-mind-map resources (File KB). null keeps the
    // folder/room/team service calls exactly as before.
    adapter: {
      type: Object,
      default: null
    }
  },
  data: () => ({
    mobilePermissionView: 'existing',
    phoneDetails: false,
    phoneDepartmentId: '',
    mobileRoleMember: null,
    members: [],
    visibility: null,
    visibilityPolicy: null,
    keepGrantSelection: false,
    grantFailed: false,
    accessTab: 'limits',
    blacklistView: 'blocked',
    openTreeRole: '',
    savingTreeRole: '',
    treeRoleDark: false,
    contactTotal: null,
    contacts: [],
    searchResults: [],
    departmentOptions: [],
    departmentTotals: {},
    loadedDepartmentIds: [],
    loadingDepartmentIds: [],
    departmentLoadTasks: {},
    query: '',
    memberQuery: '',
    searchTimer: null,
    searching: false,
    role: 'Editor',
    roleFilter: '',
    loadVersion: 0,
    loadFailed: false,
    loading: false,
    busy: false,
    kbVisibility: null,
    page: 1,
    pageSize: 10,
    expandedDepartments: [],
    selectedDepartmentIds: [],
    selectedEmptyDepartmentIds: [],
    selectedUserIds: [],
    explicitUserIds: [],
    selectingMembers: false,
    selectionVersion: 0,
    autoSelectMembers: true,
    includeChildren: true,
    transferVisible: false,
    transferTargetId: '',
    transferQuery: '',
    transferContacts: [],
    transferNextCursor: null,
    transferSearching: false,
    transferSearchTimer: null,
    transferSearchVersion: 0
  }),
  computed: {
    isFileDialog() {
      return !this.adapter && !this.embedded && (this.resourceType === 'folder' || this.isRoom)
    },
    usePhoneLayout() {
      return this.isMobileViewport && this.isFileDialog
    },
    showPhoneTransfer() {
      if (!this.usePhoneLayout || this.readOnly || !this.canTransferOwnership) return false
      const user = getCurrentUser() || {}
      return (user.superAdmin && user.adminViewMode === true) ||
        this.members.some(member => this.isOwnerRole(member.role) && this.isCurrentUserMember(member))
    },
    shown: {
      get() {
        return this.visible
      },
      set(value) {
        this.$emit('update:visible', value)
      }
    },
    isRoom() {
      return this.resourceType === 'room'
    },
    isTeam() {
      return this.resourceType === 'team'
    },
    resourceItem() {
      if (this.isTeam) return this.team
      return this.isRoom ? this.room : this.folder
    },
    resourceId() {
      const item = this.resourceItem || {}
      if (this.isRoom) return item.roomKey || item.id || ''
      return item.id || ''
    },
    resourceName() {
      const item = this.resourceItem || {}
      return item.title || item.name || ''
    },
    resourceLabel() {
      if (this.adapter) return this.adapter.label || '资源'
      if (this.isTeam) return '团队'
      return this.isRoom ? '脑图' : '文件夹'
    },
    resourceTitle() {
      return `${this.resourceLabel}权限`
    },
    resourceDescription() {
      if (this.adapter) return this.adapter.description || ''
      if (this.isTeam) return '权限应用于团队空间；其中的脑图分别授权'
      return ''
    },
    roleOptions() {
      if (this.adapter) return this.adapter.roleOptions
      if (this.isTeam) {
        return [
          { value: 'member', title: '成员', caption: '参与团队协作' },
          { value: 'admin', title: '管理员', caption: '管理成员与内容' }
        ]
      }
      return [
        { value: 'Viewer', title: '可查看', caption: '仅查看内容' },
        { value: 'Editor', title: '可编辑', caption: '查看并编辑' },
        { value: 'Manager', title: '可管理', caption: '管理成员权限', disabled: this.isFolderManager }
      ]
    },
    memberRoleSelectOptions() {
      return this.roleOptions.map(option => ({ ...option, label: option.title }))
    },
    defaultRole() {
      if (this.adapter) return this.adapter.defaultRole || 'Viewer'
      return this.isTeam ? 'member' : 'Editor'
    },
    isFolderManager() {
      return !this.adapter && !this.isRoom && !this.isTeam && this.members.some(member =>
        this.isCurrentUserMember(member) && String(member.role).toLowerCase() === 'manager') && !this.canTransferOwnership
    },
    memberByIdentity() {
      const map = new Map()
      this.members.forEach(member => {
        this.identityKeys(member).forEach(key => map.set(key, member))
      })
      return map
    },
    roleFilters() {
      const filters = this.isTeam
        ? [{ value: 'member', label: '成员' }, { value: 'admin', label: '管理员' }]
        : [{ value: 'viewer', label: '可查看' }, { value: 'editor', label: '可编辑' }, { value: 'manager', label: '可管理' }]
      return [{ value: '', label: '全部', count: this.members.length },
        ...filters.concat({ value: 'owner', label: '所有者' }).map(filter => ({
          ...filter, count: this.members.filter(member => String(member.role).toLowerCase() === filter.value).length
        }))]
    },
    departmentUserIds() {
      return new Set(this.selectedDepartmentIds.flatMap(id => this.memberIdsForDepartment(id)))
    },
    selectedMemberChanges() {
      const ids = new Set([...this.selectedUserIds, ...this.departmentUserIds])
      return Array.from(ids).map(id => ({ id, member: this.memberByIdentity.get(id) }))
        .filter(item => !item.member || !this.isOwnerRole(item.member.role))
    },
    selectionFullyLoaded() {
      return this.selectedDepartmentIds.every(id => this.departmentFullyLoaded(id))
    },
    grantDisabled() {
      if (this.readOnly || this.busy || this.loading || this.loadFailed || this.selectingMembers || !this.selectionCount) return true
      // A department selected without auto-selection may still need loading at save time.
      if (this.blacklistMode) {
        return this.selectionFullyLoaded && !this.pendingBlocks.length
      }
      return this.selectionFullyLoaded && !this.selectedMemberChanges.length
    },
    blockDisabled() {
      if (!this.blacklistMode || this.readOnly || this.busy || this.loading || this.loadFailed || this.selectingMembers || !this.selectionCount) return true
      return this.selectionFullyLoaded && !this.pendingBlocks.length
    },
    roleGrantDisabled() {
      if (this.readOnly || this.busy || this.loading || this.loadFailed || this.selectingMembers || !this.selectionCount) return true
      return this.selectionFullyLoaded && !this.selectedMemberChanges.some(item => this.needsRoleChange(item.member))
    },
    departmentMemberStates() {
      const selected = new Set(this.selectedUserIds)
      const emptySelected = new Set(this.selectedEmptyDepartmentIds)
      const states = {}
      for (const { id } of this.departmentOptions) {
        const ids = this.memberIdsForDepartment(id)
        const empty = this.emptyLeaves(id)
        const count = ids.filter(userId => selected.has(userId)).length +
          empty.filter(departmentId => emptySelected.has(departmentId)).length
        // A search can cache just one member of an otherwise unloaded branch.
        const all = count > 0 && count === ids.length + empty.length && this.departmentFullyLoaded(id)
        states[id] = { all, partial: count > 0 && !all }
      }
      return states
    },
    pendingChangeSummary() {
      const changes = this.selectedMemberChanges
      const changed = changes.filter(item => this.needsRoleChange(item.member))
      const existing = changed.filter(item => item.member).length
      const unchanged = changes.length - changed.length
      return `${changed.length - existing} 人新增、${existing} 人调整${unchanged ? `，${unchanged} 人无变更` : ''}${this.selectedDepartmentIds.length ? '（部门范围以保存时为准）' : ''}`
    },
    currentUserId() {
      const user = getCurrentUser() || {}
      return String(user.id || user.userId || '').trim()
    },
    filteredMembers() {
      const term = this.memberQuery.trim().toLowerCase()
      const members = this.members.filter(member => !this.roleFilter || String(member.role).toLowerCase() === this.roleFilter)
      if (!term) return members
      return members.filter(member =>
        [
          member.name,
          member.id,
          member.userId,
          member.wecomUserId,
          member.department,
          member.email,
          member.position
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(term)
      )
    },
    memberPageSize() {
      return this.isFileDialog ? 20 : this.pageSize
    },
    memberPageCount() {
      return Math.max(1, Math.ceil(this.filteredMembers.length / this.memberPageSize))
    },
    phonePageNumbers() {
      const count = Math.min(5, this.memberPageCount)
      const start = Math.max(1, Math.min(this.page - 2, this.memberPageCount - count + 1))
      return Array.from({ length: count }, (_, i) => start + i)
    },
    pagedMembers() {
      const start = (this.page - 1) * this.memberPageSize
      return this.filteredMembers.slice(start, start + this.memberPageSize)
    },
    transferCandidates() {
      const term = this.transferQuery.trim().toLowerCase()
      const candidates = new Map()
      const owners = new Set(this.members.filter(member => this.isOwnerRole(member.role))
        .map(member => String(member.id || member.userId || '')))
      const source = this.isTeam ? this.members : [
        ...this.members,
        ...this.transferContacts.map(contact => ({ ...contact, transferContact: true }))
      ]
      source.forEach(member => {
        const id = String(member.id || member.userId || '')
        if (!id || owners.has(id) || this.isCurrentUserMember(member)) return
        if (term && ![member.name, id, member.wecomUserId].some(value =>
          String(value || '').toLowerCase().includes(term))) return
        if (!candidates.has(id)) candidates.set(id, { ...member, id })
      })
      return Array.from(candidates.values())
    },
    blockedIds() {
      return new Set(this.visibilityPolicy ? this.visibilityPolicy.blocked.flatMap(person => this.identityKeys(person)) : [])
    },
    pendingBlocks() {
      return this.selectedMemberChanges.filter(({ id, member }) =>
        !this.blockedIds.has(id) && !this.identityKeys(member).some(key => this.blockedIds.has(key)) &&
        id !== this.currentUserId && !this.isCurrentUserMember(member))
    },
    pendingWhitelist() {
      return this.selectedMemberChanges.filter(item => this.needsRoleChange(item.member))
    },
    blacklistCount() {
      const policy = this.visibility || this.visibilityPolicy
      return policy && policy.blocked ? policy.blocked.length : 0
    },
    whitelistMembers() {
      const term = this.memberQuery.trim().toLowerCase()
      return this.members.filter(member => {
        if (this.isOwnerRole(member.role)) return false
        if (!term) return true
        return [member.name, member.id, member.userId, member.wecomUserId, member.department]
          .some(value => String(value || '').toLowerCase().includes(term))
      })
    },
    blockSummary() {
      if (!this.selectionFullyLoaded) return '保存时将加载所选部门成员，跳过所有者和已在黑名单中的成员。'
      return this.pendingBlocks.length ? `将加入黑名单 ${this.pendingBlocks.length} 人` : '没有可新增的成员'
    },
    permissionTitle() {
      return this.isRoom ? '脑图权限管理' : '文件夹权限管理'
    },
    whitelistMode() {
      return !!(this.visibilityPolicy && this.visibilityPolicy.enabled === false)
    },
    blacklistMode() {
      return this.canSetVisibility && !!this.visibilityPolicy && this.visibilityPolicy.enabled !== false
    },
    canSetVisibility() {
      if (this.adapter || this.readOnly || this.isTeam) return false
      if (!this.isRoom && this.resourceType !== 'folder') return false
      const user = getCurrentUser() || {}
      if (user.superAdmin && user.adminViewMode === true) return true
      return this.members.some(member => this.isOwnerRole(member.role) && this.isCurrentUserMember(member))
    },
    canTransferOwnership() {
      if (!this.currentUserId) return false
      const user = getCurrentUser() || {}
      // env 配置的超级管理员可接管离职员工遗留资源
      if (user.superAdmin) return true
      return this.members.some(
        member =>
          this.isOwnerRole(member.role) && this.isCurrentUserMember(member)
      )
    },
    departmentMap() {
      return this.departmentOptions.reduce((map, item) => {
        map[item.id] = item
        return map
      }, {})
    },
    childDepartmentMap() {
      return this.departmentOptions.reduce((map, item) => {
        const parent = item.parentId || '0'
        if (!map[parent]) map[parent] = []
        map[parent].push(item)
        return map
      }, {})
    },
    contactsByDepartment() {
      return this.contacts.reduce((map, contact) => {
        const ids = (contact.departmentIds && contact.departmentIds.length
          ? contact.departmentIds
          : [contact.departmentId || '0']
        ).map(String)
        ids.forEach(id => {
          if (!map[id]) map[id] = []
          if (
            !map[id].some(
              item =>
                String(item.userId || item.id) ===
                String(contact.userId || contact.id)
            )
          )
            map[id].push(contact)
        })
        return map
      }, {})
    },
    rootDepartments() {
      return this.departmentOptions.filter(item => !this.departmentMap[item.parentId] || item.parentId === '0')
    },
    phoneDepartment() {
      return this.departmentMap[this.phoneDepartmentId] || null
    },
    phonePath() {
      const path = []
      const seen = new Set()
      let current = this.phoneDepartment
      while (current && !seen.has(current.id)) {
        seen.add(current.id)
        path.unshift(current)
        current = this.departmentMap[current.parentId]
      }
      path.unshift({ id: '', name: '组织架构' })
      return path
    },
    treeExpandedIds() {
      return this.usePhoneLayout ? [] : this.expandedDepartments
    },
    activePhoneDepartmentId() {
      return this.usePhoneLayout && this.mobilePermissionView === 'add' && !this.query &&
        this.phoneDepartment ? this.phoneDepartment.id : ''
    },
    visibleRows() {
      const term = this.query.toLowerCase()
      if (term)
        return this.departmentOptions
          .filter(item => item.name.toLowerCase().includes(term))
          .map(item => ({
            ...item,
            type: 'department',
            key: `d-${item.id}`,
            level: 0,
            hasChildren: true
          }))
          .concat(
            this.searchResults.map(item => ({
              id: item.userId || item.id,
              name: item.name,
              contact: item,
              type: 'member',
              key: `search-${item.userId || item.id}`,
              level: 0
            }))
          )
      const rows = []
      const addDepartment = (department, level) => {
        rows.push({
          ...department,
          type: 'department',
          key: `d-${department.id}`,
          level,
          hasChildren: true
        })
        if (this.treeExpandedIds.includes(department.id)) addContents(department.id, level + 1)
      }
      const addContents = (id, level) => {
        const contacts = this.contactsByDepartment[id] || []
        contacts.forEach(contact =>
          rows.push({
            id: contact.userId || contact.id,
            name: contact.name,
            contact,
            type: 'member',
            key: `m-${contact.userId || contact.id}-${id}`,
            level
          })
        )
        const children = this.childDepartmentMap[id] || []
        children.slice().sort((a, b) => a.order - b.order)
          .forEach(child => addDepartment(child, level))
      }
      if (this.usePhoneLayout && this.phoneDepartment) addContents(this.phoneDepartment.id, 0)
      else this.rootDepartments.forEach(root => addDepartment(root, 0))
      return rows
    },
    displayedDepartmentIds() {
      // Empty branches selected through the member checkbox are UI selections only.
      const covered = new Set(this.selectedDepartmentIds.flatMap(id => this.descendantDepartmentIds(id)))
      return this.selectedDepartmentIds.concat(this.selectedEmptyDepartmentIds.filter(id => !covered.has(id)))
    },
    selectedEntities() {
      const departments = this.displayedDepartmentIds
        .map(id => this.departmentMap[id])
        .filter(Boolean)
        .map(item => ({
          key: `d-${item.id}`,
          id: item.id,
          type: 'department',
          name: item.name,
          caption: this.departmentSelectionCaption(item.id)
        }))
      const people = this.selectedUserIds
        .map(id =>
          this.contacts.find(item => String(item.userId || item.id) === id)
        )
        .filter(Boolean)
        .map(item => ({
          key: `m-${item.userId || item.id}`,
          id: String(item.userId || item.id),
          type: 'member',
          name: item.name,
          caption: item.department || item.position || '成员'
        }))
      return departments.concat(people)
    },
    selectionCount() {
      return this.displayedDepartmentIds.length + this.selectedUserIds.length
    },
    footerHintText() {
      if (this.loadFailed) return '加载失败，请关闭后重试'
      if (this.blacklistMode) {
        return this.selectionCount
          ? '保存后将已选 ' + this.selectionCount + ' 个对象加入黑名单，这些成员将无法查看'
          : '左侧名字后切换权限立即生效；勾选成员后可加入黑名单'
      }
      if (this.selectionCount) return '保存后将为已选 ' + this.selectionCount + ' 个对象授予「' + this.roleLabel(this.role) + '」权限'
      if (this.whitelistMode) return '当前为指定成员可见：只有已授权成员可以查看'
      if (this.isFolderManager) return '可管理人员可新增可查看、可编辑；可管理仍仅限所有者'
      return '在左侧勾选部门或成员后保存授权；列表中的权限修改即时生效'
    },
    selectionSummary() {
      const parts = []
      if (this.displayedDepartmentIds.length)
        parts.push(`${this.displayedDepartmentIds.length} 个部门`)
      if (this.selectedUserIds.length)
        parts.push(`${this.selectedUserIds.length} 位成员`)
      return parts.join('、')
    }
  },
  watch: {
    visible(value) {
      this.mobileRoleMember = null
      this.mobilePermissionView = 'existing'
      if (value) this.resetAndLoad()
      else { this.loadVersion += 1; clearTimeout(this.searchTimer) }
    },
    resourceId() {
      if (this.visible) this.resetAndLoad()
    },
    resourceType() {
      if (this.visible) this.resetAndLoad()
    },
    isMobileViewport(mobile) {
      if (!mobile && this.visible && this.contactTotal === null) this.loadContactTotal(this.loadVersion)
    },
    page() { this.resetMemberScroll() },
    roleFilter() { this.page = 1; this.resetMemberScroll() },
    activePhoneDepartmentId(id) {
      if (id) {
        this.loadDepartmentContacts(id)
        this.resetPhoneDirectory()
      }
    },
    query() {
      if (this.usePhoneLayout) this.resetPhoneDirectory()
      this.searchContacts()
    },
    memberQuery() {
      this.page = 1
      this.resetMemberScroll()
    },
    memberPageSize() {
      this.page = 1
      this.resetMemberScroll()
    },
    memberPageCount(max) {
      if (this.page > max) this.page = max
    },
    autoSelectMembers(value) {
      if (value && this.selectedDepartmentIds.length) this.syncDepartmentScope(this.includeChildren)
    },
    includeChildren(value, previous) {
      this.selectedEmptyDepartmentIds = this.selectedEmptyDepartmentIds.filter(id => this.isEmptyLeaf(id))
      if (this.selectedDepartmentIds.length) this.syncDepartmentScope(previous)
    }
  },
  beforeDestroy() {
    clearTimeout(this.searchTimer)
    clearTimeout(this.transferSearchTimer)
    this.transferSearchVersion += 1
    this.loadVersion += 1
  },
  mounted() {
    if (this.visible) this.resetAndLoad()
  },
  methods: {
    treeRowStyle(level) {
      if (this.usePhoneLayout) return { paddingLeft: 'min(' + level * 16 + 'px, 12%, 48px)' }
      if (this.isMobileViewport) return { paddingLeft: Math.min(10 + level * 14, 66) + 'px' }
      const indent = 10 + level * 18
      // Reserve space for the permission column even in deeply nested directories.
      return { paddingLeft: this.isFileDialog ? 'min(' + indent + 'px, 16%, 96px)' : indent + 'px' }
    },
    resetPhoneDirectory() {
      this.$nextTick(() => {
        const { phoneCrumbs, directoryList } = this.$refs
        if (directoryList) {
          directoryList.scrollTop = 0
        }
        if (phoneCrumbs) phoneCrumbs.scrollLeft = phoneCrumbs.scrollWidth
      })
    },
    openPhoneDepartment(id) {
      this.query = ''
      this.phoneDepartmentId = id
      this.phoneDetails = false
      this.resetPhoneDirectory()
      if (id) return this.loadDepartmentContacts(id)
    },
    phoneBack() {
      if (this.query) { this.query = ''; return }
      if (this.phonePath.length > 1) return this.openPhoneDepartment(this.phonePath[this.phonePath.length - 2].id)
      this.mobilePermissionView = 'existing'
    },
    onPhoneTreeClick(row, event) {
      if (!this.usePhoneLayout || this.selectingMembers || this.busy ||
          event.target.closest('button, label, input, .el-checkbox')) return
      if (row.type === 'department') return this.openPhoneDepartment(row.id)
      return this.toggleRow(row, !this.isRowSelected(row))
    },
    phoneAvatar(item) {
      const url = item.avatarUrl || item.avatar || ''
      return /^https?:\/\/|^\/[^/]/i.test(url) ? url : ''
    },
    cancelPhoneSelection() {
      this.clearSelection()
      this.query = ''
      this.role = this.defaultRole
      this.phoneDetails = false
      this.phoneDepartmentId = ''
      this.mobilePermissionView = 'existing'
    },
    resetMemberScroll() {
      if (this.isFileDialog && this.$refs.existingList) this.$refs.existingList.scrollTop = 0
    },
    async confirmPhoneRemoval() {
      const member = this.mobileRoleMember
      if (!member || this.readOnly || this.busy || this.isOwnerRole(member.role) || this.isInheritedOnly(member)) return
      const version = this.loadVersion
      this.mobileRoleMember = null
      try {
        await this.$confirm(`确认移除「${member.name || member.id}」的单独授权？`, '移除授权', {
          confirmButtonText: '确认移除', cancelButtonText: '取消', type: 'warning'
        })
      } catch (_) { return }
      if (version === this.loadVersion) return this.remove(member)
    },
    async loadContactTotal(version) {
      if (!this.isFileDialog || this.isMobileViewport || this.readOnly) return
      try {
        const total = await teamService.contactCount()
        if (version === this.loadVersion) this.contactTotal = total
      } catch (_) {
        // Keep the directory usable when the optional count is unavailable.
      }
    },
    async resetAndLoad() {
      const version = ++this.loadVersion
      this.phoneDetails = false
      this.phoneDepartmentId = ''
      this.loadFailed = false
      this.members = []
      this.visibility = null
      this.visibilityPolicy = null
      this.accessTab = 'limits',
      this.blacklistView = 'blocked'
      this.contactTotal = null
      this.departmentOptions = []
      this.roleFilter = ''
      this.query = ''
      this.memberQuery = ''
      this.page = 1
      this.clearSelection()
      this.contacts = []
      this.searchResults = []
      this.departmentTotals = {}
      this.loadedDepartmentIds = []
      this.loadingDepartmentIds = []
      this.departmentLoadTasks = {}
      this.expandedDepartments = []
      this.transferVisible = false
      this.transferTargetId = ''
      this.role = this.defaultRole
      this.loading = true
      try {
        this.loadContactTotal(version)
        const [departments] = await Promise.all([
          this.readOnly ? Promise.resolve([]) : teamService.listDepartments(),
          this.loadMembers()
        ])
        if (version !== this.loadVersion) return
        this.departmentOptions = departments
        if (!this.usePhoneLayout && !this.expandedDepartments.length && this.rootDepartments.length) {
          // 打开时默认展开根部门，直接看到一级部门
          this.expandedDepartments = this.rootDepartments.map(item => item.id)
          this.expandedDepartments.forEach(id => { this.loadDepartmentContacts(id) })
        }
        this.role = this.defaultRole
        if (this.canSetVisibility) {
          try {
            const policy = await this.loadViewingPolicy()
            if (version === this.loadVersion) this.visibilityPolicy = policy
          } catch (_) {
            // Permission grants still work if the viewing policy cannot be loaded.
          }
        }
      } catch (error) {
        if (version !== this.loadVersion) return
        this.loadFailed = true
        if (!this.adapter && this.resourceType === 'folder' && error.statusCode === 403) {
          this.shown = false
          this.$emit('changed')
        }
        this.$message.error(error.message || '加载权限数据失败')
      } finally {
        if (version === this.loadVersion) this.loading = false
      }
    },
    cacheContacts(items) {
      const map = new Map(
        this.contacts.map(item => [String(item.userId || item.id), item])
      )
      items.forEach(item => map.set(String(item.userId || item.id), item))
      this.contacts = Array.from(map.values())
      if (this.adapter && typeof this.adapter.noteContacts === 'function') this.adapter.noteContacts(items)
    },
    async loadDepartmentContacts(id) {
      id = String(id)
      const version = this.loadVersion
      if (this.loadedDepartmentIds.includes(id)) return true
      if (this.departmentLoadTasks[id]) return this.departmentLoadTasks[id]
      this.loadingDepartmentIds = this.loadingDepartmentIds.concat(id)
      const task = (async () => {
        try {
          const items = []
          let offset = 0
          let total = 0
          let nextCursor = null
          const limit = 100
          while (offset < 1000) {
            const result = await teamService.listContacts({
              departmentId: id,
              limit,
              offset,
              cursor: nextCursor
            })
            items.push(...result.list)
            const reportedTotal = Number(result.total)
            total = reportedTotal > 0 ? reportedTotal : items.length
            nextCursor = result.nextCursor
            offset += result.list.length
            if (
              !result.list.length ||
              (!nextCursor && result.list.length < limit) ||
              (reportedTotal > 0 && offset >= reportedTotal)
            )
              break
          }
          if (version !== this.loadVersion) return false
          this.cacheContacts(items)
          this.$set(this.departmentTotals, id, total)
          this.loadedDepartmentIds = this.loadedDepartmentIds.concat(id)
          return true
        } catch (error) {
          if (version === this.loadVersion) this.$message.error(error.message || '加载部门成员失败')
          return false
        } finally {
          if (version === this.loadVersion) this.loadingDepartmentIds = this.loadingDepartmentIds.filter(
            item => item !== id
          )
        }
      })()
      this.$set(this.departmentLoadTasks, id, task)
      try {
        return await task
      } finally {
        if (version === this.loadVersion) this.$delete(this.departmentLoadTasks, id)
      }
    },
    searchContacts() {
      clearTimeout(this.searchTimer)
      const term = this.query.trim()
      const version = this.loadVersion
      this.searchResults = []
      if (!term) {
        this.searchResults = []
        this.searching = false
        return
      }
      this.searching = true
      this.searchTimer = setTimeout(async () => {
        try {
          const result = await teamService.listContacts({
            search: term,
            limit: 100
          })
          if (version === this.loadVersion && this.query.trim() === term) {
            this.searchResults = result.list
            this.cacheContacts(result.list)
          }
        } catch (error) {
          if (version === this.loadVersion && this.query.trim() === term)
            this.$message.error(error.message || '搜索成员失败')
        } finally {
          if (version === this.loadVersion && this.query.trim() === term) this.searching = false
        }
      }, 250)
    },
    async toggleDepartment(id) {
      if (this.expandedDepartments.includes(id)) {
        this.expandedDepartments = this.expandedDepartments.filter(
          item => item !== id
        )
        return
      }
      this.expandedDepartments = this.expandedDepartments.concat(id)
      await this.loadDepartmentContacts(id)
    },
    collapseAllDepartments() {
      this.expandedDepartments = []
    },
    descendantDepartmentIds(id, includeChildren = this.includeChildren) {
      const ids = [String(id)]
      if (!includeChildren) return ids
      for (let index = 0; index < ids.length; index += 1)
        (this.childDepartmentMap[ids[index]] || []).forEach(item => {
          if (!ids.includes(item.id)) ids.push(item.id)
        })
      return ids
    },
    async syncDepartmentScope(previous) {
      const departments = this.selectedDepartmentIds.slice()
      const previousUsers = new Set(departments.flatMap(id => this.memberIdsForDepartment(id, previous)))
      if (!this.autoSelectMembers && (!previousUsers.size ||
        !Array.from(previousUsers).every(id => this.selectedUserIds.includes(id)))) return
      const loaded = await this.loadSelection(departments)
      if (loaded === false) {
        // Roll back a failed scope change before it can expand a saved grant.
        if (previous !== this.includeChildren) this.includeChildren = previous
        else this.autoSelectMembers = false
      }
      if (!loaded) return
      const oldScope = new Set(departments.flatMap(id => this.descendantDepartmentIds(id, previous)))
      const retained = this.selectedEmptyDepartmentIds.filter(id => !oldScope.has(id))
      const nextEmpty = departments.flatMap(id => this.emptyLeaves(id))
      this.selectedEmptyDepartmentIds = Array.from(new Set(retained.concat(nextEmpty)))
      const nextUsers = Array.from(this.departmentUserIds)
      this.selectedUserIds = Array.from(new Set(this.selectedUserIds.filter(id =>
        !previousUsers.has(id) || this.explicitUserIds.includes(id)
      ).concat(nextUsers)))
    },
    async loadSelection(departments) {
      const version = ++this.selectionVersion
      const dialog = this.loadVersion
      this.selectingMembers = true
      try {
        const loaded = await Promise.all(departments.map(id => this.ensureDepartmentTreeLoaded(id)))
        if (version !== this.selectionVersion || dialog !== this.loadVersion) return null
        if (!loaded.every(Boolean)) return false
        if (!departments.every(id => this.departmentFullyLoaded(id))) {
          this.$message.warning('成员列表不完整，无法全选')
          return false
        }
        return true
      } finally {
        if (version === this.selectionVersion) this.selectingMembers = false
      }
    },
    async ensureDepartmentTreeLoaded(id) {
      const ids = this.descendantDepartmentIds(id)
      const results = await Promise.all(
        ids.map(departmentId => this.loadDepartmentContacts(departmentId))
      )
      return results.every(result => result !== false)
    },
    departmentFullyLoaded(id) {
      return this.descendantDepartmentIds(id).every(departmentId =>
        this.loadedDepartmentIds.includes(departmentId) &&
        (this.contactsByDepartment[departmentId] || []).length >= (this.departmentTotals[departmentId] || 0)
      )
    },
    memberIdsForDepartment(id, includeChildren = this.includeChildren) {
      const members = new Set()
      for (const departmentId of this.descendantDepartmentIds(id, includeChildren)) {
        for (const contact of this.contactsByDepartment[departmentId] || []) {
          if (!this.isOwnerMember(contact)) members.add(String(contact.userId || contact.id))
        }
      }
      return Array.from(members)
    },
    // Empty leaves have no user ID to represent their checkbox. A department
    // with children derives its state from those children and its own people.
    isEmptyLeaf(id) {
      return (!this.includeChildren || !(this.childDepartmentMap[id] || []).length) &&
        this.loadedDepartmentIds.includes(id) && this.departmentTotals[id] === 0 &&
        !(this.contactsByDepartment[id] || []).length
    },
    emptyLeaves(id) {
      return this.descendantDepartmentIds(id).filter(this.isEmptyLeaf)
    },
    departmentCountLabel(id) {
      const key = String(id)
      if (this.loadingDepartmentIds.includes(key)) return '加载中…'
      if (Object.prototype.hasOwnProperty.call(this.departmentTotals, key))
        return this.departmentTotals[key] > 0
          ? `${this.departmentTotals[key]} 位成员`
          : '暂无成员'
      return '展开加载成员'
    },
    areDepartmentMembersSelected(id) {
      const state = this.departmentMemberStates[id]
      return !!state && state.all
    },
    isDepartmentPartial(id) {
      const state = this.departmentMemberStates[id]
      return !!state && state.partial
    },
    excludeMembers(ids, empty = []) {
      // Keep unaffected people as individual grants. A remaining department
      // grant covering an excluded person would add them again on save.
      const excluded = new Set(ids)
      const excludedEmpty = new Set(empty)
      this.selectedDepartmentIds = this.selectedDepartmentIds.filter(id =>
        !this.memberIdsForDepartment(id).some(userId => excluded.has(userId)) &&
        (!excludedEmpty.size || !this.emptyLeaves(id).some(key => excludedEmpty.has(key)))
      )
      this.selectedEmptyDepartmentIds = this.selectedEmptyDepartmentIds.filter(id => !excludedEmpty.has(id))
      this.selectedUserIds = this.selectedUserIds.filter(id => !excluded.has(id))
      this.explicitUserIds = this.explicitUserIds.filter(id => !excluded.has(id))
    },
    async toggleDepartmentMembers(id, checked) {
      if (!await this.loadSelection([id])) return false
      const ids = this.memberIdsForDepartment(id)
      const empty = this.emptyLeaves(id)
      if (checked && !ids.length && !empty.length) {
        this.$message.warning('该部门暂无可选成员')
        return false
      }
      if (checked) {
        this.selectedUserIds = Array.from(new Set(this.selectedUserIds.concat(ids)))
        this.selectedEmptyDepartmentIds = Array.from(new Set(this.selectedEmptyDepartmentIds.concat(empty)))
      } else this.excludeMembers(ids, empty)
      return true
    },
    async toggleRow(row, checked) {
      const id = String(row.id)
      if (row.type === 'department') {
        if (this.autoSelectMembers && !await this.toggleDepartmentMembers(id, checked)) return
        this.selectedDepartmentIds = checked
          ? Array.from(new Set(this.selectedDepartmentIds.concat(id)))
          : this.selectedDepartmentIds.filter(item => item !== id)
        if (!checked && !this.autoSelectMembers) {
          this.selectedEmptyDepartmentIds = this.selectedEmptyDepartmentIds.filter(item => item !== id)
        }
        return
      }
      if (this.isOwnerMember(row.contact)) return
      if (!checked) return this.excludeMembers([id])
      this.explicitUserIds = Array.from(new Set(this.explicitUserIds.concat(id)))
      this.selectedUserIds = Array.from(new Set(this.selectedUserIds.concat(id)))
    },
    isRowSelected(row) {
      if (row.type === 'member') return this.selectedUserIds.includes(String(row.id))
      // A derived check must not create an extra department grant.
      return this.autoSelectMembers
        ? this.areDepartmentMembersSelected(row.id)
        : this.selectedDepartmentIds.includes(String(row.id))
    },
    inheritedByDepartment(row) {
      return this.autoSelectMembers && this.departmentUserIds.has(String(row.id))
    },
    departmentSelectionCaption(id) {
      const count = this.departmentTotals[String(id)]
      return `${count == null ? '成员按需加载' : `${count} 位成员`}${
        this.includeChildren ? '，含下属部门' : ''
      }`
    },
    clearSelection() {
      this.selectionVersion += 1
      this.selectingMembers = false
      this.selectedDepartmentIds = []
      this.selectedEmptyDepartmentIds = []
      this.selectedUserIds = []
      this.explicitUserIds = []
    },
    removeSelection(item) {
      if (item.type === 'department')
        this.toggleRow({ type: 'department', id: item.id }, false)
      else
        this.toggleRow({ type: 'member', id: item.id, contact: this.contacts.find(contact => String(contact.userId || contact.id) === item.id) }, false)
    },
    identityKeys(item) {
      return [item && item.id, item && item.userId, item && item.wecomUserId].filter(Boolean).map(String)
    },
    existingMember(contact) {
      return this.identityKeys(contact).map(id => this.memberByIdentity.get(id)).find(Boolean)
    },
    isOwnerMember(contact) {
      const member = this.existingMember(contact)
      return member && this.isOwnerRole(member.role)
    },
    rowPermission(row) {
      if (this.blacklistMode && row.type === 'member' && this.identityKeys(row.contact).some(id => this.blockedIds.has(id))) {
        return { label: '已在黑名单', tone: 'blocked' }
      }
      if (row.type === 'member') {
        const member = this.existingMember(row.contact)
        return member ? { label: this.roleLabel(member.role), tone: String(member.role).toLowerCase() } : null
      }
      const allContacts = this.contactsByDepartment[row.id] || []
      const contacts = allContacts.filter(contact => !this.isOwnerMember(contact))
      const authorized = contacts.map(contact => this.existingMember(contact)).filter(Boolean)
      if (!authorized.length) return null
      const roles = new Set(authorized.map(member => String(member.role).toLowerCase()))
      // Department grants are expanded into member grants by the server. Never
      // present a partially loaded department as if it had its own ACL record.
      const complete = this.loadedDepartmentIds.includes(String(row.id)) && allContacts.length >= (this.departmentTotals[row.id] || 0)
      return complete && authorized.length === contacts.length && roles.size === 1
        ? { label: `全员${this.roleLabel(authorized[0].role)}`, tone: Array.from(roles)[0] }
        : { label: `${roles.size > 1 ? '混合权限 · ' : ''}${authorized.length} 人已授权`, tone: 'mixed' }
    },
    inspectRowPermission(row) {
      if (this.blacklistMode && row.type === 'member' && this.identityKeys(row.contact).some(id => this.blockedIds.has(id))) {
        this.mobilePermissionView = 'existing'
        this.blacklistView = 'blocked'
        if (this.$refs.blacklist) this.$refs.blacklist.query = row.name
        return
      }
      if (this.blacklistMode) this.blacklistView = 'granted'
      this.mobilePermissionView = 'existing'
      this.memberQuery = row.type === 'member' ? row.name : ''
      this.roleFilter = ''
      this.$nextTick(() => this.$refs.existingSection.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    },
    roleSelectValue(raw) {
      const value = String(raw || '').trim().toLowerCase()
      if (!value) return ''
      if (value === 'viewer') return 'Viewer'
      if (value === 'editor') return 'Editor'
      if (value === 'manager') return 'Manager'
      if (value === 'owner') return 'Owner'
      return ''
    },
    editableMemberRole(member) {
      if (this.isRoom) {
        // Per-file setting first (override model), then the legacy direct grant.
        const current = member.aclV2 ? member.overrideRole : member.directRole
        return this.roleSelectValue(current || member.role) || 'Viewer'
      }
      const role = member.role
      const option = this.roleOptions.find(item => String(item.value).toLowerCase() === String(role).toLowerCase())
      return option ? option.value : role
    },
    isInheritedOnly(member) {
      if (this.adapter) return !!(member && member.inheritedOnly)
      return this.isRoom && !!(member.folderRole || member.teamRole) &&
        !(member.aclV2 ? member.overrideRole : member.directRole) && !this.isOwnerRole(member.role)
    },
    memberSourceLabel(member) {
      if (this.adapter) return (member && member.sourceLabel) || ''
      if (!this.isRoom) return ''
      if (this.isOwnerRole(member.role)) return '所有者'
      if (this.isInheritedOnly(member)) return member.folderRole ? '继承自文件夹' : '继承自团队'
      return member.folderRole ? '本图单独授权 · 同时继承文件夹权限' : '本图单独授权'
    },
    needsRoleChange(member) {
      if (!member) return true
      if (this.isOwnerRole(member.role)) return false
      if (this.isTeam && this.role === 'member') return false
      const existing = this.isRoom ? this.editableMemberRole(member) : member.role
      return String(existing || '').toLowerCase() !== String(this.role).toLowerCase()
    },
    avatarText(item) {
      return String((item && item.name) || '企').slice(0, 1)
    },
    isOwnerRole(role) {
      return String(role || '').toLowerCase() === 'owner'
    },
    isCurrentUserMember(member) {
      const me = this.currentUserId
      if (!me || !member) return false
      return [member.id, member.userId, member.wecomUserId]
        .filter(Boolean)
        .map(String)
        .includes(me)
    },
    roleLabel(role) {
      return (
        {
          Viewer: '可查看',
          Editor: '可编辑',
          Manager: '可管理',
          member: '成员',
          admin: '管理员',
          owner: '所有者',
          Member: '成员',
          Admin: '管理员',
          Owner: '所有者',
          viewer: '可查看', editor: '可编辑', manager: '可管理'
        }[role] || (this.isTeam ? '成员' : '可查看')
      )
    },
    openTransferDialog(member) {
      this.transferQuery = ''
      this.transferContacts = []
      this.transferNextCursor = null
      this.transferSearchVersion += 1
      clearTimeout(this.transferSearchTimer)
      if (this.isTeam && !this.transferCandidates.length) {
        this.$message.warning('请先添加其他成员，再转移所有权')
        return
      }
      this.transferTargetId =
        member && !this.isOwnerRole(member.role)
          ? String(member.id || member.userId || '')
          : ''
      this.transferVisible = true
      if (!this.isTeam) this.loadTransferContacts()
    },
    searchTransferCandidates() {
      clearTimeout(this.transferSearchTimer)
      this.transferSearchVersion += 1
      this.transferContacts = []
      this.transferNextCursor = null
      this.transferSearching = false
      if (this.isTeam) return
      this.transferSearchTimer = setTimeout(() => this.loadTransferContacts(), 250)
    },
    async loadTransferContacts(append = false) {
      if (append && (!this.transferNextCursor || this.transferSearching)) return
      const version = ++this.transferSearchVersion
      const resourceId = this.resourceId
      this.transferSearching = true
      try {
        const result = await teamService.listContacts({
          search: this.transferQuery.trim(),
          limit: 100,
          offset: append ? Number(this.transferNextCursor) : 0
        })
        if (version !== this.transferSearchVersion || resourceId !== this.resourceId || !this.transferVisible) return
        this.transferContacts = append ? [...this.transferContacts, ...result.list] : result.list
        this.transferNextCursor = result.nextCursor
      } catch (error) {
        if (version === this.transferSearchVersion && this.transferVisible)
          this.$message.error(error.message || '搜索成员失败')
      } finally {
        if (version === this.transferSearchVersion) this.transferSearching = false
      }
    },
    async confirmTransferOwnership() {
      if (this.readOnly || !this.transferTargetId) return
      const version = this.loadVersion
      const resourceId = this.resourceId
      this.busy = true
      try {
        let members
        if (this.adapter) {
          members = await this.adapter.transferOwnership(this.transferTargetId)
        } else if (this.isTeam) {
          members = await teamService.transferOwnership(
            resourceId,
            this.transferTargetId
          )
        } else if (this.isRoom) {
          members = await shareService.transferOwnership(
            resourceId,
            this.transferTargetId
          )
        } else {
          members = await folderService.transferOwnership(
            resourceId,
            this.transferTargetId
          )
        }
        if (version !== this.loadVersion) return
        this.members = members
        this.transferVisible = false
        this.transferTargetId = ''
        this.$emit('changed')
        this.$message.success(`${this.resourceLabel}所有权已转移`)
      } catch (error) {
        if (version === this.loadVersion) this.$message.error(error.message || '转移所有权失败')
      } finally {
        this.busy = false
      }
    },
    async grantSelected() {
      if (this.grantDisabled && !this.keepGrantSelection) return
      if (this.blacklistMode && !this.keepGrantSelection) return this.saveBlacklistGrant()
      if (this.selectionFullyLoaded && !this.selectedMemberChanges.some(item => this.needsRoleChange(item.member))) {
        this.$message.info('所选成员权限未变化，无需保存')
        return
      }
      const version = this.loadVersion
      this.busy = true
      try {
        let result
        if (this.adapter) result = await this.grantAdapterSelection()
        else if (this.isTeam) result = await this.grantTeamSelection()
        else if (this.isRoom) result = await this.grantRoomSelection()
        else result = await this.grantFolderSelection()
        if (version !== this.loadVersion) return
        await this.loadMembers()
        if (version !== this.loadVersion) return
        if (!this.keepGrantSelection) this.clearSelection()
        if (this.usePhoneLayout && !this.keepGrantSelection) {
          this.mobilePermissionView = 'existing'
          this.phoneDetails = false
          this.phoneDepartmentId = ''
          this.query = ''
          this.roleFilter = ''
          this.memberQuery = ''
          this.page = 1
        }
        this.$emit('changed')
        if (result && result.changed === 0) this.$message.info('所选成员权限已一致，无需变更')
        else this.$message.success(`${this.resourceLabel}权限已更新`)
      } catch (error) {
        if (version !== this.loadVersion) return
        try {
          await this.loadMembers()
        } catch (_) {
          // Keep the original authorization error as the actionable message.
        }
        this.$message.error(error.message || '授权失败，请稍后重试')
        this.grantFailed = true
      } finally {
        this.busy = false
      }
    },
    async grantFolderSelection() {
      return folderService.bulkSetMembers(this.resourceId, {
        departmentIds: this.selectedDepartmentIds.filter(id =>
          !this.departmentFullyLoaded(id) || this.memberIdsForDepartment(id).length
        ),
        userIds: this.selectedUserIds.filter(id => this.needsRoleChange(this.memberByIdentity.get(id))),
        includeChildren: this.includeChildren,
        role: this.role.toLowerCase(),
        onlyChanges: true
      }, { includeSummary: true })
    },
    // Same expansion as rooms: departments become per-user grants through the adapter.
    async grantAdapterSelection() {
      const version = this.loadVersion
      const role = this.role
      const departmentIds = Array.from(new Set(this.selectedDepartmentIds.reduce(
        (all, id) => all.concat(this.descendantDepartmentIds(id)), [])))
      const loadResults = await Promise.all(departmentIds.map(id => this.loadDepartmentContacts(id)))
      if (loadResults.some(result => result === false)) throw new Error('部分部门成员加载失败，请重试后再授权')
      if (version !== this.loadVersion) throw new Error('授权对象已切换，请重新选择')
      const departmentUsers = this.selectedDepartmentIds.reduce(
        (all, id) => all.concat(this.memberIdsForDepartment(id)), [])
      const ownerIds = new Set(this.members.filter(member => this.isOwnerRole(member.role))
        .map(member => String(member.id || member.userId)))
      const selectedIds = Array.from(new Set(this.selectedUserIds.concat(departmentUsers).map(String)))
      const userIds = selectedIds.filter(id => !ownerIds.has(id) && this.needsRoleChange(this.memberByIdentity.get(id)))
      if (!userIds.length) {
        if (selectedIds.length) return { changed: 0 }
        throw new Error('所选部门暂无可授权成员')
      }
      for (let index = 0; index < userIds.length; index += 5) {
        if (version !== this.loadVersion) throw new Error('授权对象已切换，请重新选择')
        await Promise.all(userIds.slice(index, index + 5).map(id => this.adapter.grant(id, role)))
      }
      return { changed: userIds.length }
    },
    async loadSelectedDepartments(version) {
      const departmentIds = Array.from(
        new Set(
          this.selectedDepartmentIds.reduce(
            (all, id) => all.concat(this.descendantDepartmentIds(id)),
            []
          )
        )
      )
      const loadResults = await Promise.all(
        departmentIds.map(id => this.loadDepartmentContacts(id))
      )
      if (loadResults.some(result => result === false))
        throw new Error('部分部门成员加载失败，请重试')
      if (version !== this.loadVersion) throw new Error('操作对象已切换，请重新选择')
    },
    async grantRoomSelection() {
      const resourceId = this.resourceId
      const version = this.loadVersion
      const role = this.role
      await this.loadSelectedDepartments(version)
      const departmentUsers = this.selectedDepartmentIds.reduce(
        (all, id) => all.concat(this.memberIdsForDepartment(id)),
        []
      )
      const ownerIds = new Set(
        this.members
          .filter(member => String(member.role).toLowerCase() === 'owner')
          .map(member => String(member.id || member.userId))
      )
      const selectedIds = Array.from(
        new Set(this.selectedUserIds.concat(departmentUsers).map(String))
      )
      const userIds = selectedIds.filter(id => !ownerIds.has(id) && this.needsRoleChange(this.memberByIdentity.get(id)))
      if (!userIds.length) {
        if (selectedIds.length) return { changed: 0 }
        throw new Error('所选部门暂无可授权成员')
      }
      for (let index = 0; index < userIds.length; index += 5) {
        if (version !== this.loadVersion) throw new Error('授权对象已切换，请重新选择')
        await Promise.all(
          userIds
            .slice(index, index + 5)
            .map(id =>
              shareService.addMember(resourceId, id, role)
            )
        )
      }
      return { changed: userIds.length }
    },
    async grantTeamSelection() {
      const version = this.loadVersion
      const resourceId = this.resourceId
      const role = this.role
      const departmentIds = Array.from(
        new Set(
          this.selectedDepartmentIds.reduce(
            (all, id) => all.concat(this.descendantDepartmentIds(id)),
            []
          )
        )
      )
      const loadResults = await Promise.all(
        departmentIds.map(id => this.loadDepartmentContacts(id))
      )
      if (loadResults.some(result => result === false))
        throw new Error('部分部门成员加载失败，请重试后再授权')
      if (version !== this.loadVersion) throw new Error('授权对象已切换，请重新选择')

      const departmentUsers = this.selectedDepartmentIds.reduce(
        (all, id) => all.concat(this.memberIdsForDepartment(id)),
        []
      )
      const ownerIds = new Set(
        this.members
          .filter(member => this.isOwnerRole(member.role || member.teamRole))
          .map(member =>
            String(member.wecomUserId || member.userId || member.id)
          )
      )
      const selectedIds = Array.from(
        new Set(this.selectedUserIds.concat(departmentUsers).map(String))
      )
      const userIds = selectedIds.filter(id => !ownerIds.has(id))
      if (!userIds.length) {
        if (selectedIds.length)
          throw new Error('所选成员已是团队所有者，无需重复授权')
        throw new Error('所选部门暂无可授权成员')
      }

      const existingByWecom = new Map(
        this.members.map(member => [
          String(member.wecomUserId || member.userId || member.id),
          member
        ])
      )
      const toAdd = userIds.filter(id => !existingByWecom.has(id))
      if (toAdd.length) await teamService.addMembers(resourceId, toAdd)

      if (role === 'admin') {
        if (version !== this.loadVersion) return
        await this.loadMembers()
        const refreshed = new Map(
          this.members.map(member => [
            String(member.wecomUserId || member.userId || member.id),
            member
          ])
        )
        for (const id of userIds) {
          if (version !== this.loadVersion) return
          const member = refreshed.get(id)
          if (!member || this.isOwnerRole(member.role || member.teamRole))
            continue
          if (String(member.role || member.teamRole).toLowerCase() === 'admin')
            continue
          await teamService.updateMemberRole(
            resourceId,
            member.id,
            'admin'
          )
        }
      }
    },
    loadViewingPolicy(policy) {
      return this.isRoom
        ? shareService.viewingPolicy(this.resourceId, policy)
        : folderService.viewingPolicy(this.resourceId, policy)
    },
    setWhitelistMode(enabled) {
      const message = enabled
        ? '开启白名单后，只有已授权成员可以查看。'
        : '关闭白名单后恢复黑名单模式：企业成员默认可编辑，黑名单成员除外。'
      return this.confirmBlacklistChange(message, 'toggle', !enabled)
    },
    removeBlocked(person) {
      return this.confirmBlacklistChange(`确认将「${person.name || person.id}」移出黑名单？移出后将恢复单独设置的权限；未单独设置时默认可编辑。`, 'remove', person.id)
    },
    blockedRole(person) {
      const member = this.identityKeys(person).map(id => this.memberByIdentity.get(id)).find(Boolean)
      if (member && this.isOwnerRole(member.role)) return 'Owner'
      return member ? this.editableMemberRole(member) : 'Editor'
    },
    updateBlockedRole(person, role) {
      const member = this.identityKeys(person).map(id => this.memberByIdentity.get(id)).find(Boolean)
      if (member && this.isOwnerRole(member.role)) return
      return this.updateRole(member || {
        id: person.id,
        userId: person.wecomUserId || person.id,
        name: person.name,
        role: 'Editor'
      }, role)
    },
    async saveBlacklistGrant() {
      // In blacklist mode the checked members are only blocked.
      // Roles are granted separately through the inline dropdowns.
      this.blacklistView = 'blocked'
      return this.updateBlacklist('add')
    },
    isBlacklisted(contact) {
      return !!contact && this.identityKeys(contact).some(id => this.blockedIds.has(id))
    },
    showTreeRoleSelect(row) {
      if (!this.blacklistMode || this.readOnly || row.type !== 'member') return false
      return !this.isOwnerMember(row.contact) && !this.isBlacklisted(row.contact)
    },
    treeRoleValue(row) {
      const member = this.existingMember(row.contact)
      return member ? this.editableMemberRole(member) : ''
    },
    setTreeRoleMenu(row, visible) {
      if (visible) {
        this.openTreeRole = row.key;
        this.treeRoleDark = !!(this.$el && this.$el.closest && this.$el.closest('body.isDark, .productShell--dark')) ||
          document.body.classList.contains('isDark');
      } else if (this.openTreeRole === row.key) this.openTreeRole = '';
    },
    async chooseTreeRole(row, value) {
      this.openTreeRole = '';
      if (!value || value === (this.treeRoleValue(row) || 'Editor')) return;
      if (!this.showTreeRoleSelect(row) || this.busy || this.loading || this.loadFailed || this.selectingMembers) return;
      this.savingTreeRole = row.key;
      try {
        await this.changeTreeRole(row, { target: { value } });
      } finally {
        if (this.savingTreeRole === row.key) this.savingTreeRole = '';
      }
    },
    async changeTreeRole(row, event) {
      const select = event && event.target
      const next = select ? select.value : ''
      const restore = () => { if (select) select.value = this.treeRoleValue(row) }
      const option = this.memberRoleSelectOptions.find(item => item.value === next)
      if (!this.showTreeRoleSelect(row) || !option || option.disabled ||
          this.busy || this.loading || this.loadFailed || this.selectingMembers) {
        restore()
        return
      }
      const member = this.existingMember(row.contact)
      try {
        if (member) {
          await this.updateRole(member, next)
        } else {
          const id = String(row.contact.userId || row.contact.id || row.id)
          await this.run(() => this.isRoom
            ? shareService.addMember(this.resourceId, id, next)
            : folderService.setMember(this.resourceId, id, next.toLowerCase()), next)
        }
      } finally {
        restore()
        this.$nextTick(restore)
      }
    },
    async confirmBlacklistChange(message, action, value) {
      const policy = this.visibilityPolicy
      try {
        await this.$confirm(message, action === 'remove' ? '移出黑名单' : '更改查看范围', {
          confirmButtonText: '确认', cancelButtonText: '取消', type: 'warning'
        })
      } catch (_) { return }
      if (policy === this.visibilityPolicy) return this.updateBlacklist(action, value)
    },
    async updateBlacklist(action, value) {
      if (!this.visibilityPolicy || !this.canSetVisibility || this.busy) return
      const version = this.loadVersion
      const { enabled, revision, blocked } = this.visibilityPolicy
      const ids = new Set(blocked.map(person => person.id))
      this.busy = true
      try {
        if (action === 'add') {
          await this.loadSelectedDepartments(version)
          if (!this.pendingBlocks.length) return this.$message.info('没有可新增的成员')
          this.pendingBlocks.forEach(({ id }) => ids.add(id))
        } else if (action === 'remove') ids.delete(value)
        if (version !== this.loadVersion) return
        const policy = await this.loadViewingPolicy({
          enabled: action === 'toggle' ? value : enabled, revision, blocked: [...ids]
        })
        if (version !== this.loadVersion) return
        this.visibilityPolicy = policy
        if (action === 'toggle' || action === 'add') this.blacklistView = 'blocked'
        if (action === 'add') {
          this.cancelPhoneSelection()
          if (this.$refs.blacklist) this.$refs.blacklist.query = ''
        }
        this.$message.success(action === 'toggle' ? '查看范围已更新' : policy.enabled ? '黑名单已更新' : '黑名单已保存，当前处于暂停状态')
        this.$emit('changed')
      } catch (error) {
        if (version === this.loadVersion) this.$message.error(error.message || '保存黑名单失败')
      } finally {
        if (version === this.loadVersion) this.busy = false
      }
    },
    changeKbVisibility(select) {
      const mode = select.value === 'null' ? null : select.value === 'true'
      select.value = String(this.kbVisibility.mode)
      this.run(() => this.adapter.setVisibility(mode))
    },
    async loadMembers() {
      const version = this.loadVersion
      const resourceId = this.resourceId
      const folder = this.folder
      let list
      if (this.adapter) list = await this.adapter.listMembers()
      else if (this.isTeam) list = await teamService.listMembers(resourceId)
      else if (this.isRoom) list = await shareService.getMembers(resourceId)
      else {
        const result = await folderService.getMembers(resourceId)
        if (!result.canManage) {
          throw Object.assign(new Error('只有文件夹所有者或管理者可以管理权限'), { statusCode: 403 })
        }
        list = (result.list || []).slice()
        const owner = (folder && (folder.owner || folder.createdBy)) || {}
        const ownerId = String(owner.id || owner.userId || (folder && folder.createdById) || '')
        if (ownerId && !list.some(member => this.identityKeys(member).includes(ownerId))) {
          list.unshift({ id: ownerId, userId: ownerId, name: owner.name || ownerId, role: 'Owner', department: '所有者' })
        }
      }
      if (version === this.loadVersion && resourceId === this.resourceId) {
        this.members = list
        this.kbVisibility = this.adapter?.visibility?.() || null
      }
    },
    async run(action, requestedRole, removedId) {
      if (this.readOnly || this.busy || this.loadFailed) return
      if (this.isRoom && String(requestedRole).toLowerCase() === 'inherit') {
        this.$message.error('请选择具体权限；继承权限请到来源文件夹调整')
        return
      }
      const version = this.loadVersion
      this.busy = true
      try {
        await action()
        if (version !== this.loadVersion) return
        await this.loadMembers()
        if (version !== this.loadVersion) return
        this.$emit('changed')
        if (this.isRoom && removedId) {
          const remaining = this.members.find(member => member.id === removedId)
          this.$message.success(remaining && remaining.folderRole
            ? '已移除单独授权，仍可通过文件夹继承访问'
            : '已移除该成员的本图访问权限')
        } else {
          this.$message.success(`${this.resourceLabel}权限已更新`)
        }
      } catch (error) {
        if (version === this.loadVersion) this.$message.error(error.message || '更新权限失败')
      } finally {
        this.busy = false
      }
    },
    updateRole(member, role) {
      if (String(role).toLowerCase() === String(this.editableMemberRole(member)).toLowerCase()) return
      return this.run(() => {
        if (this.adapter) return this.adapter.updateRole(member, role)
        if (this.isTeam)
          return teamService.updateMemberRole(
            this.resourceId,
            member.id,
            role
          )
        return this.isRoom
          ? shareService.updateMemberRole(this.resourceId, member.id, role)
          : folderService.updateMember(this.resourceId, member.id, role)
      }, role)
    },
    remove(member) {
      return this.run(() => {
        if (this.adapter) return this.adapter.remove(member)
        if (this.isTeam)
          return teamService.removeMember(this.resourceId, member.id)
        return this.isRoom
          ? shareService.removeMember(this.resourceId, member.id)
          : folderService.removeMember(this.resourceId, member.id)
      }, null, member.id)
    }
  }
}
</script>

<style lang="less" scoped>
.permissionDialogBody {
  color: #17261f;
}
.permissionHeader {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid #e7ece9;
}
.roomPermissionTabs { display: flex; align-items: center; gap: 20px; }
.permissionHeader .roomPermissionTabs button, .phoneHeading .roomPermissionTabs button {
  cursor: pointer; color: inherit; font-size: 17px; font-weight: 600; border: 0;
  background: transparent; padding: 6px 0; border-bottom: 2px solid transparent; opacity: .65;
}
.permissionHeader .roomPermissionTabs button[aria-pressed=true], .phoneHeading .roomPermissionTabs button[aria-pressed=true] {
  color: var(--sheet-accent, #087854); border-color: currentColor; opacity: 1;
}
.blockSummary { font-size: 12px; line-height: 1.6; margin: 8px 0 0; opacity: .8; }
.permissionBadge.blocked { color: #b13c30; background: #fff0ed; }
.resourceIcon {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: #e8f4ef;
  color: #087854;
  display: grid;
  place-items: center;
  font-size: 18px;
}
.resourceIcon.room {
  background: #edf2fb;
  color: #3567a8;
}
.resourceIcon.team {
  background: #eef6f1;
  color: #0c9065;
}
.permissionHeader h2 {
  margin: 0;
  font-size: 18px;
}
.permissionHeader p {
  margin: 3px 0 0;
  color: #66756e;
  font-size: 12px;
}
.permissionHeader p strong {
  color: #334b41;
}
.closeBtn {
  margin-left: auto;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #66756e;
  font-size: 24px;
  cursor: pointer;
}
.closeBtn:hover {
  background: #f1f5f3;
  color: #17261f;
}
.permissionWorkspace {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(390px, 0.92fr);
  height: ~'min(650px,72vh)';
  margin-top: 14px;
  border: 1px solid #dfe7e3;
  border-radius: 10px;
  overflow: hidden;
}
.organizationPane {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid #dfe7e3;
  background: #fbfcfc;
  overflow: hidden;
}
.paneHeader,
.detailTitle {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.paneHeader {
  padding: 13px 16px;
  border-bottom: 1px solid #e7ece9;
  background: #fff;
}
.paneHeader h3,
.detailSection h3 {
  margin: 0;
  font-size: 13px;
}
.paneHeader span {
  display: block;
  margin-top: 2px;
  color: #7b8982;
  font-size: 12px;
}
.paneHeader button,
.detailTitle button {
  border: 0;
  background: transparent;
  color: #087854;
  font-size: 12px;
  cursor: pointer;
}
.treeToolbar {
  padding: 10px 12px;
  border-bottom: 1px solid #e7ece9;
}
.selectionOptions {
  display: flex;
  gap: 18px;
  margin-top: 9px;
}
.selectionOptions /deep/ .el-checkbox__label {
  padding-left: 6px;
  color: #52665f;
  font-size: 12px;
}
.organizationTree {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px;
}
.treeRow {
  min-height: 38px;
  display: flex;
  align-items: center;
  padding-right: 10px;
  border-radius: 6px;
  color: #334b41;
}
.treeRow:hover {
  background: #f1f5f3;
}
.treeRow.selected {
  background: #e8f4ef;
}
.expandBtn,
.expandSpacer {
  flex: 0 0 22px;
  width: 22px;
  height: 28px;
  display: grid;
  place-items: center;
}
.expandBtn {
  border: 0;
  background: transparent;
  color: #66756e;
  cursor: pointer;
  border-radius: 4px;
}
.treeIcon,
.memberAvatar {
  flex: 0 0 26px;
  width: 26px;
  height: 26px;
  margin-left: 7px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  background: #eef3f1;
  color: #52665f;
}
.memberAvatar {
  border-radius: 50%;
  background: #dfece6;
  color: #087854;
  font-size: 12px;
  font-weight: 600;
}
.memberAvatar.small {
  margin-left: 0;
  width: 28px;
  height: 28px;
  flex-basis: 28px;
}
.treeLabel {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: baseline;
  gap: 7px;
  margin-left: 8px;
}
.treeLabel strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
}
.treeLabel small {
  flex-shrink: 0;
  color: #7b8982;
  font-size: 12px;
}
.inheritedTag {
  padding: 2px 6px;
  border-radius: 4px;
  background: #fff;
  color: #087854;
  font-size: 11px;
}
.treeEmpty,
.selectionEmpty {
  display: grid;
  place-items: center;
  align-content: center;
  gap: 8px;
  height: 100%;
  min-height: 82px;
  color: #7b8982;
  font-size: 12px;
}
.treeEmpty i,
.selectionEmpty i {
  font-size: 22px;
  color: #9caaa3;
}
.permissionDetailPane {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: #fff;
}
.detailSection {
  padding: 13px 16px;
  border-bottom: 1px solid #e7ece9;
}
.detailSection h3 {
  margin-bottom: 10px;
}
.detailTitle h3 {
  margin: 0;
}
.detailTitle > span {
  color: #7b8982;
  font-size: 12px;
}
.existingMeta {
  display: flex;
  align-items: center;
  gap: 8px;
}
.memberCount {
  color: #7b8982;
  font-size: 12px;
}
.memberPageSize {
  width: 76px;
}
.memberPageSize /deep/ .el-input__inner {
  height: 24px;
  padding: 0 20px 0 7px;
  color: #60706b;
  font-size: 12px;
  line-height: 24px;
}
.memberPageSize /deep/ .el-input__suffix {
  right: 3px;
}
.selectedSection {
  min-height: 118px;
}
.selectedList {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 10px;
  max-height: 88px;
  overflow: auto;
}
.selectedItem {
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 6px;
  border: 1px solid #dfe7e3;
  border-radius: 7px;
  background: #fbfcfc;
}
.selectedIcon {
  width: 24px;
  height: 24px;
  border-radius: 5px;
  display: grid;
  place-items: center;
  background: #eef3f1;
  color: #52665f;
}
.selectedIcon.department {
  background: #e8f4ef;
  color: #087854;
}
.selectedItem > span:nth-child(2) {
  min-width: 0;
}
.selectedItem strong,
.selectedItem small {
  display: block;
  max-width: 145px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.selectedItem strong {
  font-size: 12px;
}
.selectedItem small {
  color: #7b8982;
  font-size: 11px;
}
.selectedItem button {
  border: 0;
  background: transparent;
  color: #7b8982;
  cursor: pointer;
  font-size: 16px;
}
.selectionEmpty {
  grid-auto-flow: column;
  justify-content: center;
}
.roleOptions {
  width: 100%;
  display: flex;
}
.roleOptions /deep/ .el-radio-button {
  flex: 1;
}
.roleOptions /deep/ .el-radio-button__inner {
  width: 100%;
  padding: 8px 4px;
  border-color: #dfe7e3;
  color: #52665f;
  box-shadow: none;
}
.roleOptions
  /deep/
  .el-radio-button__orig-radio:checked
  + .el-radio-button__inner {
  background: #e8f4ef;
  border-color: #087854;
  color: #087854;
  box-shadow: -1px 0 0 0 #087854;
}
.roleOptions strong,
.roleOptions small {
  display: block;
}
.roleOptions small {
  margin-top: 3px;
  font-size: 10px;
  font-weight: 400;
}
.previewBox {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid #dfe7e3;
  border-radius: 7px;
  background: #f7f9f8;
}
.previewBox i {
  color: #087854;
  font-size: 18px;
}
.previewBox p {
  margin: 0;
}
.previewBox strong,
.previewBox span {
  display: block;
  font-size: 12px;
}
.previewBox span {
  margin-top: 2px;
  color: #66756e;
  font-size: 11px;
}
.previewSection .el-button {
  width: 100%;
  margin-top: 9px;
  background: #087854;
  border-color: #087854;
}
.existingSection {
  border-bottom: 0;
}
.existingSearch {
  margin: 8px 0 0;
}
.existingList {
  margin-top: 8px;
}
.existingRow {
  min-height: 40px;
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid #edf1ef;
}
.existingRow /deep/ .el-select {
  width: 86px;
}
.existingIdentity {
  min-width: 0;
  flex: 1;
}
.existingIdentity strong,
.existingIdentity small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.existingIdentity strong {
  font-size: 12px;
  font-weight: 500;
}
.existingIdentity small {
  color: #7b8982;
  font-size: 11px;
}
.transferBtn,
.removeBtn {
  border: 0;
  background: transparent;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.transferBtn {
  color: #087854;
}
.transferBtn:hover {
  color: #066646;
}
.removeBtn {
  color: #9a514b;
}
.ownerBadge {
  color: #7b8982;
  font-size: 11px;
  white-space: nowrap;
}
.ownerRoleLabel {
  width: 86px;
  color: #334b41;
  font-size: 12px;
  font-weight: 500;
}
.transferHint {
  margin: 0 0 14px;
  color: #52665f;
  font-size: 13px;
  line-height: 1.5;
}
.existingEmpty {
  text-align: center;
  color: #7b8982;
  font-size: 12px;
}
.memberPager {
  margin-top: 8px;
  text-align: right;
}
.footerHint {
  margin-right: 12px;
  color: #7b8982;
  font-size: 12px;
}
/deep/ .el-checkbox__input.is-checked .el-checkbox__inner,
/deep/ .el-checkbox__input.is-indeterminate .el-checkbox__inner {
  background-color: #087854;
  border-color: #087854;
}
@media (max-width: 900px) {
  .permissionWorkspace {
    grid-template-columns: 1fr;
    height: ~'min(720px,78vh)';
    overflow-y: auto;
  }
  .organizationPane {
    min-height: 390px;
    border-right: 0;
    border-bottom: 1px solid #dfe7e3;
  }
  .permissionDetailPane {
    overflow: visible;
  }
}
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition-duration: 0.01ms !important;
  }
}
</style>

<style lang="less" scoped>
.applicationSettings {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-bottom: 10px;
}
.applicationSettings /deep/ .el-checkbox__label {
  font-size: 12px;
  color: #334b41;
}
.adapterDisabledOption {
  display: inline-flex;
  cursor: not-allowed;
}
.grantStats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 8px;
}
.grantStats > div {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border: 1px solid #dfe7e3;
  border-radius: 7px;
  background: #f7f9f8;
}
.grantStats i {
  font-size: 20px;
  color: #087854;
}
.grantStats span {
  font-size: 11px;
  color: #66756e;
}
.grantStats strong {
  margin-left: 8px;
  font-size: 18px;
  color: #17261f;
}
.grantStats small {
  margin-left: 3px;
}
.previewSection > .el-button {
  display: none;
}
.existingList {
  border: 1px solid #e7ece9;
  border-radius: 7px;
  overflow: hidden;
}
.existingHead {
  display: grid;
  grid-template-columns: 1fr 86px 40px;
  gap: 8px;
  padding: 6px 8px 6px 42px;
  background: #f1f5f3;
  color: #66756e;
  font-size: 11px;
}
.existingRow {
  padding: 0 8px;
}
.removeBtn {
  width: 32px;
  padding: 0;
  color: #c0443c;
}
.permissionFooter {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.footerHint {
  color: #66756e;
}
.footerHint i {
  color: #087854;
}
.permissionFooter .el-button--primary {
  background: #087854;
  border-color: #087854;
}
.permissionFooter .el-button--primary:hover {
  background: #066646;
  border-color: #066646;
}
.departmentMemberToggle {
  margin-left: auto;
}
.departmentMemberToggle /deep/ .el-checkbox__label {
  padding-left: 5px;
  color: #66756e;
  font-size: 11px;
}
.treeToolbar {
  padding-bottom: 10px;
}
</style>
<style lang="less">
.folderPermissionDialog {
  display: flex;
  flex-direction: column;
  width: calc(100vw - 32px) !important;
  max-width: 980px;

  height: auto;
  max-height: 92vh;

  margin: 4vh auto 0 !important;
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 18px 50px rgba(15, 23, 42, 0.12);
}
.folderPermissionDialog .el-dialog__header {
  display: none;
}
.folderPermissionDialog .el-dialog__body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 20px 24px 0;
  overflow: hidden;
}
.folderPermissionDialog .permissionDialogBody {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: auto;
  min-height: 0;
  overflow: hidden;
}
.folderPermissionDialog .permissionWorkspace {
  flex: 1 1 auto;
  min-height: 0;
  height: auto;
  overflow: hidden;
}
.folderPermissionDialog .organizationPane,
.folderPermissionDialog .permissionDetailPane {
  min-height: 0;
  max-height: 100%;
}
.folderPermissionDialog .permissionDetailPane {
  overflow-x: hidden;
  overflow-y: auto;
}
.folderPermissionDialog .el-dialog__footer {
  flex: 0 0 auto;
  padding: 14px 24px 18px;
  border-top: 0;
  background: #fff;
}
@media (max-width: 900px) {
  .folderPermissionDialog {
    max-height: 96vh;
  }
  .folderPermissionDialog .el-dialog__body {
    overflow: hidden;
  }
  .folderPermissionDialog .permissionDialogBody {
    flex: 1 1 auto;
    height: auto;
    min-height: 0;
  }
  .folderPermissionDialog .permissionWorkspace {
    display: flex;
    flex-direction: column;
    flex: 1;
    height: auto;
    min-height: 0;
    overflow-y: auto;
  }
  .folderPermissionDialog .organizationPane {
    min-height: 360px;
    flex: 0 0 360px;
  }
  .folderPermissionDialog .permissionDetailPane {
    flex: 0 0 auto;
    overflow: visible;
  }
}
</style>
<style lang="less" scoped>
.permissionDetailPane { display: flex; flex-direction: column; overflow-x: hidden; overflow-y: auto; }
.detailSection { flex: 0 0 auto; padding: 12px 16px; }
.selectedSection { min-height: 0; }
.selectionCount { margin-left: 5px; padding: 2px 7px; background: #f0f3f2; border-radius: 12px; color: #66756e; font-size: 11px; font-weight: 500; }
.selectionEmpty { min-height: 36px; }
.selectedList { max-height: 70px; margin-top: 8px; }
.selectedItem small { max-width: 180px; }
.roleOptions { gap: 4px; padding: 4px; border-radius: 9px; background: #f3f5f4; box-sizing: border-box; }
.roleOptions /deep/ .el-radio-button__inner { border: 0 !important; border-radius: 6px !important; background: transparent; box-shadow: none !important; padding: 8px 4px; }
.roleOptions /deep/ .el-radio-button__orig-radio:checked + .el-radio-button__inner { background: #fff; color: #087854; box-shadow: 0 1px 5px #193e2114 !important; }
.applicationSettings { flex-direction: row; flex-wrap: wrap; gap: 7px 12px; }
.applicationSettings /deep/ .el-checkbox { margin-right: 0; }
.previewBox { border: 0; background: #f6f9f7; }
.previewSection h3 { display: none; }
.existingSection { flex: 1 0 auto; min-height: 0; display: flex; flex-direction: column; }
.existingSection > * { flex-shrink: 0; }
// Keep at least five complete member rows visible, even when grant settings
// fill the pane. Short windows scroll the pane instead of crushing the list.
.existingList { flex: 1 0 300px; min-height: 300px; overflow: auto; border: 1px solid #e7ece9; }
.permissionDetailPane.withBlacklist .existingList { flex-basis: 120px; min-height: 120px; }
.existingHead { position: sticky; top: 0; z-index: 1; }
.existingRow { min-height: 52px; }
.existingIdentity strong { font-size: 13px; }
.existingIdentity small { margin-top: 4px; }
.permissionFilters { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 12px; }
.permissionFilter { padding: 5px 8px; border: 1px solid #e2e7e4; border-radius: 20px; background: #fff; color: #66756e; cursor: pointer; font-size: 12px; }
.permissionFilter span { margin-left: 3px; font-variant-numeric: tabular-nums; opacity: .8; }
.permissionFilter.active { background: #23342c; border-color: #23342c; color: #fff; }
.permissionFilter:hover:not(.active) { border-color: #9cbcad; color: #087854; }
.treeRow { min-height: 46px; gap: 0; }
.treeLabel { flex-direction: column; align-items: flex-start; gap: 2px; padding: 5px 0; }
.treeLabel small { font-size: 11px; }
.permissionBadge { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 3px; padding: 3px 6px; margin: 0 3px 0 6px; border: 0; border-radius: 12px; background: #f0f2f4; color: #66717d; font-size: 11px; cursor: pointer; white-space: nowrap; }
.permissionBadge.editor { background: #eaf2ff; color: #3268ae; }
.permissionBadge.manager, .permissionBadge.admin { background: #e6f5ed; color: #087854; }
.permissionBadge.owner { background: #f4f0e8; color: #8b6d35; }
.permissionBadge:hover { filter: brightness(.96); }
.treeLegend { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px; padding: 10px 12px; border-top: 1px solid #e7ece9; background: #fff; font-size: 11px; color: #7b8982; }
.treeLegend i { color: #087854; }
.removeBtn:disabled { color: #8b9691; cursor: help; }
.permissionFooter .el-button--primary.is-disabled { background: #c5d9cf; border-color: #c5d9cf; color: #fff; cursor: not-allowed; }
.memberRoleSelect.viewer /deep/ .el-input__inner { color: #66717d; background: #f5f6f7; border-color: #edf0f2; }
.memberRoleSelect.editor /deep/ .el-input__inner { color: #3268ae; background: #f0f6ff; border-color: #e4edfa; }
.memberRoleSelect.manager /deep/ .el-input__inner, .memberRoleSelect.admin /deep/ .el-input__inner { color: #087854; background: #f0f9f4; border-color: #dfeee5; }
button:focus-visible { outline: 2px solid #087854; outline-offset: 2px; }
@media (max-width: 900px) {
  .permissionDetailPane { overflow: visible; display: block; }
  .existingSection { min-height: 280px; }
  .existingList { max-height: 320px; flex: none; }
  .permissionHeader p { line-height: 1.5; }
  .permissionBadge { font-size: 10px; }
  .treeRow.department { flex-wrap: wrap; }
  .departmentMemberToggle { margin-left: 50px; margin-bottom: 7px; }
  .footerHint { max-width: 48%; line-height: 1.5; font-size: 11px; }
  .permissionFooter .el-button { padding: 9px 11px; }
}
</style>

<style lang="less">
.permissionEmbedded {
  .permissionWorkspace { height: ~"min(580px, calc(100vh - 400px))"; min-height: 340px; }
  .permissionFooter { padding: 14px 0 0; }
  .permissionHeader h2 { font-size: 15px; }
  .permissionHeader p { line-height: 1.6; }
}
@media (max-width: 900px) {
  .permissionEmbedded .permissionWorkspace { height: 58vh; min-height: 320px; }
}
</style>

<style lang="less">
@media (min-width: 768px) and (max-width: 900px) {
  .el-dialog.folderPermissionDialog:not(.permissionReadOnly) .filePermissions {
    .permissionWorkspace {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(360px, 1.1fr);
      grid-template-rows: minmax(0, 1fr);
      overflow: hidden;
    }
    .organizationPane {
      min-height: 0;
      border-right: 1px solid #dfe7e3;
      border-bottom: 0;
    }
    .permissionDetailPane {
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow-x: hidden;
      overflow-y: auto;
    }
    .detailSection { padding: 12px 10px; }
    .existingSection .existingHead, .existingSection .existingRow {
      gap: 5px;
      padding-left: 6px;
      padding-right: 8px;
    }
  }
}
@media (min-width: 768px) {
  @container (max-width: 400px) {
    .el-dialog.folderPermissionDialog .filePermissions .organizationTree .treeRow.department.authorized {
      .permissionBadge { max-width: 6.5em; }
      .departmentMemberToggle {
        display: flex;
        align-items: center;
        .el-checkbox__label { width: 3em; white-space: normal; line-height: 1.3; }
      }
    }
  }
}
@media (min-width: 768px) {
  .el-dialog.folderPermissionDialog .filePermissions {
    .organizationTree { container-type: inline-size; }
    .organizationTree .treeRow {
      display: grid;
      grid-template-columns: 22px 22px 34px minmax(0, 1fr) max-content;
      padding-right: 8px;
      box-sizing: border-box;
      > .el-checkbox { margin: 0; }
      .treeIcon, .memberAvatar { margin: 0; }
      .treeLabel { min-width: 0; margin: 0 6px 0 0; }
      .treeLabel strong, .treeLabel small {
        max-width: 100%;
        white-space: normal;
        overflow-wrap: anywhere;
        line-height: 1.4;
      }
      .permissionBadge, .departmentMemberToggle, .inheritedTag {
        grid-column: 5;
        justify-self: end;
        white-space: nowrap;
        margin: 0;
      }
      .permissionBadge { min-height: 24px; }
      &.department {
        grid-template-columns: 22px 22px 34px minmax(0, 1fr) max-content max-content;
        .permissionBadge {
          grid-row: 1;
          max-width: 9em;
          white-space: normal;
          line-height: 1.4;
        }
        .departmentMemberToggle {
          grid-column: 6;
          grid-row: 1;
          margin-left: 8px;
        }
      }
      &.member.authorized .inheritedTag { grid-row: 2; margin-bottom: 4px; }
    }
    .existingSection .permissionFilters { margin-top: 0; }
    .existingList { overflow-x: hidden; overflow-y: auto; }
    .existingHead, .existingRow {
      display: grid;
      grid-template-columns: 28px minmax(0, 1fr) 86px 88px;
      align-items: center;
      gap: 8px;
      padding-left: 8px;
      padding-right: 14px;
    }
    .existingHead span:first-child { grid-column: 2; }
    .existingHead span:not(:first-child), .ownerRoleLabel, .ownerBadge { text-align: center; }
    .existingRow .memberRoleSelect { width: 100%; min-width: 0; }
    .memberRoleSelect .el-input__inner { padding-left: 10px; padding-right: 25px; }
    .existingRow .removeBtn, .existingRow .transferBtn {
      width: 100%; padding: 0; min-height: 40px; font-size: 12px;
    }
  }
}
@media (max-width: 767px) {
  .el-dialog.folderPermissionDialog:has(.phonePermissions) {
    border-radius: 24px;
    .el-dialog__body { padding: 12px 18px 0; }
    .el-dialog__footer { padding: 8px 18px max(14px, env(safe-area-inset-bottom)); }
  }
  .el-dialog.folderPermissionDialog {
    .phonePermissions, .phoneGrant {
      --sheet-accent: var(--ui-primary, #087854);
      --sheet-quiet: var(--ui-text-secondary, #67776f);
      --sheet-fill: var(--ui-bg-muted, #f1f5f3);
      --sheet-line: var(--ui-border, #e5ece8);
    }
    .phoneRole, .phoneFilter {
      position: relative; display: inline-flex; align-items: center; gap: 8px;
      font-size: 15px; min-height: 42px; cursor: pointer;
      select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
      &:focus-within { outline: 2px solid var(--sheet-accent); border-radius: 8px; }
    }
    .phoneGrant { padding: 0; text-align: left; color: var(--ui-text, #17261f); }
    .phoneSummary, .phoneSelected { display: flex; align-items: center; }
    .phoneSummary { justify-content: space-between; gap: 4px; margin-bottom: 10px; }
    .phoneSelected { background: transparent; border: 0; font-size: 15px; color: inherit; padding: 0; min-height: 44px; gap: 4px; }
    .phoneInitial { width: 32px; height: 32px; display: grid; place-items: center; border-radius: 50%; background: #dcefe6; color: #086648; box-shadow: 0 0 0 2px white; }
    .phoneInitial + .phoneInitial { margin-left: -12px; margin-right: 5px; background: #e6ebfa; color: #405885; }
    .phoneRole { background: var(--sheet-fill); padding: 0 12px; border-radius: 13px; }
    .phoneConfirm { width: 100%; min-height: 50px; background: var(--sheet-accent); color: white; border: 0; border-radius: 15px; font-size: 17px; font-weight: 600; }
    .phoneConfirm:disabled { opacity: .48; }
  }
  .el-dialog.folderPermissionDialog .phonePermissions {
    .phoneHeading { flex: none; padding-bottom: 12px; }
    .phoneGrant button, .treeRow, .phoneHeading button { cursor: pointer; }
    .phoneTop, .phoneTitle { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .phoneHeading button { color: inherit; border: 0; display: grid; place-items: center; padding: 0; background: transparent; min-height: 40px; min-width: 40px; font-size: 16px; }
    .phonePath { color: var(--sheet-quiet); font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .phonePath i { margin-right: 4px; }
    .phoneTitle { margin-top: 10px; min-height: 44px; }
    .phoneTitle h2 { font-size: 27px; line-height: 1.25; margin: 0; color: inherit; }
    .phoneTop .phoneBack, .phoneTop .phoneClose { border-radius: 50%; background: var(--sheet-fill); font-size: 20px; }
    .phoneTitle .phoneAdd { background: var(--sheet-accent); color: white; width: 44px; height: 44px; border-radius: 50%; position: relative; }
    .phoneAdd span { position: absolute; right: -4px; top: -5px; padding: 2px 5px; border-radius: 12px; background: #d9f2e6; color: #075941; font-size: 12px; font-weight: 600; }
    .permissionWorkspace { margin-top: 0; border: 0; }
    .treeToolbar, .existingSearch {
      padding: 0; border: 0;
      .el-input__inner { height: 46px; font-size: 16px; border-radius: 16px; border: 1px solid transparent; background: var(--sheet-fill); padding-left: 40px; }
      .el-input__inner:focus { border-color: var(--sheet-accent); }
      .el-input__prefix { left: 9px; }
      .el-input__icon { font-size: 18px; color: var(--sheet-quiet); line-height: 46px; }
    }
    .phoneCrumbs {
      display: flex; flex: none; overflow-x: auto; white-space: nowrap; align-items: center;
      height: 49px; gap: 8px; color: var(--sheet-quiet); scrollbar-width: none;
      &::-webkit-scrollbar { display: none; }
      button { flex: none; font-size: 15px; color: inherit; padding: 0; background: transparent; border: none; height: 44px; cursor: pointer; }
      i { font-size: 12px; color: var(--sheet-quiet); margin-right: 8px; }
      [aria-current] { color: var(--sheet-accent); font-weight: 600; }
    }
    .memberAvatar, .existingRow .memberAvatar.small { display: inline-grid; place-items: center; margin: 0; font-size: 17px; line-height: 1; background: #e1f1e9; color: #087854; flex: none; }
    .memberAvatar img { width: 100%; height: 100%; object-fit: cover; }
    &.mobilePermission-add {
      .organizationPane { flex: 1 1 0 !important; min-height: 156px !important; max-height: none; border: 0; background: transparent; }
      .permissionDetailPane { flex: 0 0 auto; max-height: 32dvh; overflow-y: auto; border-top: 1px solid var(--sheet-line); }
      .detailSection { padding: 8px 0; }
      .organizationTree { position: relative; min-height: 0; padding: 0 5px 0 0; overflow-anchor: none; }
      .treeRow {
        display: grid;
        grid-template-columns: 28px 36px 38px minmax(0, 1fr) max-content;
        .permissionBadge, .inheritedTag {
          grid-column: 5;
          justify-self: end;
          margin: 0 0 0 4px;
          white-space: nowrap;
        }
        .permissionBadge { min-height: 30px; font-size: 12px; }
        &.member.authorized .inheritedTag { grid-row: 2; margin-bottom: 4px; }
        @media (max-width: 360px) {
          &.member { grid-template-columns: 8px 36px 38px minmax(0, 1fr) max-content; }
          &.member .expandSpacer { width: 8px; }
        }
        padding-right: 5px; min-height: 56px; box-sizing: border-box; border-radius: 7px;

        &.selected { background: var(--ui-primary-soft, #e8f4ef); }
        .expandBtn, .expandSpacer { flex: 0 0 28px; width: 28px; min-width: 0; padding: 0; height: 44px; }
        .expandBtn { color: var(--sheet-quiet); font-size: 15px; }
        .el-checkbox { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; width: 36px; flex: none; margin: 0; }
        .el-checkbox__inner { width: 18px; height: 18px; border-radius: 3px; }
        .el-checkbox__inner::after { left: 5px; top: 1px; width: 5px; height: 10px; border-width: 2px; }
        .is-indeterminate .el-checkbox__inner::before { top: 7px; left: 3px; right: 3px; }
        .treeIcon, .memberAvatar {
          width: 34px; height: 34px; flex: 0 0 34px; margin-left: 4px;
          font-size: 16px; line-height: 1;
        }
        .treeIcon { border-radius: 8px; background: var(--ui-primary-soft, #e8f4ef); color: var(--sheet-accent); }
        .treeLabel { margin-left: 9px; min-width: 0; }
        .treeLabel strong { max-width: 100%; font-size: 15px; line-height: 21px; font-weight: 500; overflow-wrap: anywhere; white-space: normal; }
        .treeLabel small { font-size: 13px; line-height: 18px; color: var(--sheet-quiet); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      }
    }
    &.mobilePermission-existing {
      .permissionWorkspace { border: 0; border-radius: 0; padding-bottom: env(safe-area-inset-bottom); }
      .permissionDetailPane { display: flex; flex: 1 1 0; min-height: 240px; overflow: hidden; }
      .detailSection.existingSection {
        display: grid; flex: 1 1 0; min-height: 0; padding: 0; grid-template-columns: minmax(0, 1fr); gap: 5px;
        grid-template-rows: auto auto minmax(0, 1fr) auto;
        grid-template-areas: "search" "filters" "members" "pager";
      }
      .existingSearch { grid-area: search; min-width: 0; margin: 0; }
      .phoneFilter { grid-area: filters; justify-self: start; color: var(--sheet-quiet); }
      .phoneFilter span:nth-child(2) { font-variant-numeric: tabular-nums; color: var(--sheet-accent); }
      .existingList { grid-area: members; padding-right: 12px; min-width: 0; min-height: 0; max-height: none; overflow-y: auto; overscroll-behavior: contain; border: 0; margin: 0; border-radius: 0; }
      .existingRow { grid-template-columns: 46px minmax(0,1fr) 84px; min-height: 70px; gap: 11px; box-sizing: border-box; padding: 8px 0; align-items: center; }
      .existingRow .memberAvatar.small { width: 46px; height: 46px; }
      .existingIdentity strong { font-size: 16px; font-weight: 600; line-height: 23px; }
      .existingIdentity svg { vertical-align: -1px; }
      .existingIdentity small {
        margin-top: 3px;
        font-size: 14px;
        line-height: 20px;
        white-space: normal;
        overflow: visible;
        text-overflow: clip;
        overflow-wrap: anywhere;
        text-wrap: balance;
      }
      .existingIdentity small:empty { display: none; }
      .ownerRoleLabel { text-align: center; font-size: 15px; }
      .mobileMemberRole { border: 0; background: transparent; font-size: 15px; color: var(--sheet-quiet); text-align: right; padding: 0; }
      .phoneTransfer { min-height: 44px; padding: 0 6px; color: var(--ui-primary, #087854); background: transparent; border: 0; font-size: 14px; }
      .phonePager {
        grid-area: pager; display: flex; align-items: center; justify-content: flex-end;
        gap: 4px; margin-top: 5px; padding: 6px 12px 6px 0; border-top: 1px solid #e7ece9;
        button {
          display: grid; place-items: center; width: 36px; min-width: 0; min-height: 44px;
          padding: 0; border: 0; background: transparent; color: var(--ui-text, #303133);
          font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; cursor: pointer;
        }
        i { font-size: 14px; font-weight: 700; }
        button[aria-current="page"] { color: var(--sheet-accent); }
        button:disabled { color: #c0c4cc; cursor: default; }
      }

    }
  }
  @media (max-width: 365px) {
    .el-dialog.folderPermissionDialog .phoneInitial { display: none; }
  }
  @media (max-height: 620px) {
    .el-dialog.folderPermissionDialog .phonePermissions {
      .phoneTitle { margin-top: 0; }
      .phoneTitle h2 { font-size: 22px; }
      .phoneHeading { padding-bottom: 6px; }
    }
  }
  body.isDark, .productShell--dark {
    .el-dialog.folderPermissionDialog .phonePermissions, .el-dialog.folderPermissionDialog .phoneGrant {
      --sheet-fill: #333e45;
      --sheet-line: #424f53;
      --sheet-quiet: #b2c6c1;
      color: #e8eef4;
    }
  }
  .mobileActionSheet .phonePermissionActions {
    p { margin: 0 0 10px; color: var(--ui-text-secondary, #66756e); font-size: 13px; }
    button { width: 100%; display: flex; align-items: center; justify-content: space-between; margin: 6px 0; }
    button[aria-pressed="true"] { background: var(--ui-primary-soft, #e8f4ef); color: var(--ui-primary, #087854); font-weight: 600; }
    button.phoneRemove { margin-top: 14px; background: #fff1ef; color: #b43730; justify-content: center; }
  }
}
// Both the editor's embedded permissions and the workspace dialogs use this UI.
body.isDark, .productShell--dark {
  .permissionEmbedded, .folderPermissionDialog {
    color-scheme: dark;
    background: #262b30;
    .permissionDialogBody { color: #e8eef4; }
    .permissionHeader, .permissionWorkspace, .organizationPane,
    .paneHeader, .treeToolbar, .detailSection, .existingList,
    .existingRow, .treeLegend, .selectedItem, .el-dialog__footer {
      border-color: #424c57;
    }
    .organizationPane { background: #23282e; }
    .paneHeader, .permissionDetailPane, .treeLegend, .el-dialog__footer {
      background: #262b30;
    }
    .permissionHeader h2, .paneHeader h3, .detailSection h3,
    .existingIdentity strong, .selectedItem strong, .previewBox strong,
    .ownerRoleLabel, .grantStats strong { color: #e8eef4; }
    .permissionHeader p, .permissionHeader p strong, .paneHeader span,
    .treeLabel small, .treeEmpty, .selectionEmpty, .selectedItem small,
    .selectedItem button, .previewBox span, .existingIdentity small,
    .memberCount, .ownerBadge, .existingEmpty, .treeLegend,
    .footerHint, .transferHint, .detailTitle > span, .grantStats span,
    .expandBtn, .closeBtn, .el-checkbox__label { color: #acbac8; }
    .treeEmpty i, .selectionEmpty i { color: #acbac8; }
    .treeRow { color: #e8eef4; }
    .treeRow:hover, .closeBtn:hover { background: #343e49; }
    .treeRow.selected, .previewBox, .selectedItem, .grantStats > div {
      background: #293b37;
    }
    .existingHead, .roleOptions, .selectionCount, .treeIcon, .selectedIcon {
      background: #323c47;
      color: #acbac8;
    }
    .resourceIcon, .resourceIcon.team, .memberAvatar,
    .selectedIcon.department, .inheritedTag {
      background: #28463d;
      color: #74dfbd;
    }
    .resourceIcon.room { background: #2b3d56; color: #a7cdff; }
    .paneHeader button, .detailTitle button, .previewBox i,
    .treeLegend i, .footerHint i, .grantStats i, .transferBtn { color: #74dfbd; }
    .permissionFilter, .el-input__inner {
      background: #29313b;
      border-color: #526170;
      color: #dce5ee;
    }
    .el-input__inner::placeholder, .el-input__icon { color: #acbac8; }
    .el-input__inner:focus { border-color: #74dfbd; }
    .permissionFilter.active { background: #284f43; border-color: #74dfbd; color: #b5f5df; }
    .permissionFilter:hover:not(.active) { border-color: #74dfbd; color: #b5f5df; }
    .roleOptions .el-radio-button__inner {
      background: transparent; color: #dce5ee;
    }
    .roleOptions .el-radio-button__orig-radio:checked + .el-radio-button__inner {
      background: #285745; color: #c5f9e6; box-shadow: none !important;
    }
    .roleOptions .el-radio-button.is-disabled .el-radio-button__inner {
      background: #30363d; color: #97a4b1;
    }
    .permissionBadge, .memberRoleSelect.viewer .el-input__inner {
      background: #323c47; border-color: #526170; color: #c5d1dd;
    }
    .permissionBadge.editor, .memberRoleSelect.editor .el-input__inner {
      background: #293e59; border-color: #49658a; color: #a7cdff;
    }
    .permissionBadge.manager, .permissionBadge.admin,
    .memberRoleSelect.manager .el-input__inner, .memberRoleSelect.admin .el-input__inner {
      background: #28463d; border-color: #497b69; color: #9be8cd;
    }
    .permissionBadge.owner { background: #493f2d; color: #efd098; }
    .removeBtn { color: #ffaaa4; }
    .removeBtn:disabled { color: #97a4b1; }
    .el-checkbox__inner { background: #29313b; border-color: #8292a2; }
    .permissionFooter .el-button--primary.is-disabled {
      background: #384b45; border-color: #50685f; color: #b3c4bd;
    }
    .el-loading-mask { background: rgba(35, 40, 46, .9); }
    button:focus-visible { outline-color: #74dfbd; }
  }
}
</style>
<style lang="less" scoped>
.permissionDialogBody { color: #1f2328; }
.permissionHeader { align-items: flex-start; padding: 0 0 16px; border-bottom: 0; }
.permissionHeader h2 { font-size: 20px; font-weight: 650; letter-spacing: -0.02em; color: #1f2328; }
.permissionHeader p { margin-top: 4px; color: #8b919a; font-size: 13px; }
.resourceIcon, .resourceIcon.room, .resourceIcon.team { width: 36px; height: 36px; border-radius: 10px; background: #f3f4f6; color: #4b5563; }
.closeBtn { color: #9aa1aa; font-size: 22px; }
.accessTabs { display: flex; gap: 22px; margin: 0 0 16px; border-bottom: 1px solid #eceef1; }
.accessTabs button { position: relative; border: 0; background: transparent; padding: 0 0 12px; color: #8b919a; font-size: 14px; cursor: pointer; }
.accessTabs button[aria-selected="true"] { color: #1f2328; font-weight: 650; }
.accessTabs button[aria-selected="true"]::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; background: #1f2328; }
.modeSwitch { display: flex; align-items: center; gap: 8px; margin-left: 12px; color: #1f2328; font-size: 13px; white-space: nowrap; }
.modeSwitch /deep/ .el-switch.is-checked .el-switch__core { border-color: #1f2328; background: #1f2328; }
.configHeader { align-items: flex-start; }
.permissionWorkspace { grid-template-columns: minmax(0, 1fr) minmax(320px, 0.92fr); gap: 16px; height: auto; min-height: 0; margin-top: 0; border: 0; border-radius: 0; overflow: hidden; background: transparent; }
.organizationPane, .permissionDetailPane { border: 1px solid #eceef1; border-radius: 12px; background: #fff; }
.organizationPane { border-right: 1px solid #eceef1; }
.paneHeader { padding: 16px 16px 8px; border-bottom: 0; background: transparent; }
.paneHeader h3, .detailSection h3 { font-size: 14px; font-weight: 650; color: #1f2328; }
.paneHeader span, .paneAction { color: #8b919a; font-size: 12px; }
.paneAction { margin-left: auto; }
.treeToolbar { padding: 8px 16px 12px; border-bottom: 0; }
.treeToolbar /deep/ .el-input__inner, .existingSearch /deep/ .el-input__inner, .roomBlacklist /deep/ .el-input__inner { height: 36px; border-color: #e5e7eb; border-radius: 8px; }
.organizationTree { padding: 0 8px 8px; }
.treeRow { min-height: 56px; padding-top: 6px; padding-bottom: 6px; border-radius: 8px; color: #1f2328; }
.treeRow:hover { background: #f7f8fa; }
.treeRow.selected { background: #f3f4f6; }
.treeLabel { flex-direction: column; align-items: flex-start; gap: 2px; }
.treeLabel strong { font-size: 13px; font-weight: 600; }
.treeLabel small { color: #8b919a; }
.memberAvatar, .treeIcon { border-radius: 8px; background: #f3f4f6; color: #4b5563; }
.departmentMemberToggle { display: none !important; }
.permissionBadge, .permissionBadge.blocked { border: 0; background: #f3f4f6; color: #6b7280; padding: 3px 8px; border-radius: 999px; }
.permissionBadge i { display: none; }
.treeFooter { display: flex; justify-content: space-between; align-items: center; padding: 10px 16px 12px; color: #8b919a; font-size: 12px; }
.treeFooter button { border: 0; background: transparent; color: #6b7280; cursor: pointer; }
.permissionDetailPane { min-height: 0; overflow-x: hidden; overflow-y: auto; }
.configHeader { padding-bottom: 4px; }
.detailSection { padding: 8px 16px 12px; }
.selectionCount { background: transparent; color: #8b919a; padding: 0; font-weight: 400; }
.selectionEmpty { min-height: 88px; border: 1px solid #eceef1; border-radius: 10px; background: #fafafa; }
.detailTitle { align-items: center; }
.roleOptions /deep/ .el-radio-button__orig-radio:checked + .el-radio-button__inner { color: #1f2328; }
.permissionFilter.active, .permissionFilters .active { background: #1f2328; color: #fff; }
.transferBtn, .removeBtn, .paneHeader button, .detailTitle button { color: #6b7280; }
.selectedList { max-height: 96px; }
.whitelistList { border: 1px solid #eceef1; border-radius: 10px; min-height: 148px; }
.whitelistPerson { display: flex; align-items: center; gap: 10px; padding: 12px; }
.whitelistPerson span:nth-child(2) { flex: 1; min-width: 0; }
.whitelistPerson strong, .whitelistPerson small { display: block; }
.whitelistPerson small { margin-top: 2px; color: #8b919a; font-size: 12px; }
.whitelistPerson button { border: 0; background: transparent; color: #8b919a; cursor: pointer; }
.whitelistPerson .memberRoleSelect { width: 92px; flex: 0 0 92px; }
.blockSummary { color: #8b919a; }
.permissionFooter { display: flex; align-items: center; justify-content: space-between; width: 100%; }
.footerHint { color: #8b919a; font-size: 12px; }
.permissionFooter /deep/ .el-button--primary { background: #1f2328; border-color: #1f2328; }
.permissionFooter /deep/ .el-button--primary.is-disabled { background: #e5e7eb; border-color: #e5e7eb; color: #fff; }
.permissionFooter /deep/ .el-button--default { border-color: #e5e7eb; color: #1f2328; }
</style>
<style lang="less">
/* 脑图权限管理弹窗：黑白极简重设计（仅桌面 / iPad，手机 phonePermissions 不受影响） */
.el-dialog.folderPermissionDialog:has(.permissionRedesign) {
  max-width: 1080px;
  border-radius: 16px;
  border: 1px solid #d4d4d8;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.16);
}
.permissionRedesign {
  color: #18181b;
  .permissionHeader { align-items: center; gap: 12px; padding: 0 0 16px; }
  .resourceIcon, .resourceIcon.room, .resourceIcon.team {
    width: 36px; height: 36px; border-radius: 10px; background: #18181b; color: #fff;
  }
  .permissionHeader h2 { font-size: 16px; font-weight: 650; letter-spacing: -0.2px; color: #18181b; }
  .permissionHeader p { margin-top: 2px; font-size: 12px; color: #71717a; }
  .closeBtn { width: 30px; height: 30px; border-radius: 7px; color: #71717a; font-size: 22px; }
  .closeBtn:hover { background: #f4f4f5; color: #18181b; }

  .permissionWorkspace {
    display: grid;
    grid-template-columns: 360px minmax(0, 1fr);
    gap: 0;
    border: 1px solid #ededf0;
    border-radius: 12px;
    overflow: hidden;
  }
  .organizationPane, .permissionDetailPane { border: 0; border-radius: 0; }
  .organizationPane { background: #fafafa; border-right: 1px solid #ededf0; }
  .permissionDetailPane {
    display: flex; flex-direction: column; gap: 12px;
    padding: 16px 20px 14px; background: #fff;
    overflow-x: hidden; overflow-y: auto;
  }

  /* left pane */
  .organizationPane .paneHeader { padding: 16px 18px 10px; align-items: baseline; }
  .organizationPane .paneHeader > div { display: flex; align-items: baseline; justify-content: space-between; flex: 1; min-width: 0; gap: 8px; }
  .organizationPane .paneHeader h3 { font-size: 13.5px; font-weight: 650; color: #18181b; }
  .organizationPane .paneHeader span { margin-top: 0; font-size: 11.5px; color: #71717a; white-space: nowrap; }
  .organizationPane .paneAction { display: none; }
  .organizationPane .paneHeader button { color: #52525b; }
  .treeToolbar { padding: 0 18px 10px; }
  .treeToolbar .el-input__inner, .existingSearch .el-input__inner, .roomBlacklist .el-input__inner {
    height: 34px; border: 1px solid #e4e4e7; border-radius: 8px; background: #fff; color: #18181b; font-size: 12.5px;
  }
  .organizationTree { padding: 2px 10px 10px; }
  .treeRow { min-height: 36px; border-radius: 8px; color: #27272a; }
  .treeRow:hover { background: #f4f4f5; }
  .treeRow.selected { background: #f4f4f5; }
  .treeLabel { flex-direction: row; align-items: center; gap: 8px; padding: 0; }
  .treeLabel strong { font-weight: 500; color: #27272a; }
  .treeRow.department > .treeLabel strong { font-weight: 600; }
  .treeLabel small { margin-left: auto; color: #a1a1aa; font-size: 11.5px; }
  .treeIcon, .memberAvatar { width: 22px; height: 22px; flex-basis: 22px; border-radius: 6px; background: #ececef; color: #3f3f46; }
  .memberAvatar { border-radius: 50%; font-size: 11px; }
  .el-checkbox__inner { border-radius: 4px; border-color: #d4d4d8; }
  .el-checkbox__input.is-checked .el-checkbox__inner,
  .el-checkbox__input.is-indeterminate .el-checkbox__inner { background-color: #18181b; border-color: #18181b; }
  .el-checkbox__input.is-focus .el-checkbox__inner { border-color: #18181b; }
  .treeFooter { padding: 10px 18px; border-top: 1px solid #ededf0; color: #71717a; font-size: 12px; }
  .treeFooter button { color: #52525b; font-weight: 500; }
  .treeFooter button:disabled { color: #c4c4c8; cursor: default; }

  /* visibility mode bar */
  .visibilityModeBar {
    flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 10px 12px; background: #fafafa; border: 1px solid #e4e4e7; border-radius: 10px;
  }
  .visibilityModeBar h3 { margin: 0; font-size: 12.5px; font-weight: 600; color: #18181b; }
  .visibilityModeBar select { padding: 6px; border: 1px solid #d4d4d8; border-radius: 6px; color: inherit; background: inherit; }
  .visibilityModeBar span { display: block; margin-top: 2px; font-size: 11.5px; color: #71717a; }
  .visibilitySeg, .pendingRoleSeg {
    display: inline-flex; flex-shrink: 0; gap: 2px; padding: 3px; background: #ececef; border-radius: 8px;
  }
  .visibilitySeg button, .pendingRoleSeg button {
    border: 0; background: transparent; padding: 5px 11px; border-radius: 6px;
    font-size: 12px; color: #52525b; cursor: pointer; white-space: nowrap; line-height: 18px;
  }
  .visibilitySeg button.active, .pendingRoleSeg button.active {
    background: #fff; color: #18181b; font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }
  .visibilitySeg button:disabled, .pendingRoleSeg button:disabled { opacity: .5; cursor: not-allowed; }

  /* compact pending grant bar */
  .pendingGrantBar {
    flex: 0 0 auto; padding: 10px 14px; border: 1px solid #e4e4e7; border-radius: 10px; background: #fff;
  }
  .pendingGrantHint { display: flex; align-items: center; gap: 6px; margin: 0; min-height: 22px; font-size: 12px; color: #71717a; }
  .pendingGrantTop { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
  .pendingChips { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; flex: 1; max-height: 72px; overflow-y: auto; }
  .pendingGrantLabel { font-size: 12px; font-weight: 600; color: #52525b; margin-right: 2px; white-space: nowrap; }
  .pendingChip {
    display: inline-flex; align-items: center; gap: 5px; max-width: 180px;
    padding: 3px 6px 3px 4px; border-radius: 999px; background: #f4f4f5; border: 1px solid #e4e4e7;
    font-size: 12px; color: #18181b;
  }
  .pendingChipIcon { width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; background: #e4e4e7; color: #3f3f46; font-size: 10px; flex-shrink: 0; }
  .pendingChipName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pendingChip button { border: 0; background: transparent; color: #a1a1aa; cursor: pointer; font-size: 14px; line-height: 1; padding: 0 2px; }
  .pendingChip button:hover { color: #18181b; }
  .pendingGrantBottom { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; }
  .pendingGrantBottomEnd { justify-content: flex-end; margin-top: 6px; }
  .pendingDeptOpts { flex-direction: row; flex-wrap: wrap; gap: 6px 14px; margin-bottom: 0; }
  .pendingDeptOpts .el-checkbox__label { font-size: 11.5px; color: #52525b; }
  .pendingGrantNote { font-size: 11.5px; color: #71717a; white-space: nowrap; }

  /* blacklist panel (only rendered in blacklist mode) */
  .roomBlacklist { padding: 10px 12px; border: 1px solid #e4e4e7; border-radius: 10px; max-height: 190px; }
  .roomBlacklist .blockedList { overflow-y: auto; min-height: 0; }

  /* existing members */
  .existingSection {
    flex: 1 1 auto; min-height: 220px; padding: 0;
    display: grid; grid-template-columns: minmax(0, 1fr) 190px; grid-auto-rows: auto;
    align-content: start; gap: 10px;
  }
  .existingSection > .detailTitle { grid-column: ~"1 / -1"; }
  .existingSection > .permissionFilters { grid-column: 1; align-self: center; margin-top: 0; gap: 6px; }
  .existingSection > .existingSearch { grid-column: 2; margin: 0; align-self: center; }
  .existingSection > .existingList { grid-column: ~"1 / -1"; flex: none; min-height: 160px; margin-top: 0; border: 1px solid #ededf0; border-radius: 10px; overflow-y: auto; }
  .existingSection > .memberPager { grid-column: ~"1 / -1"; margin-top: 0; }
  .permissionFilter { padding: 4px 10px; border: 0; border-radius: 999px; background: #f4f4f5; color: #52525b; font-size: 12px; }
  .permissionFilter.active, .permissionFilters .active { background: #18181b; color: #fff; }
  .permissionFilter:hover:not(.active) { border-color: transparent; color: #18181b; background: #e4e4e7; }
  .existingHead { background: #fafafa; color: #71717a; border-bottom: 1px solid #f4f4f5; }
  .existingRow { border-bottom: 1px solid #f4f4f5; }
  .existingIdentity strong { color: #18181b; font-weight: 600; }
  .existingIdentity small { color: #71717a; }
  .memberRoleSelect .el-input__inner { border-radius: 6px; }
  .ownerBadge { display: inline-block; padding: 3px 9px; border-radius: 6px; background: #18181b; color: #fff !important; font-size: 12px; }
  .removeBtn { color: #a1a1aa; }
  .removeBtn:hover:not(:disabled) { color: #dc2626; }
  .transferBtn { color: #52525b; }

  /* thin scrollbars */
  .organizationTree, .permissionDetailPane, .existingList, .pendingChips, .roomBlacklist .blockedList {
    scrollbar-width: thin; scrollbar-color: #d4d4d8 transparent;
  }
  .organizationTree::-webkit-scrollbar, .permissionDetailPane::-webkit-scrollbar, .existingList::-webkit-scrollbar,
  .pendingChips::-webkit-scrollbar, .roomBlacklist .blockedList::-webkit-scrollbar { width: 6px; height: 6px; }
  .organizationTree::-webkit-scrollbar-thumb, .permissionDetailPane::-webkit-scrollbar-thumb, .existingList::-webkit-scrollbar-thumb,
  .pendingChips::-webkit-scrollbar-thumb, .roomBlacklist .blockedList::-webkit-scrollbar-thumb { background: #d4d4d8; border-radius: 999px; }
  .organizationTree::-webkit-scrollbar-track, .permissionDetailPane::-webkit-scrollbar-track, .existingList::-webkit-scrollbar-track { background: transparent; }
  button:focus-visible { outline-color: #18181b; }
}
.el-dialog.folderPermissionDialog:has(.permissionRedesign) .el-dialog__footer {
  padding: 12px 24px; border-top: 1px solid #ededf0; background: #fafafa;
}
.el-dialog.folderPermissionDialog:has(.permissionRedesign) .permissionFooter .el-button { border-radius: 8px; }
.el-dialog.folderPermissionDialog:has(.permissionRedesign) .permissionFooter .el-button--primary { background: #18181b; border-color: #18181b; }
.el-dialog.folderPermissionDialog:has(.permissionRedesign) .permissionFooter .el-button--primary.is-disabled { background: #e4e4e7; border-color: #e4e4e7; color: #fff; }
.el-dialog.folderPermissionDialog:has(.permissionRedesign) .footerHint { color: #71717a; }
.el-dialog.folderPermissionDialog:has(.permissionRedesign) .footerHint i { color: #a1a1aa; }

/* iPad / narrow: stack panes, keep everything reachable by scrolling */
@media (max-width: 900px) {
  .permissionRedesign .permissionWorkspace {
    display: flex; flex-direction: column; overflow-y: auto;
  }
  .permissionRedesign .organizationPane {
    flex: 0 0 auto; min-height: 300px; max-height: 46vh; border-right: 0; border-bottom: 1px solid #ededf0;
  }
  .permissionRedesign .permissionDetailPane { flex: 0 0 auto; overflow: visible; }
  .permissionRedesign .existingSection { min-height: 260px; }
  .permissionRedesign .existingSection > .existingList { max-height: 340px; }
  .permissionRedesign .visibilityModeBar,
  .permissionRedesign .pendingGrantTop,
  .permissionRedesign .pendingGrantBottom { flex-wrap: wrap; }
}
@media (min-width: 768px) and (max-width: 900px) {
  .permissionRedesign.filePermissions .permissionWorkspace {
    display: grid; grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr); overflow: hidden;
  }
  .permissionRedesign.filePermissions .organizationPane {
    min-height: 0; max-height: 100%; border-right: 1px solid #ededf0; border-bottom: 0;
  }
  .permissionRedesign.filePermissions .permissionDetailPane {
    overflow-y: auto; padding: 12px;
  }
  .permissionRedesign .visibilityModeBar { flex-wrap: wrap; }
  .permissionRedesign .existingSection { grid-template-columns: minmax(0, 1fr); }
  .permissionRedesign .existingSection > .existingSearch { grid-column: 1; }
}

.permissionReadOnly .permissionRedesign {
  .permissionWorkspace { grid-template-columns: minmax(0, 1fr); }
  .existingHead { grid-template-columns: minmax(0, 1fr) 86px; }
  .existingHead span:last-child, .ownerRoleLabel { text-align: center; }
}

/* dark mode */
body.isDark, .productShell--dark {
  .el-dialog.folderPermissionDialog:has(.permissionRedesign) { border-color: #424c57; }
  .permissionRedesign {
    .permissionWorkspace { border-color: #424c57; }
    .resourceIcon, .resourceIcon.room, .resourceIcon.team { background: #e8eef4; color: #18181b; }
    .permissionHeader h2, .organizationPane .paneHeader h3, .visibilityModeBar h3, .existingIdentity strong { color: #e8eef4; }
    .organizationPane { background: #23282e; border-color: #424c57; }
    .permissionDetailPane { background: #262b30; }
    .visibilityModeBar { background: #23282e; border-color: #424c57; }
    .visibilitySeg, .pendingRoleSeg { background: #323c47; }
    .visibilitySeg button, .pendingRoleSeg button { color: #acbac8; }
    .visibilitySeg button.active, .pendingRoleSeg button.active { background: #3d4854; color: #fff; }
    .pendingGrantBar, .roomBlacklist { background: #262b30; border-color: #424c57; }
    .pendingChip { background: #323c47; border-color: #424c57; color: #e8eef4; }
    .pendingChipIcon { background: #424c57; color: #dce5ee; }
    .treeRow:hover, .treeRow.selected { background: #343e49; }
    .treeLabel strong { color: #e8eef4; }
    .treeFooter { border-color: #424c57; }
    .permissionFilter { background: #323c47; color: #acbac8; }
    .permissionFilter.active, .permissionFilters .active { background: #e8eef4; color: #18181b; }
    .existingSection > .existingList { border-color: #424c57; }
    .existingHead { background: #23282e; border-color: #3a434d; }
    .existingRow { border-color: #3a434d; }
    .ownerBadge { background: #e8eef4; color: #18181b !important; }
    .el-checkbox__input.is-checked .el-checkbox__inner,
    .el-checkbox__input.is-indeterminate .el-checkbox__inner { background-color: #e8eef4; border-color: #e8eef4; }
    .el-checkbox__input.is-checked .el-checkbox__inner::after { border-color: #18181b; }
  }
  .el-dialog.folderPermissionDialog:has(.permissionRedesign) .el-dialog__footer { background: #23282e; border-color: #424c57; }
  .el-dialog.folderPermissionDialog:has(.permissionRedesign) .permissionFooter .el-button--primary { background: #e8eef4; border-color: #e8eef4; color: #18181b; }
}
</style>
<style lang="less">
/* 重设计补充：隐藏树行里的「勾选全部成员」（部门选项已移到待授权栏），压缩黑名单空态 */
@media (min-width: 768px) {
  .permissionRedesign .organizationTree .treeRow .departmentMemberToggle,
  .permissionRedesign .organizationTree .treeRow.department .departmentMemberToggle,
  .permissionRedesign .organizationTree .treeRow.department.authorized .departmentMemberToggle { display: none !important; }
}
.permissionRedesign .organizationTree .treeRow.department, .permissionRedesign .organizationTree .treeRow.member { grid-template-columns: 22px 18px 26px minmax(0, 1fr) max-content !important; }
.permissionRedesign .organizationTree .treeRow .treeLabel strong { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; overflow-wrap: normal !important; white-space: nowrap !important; }
.permissionRedesign .organizationTree .treeRow .treeLabel small { white-space: nowrap; }
.permissionRedesign .organizationTree .treeRow .permissionBadge { max-width: none; white-space: nowrap; }
.el-dialog.folderPermissionDialog .permissionRedesign.filePermissions .organizationTree .treeRow.department.authorized .permissionBadge { max-width: none; white-space: nowrap; }
.permissionRedesign .roomBlacklist .blockedList .empty { min-height: 0; padding: 10px 0; }
.permissionRedesign .roomBlacklist { max-height: 170px; }
</style>

<style lang="less">
/* 部门行：名称与人数不再重叠，人数紧跟名称，权限徽标靠右 */
.permissionRedesign .organizationTree .treeRow .treeLabel { display: flex !important; flex-direction: row !important; align-items: baseline !important; gap: 6px !important; min-width: 0 !important; overflow: hidden; }
.permissionRedesign .organizationTree .treeRow .treeLabel strong { flex: 0 1 auto; min-width: 2em; }
.permissionRedesign .organizationTree .treeRow .treeLabel small { flex: 0 0 auto; margin-left: 0 !important; }
.permissionRedesign .organizationTree .treeRow .permissionBadge { justify-self: end; }
</style>

<style lang="less">
/* 黑名单模式：右侧主区域只显示实际黑名单，左侧成员可直接设置权限 */
.permissionDialogBody .blacklistViewTabs {
  flex: 0 0 auto; display: flex; align-items: center; gap: 6px; min-width: 0;
}
.permissionDialogBody .blacklistViewTabs button {
  border: 0; background: #f4f4f5; color: #52525b; border-radius: 999px;
  padding: 5px 12px; font-size: 12px; line-height: 18px; cursor: pointer; white-space: nowrap;
}
.permissionDialogBody .blacklistViewTabs button.active { background: #18181b; color: #fff; font-weight: 500; }
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist {
  flex: 1 1 0 !important; min-height: 140px; max-height: none !important;
  padding: 0; border: 0; background: transparent; box-sizing: border-box; gap: 10px;
}
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist > .listHead {
  position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap;
}
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist > .el-input { flex: 0 0 auto; }
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist > .blockedList {
  flex: 1 1 0; min-height: 100px; max-height: none; overflow-y: auto;
  border-color: #ededf0; box-sizing: border-box;
}
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedPerson {
  padding: 10px 14px; border-bottom: 1px solid #f4f4f5; color: #18181b;
}
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedPerson:last-child { border-bottom: 0; }
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedPerson .initial {
  width: 28px; height: 28px; flex: 0 0 28px; border-radius: 50%; background: #fef2f2; color: #b13c30;
}
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedPerson button { color: #52525b; font-size: 12px; white-space: nowrap; }
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedPerson button:hover { color: #18181b; }
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedList .empty {
  min-height: 120px; padding: 24px 0; box-sizing: border-box;
}
.permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedList .empty i { font-size: 22px; }
.permissionDialogBody .blacklistedNote { color: #b13c30 !important; }

.permissionDialogBody .organizationTree .treeRow .treeRoleControl {
  grid-column: 5; grid-row: 1; justify-self: end; flex: 0 0 auto;
  display: inline-flex; align-items: center; margin-left: 4px;
}
.permissionDialogBody .organizationTree .treeRow .treeRoleSelect {
  width: 76px; height: 26px; box-sizing: border-box; padding: 0 18px 0 7px;
  border: 1px solid #e4e4e7; border-radius: 6px; background-color: #fff;
  color: #18181b; font: inherit; font-size: 12px; line-height: 24px;
  appearance: none; -webkit-appearance: none; cursor: pointer;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 10 10'%3E%3Cpath d='M2 3.5l3 3 3-3' fill='none' stroke='%2371717a' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: right 5px center;
}
.permissionDialogBody .organizationTree .treeRow .treeRoleSelect.isDefault { color: #71717a; background-color: transparent; }
.permissionDialogBody .organizationTree .treeRow .treeRoleSelect:hover:not(:disabled) { border-color: #a1a1aa; }
.permissionDialogBody .organizationTree .treeRow .treeRoleSelect:focus { outline: none; border-color: #18181b; }
.permissionDialogBody .organizationTree .treeRow .treeRoleSelect:disabled { opacity: .6; cursor: default; }
.permissionDialogBody .organizationTree .treeRow .permissionBadge.blocked { background: #fef2f2; color: #b13c30; }
.permissionRedesign .organizationTree .treeRow:has(.treeRoleControl) .treeLabel small { display: none; }

@media (max-width: 900px) {
  .permissionRedesign .permissionDetailPane.withBlacklist > .roomBlacklist {
    flex: 0 0 auto !important;
  }
  .permissionRedesign .permissionDetailPane.withBlacklist > .roomBlacklist > .blockedList {
    flex: 0 0 auto; max-height: 340px;
  }
}
@media (min-width: 768px) and (max-width: 900px) {
  .permissionRedesign.filePermissions .permissionDetailPane.withBlacklist > .roomBlacklist {
    flex: 1 1 0 !important;
  }
  .permissionRedesign.filePermissions .permissionDetailPane.withBlacklist > .roomBlacklist > .blockedList {
    flex: 1 1 0; max-height: none;
  }
}
@media (max-width: 767px) {
  .el-dialog.folderPermissionDialog .phonePermissions .organizationTree .treeRow .treeRoleControl { grid-column: 5; }
  .el-dialog.folderPermissionDialog .phonePermissions .organizationTree .treeRow .treeRoleSelect { width: 82px; height: 36px; font-size: 14px; }
  .el-dialog.folderPermissionDialog .phonePermissions .blacklistViewTabs { margin-bottom: 10px; }
}

body.isDark, .productShell--dark {
  .permissionDialogBody .blacklistViewTabs button { background: #323c47; color: #acbac8; }
  .permissionDialogBody .blacklistViewTabs button.active { background: #e8eef4; color: #18181b; }
  .permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist { color: #e8eef4; }
  .permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist > .blockedList { border-color: #424c57; }
  .permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedPerson { color: #e8eef4; border-color: #3a434d; }
  .permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedPerson .initial { background: #49302f; color: #ffaaa4; }
  .permissionDialogBody .permissionDetailPane.withBlacklist > .roomBlacklist .blockedPerson button { color: #acbac8; }
  .permissionDialogBody .organizationTree .treeRow .treeRoleSelect {
    background-color: #29313b; border-color: #526170; color: #e8eef4;
  }
  .permissionDialogBody .organizationTree .treeRow .treeRoleSelect.isDefault { color: #acbac8; }
  .permissionDialogBody .permissionDetailPane .blacklistedNote,
  .permissionDialogBody .blacklistedNote { color: #ffaaa4 !important; }
  .permissionDialogBody .organizationTree .treeRow .permissionBadge.blocked { background: #49302f; color: #ffaaa4; }
}
</style>
<style lang="less">
@media (max-width: 767px) {
  .el-dialog.folderPermissionDialog .phonePermissions.mobilePermission-existing .permissionDetailPane.withBlacklist { overflow-y: auto; }
  .el-dialog.folderPermissionDialog .phonePermissions.mobilePermission-existing .permissionDetailPane.withBlacklist > .roomBlacklist {
    flex: 1 0 260px !important;
    min-height: 260px;
  }
}
</style>

<style lang="less">
/* 左侧权限下拉框：黑白圆角菜单 */
.permissionDialogBody .organizationTree .treeRow .treeRoleDropdown { display: inline-flex; line-height: 1; }
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect {
  display: inline-flex; align-items: center; justify-content: space-between; gap: 5px;
  width: 76px; height: 26px; margin: 0; padding: 0 7px 0 9px; box-sizing: border-box;
  border: 1px solid #e4e4e7; border-radius: 7px; background: #fff; color: #18181b;
  font-family: inherit; font-size: 12px; font-weight: 500; line-height: 1; white-space: nowrap;
  cursor: pointer; box-shadow: 0 1px 2px rgba(0, 0, 0, .03);
  transition: background-color .15s ease, border-color .15s ease, color .15s ease;
}
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect.isDefault { color: #71717a; background: #fff; font-weight: 400; }
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect:hover:not(:disabled),
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect.isOpen { background: #f4f4f5; border-color: #d4d4d8; }
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect:focus { outline: none; }
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect:focus-visible { outline: 2px solid #18181b; outline-offset: 1px; }
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect:disabled { opacity: .65; cursor: default; }
.permissionDialogBody .organizationTree .treeRow .treeRoleChevron { flex: 0 0 auto; color: #71717a; transition: transform .18s ease; }
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect.isOpen .treeRoleChevron { transform: rotate(180deg); }
.permissionDialogBody .organizationTree .treeRow .treeRoleSpinner { flex: 0 0 auto; animation: treeRoleSpin .8s linear infinite; }
@keyframes treeRoleSpin { to { transform: rotate(360deg); } }

ul.el-dropdown-menu.el-popper.treeRoleMenu {
  min-width: 112px; box-sizing: border-box; padding: 4px; margin-top: 5px; margin-bottom: 5px;
  border: 1px solid #e4e4e7; border-radius: 10px; background: #fff;
  box-shadow: 0 8px 24px rgba(0, 0, 0, .08);
}
ul.el-dropdown-menu.el-popper.treeRoleMenu .popper__arrow { display: none; }
ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  box-sizing: border-box; margin: 0; padding: 6px 10px; border-radius: 7px;
  font-size: 12.5px; line-height: 18px; color: #3f3f46; background: transparent; white-space: nowrap; cursor: pointer;
}
ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item:not(.is-disabled):hover,
ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item:not(.is-disabled):focus { background: #f4f4f5; color: #18181b; outline: none; }
ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item.active { color: #18181b; font-weight: 600; }
ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item.is-disabled { color: #a1a1aa; cursor: not-allowed; }

body.isDark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect,
.productShell--dark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect { background: #27272a; border-color: #3f3f46; color: #f4f4f5; box-shadow: none; }
body.isDark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect.isDefault,
.productShell--dark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect.isDefault { color: #a1a1aa; }
body.isDark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect:hover:not(:disabled),
body.isDark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect.isOpen,
.productShell--dark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect:hover:not(:disabled),
.productShell--dark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect.isOpen { background: #3f3f46; border-color: #52525b; }
body.isDark .permissionDialogBody .organizationTree .treeRow .treeRoleChevron,
.productShell--dark .permissionDialogBody .organizationTree .treeRow .treeRoleChevron { color: #a1a1aa; }
body.isDark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect:focus-visible,
.productShell--dark .permissionDialogBody .organizationTree .treeRow button.treeRoleSelect:focus-visible { outline-color: #f4f4f5; }

ul.el-dropdown-menu.el-popper.treeRoleMenu.treeRoleMenu--dark,
body.isDark ul.el-dropdown-menu.el-popper.treeRoleMenu { background: #18181b; border-color: #3f3f46; box-shadow: 0 8px 24px rgba(0, 0, 0, .4); }
ul.el-dropdown-menu.el-popper.treeRoleMenu.treeRoleMenu--dark li.el-dropdown-menu__item,
body.isDark ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item { color: #d4d4d8; background: transparent; }
ul.el-dropdown-menu.el-popper.treeRoleMenu.treeRoleMenu--dark li.el-dropdown-menu__item:not(.is-disabled):hover,
ul.el-dropdown-menu.el-popper.treeRoleMenu.treeRoleMenu--dark li.el-dropdown-menu__item:not(.is-disabled):focus,
ul.el-dropdown-menu.el-popper.treeRoleMenu.treeRoleMenu--dark li.el-dropdown-menu__item.active,
body.isDark ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item:not(.is-disabled):hover,
body.isDark ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item:not(.is-disabled):focus,
body.isDark ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item.active { background: #27272a; color: #f4f4f5; }
ul.el-dropdown-menu.el-popper.treeRoleMenu.treeRoleMenu--dark li.el-dropdown-menu__item.is-disabled,
body.isDark ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item.is-disabled { color: #71717a; }

/* 右侧授权记录的权限下拉菜单保持一致 */
.el-select-dropdown.el-popper.permissionRolePopper { margin-top: 5px; border: 1px solid #e4e4e7; border-radius: 10px; background: #fff; box-shadow: 0 8px 24px rgba(0, 0, 0, .08); }
.el-select-dropdown.el-popper.permissionRolePopper .popper__arrow { display: none; }
.el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__list { padding: 4px; }
.el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__item { height: auto; padding: 6px 10px; border-radius: 7px; font-size: 12.5px; line-height: 18px; color: #3f3f46; background: transparent; }
.el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__item:hover,
.el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__item.hover { background: #f4f4f5; color: #18181b; }
.el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__item.selected { color: #18181b; font-weight: 600; }
body.isDark .el-select-dropdown.el-popper.permissionRolePopper { background: #18181b; border-color: #3f3f46; }
body.isDark .el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__item { color: #d4d4d8; background: transparent; }
body.isDark .el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__item:hover,
body.isDark .el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__item.hover,
body.isDark .el-select-dropdown.el-popper.permissionRolePopper .el-select-dropdown__item.selected { background: #27272a; color: #f4f4f5; }

@media (max-width: 767px) {
  .el-dialog.folderPermissionDialog .phonePermissions .organizationTree .treeRow button.treeRoleSelect { width: 82px; height: 36px; font-size: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .permissionDialogBody .treeRoleSelect, .permissionDialogBody .treeRoleChevron { transition: none !important; }
}

/* 桌面端：弹窗加高并垂直居中 */
@media (min-width: 901px) {
  .el-dialog.folderPermissionDialog.folderPermissionDialog:has(.permissionRedesign) {
    position: fixed; top: 0; right: 0; bottom: 0; left: 0;
    margin: auto !important; box-sizing: border-box;
    height: ~"min(84vh, 800px)";
    min-height: ~"min(580px, calc(100vh - 48px))";
    max-height: ~"calc(100vh - 48px)";
  }
  .el-dialog.folderPermissionDialog.folderPermissionDialog:has(.permissionRedesign) > .el-dialog__body {
    flex: 1 1 0; min-height: 0; padding-bottom: 16px; box-sizing: border-box;
  }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign {
    flex: 1 1 0; min-height: 0;
  }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign > .permissionHeader { flex: 0 0 auto; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .permissionWorkspace {
    flex: 1 1 0; min-height: 0; height: auto;
    grid-template-rows: ~"minmax(0, 1fr)";
  }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .organizationPane,
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .permissionDetailPane {
    height: auto; min-height: 0; max-height: none; box-sizing: border-box;
  }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .organizationTree {
    flex: 1 1 0; min-height: 0; overflow-y: auto;
  }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .permissionDetailPane.withBlacklist > .roomBlacklist {
    flex: 1 1 0 !important; min-height: 0; max-height: none !important;
  }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .permissionDetailPane.withBlacklist > .roomBlacklist > .blockedList {
    flex: 1 1 0; min-height: 0; max-height: none; overflow-x: hidden; overflow-y: auto;
  }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .permissionDetailPane.withBlacklist > .roomBlacklist > .blockedList > .empty { min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; box-sizing: border-box; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .existingSection { display: grid; flex: 1 1 0; min-height: 0; grid-template-columns: ~'minmax(0, 1fr) 190px'; align-content: stretch; grid-auto-rows: auto; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .existingSection > .existingList { grid-column: ~'1 / -1'; min-height: 0; overflow-x: hidden; overflow-y: auto; box-sizing: border-box; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .existingSection > .memberPager { margin: 0; justify-self: end; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .existingSection[data-layout='00'] { grid-template-rows: ~'auto minmax(0, 1fr)'; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .existingSection[data-layout='01'] { grid-template-rows: ~'auto minmax(0, 1fr) auto'; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .existingSection[data-layout='10'] { grid-template-rows: ~'auto auto minmax(0, 1fr)'; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .existingSection[data-layout='11'] { grid-template-rows: ~'auto auto minmax(0, 1fr) auto'; }
  .el-dialog.folderPermissionDialog.folderPermissionDialog .permissionRedesign .existingSection .existingEmpty { min-height: 100%; margin: 0; display: flex; align-items: center; justify-content: center; box-sizing: border-box; }
}
</style>

<style lang="less">
.permissionDialogBody .organizationTree .treeRow .treeRoleDropdown .treeRoleSelect,
.permissionDialogBody .organizationTree .treeRow button.treeRoleSelect { width: auto; min-width: 76px; max-width: 100%; }
.permissionDialogBody .organizationTree .treeRow .treeRoleControl { align-self: center; justify-self: end; }
ul.el-dropdown-menu.el-popper.treeRoleMenu { min-width: 132px; }
ul.el-dropdown-menu.el-popper.treeRoleMenu .treeRoleDefaultHint { margin-left: 5px; font-size: 11px; font-weight: 400; color: #a1a1aa; }
ul.el-dropdown-menu.el-popper.treeRoleMenu li.el-dropdown-menu__item.active { background: #f4f4f5; }
ul.el-dropdown-menu.el-popper.treeRoleMenu.treeRoleMenu--dark li.el-dropdown-menu__item.active { background: #27272a; }
@media (max-width: 767px) {
 .el-dialog.folderPermissionDialog .phonePermissions .organizationTree .treeRow button.treeRoleSelect { width: auto; min-width: 82px; }
}
</style>

<style lang="less">
@media (max-width: 767px) {
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 40px; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle h2 { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 20px; line-height: 28px; font-weight: 600; color: #18181b; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitleActions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: 0 0 auto; margin-left: auto; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch { display: inline-flex; align-items: center; gap: 6px; margin: 0; min-height: 36px; color: #52525b; font-size: 13px; line-height: 1; white-space: nowrap; cursor: pointer; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch { display: inline-flex; align-items: center; flex: 0 0 auto; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch__core {  border-color: #d4d4d8; background: #e4e4e7; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch__core::after { background-color: #fff; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch.is-checked .el-switch__core { border-color: #18181b; background: #18181b; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; gap: 4px; width: auto; height: 36px; min-height: 36px; min-width: 0; padding: 0 10px; box-sizing: border-box; border: 1px solid #18181b; border-radius: 10px; background: #18181b; color: #fff; font-family: inherit; font-size: 13px; line-height: 1; white-space: nowrap; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd:active { background: #3f3f46; border-color: #3f3f46; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd:focus-visible { outline: 2px solid #18181b; outline-offset: 2px; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd svg { display: block; flex: 0 0 auto; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd b { font-weight: 500; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd .phoneAddCount { position: static; display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; margin-left: 2px; padding: 0 5px; box-sizing: border-box; border-radius: 9px; background: #fff; color: #18181b; font-size: 11px; font-weight: 600; line-height: 18px; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTop .phoneClose, .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTop .phoneBack { background: #f4f4f5; color: #18181b; }
  @media (max-width: 389px) {
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle { gap: 5px; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle h2 { font-size: 18px; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitleActions { gap: 6px; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch { gap: 4px; font-size: 12px; }
  .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd { padding: 0 8px; gap: 3px; font-size: 12px; }
  }
  @media (max-width: 359px) { .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle { flex-wrap: wrap; } }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle h2 { color: #f4f4f5; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch { color: #d4d4d8; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch__core { background: #3f3f46; border-color: #52525b; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch__core::after { background: #d4d4d8; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch.is-checked .el-switch__core { background: #f4f4f5; border-color: #f4f4f5; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch.is-checked .el-switch__core::after { background: #18181b; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd { background: #f4f4f5; border-color: #f4f4f5; color: #18181b; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd:active { background: #d4d4d8; border-color: #d4d4d8; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd:focus-visible { outline-color: #f4f4f5; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd .phoneAddCount { background: #18181b; color: #f4f4f5; }
  body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTop .phoneClose, body.isDark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTop .phoneBack { background: #27272a; color: #f4f4f5; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle h2 { color: #f4f4f5; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch { color: #d4d4d8; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch__core { background: #3f3f46; border-color: #52525b; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch__core::after { background: #d4d4d8; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch.is-checked .el-switch__core { background: #f4f4f5; border-color: #f4f4f5; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch.is-checked .el-switch__core::after { background: #18181b; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd { background: #f4f4f5; border-color: #f4f4f5; color: #18181b; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd:active { background: #d4d4d8; border-color: #d4d4d8; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd:focus-visible { outline-color: #f4f4f5; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .phoneAdd .phoneAddCount { background: #18181b; color: #f4f4f5; }
  .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTop .phoneClose, .productShell--dark .el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTop .phoneBack { background: #27272a; color: #f4f4f5; }
}
</style>

<style lang="less">
@media (max-width: 767px) {
.el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch > span { flex: 0 0 auto; white-space: nowrap; }
.el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch { flex: 0 0 auto !important; }
.el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch__core { flex: 0 0 auto; border-radius: 20px; }
.el-dialog.folderPermissionDialog .phonePermissions .phoneHeading .phoneTitle .modeSwitch .el-switch:not(.is-checked) .el-switch__core { transition: none; }
}
</style>
