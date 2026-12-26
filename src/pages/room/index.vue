<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue'
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { formatTimestamp, WINDS } from '../../core/matches'
import { callRoom, getRoomMessage, makeOperationId, RoomError } from '../../room/client'
import type { RoomActions, RoomAvatar, RoomListItem, RoomProfile } from '../../room/types'
import RoomProfileFields from './RoomProfileFields.vue'
import { ROOM_JOIN_PAGE, roomCodeFromScanPath, roomPagePath } from './page-path'

const name = ref('')
const profile = ref<RoomProfile | null>(null)
const avatar = ref<RoomAvatar>()
const avatarPreparing = ref(false)
const rooms = shallowRef<RoomListItem[]>([])
const listLoading = ref(false)
const creating = ref(false)
const opening = ref(false)
const scanning = ref(false)
const scanError = ref('')
const listError = ref('')
const actionError = ref('')
const managementError = ref('')
const managing = ref('')
const pendingCreate = ref<RoomActions['create']['input'] | null>(null)
type ManagementAction = 'leave' | 'dissolve' | 'finish'
type ManagementRequest = {
  action: ManagementAction
  expectedVersion: number
  operationId: string
}
const pendingManagement = reactive(new Map<string, ManagementRequest>())
let listRequest = 0
let profileRequest = 0
let visible = false
let disposed = false

const statusLabels = { waiting: '等候入座', playing: '计分中', finished: '已完局' }
const managementActions = {
  leave: { label: '退出房间', confirm: '退出后将释放你的座位，重新加入需要房主发出新邀请。', success: '已退出房间' },
  dissolve: { label: '解散房间', confirm: '解散后，其他选手无法再进入这个房间。', success: '已解散房间' },
  finish: { label: '结束并保存', confirm: '结束后无法继续录分。只保存已确认的盘分，尚未结算的处罚和草稿不会计入。四位选手都能回看。', success: '对局已结束并保存' },
}

function managementAction(room: RoomListItem): ManagementAction | undefined {
  if (room.status === 'waiting') return room.owner ? 'dissolve' : 'leave'
  if (room.status === 'playing' && room.owner) return 'finish'
}

const roomCards = computed(() => rooms.value.map((room) => {
  const pending = pendingManagement.has(room.roomId)
  const action = managementAction(room)
  return {
    room,
    title: room.match?.name || roomNames(room),
    expires: formatTimestamp(room.expiresAt),
    actionLabel: pending ? '重试确认' : action ? managementActions[action].label : '',
  }
}))

onShow(() => {
  visible = true
  void refreshRooms()
  void refreshProfile()
})

onHide(() => {
  visible = false
  profileRequest++
  invalidateRoomList()
})

onUnload(() => { disposed = true })

async function refreshProfile() {
  const request = ++profileRequest
  const previousNickname = profile.value?.nickname ?? ''
  try {
    const account = await callRoom('getProfile', {})
    if (request !== profileRequest) return
    profile.value = account
    if (!creating.value && !pendingCreate.value && (!name.value.trim() || name.value === previousNickname)) {
      name.value = account?.nickname ?? ''
    }
  } catch {
    // A failed prefill must not hide a room or block manually entering a nickname.
  }
}

function invalidateRoomList() {
  listRequest++
  listLoading.value = false
}

async function refreshRooms() {
  if (managing.value) return
  const request = ++listRequest
  listLoading.value = true
  listError.value = ''
  try {
    const result = await callRoom('list', { summary: true })
    if (request !== listRequest) return
    rooms.value = result
    for (const [roomId, pending] of pendingManagement) {
      if (result.find((room) => room.roomId === roomId)?.version !== pending.expectedVersion) {
        pendingManagement.delete(roomId)
      }
    }
  } catch (error) {
    if (request === listRequest) {
      listError.value = getRoomMessage(error)
    }
  } finally {
    if (request === listRequest) listLoading.value = false
  }
}

function openRoom(room: RoomListItem) {
  if (!visible || opening.value || managing.value || scanning.value) return
  opening.value = true
  uni.navigateTo({
    url: roomPagePath(room),
    fail: () => { actionError.value = '打开房间失败，请重试。' },
    complete: () => { opening.value = false },
  })
}

