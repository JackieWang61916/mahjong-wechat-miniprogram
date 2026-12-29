<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onLoad, onShareAppMessage, onUnload } from '@dcloudio/uni-app'
import {
  FAN_GROUPS, MIN_FAN, ROUND_COUNT, WINDS, chaseTable, emptyRound, fanName, formatTimestamp, playerIndexes,
  roundChanges, roundLabels, scoreSummary, toggleRoundFan,
  type RoundRecord,
} from '../../core/matches'
import { fanSelectionConflict, validateFanSelection } from '../../core/fan-validation'
import ScoreboardNav from './ScoreboardNav.vue'
import PenaltyEditor from '../../components/PenaltyEditor.vue'
import PenaltyDetails from '../../components/PenaltyDetails.vue'
import { applyPenalty, isStopped, penaltyFields, type RoundPenalty } from '../../core/penalties'
import { confirmFanSelection, hideKeyboard } from '../../adapters/feedback'
import { useLanguage } from '../../adapters/language'
import { fanLabel } from '../../core/fan-labels'
import { getAppShareMessage } from '../../adapters/navigation'
import { callRoom, getRoomMessage, makeOperationId, RoomError } from '../../room/client'
import { prepareRoomRound, roomRoundDraftKey, type RoundOutcome } from '../../room/scoring'
import { loadRoomDraft, saveRoomDraft, type RoomScoreDraft } from '../../room/scoring-drafts'
import { useRoom } from '../../room/useRoom'
import { hasScorecard } from '../../scorecard/report'
import { shareScorecard } from '../../scorecard/share'

const roomId = ref('')
const { snapshot, connection, errorMessage, apply, refresh } = useRoom(roomId)
const draft = ref<RoomScoreDraft | null>(null)
const editorOpen = ref(false)
const penaltySeat = ref<number | null>(null)
const detail = ref<number | null>(null)
const submitting = ref(false)
const showChaseModal = ref(false)
const submitError = ref('')
const draftError = ref('')
let redirecting = false
let unloaded = false

const { language, tr } = useLanguage()
const match = computed(() => snapshot.value?.match ?? null)
const scores = computed(() => scoreSummary(match.value?.records ?? []))
const recordCount = computed(() => match.value?.records.length ?? 0)
const windClasses = ['wind-east', 'wind-south', 'wind-west', 'wind-north']
const windLabels = computed(() => language.value === 'en' ? ['E', 'S', 'W', 'N'] : WINDS)
const seatOrder = computed(() => language.value === 'en'
  ? ['E-S-N-W', 'S-E-W-N', 'W-N-E-S', 'N-W-S-E']
  : ['东-南-北-西', '南-东-西-北', '西-北-东-南', '北-西-南-东'])
const displayRounds = computed(() => language.value === 'en'
  ? roundLabels.map((_, index) => `${windLabels.value[Math.floor(index / 4)]}${index % 4 + 1}`)
  : roundLabels)
const startTimeLabel = computed(() => match.value ? formatTimestamp(match.value.startTime) : '')
const endTimeLabel = computed(() => match.value?.endTime ? formatTimestamp(match.value.endTime) : tr('未结束', 'Not ended'))
const rankLabels = computed(() => scores.value.rankings.map((rank) =>
  tr(rank, String(['一', '二', '三', '四'].indexOf(rank) + 1))))
const remarkLines = computed(() => (match.value?.records ?? []).map((record) =>
  fanName(record).split('/').map((label) => fanLabel(label, language.value))))
const chaseRows = computed(() => chaseTable((match.value?.names ?? []).map((name, index) => name || windLabels.value[index]), scores.value.totals))

const canEdit = computed(() => snapshot.value?.owner && snapshot.value.status === 'playing'
  && connection.value !== 'unavailable')
const canEditFields = computed(() => canEdit.value && !draft.value?.pending && !submitting.value)
const reviewing = computed(() => Boolean(draft.value && !draft.value.pending
  && (draft.value.needsReview || draft.value.version !== snapshot.value?.version)))
