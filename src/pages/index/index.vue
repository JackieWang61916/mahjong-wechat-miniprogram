<script setup lang="ts">
import { ref } from 'vue'
import { onShareAppMessage, onShow } from '@dcloudio/uni-app'
import BottomNav from '../../components/BottomNav.vue'
import { masterIcons } from '../../assets/master-icons'
import { useLanguage } from '../../adapters/language'
import { getAppShareMessage, openNewMatch, openSection } from '../../adapters/navigation'
import { loadMatchCount } from '../../adapters/storage'
// #ifdef MP-WEIXIN
import { onHide, onReady, onUnload } from '@dcloudio/uni-app'
import { showMessage } from '../../adapters/feedback'
import { canRestartFromHome } from '../../adapters/navigation'
import { miniProgramVersion, wechatUpdates } from '../../adapters/wechat-update'
// #endif

const { tr, toggleLanguage } = useLanguage()
const matchCount = ref(0)
onShow(() => { matchCount.value = loadMatchCount() })
// #ifdef MP-WEIXIN
onShareAppMessage(getAppShareMessage)
const currentVersion = miniProgramVersion(process.env.UNI_APP_VERSION_NAME || '')
const { prompt: showUpdate, available: updateAvailable, open: openUpdate, later: updateLater } = wechatUpdates
let rendered = false
let shown = false
const safeHome = () => shown && rendered && canRestartFromHome()
onShow(() => {
  shown = true
  if (rendered) wechatUpdates.enterHome(safeHome)
})
onReady(() => {
  rendered = true
  if (shown) wechatUpdates.enterHome(safeHome)
})
function leaveHome() {
  shown = false
  wechatUpdates.leaveHome(safeHome)
}
onHide(leaveHome)
onUnload(leaveHome)

function restartForUpdate() {
  if (wechatUpdates.confirm() === false) {
    showMessage(tr('暂时无法更新，请稍后重试', 'Could not restart. Please try again later.'))
  }
}
// #endif
</script>

<template>
  <view class="home-page">
    <view class="hero">
      <text class="eyebrow">MCR SCOREKEEPER</text>
      <text class="title">国标麻将计分</text>
    </view>
    <view class="entry-list">
      <button class="entry-card primary-entry" @tap="openNewMatch">
        <view class="entry-icon"><image class="entry-symbol" :src="masterIcons.newMatch" mode="aspectFit" aria-hidden="true" /></view>
        <view class="entry-copy"><text class="entry-title">{{ tr('新建对局', 'New match') }}</text></view>
        <image class="arrow" :src="masterIcons.chevronLight" mode="aspectFit" aria-hidden="true" />
      </button>
      <button class="entry-card" @tap="openSection('history')">
        <view class="entry-icon entry-icon-dark"><image class="entry-symbol" :src="masterIcons.historyLight" mode="aspectFit" aria-hidden="true" /></view>
        <view class="entry-copy"><text class="entry-title">{{ tr('历史对局', 'Match history') }}</text></view>
        <text class="history-count">{{ matchCount }}</text>
        <image class="arrow" :src="masterIcons.chevron" mode="aspectFit" aria-hidden="true" />
      </button>
      <!-- #ifdef MP-WEIXIN -->
      <navigator class="entry-card primary-entry" url="/pages/room/index">
        <view class="entry-icon"><image class="entry-symbol" :src="masterIcons.multiplayer" mode="aspectFit" aria-hidden="true" /></view>
        <view class="entry-copy"><text class="entry-title">{{ tr('多人房间', 'Multiplayer room') }}</text></view>
        <image class="arrow" :src="masterIcons.chevronLight" mode="aspectFit" aria-hidden="true" />
      </navigator>
      <navigator class="entry-card" url="/pages/room/cloud-history">
        <view class="entry-icon entry-icon-dark"><image class="entry-symbol" :src="masterIcons.cloudHistory" mode="aspectFit" aria-hidden="true" /></view>
        <view class="entry-copy"><text class="entry-title">{{ tr('云端对局', 'Cloud matches') }}</text></view>
        <image class="arrow" :src="masterIcons.chevron" mode="aspectFit" aria-hidden="true" />
      </navigator>
      <!-- #endif -->
      <button class="language-button" :aria-label="tr('切换为英语', 'Switch to Chinese')" @tap="toggleLanguage">{{ tr('English', '中文') }}</button>
    </view>
    <!-- #ifdef MP-WEIXIN -->
    <view class="home-version">
      <button v-if="updateAvailable" class="version-update" @tap="openUpdate">
        v{{ currentVersion }} · {{ tr('新版已就绪，点击更新', 'Update available') }}
      </button>
      <text v-else>{{ tr('版本', 'Version') }} v{{ currentVersion }}</text>
    </view>
    <view v-if="showUpdate" class="update-mask" @touchmove.stop.prevent>
      <view class="update-card" role="dialog" aria-modal="true" :aria-label="tr('发现新版本', 'Update available')">
        <text class="update-title">{{ tr('发现新版本', 'Update available') }}</text>
        <text class="update-copy">{{ tr('新版已下载，重启小程序即可使用。已保存的对局和草稿会保留。', 'Restart to use the new version. Saved matches and drafts will be kept.') }}</text>
        <view class="update-actions">
          <button class="update-later" @tap.stop="updateLater">{{ tr('稍后更新', 'Later') }}</button>
          <button class="update-now" @tap.stop="restartForUpdate">{{ tr('立即更新', 'Update now') }}</button>
        </view>
      </view>
    </view>
    <!-- #endif -->
    <BottomNav active="home" />
  </view>
