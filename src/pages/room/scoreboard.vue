<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onLoad, onShareAppMessage, onUnload } from '@dcloudio/uni-app'
import {
  FAN_GROUPS, MIN_FAN, ROUND_COUNT, WINDS, emptyRound, fanName,
  roundChanges, roundLabels, scoreSummary, toggleRoundFan,
  type RoundRecord,
} from '../../core/matches'
import { getAppShareMessage } from '../../adapters/navigation'
import { callRoom, getRoomMessage, makeOperationId, RoomError } from '../../room/client'
import { prepareRoomRound, roomRoundDraftKey, type RoundOutcome } from '../../room/scoring'
import { loadRoomDraft, saveRoomDraft, type RoomScoreDraft } from '../../room/scoring-drafts'
import { useRoom } from '../../room/useRoom'

const roomId = ref('')
const { snapshot, connection, errorMessage, apply, refresh } = useRoom(roomId)
const draft = ref<RoomScoreDraft | null>(null)
const editorOpen = ref(false)
const detail = ref<number | null>(null)
const submitting = ref(false)
const showFans = ref(false)
const submitError = ref('')
const draftError = ref('')
let redirecting = false
let unloaded = false

const outcomes: { value: RoundOutcome; label: string }[] = [
  { value: 'discard', label: '点和' }, { value: 'self', label: '自摸' }, { value: 'draw', label: '荒庄' },
]
const match = computed(() => snapshot.value?.match ?? null)
const scores = computed(() => scoreSummary(match.value?.records ?? []))
const recordCount = computed(() => match.value?.records.length ?? 0)
const seats = computed(() => WINDS.map((wind, seat) => ({
  wind,
  seat,
  name: match.value?.names[seat] || wind,
  rank: scores.value.rankings[seat],
  score: scores.value.totals[seat],
})))
const canEdit = computed(() => snapshot.value?.owner && snapshot.value.status === 'playing'
  && connection.value !== 'unavailable')
const canEditFields = computed(() => canEdit.value && !draft.value?.pending && !submitting.value)
const reviewing = computed(() => Boolean(draft.value && !draft.value.pending
  && (draft.value.needsReview || draft.value.version !== snapshot.value?.version)))