const activeDetail = computed(() => detail.value === null ? null : match.value?.records[detail.value] ?? null)
const prepared = computed(() => {
  if (!draft.value?.outcome) return { round: null, message: '请选择本盘结果' }
  try {
    return { round: prepareRoomRound(draft.value.outcome, draft.value.fields), message: '' }
  } catch (error) {
    return { round: null, message: error instanceof Error ? error.message : '请检查录分表单' }
  }
})
const fanValidation = computed(() => validateFanSelection(
  draft.value?.fields.fanIds ?? [], draft.value?.fields.fan ?? 0,
))
const fanValidationNotice = computed(() => fanValidation.value.errors[0]?.message ?? fanValidation.value.warnings[0]?.message ?? '')
const canApplyFanSuggestion = computed(() => Boolean(draft.value)
  && Number(draft.value?.fields.fan) < fanValidation.value.suggestedFan)
const preview = computed(() => {
  const round = draft.value?.pending?.draft ?? prepared.value.round
  return round ? roundChanges(round) : null
})
const syncLabel = computed(() => {
  if (draft.value) return draft.value.pending ? tr('待确认', 'Pending') : tr('继续录分', 'Resume')
  return connection.value === 'current' ? tr('刷新比分', 'Refresh') : tr('重新连接', 'Reconnect')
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

function roundScoreClass(row: number, player: number) {
  const score = scores.value.roundScores[row]?.[player]
  if (!score) return ''
  if (score > 0) return 'positive'

  const record = match.value?.records[row]
  if (!record || record.draw || record.fan <= 0 || record.winner === player) return 'negative'
  if (record.winner === record.discarder && playerIndexes.includes(record.winner)) return 'self-draw-loss'
  if (record.discarder === player) return 'discard-loss'
  return 'negative'
}

function canEditRow(index: number) {
  return canEdit.value && index <= recordCount.value
}

function showDraftOrRefresh() {
  if (draft.value) editorOpen.value = true
  else void refresh()
}

function closeScoreEditor() {
  penaltySeat.value = null
  editorOpen.value = false
  hideKeyboard()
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
  setDraft({
    index, version: room.version, outcome,
    fields: {
      winner: initial.winner, discarder: initial.discarder, fan: initial.fan || MIN_FAN,
      fanIds: [...initial.fanIds], adjustments: [...initial.adjustments],
      ...penaltyFields(initial.penalties),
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

function selectOutcome(outcome: RoomScoreDraft['outcome'], fields: RoomScoreDraft['fields']) {
  if (!draft.value || !canEditFields.value) return
  submitError.value = ''
  setDraft({ ...draft.value, outcome, fields })
}

function changeDraw(event: { detail: { value: string[] } }) {
  if (!draft.value) return
  const { fields } = draft.value
  const outcome = event.detail.value.includes('draw') ? 'draw'
    : fields.winner >= 0 && fields.winner === fields.discarder ? 'self' : 'discard'
  selectOutcome(outcome, fields)
}

function adjustFan(delta: number) {
  if (draft.value) setFields({ fan: Math.max(MIN_FAN, (Number(draft.value.fields.fan) || MIN_FAN) + delta) })
}

function setFields(patch: Partial<RoomScoreDraft['fields']>) {
  if (!draft.value || !canEditFields.value) return
  submitError.value = ''
  setDraft({ ...draft.value, fields: { ...draft.value.fields, ...patch } })
}

function selectWinner(seat: number) {
  if (!draft.value) return
  const { fields } = draft.value
  if (fields.winner === seat || isStopped(fields.penalties, seat)) return
  const discarder = fields.discarder === fields.winner || fields.discarder === seat ? -1 : fields.discarder
  selectOutcome('discard', { ...fields, winner: seat, discarder })
}

function changePenalty(entry?: RoundPenalty, previous = penaltySeat.value ?? -1) {
  if (!draft.value || !canEditFields.value) return
  const open = draft.value
  const fields = applyPenalty(open.fields, previous, entry)
  const outcome = open.outcome !== 'draw' && fields.winner < 0 ? '' : open.outcome
  submitError.value = ''
  if (!setDraft({ ...open, outcome, fields })) {
    draft.value = open
    return
  }
  penaltySeat.value = null
}

function showPenaltyDetail(index: number) {
  if (match.value?.records[index]?.penalties?.length) detail.value = index
}

function selectDiscarder(seat: number) {
  if (!draft.value) return
  const { fields } = draft.value
  selectOutcome(fields.winner === seat ? 'self' : 'discard', { ...fields, discarder: seat })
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

async function pickFan(id: number) {
  if (!draft.value) return
  const { fields } = draft.value
  if (fanSelectionConflict(fields.fanIds, id) && !(await confirmFanSelection())) return
  const next = toggleRoundFan({
    ...emptyRound(), fan: Number(fields.fan), fanIds: fields.fanIds,
  }, id)
  setFields({ fan: next.fan, fanIds: next.fanIds })
}

function applyFanSuggestion() {
  if (!draft.value || !canEditFields.value) return
  setFields({ fan: fanValidation.value.suggestedFan })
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
    closeScoreEditor()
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
  <view class="page-shell score-page" :class="{ 'is-english': language === 'en' }">
    <!-- 微信会把条件表达式原值交给视图。只传是否显示，避免重复发送整局和录分草稿。 -->
    <view v-if="match && true" class="score-card">
      <view class="score-table">
        <view class="info-row info-dark">
          <view class="info-label fit-cell"><text class="fit-text">{{ tr('选手姓名', 'Players') }}</text></view>
          <view v-for="(wind, index) in windLabels" :key="wind">{{ match.names[index] }}</view>
          <text class="info-status">{{ snapshot?.owner ? tr('房主', 'Host') : tr('查看', 'Viewer') }}</text>
        </view>
        <view class="info-row">
          <view class="info-label fit-cell"><text class="fit-text">{{ tr('开局座位', 'Seats') }}</text></view>
          <view v-for="wind in windLabels" :key="wind" class="seat-cell fit-cell">
            <text class="fit-text">{{ wind }}</text>
          </view>
          <text></text>
        </view>
        <view class="info-row">
          <view class="info-label fit-cell"><text class="fit-text">{{ tr('每圈座位', 'Rotation') }}</text></view>
          <view v-for="order in seatOrder" :key="order">{{ order }}</view>
          <button v-if="snapshot?.status === 'finished' && hasScorecard(match)"
            class="row-button scorecard-button" @tap="shareScorecard(match)">{{ tr('成绩单', 'Results') }}</button>
          <text v-else class="info-status">{{ snapshot?.status === 'finished' ? tr('已结束', 'Finished') : tr('进行中', 'In play') }}</text>
        </view>

        <view class="score-header">
          <text class="round-cell">{{ tr('盘序', 'Hand') }}</text>
          <template v-for="player in playerIndexes" :key="player"><text class="header-sub">{{ tr('得分', 'Pts') }}</text><text class="header-sub">{{ tr('累计', 'Total') }}</text></template>
          <view class="remark-cell fit-cell"><text class="fit-text">{{ tr('番种备注', 'Fan notes') }}</text></view>
        </view>
        <view class="score-row total-row">
          <text class="round-cell">{{ tr('合计', 'Total') }}</text>
          <template v-for="player in playerIndexes" :key="player"><text></text><text class="total-value">{{ scores.totals[player] }}</text></template>
          <button class="row-button chase-button fit-cell" @tap="showChaseModal = true"><text class="fit-text">{{ tr('追分策略', 'Chase') }}</text></button>
        </view>
        <view class="score-row rank-row">
          <text class="round-cell">{{ tr('名次', 'Rank') }}</text>
          <template v-for="player in playerIndexes" :key="player"><text></text><text class="rank-value">{{ rankLabels[player] }}</text></template>
          <text></text>
        </view>

        <view v-for="(label, row) in displayRounds" :key="label" class="score-row">
          <text class="round-cell" :class="[windClasses[Math.floor(row / 4)], { 'has-penalty': match.records[row]?.penalties?.length }]"
            @tap="showPenaltyDetail(row)">{{ label }}</text>
          <template v-for="player in playerIndexes" :key="player">
            <text class="score-value" :class="roundScoreClass(row, player)">{{ scores.roundScores[row]?.[player] ?? '' }}</text>
            <text class="cumulative">{{ scores.cumulativeScores[row]?.[player] ?? '' }}</text>
          </template>
          <view
            class="remark-cell fit-cell"
            :class="{ 'short-remark': remarkLines[row]?.[0].length === 2 || remarkLines[row]?.[0].length === 3 }"
            :style="{ '--fit-chars': remarkLines[row]?.[0].length || 0 }"
          >
            <scroll-view v-if="remarkLines[row] && (language === 'en' || remarkLines[row].length > 1)" class="remark-scroll" scroll-y>
              <button class="multi-remark" @tap="selectRound(row)">
                <text v-for="(label, index) in remarkLines[row]" :key="index" class="remark-line">{{ label }}{{ index < remarkLines[row].length - 1 ? '/' : '' }}</text>
              </button>
            </scroll-view>
            <button v-else-if="canEditRow(row) || row < recordCount" class="row-button" @tap="selectRound(row)">
              <text v-if="remarkLines[row] && true" class="fit-text">{{ remarkLines[row][0] }}</text>
              <text v-else class="score-entry-label">{{ tr('计分', 'Score') }}</text>
            </button>
          </view>
        </view>
      </view>

      <view class="match-footer">
        <button class="save-match" hover-class="save-pressed" @tap="showDraftOrRefresh">{{ syncLabel }}</button>
        <view class="match-times">
          <view class="time-line"><text>{{ tr('开始时间', 'Started') }}</text><text class="time-value">{{ startTimeLabel }}</text></view>
          <view class="time-line"><text>{{ tr('结束时间', 'Ended') }}</text><text class="time-value">{{ endTimeLabel }}</text></view>
        </view>
        <text class="round-progress">{{ recordCount }}/{{ ROUND_COUNT }}{{ tr('盘已记录', ' hands') }}</text>
      </view>
    </view>

    <view v-else class="room-empty-state">
      <text>{{ errorMessage || (roomId ? tr('正在加载房间比分', 'Loading scores') : tr('房间链接无效', 'Invalid room link')) }}</text>
      <button v-if="roomId && connection !== 'loading'" class="ghost-button" @tap="refresh">{{ tr('重新加载', 'Reload') }}</button>
      <button class="ghost-button" @tap="toRooms">{{ tr('返回多人房间', 'Back to rooms') }}</button>
    </view>

    <text v-if="match && connection !== 'current'" class="room-notice" aria-live="polite">
      {{ tr('连接异常，当前显示已确认比分。', 'Showing confirmed scores while reconnecting.') }}
    </text>
    <text v-if="draftError && !editorOpen" class="room-notice" aria-live="polite">{{ draftError }}</text>

    <ScoreboardNav @refresh="refresh" />

    <view v-if="editorOpen && draft && true" class="modal-mask">
      <view v-if="penaltySeat !== null" class="penalty-dialog">
        <PenaltyEditor :title="displayRounds[draft.index]" :names="match?.names ?? []"
          :fields="draft.fields" :draw="draft.outcome === 'draw'" :previous-seat="penaltySeat" :disabled="!canEditFields"
          @save="changePenalty($event)" @cancel="penaltySeat = null" />
        <text v-if="draftError" class="room-notice penalty-error" aria-live="polite">{{ draftError }}</text>
      </view>
      <view v-else class="modal-card score-modal" :class="{ 'with-penalty': draft.fields.penalties?.length }">
        <view class="modal-title penalty-header">
          <text>{{ displayRounds[draft.index] }} · {{ tr('计分', 'Score') }}</text>
          <button class="penalty-open" :disabled="!canEditFields || draft.fields.penalties?.length === 4" @tap="penaltySeat = -1">
            {{ draft.fields.penalties?.length ? tr('＋ 添加处罚', '+ Penalty') : tr('本盘处罚', 'Penalty') }}
          </button>
        </view>
        <view class="fan-control">
          <button v-for="delta in [-10, -5, -1]" :key="delta" class="step-button" :disabled="!canEditFields || draft.outcome === 'draw'" @tap="adjustFan(delta)">{{ delta }}</button>
          <input :value="String(draft.fields.fan)" @input="setFields({ fan: inputValue($event) })" class="fan-input" type="number" :disabled="!canEditFields || draft.outcome === 'draw'" />
          <text>{{ tr('番', 'fan') }}</text>
          <button v-for="delta in [1, 5, 10]" :key="delta" class="step-button" :disabled="!canEditFields || draft.outcome === 'draw'" @tap="adjustFan(delta)">+{{ delta }}</button>
          <checkbox-group @change="changeDraw"><label class="draw-label"><checkbox value="draw" :disabled="!canEditFields" :checked="draft.outcome === 'draw'" color="#303030" />{{ tr('荒庄', 'Draw') }}</label></checkbox-group>
        </view>

        <view class="player-grid">
          <view v-for="(name, index) in match?.names ?? []" :key="index" class="form-player">
            <text class="player-name">{{ name || windLabels[index] }}</text>
            <button v-if="draft.outcome !== 'draw' && isStopped(draft.fields.penalties, index)" class="player-choice stopped" :disabled="!canEditFields" @tap="penaltySeat = index">{{ tr('停和', 'Stopped') }}</button>
            <button v-else-if="draft.outcome !== 'draw'" :id="'winner-' + index" :disabled="!canEditFields" class="player-choice winner-choice" :class="{ selected: draft.fields.winner === index }" @tap="selectWinner(index)">
              <text class="choice-mark">{{ draft.fields.winner === index ? '✓' : '' }}</text>{{ tr('和牌', 'Win') }}
            </button>
            <button v-if="draft.outcome !== 'draw'" :id="'from-' + index" :disabled="!canEditFields" class="player-choice discarder-choice" :class="{ selected: draft.fields.discarder === index }" @tap="selectDiscarder(index)">
              <text class="choice-mark">{{ draft.fields.discarder === index ? '✓' : '' }}</text>{{ draft.fields.winner === index && draft.fields.discarder === index ? tr('自摸', 'Self-draw') : tr('点炮', 'Deal-in') }}
            </button>
            <label class="adjust-label">{{ tr('调整', 'Adj.') }}<input :value="String(draft.fields.adjustments[index])" :disabled="!canEditFields" @input="setAdjustment(index, inputValue($event))" class="adjust-input" type="number" /></label>
          </view>
        </view>
        <view v-if="draft.outcome === 'draw'" class="draw-hint">{{ tr('荒庄不产生和牌分，调整分和处罚仍计入本盘。', 'Draws still include adjustments and penalties.') }}</view>
        <PenaltyDetails v-if="draft.fields.penalties?.length" :names="match?.names ?? []" :entries="draft.fields.penalties"
          editable :disabled="!canEditFields" @edit="penaltySeat = $event" @remove="changePenalty(undefined, $event)" />

        <view v-if="draft.outcome !== 'draw'" class="fan-heading"><text>{{ tr('标记番种', 'Fan patterns') }}</text><text>{{ tr(`已选 ${draft.fields.fanIds.length} 项`, `${draft.fields.fanIds.length} selected`) }}</text></view>
        <view v-if="draft.outcome !== 'draw' && fanValidationNotice" class="fan-validation" aria-live="polite">
          <text class="room-notice">{{ fanValidationNotice }}</text>
          <button v-if="canApplyFanSuggestion" class="ghost-button fan-suggestion" @tap="applyFanSuggestion">
            {{ tr(`采用建议 ${fanValidation.suggestedFan} 番`, `Use ${fanValidation.suggestedFan} fan`) }}
          </button>
        </view>
        <scroll-view v-if="draft.outcome !== 'draw'" class="fan-table" scroll-y>
          <view v-for="group in FAN_GROUPS" :key="group.fan" class="fan-group">
            <text class="fan-group-label">{{ group.fan }}{{ tr('番', ' fan') }}</text>
            <view class="fan-group-grid">
              <button v-for="fan in group.items" :key="fan.id" class="fan-option"
                :class="['fan-length-' + fan.name.length, { selected: draft.fields.fanIds.includes(fan.id) }]"
                :disabled="!canEditFields" @tap="pickFan(fan.id)">
                {{ fanLabel(fan.name, language) }}
              </button>
            </view>
          </view>
        </scroll-view>
        <view v-if="preview && true" class="room-round-preview">
          <text v-for="(points, seat) in preview" :key="seat">{{ windLabels[seat] }} {{ points > 0 ? '+' + points : points }}</text>
        </view>
        <text v-if="submitError || draftError" class="room-notice" aria-live="polite">{{ submitError || draftError }}</text>
        <text v-else-if="reviewing" class="room-notice">{{ tr('比分已更新，请核对后确认。', 'Scores changed. Review before confirming.') }}</text>
        <text v-else-if="draft.pending && true" class="room-notice">{{ tr('此盘待确认，重试会核对同一笔记录。', 'Retry checks the same submission.') }}</text>
        <text v-else-if="canEditFields && !prepared.round" class="room-notice">{{ prepared.message }}</text>
        <view class="modal-actions">
          <button class="ghost-button" @tap.stop="closeScoreEditor">{{ tr('关闭', 'Close') }}</button>
          <button v-if="!draft.pending" class="ghost-button" :disabled="submitting" @tap.stop="discardDraft">{{ tr('丢弃草稿', 'Discard') }}</button>
          <button v-if="connection !== 'current'" class="primary-button" @tap.stop="refresh">{{ tr('重新连接', 'Reconnect') }}</button>
          <button v-else class="primary-button" :disabled="!canSubmit" @tap.stop="submitRound">
            {{ submitting ? tr('正在确认', 'Confirming') : draft.pending ? tr('重试确认', 'Retry') : tr('确定', 'OK') }}
          </button>
        </view>
      </view>
    </view>

    <view v-if="detail !== null && activeDetail && true" class="modal-mask">
      <view class="modal-card" :class="activeDetail.penalties?.length ? 'score-modal' : 'small-modal'">
        <view class="modal-title">{{ displayRounds[detail] }} · {{ activeDetail.draw ? tr('荒庄', 'Draw') : fanName(activeDetail) }}</view>
        <text v-if="!activeDetail.draw">{{ activeDetail.fan }}{{ tr('番', ' fan') }} · {{ match?.names[activeDetail.winner] }}</text>
        <PenaltyDetails v-if="activeDetail.penalties?.length" :names="match?.names ?? []" :entries="activeDetail.penalties" :record="activeDetail" />
        <view v-else class="room-round-preview">
          <text v-for="(points, seat) in scores.roundScores[detail]" :key="seat">{{ windLabels[seat] }} {{ points > 0 ? '+' + points : points }}</text>
        </view>
        <view class="modal-actions"><button class="primary-button" @tap="detail = null">{{ tr('关闭', 'Close') }}</button></view>
      </view>
    </view>

    <view v-if="showChaseModal" class="modal-mask">
      <view class="modal-card chase-modal">
        <view class="modal-title">{{ tr('追分策略', 'Chase strategy') }}</view>
        <view v-if="chaseRows.length" class="chase-table">
          <view class="chase-header"><text>{{ tr('追者', 'Behind') }}</text><text>{{ tr('被追', 'Ahead') }}</text><text>{{ tr('分差', 'Gap') }}</text><text>{{ tr('自摸', 'Self') }}</text><text>{{ tr('对点', 'Direct') }}</text><text>{{ tr('旁点', 'Other') }}</text></view>
          <view v-for="row in chaseRows" :key="`${row.chaser}-${row.target}`" class="chase-row">
            <text>{{ row.chaser }}</text><text>{{ row.target }}</text><text>{{ row.diff }}</text><text>{{ row.selfDraw }}</text><text>{{ row.against }}</text><text>{{ row.outside }}</text>
          </view>
        </view>
        <view v-else class="empty-state">{{ tr('至少完成一盘并产生累计分后显示追分策略。', 'Record a hand to see the chase strategy.') }}</view>
        <view class="modal-actions"><button class="primary-button" @tap="showChaseModal = false">{{ tr('确定', 'OK') }}</button></view>
      </view>
    </view>
  </view>
</template>

<style scoped src="../scoreboard/fan-remarks.css"></style>
<style scoped src="../scoreboard/penalty-layout.css"></style>
<style scoped>
.score-page {
  box-sizing: border-box;
  padding: 6px 8px 0;
  background: var(--ui-bg, #f7f8fa);
  color: #171a1e;
}
.score-page::after {
  /* Keep the footer scrollable above the fixed navigation on short screens. */
  content: '';
  display: block;
  height: var(--bottom-nav-space);
}
.score-card {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: 6px;
  min-height: 540px;
  height: calc(100vh - 6px - var(--bottom-nav-space));
}
.score-table {
  --score-columns: minmax(40px, 1.25fr) repeat(8, minmax(0, 1fr)) minmax(56px, 1.45fr);
  --label-size: clamp(9px, calc(var(--score-vh, 1vh) * 1.55), 12px);
  --score-size: clamp(10px, calc(var(--score-vh, 1vh) * 2.2 - 1px), 16px);
  display: grid;
  grid-template-rows: repeat(3, minmax(0, .8fr)) repeat(19, minmax(0, 1fr));
  box-sizing: border-box;
  min-width: 0;
  overflow: hidden;
  border: 1px solid #d9dde1;
  border-radius: 6px;
  background: #fff;
  font-size: var(--label-size);
  text-align: center;
  line-height: 1.15;
}
.info-row, .score-row, .score-header { display: grid; grid-template-columns: var(--score-columns); min-height: 0; }
.info-row > text, .info-row > view, .info-row > button, .score-row > text, .score-row > view, .score-row > button,
.score-header > text, .score-header > view {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-right: 1px solid #e2e5e8;
  border-bottom: 1px solid #e2e5e8;
}
.info-row > view { grid-column: span 2; }
.info-row > .info-label { grid-column: 1; --fit-width: max(39px, 11vw); --fit-height: calc(var(--score-vh, 1vh) * 2); }
.seat-cell { --fit-chars: 1; --fit-width: 16vw; --fit-height: calc(var(--score-vh, 1vh) * 2); --fit-max: 14px; }
.fit-cell { container-type: size; }
.fit-text {
  line-height: 1.1;
  white-space: nowrap;
  font-size: min(var(--fit-max, 22px), var(--fit-height), calc((var(--fit-width) - 3px) / var(--fit-chars, 4)));
}
@supports (container-type: size) and (font-size: 1cqh) {
  .fit-text {
    font-size: min(var(--fit-max, 22px), 68cqh, calc((100cqw - 3px) / var(--fit-chars, 4)));
  }
}
.info-dark, .total-row, .rank-row { color: #fff; background: #6b7280; }
.info-label, .info-dark, .info-status, .score-header, .round-cell, .total-row, .rank-row { font-weight: 700; }
.info-status { color: #0f766e; }
.row-button { box-sizing: border-box; width: 100%; height: 100%; margin: 0; padding: 0 1px; border-radius: 0; background: transparent; color: inherit; font-size: inherit; line-height: 1.1; }
.score-header { background: #f9fafb; }
.header-sub { color: #606773; }
.score-value { font-size: var(--score-size); }
.cumulative { background: #fafafa; color: #646b75; font-size: calc(var(--label-size) + 1px); font-weight: 700; }
.positive { color: #13785f; }
.negative { color: #646b75; }
.discard-loss { color: #a63830; }
.self-draw-loss { color: #6539a6; }
.wind-east { color: #fff; background: #eaaa40; }
.wind-south { color: #fff; background: #56b879; }
.wind-west { color: #fff; background: #6393ed; }
.wind-north { color: #fff; background: #9a78e8; }
.remark-cell, .chase-button { --fit-width: max(55px, 13vw); --fit-height: calc(var(--score-vh, 1vh) * 2.5); }
.remark-cell { color: #0f766e; font-weight: 700; }
.short-remark { --fit-max: 13px; }
.row-button { display: flex; align-items: center; justify-content: center; font-weight: 700; }
.scorecard-button { color: var(--ui-accent); text-decoration: underline; }
.score-entry-label { font-size: 14px; }
.match-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 40px; }
.save-match { box-sizing: border-box; flex: 0 0 auto; height: 32px; margin: 0; padding: 0 10px; border: 1px solid #c9c9c9; border-radius: 7px; background: rgba(255,255,255,.72); color: #121212; font-size: 13px; font-weight: 700; line-height: 30px; }
.save-pressed { background: #ededed; }
.match-times, .round-progress { font-size: clamp(10px, 2.6vw, 12px); font-variant-numeric: tabular-nums; }
.match-times { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 3px; color: #5d626a; }
.time-line { display: flex; flex-wrap: wrap; gap: 0 5px; }
.time-value, .round-progress { color: #35393e; }
.round-progress { flex: 0 0 auto; font-weight: 700; }

.modal-mask { position: fixed; z-index: 20; inset: 0; display: flex; align-items: center; justify-content: center; box-sizing: border-box; padding: 12px; background: rgba(0,0,0,.42); }
.modal-card { box-sizing: border-box; width: 100%; max-height: 90vh; overflow-y: auto; padding: 14px; border: 1px solid #d6d6d6; border-radius: 14px; background: #fff; color: #202020; box-shadow: 0 8px 26px rgba(0,0,0,.18); }
.modal-title { margin-bottom: 10px; color: #171717; font-size: 18px; line-height: 1.25; font-weight: 750; }
.small-modal { max-width: 304px; }
.score-modal, .chase-modal { max-width: 440px; }
.fan-input, .adjust-input { box-sizing: border-box; min-width: 0; border: 1px solid #ccc; border-radius: 5px; background: #fff; color: #202020; text-align: center; }
.draw-hint { padding: 6px 8px; border-left: 2px solid #555; color: #363636; background: #f3f3f3; font-size: 12px; }
.modal-actions { display: flex; gap: 8px; margin-top: 12px; }
.primary-button, .ghost-button { display: flex; align-items: center; justify-content: center; flex: 1; min-height: 44px; margin: 0; padding: 5px 10px; border: 1px solid #292929; border-radius: 6px; color: #fff; background: #292929; font-size: 15px; font-weight: 650; line-height: 1.2; }
.ghost-button { border-color: #bdbdbd; color: #363636; background: #fff; }
.fan-control { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding-bottom: 8px; border-bottom: 1px solid #ddd; font-size: 12px; }
.step-button, .fan-option, .player-choice { display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-width: 0; margin: 0; padding: 0 3px; border-radius: 5px; color: #2c2c2c; font-size: 12px; line-height: 1.15; }
.step-button { min-width: 28px; min-height: 32px; border: 1px solid #ccc; background: #f7f7f7; }
.fan-input { width: 38px; height: 32px; font-size: 14px; }
.draw-label { display: flex; align-items: center; min-height: 32px; white-space: nowrap; }
.player-grid, .fan-group-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
.player-grid { margin-top: 8px; }
.form-player { display: flex; min-width: 0; flex-direction: column; gap: 3px; padding: 5px 2px; border: 1px solid #dedede; border-radius: 7px; background: #fafafa; }
.player-name { overflow: hidden; color: #222; font-size: 12px; font-weight: 700; text-align: center; text-overflow: ellipsis; white-space: nowrap; }
.player-choice { gap: 4px; min-height: 30px; background: transparent; }
.player-choice.selected { color: #161616; background: #e2e2e2; font-weight: 700; }
.choice-mark { display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 15px; height: 15px; border: 1px solid #8a8a8a; border-radius: 50%; font-size: 11px; }
.selected .choice-mark { border-color: #303030; color: #fff; background: #303030; }
.adjust-label { display: flex; align-items: center; justify-content: center; gap: 3px; color: #555; font-size: 11px; }
.adjust-input { width: 50%; height: 26px; font-size: 12px; }
.draw-hint { margin-top: 8px; }
.fan-heading { display: flex; justify-content: space-between; margin: 10px 0 6px; color: #555; font-size: 12px; }
.fan-table { height: 38vh; max-height: 400px; }
.fan-group { margin-bottom: 7px; }
.fan-group-label { display: block; margin-bottom: 4px; padding: 4px 7px; border-radius: 5px; color: #393939; background: #eee; font-size: 12px; font-weight: 700; }
.fan-option {
  min-height: 34px;
  border: 1px solid #d5d5d5;
  background: #fff;
  font-weight: 700;
}
.fan-option.fan-length-2 { font-size: 14px; }
.fan-option.fan-length-3 { font-size: 13px; }
.fan-option.fan-length-4 { font-size: 12px; }
.fan-option.selected { border-color: #303030; color: #fff; background: #303030; }
.fan-option[disabled], .step-button[disabled] { border-color: #ddd; color: #888; background: #f5f5f5; }
.chase-table { border: 1px solid #ddd; text-align: center; }
.chase-header, .chase-row { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); }
.chase-header { background: #f4f4f4; font-weight: 700; }
.chase-header > text, .chase-row > text { padding: 6px 1px; border-bottom: 1px solid #ddd; font-size: 12px; }
.empty-state { padding: 12px; color: #636363; font-size: 13px; }
.is-english .info-label, .is-english .score-header .remark-cell { --fit-max: 10px; }
.is-english .header-sub { font-size: 9px; }
.is-english .player-choice { gap: 2px; font-size: 10px; }
.is-english .fan-option { font-size: 10px; white-space: normal; overflow-wrap: anywhere; }
@media (max-height: 580px) { .fan-table { height: 25vh; } }
.info-dark .info-status { color: inherit; }
.room-empty-state { display: grid; gap: 12px; margin: 32px auto; max-width: 320px; text-align: center; }
.room-notice { display: block; margin-top: 6px; color: #81561e; font-size: 12px; }
.penalty-error { padding: 5px; background: #fff; }
.room-round-preview { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); text-align: center; gap: 4px; margin: 10px 0; font-weight: 700; }
.fan-validation { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
.fan-validation .room-notice { flex: 1 1 100%; margin: 0; }
.fan-suggestion { min-height: 32px; margin: 0; padding: 5px 9px; font-size: 12px; }
</style>
