<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { prepareRoomAvatar } from '../../room/avatar'
import type { RoomAvatar } from '../../room/types'

const props = defineProps<{
  nickname: string
  avatar?: RoomAvatar
  preparing: boolean
  savedAvatarUrl?: string
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:nickname': [value: string]
  'update:avatar': [value: RoomAvatar]
  'update:preparing': [value: boolean]
  confirm: []
}>()

const avatarError = ref('')
const avatarUrl = computed(() => props.avatar
  ? `data:${props.avatar.mime};base64,${props.avatar.data}`
  : props.savedAvatarUrl)
let disposed = false
let preparingAvatar = false

onBeforeUnmount(() => {
  disposed = true
  if (preparingAvatar) emit('update:preparing', false)
})

function updateNickname(event: Event) {
  const value = (event as CustomEvent<{ value?: string }>).detail?.value
  if (typeof value === 'string') emit('update:nickname', value)
}

function confirmNickname(event: Event) {
  updateNickname(event)
  emit('confirm')
}

async function chooseAvatar(event: { detail?: { avatarUrl?: string } }) {
  const path = event.detail?.avatarUrl
  if (!path || props.disabled || preparingAvatar) return
  preparingAvatar = true
  avatarError.value = ''
  emit('update:preparing', true)
  try {
    const avatar = await prepareRoomAvatar(path)
    if (!disposed) emit('update:avatar', avatar)
  } catch (error) {
    if (!disposed) avatarError.value = error instanceof Error ? error.message : '头像处理失败，请重新选择。'
  } finally {
    preparingAvatar = false
    if (!disposed) emit('update:preparing', false)
  }
}
</script>

<template>
  <view class="profile-fields">
    <button class="profile-avatar" open-type="chooseAvatar" :disabled="disabled || preparing"
      :loading="preparing" :aria-label="avatarUrl ? '更换头像' : '选择头像，选填'" @chooseavatar="chooseAvatar">
      <image v-if="avatarUrl && true" class="profile-avatar-photo" :src="avatarUrl" mode="aspectFill" />
      <text v-else>选头像</text>
    </button>
    <view class="profile-name">
      <text class="profile-nickname-label">昵称</text>
      <input class="profile-nickname" type="nickname" :value="nickname" maxlength="12"
        placeholder="输入或选用微信昵称" :disabled="disabled" confirm-type="done"
        @input="updateNickname" @change="updateNickname" @confirm="confirmNickname" />
    </view>
    <text v-if="avatarError && true" class="profile-avatar-error" aria-live="polite">{{ avatarError }}</text>
  </view>
</template>

<style scoped>
.profile-fields { display: grid; grid-template-columns: 104rpx minmax(0, 1fr); gap: 12rpx 18rpx; align-items: end; margin-top: 22rpx; }
.profile-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 104rpx;
  height: 104rpx;
  margin: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--ui-line);
  border-radius: 14rpx;
  color: var(--ui-accent);
  background: var(--ui-bg);
  font-size: 23rpx;
  line-height: 1;
}
.profile-avatar::after { border: 0; }
.profile-avatar-photo { width: 100%; height: 100%; }
.profile-name { min-width: 0; }
.profile-nickname-label { display: block; margin-bottom: 10rpx; font-size: 25rpx; font-weight: 650; }
.profile-nickname { box-sizing: border-box; width: 100%; height: 84rpx; padding: 0 20rpx; border: 1px solid var(--ui-line); border-radius: 12rpx; background: var(--ui-bg); font-size: 28rpx; }
.profile-avatar-error { grid-column: 1 / -1; color: var(--ui-danger); font-size: 24rpx; }
</style>
