<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onHide, onLoad, onShareAppMessage, onShow, onUnload } from '@dcloudio/uni-app'
import { getAppShareMessage } from '../../adapters/navigation'
import { formatTimestamp, WINDS } from '../../core/matches'
import { prepareRoomAvatar } from '../../room/avatar'
import { callRoom, getRoomMessage, makeOperationId, RoomError } from '../../room/client'
import { canShareRoomInvitation, type RoomInvitation } from '../../room/invitation'
import type { RoomSnapshot } from '../../room/types'
import { useRoom } from '../../room/useRoom'
import { roomPagePath } from './page-path'

const roomId = ref('')
const { snapshot, connection, errorMessage, refresh, apply } = useRoom(roomId)
const actionError = ref('')
const pending = ref<'invite' | 'seat' | 'remove' | 'start' | ''>('')
const selectedSeat = ref<number | null>(null)
const invitation = ref<RoomInvitation | null>(null)
const roomCode = ref<{ imageUrl: string; expiresAt: number } | null>(null)
const roomCodeError = ref('')
const roomCodeLoading = ref(false)
const opening = ref(false)
const avatarSaving = ref(false)
let visible = false
let disposed = false
let inviteExpiry: ReturnType<typeof setTimeout> | undefined
let roomCodeExpiry: ReturnType<typeof setTimeout> | undefined
let roomCodeGeneration = 0
let pendingStart: { roomId: string; expectedVersion: number; operationId: string } | undefined

const seats = computed(() => WINDS.map((wind, index) => ({
  wind, index, member: snapshot.value?.members.find((member) => member.seat === index),
})))
const editable = computed(() => snapshot.value?.owner === true && snapshot.value.status === 'waiting' && connection.value === 'current')
const ready = computed(() => snapshot.value?.members.length === WINDS.length)
const canSetAvatar = computed(() => snapshot.value?.status === 'waiting' && connection.value === 'current'
  && !pending.value && !avatarSaving.value)

onLoad((options) => {
  roomId.value = options?.roomId ?? ''
  if (!roomId.value) actionError.value = '缺少房间信息，请从多人房间入口重新打开。'
})
onShow(() => {
  visible = true
  openScoreboard(snapshot.value)
  void loadRoomCode()
})
onHide(() => {
  visible = false
  selectedSeat.value = null
  clearRoomCode()
})
onUnload(() => {
  visible = false
  disposed = true
  clearTimeout(inviteExpiry)
  clearRoomCode()
})

watch(snapshot, (room, previous) => {
  if (!room || room.status !== 'waiting') {
    clearInvite()
    clearRoomCode()
    selectedSeat.value = null
  } else if (room.version !== previous?.version || !room.members.some((member) => member.seat === selectedSeat.value)) {
    selectedSeat.value = null
  }
  if (room?.owner && room.status === 'waiting' && previous?.roomId === room.roomId) {
    const memberLeft = previous.members.some(({ name }) => !room.members.some((member) => member.name === name))
    // Leaving revokes both invitations, even if the member joined and left between two polls.
    const codeRevoked = previous.qrExpiresAt && !room.qrExpiresAt
    if ((memberLeft || codeRevoked) && invitation.value && invitation.value.version < room.version) clearInvite()
    const codeChanged = previous.qrExpiresAt && previous.qrExpiresAt !== room.qrExpiresAt
      && (!roomCode.value || roomCode.value.expiresAt !== room.qrExpiresAt)
    if (memberLeft || codeChanged) clearRoomCode()
  }
  openScoreboard(room)
  void loadRoomCode()
})
watch(editable, () => { void loadRoomCode() })

