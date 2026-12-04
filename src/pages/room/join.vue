<script setup lang="ts">
import { ref } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { callRoom, getRoomMessage } from '../../room/client'
import type { RoomSnapshot } from '../../room/types'
import { roomPagePath } from './page-path'

const name = ref('')
const roomId = ref('')
const token = ref('')
const busy = ref(false)
const opening = ref(false)
const errorMessage = ref('')
let disposed = false

onLoad((options) => {
  roomId.value = options?.roomId ?? ''
  token.value = options?.token ?? ''
  if (!roomId.value) {
    errorMessage.value = '邀请缺少房间信息，请让房主重新发送。'
    return
  }
  void resumeRoom(true)
})

onUnload(() => { disposed = true })

function goToRooms() {
  uni.redirectTo({ url: '/pages/room/index' })
}

function openRoom(snapshot: RoomSnapshot) {
  if (disposed || opening.value) return
  opening.value = true
  uni.redirectTo({
    url: roomPagePath(snapshot),
    fail: () => {
      opening.value = false
      errorMessage.value = '打开房间失败，请重试。'
    },
  })
}

async function resumeRoom(silent = false) {
  if (!roomId.value || busy.value || opening.value) return
  errorMessage.value = ''
  busy.value = true
  try {
    const result = await callRoom('get', { roomId: roomId.value })
    if (result.snapshot) openRoom(result.snapshot)
  } catch (error) {
    if (!disposed && (!silent || !token.value)) errorMessage.value = getRoomMessage(error)
  } finally {
    busy.value = false
  }
}

async function joinRoom() {
  if (!roomId.value || !token.value || busy.value || opening.value) return
  const normalized = name.value.trim()
  if (!normalized) {
    errorMessage.value = '请输入你的选手称呼。'
    return
  }
  errorMessage.value = ''
  busy.value = true
  try {
    openRoom(await callRoom('join', { roomId: roomId.value, token: token.value, name: normalized }))
  } catch (error) {
    if (!disposed) errorMessage.value = getRoomMessage(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <view class="room-entry-page">
    <text class="room-entry-title">加入计分房间</text>
    <text class="room-entry-description">入座后即可查看房主录入的盘分、总分和排名。</text>

    <view v-if="roomId && token" class="room-entry-panel">
      <text class="room-field-label">你的选手称呼</text>
      <input v-model="name" class="room-name-input" maxlength="12" placeholder="输入本房显示的名字"
        :disabled="busy || opening" confirm-type="done" @confirm="joinRoom" />
      <button class="room-button primary full" :loading="busy" :disabled="busy || opening" @tap="joinRoom">加入房间</button>
      <button class="room-button full" :disabled="busy || opening" @tap="resumeRoom()">恢复已有座位</button>
      <text v-if="errorMessage" class="room-error">{{ errorMessage }}</text>
    </view>
    <view v-else class="room-entry-panel">
      <text v-if="errorMessage" class="room-error">{{ errorMessage }}</text>
      <text v-else class="room-meta">{{ roomId ? '正在校验你的座位…' : '请从房主发来的邀请卡进入。' }}</text>
      <button v-if="roomId" class="room-button primary full" :loading="busy" :disabled="busy || opening" @tap="resumeRoom()">重试校验座位</button>
    </view>

    <button class="room-button full" :disabled="opening" @tap="goToRooms">返回多人房间</button>
  </view>
</template>

<style scoped src="./entry.css"></style>
