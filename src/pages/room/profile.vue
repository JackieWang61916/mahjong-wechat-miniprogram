<script setup lang="ts">
import { ref } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { showMessage } from '../../adapters/feedback'
import { callRoom, getRoomMessage } from '../../room/client'
import type { RoomAvatar, RoomProfile } from '../../room/types'
import RoomProfileFields from './RoomProfileFields.vue'

const profile = ref<RoomProfile | null>(null)
const nickname = ref('')
const avatar = ref<RoomAvatar>()
const preparing = ref(false)
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const saveError = ref('')
let disposed = false

onLoad(loadProfile)
onUnload(() => { disposed = true })

async function loadProfile() {
  if (loading.value) return
  loading.value = true
  loadError.value = ''
  try {
    const account = await callRoom('getProfile', {})
    if (disposed) return
    profile.value = account
    nickname.value = account?.nickname ?? ''
  } catch (error) {
    if (!disposed) loadError.value = getRoomMessage(error)
  } finally {
    loading.value = false
  }
}

async function save() {
  if (loading.value || loadError.value || saving.value || preparing.value) return
  const name = nickname.value.trim().normalize('NFC')
  if (!name) {
    saveError.value = '请输入昵称。'
    return
  }
  saving.value = true
  saveError.value = ''
  try {
    const next = await callRoom('saveProfile', { nickname: name, ...(avatar.value ? { avatar: avatar.value } : {}) })
    if (disposed) return
    profile.value = next
    nickname.value = next.nickname
    avatar.value = undefined
    showMessage('已保存个人资料')
  } catch (error) {
    if (!disposed) saveError.value = getRoomMessage(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <view class="room-entry-page">
    <text class="room-entry-title">我的资料</text>
    <text class="room-entry-description">资料跟随当前微信账号，用于以后创建或加入房间。</text>
    <view class="room-entry-panel">
      <text v-if="loading" class="room-meta" aria-live="polite">正在读取资料…</text>
      <template v-else-if="loadError">
        <text class="room-error" aria-live="polite">{{ loadError }}</text>
        <button class="room-button full" @tap="loadProfile">重新读取</button>
      </template>
      <template v-else>
        <RoomProfileFields v-model:nickname="nickname" v-model:avatar="avatar" v-model:preparing="preparing"
          :saved-avatar-url="profile?.avatarUrl" :disabled="saving" @confirm="save" />
        <text class="room-meta profile-note">头像选填，加入房间后向同房选手展示。</text>
        <button class="room-button primary full" :loading="saving" :disabled="saving || preparing" @tap="save">保存资料</button>
        <text v-if="saveError" class="room-error" aria-live="polite">{{ saveError }}</text>
      </template>
    </view>
  </view>
</template>

<style scoped src="./entry.css"></style>
<style scoped>
.profile-note { margin-top: 16rpx; }
</style>
