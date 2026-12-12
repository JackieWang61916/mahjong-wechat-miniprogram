<script setup lang="ts">
import { ref } from 'vue'
import { onShareAppMessage, onShow } from '@dcloudio/uni-app'
import BottomNav from '../../components/BottomNav.vue'
import { masterIcons } from '../../assets/master-icons'
import { useLanguage } from '../../adapters/language'
import { getAppShareMessage, openNewMatch, openSection } from '../../adapters/navigation'
import { loadMatches } from '../../adapters/storage'
import type { MatchRecord } from '../../core/matches'

const { tr, toggleLanguage } = useLanguage()
const matches = ref<MatchRecord[]>([])
onShow(() => { matches.value = loadMatches() })
// #ifdef MP-WEIXIN
onShareAppMessage(getAppShareMessage)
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
        <text class="history-count">{{ matches.length }}</text>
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
@media (max-height: 620px) {
  .entry-list { position: static; margin-top: 32px; transform: none; }
  .language-button { position: static; transform: none; }
}
/* #endif */
</style>