onShareAppMessage((event) => {
  const invite = invitation.value
  const current = snapshot.value
  // 房间版本变化后，旧邀请可能已被服务端撤销。网络恢复前也不要把本地旧凭证继续分享出去。
  const shareable = canShareRoomInvitation(invite, current?.version, Date.now(), editable.value, connection.value)
  if (event.from !== 'button' || !invite || !shareable) return getAppShareMessage()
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

function clearRoomCode() {
  roomCodeGeneration++
  clearTimeout(roomCodeExpiry)
  roomCode.value = null
  roomCodeError.value = ''
}

async function loadRoomCode() {
  if (!visible || disposed || !editable.value || roomCodeLoading.value || roomCode.value || roomCodeError.value) return
  const envVersion = uni.getAccountInfoSync?.()?.miniProgram?.envVersion
  if (envVersion !== 'develop' && envVersion !== 'trial' && envVersion !== 'release') {
    roomCodeError.value = '当前小程序版本无法生成房间码。'
    return
  }
  const generation = roomCodeGeneration
  roomCodeLoading.value = true
  try {
    const result = await callRoom('getRoomCode', { roomId: roomId.value, envVersion })
    if (generation !== roomCodeGeneration || !visible || disposed) return
    const remaining = result.expiresAt - Date.now()
    if (remaining <= 0) {
      roomCodeError.value = '房间码已过期，请重新生成。'
      return
    }
    roomCode.value = result
    roomCodeExpiry = setTimeout(() => {
      roomCode.value = null
      roomCodeError.value = '房间码已过期，请重新生成。'
    }, remaining)
  } catch (error) {
    if (generation === roomCodeGeneration && !disposed) roomCodeError.value = getRoomMessage(error)
  } finally {
    roomCodeLoading.value = false
    if (generation !== roomCodeGeneration) void loadRoomCode()
  }
}

function retryRoomCode() {
  clearRoomCode()
  void loadRoomCode()
}

async function chooseSeatAvatar(event: { detail?: { avatarUrl?: string } }) {
  const path = event.detail?.avatarUrl
  if (!path || !canSetAvatar.value) return
  const id = roomId.value
  avatarSaving.value = true
  actionError.value = ''
  try {
    const avatar = await prepareRoomAvatar(path)
    if (disposed || roomId.value !== id || snapshot.value?.status !== 'waiting') return
    const next = await callRoom('setAvatar', { roomId: id, avatar })
    if (!disposed) apply(next)
  } catch (error) {
    if (!disposed) actionError.value = error instanceof Error ? error.message : '设置头像失败，请重试。'
  } finally {
    avatarSaving.value = false
  }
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
    if (snapshot.value?.version !== value.snapshot.version) return
    const remaining = value.expiresAt - Date.now()
    if (remaining <= 0) return
    invitation.value = { token: value.token, expiresAt: value.expiresAt, version: value.snapshot.version }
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

    <!-- 微信会把条件表达式的值写入视图。&& true 保留空值，避免重复传输对象、图片和凭证。 -->
    <text v-if="(actionError || errorMessage) && true" class="room-error" :aria-live="'polite'">{{ actionError || errorMessage }}</text>
    <view v-if="connection === 'offline' || connection === 'unavailable'" class="room-reconnect">
      <text class="room-meta">{{ connection === 'offline' ? '连接已中断，座位状态可能有延迟。' : '目前无法读取房间。' }}</text>
      <button class="room-button compact" @tap="refresh">重新连接</button>
    </view>
    <button v-if="snapshot && snapshot.status !== 'waiting'" class="room-button primary full" :disabled="opening" @tap="openScoreboard(snapshot)">打开房间计分</button>
    <view v-else-if="snapshot && true" class="room-entry-panel">
      <view class="room-section-header">
        <text class="room-section-title">开局座位</text>
        <text class="room-seat-count">{{ snapshot.members.length }}/4 人</text>
      </view>
      <view class="room-seat-grid">
        <view v-for="{ member, index, wind } in seats" :key="index" class="room-seat"
          :class="{ 'room-seat-selected': selectedSeat === index }">
          <button v-if="member && index === snapshot.viewerSeat" class="room-seat-avatar avatar-picker"
            open-type="chooseAvatar" :disabled="!canSetAvatar" :loading="avatarSaving"
            :aria-label="member.avatarUrl ? '更换我的头像' : '选择我的微信头像'" @chooseavatar="chooseSeatAvatar">
            <image v-if="member.avatarUrl && true" class="room-seat-photo" :src="member.avatarUrl" mode="aspectFill" />
            <text v-else>选择头像</text>
          </button>
          <view v-else class="room-seat-avatar">
            <image v-if="member?.avatarUrl && true" class="room-seat-photo" :src="member.avatarUrl" mode="aspectFill"
              :aria-label="member.name + '的头像'" />
            <view v-else class="avatar-placeholder" aria-hidden="true"></view>
          </view>
          <view class="room-seat-person">
            <view class="room-seat-head">
              <text class="room-seat-wind">{{ wind }}</text>
              <text v-if="index === snapshot.viewerSeat" class="room-meta">你</text>
            </view>
            <text class="room-seat-name">{{ member?.name || '空位' }}</text>
            <view v-if="editable" class="room-seat-actions">
              <button v-if="selectedSeat !== null && selectedSeat !== index" class="room-button compact"
                :disabled="Boolean(pending)" @tap="moveSeat(index)">
                {{ member ? '交换' : '移到这里' }}
              </button>
              <button v-else-if="member && true" class="room-button compact" :disabled="Boolean(pending)" @tap="chooseSeat(index)">
                {{ selectedSeat === index ? '取消' : '调座' }}
              </button>
              <button v-if="member && index !== snapshot.viewerSeat && selectedSeat === null"
                class="room-button compact danger" :disabled="Boolean(pending)" @tap="removeMember(index, member.name)">移出</button>
            </view>
          </view>
        </view>
      </view>
      <text v-if="selectedSeat !== null" class="room-meta room-seat-help">请选择要换到的座位。</text>
      <text v-else class="room-meta room-seat-help">头像可选，仅向本房间的选手显示。</text>
    </view>
    <text v-else-if="connection === 'loading' && roomId && true" class="room-meta room-empty">正在读取房间…</text>

    <view v-if="snapshot?.owner && snapshot.status === 'waiting'" class="room-entry-panel">
      <view class="room-invite-actions">
        <button v-if="invitation && true" class="room-button" open-type="share" :disabled="!editable || Boolean(pending)">分享邀请</button>
        <button class="room-button" :loading="pending === 'invite'" :disabled="!editable || Boolean(pending)" @tap="prepareInvite">
          {{ invitation ? '换发邀请' : '生成邀请' }}
        </button>
      </view>
      <text v-if="invitation && true" class="room-meta room-seat-help">邀请有效至 {{ formatTimestamp(invitation.expiresAt) }}</text>
      <view class="room-code-panel">
        <text class="room-section-title">微信扫码加入</text>
        <template v-if="roomCode && true">
          <image class="room-code-image" :src="roomCode.imageUrl" mode="aspectFit" aria-label="扫一扫加入房间的小程序码" />
          <text class="room-meta">房间码有效至 {{ formatTimestamp(roomCode.expiresAt) }}</text>
        </template>
        <text v-else-if="roomCodeLoading" class="room-meta" aria-live="polite">正在生成房间码…</text>
        <template v-else>
          <text v-if="roomCodeError && true" class="room-error" aria-live="polite">{{ roomCodeError }}</text>
          <button class="room-button compact" :disabled="!editable" @tap="retryRoomCode">{{ roomCodeError ? '重新生成' : '生成房间码' }}</button>
        </template>
      </view>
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
.room-seat-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: 212rpx; gap: 12rpx; margin-top: 17rpx; }
.room-seat {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr);
  column-gap: 8rpx;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  padding: 15rpx;
  border: 1px solid var(--ui-line);
  border-radius: 12rpx;
  background: var(--ui-bg);
}
.room-seat-selected { border-color: var(--ui-accent); background: var(--ui-accent-soft); }
.room-seat-person { display: flex; min-width: 0; min-height: 0; flex-direction: column; }
.room-seat-head, .room-seat-actions, .room-invite-actions { display: flex; align-items: center; gap: 9rpx; }
.room-seat-head { flex: 0 0 32rpx; }
.room-seat-wind { color: var(--ui-accent); font-size: 27rpx; font-weight: 780; }
.room-seat-name {
  display: -webkit-box;
  max-height: 81rpx;
  margin-top: 4rpx;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-size: 22rpx;
  font-weight: 700;
  line-height: 27rpx;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}
.room-seat-avatar {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--ui-line);
  border-radius: 10rpx;
  background: var(--ui-surface);
}
.avatar-picker { color: var(--ui-accent); font-size: 22rpx; line-height: 1; }
.avatar-picker::after { border: 0; }
.avatar-picker[disabled] { color: var(--ui-muted); }
.avatar-placeholder { position: relative; width: 54rpx; height: 58rpx; color: var(--ui-line); }
.avatar-placeholder::before, .avatar-placeholder::after { position: absolute; left: 50%; transform: translateX(-50%); background: currentColor; content: ''; }
.avatar-placeholder::before { top: 0; width: 25rpx; height: 25rpx; border-radius: 50%; }
.avatar-placeholder::after { bottom: 0; width: 50rpx; height: 27rpx; border-radius: 24rpx 24rpx 7rpx 7rpx; }
.room-seat-photo { display: block; width: 100%; height: 100%; }
.room-seat-actions { min-height: 54rpx; margin-top: auto; gap: 4rpx; }
.room-seat-actions .room-button.compact {
  flex: 1 1 0;
  min-width: 0;
  min-height: 54rpx;
  padding: 4rpx 2rpx;
  border-radius: 8rpx;
  font-size: 20rpx;
  white-space: nowrap;
}
.room-invite-actions { flex-wrap: wrap; }
.room-invite-actions .room-button { flex: 1 1 0; }
.room-code-panel { display: flex; flex-direction: column; align-items: center; gap: 12rpx; margin-top: 22rpx; padding: 20rpx 0; border-top: 1px solid var(--ui-line); text-align: center; }
.room-code-panel .room-error { margin-top: 0; }
.room-code-image { display: block; width: 320rpx; max-width: 100%; height: 320rpx; background: #fff; }
.room-seat-help { margin-top: 12rpx; }
</style>