</template>

<style scoped>
.home-page { position: relative; box-sizing: border-box; min-height: calc(100vh - var(--window-top, 0px) - var(--window-bottom, 0px)); padding: 56rpx 32rpx calc(100px + env(safe-area-inset-bottom)); color: var(--ui-ink); background: var(--ui-bg); }
.hero { text-align: center; }
.eyebrow { display: block; margin-bottom: 14rpx; color: var(--ui-accent); font-size: 18rpx; font-weight: 900; letter-spacing: 2rpx; }
.title { display: block; font-size: 48rpx; font-weight: 900; letter-spacing: -1rpx; }
.entry-list { position: absolute; top: 43%; left: 32rpx; right: 32rpx; display: grid; justify-items: center; gap: 18rpx; transform: translateY(-50%); }
.entry-card { display: flex; align-items: center; gap: 20rpx; width: 100%; max-width: 560rpx; min-height: 112rpx; margin: 0; padding: 22rpx; box-sizing: border-box; border: 1px solid var(--ui-line); border-radius: 16rpx; color: var(--ui-ink); background: var(--ui-surface); text-align: left; box-shadow: 0 5rpx 18rpx rgba(17, 58, 55, .04); line-height: 1.4; }
.entry-card::after { border: 0; }
.primary-entry { color: #fff; border-color: var(--ui-ink); background: var(--ui-ink); }
.entry-icon { display: grid; place-items: center; flex: 0 0 auto; width: 52rpx; height: 52rpx; border-radius: 10rpx; color: var(--ui-accent); background: var(--ui-accent-soft); }
.primary-entry .entry-icon { color: var(--ui-ink); background: #fff; }
.entry-symbol { width: 37rpx; height: 37rpx; }
.entry-icon-dark { background: #111; }
.entry-copy { flex: 1; min-width: 0; }
.entry-title { font-size: 25rpx; font-weight: 900; }
.arrow { flex-shrink: 0; width: 29rpx; height: 29rpx; }
.history-count { min-width: 32rpx; color: var(--ui-accent); font-size: 20rpx; font-weight: 900; text-align: center; }
.language-button {
  position: absolute;
  top: calc(100% + 14px);
  left: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  margin: 0;
  padding: 0 14px;
  transform: translateX(-50%);
  border: 1px solid var(--ui-line);
  border-radius: 16px;
  color: var(--ui-muted);
  background: var(--ui-surface);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
}
@media (max-height: 520px) {
  .home-page { min-height: 100vh; padding-top: 24rpx; }
  .entry-list { position: static; margin-top: 32rpx; transform: none; }
  .language-button { position: static; transform: none; }
}
/* #ifdef MP-WEIXIN */
.home-version { position: absolute; left: 0; right: 0; bottom: calc(var(--bottom-nav-space) + 6px); display: flex; align-items: center; justify-content: center; min-height: 36px; color: var(--ui-muted); font-size: 12px; }
.version-update { margin: 0; padding: 0 12px; background: transparent; color: var(--ui-accent); font-size: 12px; line-height: 40px; }
.update-mask { position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 30; display: flex; justify-content: center; align-items: center; padding: 20px; background: rgba(0, 0, 0, .42); }
.update-card { width: 100%; max-width: 320px; max-height: 100%; overflow-y: auto; padding: 20px 16px 16px; border-radius: 14px; background: var(--ui-surface); box-sizing: border-box; }
.update-title { display: block; font-size: 18px; font-weight: 700; }
.update-copy { display: block; margin: 10px 0 18px; font-size: 14px; line-height: 1.6; color: #4b5563; }
.update-actions { display: flex; gap: 8px; }
.update-later, .update-now { flex: 1; margin: 0; padding: 0 4px; border: 1px solid #292929; border-radius: 7px; font-size: 15px; font-weight: 650; line-height: 42px; }
.update-later { color: #292929; background: var(--ui-surface); }
.update-now { color: #fff; background: #292929; }
@media (max-height: 620px), (min-width: 480px) and (max-height: 940px) {
  .home-page { padding-bottom: calc(var(--bottom-nav-space) + 62px); }
  .entry-list { position: static; margin-top: 32px; transform: none; }
  .language-button { position: static; transform: none; }
}
/* #endif */
</style>
