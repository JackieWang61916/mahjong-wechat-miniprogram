<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onHide, onLoad, onShareAppMessage, onShow, onUnload } from '@dcloudio/uni-app'
import { getAppShareMessage } from '../../adapters/navigation'
import { formatTimestamp, WINDS } from '../../core/matches'
import { callRoom, getRoomMessage, makeOperationId, RoomError } from '../../room/client'
import type { RoomSnapshot } from '../../room/types'
import { useRoom } from '../../room/useRoom'
import { roomPagePath } from './page-path'

const roomId = ref('')
const { snapshot, connection, errorMessage, refresh, apply } = useRoom(roomId)
const actionError = ref('')
const pending = ref<'invite' | 'seat' | 'remove' | 'start' | ''>('')
const selectedSeat = ref<number | null>(null)
const invitation = ref<{ token: string; expiresAt: number } | null>(null)
const opening = ref(false)
let visible = false
let disposed = false
let inviteExpiry: ReturnType<typeof setTimeout> | undefined
let pendingStart: { roomId: string; expectedVersion: number; operationId: string } | undefined

const seats = computed(() => WINDS.map((wind, index) => ({
  wind, index, member: snapshot.value?.members.find((member) => member.seat === index),
})))
const editable = computed(() => snapshot.value?.owner === true && snapshot.value.status === 'waiting' && connection.value === 'current')
const ready = computed(() => snapshot.value?.members.length === WINDS.length)

onLoad((options) => {
  roomId.value = options?.roomId ?? ''
  if (!roomId.value) actionError.value = '缺少房间信息，请从多人房间入口重新打开。'
})
onShow(() => {
  visible = true
  openScoreboard(snapshot.value)
})
onHide(() => {
  visible = false
  selectedSeat.value = null
})
onUnload(() => {
  visible = false
  disposed = true
  clearTimeout(inviteExpiry)
})

watch(snapshot, (room, previous) => {
  if (!room || room.status !== 'waiting') {
    clearInvite()
    selectedSeat.value = null
  } else if (room.version !== previous?.version || !room.members.some((member) => member.seat === selectedSeat.value)) {
    selectedSeat.value = null
  }
  openScoreboard(room)
})

onShareAppMessage((event) => {
  const invite = invitation.value
  if (event.from !== 'button' || !invite || invite.expiresAt <= Date.now() || !editable.value) return getAppShareMessage()
  return {
    title: '邀请你加入国标麻将计分房间',
    path: `/pages/room/join?roomId=${encodeURIComponent(roomId.value)}&token=${encodeURIComponent(invite.token)}`,
    imageUrl: '/static/share-cover.png',
  }
})

function openScoreboard(room: RoomSnapshot | null) {
  if (!visible || opening.value || !room || room.status === 'waiting') return
  opening.value = true
  uni.redirectTo({
    url: roomPagePath(room),
    fail: () => {
      opening.value = false
      actionError.value = '打开房间计分页失败，请重试。'
    },
  })
}

function goToRooms() {
  const pages = getCurrentPages()
  const previous = pages[pages.length - 2]
  if (previous?.route === 'pages/room/index') {
    uni.navigateBack({ fail: () => uni.redirectTo({ url: '/pages/room/index' }) })
  } else {
    uni.redirectTo({ url: '/pages/room/index' })
  }
}

function clearInvite() {
  clearTimeout(inviteExpiry)
  invitation.value = null
}

async function perform<T>(
  action: typeof pending.value,
  operation: () => Promise<T>,
  onSuccess: (value: T) => void,
) {
  if (!editable.value || pending.value) return
  pending.value = action
  actionError.value = ''
  try {
    const result = await operation()
    if (!disposed) onSuccess(result)
  } catch (error) {
    if (disposed) return
    if (error instanceof RoomError) {
      if (error.snapshot) apply(error.snapshot)
      if (action === 'start' && error.code !== 'OFFLINE') pendingStart = undefined
    }
    actionError.value = getRoomMessage(error)
  } finally {
    pending.value = ''
  }
}

function prepareInvite() {
  void perform('invite', () => callRoom('invite', { roomId: roomId.value }), (value) => {
    clearInvite()
    apply(value.snapshot)
    const remaining = value.expiresAt - Date.now()
    if (remaining <= 0) return
    invitation.value = { token: value.token, expiresAt: value.expiresAt }
    inviteExpiry = setTimeout(clearInvite, remaining)
  })
}

function chooseSeat(seat: number) {
  selectedSeat.value = selectedSeat.value === seat ? null : seat
}

function moveSeat(to: number) {
  const from = selectedSeat.value
  const room = snapshot.value
  if (from === null || from === to || !room) return
  void perform('seat', () => callRoom('seat', { roomId: room.roomId, from, to, expectedVersion: room.version }), (next) => {
    selectedSeat.value = null
    apply(next)
  })
}

function removeMember(seat: number, name: string) {
  const room = snapshot.value
  if (!room || !editable.value || pending.value || seat === room.viewerSeat) return
  uni.showModal({
    title: '移出选手',
    content: `将「${name}」从房间移出，旧邀请会失效。`,
    confirmText: '移出',
    success: ({ confirm }) => {
      if (!confirm) return
      void perform('remove', () => callRoom('remove', { roomId: room.roomId, seat, expectedVersion: room.version }), (next) => {
        clearInvite()
        selectedSeat.value = null
        apply(next)
      })
    },
  })
}

