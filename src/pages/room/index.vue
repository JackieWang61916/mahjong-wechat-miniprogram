<script setup lang="ts">
import { ref } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import { formatTimestamp, WINDS } from '../../core/matches'
import { callRoom, getRoomMessage, makeOperationId, RoomError } from '../../room/client'
import type { RoomSnapshot } from '../../room/types'
import { roomPagePath } from './page-path'

const name = ref('')
const rooms = ref<RoomSnapshot[]>([])
const listLoading = ref(false)
const creating = ref(false)
const opening = ref(false)
const listError = ref('')
const actionError = ref('')
const pendingCreate = ref<{ name: string; operationId: string } | null>(null)
let listRequest = 0
let visible = false

const statusLabels = { waiting: '等候入座', playing: '计分中', finished: '已完局' }

onShow(() => {
  visible = true
  void refreshRooms()
})

onHide(() => {
  visible = false
  listRequest++
  listLoading.value = false
})

async function refreshRooms() {
  const request = ++listRequest
  listLoading.value = true
  listError.value = ''
  try {
    const result = await callRoom('list', {})
    if (request === listRequest) rooms.value = result
  } catch (error) {
    if (request === listRequest) {
      rooms.value = []
      listError.value = getRoomMessage(error)
    }
  } finally {
    if (request === listRequest) listLoading.value = false
  }
}

function openRoom(room: RoomSnapshot) {
  if (!visible || opening.value) return
  opening.value = true
  uni.navigateTo({
    url: roomPagePath(room),
    fail: () => { actionError.value = '打开房间失败，请重试。' },
    complete: () => { opening.value = false },
  })
}

async function createRoom() {
  if (creating.value || opening.value) return
  actionError.value = ''
  const normalized = name.value.trim().normalize('NFC')
  if (!normalized) {
    actionError.value = '请输入你的选手称呼。'
    return
  }
  pendingCreate.value ??= { name: normalized, operationId: makeOperationId() }
  creating.value = true
  try {
    const room = await callRoom('create', pendingCreate.value)
    pendingCreate.value = null
    rooms.value = [room, ...rooms.value.filter((item) => item.roomId !== room.roomId)]
    openRoom(room)
  } catch (error) {
    if (error instanceof RoomError && error.code !== 'OFFLINE') pendingCreate.value = null
    actionError.value = getRoomMessage(error)
  } finally {
    creating.value = false
  }
}

function roomNames(room: RoomSnapshot): string {
  return [...room.members]
    .sort((left, right) => left.seat - right.seat)
    .map((member) => member.name)
    .join(' · ')
}
</script>

<template>
  <view class="room-entry-page">
    <text class="room-entry-title">多人房间</text>
    <text class="room-entry-description">邀请三位选手入座。房主录分，四人同步查看成绩。</text>

    <view class="room-entry-panel">
      <text class="room-section-title">创建房间</text>
      <text class="room-field-label">你的选手称呼</text>
      <input v-model="name" class="room-name-input" maxlength="12" placeholder="输入本房显示的名字"
        :disabled="creating || Boolean(pendingCreate)" confirm-type="done" @confirm="createRoom" />
      <button class="room-button primary full" :loading="creating" :disabled="creating || opening" @tap="createRoom">
        {{ pendingCreate ? '重试创建房间' : '创建并入座' }}
      </button>
      <text v-if="actionError" class="room-error">{{ actionError }}</text>
    </view>

    <view class="room-entry-panel">
      <view class="room-section-header">
        <text class="room-section-title">我的房间</text>
        <button class="room-button compact" :disabled="listLoading" @tap="refreshRooms">刷新</button>
      </view>
      <text v-if="listError" class="room-error">{{ listError }}</text>
      <text v-else-if="listLoading && !rooms.length" class="room-meta room-empty">正在读取房间…</text>
      <text v-else-if="!rooms.length" class="room-meta room-empty">这里会显示你已加入且仍有效的房间。</text>
      <view v-if="rooms.length" class="room-list">
        <button v-for="room in rooms" :key="room.roomId" class="room-list-item" :disabled="opening" @tap="openRoom(room)">
          <view class="room-list-title">
            <text class="room-list-name">{{ room.match?.name || roomNames(room) }}</text>
            <text class="room-list-status">{{ statusLabels[room.status] }}</text>
          </view>
          <text class="room-meta">
            {{ room.owner ? '房主' : `${WINDS[room.viewerSeat]}座` }} · {{ room.members.length }}/4 人
          </text>
          <text class="room-meta">有效至 {{ formatTimestamp(room.expiresAt) }}</text>
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped src="./entry.css"></style>
<style scoped>
.room-list { display: grid; gap: 12rpx; margin-top: 16rpx; }
.room-list-item {
  box-sizing: border-box;
  width: 100%;
  margin: 0;
  padding: 17rpx 20rpx;
  border: 1px solid var(--ui-line);
  border-radius: 12rpx;
  color: var(--ui-ink);
  background: var(--ui-bg);
  text-align: left;
}
.room-list-name { min-width: 0; font-size: 27rpx; font-weight: 720; overflow-wrap: anywhere; }
.room-list-status { flex: 0 0 auto; color: var(--ui-accent); font-size: 23rpx; font-weight: 650; }
</style>
