<script setup lang="ts">
import { ref } from 'vue'
import { masterIcons } from '../../assets/master-icons'
import { useLanguage } from '../../adapters/language'
import { goHome, useNavGesture } from '../../adapters/navigation'

const emit = defineEmits<{ refresh: [] }>()
const { tr } = useLanguage()
const collapsed = ref(false)
const { toggleNav, beginGesture, endGesture, cancelGesture } = useNavGesture(collapsed)

function openRooms() {
  uni.redirectTo({ url: '/pages/room/index' })
}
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
      <button class="nav-tab" @tap="goHome('user')">
        <image class="tab-icon" :src="masterIcons.home" mode="aspectFit" aria-hidden="true" /><text>{{ tr('主页', 'Home') }}</text>
      </button>
      <button class="nav-tab active" aria-current="page" @tap="emit('refresh')">
        <image class="tab-icon" :src="masterIcons.score" mode="aspectFit" aria-hidden="true" /><text>{{ tr('计分', 'Score') }}</text>
      </button>
      <button class="nav-tab" @tap="openRooms">
        <image class="tab-icon" :src="masterIcons.history" mode="aspectFit" aria-hidden="true" /><text>{{ tr('房间', 'Rooms') }}</text>
      </button>
    </view>
  </view>
</template>

<style scoped src="../../components/bottom-nav.css"></style>
