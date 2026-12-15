<script setup lang="ts">
import { ref } from 'vue'
import { onPageShow } from '@dcloudio/uni-app'
import { masterIcons } from '../assets/master-icons'
import { useLanguage } from '../adapters/language'
import { openSection, useNavGesture, type Section } from '../adapters/navigation'
import { loadNavCollapsed, saveNavCollapsed } from '../adapters/storage'

defineProps<{ active: Section }>()
const { tr } = useLanguage()
const collapsed = ref(loadNavCollapsed())
onPageShow(() => { collapsed.value = loadNavCollapsed() })
const { toggleNav, beginGesture, endGesture, cancelGesture } = useNavGesture(collapsed, saveNavCollapsed)
</script>

<template>
  <view
    class="bottom-nav"
    :class="{ 'is-collapsed': collapsed }"
    @touchstart="beginGesture"
    @touchend="endGesture"
    @touchcancel="cancelGesture"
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

<style scoped src="./bottom-nav.css"></style>
