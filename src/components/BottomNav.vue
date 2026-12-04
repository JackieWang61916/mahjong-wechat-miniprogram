<script setup lang="ts">
import { ref } from 'vue'
import { onPageShow } from '@dcloudio/uni-app'
import { masterIcons } from '../assets/master-icons'
import { useLanguage } from '../adapters/language'
import { openSection, type Section } from '../adapters/navigation'
import { loadNavCollapsed, saveNavCollapsed } from '../adapters/storage'

type TouchEventLike = {
  touches?: ArrayLike<{ clientX: number; clientY: number }>
  changedTouches?: ArrayLike<{ clientX: number; clientY: number }>
}

defineProps<{ active: Section }>()
const { tr } = useLanguage()
const collapsed = ref(loadNavCollapsed())
onPageShow(() => { collapsed.value = loadNavCollapsed() })
let gestureStart: { x: number; y: number } | null = null
let lastSwipeAt = 0

function setCollapsed(value: boolean) {
  collapsed.value = value
  saveNavCollapsed(value)
}

function toggleNav() {
  if (Date.now() - lastSwipeAt < 350) return
  setCollapsed(!collapsed.value)
}

function beginGesture(event: TouchEventLike) {
  const touch = event.touches?.[0]
  gestureStart = touch ? { x: touch.clientX, y: touch.clientY } : null
}

function endGesture(event: TouchEventLike) {
  const touch = event.changedTouches?.[0]
  if (!gestureStart || !touch) return
  const deltaY = touch.clientY - gestureStart.y
  const deltaX = touch.clientX - gestureStart.x
  gestureStart = null
  if (Math.abs(deltaY) < 24 || Math.abs(deltaY) <= Math.abs(deltaX)) return
  lastSwipeAt = Date.now()
  setCollapsed(deltaY > 0)
}

</script>

<template>
  <view
    class="bottom-nav"
    :class="{ 'is-collapsed': collapsed }"
    @touchstart="beginGesture"
    @touchend="endGesture"
    @touchcancel="gestureStart = null"
  >
    <button class="nav-handle top-handle" :aria-label="collapsed ? tr('展开底部导航', 'Expand navigation') : tr('收起底部导航', 'Collapse navigation')" :aria-expanded="!collapsed" @tap.stop="toggleNav"><view class="handle-line"></view></button>
    <view v-if="!collapsed" class="nav-tabs">
      <button class="nav-tab" :class="{ active: active === 'home' }" :aria-current="active === 'home' ? 'page' : undefined" @tap="openSection('home')">
        <image class="tab-icon" :src="masterIcons.home" mode="aspectFit" aria-hidden="true" /><text>{{ tr('主页', 'Home') }}</text>
      </button>
      <button class="nav-tab" :class="{ active: active === 'score' }" :aria-current="active === 'score' ? 'page' : undefined" @tap="openSection('score')">
        <image class="tab-icon" :src="masterIcons.score" mode="aspectFit" aria-hidden="true" /><text>{{ tr('计分', 'Score') }}</text>
      </button>
      <button class="nav-tab" :class="{ active: active === 'history' }" :aria-current="active === 'history' ? 'page' : undefined" @tap="openSection('history')">
        <image class="tab-icon" :src="masterIcons.history" mode="aspectFit" aria-hidden="true" /><text>{{ tr('历史', 'History') }}</text>
      </button>
    </view>
  </view>
</template>

<style scoped>
.bottom-nav { position: fixed; display: flex; align-items: center; touch-action: none; z-index: 15; left: 50%; bottom: var(--bottom-nav-offset); width: calc(100vw - 16px - 48rpx); height: var(--bottom-nav-height); max-width: 460px; box-sizing: border-box; padding: 0 8px; transform: translateX(-50%); border: 1px solid rgba(209, 221, 219, .85); border-radius: 24px; background: rgba(255, 255, 255, .84); box-shadow: 0 8px 28px rgba(17, 58, 55, .13); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); transition: width .2s ease, border-radius .2s ease; }
.nav-handle { display: flex; align-items: center; justify-content: center; flex: 0 0 24px; height: 44px; margin: 0; padding: 0; border: 0; border-radius: 12px; background: transparent; line-height: 1; }
.nav-handle::after, .nav-tab::after { border: 0; }
.handle-line { width: 14px; height: 3px; border-radius: 3px; background: #aebdb9; }
.nav-tabs { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
.nav-tab { display: flex; align-items: center; justify-content: center; gap: 7px; min-width: 0; min-height: 44px; margin: 0; padding: 4px 8px; border: 0; border-radius: 14px; color: #6b7c78; background: transparent; font-size: 14px; font-weight: 600; line-height: 1.25; }
.nav-tab.active { color: #111827; background: rgba(255, 255, 255, .62); font-weight: 800; }
.tab-icon { flex: 0 0 auto; width: 21px; height: 21px; opacity: .66; }
.nav-tab.active .tab-icon { opacity: 1; }
.bottom-nav.is-collapsed { width: 88px; height: 30px; border-radius: 18px; }
.is-collapsed .top-handle { flex: 1; height: 28px; }
.is-collapsed .handle-line { width: 38px; }
.nav-tab:focus-visible, .nav-handle:focus-visible { outline: 2px solid #0f766e; outline-offset: 2px; }
@media (max-width: 360px) {
  .nav-tab { gap: 4px; padding-inline: 3px; font-size: 13px; }
}
@media (prefers-reduced-motion: reduce) { .bottom-nav { transition: none; } }
</style>
