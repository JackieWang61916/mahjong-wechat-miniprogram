<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { callRoom, getRoomMessage, RoomError } from '../../room/client'
import type { RoomAvatar, RoomProfile, RoomSnapshot } from '../../room/types'
import RoomProfileFields from './RoomProfileFields.vue'
import { roomCodeScene, roomPagePath } from './page-path'

const name = ref('')
const profile = ref<RoomProfile | null>(null)
const pickedAvatar = ref<RoomAvatar>()
const avatarPreparing = ref(false)
const roomId = ref('')
const token = ref('')
const scene = ref('')
const hasInvite = computed(() => Boolean(token.value || scene.value))
const busy = ref(false)
const checkingInvite = ref(false)
const opening = ref(false)
const errorMessage = ref('')
let disposed = false
let nicknameEdited = false

onLoad((options) => {
  if (options?.scene !== undefined) {
    const code = roomCodeScene(options.scene)
    if (!code) {
      errorMessage.value = '房间码无效，请重新扫码。'
      return
    }
    scene.value = code
    void resumeRoom(true)
    return
  }
  roomId.value = options?.roomId ?? ''
  token.value = options?.token ?? ''
  if (!roomId.value) {
    errorMessage.value = '邀请缺少房间信息，请让房主重新发送。'
    return
  }
  void resumeRoom(true)
})

onUnload(() => { disposed = true })

function updateNickname(value: string) {
  nicknameEdited = true
  name.value = value
}

async function readInvite() {
  if (scene.value && !roomId.value) {
    const result = await callRoom('resolveRoomCode', { scene: scene.value, preflight: true })
    if (disposed) return
    roomId.value = result.roomId
    // Older functions only resolve the room ID and still need a separate seat check.
    if (result.snapshot !== undefined) return result
  }
  return callRoom('get', { roomId: roomId.value, ...(token.value ? { inviteToken: token.value } : {}) })
}

function applyProfile(saved: RoomProfile | null) {
  if (disposed || opening.value) return
  profile.value = saved
  if (!nicknameEdited) name.value = saved?.nickname ?? ''
}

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

async function resumeRoom(preflight = false) {
  if (busy.value || opening.value || disposed) return
  errorMessage.value = ''
  busy.value = true
  checkingInvite.value = preflight
  try {
    const result = preflight ? await readInvite() : await callRoom('get', { roomId: roomId.value })
    if (result?.snapshot) openRoom(result.snapshot)
    else if (result?.profile) applyProfile(result.profile)
  } catch (error) {
    if (disposed) return
    if (preflight && roomId.value && hasInvite.value && error instanceof RoomError && error.code === 'FORBIDDEN') {
      // Older functions reject non-members. Keep manual entry available while prefilling.
      void callRoom('getProfile', {}).then(applyProfile).catch(() => {})
    } else {
      errorMessage.value = getRoomMessage(error)
    }
  } finally {
    busy.value = false
    checkingInvite.value = false
  }
}

async function joinRoom() {
  if (!roomId.value || !hasInvite.value || busy.value || opening.value || avatarPreparing.value) return
  const normalized = name.value.trim().normalize('NFC')
  if (!normalized) {
    errorMessage.value = '请输入你的选手称呼。'
    return
  }
  errorMessage.value = ''
  busy.value = true
  try {
    openRoom(await callRoom('join', {
      roomId: roomId.value,
      ...(scene.value ? { scene: scene.value } : { token: token.value }),
      name: normalized,
      saveProfile: true,
      ...(pickedAvatar.value ? { avatar: pickedAvatar.value } : {}),
    }))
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

    <view v-if="roomId && hasInvite" class="room-entry-panel">
      <RoomProfileFields :nickname="name" v-model:avatar="pickedAvatar" v-model:preparing="avatarPreparing"
        :saved-avatar-url="profile?.avatarUrl" :disabled="(busy && !checkingInvite) || opening"
        @update:nickname="updateNickname" @confirm="joinRoom" />
      <text class="room-meta invite-profile-note">加入后会保存你的昵称和所选头像，头像选填并向本房间的选手展示。</text>
      <button class="room-button primary full" :loading="busy" :disabled="busy || opening || avatarPreparing" @tap="joinRoom">加入房间</button>
      <button class="room-button full" :disabled="busy || opening || avatarPreparing" @tap="resumeRoom()">恢复已有座位</button>
      <text v-if="errorMessage" class="room-error">{{ errorMessage }}</text>
    </view>
    <view v-else class="room-entry-panel">
      <text v-if="errorMessage" class="room-error">{{ errorMessage }}</text>
      <text v-else-if="scene" class="room-meta">正在读取房间码…</text>
      <text v-else class="room-meta">{{ roomId ? '正在校验你的座位…' : '请通过房间码或邀请卡进入。' }}</text>
      <button v-if="scene && !roomId && errorMessage" class="room-button primary full" :disabled="busy" @tap="resumeRoom(true)">重新读取房间码</button>
      <button v-if="roomId" class="room-button primary full" :loading="busy" :disabled="busy || opening" @tap="resumeRoom()">重试校验座位</button>
    </view>

    <button class="room-button full" :disabled="opening" @tap="goToRooms">返回多人房间</button>
  </view>
</template>

<style scoped src="./entry.css"></style>
<style scoped>
.invite-profile-note { margin-top: 14rpx; }
</style>