function startMatch() {
  const room = snapshot.value
  if (!room || !ready.value || !editable.value || pending.value) return
  const request = pendingStart ?? { roomId: room.roomId, expectedVersion: room.version, operationId: makeOperationId() }
  pendingStart = request
  void perform('start', () => callRoom('start', request), (next) => {
    pendingStart = undefined
    apply(next)
  })
}
</script>

<template>
  <view class="room-entry-page">
    <text class="room-entry-title">等候入座</text>
    <text class="room-entry-description">{{ snapshot?.owner ? '四位选手入座后，由你统一录分。' : '房主开局后，你就可以查看同步计分。' }}</text>

    <text v-if="actionError || errorMessage" class="room-error" :aria-live="'polite'">{{ actionError || errorMessage }}</text>
    <view v-if="connection === 'offline' || connection === 'unavailable'" class="room-reconnect">
      <text class="room-meta">{{ connection === 'offline' ? '连接已中断，座位状态可能有延迟。' : '目前无法读取房间。' }}</text>
      <button class="room-button compact" @tap="refresh">重新连接</button>
    </view>
    <button v-if="snapshot && snapshot.status !== 'waiting'" class="room-button primary full" :disabled="opening" @tap="openScoreboard(snapshot)">打开房间计分</button>
    <view v-else-if="snapshot" class="room-entry-panel">
      <view class="room-section-header">
        <text class="room-section-title">开局座位</text>
        <text class="room-seat-count">{{ snapshot.members.length }}/4 人</text>
      </view>
      <view class="room-seat-grid">
        <view v-for="seat in seats" :key="seat.index" class="room-seat"
          :class="{ 'room-seat-selected': selectedSeat === seat.index }">
          <view class="room-seat-head">
            <text class="room-seat-wind">{{ seat.wind }}</text>
            <text v-if="seat.index === snapshot.viewerSeat" class="room-meta">你</text>
          </view>
          <text class="room-seat-name">{{ seat.member?.name || '空位' }}</text>
          <view v-if="editable" class="room-seat-actions">
            <button v-if="selectedSeat !== null && selectedSeat !== seat.index" class="room-button compact"
              :disabled="Boolean(pending)" @tap="moveSeat(seat.index)">
              {{ seat.member ? '交换' : '移到这里' }}
            </button>
            <button v-else-if="seat.member" class="room-button compact" :disabled="Boolean(pending)" @tap="chooseSeat(seat.index)">
              {{ selectedSeat === seat.index ? '取消' : '调座' }}
            </button>
            <button v-if="seat.member && seat.index !== snapshot.viewerSeat && selectedSeat === null"
              class="room-button compact danger" :disabled="Boolean(pending)" @tap="removeMember(seat.index, seat.member.name)">移出</button>
          </view>
        </view>
      </view>
      <text v-if="selectedSeat !== null" class="room-meta room-seat-help">请选择要换到的座位。</text>
    </view>
    <text v-else-if="connection === 'loading' && roomId" class="room-meta room-empty">正在读取房间…</text>

    <view v-if="snapshot?.owner && snapshot.status === 'waiting'" class="room-entry-panel">
      <view class="room-invite-actions">
        <button v-if="invitation" class="room-button" open-type="share" :disabled="!editable || Boolean(pending)">分享邀请</button>
        <button class="room-button" :loading="pending === 'invite'" :disabled="!editable || Boolean(pending)" @tap="prepareInvite">
          {{ invitation ? '换发邀请' : '生成邀请' }}
        </button>
      </view>
      <text v-if="invitation" class="room-meta room-seat-help">邀请有效至 {{ formatTimestamp(invitation.expiresAt) }}</text>
      <button class="room-button primary full" :loading="pending === 'start'" :disabled="!ready || !editable || Boolean(pending)" @tap="startMatch">确认开局</button>
      <text v-if="!ready" class="room-meta room-seat-help">四个座位都有人后可以开局。</text>
    </view>

    <button class="room-button full" :disabled="opening" @tap="goToRooms">返回多人房间</button>
  </view>
</template>

<style scoped src="./entry.css"></style>
<style scoped>
.room-reconnect { display: flex; align-items: center; justify-content: space-between; gap: 16rpx; margin-top: 18rpx; }
.room-seat-count { color: var(--ui-accent); font-size: 27rpx; font-weight: 720; }
.room-seat-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12rpx; margin-top: 17rpx; }
.room-seat { min-width: 0; padding: 15rpx; border: 1px solid var(--ui-line); border-radius: 12rpx; background: var(--ui-bg); }
.room-seat-selected { border-color: var(--ui-accent); background: var(--ui-accent-soft); }
.room-seat-head, .room-seat-actions, .room-invite-actions { display: flex; align-items: center; gap: 9rpx; flex-wrap: wrap; }
.room-seat-wind { color: var(--ui-accent); font-size: 27rpx; font-weight: 780; }
.room-seat-name { display: block; margin: 7rpx 0; font-size: 26rpx; font-weight: 700; overflow-wrap: anywhere; }
.room-seat-actions { margin-top: 11rpx; }
.room-invite-actions .room-button { flex: 1 1 0; }
.room-seat-help { margin-top: 12rpx; }
</style>
