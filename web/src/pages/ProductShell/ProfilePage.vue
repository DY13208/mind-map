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
          <span class="adminModeSwitchHousing">
          <button type="button" role="switch" aria-labelledby="adminModeLabel"
            :aria-checked="profile.adminViewMode ? 'true' : 'false'"
            :aria-busy="adminModeBusy ? 'true' : 'false'"
            :disabled="adminModeBusy" :class="['adminModeSwitch', { active: profile.adminViewMode }]"
            @click="toggleAdminMode"><span class="adminModeThumb" aria-hidden="true"></span></button>
          </span>
          <span class="adminModeState" aria-live="polite">{{ adminModeBusy ? '切换中…' : profile.adminViewMode ? '已开启' : '已关闭' }}</span>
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
      this.profile = await productService.getProfile({ refresh: true })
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
.adminModeControl { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; font-size: 14px; }
.adminModeSwitchHousing { display: inline-flex; flex: 0 0 auto; padding: 4px 24px; }
.adminModeState { min-width: 42px; font-size: 12px; color: #64727d; }
.adminModeSwitch {
  position: relative; box-sizing: border-box; width: 120px; height: 48px;
  padding: 0; border: 4px solid rgba(58, 58, 58, .1); border-radius: 30px;
  background: rgba(0, 0, 0, .2); box-shadow: inset 0 0 6px rgba(0, 0, 0, .5);
  cursor: pointer; user-select: none;
  &::before, &::after {
    content: ''; position: absolute; top: 15px; width: 10px; height: 10px;
    box-sizing: border-box; border: 1px solid #111; border-radius: 50%;
    background: radial-gradient(circle at 45%, #616161, #969696);
    box-shadow: 0 2px 5px rgba(20, 20, 20, .5);
    transition: background .2s, border-color .2s, box-shadow .2s;
  }
  &::before { left: -24px; background: radial-gradient(circle at 45%, #ff3a3a, #ff7171); border-color: #742323; box-shadow: 0 2px 5px rgba(255, 67, 48, .6), inset 0 0 5px rgba(255, 159, 109, .5); }
  &::after { right: -24px; }
  &.active {
    .adminModeThumb { transform: translateX(57px); }
    &::before { background: radial-gradient(circle at 45%, #616161, #969696); border-color: #111; box-shadow: 0 2px 5px rgba(20, 20, 20, .5); }
    &::after { background: radial-gradient(circle at 45%, #b5ffb5, #79e379); border-color: #225d32; box-shadow: 0 2px 5px green, inset 0 0 5px green; }
  }
  &:disabled { opacity: .65; cursor: wait; }
  &:focus-visible { outline: 2px solid #087854; outline-offset: 3px; }
}
.adminModeThumb {
  position: absolute; top: 1px; left: 1px; width: 53px; height: 38px;
  box-sizing: border-box; border: 1px solid #1a1a1a; border-radius: 30px;
  background: linear-gradient(#4f4f4f, #2b2b2b);
  box-shadow: 0 0 4px rgba(0, 0, 0, .5), inset 0 1px 1px rgba(255, 255, 255, .1), inset 0 -2px rgba(0, 0, 0, .2);
  transition: transform .2s linear;
  &::before, &::after { content: ''; position: absolute; top: 2px; width: 21px; height: 32px; background: linear-gradient(to right, rgba(48, 48, 48, .4), rgba(34, 34, 34, .4)); }
  &::before { left: 2px; border-radius: 30px 10px 10px 30px; box-shadow: inset -2px 0 5px rgba(0, 0, 0, .2); }
  &::after { right: 2px; border-radius: 10px 30px 30px 10px; box-shadow: inset 2px 0 5px rgba(0, 0, 0, .2); }
}
@media (prefers-reduced-motion: reduce) {
  .adminModeThumb, .adminModeSwitch::before, .adminModeSwitch::after { transition: none; }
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
@media (max-width: 768px) {
  .profileCard {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 14px;
    padding: 16px;
  }
  .profileMeta h1 { font-size: 19px; }
  .adminMode {
    grid-column: span 2;
    margin: 0;
    border-top: 1px solid var(--ui-border, #e5e7eb);
    padding-top: 6px;
    p { margin-top: 0; line-height: 1.5; }
  }
  .adminModeControl { flex-wrap: nowrap; gap: 8px; }
  #adminModeLabel { flex: 1; font-weight: 600; }
  .adminModeState { min-width: 0; white-space: nowrap; }
  .adminModeSwitchHousing { order: 1; padding: 9px 0; }
  .adminModeSwitchHousing .adminModeSwitch {
    width: 46px; height: 26px;
    border: 0; background: #a6b0b7; box-shadow: none;
    // Extend the touch target to 44px without enlarging the track.
    &::before { inset: -9px 0; width: auto; height: auto; background: transparent; border: 0; box-shadow: none; }
    &::after { display: none; }
    &.active {
      background: #087854;
      .adminModeThumb { transform: translateX(20px); }
    }
  }
  .adminModeThumb {
    top: 3px; left: 3px; width: 20px; height: 20px;
    background: #fff; border: 0; box-shadow: 0 1px 3px #0003;
    &::before, &::after { display: none; }
  }
}
@media (max-width: 560px) {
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
  @media (min-width: 769px) {
    .adminModeSwitch { background: rgba(0, 0, 0, .35); border-color: rgba(255, 255, 255, .1); }
  }
  .adminMode { border-color: #3a3d42; }
  .adminModeState { color: #b4bac0; }
  .profileBack {
    color: #b4bac0;
    &:hover {
      background: #2c3036;
      color: #4cc596;
    }
  }
}
</style>