function scanToJoin() {
  if (!visible || scanning.value || opening.value || creating.value || managing.value) return
  scanning.value = true
  scanError.value = ''
  uni.scanCode({
    scanType: ['wxCode'],
    success: ({ path }) => {
      if (disposed) return
      const scene = roomCodeFromScanPath(path)
      if (!scene) {
        scanError.value = '请扫描房主等候入座页上的房间码。'
        return
      }
      opening.value = true
      uni.navigateTo({
        url: `${ROOM_JOIN_PAGE}?scene=${encodeURIComponent(scene)}`,
        fail: () => { if (!disposed) scanError.value = '打开房间失败，请重试。' },
        complete: () => { opening.value = false },
      })
    },
    fail: (error) => {
      if (!disposed && !/cancel/i.test(String(error?.errMsg ?? ''))) scanError.value = '扫码失败，请重试。'
    },
    complete: () => { scanning.value = false },
  })
}

async function createRoom() {
  if (creating.value || opening.value || managing.value || avatarPreparing.value || scanning.value) return
  actionError.value = ''
  const normalized = name.value.trim().normalize('NFC')
  if (!normalized) {
    actionError.value = '请输入你的选手称呼。'
    return
  }
  pendingCreate.value ??= {
    name: normalized,
    operationId: makeOperationId(),
    saveProfile: true,
    ...(avatar.value ? { avatar: avatar.value } : {}),
  }
  creating.value = true
  try {
    const room = await callRoom('create', pendingCreate.value)
    pendingCreate.value = null
    avatar.value = undefined
    invalidateRoomList()
    rooms.value = [room, ...rooms.value.filter((item) => item.roomId !== room.roomId)]
    openRoom(room)
  } catch (error) {
    if (error instanceof RoomError && error.code !== 'OFFLINE') pendingCreate.value = null
    actionError.value = getRoomMessage(error)
  } finally {
    creating.value = false
  }
}

function confirmManagement(action: ManagementAction): Promise<boolean> {
  const { label, confirm } = managementActions[action]
  return new Promise((resolve) => {
    uni.showModal({
      title: label,
      content: confirm,
      confirmText: action === 'finish' ? '结束保存' : label,
      success: (result) => resolve(result.confirm),
      fail: () => resolve(false),
    })
  })
}

async function manageRoom(room: RoomListItem) {
  if (!visible || managing.value || creating.value || opening.value) return
  const { roomId } = room
  const pending = pendingManagement.get(roomId)
  const action = pending?.action ?? managementAction(room)
  if (!action) return

  managing.value = roomId
  managementError.value = ''
  let needsRefresh = false
  try {
    if (!pending && !await confirmManagement(action)) return
    if (!visible) return
    if (rooms.value.find((item) => item.roomId === roomId)?.version !== room.version) {
      managementError.value = '房间状态已更新，请核对后再试。'
      return
    }

    const request = pending ?? { action, expectedVersion: room.version, operationId: makeOperationId() }
    const input = { roomId, expectedVersion: request.expectedVersion, operationId: request.operationId }
    pendingManagement.set(roomId, request)
    invalidateRoomList()

    if (action === 'finish') {
      const finished = await callRoom('finish', input)
      rooms.value = rooms.value.map((item) => item.roomId === roomId ? finished : item)
    } else {
      await callRoom(action, input)
      rooms.value = rooms.value.filter((item) => item.roomId !== roomId)
    }
    pendingManagement.delete(roomId)
    if (visible) uni.showToast({ title: managementActions[action].success, icon: 'none' })
    needsRefresh = true
  } catch (error) {
    if (error instanceof RoomError && error.code !== 'OFFLINE') {
      pendingManagement.delete(roomId)
      managementError.value = error.code === 'CONFLICT' ? '房间状态已更新，请核对后再试。' : getRoomMessage(error)
      needsRefresh = true
    }
  } finally {
    managing.value = ''
    if (visible && needsRefresh) void refreshRooms()
  }
}

function roomNames(room: RoomListItem): string {
  return [...room.members]
    .sort((left, right) => left.seat - right.seat)
    .map((member) => member.name)
    .join(' · ')
}
</script>