const activeDetail = computed(() => detail.value === null ? null : match.value?.records[detail.value] ?? null)
const currentRound = computed(() => draft.value ? match.value?.records[draft.value.index] ?? null : null)
const prepared = computed(() => {
  if (!draft.value?.outcome) return { round: null, message: '请选择本盘结果' }
  try {
    return { round: prepareRoomRound(draft.value.outcome, draft.value.fields), message: '' }
  } catch (error) {
    return { round: null, message: error instanceof Error ? error.message : '请检查录分表单' }
  }
})
const preview = computed(() => {
  const round = draft.value?.pending?.draft ?? prepared.value.round
  return round ? roundChanges(round) : null
})
const syncTime = computed(() => {
  if (!snapshot.value?.updatedAt) return ''
  const time = new Date(snapshot.value.updatedAt)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${two(time.getHours())}:${two(time.getMinutes())}:${two(time.getSeconds())}`
})
const draftKey = computed(() => {
  const room = snapshot.value
  if (!room?.owner || room.roomId !== roomId.value) return ''
  const environment = uni.getAccountInfoSync?.()?.miniProgram?.envVersion ?? 'unknown'
  return roomRoundDraftKey(environment, room.viewerKey, room.roomId)
})
const canSubmit = computed(() => !submitting.value && connection.value === 'current'
  && Boolean(draft.value?.pending || (canEdit.value && prepared.value.round)))

onLoad((query) => {
  roomId.value = typeof query?.roomId === 'string' ? query.roomId : ''
})
onUnload(() => { unloaded = true })
onShareAppMessage(getAppShareMessage)

watch(snapshot, (room) => {
  if (room?.status !== 'waiting' || redirecting) return
  redirecting = true
  uni.redirectTo({ url: `/pages/room/waiting?roomId=${encodeURIComponent(room.roomId)}` })
})

watch(draftKey, (key) => {
  try {
    draft.value = key ? loadRoomDraft(key) : null
  } catch {
    draft.value = null
    draftError.value = '读取本机草稿失败'
  }
  editorOpen.value = false
})

function setDraft(next: RoomScoreDraft | null): boolean {
  try {
    if (!draftKey.value) return false
    saveRoomDraft(draftKey.value, next)
    draftError.value = ''
    draft.value = next
    return true
  } catch {
    draftError.value = '本机草稿未能保存，请检查设备存储空间后重试'
    draft.value = next
    return false
  }
}

function formatScore(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

function roundKind(row: RoundRecord): string {
  if (row.draw) return '荒庄'
  return row.winner === row.discarder ? '自摸' : '点和'
}

function openRound(index: number) {
  if (!canEdit.value || index > recordCount.value) {
    if (index < recordCount.value) detail.value = index
    return
  }
  if (draft.value) {
    editorOpen.value = true
    return
  }
  const room = snapshot.value
  if (!room) return
  const record = match.value?.records[index]
  const initial = record ?? emptyRound()
  const outcome = !record ? '' : record.draw ? 'draw' : record.winner === record.discarder ? 'self' : 'discard'
  submitError.value = ''
  showFans.value = false
  setDraft({
    index, version: room.version, outcome,
    fields: {
      winner: initial.winner, discarder: initial.discarder, fan: initial.fan || MIN_FAN,
      fanIds: [...initial.fanIds], adjustments: [...initial.adjustments],
    },
  })
  editorOpen.value = true
}

function selectRound(index: number) {
  if (draft.value && draft.value.index !== index && index < recordCount.value) {
    detail.value = index
    return
  }
  openRound(index)
}

function chooseOutcome(outcome: RoundOutcome) {
  if (!draft.value || !canEditFields.value) return
  const fields = { ...draft.value.fields }
  if (outcome === 'discard' && fields.winner === fields.discarder) fields.discarder = -1
  submitError.value = ''
  setDraft({ ...draft.value, fields, outcome })
}

function setFields(patch: Partial<RoomScoreDraft['fields']>) {
  if (!draft.value || !canEditFields.value) return
  submitError.value = ''
  setDraft({ ...draft.value, fields: { ...draft.value.fields, ...patch } })
}

function selectWinner(seat: number) {
  if (!draft.value) return
  setFields({ winner: seat, discarder: draft.value.fields.discarder === seat ? -1 : draft.value.fields.discarder })
}

function setAdjustment(seat: number, value: string) {
  if (!draft.value) return
  const adjustments = [...draft.value.fields.adjustments]
  adjustments[seat] = value
  setFields({ adjustments })
}

function inputValue(event: Event): string {
  return (event as CustomEvent<{ value: string }>).detail.value
}

function pickFan(id: number) {
  if (!draft.value) return
  const { fields } = draft.value
  const next = toggleRoundFan({
    ...emptyRound(), fan: Number(fields.fan), fanIds: fields.fanIds,
  }, id)
  setFields({ fan: next.fan, fanIds: next.fanIds })
}

function discardDraft() {
  if (draft.value?.pending || submitting.value) return
  if (setDraft(null)) {
    submitError.value = ''
    editorOpen.value = false
  }
}

async function submitRound() {
  const room = snapshot.value
  const open = draft.value
  if (!room?.owner || !open || !canSubmit.value) return
  const round = prepared.value.round
  if (!open.pending && !round) return
  const pending = open.pending ?? {
    operationId: makeOperationId(),
    expectedVersion: room.version,
    draft: round as RoundRecord,
  }
  if (!setDraft({ ...open, pending, needsReview: false })) {
    draft.value = open
    return
  }
  submitting.value = true
  submitError.value = ''
  try {
    const saved = await callRoom('record', { roomId: room.roomId, index: open.index, ...pending })
    if (unloaded || draft.value?.pending?.operationId !== pending.operationId) return
    apply(saved)
    setDraft(null)
    editorOpen.value = false
  } catch (error) {
    if (unloaded || draft.value?.pending?.operationId !== pending.operationId) return
    if (error instanceof RoomError && error.code === 'CONFLICT') {
      if (error.snapshot) apply(error.snapshot)
      else await refresh()
      if (unloaded || !draftKey.value) return
      setDraft({ ...open, pending: undefined, needsReview: true })
      submitError.value = '房间比分已更新，请核对本盘后重新提交'
    } else if (error instanceof RoomError && ['INVALID', 'FORBIDDEN', 'NOT_FOUND', 'EXPIRED'].includes(error.code)) {
      setDraft({ ...open, pending: undefined })
      submitError.value = getRoomMessage(error)
      await refresh()
    } else {
      submitError.value = '尚未收到确认，请恢复连接后重试同一笔提交'
    }
  } finally {
    submitting.value = false
  }
}

function toRooms() {
  uni.redirectTo({ url: '/pages/room/index' })
}
</script>

<template>
  <view class="room-score-page">
    <view v-if="!match" class="score-empty">
      <text>{{ errorMessage || (roomId ? '正在加载房间比分' : '房间链接无效') }}</text>
      <button v-if="roomId && connection !== 'loading'" class="room-button secondary" @tap="refresh">重新加载</button>
      <button class="room-button secondary" @tap="toRooms">返回多人房间</button>
    </view>

    <template v-else>
      <view class="score-header">
        <view class="score-progress">
          <text class="score-title">{{ snapshot?.status === 'finished' ? '对局已结束' : '房间计分' }}</text>
          <text>{{ recordCount }}/{{ ROUND_COUNT }} 盘</text>
        </view>
        <view class="score-sync" :class="{ warning: connection !== 'current' }">
          <text v-if="connection === 'current'">更新于 {{ syncTime }}</text>
          <text v-else>{{ connection === 'loading' ? '正在连接' : '连接异常，当前显示已确认比分' }}</text>
          <button v-if="connection !== 'current'" class="room-link" @tap="refresh">重连</button>
        </view>
      </view>

      <view class="seat-grid">
        <view v-for="seat in seats" :key="seat.seat" class="seat-card" :class="{ 'my-seat': seat.seat === snapshot?.viewerSeat }">
          <text class="seat-wind">{{ seat.wind }}</text>
          <text class="seat-name">{{ seat.name }}</text>
          <text class="seat-score">{{ formatScore(seat.score) }}</text>
          <text class="seat-rank">{{ seat.rank }}位</text>
        </view>
      </view>

      <view v-if="draft" class="draft-banner">
        <text>第 {{ draft.index + 1 }} 盘{{ draft.pending ? '待确认' : '草稿' }}</text>
        <button class="room-link" @tap="editorOpen = true">{{ draft.pending ? '查看提交' : '继续录分' }}</button>
      </view>
      <text v-if="draftError && !editorOpen" class="form-error">{{ draftError }}</text>

      <view class="round-table">
        <view class="round-columns round-header">
          <text>盘次</text><text v-for="wind in WINDS" :key="wind">{{ wind }}</text>
        </view>
        <button
          v-for="(label, index) in roundLabels" :key="label" class="round-columns round-row"
          :class="{ 'next-round': canEdit && index === recordCount }"
          :disabled="index >= recordCount && (!canEdit || index !== recordCount)" @tap="selectRound(index)"
        >
          <view class="round-name">
            <text>{{ label }}</text>
            <text v-if="canEdit && index === recordCount" class="round-label">待录</text>
          </view>
          <text v-for="seat in seats" :key="seat.seat" class="round-score">
            {{ scores.roundScores[index] ? formatScore(scores.roundScores[index][seat.seat]) : '—' }}
          </text>
        </button>
      </view>

      <view v-if="canEdit && recordCount < ROUND_COUNT" class="score-footer">
        <button class="room-button primary" @tap="openRound(recordCount)">
          {{ draft ? '继续第 ' + (draft.index + 1) + ' 盘' : '录第 ' + (recordCount + 1) + ' 盘' }}
        </button>
      </view>
    </template>

    <view v-if="editorOpen && draft" class="sheet-overlay" @touchmove.stop>
      <view class="score-sheet">
        <view class="sheet-heading">
          <text>第 {{ draft.index + 1 }} 盘 · {{ roundLabels[draft.index] }}</text>
          <button class="room-link" @tap="editorOpen = false">稍后继续</button>
        </view>
        <scroll-view class="sheet-scroll" scroll-y>
          <view class="sheet-content">
            <text v-if="reviewing" class="form-error">比分已变化。请核对当前盘分和本次录入后再提交。</text>
            <text v-if="draft.pending" class="form-note">此笔提交正在等待确认。重试会核对同一笔记录。</text>
            <text v-if="!canEdit && !draft.pending" class="form-note">当前房间已停止录分。</text>
            <view v-if="canEditFields">
              <view class="choice-row">
                <button v-for="outcome in outcomes" :key="outcome.value" class="choice"
                  :class="{ selected: draft.outcome === outcome.value }" @tap="chooseOutcome(outcome.value)">{{ outcome.label }}</button>
              </view>
              <template v-if="draft.outcome && draft.outcome !== 'draw'">
                <text class="field-title">和牌者</text>
                <view class="player-row">
                  <button v-for="seat in seats" :key="seat.seat" class="choice"
                    :class="{ selected: draft.fields.winner === seat.seat }" @tap="selectWinner(seat.seat)">{{ seat.name }}</button>
                </view>
                <template v-if="draft.outcome === 'discard'">
                  <text class="field-title">点炮者</text>
                  <view class="player-row">
                    <button v-for="seat in seats" :key="seat.seat" class="choice" :disabled="draft.fields.winner === seat.seat"
                      :class="{ selected: draft.fields.discarder === seat.seat }" @tap="setFields({ discarder: seat.seat })">{{ seat.name }}</button>
                  </view>
                </template>
                <view class="fan-entry">
                  <text class="field-title">番数</text>
                  <input class="room-input fan-input" type="number" maxlength="7" :value="String(draft.fields.fan)"
                    placeholder="番数" @input="setFields({ fan: inputValue($event) })">
                  <button class="room-link" @tap="showFans = !showFans">番种 {{ draft.fields.fanIds.length }}</button>
                </view>
                <view v-if="showFans" class="fan-list">
                  <view v-for="group in FAN_GROUPS" :key="group.fan" class="fan-group">
                    <text>{{ group.fan }} 番</text>
                    <view class="fan-options">
                      <button v-for="option in group.items" :key="option.id" class="choice"
                        :class="{ selected: draft.fields.fanIds.includes(option.id) }" @tap="pickFan(option.id)">{{ option.name }}</button>
                    </view>
                  </view>
                </view>
              </template>
              <template v-if="draft.outcome">
                <text class="field-title">调整分</text>
                <view class="player-row">
                  <view v-for="seat in seats" :key="seat.seat" class="adjustment">
                    <text>{{ seat.wind }}</text>
                    <input class="room-input" type="text" maxlength="8" :value="String(draft.fields.adjustments[seat.seat])"
                      placeholder="0" @input="setAdjustment(seat.seat, inputValue($event))">
                  </view>
                </view>
              </template>
            </view>

            <view v-if="preview" class="preview">
              <text class="field-title">本盘预览</text>
              <view class="player-row">
                <view v-for="seat in seats" :key="seat.seat" class="preview-seat">
                  <text>{{ seat.wind }}</text>
                  <text v-if="currentRound" class="previous-score">原 {{ formatScore(scores.roundScores[draft.index][seat.seat]) }}</text>
                  <text class="preview-points">{{ formatScore(preview[seat.seat]) }}</text>
                </view>
              </view>
            </view>
            <text v-if="submitError || draftError" class="form-error">{{ submitError || draftError }}</text>
            <text v-else-if="canEditFields && !prepared.round" class="form-note">{{ prepared.message }}</text>
          </view>
        </scroll-view>
        <view class="sheet-actions">
          <button v-if="!draft.pending" class="room-button secondary" :disabled="submitting" @tap="discardDraft">丢弃草稿</button>
          <button v-if="connection !== 'current'" class="room-button secondary" @tap="refresh">重新连接</button>
          <button v-else class="room-button primary" :disabled="!canSubmit" @tap="submitRound">
            {{ submitting ? '正在确认' : draft.pending ? '重试确认' : reviewing ? '核对并提交' : '确认盘分' }}
          </button>
        </view>
      </view>
    </view>

    <view v-if="detail !== null && activeDetail" class="sheet-overlay" @touchmove.stop>
      <view class="score-sheet detail-sheet">
        <view class="sheet-heading">
          <text>第 {{ detail + 1 }} 盘 · {{ roundKind(activeDetail) }}</text>
          <button class="room-link" @tap="detail = null">关闭</button>
        </view>
        <view class="sheet-content">
          <text v-if="!activeDetail.draw">{{ activeDetail.fan }} 番 · {{ fanName(activeDetail) }}</text>
          <view v-if="!activeDetail.draw" class="detail-line">
            <text>和牌 {{ seats[activeDetail.winner]?.name }}</text>
            <text v-if="activeDetail.winner !== activeDetail.discarder">点炮 {{ seats[activeDetail.discarder]?.name }}</text>
          </view>
          <view class="player-row">
            <view v-for="seat in seats" :key="seat.seat" class="preview-seat">
              <text>{{ seat.wind }}</text>
              <text class="preview-points">{{ formatScore(scores.roundScores[detail][seat.seat]) }}</text>
              <text v-if="activeDetail.adjustments[seat.seat] !== 0" class="previous-score">
                调整 {{ formatScore(activeDetail.adjustments[seat.seat]) }}
              </text>
            </view>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.room-score-page { min-height: 100vh; box-sizing: border-box; padding: 28rpx 24rpx calc(100rpx + env(safe-area-inset-bottom)); background: #f6f8f7; color: #142d29; }
.score-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12rpx; margin-bottom: 24rpx; }
.score-progress, .score-sync { display: flex; align-items: flex-start; gap: 8rpx; flex-direction: column; font-size: 24rpx; color: #48635d; }
.score-title { color: #142d29; font-size: 42rpx; font-weight: 800; line-height: 1.12; }
.score-sync { text-align: right; align-items: flex-end; max-width: 46%; }
.score-sync.warning, .draft-banner { color: #8a510b; }
.seat-grid, .player-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10rpx; }
.seat-card, .preview-seat { display: flex; flex-direction: column; gap: 8rpx; min-width: 0; padding: 14rpx 10rpx; border: 1rpx solid #dbe5e0; border-radius: 12rpx; background: #fff; }
.seat-card.my-seat { border-color: #779b90; background: #e7f1ec; }
.seat-wind, .seat-rank, .previous-score { font-size: 21rpx; color: #48635d; }
.seat-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 25rpx; font-weight: 600; }
.seat-score, .preview-points { font-size: 34rpx; font-weight: 800; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.draft-banner { display: flex; justify-content: space-between; align-items: center; margin-top: 18rpx; padding: 14rpx 18rpx; border-radius: 10rpx; background: #fff0d9; font-size: 25rpx; }
.round-table { margin-top: 22rpx; border: 1rpx solid #dbe5e0; border-radius: 12rpx; background: #fff; overflow: hidden; }
.round-columns { display: grid; align-items: center; grid-template-columns: 1.45fr repeat(4, minmax(0, 1fr)); column-gap: 4rpx; text-align: center; padding: 12rpx; }
.round-header { background: #e7f1ec; color: #275b4c; font-size: 23rpx; font-weight: 700; }
.round-row { width: 100%; margin: 0; border-radius: 0; border-bottom: 1rpx solid #e7eeea; background: #fff; color: #142d29; font-size: 25rpx; line-height: 1.3; min-height: 70rpx; }
.round-row[disabled] { background: #fff; color: #73857e; opacity: 1; }
.round-row.next-round { background: #e7f1ec; color: #195943; font-weight: 700; }
.round-name { display: grid; gap: 3rpx; }
.round-label { font-size: 19rpx; }
.round-score { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.score-footer { position: fixed; z-index: 2; left: 0; right: 0; bottom: 0; box-sizing: border-box; padding: 14rpx 24rpx calc(16rpx + env(safe-area-inset-bottom)); background: #f6f8f7; border-top: 1rpx solid #dbe5e0; }
.room-button { margin: 0; width: 100%; min-height: 78rpx; padding: 14rpx 18rpx; border-radius: 12rpx; font-size: 26rpx; line-height: 1.4; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.room-button.primary { background: #195943; color: #fff; }
.room-button.secondary { background: #e7f1ec; color: #195943; }
.room-button[disabled] { opacity: .55; }
.room-link { min-height: 44rpx; display: flex; align-items: center; margin: 0; padding: 6rpx 0; border: 0; line-height: 1.25; background: transparent; color: #195943; font-size: 25rpx; font-weight: 700; }
.room-button::after, .room-link::after, .round-row::after, .choice::after { border: 0; }
.score-empty { display: flex; flex-direction: column; gap: 18rpx; padding: 80rpx 18rpx; text-align: center; }
.sheet-overlay { position: fixed; z-index: 4; inset: 0; display: flex; align-items: flex-end; background: rgba(18, 36, 31, .45); }
.score-sheet { width: 100%; max-height: 94vh; background: #fff; border-radius: 20rpx 20rpx 0 0; padding-bottom: env(safe-area-inset-bottom); display: flex; flex-direction: column; }
.sheet-heading { display: flex; justify-content: space-between; align-items: center; gap: 12rpx; padding: 18rpx 24rpx; border-bottom: 1rpx solid #e7eeea; font-size: 30rpx; font-weight: 800; }
.sheet-scroll { max-height: 70vh; }
.sheet-content { box-sizing: border-box; padding: 18rpx 24rpx; }
.field-title { display: block; margin: 16rpx 0 9rpx; font-size: 25rpx; font-weight: 700; }
.choice-row, .sheet-actions { display: flex; gap: 10rpx; }
.choice { min-width: 0; margin: 0; min-height: 61rpx; padding: 8rpx; border: 1rpx solid #dbe5e0; border-radius: 9rpx; background: #f6f8f7; color: #142d29; font-size: 23rpx; line-height: 1.2; overflow-wrap: anywhere; }
.choice-row .choice { flex: 1; }
.choice.selected { color: #fff; background: #195943; border-color: #195943; }
.choice[disabled] { opacity: .5; }
.fan-entry { display: flex; align-items: center; gap: 15rpx; margin-top: 14rpx; }
.fan-entry .field-title { margin: 0; }
.room-input { height: 63rpx; min-width: 0; background: #f6f8f7; border: 1rpx solid #dbe5e0; box-sizing: border-box; padding: 8rpx; border-radius: 9rpx; font-size: 25rpx; text-align: center; }
.fan-input { width: 130rpx; }
.fan-list { margin-top: 10rpx; }
.fan-group { margin-bottom: 9rpx; color: #48635d; font-size: 21rpx; }
.fan-options { display: flex; flex-wrap: wrap; gap: 6rpx; margin-top: 5rpx; }
.fan-options .choice { min-height: 51rpx; font-size: 21rpx; }
.adjustment { min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 4rpx; font-size: 21rpx; }
.adjustment .room-input { width: 100%; }
.preview { margin-top: 15rpx; }
.form-error, .form-note { display: block; padding-top: 10rpx; font-size: 23rpx; line-height: 1.5; }
.form-error { color: #942f25; }
.form-note { color: #48635d; }
.sheet-actions { padding: 12rpx 24rpx; border-top: 1rpx solid #e7eeea; }
.detail-line { display: flex; flex-wrap: wrap; gap: 15rpx; margin: 12rpx 0; }
.detail-sheet .sheet-content { font-size: 26rpx; }
</style>
