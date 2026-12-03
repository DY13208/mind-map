<template>
  <div class="profilePage">
    <div class="profileTop">
      <button type="button" class="profileBack" aria-label="返回首页" @click="goBack">
        <i class="el-icon-arrow-left" aria-hidden="true"></i><span>返回首页</span>
      </button>
    </div>
    <section v-if="profile" class="profileCard" aria-label="个人信息">
      <UserAvatar :person="profile" :size="64" fallback="我" />
      <div class="profileMeta">
        <h1>{{ profile.name }}</h1>
        <p><span class="metaLabel">账号</span>{{ profile.id }}</p>
      </div>
      <div v-if="profile.superAdmin" class="adminMode">
        <div class="adminModeControl">
          <span id="adminModeLabel">超级管理员模式</span>
          <button type="button" role="switch" aria-labelledby="adminModeLabel"
            :aria-checked="profile.adminViewMode ? 'true' : 'false'"
            :disabled="adminModeBusy" :class="['adminModeSwitch', { active: profile.adminViewMode }]"
            @click="toggleAdminMode">{{ adminModeBusy ? '切换中…' : profile.adminViewMode ? '已开启' : '已关闭' }}</button>
        </div>
        <p>{{ profile.adminViewMode ? '已开启全局管理，可查看所有用户的 WCPD' : '按当前账号的正常权限访问' }}</p>
        <p v-if="adminModeError" class="profileError" role="alert">{{ adminModeError }}</p>
      </div>
    </section>
    <p v-else-if="profileError" class="profileError">{{ profileError }}</p>

    <h2 class="sectionTitle">编辑活动</h2>
    <ContributionSkyline :data="activity" :end-date="endDate" :note="activityNote" />
  </div>
</template>

<script>
import productService from '@/services/productService'
import UserAvatar from '@/components/UserAvatar.vue'
import ContributionSkyline from '@/components/ContributionSkyline.vue'

export default {
  name: 'ProfilePage',
  components: { UserAvatar, ContributionSkyline },
  data() {
    return {
      profile: null,
      profileError: '',
      adminModeBusy: false,
      adminModeError: '',
      activity: [],
      endDate: null,
      activityNote: ''
    }
  },
  async created() {
    try {
      this.profile = await productService.getProfile()
    } catch (err) {
      this.profileError = (err && err.message) || '无法获取用户信息'
    }
    this.loadActivity()
  },
  methods: {
    async toggleAdminMode() {
      if (this.adminModeBusy || !this.profile || !this.profile.superAdmin) return
      this.adminModeBusy = true
      this.adminModeError = ''
      try {
        const user = await productService.setAdminViewMode(!this.profile.adminViewMode)
        this.profile = { ...this.profile, ...user }
        if (typeof BroadcastChannel === 'function') {
          const channel = new BroadcastChannel('wcpd-admin-mode')
          channel.postMessage('changed')
          channel.close()
        }
        window.location.reload()
      } catch (err) {
        this.adminModeError = (err && err.message) || '切换失败，请刷新后重试'
      } finally {
        this.adminModeBusy = false
      }
    },
    async loadActivity() {
      try {
        const res = await productService.getMyActivity(371)
        this.activity = Array.isArray(res && res.days) ? res.days : []
        if (res && res.today) this.endDate = res.today
        if (!this.activity.length) this.activityNote = '暂无编辑记录，开始编辑脑图后这里会点亮。'
      } catch (err) {
        this.activity = []
        this.activityNote = '编辑活动暂时无法加载，稍后刷新重试。'
      }
    },
    goBack() {
      this.$router.push('/files')
    }
  }
}
</script>

<style lang="less" scoped>
.profilePage {
  max-width: 1080px;
  margin: 0 auto;
  padding: 20px 28px 40px;
  color: #1f2328;
}
.profileTop {
  margin-bottom: 14px;
}
.profileBack {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px 6px 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #52665f;
  font-size: 13px;
  cursor: pointer;
  &:hover {
    background: #e8f4ef;
    color: #087854;
  }
  &:focus-visible {
    outline: 2px solid #087854;
    outline-offset: 2px;
  }
}
.profileCard {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 20px 22px;
  border: 1px solid #e5e7eb;
  border-radius: 14px;
  background: #fff;
  margin-bottom: 24px;
}
.profileMeta {
  min-width: 0;
  h1 {
    margin: 0 0 6px;
    font-size: 22px;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0;
    font-size: 13px;
    color: #6b7280;
    overflow-wrap: anywhere;
  }
}
.adminMode {
  margin-left: auto;
  p { margin: 8px 0 0; font-size: 12px; color: #6b7280; }
}
.adminModeControl { display: flex; align-items: center; gap: 12px; font-size: 14px; }
.adminModeSwitch {
  padding: 7px 12px; border: 1px solid #cbd5d1; border-radius: 18px;
  background: #f1f3f4; color: #52665f; cursor: pointer;
  &.active { background: #087854; color: #fff; border-color: #087854; }
  &:disabled { opacity: .65; cursor: wait; }
  &:focus-visible { outline: 2px solid #087854; outline-offset: 3px; }
}
.metaLabel {
  margin-right: 8px;
  padding: 2px 6px;
  border-radius: 4px;
  background: #f1f3f4;
  color: #64727d;
  font-size: 12px;
}
.sectionTitle {
  font-size: 15px;
  margin: 0 0 10px;
}
.profileError {
  color: #9a6641;
  font-size: 13px;
}
@media (max-width: 560px) {
  .profileCard { flex-wrap: wrap; }
  .adminMode { margin-left: 0; width: 100%; }
  .profilePage {
    padding: 14px 14px 30px;
  }
}
</style>
<style lang="less">
:is(body.isDark, html.shellDark) .profilePage {
  color: #e6e8eb;
  .profileCard {
    background: #1f2329;
    border-color: #3a3d42;
  }
  .profileMeta p {
    color: #9aa0a6;
  }
  .metaLabel {
    background: #2c3036;
    color: #b4bac0;
  }
  .adminMode p { color: #9aa0a6; }
  .adminModeSwitch:not(.active) { background: #2c3036; color: #b4bac0; border-color: #52665f; }
  .profileBack {
    color: #b4bac0;
    &:hover {
      background: #2c3036;
      color: #4cc596;
    }
  }
}
</style>