<template>
  <view class="room-entry-page">
    <view class="room-page-heading">
      <text class="room-entry-title">多人房间</text>
      <navigator class="room-button compact profile-link" url="/pages/room/profile">我的资料</navigator>
    </view>
    <text class="room-entry-description">邀请三位选手入座。房主录分，四人同步查看成绩。</text>
    <button class="room-button full" :loading="scanning" :disabled="scanning || opening || creating || Boolean(managing)"
      @tap="scanToJoin">扫码加入</button>
    <text v-if="scanError && true" class="room-error" aria-live="polite">{{ scanError }}</text>

    <view class="room-entry-panel">
      <text class="room-section-title">创建房间</text>
      <RoomProfileFields v-model:nickname="name" v-model:avatar="avatar" v-model:preparing="avatarPreparing"
        :saved-avatar-url="profile?.avatarUrl" :disabled="creating || Boolean(pendingCreate)" @confirm="createRoom" />
      <text class="room-meta create-profile-note">创建时会保存当前昵称和已选头像，方便下次使用。</text>
      <button class="room-button primary full" :loading="creating" :disabled="creating || opening || Boolean(managing) || avatarPreparing" @tap="createRoom">
        {{ pendingCreate ? '重试创建房间' : '创建并入座' }}
      </button>
      <text v-if="actionError && true" class="room-error">{{ actionError }}</text>
    </view>

    <view class="room-entry-panel">
      <view class="room-section-header">
        <text class="room-section-title">我的房间</text>
        <button class="room-button compact" :disabled="listLoading || Boolean(managing)" @tap="refreshRooms">刷新</button>
      </view>
      <text v-if="managementError && true" class="room-error" aria-live="polite">{{ managementError }}</text>
      <text v-if="pendingManagement.size && !managing" class="room-error" aria-live="polite">有房间操作尚未收到结果，请重试确认。</text>
      <text v-if="listError && true" class="room-error">{{ listError }}</text>
      <text v-else-if="listLoading && !rooms.length" class="room-meta room-empty">正在读取房间…</text>
      <text v-else-if="!rooms.length" class="room-meta room-empty">这里会显示你已加入且仍有效的房间。</text>
      <view v-if="rooms.length" class="room-list">
        <view v-for="{ room, title, expires, actionLabel } in roomCards" :key="room.roomId" class="room-list-card">
          <button class="room-list-item" :disabled="opening || Boolean(managing)" @tap="openRoom(room)">
            <view class="room-list-title">
              <text class="room-list-name">{{ title }}</text>
              <text class="room-list-status">{{ statusLabels[room.status] }}</text>
            </view>
            <text class="room-meta">
              {{ room.owner ? '房主' : `${WINDS[room.viewerSeat]}座` }} · {{ room.members.length }}/4 人
            </text>
            <text class="room-meta">有效至 {{ expires }}</text>
          </button>
          <view v-if="actionLabel && true" class="room-list-actions">
            <button class="room-button compact" :class="{ danger: room.status === 'waiting' }"
              :loading="managing === room.roomId" :disabled="Boolean(managing) || opening || creating" @tap="manageRoom(room)">
              {{ actionLabel }}
            </button>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped src="./entry.css"></style>
<style scoped>
.room-page-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16rpx; }
.profile-link { white-space: nowrap; }
.create-profile-note { margin-top: 12rpx; }
.room-list { display: grid; gap: 12rpx; margin-top: 16rpx; }
.room-list-card { overflow: hidden; border: 1px solid var(--ui-line); border-radius: 12rpx; background: var(--ui-bg); }
.room-list-item {
  box-sizing: border-box;
  width: 100%;
  margin: 0;
  padding: 17rpx 20rpx;
  border: 0;
  border-radius: 0;
  color: var(--ui-ink);
  background: transparent;
  text-align: left;
}
.room-list-item::after { border: 0; }
.room-list-actions { display: flex; justify-content: flex-end; padding: 0 20rpx 16rpx; }
.room-list-name { min-width: 0; font-size: 27rpx; font-weight: 720; overflow-wrap: anywhere; }
.room-list-status { flex: 0 0 auto; color: var(--ui-accent); font-size: 23rpx; font-weight: 650; }
</style>
